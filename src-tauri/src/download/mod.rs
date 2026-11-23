//! Download manager: queue, source ordering, resilient single-stream downloads and validation.
//! Clean-room implementation from behavior requirements (no code taken from other projects).

pub mod segmented;

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures::StreamExt;
use md5::{Digest, Md5};
use reqwest::header::{CONTENT_RANGE, ETAG, LAST_MODIFIED, RANGE};
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::sync::{Semaphore, broadcast, watch};
use url::Url;

use segmented::{SegmentedError, TransferBudget};

pub type JobId = u64;

const MAX_CONCURRENT_JOBS: usize = 2;
const MAX_MIRROR_PROBES: usize = 3;
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REDIRECTS: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Mode {
    Default,
    Automatic,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GbFile {
    pub id: u64,
    pub url: String,
    pub md5: Option<String>,
    pub size: u64,
    pub name: String,
}

/// `primary_urls` are the standard sources; `late_urls` are mirror candidates.
/// How they are ordered/probed depends on `mode` (see [`order_sources`]).
#[derive(Debug, Clone)]
pub struct Job {
    pub mod_id: u64,
    pub file: GbFile,
    pub dest_dir: PathBuf,
    pub primary_urls: Vec<Url>,
    pub late_urls: Vec<Url>,
    pub mode: Mode,
}

impl Job {
    pub fn new(
        mod_id: u64,
        file: GbFile,
        dest_dir: PathBuf,
        std_urls: Vec<Url>,
        mirror_urls: Vec<Url>,
        mode: Mode,
    ) -> Self {
        Self { mod_id, file, dest_dir, primary_urls: std_urls, late_urls: mirror_urls, mode }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum DownloadStatus {
    Queued,
    Probing,
    Downloading,
    Verifying,
    Completed,
    Failed(String),
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadProgress {
    pub id: JobId,
    pub mod_id: u64,
    pub file_name: String,
    pub bytes: u64,
    pub total: u64,
    pub speed_bps: u64,
    pub source: String,
    pub status: DownloadStatus,
}

#[derive(Debug, Clone, thiserror::Error)]
pub enum DownloadError {
    #[error("network error: {0}")]
    Network(String),
    #[error("HTTP {0}")]
    Http(u16),
    #[error("download stalled")]
    Stalled,
    #[error("MD5 mismatch")]
    Md5Mismatch,
    #[error("size mismatch: expected {expected}, got {actual}")]
    SizeMismatch { expected: u64, actual: u64 },
    #[error("downloaded file is empty")]
    Empty,
    #[error("io error: {0}")]
    Io(String),
    #[error("cancelled")]
    Cancelled,
    #[error("no download sources")]
    NoSources,
    #[error("unknown job")]
    UnknownJob,
}

impl From<std::io::Error> for DownloadError {
    fn from(e: std::io::Error) -> Self {
        DownloadError::Io(e.to_string())
    }
}

impl DownloadError {
    /// Whether trying another source makes sense.
    pub fn is_recoverable(&self) -> bool {
        match self {
            // 403 is often a Cloudflare block on the standard link while the mirror still answers
            DownloadError::Http(s) => *s >= 500 || *s == 429 || *s == 403,
            DownloadError::Cancelled | DownloadError::NoSources | DownloadError::UnknownJob => false,
            _ => true,
        }
    }
}

#[derive(Debug, Clone)]
pub struct DownloadConfig {
    pub connect_timeout: Duration,
    pub read_timeout: Duration,
    pub stall_timeout: Duration,
    pub backoff: Vec<Duration>,
}

impl Default for DownloadConfig {
    fn default() -> Self {
        Self {
            connect_timeout: Duration::from_secs(30),
            read_timeout: Duration::from_secs(60),
            stall_timeout: Duration::from_secs(20),
            backoff: vec![Duration::from_secs(1), Duration::from_secs(2), Duration::from_secs(4)],
        }
    }
}

/// Orders sources. Returns `(primary, late)`; `late` is only tried when every primary fails.
pub fn order_sources(mode: Mode, std: Vec<Url>, probed_fast: Vec<Url>) -> (Vec<Url>, Vec<Url>) {
    match mode {
        Mode::Automatic => {
            let mut all = probed_fast;
            all.extend(std);
            (all, Vec::new())
        }
        Mode::Default => (std, probed_fast),
    }
}

pub(crate) fn host_allowed(url: &Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    #[cfg(test)]
    if (host == "127.0.0.1" || host == "localhost")
        && (url.scheme() == "http" || url.scheme() == "https")
    {
        return true;
    }
    url.scheme() == "https" && (host == "gamebanana.com" || host.ends_with(".gamebanana.com"))
}

fn build_client(cfg: &DownloadConfig, http1_only: bool) -> reqwest::Client {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else if host_allowed(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("redirect to a host that is not allowed")
        }
    });
    let mut b = reqwest::Client::builder()
        .connect_timeout(cfg.connect_timeout)
        .redirect(policy)
        .no_gzip();
    if http1_only {
        b = b.http1_only();
    }
    b.build().expect("http client")
}

/// Parallel HEAD probes (max 3 candidates, 5s). Returns 2xx responders, fastest first.
pub async fn probe_mirrors(client: &reqwest::Client, candidates: Vec<Url>, timeout: Duration) -> Vec<Url> {
    let probes = candidates
        .into_iter()
        .filter(host_allowed)
        .take(MAX_MIRROR_PROBES)
        .map(|url| async move {
            let started = Instant::now();
            let ok = matches!(
                tokio::time::timeout(timeout, client.head(url.clone()).send()).await,
                Ok(Ok(r)) if r.status().is_success()
            );
            ok.then(|| (started.elapsed(), url))
        });
    let mut ok: Vec<_> = futures::future::join_all(probes).await.into_iter().flatten().collect();
    ok.sort_by_key(|(t, _)| *t);
    ok.into_iter().map(|(_, u)| u).collect()
}

// ---------------------------------------------------------------- cancel / progress

#[derive(Clone)]
pub(crate) struct CancelToken(watch::Receiver<bool>);

impl CancelToken {
    async fn cancelled(&self) {
        let mut rx = self.0.clone();
        let fired = rx.wait_for(|v| *v).await.is_ok();
        if !fired {
            std::future::pending::<()>().await;
        }
    }
}

/// Runs `fut` unless the job is cancelled first.
pub(crate) async fn guard<T>(cancel: &CancelToken, fut: impl Future<Output = T>) -> Result<T, DownloadError> {
    tokio::select! {
        biased;
        _ = cancel.cancelled() => Err(DownloadError::Cancelled),
        v = fut => Ok(v),
    }
}

/// Sleeps for the next backoff step, or returns `err` once reconnects are exhausted.
pub(crate) async fn backoff(
    cfg: &DownloadConfig,
    reconnects: &mut usize,
    cancel: &CancelToken,
    err: DownloadError,
) -> Result<(), DownloadError> {
    let Some(delay) = cfg.backoff.get(*reconnects).copied() else {
        return Err(err);
    };
    *reconnects += 1;
    guard(cancel, tokio::time::sleep(delay)).await
}

pub(crate) struct Reporter {
    tx: broadcast::Sender<DownloadProgress>,
    id: JobId,
    mod_id: u64,
    file_name: String,
    total: AtomicU64,
    bytes: AtomicU64,
    source: Mutex<String>,
    status: Mutex<DownloadStatus>,
    tick: Mutex<(Instant, u64, u64)>,
}

impl Reporter {
    fn new(tx: broadcast::Sender<DownloadProgress>, id: JobId, job: &Job) -> Self {
        Self {
            tx,
            id,
            mod_id: job.mod_id,
            file_name: job.file.name.clone(),
            total: AtomicU64::new(job.file.size),
            bytes: AtomicU64::new(0),
            source: Mutex::new(String::new()),
            status: Mutex::new(DownloadStatus::Queued),
            tick: Mutex::new((Instant::now(), 0, 0)),
        }
    }

    fn emit(&self) {
        let _ = self.tx.send(DownloadProgress {
            id: self.id,
            mod_id: self.mod_id,
            file_name: self.file_name.clone(),
            bytes: self.bytes.load(Ordering::Relaxed),
            total: self.total.load(Ordering::Relaxed),
            speed_bps: self.tick.lock().unwrap().2,
            source: self.source.lock().unwrap().clone(),
            status: self.status.lock().unwrap().clone(),
        });
    }

    fn set_status(&self, s: DownloadStatus) {
        *self.status.lock().unwrap() = s;
        self.emit();
    }

    fn set_source(&self, s: &str) {
        *self.source.lock().unwrap() = s.to_string();
    }

    fn set_total(&self, t: u64) {
        self.total.store(t, Ordering::Relaxed);
    }

    fn set_bytes(&self, b: u64) {
        self.bytes.store(b, Ordering::Relaxed);
        *self.tick.lock().unwrap() = (Instant::now(), b, 0);
    }

    pub(crate) fn add(&self, n: u64) {
        let bytes = self.bytes.fetch_add(n, Ordering::Relaxed) + n;
        let due = {
            let mut t = self.tick.lock().unwrap();
            let ms = t.0.elapsed().as_millis() as u64;
            let due = ms >= 250;
            if due {
                t.2 = bytes.saturating_sub(t.1) * 1000 / ms;
                *t = (Instant::now(), bytes, t.2);
            }
            due
        };
        if due {
            self.emit();
        }
    }
}

// ---------------------------------------------------------------- staging helpers

#[derive(Serialize, Deserialize)]
struct PartialMeta {
    etag: Option<String>,
    last_modified: Option<String>,
    source_url: String,
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut s = path.as_os_str().to_owned();
    s.push(suffix);
    PathBuf::from(s)
}

async fn cleanup(partial: &Path, meta: &Path) {
    let _ = tokio::fs::remove_file(partial).await;
    let _ = tokio::fs::remove_file(meta).await;
}

/// Returns the offset to resume from plus the saved meta, discarding unusable staging files.
async fn load_resume(partial: &Path, meta: &Path, url: &Url) -> (u64, Option<PartialMeta>) {
    let saved = async {
        let len = tokio::fs::metadata(partial).await.ok()?.len();
        let m: PartialMeta = serde_json::from_slice(&tokio::fs::read(meta).await.ok()?).ok()?;
        let usable = (m.etag.is_some() || m.last_modified.is_some()) && m.source_url == url.as_str();
        (usable && len > 0).then_some((len, m))
    }
    .await;
    match saved {
        Some((len, m)) => (len, Some(m)),
        None => {
            cleanup(partial, meta).await;
            (0, None)
        }
    }
}

fn header_text(resp: &reqwest::Response, name: reqwest::header::HeaderName) -> Option<String> {
    resp.headers().get(name).and_then(|v| v.to_str().ok()).map(str::to_string)
}

fn range_start(resp: &reqwest::Response) -> Option<u64> {
    let v = resp.headers().get(CONTENT_RANGE)?.to_str().ok()?;
    v.strip_prefix("bytes ")?.split('-').next()?.trim().parse().ok()
}

fn md5_file(path: &Path) -> std::io::Result<String> {
    let mut f = std::io::BufReader::new(std::fs::File::open(path)?);
    let mut h = Md5::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(format!("{:x}", h.finalize()))
}

async fn finalize(file: &GbFile, partial: &Path, meta: &Path, dest: &Path) -> Result<(), DownloadError> {
    let actual = tokio::fs::metadata(partial).await?.len();
    let invalid = if actual == 0 {
        Some(DownloadError::Empty)
    } else if file.size > 0 && actual != file.size {
        Some(DownloadError::SizeMismatch { expected: file.size, actual })
    } else {
        None
    };
    if let Some(e) = invalid {
        cleanup(partial, meta).await;
        return Err(e);
    }
    if let Some(expected) = &file.md5 {
        let p = partial.to_path_buf();
        let got = tokio::task::spawn_blocking(move || md5_file(&p))
            .await
            .map_err(|e| DownloadError::Io(e.to_string()))??;
        if !got.eq_ignore_ascii_case(expected.trim()) {
            cleanup(partial, meta).await;
            return Err(DownloadError::Md5Mismatch);
        }
    }
    let _ = tokio::fs::remove_file(dest).await;
    tokio::fs::rename(partial, dest).await?;
    let _ = tokio::fs::remove_file(meta).await;
    Ok(())
}

// ---------------------------------------------------------------- manager

type JobResult = Result<PathBuf, DownloadError>;

struct JobEntry {
    cancel: watch::Sender<bool>,
    done: watch::Receiver<Option<JobResult>>,
}

struct Inner {
    cfg: DownloadConfig,
    client: reqwest::Client,
    client_h1: reqwest::Client,
    budget: TransferBudget,
    slots: Arc<Semaphore>,
    tx: broadcast::Sender<DownloadProgress>,
    next_id: AtomicU64,
    jobs: Mutex<HashMap<JobId, JobEntry>>,
}

#[derive(Clone)]
pub struct DownloadManager {
    inner: Arc<Inner>,
}

impl Default for DownloadManager {
    fn default() -> Self {
        Self::with_config(DownloadConfig::default())
    }
}

impl DownloadManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn with_config(cfg: DownloadConfig) -> Self {
        Self {
            inner: Arc::new(Inner {
                client: build_client(&cfg, false),
                client_h1: build_client(&cfg, true),
                cfg,
                budget: TransferBudget::default(),
                slots: Arc::new(Semaphore::new(MAX_CONCURRENT_JOBS)),
                tx: broadcast::channel(1024).0,
                next_id: AtomicU64::new(1),
                jobs: Mutex::new(HashMap::new()),
            }),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<DownloadProgress> {
        self.inner.tx.subscribe()
    }

    /// Must be called from within a tokio runtime.
    pub fn enqueue(&self, job: Job) -> JobId {
        let inner = self.inner.clone();
        let id = inner.next_id.fetch_add(1, Ordering::Relaxed);
        let (cancel_tx, cancel_rx) = watch::channel(false);
        let (done_tx, done_rx) = watch::channel(None);
        inner.jobs.lock().unwrap().insert(id, JobEntry { cancel: cancel_tx, done: done_rx });
        let rep = Arc::new(Reporter::new(inner.tx.clone(), id, &job));
        rep.emit();
        tokio::spawn(async move {
            let cancel = CancelToken(cancel_rx);
            let result = match guard(&cancel, inner.slots.clone().acquire_owned()).await {
                Ok(permit) => {
                    let _permit = permit.expect("semaphore never closed");
                    inner.run_job(&job, &rep, &cancel).await
                }
                Err(e) => Err(e),
            };
            rep.set_status(match &result {
                Ok(_) => DownloadStatus::Completed,
                Err(DownloadError::Cancelled) => DownloadStatus::Cancelled,
                Err(e) => DownloadStatus::Failed(e.to_string()),
            });
            done_tx.send_replace(Some(result));
        });
        id
    }

    pub fn cancel(&self, id: JobId) {
        if let Some(e) = self.inner.jobs.lock().unwrap().get(&id) {
            e.cancel.send_replace(true);
        }
    }

    /// Resolves with the final file path once the job finishes (or fails / is cancelled).
    pub async fn wait_job(&self, id: JobId) -> Result<PathBuf, DownloadError> {
        let mut rx = self
            .inner
            .jobs
            .lock()
            .unwrap()
            .get(&id)
            .map(|e| e.done.clone())
            .ok_or(DownloadError::UnknownJob)?;
        let done = rx.wait_for(|v| v.is_some()).await.map_err(|_| DownloadError::Cancelled)?;
        done.clone().unwrap_or(Err(DownloadError::Cancelled))
    }
}

impl Inner {
    async fn run_job(&self, job: &Job, rep: &Reporter, cancel: &CancelToken) -> JobResult {
        let name = Path::new(&job.file.name)
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| !n.is_empty())
            .unwrap_or("download.bin");
        tokio::fs::create_dir_all(&job.dest_dir).await?;
        let dest = job.dest_dir.join(name);

        let res = self.run_job_inner(job, &dest, rep, cancel).await;
        if res.is_err() {
            cleanup(&with_suffix(&dest, ".partial"), &with_suffix(&dest, ".partial.meta")).await;
        }
        res
    }

    async fn run_job_inner(
        &self,
        job: &Job,
        dest: &Path,
        rep: &Reporter,
        cancel: &CancelToken,
    ) -> JobResult {
        let (primary, mut late_candidates) = match job.mode {
            Mode::Automatic => {
                rep.set_status(DownloadStatus::Probing);
                let probed =
                    guard(cancel, probe_mirrors(&self.client, job.late_urls.clone(), PROBE_TIMEOUT)).await?;
                order_sources(Mode::Automatic, job.primary_urls.clone(), probed)
            }
            Mode::Default => order_sources(Mode::Default, job.primary_urls.clone(), job.late_urls.clone()),
        };
        if primary.is_empty() && late_candidates.is_empty() {
            return Err(DownloadError::NoSources);
        }

        let mut last_err = DownloadError::NoSources;
        let mut queue = primary;
        let mut tried_late = false;
        let mut i = 0;
        loop {
            if i >= queue.len() {
                if tried_late || late_candidates.is_empty() || !last_err.is_recoverable() {
                    return Err(last_err);
                }
                tried_late = true;
                rep.set_status(DownloadStatus::Probing);
                let probed = guard(
                    cancel,
                    probe_mirrors(&self.client, late_candidates.clone(), PROBE_TIMEOUT),
                )
                .await?;
                queue = if probed.is_empty() { std::mem::take(&mut late_candidates) } else { probed };
                i = 0;
                continue;
            }
            let url = queue[i].clone();
            i += 1;
            match self.try_source(job, &url, dest, rep, cancel).await {
                Ok(()) => return Ok(dest.to_path_buf()),
                Err(DownloadError::Cancelled) => return Err(DownloadError::Cancelled),
                Err(e) => {
                    last_err = e;
                    let more = i < queue.len() || (!tried_late && !late_candidates.is_empty());
                    if more {
                        // Never mix bytes from different servers.
                        cleanup(&with_suffix(dest, ".partial"), &with_suffix(dest, ".partial.meta")).await;
                    }
                }
            }
        }
    }

    async fn try_source(
        &self,
        job: &Job,
        url: &Url,
        dest: &Path,
        rep: &Reporter,
        cancel: &CancelToken,
    ) -> Result<(), DownloadError> {
        if !host_allowed(url) {
            return Err(DownloadError::Network(format!("host not allowed: {}", url)));
        }
        let partial = with_suffix(dest, ".partial");
        let meta = with_suffix(dest, ".partial.meta");
        rep.set_source(url.host_str().unwrap_or(""));
        rep.set_bytes(0);
        rep.set_total(job.file.size);

        let mut done = false;
        let can_segment = job.file.size >= segmented::MIN_SEGMENTED_SIZE
            && job.file.md5.is_some()
            && tokio::fs::metadata(&meta).await.is_err();
        if can_segment {
            rep.set_status(DownloadStatus::Probing);
            let info = guard(cancel, segmented::probe_range_support(&self.client, url)).await?;
            if let Some(info) = info.filter(|i| segmented::is_eligible(&job.file, i)) {
                cleanup(&partial, &meta).await;
                rep.set_status(DownloadStatus::Downloading);
                let etag = info.etag.unwrap_or_default();
                let res = segmented::download(
                    &self.client_h1,
                    url,
                    &partial,
                    info.size,
                    &etag,
                    &self.budget,
                    rep,
                    cancel,
                    &self.cfg,
                )
                .await;
                match res {
                    Ok(()) => done = true,
                    Err(SegmentedError::Fallback) => {
                        cleanup(&partial, &meta).await;
                        rep.set_bytes(0);
                    }
                    Err(SegmentedError::Failed(e)) => {
                        cleanup(&partial, &meta).await;
                        return Err(e);
                    }
                }
            }
        }
        if !done {
            rep.set_status(DownloadStatus::Downloading);
            self.single_download(url, &partial, &meta, job.file.size, rep, cancel).await?;
        }
        rep.set_status(DownloadStatus::Verifying);
        finalize(&job.file, &partial, &meta, dest).await
    }

    async fn single_download(
        &self,
        url: &Url,
        partial: &Path,
        meta: &Path,
        expected_size: u64,
        rep: &Reporter,
        cancel: &CancelToken,
    ) -> Result<(), DownloadError> {
        let cfg = &self.cfg;
        let _permit = guard(cancel, self.budget.acquire(url.host_str().unwrap_or(""))).await?;
        let mut reconnects = 0;
        loop {
            let (mut offset, saved) = load_resume(partial, meta, url).await;
            let mut req = self.client.get(url.clone());
            if offset > 0 {
                req = req.header(RANGE, format!("bytes={offset}-"));
            }
            let resp = match guard(cancel, tokio::time::timeout(cfg.read_timeout, req.send())).await? {
                Ok(Ok(r)) => r,
                Ok(Err(e)) => {
                    backoff(cfg, &mut reconnects, cancel, DownloadError::Network(e.to_string())).await?;
                    continue;
                }
                Err(_) => {
                    backoff(cfg, &mut reconnects, cancel, DownloadError::Stalled).await?;
                    continue;
                }
            };
            let status = resp.status().as_u16();
            let (etag, last_modified) = (header_text(&resp, ETAG), header_text(&resp, LAST_MODIFIED));

            if offset > 0 && status == 416 {
                cleanup(partial, meta).await;
                continue;
            }
            if !(200..300).contains(&status) {
                return Err(DownloadError::Http(status));
            }
            let resuming = offset > 0 && status == 206;
            if resuming {
                let saved = saved.as_ref();
                let strong_match = matches!(
                    (saved.and_then(|m| m.etag.as_deref()), etag.as_deref()),
                    (Some(a), Some(b)) if a == b && !a.starts_with("W/")
                );
                let lm_match = saved
                    .and_then(|m| m.last_modified.as_deref())
                    .is_some_and(|a| Some(a) == last_modified.as_deref());
                if !(strong_match || lm_match) || range_start(&resp) != Some(offset) {
                    cleanup(partial, meta).await;
                    continue;
                }
            } else if status != 200 {
                return Err(DownloadError::Http(status));
            } else {
                // Fresh start (or the server ignored our Range): begin from zero.
                offset = 0;
                let m = PartialMeta { etag, last_modified, source_url: url.to_string() };
                tokio::fs::write(meta, serde_json::to_vec(&m).unwrap_or_default()).await?;
            }

            let remaining = resp.content_length();
            let mut file = if resuming {
                tokio::fs::OpenOptions::new().append(true).open(partial).await?
            } else {
                tokio::fs::File::create(partial).await?
            };
            rep.set_bytes(offset);
            if expected_size == 0 {
                rep.set_total(remaining.map_or(0, |r| r + offset));
            }
            let mut received = 0u64;
            let mut stream = Box::pin(resp.bytes_stream());
            let failure = loop {
                match guard(cancel, tokio::time::timeout(cfg.stall_timeout, stream.next())).await? {
                    Err(_) => break DownloadError::Stalled,
                    Ok(Some(Err(e))) => break DownloadError::Network(e.to_string()),
                    Ok(Some(Ok(bytes))) => {
                        file.write_all(&bytes).await?;
                        received += bytes.len() as u64;
                        rep.add(bytes.len() as u64);
                    }
                    Ok(None) => {
                        if remaining.is_some_and(|r| received < r) {
                            break DownloadError::Network("connection closed early".into());
                        }
                        file.flush().await?;
                        return Ok(());
                    }
                }
            };
            file.flush().await?;
            backoff(cfg, &mut reconnects, cancel, failure).await?;
        }
    }
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicBool;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Clone)]
    struct Route {
        status: u16,
        body: Arc<Vec<u8>>,
        etag: Option<String>,
        accept_ranges: bool,
        drop_first_get_after: Option<usize>,
    }

    impl Route {
        fn ok(body: Vec<u8>) -> Self {
            Self { status: 200, body: Arc::new(body), etag: None, accept_ranges: false, drop_first_get_after: None }
        }
        fn status(status: u16) -> Self {
            Self { status, ..Self::ok(Vec::new()) }
        }
    }

    #[derive(Default)]
    struct MockState {
        routes: HashMap<String, Route>,
        ranged: std::sync::atomic::AtomicUsize,
        range_starts: Mutex<Vec<u64>>,
        dropped: AtomicBool,
    }

    async fn serve(mut sock: tokio::net::TcpStream, st: Arc<MockState>) {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 1024];
        while !buf.windows(4).any(|w| w == b"\r\n\r\n") {
            match sock.read(&mut chunk).await {
                Ok(0) | Err(_) => return,
                Ok(n) => buf.extend_from_slice(&chunk[..n]),
            }
        }
        let head = String::from_utf8_lossy(&buf).to_string();
        let mut lines = head.lines();
        let mut first = lines.next().unwrap_or("").split(' ');
        let (method, path) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
        let range = lines
            .find_map(|l| l.to_ascii_lowercase().strip_prefix("range: bytes=").map(str::to_string))
            .and_then(|r| {
                let (a, b) = r.split_once('-')?;
                Some((a.parse::<u64>().ok()?, b.parse::<u64>().ok()))
            });
        let Some(route) = st.routes.get(path) else {
            let _ = sock.write_all(b"HTTP/1.1 404 NF\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            return;
        };
        if route.status != 200 {
            let r = format!("HTTP/1.1 {} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n", route.status);
            let _ = sock.write_all(r.as_bytes()).await;
            return;
        }
        let total = route.body.len() as u64;
        let (status_line, lo, hi, extra) = match range.filter(|_| route.accept_ranges) {
            Some((a, b)) => {
                let hi = b.unwrap_or(total - 1).min(total - 1);
                (
                    "206 Partial Content",
                    a,
                    hi,
                    format!("Content-Range: bytes {a}-{hi}/{total}\r\n"),
                )
            }
            None => ("200 OK", 0, total - 1, String::new()),
        };
        let mut h = format!(
            "HTTP/1.1 {status_line}\r\n{extra}Content-Length: {}\r\nConnection: close\r\n",
            hi - lo + 1
        );
        if let Some(e) = &route.etag {
            h += &format!("ETag: {e}\r\n");
        }
        if route.accept_ranges {
            h += "Accept-Ranges: bytes\r\n";
        }
        h += "\r\n";
        let _ = sock.write_all(h.as_bytes()).await;
        if method == "GET" {
            if let Some((a, _)) = range.filter(|_| route.accept_ranges) {
                st.ranged.fetch_add(1, Ordering::SeqCst);
                st.range_starts.lock().unwrap().push(a);
            }
            let mut body = &route.body[lo as usize..=hi as usize];
            if let Some(n) = route.drop_first_get_after
                && range.is_none()
                && !st.dropped.swap(true, Ordering::SeqCst)
            {
                body = &body[..n];
            }
            let _ = sock.write_all(body).await;
        }
        let _ = sock.shutdown().await;
    }

    async fn mock(routes: Vec<(&str, Route)>) -> (u16, Arc<MockState>) {
        let st = Arc::new(MockState {
            routes: routes.into_iter().map(|(p, r)| (p.to_string(), r)).collect(),
            ..Default::default()
        });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let st2 = st.clone();
        tokio::spawn(async move {
            while let Ok((s, _)) = listener.accept().await {
                tokio::spawn(serve(s, st2.clone()));
            }
        });
        (port, st)
    }

    fn fast_cfg() -> DownloadConfig {
        DownloadConfig {
            connect_timeout: Duration::from_secs(2),
            read_timeout: Duration::from_secs(5),
            stall_timeout: Duration::from_secs(2),
            backoff: vec![Duration::from_millis(10); 3],
        }
    }

    fn md5_hex(b: &[u8]) -> String {
        format!("{:x}", Md5::digest(b))
    }

    fn url(port: u16, path: &str) -> Url {
        Url::parse(&format!("http://127.0.0.1:{port}{path}")).unwrap()
    }

    fn job(dir: &Path, data: &[u8], std: Vec<Url>, mirrors: Vec<Url>, mode: Mode) -> Job {
        let file = GbFile {
            id: 1,
            url: String::new(),
            md5: Some(md5_hex(data)),
            size: data.len() as u64,
            name: "mod.zip".into(),
        };
        Job::new(7, file, dir.to_path_buf(), std, mirrors, mode)
    }

    fn pattern(n: usize) -> Vec<u8> {
        (0..n).map(|i| ((i * 31) ^ (i >> 8)) as u8).collect()
    }

    #[test]
    fn order_sources_modes() {
        let (a, b, c) = (url(1, "/a"), url(1, "/b"), url(1, "/c"));
        let (p, l) = order_sources(Mode::Automatic, vec![a.clone()], vec![b.clone(), c.clone()]);
        assert_eq!(p, vec![b.clone(), c.clone(), a.clone()]);
        assert!(l.is_empty());
        let (p, l) = order_sources(Mode::Default, vec![a.clone()], vec![b.clone(), c.clone()]);
        assert_eq!(p, vec![a]);
        assert_eq!(l, vec![b, c]);
    }

    #[tokio::test]
    async fn falls_back_after_503() {
        let data = pattern(5000);
        let (port, _) = mock(vec![("/a", Route::status(503)), ("/b", Route::ok(data.clone()))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/a"), url(port, "/b")], vec![], Mode::Default));
        let path = m.wait_job(id).await.unwrap();
        assert_eq!(std::fs::read(path).unwrap(), data);
        assert!(!dir.path().join("mod.zip.partial").exists());
    }

    #[tokio::test]
    async fn late_sources_only_after_primary_fails() {
        let data = pattern(3000);
        let (port, _) = mock(vec![("/a", Route::status(503)), ("/m", Route::ok(data.clone()))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/a")], vec![url(port, "/m")], Mode::Default));
        assert_eq!(std::fs::read(m.wait_job(id).await.unwrap()).unwrap(), data);
    }

    #[tokio::test]
    async fn default_mode_skips_mirrors_after_non_recoverable_error() {
        let data = pattern(3000);
        let (port, _) = mock(vec![("/a", Route::status(404)), ("/m", Route::ok(data.clone()))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/a")], vec![url(port, "/m")], Mode::Default));
        assert!(matches!(m.wait_job(id).await, Err(DownloadError::Http(404))));
    }

    #[tokio::test]
    async fn default_mode_falls_back_to_mirror_on_403() {
        let data = pattern(3000);
        let (port, _) = mock(vec![("/a", Route::status(403)), ("/m", Route::ok(data.clone()))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/a")], vec![url(port, "/m")], Mode::Default));
        assert_eq!(std::fs::read(m.wait_job(id).await.unwrap()).unwrap(), data);
    }

    #[tokio::test]
    async fn automatic_mode_uses_standard_when_no_mirror_answers() {
        let data = pattern(3000);
        let (port, _) = mock(vec![("/m", Route::status(503)), ("/a", Route::ok(data.clone()))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/a")], vec![url(port, "/m")], Mode::Automatic));
        assert_eq!(std::fs::read(m.wait_job(id).await.unwrap()).unwrap(), data);
    }

    #[tokio::test]
    async fn resumes_after_connection_drop_with_strong_etag() {
        let data = pattern(200_000);
        let mut r = Route::ok(data.clone());
        r.etag = Some("\"strong-1\"".into());
        r.accept_ranges = true;
        r.drop_first_get_after = Some(50_000);
        let (port, st) = mock(vec![("/f", r)]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/f")], vec![], Mode::Default));
        assert_eq!(std::fs::read(m.wait_job(id).await.unwrap()).unwrap(), data);
        let starts = st.range_starts.lock().unwrap().clone();
        assert!(starts.iter().any(|s| *s > 0), "expected a resumed Range request, got {starts:?}");
    }

    #[tokio::test]
    async fn md5_mismatch_falls_back_to_next_source() {
        let good = pattern(4000);
        let bad: Vec<u8> = good.iter().map(|b| b ^ 0xff).collect();
        let (port, _) = mock(vec![("/bad", Route::ok(bad)), ("/good", Route::ok(good.clone()))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &good, vec![url(port, "/bad"), url(port, "/good")], vec![], Mode::Default));
        assert_eq!(std::fs::read(m.wait_job(id).await.unwrap()).unwrap(), good);
    }

    #[tokio::test]
    async fn md5_mismatch_everywhere_fails_and_leaves_no_file() {
        let good = pattern(4000);
        let bad: Vec<u8> = good.iter().map(|b| b ^ 0xff).collect();
        let (port, _) = mock(vec![("/bad", Route::ok(bad))]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &good, vec![url(port, "/bad")], vec![], Mode::Default));
        assert!(matches!(m.wait_job(id).await, Err(DownloadError::Md5Mismatch)));
        assert!(!dir.path().join("mod.zip").exists());
        assert!(!dir.path().join("mod.zip.partial").exists());
    }

    #[tokio::test]
    async fn segmented_download_is_byte_identical() {
        let data = pattern(8 * 1024 * 1024 + 12_345);
        let mut r = Route::ok(data.clone());
        r.etag = Some("\"seg-strong\"".into());
        r.accept_ranges = true;
        let (port, st) = mock(vec![("/big", r)]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/big")], vec![], Mode::Default));
        let path = m.wait_job(id).await.unwrap();
        let got = std::fs::read(path).unwrap();
        assert_eq!(md5_hex(&got), md5_hex(&data));
        assert!(got == data);
        assert_eq!(st.ranged.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn segmented_falls_back_when_range_refused() {
        // Weak ETag makes the file ineligible: must use a single stream, zero ranged requests.
        let data = pattern(8 * 1024 * 1024 + 1);
        let mut r = Route::ok(data.clone());
        r.etag = Some("W/\"weak\"".into());
        r.accept_ranges = true;
        let (port, st) = mock(vec![("/big", r)]).await;
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let id = m.enqueue(job(dir.path(), &data, vec![url(port, "/big")], vec![], Mode::Default));
        assert!(std::fs::read(m.wait_job(id).await.unwrap()).unwrap() == data);
        assert_eq!(st.ranged.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn host_allowed_enforces_https_and_gamebanana_domain() {
        assert!(host_allowed(&Url::parse("https://gamebanana.com/dl/1").unwrap()));
        assert!(host_allowed(&Url::parse("https://files.gamebanana.com/mods/a.zip").unwrap()));
        assert!(!host_allowed(&Url::parse("http://gamebanana.com/dl/1").unwrap()));
        assert!(!host_allowed(&Url::parse("https://notgamebanana.com/a.zip").unwrap()));
        assert!(!host_allowed(&Url::parse("ftp://files.gamebanana.com/a.zip").unwrap()));
        assert!(host_allowed(&Url::parse("http://127.0.0.1:8080/a").unwrap()));
        assert!(host_allowed(&Url::parse("http://localhost:8080/a").unwrap()));
    }

    #[tokio::test]
    async fn disallowed_host_is_rejected_without_network_call() {
        let dir = tempfile::tempdir().unwrap();
        let m = DownloadManager::with_config(fast_cfg());
        let evil = Url::parse("https://evil.example.com/mod.zip").unwrap();
        let id = m.enqueue(job(dir.path(), b"abc", vec![evil], vec![], Mode::Default));
        let err = m.wait_job(id).await.unwrap_err();
        assert!(matches!(err, DownloadError::Network(msg) if msg.contains("host not allowed")));
    }

    #[tokio::test]
    async fn cancel_cleans_up_partial_and_meta() {
        let dir = tempfile::tempdir().unwrap();
        let partial = dir.path().join("mod.zip.partial");
        let meta = dir.path().join("mod.zip.partial.meta");
        std::fs::write(&partial, b"stale").unwrap();
        std::fs::write(&meta, b"{}").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let _hold = tokio::spawn(async move {
            let Ok((sock, _)) = listener.accept().await else {
                return;
            };
            tokio::time::sleep(Duration::from_secs(10)).await;
            drop(sock);
        });

        let mut cfg = fast_cfg();
        cfg.read_timeout = Duration::from_secs(10);
        let m = DownloadManager::with_config(cfg);
        let id = m.enqueue(job(dir.path(), b"abc", vec![url(port, "/hang")], vec![], Mode::Default));
        tokio::time::sleep(Duration::from_millis(50)).await;
        m.cancel(id);
        let err = m.wait_job(id).await.unwrap_err();
        assert!(matches!(err, DownloadError::Cancelled));
        assert!(!partial.exists());
        assert!(!meta.exists());
    }
}

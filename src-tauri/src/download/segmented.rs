//! Segmented (4 parallel Range requests) downloader and the shared transfer budget.

use std::collections::HashMap;
use std::io::SeekFrom;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures::StreamExt;
use reqwest::header::{ACCEPT_RANGES, CONTENT_LENGTH, CONTENT_RANGE, ETAG, IF_RANGE, RANGE};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use url::Url;

use super::{CancelToken, DownloadConfig, DownloadError, GbFile, Reporter, backoff, guard};

pub const MIN_SEGMENTED_SIZE: u64 = 8 * 1024 * 1024;
pub const SEGMENT_COUNT: usize = 4;
pub const GLOBAL_LIMIT: usize = 8;
pub const ORIGIN_LIMIT: usize = 4;

/// Caps simultaneous transfers globally and per origin (host).
pub struct TransferBudget {
    global: Arc<Semaphore>,
    origins: Mutex<HashMap<String, Arc<Semaphore>>>,
}

pub struct BudgetPermit {
    _origin: OwnedSemaphorePermit,
    _global: OwnedSemaphorePermit,
}

impl Default for TransferBudget {
    fn default() -> Self {
        Self {
            global: Arc::new(Semaphore::new(GLOBAL_LIMIT)),
            origins: Mutex::new(HashMap::new()),
        }
    }
}

impl TransferBudget {
    pub async fn acquire(&self, origin: &str) -> BudgetPermit {
        let sem = self
            .origins
            .lock()
            .unwrap()
            .entry(origin.to_string())
            .or_insert_with(|| Arc::new(Semaphore::new(ORIGIN_LIMIT)))
            .clone();
        // Origin first, then global: a job never holds global slots while starving on its origin.
        let _origin = sem.acquire_owned().await.expect("semaphore never closed");
        let _global = self.global.clone().acquire_owned().await.expect("semaphore never closed");
        BudgetPermit { _origin, _global }
    }
}

#[derive(Debug, Clone)]
pub struct RangeInfo {
    pub size: u64,
    pub etag: Option<String>,
    pub accept_ranges: bool,
}

/// HEAD probe for range support. `None` when the probe fails.
pub async fn probe_range_support(client: &reqwest::Client, url: &Url) -> Option<RangeInfo> {
    let resp = tokio::time::timeout(Duration::from_secs(5), client.head(url.clone()).send())
        .await
        .ok()?
        .ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let h = resp.headers();
    let text = |name| h.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    Some(RangeInfo {
        size: text(CONTENT_LENGTH)?.parse().ok()?,
        etag: text(ETAG),
        accept_ranges: text(ACCEPT_RANGES).is_some_and(|v| v.trim().eq_ignore_ascii_case("bytes")),
    })
}

pub fn is_eligible(file: &GbFile, info: &RangeInfo) -> bool {
    file.size >= MIN_SEGMENTED_SIZE
        && file.md5.is_some()
        && info.size == file.size
        && info.accept_ranges
        && info.etag.as_deref().is_some_and(|e| !e.starts_with("W/"))
}

pub enum SegmentedError {
    /// Server refused Range (200/416) or misbehaved: use a single stream instead.
    Fallback,
    Failed(DownloadError),
}

impl From<DownloadError> for SegmentedError {
    fn from(e: DownloadError) -> Self {
        SegmentedError::Failed(e)
    }
}

fn content_range_start(v: &str) -> Option<u64> {
    v.strip_prefix("bytes ")?.split('-').next()?.trim().parse().ok()
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn download(
    client_h1: &reqwest::Client,
    url: &Url,
    partial: &Path,
    size: u64,
    etag: &str,
    budget: &TransferBudget,
    rep: &Reporter,
    cancel: &CancelToken,
    cfg: &DownloadConfig,
) -> Result<(), SegmentedError> {
    let file = tokio::fs::File::create(partial).await.map_err(DownloadError::from)?;
    file.set_len(size).await.map_err(DownloadError::from)?;
    drop(file);

    let chunk = size.div_ceil(SEGMENT_COUNT as u64);
    let host = url.host_str().unwrap_or("").to_string();
    let segments = (0..SEGMENT_COUNT as u64).filter_map(|i| {
        let start = i * chunk;
        (start < size).then(|| (start, (start + chunk).min(size) - 1))
    });
    futures::future::try_join_all(segments.map(|(start, end)| {
        segment(client_h1, url, partial, start, end, etag, &host, budget, rep, cancel, cfg)
    }))
    .await?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn segment(
    client: &reqwest::Client,
    url: &Url,
    partial: &Path,
    start: u64,
    end: u64,
    etag: &str,
    host: &str,
    budget: &TransferBudget,
    rep: &Reporter,
    cancel: &CancelToken,
    cfg: &DownloadConfig,
) -> Result<(), SegmentedError> {
    let _permit = guard(cancel, budget.acquire(host)).await?;
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .open(partial)
        .await
        .map_err(DownloadError::from)?;
    let mut cur = start;
    let mut retries = 0;
    while cur <= end {
        let req = client
            .get(url.clone())
            .header(RANGE, format!("bytes={cur}-{end}"))
            .header(IF_RANGE, etag);
        let sent = guard(cancel, tokio::time::timeout(cfg.read_timeout, req.send())).await?;
        let err = match sent {
            Err(_) => DownloadError::Stalled,
            Ok(Err(e)) => DownloadError::Network(e.to_string()),
            Ok(Ok(resp)) => {
                let status = resp.status().as_u16();
                if status == 200 || status == 416 {
                    return Err(SegmentedError::Fallback);
                }
                if status != 206 {
                    return Err(DownloadError::Http(status).into());
                }
                let start_ok = resp
                    .headers()
                    .get(CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    .and_then(content_range_start)
                    == Some(cur);
                if !start_ok {
                    return Err(SegmentedError::Fallback);
                }
                file.seek(SeekFrom::Start(cur)).await.map_err(DownloadError::from)?;
                let mut stream = Box::pin(resp.bytes_stream());
                loop {
                    let next = guard(cancel, tokio::time::timeout(cfg.stall_timeout, stream.next())).await?;
                    match next {
                        Err(_) => break DownloadError::Stalled,
                        Ok(None) => break DownloadError::Network("segment ended early".into()),
                        Ok(Some(Err(e))) => break DownloadError::Network(e.to_string()),
                        Ok(Some(Ok(bytes))) => {
                            if cur + bytes.len() as u64 > end + 1 {
                                return Err(SegmentedError::Fallback);
                            }
                            file.write_all(&bytes).await.map_err(DownloadError::from)?;
                            cur += bytes.len() as u64;
                            rep.add(bytes.len() as u64);
                            if cur > end {
                                break DownloadError::Network(String::new());
                            }
                        }
                    }
                }
            }
        };
        if cur > end {
            break;
        }
        backoff(cfg, &mut retries, cancel, err).await?;
    }
    file.flush().await.map_err(DownloadError::from)?;
    Ok(())
}

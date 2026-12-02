pub mod types;

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::header::RETRY_AFTER;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use serde::de::DeserializeOwned;
use tokio::sync::{Mutex as AsyncMutex, Semaphore};

pub use types::*;

const USER_AGENT: &str = concat!(
    "zzz-mod-manager/",
    env!("CARGO_PKG_VERSION"),
    " (+https://github.com/joaop-x2710/zzz-mod-manager)"
);
const API_V11_BASE: &str = "https://gamebanana.com/apiv11";
const CORE_ITEM_DATA_URL: &str = "https://api.gamebanana.com/Core/Item/Data";

const MAX_CONCURRENT_REQUESTS: usize = 4;
const RATE_LIMIT_MAX_REQUESTS: usize = 10;
const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(1);
const MAX_RETRIES: u32 = 3;
const DEFAULT_TTL_SECS: i64 = 10 * 60;
const LONG_TTL_SECS: i64 = 6 * 60 * 60;
const RATINGS_TTL_SECS: i64 = 30 * 24 * 3600;
const MAX_RATINGS_IDS: usize = 50;
const BULK_MDATE_CHUNK_SIZE: usize = 50;
const DEFAULT_PER_PAGE: u32 = 15;
const MAX_PER_PAGE: u32 = 50;

pub(crate) struct RateLimiter {
    max_requests: usize,
    window: Duration,
    timestamps: AsyncMutex<VecDeque<tokio::time::Instant>>,
}

impl RateLimiter {
    pub(crate) fn new(max_requests: usize, window: Duration) -> Self {
        Self {
            max_requests,
            window,
            timestamps: AsyncMutex::new(VecDeque::with_capacity(max_requests)),
        }
    }

    pub(crate) async fn acquire(&self) {
        loop {
            let wait_until = {
                let mut queue = self.timestamps.lock().await;
                let now = tokio::time::Instant::now();
                while let Some(&oldest) = queue.front() {
                    if now.saturating_duration_since(oldest) >= self.window {
                        queue.pop_front();
                    } else {
                        break;
                    }
                }
                if queue.len() < self.max_requests {
                    queue.push_back(now);
                    return;
                }
                queue[0] + self.window + Duration::from_millis(1)
            };
            tokio::time::sleep_until(wait_until).await;
        }
    }
}

enum CacheLookup<T> {
    Fresh(T),
    Stale(T),
    Miss,
}

pub struct GameBananaClient {
    http: reqwest::Client,
    db: Mutex<Connection>,
    semaphore: Arc<Semaphore>,
    rate_limiter: Arc<RateLimiter>,
    apiv11_base: String,
    core_item_data_url: String,
    base_backoff: Duration,
}

impl GameBananaClient {
    pub fn new(cache_db_path: PathBuf) -> Result<Self, GbError> {
        Self::with_endpoints(
            cache_db_path,
            API_V11_BASE.to_string(),
            CORE_ITEM_DATA_URL.to_string(),
            Duration::from_secs(1),
        )
    }

    fn with_endpoints(
        cache_db_path: PathBuf,
        apiv11_base: String,
        core_item_data_url: String,
        base_backoff: Duration,
    ) -> Result<Self, GbError> {
        if let Some(parent) = cache_db_path.parent()
            && !parent.as_os_str().is_empty()
        {
            let _ = std::fs::create_dir_all(parent);
        }

        let conn = Connection::open(&cache_db_path)?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            CREATE TABLE IF NOT EXISTS gb_cache (
                cache_key TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                fetched_at INTEGER NOT NULL,
                ttl_secs INTEGER NOT NULL
            );
            ",
        )?;

        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .gzip(true)
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(30))
            .build()?;

        Ok(Self {
            http,
            db: Mutex::new(conn),
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_REQUESTS)),
            rate_limiter: Arc::new(RateLimiter::new(RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW)),
            apiv11_base,
            core_item_data_url,
            base_backoff,
        })
    }

    /// Subcategories of a root category (30305 Character Skins, 30702 Bangboo Skins, ...).
    pub async fn characters(&self, root_id: u32) -> Result<Vec<Category>, GbError> {
        let key = format!("categories:{root_id}");
        let url = format!("{}/Mod/Categories", self.apiv11_base);
        let query = vec![
            ("_idCategoryRow".to_string(), root_id.to_string()),
            ("_sSort".to_string(), "a_to_z".to_string()),
        ];

        self.cached_fetch(&key, DEFAULT_TTL_SECS, || async {
            let body = self.get_with_retry(&url, &query).await?;
            parse_categories(&body)
        })
        .await
    }

    pub async fn root_categories(&self) -> Result<Vec<RootCategory>, GbError> {
        let url = format!("{}/Game/{ZZZ_GAME_ID}/ProfilePage", self.apiv11_base);
        self.cached_fetch("root_categories", LONG_TTL_SECS, || async {
            let body = self.get_with_retry(&url, &[]).await?;
            parse_root_categories(&body)
        })
        .await
    }

    pub async fn trending(&self) -> Result<Vec<TopSub>, GbError> {
        let url = format!("{}/Game/{ZZZ_GAME_ID}/TopSubs", self.apiv11_base);
        self.cached_fetch("trending_mods", DEFAULT_TTL_SECS, || async {
            let body = self.get_with_retry(&url, &[]).await?;
            parse_top_subs(&body)
        })
        .await
    }

    /// Waits for a slot in the shared request limiter (for image fetches outside this client).
    pub async fn throttle(&self) {
        self.rate_limiter.acquire().await;
    }

    pub async fn list_mods(
        &self,
        cat: Option<u32>,
        page: u32,
        sort: Sort,
        search: Option<&str>,
    ) -> Result<Page<ModSummary>, GbError> {
        self.list_mods_ext(cat, page, sort, search, DEFAULT_PER_PAGE, false)
            .await
    }

    /// `featured` only applies to the Index path; title search goes through Subfeed, which has no such filter.
    pub async fn list_mods_ext(
        &self,
        cat: Option<u32>,
        page: u32,
        sort: Sort,
        search: Option<&str>,
        per_page: u32,
        featured: bool,
    ) -> Result<Page<ModSummary>, GbError> {
        if !(1..=MAX_PER_PAGE).contains(&per_page) {
            return Err(GbError::InvalidInput(format!(
                "per_page must be between 1 and {MAX_PER_PAGE}, got {per_page}"
            )));
        }
        let page = page.max(1);
        let search_trimmed = search.map(str::trim).filter(|s| !s.is_empty());
        let key = format!(
            "mods:cat={}:page={page}:sort={}:q={}:pp={per_page}:feat={featured}",
            cat.map(|c| c.to_string()).unwrap_or_default(),
            sort.cache_key(),
            search_trimmed.unwrap_or("")
        );
        let per_page_str = per_page.to_string();

        self.cached_fetch(&key, DEFAULT_TTL_SECS, || async {
            if let Some(q) = search_trimmed {
                // apiv11/Mod/Index ignores _sName/_sSearchString; Subfeed handles title search.
                let url = format!("{}/Game/{ZZZ_GAME_ID}/Subfeed", self.apiv11_base);
                let query = vec![
                    ("_nPerpage".to_string(), per_page_str.clone()),
                    ("_nPage".to_string(), page.to_string()),
                    ("_sSort".to_string(), sort.as_subfeed_sort().to_string()),
                    ("_sName".to_string(), q.to_string()),
                ];
                let body = self.get_with_retry(&url, &query).await?;
                let mut parsed = parse_mod_index(&body, page)?;
                if let Some(cat_id) = cat {
                    parsed.records.retain(|m| m.category_id == Some(cat_id) || m.root_category_id == Some(cat_id));
                }
                Ok(parsed)
            } else {
                let url = format!("{}/Mod/Index", self.apiv11_base);
                let mut query = vec![
                    ("_nPerpage".to_string(), per_page_str.clone()),
                    ("_nPage".to_string(), page.to_string()),
                    (
                        "_aFilters[Generic_Game]".to_string(),
                        ZZZ_GAME_ID.to_string(),
                    ),
                    ("_sSort".to_string(), sort.as_index_sort().to_string()),
                ];
                if featured {
                    // Only the literal "true" works; "1" is silently ignored.
                    query.push((
                        "_aFilters[Generic_WasFeatured]".to_string(),
                        "true".to_string(),
                    ));
                }
                if let Some(cat_id) = cat {
                    query.push((
                        "_aFilters[Generic_Category]".to_string(),
                        cat_id.to_string(),
                    ));
                }
                let body = self.get_with_retry(&url, &query).await?;
                parse_mod_index(&body, page)
            }
        })
        .await
    }

    pub async fn profile(&self, mod_id: u64) -> Result<ModProfile, GbError> {
        let key = format!("profile:{mod_id}");
        let url = format!("{}/Mod/{mod_id}/ProfilePage", self.apiv11_base);

        self.cached_fetch(&key, DEFAULT_TTL_SECS, || async {
            let body = self.get_with_retry(&url, &[]).await?;
            parse_mod_profile(&body)
        })
        .await
    }

    /// Changelog posts, newest first, DEFAULT_PER_PAGE per page.
    pub async fn updates(&self, mod_id: u64, page: u32) -> Result<Page<ModUpdate>, GbError> {
        let page = page.max(1);
        let key = format!("updates:{mod_id}:page={page}");
        let url = format!("{}/Mod/{mod_id}/Updates", self.apiv11_base);
        let query = vec![
            ("_nPage".to_string(), page.to_string()),
            ("_nPerpage".to_string(), DEFAULT_PER_PAGE.to_string()),
        ];

        self.cached_fetch(&key, DEFAULT_TTL_SECS, || async {
            let body = self.get_with_retry(&url, &query).await?;
            parse_updates(&body, page)
        })
        .await
    }

    /// Content ratings only come from the ~30 KB profile, so only the ratings are cached, per mod.
    /// A mod that fails to load is left out of the result.
    pub async fn content_ratings(&self, ids: &[u64]) -> Result<Vec<RatingsEntry>, GbError> {
        let mut seen = HashSet::with_capacity(ids.len());
        let unique: Vec<u64> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();
        if unique.len() > MAX_RATINGS_IDS {
            return Err(GbError::InvalidInput(format!(
                "at most {MAX_RATINGS_IDS} ids per call, got {}",
                unique.len()
            )));
        }

        let fetches = unique.into_iter().map(|id| async move {
            let url = format!("{}/Mod/{id}/ProfilePage", self.apiv11_base);
            let ratings = self
                .cached_fetch(&format!("ratings:{id}"), RATINGS_TTL_SECS, || async {
                    let body = self.get_with_retry(&url, &[]).await?;
                    parse_mod_profile(&body).map(|p| p.content_ratings)
                })
                .await
                .ok()?;
            Some(RatingsEntry { id, ratings })
        });
        Ok(futures::future::join_all(fetches)
            .await
            .into_iter()
            .flatten()
            .collect())
    }

    /// Download counts for listing cards (the listing omits them). One Core/Item/Data call per
    /// BULK_MDATE_CHUNK_SIZE uncached ids; an id GameBanana rejects is left out of the result.
    pub async fn download_counts(&self, ids: &[u64]) -> Result<Vec<DownloadCountEntry>, GbError> {
        let mut seen = HashSet::with_capacity(ids.len());
        let unique: Vec<u64> = ids.iter().copied().filter(|id| seen.insert(*id)).collect();

        let now = now_epoch_secs();
        let mut counts: HashMap<u64, u64> = HashMap::with_capacity(unique.len());
        let mut to_fetch = Vec::new();
        for &id in &unique {
            match self.cache_get::<u64>(&format!("dlcount:{id}"), now)? {
                CacheLookup::Fresh(n) => {
                    counts.insert(id, n);
                }
                _ => to_fetch.push(id),
            }
        }

        for chunk in to_fetch.chunks(BULK_MDATE_CHUNK_SIZE) {
            let mut query = Vec::with_capacity(chunk.len() * 3 + 1);
            for id in chunk {
                query.push(("itemtype[]".to_string(), "Mod".to_string()));
                query.push(("itemid[]".to_string(), id.to_string()));
                query.push(("fields[]".to_string(), "downloads".to_string()));
            }
            query.push(("return_keys".to_string(), "1".to_string()));
            let body = self.get_with_retry(&self.core_item_data_url, &query).await?;
            let rows: Vec<serde_json::Value> = serde_json::from_str(&body)?;
            let fetched_at = now_epoch_secs();
            for (&id, row) in chunk.iter().zip(rows) {
                if let Some(n) = row.get("downloads").and_then(|v| v.as_u64()) {
                    self.cache_put(&format!("dlcount:{id}"), &n, fetched_at, LONG_TTL_SECS)?;
                    counts.insert(id, n);
                }
            }
        }

        Ok(unique
            .into_iter()
            .filter_map(|id| counts.get(&id).map(|&download_count| DownloadCountEntry { id, download_count }))
            .collect())
    }

    pub async fn fileservers(&self) -> Result<Vec<FileServer>, GbError> {
        let key = "fileservers:page=1";
        let url = format!("{}/Util/Fileservers", self.apiv11_base);
        let query = vec![("_nPage".to_string(), "1".to_string())];

        self.cached_fetch(key, LONG_TTL_SECS, || async {
            let body = self.get_with_retry(&url, &query).await?;
            parse_fileservers(&body)
        })
        .await
    }

    pub async fn bulk_mdate(&self, ids: &[u64]) -> Result<Vec<ItemDate>, GbError> {
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let now = now_epoch_secs();
        let mut unique_ids = Vec::with_capacity(ids.len());
        let mut seen = HashSet::with_capacity(ids.len());
        for &id in ids {
            if seen.insert(id) {
                unique_ids.push(id);
            }
        }

        let mut resolved: HashMap<u64, ItemDate> = HashMap::with_capacity(unique_ids.len());
        let mut stale: HashMap<u64, ItemDate> = HashMap::new();
        let mut to_fetch = Vec::new();

        for id in &unique_ids {
            let key = format!("mdate:{id}");
            match self.cache_get::<ItemDate>(&key, now)? {
                CacheLookup::Fresh(item) => {
                    resolved.insert(*id, item);
                }
                CacheLookup::Stale(item) => {
                    stale.insert(*id, item);
                    to_fetch.push(*id);
                }
                CacheLookup::Miss => {
                    to_fetch.push(*id);
                }
            }
        }

        for chunk in to_fetch.chunks(BULK_MDATE_CHUNK_SIZE) {
            let mut query = Vec::with_capacity(chunk.len() * 3);
            for id in chunk {
                query.push(("itemtype[]".to_string(), "Mod".to_string()));
                query.push(("itemid[]".to_string(), id.to_string()));
                query.push((
                    "fields[]".to_string(),
                    "Url().sProfileUrl(),mdate,Files().aFiles()".to_string(),
                ));
            }

            let fetch_result = async {
                let body = self
                    .get_with_retry(&self.core_item_data_url, &query)
                    .await?;
                parse_core_item_data(chunk, &body)
            }
            .await;

            match fetch_result {
                Ok(items) => {
                    let fetched_at = now_epoch_secs();
                    for item in items {
                        let key = format!("mdate:{}", item.mod_id);
                        self.cache_put(&key, &item, fetched_at, LONG_TTL_SECS)?;
                        resolved.insert(item.mod_id, item);
                    }
                }
                Err(err) => {
                    if chunk.iter().all(|id| stale.contains_key(id)) {
                        for id in chunk {
                            if let Some(item) = stale.remove(id) {
                                resolved.insert(*id, item);
                            }
                        }
                    } else {
                        return Err(err);
                    }
                }
            }
        }

        let mut result = Vec::with_capacity(ids.len());
        for id in ids {
            if let Some(item) = resolved.get(id) {
                result.push(item.clone());
            }
        }
        Ok(result)
    }

    pub fn invalidate_mdate_cache(&self, mod_id: u64) -> Result<(), GbError> {
        let key = format!("mdate:{mod_id}");
        let conn = self.db.lock().map_err(|_| GbError::LockPoisoned)?;
        conn.execute("DELETE FROM gb_cache WHERE cache_key = ?1", params![key])?;
        Ok(())
    }

    async fn cached_fetch<T, F, Fut>(
        &self,
        key: &str,
        ttl_secs: i64,
        fetch: F,
    ) -> Result<T, GbError>
    where
        T: Serialize + DeserializeOwned,
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = Result<T, GbError>>,
    {
        let now = now_epoch_secs();
        let stale = match self.cache_get::<T>(key, now)? {
            CacheLookup::Fresh(val) => return Ok(val),
            CacheLookup::Stale(val) => Some(val),
            CacheLookup::Miss => None,
        };

        match fetch().await {
            Ok(fresh) => {
                self.cache_put(key, &fresh, now_epoch_secs(), ttl_secs)?;
                Ok(fresh)
            }
            Err(err) => match stale {
                Some(fallback) => Ok(fallback),
                None => Err(err),
            },
        }
    }

    fn cache_get<T: DeserializeOwned>(
        &self,
        key: &str,
        now: i64,
    ) -> Result<CacheLookup<T>, GbError> {
        let row: Option<(String, i64, i64)> = {
            let conn = self.db.lock().map_err(|_| GbError::LockPoisoned)?;
            conn.query_row(
                "SELECT payload, fetched_at, ttl_secs FROM gb_cache WHERE cache_key = ?1",
                params![key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()?
        };

        let Some((payload, fetched_at, ttl_secs)) = row else {
            return Ok(CacheLookup::Miss);
        };

        let Ok(value) = serde_json::from_str::<T>(&payload) else {
            return Ok(CacheLookup::Miss);
        };

        if now.saturating_sub(fetched_at) < ttl_secs {
            Ok(CacheLookup::Fresh(value))
        } else {
            Ok(CacheLookup::Stale(value))
        }
    }

    fn cache_put<T: Serialize>(
        &self,
        key: &str,
        value: &T,
        fetched_at: i64,
        ttl_secs: i64,
    ) -> Result<(), GbError> {
        let payload = serde_json::to_string(value)?;
        let conn = self.db.lock().map_err(|_| GbError::LockPoisoned)?;
        conn.execute(
            "INSERT OR REPLACE INTO gb_cache (cache_key, payload, fetched_at, ttl_secs)
             VALUES (?1, ?2, ?3, ?4)",
            params![key, payload, fetched_at, ttl_secs],
        )?;
        Ok(())
    }

    async fn get_with_retry(
        &self,
        url: &str,
        query: &[(String, String)],
    ) -> Result<String, GbError> {
        for attempt in 0..=MAX_RETRIES {
            self.rate_limiter.acquire().await;
            let permit = self
                .semaphore
                .acquire()
                .await
                .map_err(|_| GbError::InvalidInput("HTTP semaphore closed".to_string()))?;

            let mut req = self.http.get(url);
            if !query.is_empty() {
                req = req.query(query);
            }
            let response = req.send().await;

            match response {
                Ok(resp) => {
                    let status = resp.status();
                    if (status.as_u16() == 429 || status.as_u16() == 503) && attempt < MAX_RETRIES {
                        let retry_delay = parse_retry_after(resp.headers().get(RETRY_AFTER))
                            .unwrap_or_else(|| self.backoff_delay(attempt));
                        drop(permit);
                        tokio::time::sleep(retry_delay).await;
                        continue;
                    }

                    let body = resp.text().await?;
                    drop(permit);

                    if !status.is_success() {
                        let snippet: String = body.chars().take(200).collect();
                        return Err(GbError::HttpStatus {
                            status: status.as_u16(),
                            message: snippet,
                        });
                    }
                    return Ok(body);
                }
                Err(err) => {
                    drop(permit);
                    return Err(GbError::Http(err));
                }
            }
        }

        Err(GbError::InvalidInput(
            "Retry loop exited unexpectedly".to_string(),
        ))
    }

    fn backoff_delay(&self, attempt: u32) -> Duration {
        self.base_backoff.saturating_mul(1u32 << attempt)
    }
}

fn parse_retry_after(header: Option<&reqwest::header::HeaderValue>) -> Option<Duration> {
    let raw = header?.to_str().ok()?.trim();
    let secs = raw.parse::<u64>().ok()?;
    Some(Duration::from_secs(secs.min(60)))
}

fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    const FIXTURE_CATEGORIES: &str = include_str!("../../tests/fixtures/gb_categories.json");
    const FIXTURE_INDEX: &str = include_str!("../../tests/fixtures/gb_index.json");
    const FIXTURE_PROFILE: &str = include_str!("../../tests/fixtures/gb_profile.json");
    const FIXTURE_FILESERVERS: &str = include_str!("../../tests/fixtures/gb_fileservers.json");
    const FIXTURE_CORE_ITEM_DATA: &str =
        include_str!("../../tests/fixtures/gb_core_item_data.json");

    async fn spawn_mock_server<F, Fut>(handler: F) -> (String, tokio::task::JoinHandle<()>)
    where
        F: Fn(String, usize) -> Fut + Send + Sync + 'static,
        Fut: std::future::Future<Output = (u16, Vec<(&'static str, String)>, String)> + Send,
    {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("local_addr");
        let counter = Arc::new(AtomicUsize::new(0));
        let handler = Arc::new(handler);

        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let idx = counter.fetch_add(1, Ordering::SeqCst);
                let handler = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut raw = Vec::new();
                    let mut chunk = [0u8; 4096];
                    loop {
                        let n = socket.read(&mut chunk).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        raw.extend_from_slice(&chunk[..n]);
                        if raw.windows(4).any(|w| w == b"\r\n\r\n") {
                            break;
                        }
                    }
                    let req = String::from_utf8_lossy(&raw).to_string();
                    let (status, headers, body) = handler(req, idx).await;
                    let reason = match status {
                        200 => "OK",
                        429 => "Too Many Requests",
                        500 => "Internal Server Error",
                        503 => "Service Unavailable",
                        _ => "Unknown",
                    };
                    let mut resp = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
                        body.len()
                    );
                    for (k, v) in headers {
                        resp.push_str(&format!("{k}: {v}\r\n"));
                    }
                    resp.push_str("\r\n");
                    resp.push_str(&body);
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        (format!("http://{addr}"), handle)
    }

    #[test]
    fn parses_all_five_live_fixtures() {
        let categories = parse_categories(FIXTURE_CATEGORIES).expect("categories");
        assert_eq!(categories.len(), 64);
        assert_eq!(categories[0].id, 30335);
        assert_eq!(categories[0].name, "Alexandrina Sebastiane");
        assert!(categories[0].icon_url.is_some());
        assert_eq!(categories[0].item_count, Some(87));

        let index = parse_mod_index(FIXTURE_INDEX, 1).expect("index");
        assert_eq!(index.page, 1);
        assert_eq!(index.total_count, 5975);
        assert!(!index.is_completed);
        assert_eq!(index.records.len(), 15);
        let first = &index.records[0];
        assert_eq!(first.id, 742448);
        assert_eq!(first.name, "Pretty Kitty - Severian modbash and edits");
        assert_eq!(first.submitter_name, "CitrusJuju");
        assert!(first.thumb_url.as_deref().unwrap().starts_with("https://"));
        assert_eq!(first.category_id, Some(50548));
        assert_eq!(first.category_name.as_deref(), Some("Severian Lowell"));
        assert_eq!(first.profile_url, "https://gamebanana.com/mods/742448");

        let profile = parse_mod_profile(FIXTURE_PROFILE).expect("profile");
        assert_eq!(profile.id, 742448);
        assert_eq!(profile.submitter_name, "CitrusJuju");
        assert_eq!(profile.category_id, Some(50548));
        assert_eq!(profile.super_category_id, Some(CHARACTER_SKINS_CATEGORY_ID));
        assert!(!profile.preview_urls.is_empty());
        assert_eq!(profile.files.len(), 3);
        assert_eq!(profile.files[0].id, 1894971);
        assert_eq!(profile.files[0].name, "sevvymashupwhite.zip");
        assert_eq!(profile.files[0].size, 12025840);
        assert_eq!(
            profile.files[0].md5.as_deref(),
            Some("64661f3ab4b783485020562a7a7175f5")
        );

        let servers = parse_fileservers(FIXTURE_FILESERVERS).expect("fileservers");
        assert_eq!(servers.len(), 21);
        assert_eq!(servers[0].name, "filecache20");
        assert_eq!(servers[0].domain, "filecache20.gamebanana.com");
        assert_eq!(servers[0].state, "up");
        assert_eq!(servers[0].rate_bytes, 2813727);

        let item_dates =
            parse_core_item_data(&[742448, 742447], FIXTURE_CORE_ITEM_DATA).expect("core");
        assert_eq!(item_dates.len(), 2);
        assert_eq!(item_dates[0].mod_id, 742448);
        assert_eq!(
            item_dates[0].profile_url.as_deref(),
            Some("https://gamebanana.com/mods/742448")
        );
        assert_eq!(item_dates[0].mdate, 1795029753);
        assert_eq!(item_dates[0].files.len(), 3);
        assert_eq!(item_dates[1].mod_id, 742447);
        assert_eq!(item_dates[1].files.len(), 1);
    }

    #[tokio::test]
    async fn sqlite_cache_hit_ttl_expiration_and_stale_fallback() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("cache.db");

        let hits = Arc::new(AtomicUsize::new(0));
        let fail_mode = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let hits_clone = Arc::clone(&hits);
        let fail_clone = Arc::clone(&fail_mode);

        let (base_url, server_handle) = spawn_mock_server(move |_req, _idx| {
            let hits = Arc::clone(&hits_clone);
            let fail = fail_clone.load(Ordering::SeqCst);
            async move {
                hits.fetch_add(1, Ordering::SeqCst);
                if fail {
                    (500, vec![], r#"{"error":"upstream down"}"#.to_string())
                } else {
                    (200, vec![], FIXTURE_CATEGORIES.to_string())
                }
            }
        })
        .await;

        let client = GameBananaClient::with_endpoints(
            db_path,
            base_url.clone(),
            format!("{base_url}/Core/Item/Data"),
            Duration::from_millis(10),
        )
        .expect("client");

        // 1. Cold miss -> fetches from mock server.
        let cats1 = client
            .characters(CHARACTER_SKINS_CATEGORY_ID)
            .await
            .expect("first fetch");
        assert_eq!(cats1.len(), 64);
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // 2. Cache hit -> zero additional HTTP requests.
        let cats2 = client
            .characters(CHARACTER_SKINS_CATEGORY_ID)
            .await
            .expect("cache hit");
        assert_eq!(cats2.len(), 64);
        assert_eq!(hits.load(Ordering::SeqCst), 1);

        // 3. Force TTL expiration in SQLite while upstream fails -> stale fallback!
        {
            let conn = client.db.lock().unwrap();
            conn.execute(
                "UPDATE gb_cache SET fetched_at = 0 WHERE cache_key = ?1",
                params![format!("categories:{CHARACTER_SKINS_CATEGORY_ID}")],
            )
            .unwrap();
        }
        fail_mode.store(true, Ordering::SeqCst);

        let cats_stale = client
            .characters(CHARACTER_SKINS_CATEGORY_ID)
            .await
            .expect("stale fallback should succeed when upstream returns 500");
        assert_eq!(cats_stale.len(), 64);
        assert_eq!(hits.load(Ordering::SeqCst), 2);

        // 4. Recover upstream -> expired cache refreshes cleanly.
        fail_mode.store(false, Ordering::SeqCst);
        let cats_refreshed = client
            .characters(CHARACTER_SKINS_CATEGORY_ID)
            .await
            .expect("refresh after recovery");
        assert_eq!(cats_refreshed.len(), 64);
        assert_eq!(hits.load(Ordering::SeqCst), 3);

        server_handle.abort();
    }

    #[tokio::test]
    async fn bulk_mdate_chunks_caches_per_id_and_invalidates() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("cache.db");
        let request_batches = Arc::new(Mutex::new(Vec::<Vec<u64>>::new()));
        let batches_clone = Arc::clone(&request_batches);

        let (base_url, server_handle) = spawn_mock_server(move |req, _idx| {
            let batches = Arc::clone(&batches_clone);
            async move {
                let first_line = req.lines().next().unwrap_or("");
                let path_query = first_line.split_whitespace().nth(1).unwrap_or("");
                let parsed = url::Url::parse(&format!("http://localhost{path_query}")).unwrap();
                let ids: Vec<u64> = parsed
                    .query_pairs()
                    .filter(|(k, _)| k == "itemid[]")
                    .filter_map(|(_, v)| v.parse::<u64>().ok())
                    .collect();
                batches.lock().unwrap().push(ids.clone());

                let payload: Vec<serde_json::Value> = ids
                    .iter()
                    .map(|id| {
                        serde_json::json!([
                            format!("https://gamebanana.com/mods/{id}"),
                            1795000000i64 + (*id as i64),
                            {}
                        ])
                    })
                    .collect();
                (200, vec![], serde_json::to_string(&payload).unwrap())
            }
        })
        .await;

        let client = GameBananaClient::with_endpoints(
            db_path,
            base_url.clone(),
            format!("{base_url}/Core/Item/Data"),
            Duration::from_millis(10),
        )
        .expect("client");

        let ids: Vec<u64> = (1..=55).collect();
        let res = client.bulk_mdate(&ids).await.expect("bulk_mdate 55 ids");
        assert_eq!(res.len(), 55);
        assert_eq!(res[0].mod_id, 1);
        assert_eq!(res[54].mod_id, 55);

        {
            let recorded = request_batches.lock().unwrap();
            assert_eq!(recorded.len(), 2, "55 IDs must split into 50 + 5");
            assert_eq!(recorded[0].len(), 50);
            assert_eq!(recorded[1].len(), 5);
        }

        // Second call hits cache with zero requests.
        let res2 = client.bulk_mdate(&ids).await.expect("cached bulk_mdate");
        assert_eq!(res2.len(), 55);
        assert_eq!(request_batches.lock().unwrap().len(), 2);

        // Invalidate single mod_id -> only that mod_id is re-fetched.
        client.invalidate_mdate_cache(42).expect("invalidate 42");
        let res3 = client.bulk_mdate(&ids).await.expect("after invalidate");
        assert_eq!(res3.len(), 55);
        {
            let recorded = request_batches.lock().unwrap();
            assert_eq!(recorded.len(), 3);
            assert_eq!(recorded[2], vec![42]);
        }

        server_handle.abort();
    }

    #[tokio::test]
    async fn retries_on_429_and_503_then_succeeds() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("cache.db");
        let attempts = Arc::new(AtomicUsize::new(0));
        let attempts_clone = Arc::clone(&attempts);

        let (base_url, server_handle) = spawn_mock_server(move |_req, _idx| {
            let attempts = Arc::clone(&attempts_clone);
            async move {
                let n = attempts.fetch_add(1, Ordering::SeqCst);
                match n {
                    0 => (
                        429,
                        vec![("Retry-After", "0".to_string())],
                        "rate limited".into(),
                    ),
                    1 => (503, vec![], "temporarily unavailable".into()),
                    _ => (200, vec![], FIXTURE_FILESERVERS.to_string()),
                }
            }
        })
        .await;

        let client = GameBananaClient::with_endpoints(
            db_path,
            base_url.clone(),
            format!("{base_url}/Core/Item/Data"),
            Duration::from_millis(15),
        )
        .expect("client");

        let servers = client
            .fileservers()
            .await
            .expect("should succeed after retries");
        assert_eq!(servers.len(), 21);
        assert_eq!(attempts.load(Ordering::SeqCst), 3);

        server_handle.abort();
    }

    #[tokio::test]
    async fn rate_limiter_caps_10_requests_per_second() {
        let limiter = RateLimiter::new(10, Duration::from_secs(1));
        let start = tokio::time::Instant::now();
        for _ in 0..11 {
            limiter.acquire().await;
        }
        let elapsed = start.elapsed();
        assert!(
            elapsed >= Duration::from_millis(900),
            "11 acquisitions should take >= 900ms, took {:?}",
            elapsed
        );
    }

    #[test]
    fn index_parses_images_aspect_visibility_and_flags() {
        let json = r#"{"_aMetadata":{"_nRecordCount":1,"_bIsComplete":true},"_aRecords":[{
            "_idRow":1,"_sName":"A","_sProfileUrl":"https://gamebanana.com/mods/1",
            "_sInitialVisibility":"warn","_bHasContentRatings":true,"_bWasFeatured":true,
            "_aPreviewMedia":{"_aImages":[
              {"_sBaseUrl":"https://images.gamebanana.com/img/ss/mods","_sFile":"a.jpg",
               "_sFile100":"100-a.jpg","_sFile220":"220-a.jpg","_sFile530":"530-a.jpg",
               "_wFile530":530,"_hFile530":265,"_sFile800":"800-a.jpg"},
              {"_sBaseUrl":"https://images.gamebanana.com/img/ss/mods","_sFile":"b.jpg"}
            ]}}]}"#;
        let page = parse_mod_index(json, 1).expect("index");
        let m = &page.records[0];
        assert_eq!(m.visibility, "warn");
        assert!(m.has_content_ratings && m.was_featured);
        assert_eq!(m.thumb_aspect, Some(2.0));
        assert_eq!(m.image_urls.len(), 2);
        let first = &m.image_urls[0];
        assert_eq!(
            first.file_800.as_deref(),
            Some("https://images.gamebanana.com/img/ss/mods/800-a.jpg")
        );
        assert_eq!((first.w_530, first.h_530), (Some(530), Some(265)));
        assert_eq!(first.best_url(), first.file_800.as_deref());
        let second = &m.image_urls[1];
        assert_eq!(second.file_530, None);
        assert_eq!(second.best_url(), second.file.as_deref());

        // Real fixture: visibility and aspect come through for every record.
        let real = parse_mod_index(FIXTURE_INDEX, 1).expect("index");
        assert!(real.records.iter().all(|r| !r.visibility.is_empty()));
        assert!(real.records.iter().all(|r| !r.image_urls.is_empty()));
        assert!(real.records[0].thumb_aspect.is_some());
    }

    #[test]
    fn old_cache_payload_without_new_fields_still_deserializes() {
        let old = r#"{"id":1,"name":"A","submitter_name":"s","thumb_url":null,"like_count":0,
            "download_count":0,"view_count":0,"date_added":0,"date_modified":0,
            "profile_url":"u","category_id":null,"category_name":null}"#;
        let m: ModSummary = serde_json::from_str(old).expect("old cache row");
        assert!(m.image_urls.is_empty() && m.thumb_aspect.is_none());
    }

    #[test]
    fn profile_parses_content_ratings_and_counts() {
        let json = r#"{"_idRow":1,"_sName":"A","_sInitialVisibility":"warn",
            "_aContentRatings":{"st":"Sexual Themes","nu":"Nudity"},
            "_nDownloadCount":165,"_nLikeCount":33,"_nViewCount":5044,"_tsDateAdded":1794784409}"#;
        let p = parse_mod_profile(json).expect("profile");
        assert_eq!(p.visibility, "warn");
        assert_eq!(
            p.content_ratings,
            vec![
                ContentRating {
                    code: "nu".into(),
                    label: "Nudity".into()
                },
                ContentRating {
                    code: "st".into(),
                    label: "Sexual Themes".into()
                },
            ]
        );
        assert_eq!(
            (p.download_count, p.like_count, p.view_count),
            (165, 33, 5044)
        );
        assert_eq!(p.date_added, 1794784409);

        // PHP serializes an empty map as [], and the field may be absent.
        let empty = parse_mod_profile(r#"{"_idRow":1,"_sName":"A","_aContentRatings":[]}"#)
            .expect("profile");
        assert!(empty.content_ratings.is_empty());
        let fixture = parse_mod_profile(FIXTURE_PROFILE).expect("profile");
        assert!(!fixture.visibility.is_empty());
        assert!(!fixture.image_urls.is_empty());
    }

    #[test]
    fn parses_top_subs_and_root_categories() {
        let subs =
            parse_top_subs(include_str!("../../tests/fixtures/gb_topsubs.json")).expect("topsubs");
        assert_eq!(subs.len(), 4);
        assert_eq!(subs[0].id, 743515);
        assert_eq!(subs[0].name, "Cissia Mashup");
        assert_eq!(subs[0].period, "today");
        assert_eq!(subs[0].submitter, "fizzrin");
        assert_eq!(subs[0].visibility, "show");
        assert_eq!(subs[0].like_count, 28);
        assert_eq!(subs[0].root_category.as_deref(), Some("Character Skins"));
        assert!(subs[0].image_url.as_deref().unwrap().contains("800-90_"));
        assert!(subs[0].thumb_url.as_deref().unwrap().contains("220-90_"));

        let filtered = parse_top_subs(
            r#"[
                {"_idRow": 1, "_sModelName": "Mod", "_sName": "Real Mod"},
                {"_idRow": 2, "_sModelName": "Wip", "_sName": "Teaser WIP"},
                {"_idRow": 3, "_sModelName": "Request", "_sName": "Mod Request"}
            ]"#,
        )
        .expect("topsubs filter");
        assert_eq!(filtered.len(), 1);
        assert_eq!(filtered[0].id, 1);

        let roots =
            parse_root_categories(include_str!("../../tests/fixtures/gb_game_profile.json"))
                .expect("roots");
        assert_eq!(roots.len(), 4);
        assert_eq!(roots[0].id, 30305);
        assert_eq!(roots[0].name, "Character Skins");
        assert_eq!((roots[0].item_count, roots[0].category_count), (5351, 64));
        assert_eq!(roots[3].id, 30702);
        assert!(roots[3].icon_url.is_some());
    }

    #[test]
    fn parses_updates_with_and_without_changelog() {
        let json = r#"{"_aMetadata":{"_nRecordCount":7,"_nPerpage":3,"_bIsComplete":false},
          "_aRecords":[
            {"_idRow":465606,"_sName":"Bug Fix: Camera","_tsDateAdded":1792278067,
             "_sProfileUrl":"https://gamebanana.com/updates/465606","_sText":"",
             "_sVersion":"1.3.1","_aSubmitter":{"_sName":"x"},
             "_aChangeLog":[{"text":"Global: Fixed camera.","cat":"Bugfix"},{"text":" ","cat":"Bugfix"}]},
            {"_idRow":477490,"_sName":"Default skintone","_tsDateAdded":1795035932,
             "_sProfileUrl":"https://gamebanana.com/updates/477490",
             "_sText":"<p>Other than adding the moles</p>","_sVersion":"","_aChangeLog":[]},
            {"_idRow":1,"_sName":"Bare"}
          ]}"#;
        let page = parse_updates(json, 1).expect("updates");
        assert_eq!((page.total_count, page.is_completed, page.page), (7, false, 1));
        assert_eq!(page.records.len(), 3);
        let first = &page.records[0];
        assert_eq!(first.version.as_deref(), Some("1.3.1"));
        assert_eq!(
            first.changes,
            vec![ChangeLogEntry {
                text: "Global: Fixed camera.".into(),
                category: "Bugfix".into()
            }]
        );
        assert_eq!(first.text, None);
        let second = &page.records[1];
        assert_eq!(second.version, None);
        assert!(second.changes.is_empty());
        assert_eq!(second.text.as_deref(), Some("<p>Other than adding the moles</p>"));
        let bare = &page.records[2];
        assert_eq!((bare.version.as_ref(), bare.date_added), (None, 0));
    }

    #[tokio::test]
    async fn content_ratings_caches_per_id_and_omits_failures() {
        let dir = tempfile::tempdir().expect("tempdir");
        let hits = Arc::new(Mutex::new(HashMap::<u64, usize>::new()));
        let hits_clone = Arc::clone(&hits);
        let (base_url, server_handle) = spawn_mock_server(move |req, _idx| {
            let hits = Arc::clone(&hits_clone);
            async move {
                let path = req.split_whitespace().nth(1).unwrap_or("").to_string();
                let id: u64 = path
                    .trim_start_matches("/Mod/")
                    .trim_end_matches("/ProfilePage")
                    .parse()
                    .unwrap_or(0);
                *hits.lock().unwrap().entry(id).or_default() += 1;
                if id == 2 {
                    (500, vec![], r#"{"error":"down"}"#.to_string())
                } else {
                    let body = format!(
                        r#"{{"_idRow":{id},"_sName":"A","_aContentRatings":{{"sa":"Skimpy Attire"}}}}"#
                    );
                    (200, vec![], body)
                }
            }
        })
        .await;
        let client = GameBananaClient::with_endpoints(
            dir.path().join("cache.db"),
            base_url.clone(),
            format!("{base_url}/Core/Item/Data"),
            Duration::from_millis(10),
        )
        .expect("client");

        let sa = vec![ContentRating {
            code: "sa".into(),
            label: "Skimpy Attire".into(),
        }];
        for _ in 0..2 {
            let res = client.content_ratings(&[1, 2, 3, 1]).await.expect("ratings");
            assert_eq!(
                res,
                vec![
                    RatingsEntry { id: 1, ratings: sa.clone() },
                    RatingsEntry { id: 3, ratings: sa.clone() },
                ]
            );
        }
        {
            let hits = hits.lock().unwrap();
            assert_eq!(hits.get(&1), Some(&1), "second call must come from the cache");
            assert_eq!(hits.get(&3), Some(&1));
            assert_eq!(hits.get(&2), Some(&2), "a failed id is not cached");
        }

        let too_many: Vec<u64> = (1..=51).collect();
        let err = client.content_ratings(&too_many).await.unwrap_err();
        assert!(matches!(err, GbError::InvalidInput(_)));
        server_handle.abort();
    }

    #[tokio::test]
    async fn download_counts_batches_caches_and_omits_unknown() {
        let dir = tempfile::tempdir().expect("tempdir");
        let batches = Arc::new(Mutex::new(Vec::<Vec<u64>>::new()));
        let batches_clone = Arc::clone(&batches);
        let (base_url, server_handle) = spawn_mock_server(move |req, _idx| {
            let batches = Arc::clone(&batches_clone);
            async move {
                let path_query = req.lines().next().unwrap_or("").split_whitespace().nth(1).unwrap_or("");
                let parsed = url::Url::parse(&format!("http://localhost{path_query}")).unwrap();
                let ids: Vec<u64> = parsed
                    .query_pairs()
                    .filter(|(k, _)| k == "itemid[]")
                    .filter_map(|(_, v)| v.parse::<u64>().ok())
                    .collect();
                batches.lock().unwrap().push(ids.clone());
                let payload: Vec<serde_json::Value> = ids
                    .iter()
                    .map(|id| {
                        if *id == 2 {
                            serde_json::json!({"error": "doesn't exist", "error_code": "INVALID_PARAMS"})
                        } else {
                            serde_json::json!({"downloads": id * 100})
                        }
                    })
                    .collect();
                (200, vec![], serde_json::to_string(&payload).unwrap())
            }
        })
        .await;
        let client = GameBananaClient::with_endpoints(
            dir.path().join("cache.db"),
            base_url.clone(),
            format!("{base_url}/Core/Item/Data"),
            Duration::from_millis(10),
        )
        .expect("client");

        let res = client.download_counts(&[1, 2, 3, 1]).await.expect("counts");
        assert_eq!(
            res,
            vec![
                DownloadCountEntry { id: 1, download_count: 100 },
                DownloadCountEntry { id: 3, download_count: 300 },
            ]
        );
        // 1 and 3 come from the cache; only 2 (never cached) and the new 4 hit the network.
        let res = client.download_counts(&[1, 2, 3, 4]).await.expect("counts");
        assert_eq!(res.len(), 3);
        {
            let batches = batches.lock().unwrap();
            assert_eq!(batches.len(), 2, "one request per call");
            assert_eq!(batches[0], vec![1, 2, 3]);
            assert_eq!(batches[1], vec![2, 4]);
        }
        server_handle.abort();
    }

    #[tokio::test]
    async fn list_featured_sends_filter_and_validates_per_page() {
        let dir = tempfile::tempdir().expect("tempdir");
        let seen = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen_clone = Arc::clone(&seen);
        let (base_url, server_handle) = spawn_mock_server(move |req, _idx| {
            let seen = Arc::clone(&seen_clone);
            async move {
                seen.lock()
                    .unwrap()
                    .push(req.lines().next().unwrap_or("").to_string());
                (200, vec![], FIXTURE_INDEX.to_string())
            }
        })
        .await;
        let client = GameBananaClient::with_endpoints(
            dir.path().join("cache.db"),
            base_url.clone(),
            format!("{base_url}/Core/Item/Data"),
            Duration::from_millis(10),
        )
        .expect("client");

        client
            .list_mods_ext(None, 1, Sort::MostLiked, None, 50, true)
            .await
            .expect("featured");
        let line = seen.lock().unwrap()[0].clone();
        assert!(
            line.contains("Generic_WasFeatured%5D=true")
                || line.contains("Generic_WasFeatured]=true")
        );
        assert!(line.contains("_nPerpage=50"));
        assert!(line.contains("Generic_MostLiked"));

        for bad in [0, 51] {
            let err = client
                .list_mods_ext(None, 1, Sort::Recent, None, bad, false)
                .await
                .unwrap_err();
            assert!(matches!(err, GbError::InvalidInput(_)));
        }
        server_handle.abort();
    }
}

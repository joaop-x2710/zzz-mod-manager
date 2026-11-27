use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use thiserror::Error;

pub const ZZZ_GAME_ID: u64 = 19567;
pub const CHARACTER_SKINS_CATEGORY_ID: u32 = 30305;

#[derive(Debug, Error)]
pub enum GbError {
    #[error("HTTP request failed: {0}")]
    Http(#[from] reqwest::Error),

    #[error("GameBanana API returned HTTP {status}: {message}")]
    HttpStatus { status: u16, message: String },

    #[error("Failed to parse JSON response: {0}")]
    Json(#[from] serde_json::Error),

    #[error("Cache database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("Invalid input or response shape: {0}")]
    InvalidInput(String),

    #[error("Cache database lock poisoned")]
    LockPoisoned,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Category {
    pub id: u32,
    pub name: String,
    pub icon_url: Option<String>,
    pub item_count: Option<u64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum Sort {
    Recent,
    Popular,
    Updated,
    MostLiked,
    MostViewed,
    Oldest,
}

impl Sort {
    pub fn as_index_sort(&self) -> &'static str {
        match self {
            Sort::Recent => "Generic_Newest",
            Sort::Popular => "Generic_MostDownloaded",
            Sort::Updated => "Generic_LatestUpdated",
            Sort::MostLiked => "Generic_MostLiked",
            Sort::MostViewed => "Generic_MostViewed",
            Sort::Oldest => "Generic_Oldest",
        }
    }

    pub fn as_subfeed_sort(&self) -> &'static str {
        match self {
            Sort::Recent => "new",
            Sort::Popular => "default",
            Sort::Updated => "updated",
            // Subfeed only knows default/new/updated, so these are the closest approximations.
            Sort::MostLiked | Sort::MostViewed => "default",
            Sort::Oldest => "new",
        }
    }

    pub fn cache_key(&self) -> &'static str {
        match self {
            Sort::Recent => "recent",
            Sort::Popular => "popular",
            Sort::Updated => "updated",
            Sort::MostLiked => "liked",
            Sort::MostViewed => "viewed",
            Sort::Oldest => "oldest",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct GbImage {
    pub file: Option<String>,
    pub file_100: Option<String>,
    pub file_220: Option<String>,
    pub file_530: Option<String>,
    pub file_800: Option<String>,
    pub w_530: Option<u32>,
    pub h_530: Option<u32>,
}

impl GbImage {
    /// Best variant for a saved gallery copy: 800px, else 530px, else the original.
    pub fn best_url(&self) -> Option<&str> {
        self.file_800
            .as_deref()
            .or(self.file_530.as_deref())
            .or(self.file.as_deref())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ContentRating {
    pub code: String,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RatingsEntry {
    pub id: u64,
    pub ratings: Vec<ContentRating>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RootCategory {
    pub id: u32,
    pub name: String,
    pub item_count: u64,
    pub category_count: u64,
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TopSub {
    pub id: u64,
    pub name: String,
    pub profile_url: String,
    pub image_url: Option<String>,
    pub thumb_url: Option<String>,
    pub period: String,
    pub visibility: String,
    pub submitter: String,
    pub like_count: u64,
    pub root_category: Option<String>,
}

// No Eq: thumb_aspect is a float.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ModSummary {
    pub id: u64,
    pub name: String,
    pub submitter_name: String,
    pub thumb_url: Option<String>,
    pub like_count: u64,
    pub download_count: u64,
    pub view_count: u64,
    pub date_added: i64,
    pub date_modified: i64,
    pub profile_url: String,
    pub category_id: Option<u32>,
    pub category_name: Option<String>,
    #[serde(default)]
    pub root_category_id: Option<u32>,
    #[serde(default)]
    pub visibility: String,
    #[serde(default)]
    pub has_content_ratings: bool,
    #[serde(default)]
    pub was_featured: bool,
    #[serde(default)]
    pub image_urls: Vec<GbImage>,
    #[serde(default)]
    pub thumb_aspect: Option<f32>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Page<T> {
    pub records: Vec<T>,
    pub total_count: u64,
    pub is_completed: bool,
    pub page: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GbRemoteFile {
    pub id: u64,
    pub name: String,
    pub size: u64,
    pub download_url: String,
    pub md5: Option<String>,
    pub date_added: i64,
    pub description: Option<String>,
    pub download_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ModProfile {
    pub id: u64,
    pub name: String,
    pub description: Option<String>,
    pub submitter_name: String,
    pub category_id: Option<u32>,
    pub category_name: Option<String>,
    pub super_category_id: Option<u32>,
    pub preview_urls: Vec<String>,
    pub files: Vec<GbRemoteFile>,
    pub date_modified: i64,
    pub profile_url: String,
    #[serde(default)]
    pub content_ratings: Vec<ContentRating>,
    #[serde(default)]
    pub visibility: String,
    #[serde(default)]
    pub download_count: u64,
    #[serde(default)]
    pub like_count: u64,
    #[serde(default)]
    pub view_count: u64,
    #[serde(default)]
    pub date_added: i64,
    #[serde(default)]
    pub image_urls: Vec<GbImage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FileServer {
    pub name: String,
    pub domain: String,
    pub state: String,
    pub rate_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DownloadCountEntry {
    pub id: u64,
    pub download_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChangeLogEntry {
    pub text: String,
    pub category: String,
}

/// One post from a mod's Updates feed (its changelog).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ModUpdate {
    pub id: u64,
    pub name: String,
    pub version: Option<String>,
    pub date_added: i64,
    pub profile_url: String,
    pub changes: Vec<ChangeLogEntry>,
    /// Raw HTML body; the frontend turns it into plain text.
    pub text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ItemDate {
    pub mod_id: u64,
    pub profile_url: Option<String>,
    pub mdate: i64,
    pub files: Vec<GbRemoteFile>,
}

// ---------------------------------------------------------------------------
// Raw GameBanana wire deserializers & converters
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct RawCategory {
    #[serde(rename = "_idRow")]
    id: u32,
    #[serde(rename = "_sName")]
    name: String,
    #[serde(rename = "_sIconUrl", default)]
    icon_url: Option<String>,
    #[serde(rename = "_nItemCount", default)]
    item_count: Option<u64>,
    #[serde(rename = "_bIsObsolete", default)]
    is_obsolete: bool,
}

#[derive(Debug, Deserialize)]
struct RawMetadata {
    #[serde(rename = "_nRecordCount", default)]
    record_count: u64,
    #[serde(rename = "_bIsComplete", default)]
    is_complete: bool,
}

#[derive(Debug, Deserialize)]
struct RawSubmitter {
    #[serde(rename = "_sName", default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct RawCategoryRef {
    #[serde(rename = "_idRow", default)]
    id: Option<u32>,
    #[serde(rename = "_sName", default)]
    name: Option<String>,
    #[serde(rename = "_sProfileUrl", default)]
    profile_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawPreviewImage {
    #[serde(rename = "_sBaseUrl", default)]
    base_url: Option<String>,
    #[serde(rename = "_sFile", default)]
    file: Option<String>,
    #[serde(rename = "_sFile530", default)]
    file_530: Option<String>,
    #[serde(rename = "_sFile220", default)]
    file_220: Option<String>,
    #[serde(rename = "_sFile100", default)]
    file_100: Option<String>,
    #[serde(rename = "_sFile800", default)]
    file_800: Option<String>,
    #[serde(rename = "_wFile530", default)]
    w_530: Option<u32>,
    #[serde(rename = "_hFile530", default)]
    h_530: Option<u32>,
}

#[derive(Debug, Deserialize)]
struct RawPreviewMedia {
    #[serde(rename = "_aImages", default)]
    images: Vec<RawPreviewImage>,
}

#[derive(Debug, Deserialize)]
struct RawModRecord {
    #[serde(rename = "_idRow")]
    id: u64,
    #[serde(rename = "_sName")]
    name: String,
    #[serde(rename = "_sProfileUrl", default)]
    profile_url: String,
    #[serde(rename = "_tsDateAdded", default)]
    date_added: i64,
    #[serde(rename = "_tsDateModified", default)]
    date_modified: Option<i64>,
    #[serde(rename = "_tsDateUpdated", default)]
    date_updated: Option<i64>,
    #[serde(rename = "_nLikeCount", default)]
    like_count: u64,
    #[serde(rename = "_nDownloadCount", default)]
    download_count: u64,
    #[serde(rename = "_nViewCount", default)]
    view_count: u64,
    #[serde(rename = "_aSubmitter", default)]
    submitter: Option<RawSubmitter>,
    #[serde(rename = "_aPreviewMedia", default)]
    preview_media: Option<RawPreviewMedia>,
    #[serde(rename = "_aSubCategory", default)]
    sub_category: Option<RawCategoryRef>,
    #[serde(rename = "_aRootCategory", default)]
    root_category: Option<RawCategoryRef>,
    #[serde(rename = "_sInitialVisibility", default)]
    visibility: Option<String>,
    #[serde(rename = "_bHasContentRatings", default)]
    has_content_ratings: bool,
    #[serde(rename = "_bWasFeatured", default)]
    was_featured: bool,
}

#[derive(Debug, Deserialize)]
struct RawIndexResponse {
    #[serde(rename = "_aMetadata")]
    metadata: RawMetadata,
    #[serde(rename = "_aRecords", default)]
    records: Vec<RawModRecord>,
}

#[derive(Debug, Deserialize)]
struct RawGbFile {
    #[serde(rename = "_idRow")]
    id: u64,
    #[serde(rename = "_sFile")]
    name: String,
    #[serde(rename = "_nFilesize", default)]
    size: u64,
    #[serde(rename = "_sDownloadUrl")]
    download_url: String,
    #[serde(rename = "_sMd5Checksum", default)]
    md5: Option<String>,
    #[serde(rename = "_tsDateAdded", default)]
    date_added: i64,
    #[serde(rename = "_sDescription", default)]
    description: Option<String>,
    #[serde(rename = "_nDownloadCount", default)]
    download_count: Option<u64>,
}

impl From<RawGbFile> for GbRemoteFile {
    fn from(raw: RawGbFile) -> Self {
        Self {
            id: raw.id,
            name: raw.name,
            size: raw.size,
            download_url: raw.download_url,
            md5: non_empty(raw.md5),
            date_added: raw.date_added,
            description: non_empty(raw.description),
            download_count: raw.download_count,
        }
    }
}

#[derive(Debug, Deserialize)]
struct RawProfileResponse {
    #[serde(rename = "_idRow")]
    id: u64,
    #[serde(rename = "_sName")]
    name: String,
    #[serde(rename = "_sText", default)]
    text: Option<String>,
    #[serde(rename = "_sDescription", default)]
    description: Option<String>,
    #[serde(rename = "_aSubmitter", default)]
    submitter: Option<RawSubmitter>,
    #[serde(rename = "_aCategory", default)]
    category: Option<RawCategoryRef>,
    #[serde(rename = "_aSuperCategory", default)]
    super_category: Option<RawCategoryRef>,
    #[serde(rename = "_aPreviewMedia", default)]
    preview_media: Option<RawPreviewMedia>,
    #[serde(rename = "_aFiles", default)]
    files: Vec<RawGbFile>,
    #[serde(rename = "_tsDateModified", default)]
    date_modified: Option<i64>,
    #[serde(rename = "_tsDateAdded", default)]
    date_added: i64,
    #[serde(rename = "_sProfileUrl", default)]
    profile_url: String,
    // An object (code to label) when present; PHP serializes "none" as [].
    #[serde(rename = "_aContentRatings", default)]
    content_ratings: Option<serde_json::Value>,
    #[serde(rename = "_sInitialVisibility", default)]
    visibility: Option<String>,
    #[serde(rename = "_nDownloadCount", default)]
    download_count: u64,
    #[serde(rename = "_nLikeCount", default)]
    like_count: u64,
    #[serde(rename = "_nViewCount", default)]
    view_count: u64,
}

#[derive(Debug, Deserialize)]
struct RawChangeLogEntry {
    #[serde(default)]
    text: String,
    #[serde(default)]
    cat: String,
}

#[derive(Debug, Deserialize)]
struct RawUpdate {
    #[serde(rename = "_idRow")]
    id: u64,
    #[serde(rename = "_sName", default)]
    name: String,
    #[serde(rename = "_sVersion", default)]
    version: Option<String>,
    #[serde(rename = "_tsDateAdded", default)]
    date_added: i64,
    #[serde(rename = "_sProfileUrl", default)]
    profile_url: String,
    #[serde(rename = "_aChangeLog", default)]
    changes: Vec<RawChangeLogEntry>,
    #[serde(rename = "_sText", default)]
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawUpdatesResponse {
    #[serde(rename = "_aMetadata")]
    metadata: RawMetadata,
    #[serde(rename = "_aRecords", default)]
    records: Vec<RawUpdate>,
}

#[derive(Debug, Deserialize)]
struct RawRootCategory {
    #[serde(rename = "_idRow")]
    id: u32,
    #[serde(rename = "_sName")]
    name: String,
    #[serde(rename = "_nItemCount", default)]
    item_count: u64,
    #[serde(rename = "_nCategoryCount", default)]
    category_count: u64,
    #[serde(rename = "_sIconUrl", default)]
    icon_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawGameProfile {
    #[serde(rename = "_aModRootCategories", default)]
    root_categories: Vec<RawRootCategory>,
}

#[derive(Debug, Deserialize)]
struct RawTopSub {
    #[serde(rename = "_idRow")]
    id: u64,
    #[serde(rename = "_sModelName", default)]
    model_name: String,
    #[serde(rename = "_sName")]
    name: String,
    #[serde(rename = "_sProfileUrl", default)]
    profile_url: String,
    #[serde(rename = "_sImageUrl", default)]
    image_url: Option<String>,
    #[serde(rename = "_sThumbnailUrl", default)]
    thumb_url: Option<String>,
    #[serde(rename = "_sPeriod", default)]
    period: String,
    #[serde(rename = "_sInitialVisibility", default)]
    visibility: Option<String>,
    #[serde(rename = "_aSubmitter", default)]
    submitter: Option<RawSubmitter>,
    #[serde(rename = "_nLikeCount", default)]
    like_count: u64,
    #[serde(rename = "_aRootCategory", default)]
    root_category: Option<RawCategoryRef>,
}

#[derive(Debug, Deserialize)]
struct RawRateWindow {
    #[serde(rename = "_fRate", default)]
    rate: f64,
}

#[derive(Debug, Deserialize)]
struct RawFileserverStats {
    #[serde(rename = "_a10min", default)]
    ten_min: Option<RawRateWindow>,
    #[serde(rename = "_a1hr", default)]
    one_hr: Option<RawRateWindow>,
}

#[derive(Debug, Deserialize)]
struct RawFileserverRecord {
    #[serde(rename = "_sDomain")]
    domain: String,
    #[serde(rename = "_sState", default)]
    state: String,
    #[serde(rename = "_aStats", default)]
    stats: Option<RawFileserverStats>,
}

#[derive(Debug, Deserialize)]
struct RawFileserversResponse {
    #[serde(rename = "_aRecords", default)]
    records: Vec<RawFileserverRecord>,
}

fn non_empty(value: Option<String>) -> Option<String> {
    value.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn join_image_url(base: Option<&str>, file: Option<&str>) -> Option<String> {
    let base = base.map(str::trim).filter(|s| !s.is_empty())?;
    let file = file.map(str::trim).filter(|s| !s.is_empty())?;
    Some(format!(
        "{}/{}",
        base.trim_end_matches('/'),
        file.trim_start_matches('/')
    ))
}

fn category_id_from_ref(cat: &RawCategoryRef) -> Option<u32> {
    cat.id.or_else(|| {
        cat.profile_url
            .as_deref()
            .and_then(|url| url.trim_end_matches('/').rsplit('/').next())
            .and_then(|seg| seg.parse::<u32>().ok())
    })
}

fn gb_images(media: Option<&RawPreviewMedia>) -> Vec<GbImage> {
    let Some(media) = media else {
        return Vec::new();
    };
    media
        .images
        .iter()
        .map(|img| {
            let base = img.base_url.as_deref();
            let join = |f: &Option<String>| join_image_url(base, f.as_deref());
            GbImage {
                file: join(&img.file),
                file_100: join(&img.file_100),
                file_220: join(&img.file_220),
                file_530: join(&img.file_530),
                file_800: join(&img.file_800),
                w_530: img.w_530,
                h_530: img.h_530,
            }
        })
        .collect()
}

fn parse_content_ratings(value: Option<&serde_json::Value>) -> Vec<ContentRating> {
    let Some(serde_json::Value::Object(map)) = value else {
        return Vec::new();
    };
    let mut ratings: Vec<ContentRating> = map
        .iter()
        .filter_map(|(code, label)| {
            Some(ContentRating {
                code: code.clone(),
                label: label.as_str()?.to_string(),
            })
        })
        .collect();
    ratings.sort_by(|a, b| a.code.cmp(&b.code));
    ratings
}

pub(crate) fn parse_root_categories(json: &str) -> Result<Vec<RootCategory>, GbError> {
    let raw: RawGameProfile = serde_json::from_str(json)?;
    Ok(raw
        .root_categories
        .into_iter()
        .map(|c| RootCategory {
            id: c.id,
            name: c.name,
            item_count: c.item_count,
            category_count: c.category_count,
            icon_url: non_empty(c.icon_url),
        })
        .collect())
}

pub(crate) fn parse_top_subs(json: &str) -> Result<Vec<TopSub>, GbError> {
    let raw: Vec<RawTopSub> = serde_json::from_str(json)?;
    Ok(raw
        .into_iter()
        // TopSubs includes non-Mod submissions (Wip, Request, Thread) whose IDs collide with Mod IDs.
        .filter(|t| {
            t.model_name.eq_ignore_ascii_case("Mod")
                || (t.model_name.is_empty() && t.profile_url.contains("/mods/"))
        })
        .map(|t| TopSub {
            id: t.id,
            name: t.name,
            profile_url: t.profile_url,
            image_url: non_empty(t.image_url),
            thumb_url: non_empty(t.thumb_url),
            period: t.period,
            visibility: t.visibility.unwrap_or_default(),
            submitter: t.submitter.map(|s| s.name).unwrap_or_default(),
            like_count: t.like_count,
            root_category: t.root_category.and_then(|c| non_empty(c.name)),
        })
        .collect())
}

pub(crate) fn parse_categories(json: &str) -> Result<Vec<Category>, GbError> {
    let raw: Vec<RawCategory> = serde_json::from_str(json)?;
    Ok(raw
        .into_iter()
        .filter(|c| !c.is_obsolete)
        .map(|c| Category {
            id: c.id,
            name: c.name,
            icon_url: non_empty(c.icon_url),
            item_count: c.item_count,
        })
        .collect())
}

pub(crate) fn parse_mod_index(json: &str, page: u32) -> Result<Page<ModSummary>, GbError> {
    let raw: RawIndexResponse = serde_json::from_str(json)?;
    let records = raw
        .records
        .into_iter()
        .map(|r| {
            let thumb_url = r
                .preview_media
                .as_ref()
                .and_then(|pm| pm.images.first())
                .and_then(|img| {
                    let chosen = img
                        .file_530
                        .as_deref()
                        .or(img.file_220.as_deref())
                        .or(img.file.as_deref());
                    join_image_url(img.base_url.as_deref(), chosen)
                });
            let image_urls = gb_images(r.preview_media.as_ref());
            let thumb_aspect = r
                .preview_media
                .as_ref()
                .and_then(|pm| pm.images.first())
                .and_then(|img| match (img.w_530, img.h_530) {
                    (Some(w), Some(h)) if w > 0 && h > 0 => Some(w as f32 / h as f32),
                    _ => None,
                });
            let cat_ref = r.sub_category.as_ref().or(r.root_category.as_ref());
            let category_id = cat_ref.and_then(category_id_from_ref);
            let category_name = cat_ref.and_then(|c| non_empty(c.name.clone()));

            ModSummary {
                id: r.id,
                name: r.name,
                submitter_name: r.submitter.map(|s| s.name).unwrap_or_default(),
                thumb_url,
                like_count: r.like_count,
                download_count: r.download_count,
                view_count: r.view_count,
                date_added: r.date_added,
                date_modified: r.date_modified.or(r.date_updated).unwrap_or(r.date_added),
                profile_url: r.profile_url,
                category_id,
                category_name,
                root_category_id: r.root_category.as_ref().and_then(category_id_from_ref),
                visibility: r.visibility.unwrap_or_default(),
                has_content_ratings: r.has_content_ratings,
                was_featured: r.was_featured,
                image_urls,
                thumb_aspect,
            }
        })
        .collect();

    Ok(Page {
        records,
        total_count: raw.metadata.record_count,
        is_completed: raw.metadata.is_complete,
        page,
    })
}

pub(crate) fn parse_mod_profile(json: &str) -> Result<ModProfile, GbError> {
    let raw: RawProfileResponse = serde_json::from_str(json)?;
    let image_urls = gb_images(raw.preview_media.as_ref());
    let content_ratings = parse_content_ratings(raw.content_ratings.as_ref());
    let preview_urls = raw
        .preview_media
        .map(|pm| {
            pm.images
                .into_iter()
                .filter_map(|img| {
                    let chosen = img
                        .file
                        .as_deref()
                        .or(img.file_530.as_deref())
                        .or(img.file_220.as_deref());
                    join_image_url(img.base_url.as_deref(), chosen)
                })
                .collect()
        })
        .unwrap_or_default();

    let category_id = raw.category.as_ref().and_then(category_id_from_ref);
    let category_name = raw.category.and_then(|c| non_empty(c.name));
    let super_category_id = raw.super_category.as_ref().and_then(category_id_from_ref);

    Ok(ModProfile {
        id: raw.id,
        name: raw.name,
        description: non_empty(raw.text).or_else(|| non_empty(raw.description)),
        submitter_name: raw.submitter.map(|s| s.name).unwrap_or_default(),
        category_id,
        category_name,
        super_category_id,
        preview_urls,
        files: raw.files.into_iter().map(GbRemoteFile::from).collect(),
        date_modified: raw.date_modified.unwrap_or(raw.date_added),
        profile_url: raw.profile_url,
        content_ratings,
        visibility: raw.visibility.unwrap_or_default(),
        download_count: raw.download_count,
        like_count: raw.like_count,
        view_count: raw.view_count,
        date_added: raw.date_added,
        image_urls,
    })
}

pub(crate) fn parse_updates(json: &str, page: u32) -> Result<Page<ModUpdate>, GbError> {
    let raw: RawUpdatesResponse = serde_json::from_str(json)?;
    let records = raw
        .records
        .into_iter()
        .map(|r| ModUpdate {
            id: r.id,
            name: r.name,
            version: non_empty(r.version),
            date_added: r.date_added,
            profile_url: r.profile_url,
            changes: r
                .changes
                .into_iter()
                .filter(|c| !c.text.trim().is_empty())
                .map(|c| ChangeLogEntry {
                    text: c.text,
                    category: c.cat,
                })
                .collect(),
            text: non_empty(r.text),
        })
        .collect();
    Ok(Page {
        records,
        total_count: raw.metadata.record_count,
        is_completed: raw.metadata.is_complete,
        page,
    })
}

pub(crate) fn parse_fileservers(json: &str) -> Result<Vec<FileServer>, GbError> {
    let raw: RawFileserversResponse = serde_json::from_str(json)?;
    Ok(raw
        .records
        .into_iter()
        .map(|r| {
            let rate = r
                .stats
                .as_ref()
                .and_then(|s| s.ten_min.as_ref().or(s.one_hr.as_ref()))
                .map(|w| w.rate.max(0.0).round() as u64)
                .unwrap_or(0);
            let domain = if r.domain.contains('.') {
                r.domain.clone()
            } else {
                format!("{}.gamebanana.com", r.domain)
            };
            FileServer {
                name: r.domain,
                domain,
                state: r.state,
                rate_bytes: rate,
            }
        })
        .collect())
}

pub(crate) fn parse_core_item_data(mod_ids: &[u64], json: &str) -> Result<Vec<ItemDate>, GbError> {
    let rows: Vec<serde_json::Value> = serde_json::from_str(json)?;
    if rows.len() < mod_ids.len() {
        return Err(GbError::InvalidInput(format!(
            "Core/Item/Data returned {} rows for {} requested mod IDs",
            rows.len(),
            mod_ids.len()
        )));
    }

    let mut out = Vec::with_capacity(mod_ids.len());
    for (&mod_id, row) in mod_ids.iter().zip(rows) {
        let Some(cols) = row.as_array() else {
            out.push(ItemDate {
                mod_id,
                profile_url: None,
                mdate: 0,
                files: Vec::new(),
            });
            continue;
        };

        let profile_url = cols
            .first()
            .and_then(|v| v.as_str())
            .and_then(|s| non_empty(Some(s.to_string())));

        let mdate = cols
            .get(1)
            .and_then(|v| {
                v.as_i64()
                    .or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok()))
            })
            .unwrap_or(0);

        let mut files: Vec<GbRemoteFile> = match cols.get(2) {
            Some(serde_json::Value::Object(map)) => {
                let raw_map: HashMap<String, RawGbFile> =
                    serde_json::from_value(serde_json::Value::Object(map.clone()))?;
                raw_map.into_values().map(GbRemoteFile::from).collect()
            }
            Some(serde_json::Value::Array(arr)) => {
                let raw_vec: Vec<RawGbFile> =
                    serde_json::from_value(serde_json::Value::Array(arr.clone()))?;
                raw_vec.into_iter().map(GbRemoteFile::from).collect()
            }
            _ => Vec::new(),
        };
        files.sort_by_key(|f| f.id);

        out.push(ItemDate {
            mod_id,
            profile_url,
            mdate,
            files,
        });
    }

    Ok(out)
}

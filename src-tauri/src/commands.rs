use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use futures::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use url::Url;

use crate::download::{self, DownloadManager, GbFile, Job};
use crate::gamebanana::{
    CHARACTER_SKINS_CATEGORY_ID, Category, GameBananaClient, GbImage, GbRemoteFile, ItemDate,
    DownloadCountEntry, ModProfile, ModSummary, ModUpdate, Page, RatingsEntry, RootCategory, Sort, TopSub,
};
use crate::ini::conflicts::{ConflictIndex, ConflictReport};
use crate::ini::keybinds::{self, KeybindIndex, ModKeybind};
use crate::ini::overlaps::{self, LAST_LOADED_WINS, OverlapGroup, OverlapIndex};
use crate::library::{self, ModEntry, ZmmMeta};
use crate::updates;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConflictPolicy {
    Replace,
    KeepBoth,
}

fn default_download_mode() -> download::Mode {
    download::Mode::Automatic
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Settings {
    pub mods_dir: Option<PathBuf>,
    #[serde(default = "default_download_mode")]
    pub download_mode: download::Mode,
    #[serde(default)]
    pub conflict_policy_remembered: Option<ConflictPolicy>,
    #[serde(default)]
    pub xxmi_exe: Option<PathBuf>,
}

impl Default for Settings {
    fn default() -> Self {
        let det = crate::xxmi::detect_xxmi(None, None);
        Self {
            mods_dir: det.mods_dir.or_else(library::default_mods_dir),
            download_mode: download::Mode::Automatic,
            conflict_policy_remembered: None,
            xxmi_exe: det.xxmi_exe,
        }
    }
}

/// Manages `settings.json` persistence with a write gate that refuses to overwrite
/// corrupt or unreadable settings files.
pub struct SettingsStore {
    pub path: PathBuf,
    pub settings: Settings,
    pub corrupt: bool,
}

impl SettingsStore {
    pub fn load(app_data_dir: &Path) -> Self {
        let path = app_data_dir.join("settings.json");
        match fs::symlink_metadata(&path) {
            Err(e) if e.kind() == ErrorKind::NotFound => Self {
                path,
                settings: Settings::default(),
                corrupt: false,
            },
            Err(_) => Self {
                path,
                settings: Settings::default(),
                corrupt: true,
            },
            Ok(_) => match fs::read_to_string(&path) {
                Ok(raw) => match serde_json::from_str::<Settings>(&raw) {
                    Ok(settings) => Self {
                        path,
                        settings,
                        corrupt: false,
                    },
                    Err(_) => Self {
                        path,
                        settings: Settings::default(),
                        corrupt: true,
                    },
                },
                Err(_) => Self {
                    path,
                    settings: Settings::default(),
                    corrupt: true,
                },
            },
        }
    }

    pub fn save(&self) -> Result<(), String> {
        if self.corrupt {
            return Err(format!(
                "Refusing to overwrite corrupt settings file at {}",
                self.path.display()
            ));
        }
        if let Some(parent) = self.path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp_path = self
            .path
            .with_file_name(format!(".settings.json.tmp.{:016x}", fastrand::u64(..)));
        let json = serde_json::to_string_pretty(&self.settings).map_err(|e| e.to_string())?;
        if let Err(err) = fs::write(&tmp_path, json) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.to_string());
        }
        if let Err(err) = fs::rename(&tmp_path, &self.path) {
            let _ = fs::remove_file(&tmp_path);
            return Err(err.to_string());
        }
        Ok(())
    }

    pub fn to_dto(&self) -> SettingsDto {
        let det = crate::xxmi::detect_xxmi(
            self.settings.mods_dir.as_deref(),
            self.settings.xxmi_exe.as_deref(),
        );
        SettingsDto {
            mods_dir: self
                .settings
                .mods_dir
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            mods_dir_exists: self.settings.mods_dir.as_ref().is_some_and(|p| p.is_dir()),
            download_mode: self.settings.download_mode,
            conflict_policy_remembered: self.settings.conflict_policy_remembered,
            settings_corrupt: self.corrupt,
            xxmi_exe: self
                .settings
                .xxmi_exe
                .as_ref()
                .or(det.xxmi_exe.as_ref())
                .map(|p| p.to_string_lossy().into_owned()),
            zzmi_status: det.status,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SettingsDto {
    pub mods_dir: Option<String>,
    pub mods_dir_exists: bool,
    pub download_mode: download::Mode,
    pub conflict_policy_remembered: Option<ConflictPolicy>,
    pub settings_corrupt: bool,
    pub xxmi_exe: Option<String>,
    pub zzmi_status: crate::xxmi::ZzmiStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LibraryModDto {
    pub id: String,
    pub folder_name: String,
    pub display_name: String,
    pub path: String,
    pub group: Option<String>,
    pub enabled: bool,
    pub character: String,
    pub character_id: Option<u32>,
    pub preview_path: Option<String>,
    #[serde(default)]
    pub preview_paths: Vec<String>,
    pub meta: Option<ZmmMeta>,
    pub meta_corrupt: bool,
    pub has_update: bool,
    pub update_file: Option<GbRemoteFile>,
    pub conflicts: Vec<ConflictReport>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ToggleOutcome {
    Toggled {
        mod_entry: Box<LibraryModDto>,
        disabled_ids: Vec<String>,
    },
    Conflict {
        conflicts: Vec<ConflictReport>,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportErrorEvent {
    pub job_id: u64,
    pub mod_id: u64,
    pub file_name: String,
    pub error: String,
}

pub struct AppState {
    pub settings: Arc<Mutex<SettingsStore>>,
    pub gb: Arc<GameBananaClient>,
    pub downloader: DownloadManager,
    pub conflicts: Arc<Mutex<ConflictIndex>>,
    pub keybinds: Arc<Mutex<KeybindIndex>>,
    pub overlaps: Arc<Mutex<OverlapIndex>>,
    pub remote_dates: Arc<Mutex<HashMap<u64, ItemDate>>>,
    pub app_data_dir: PathBuf,
}

impl AppState {
    pub fn new(app_data_dir: PathBuf) -> Result<Self, String> {
        let settings = SettingsStore::load(&app_data_dir);
        let gb =
            GameBananaClient::new(app_data_dir.join("gb_cache.db")).map_err(|e| e.to_string())?;
        Ok(Self {
            settings: Arc::new(Mutex::new(settings)),
            gb: Arc::new(gb),
            downloader: DownloadManager::new(),
            conflicts: Arc::new(Mutex::new(ConflictIndex::new())),
            keybinds: Arc::new(Mutex::new(KeybindIndex::new())),
            overlaps: Arc::new(Mutex::new(OverlapIndex::new())),
            remote_dates: Arc::new(Mutex::new(HashMap::new())),
            app_data_dir,
        })
    }
}

fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn to_library_mod_dto(
    entry: ModEntry,
    conflicts: Vec<ConflictReport>,
    remote_dates: &HashMap<u64, ItemDate>,
) -> LibraryModDto {
    let update_file = entry.meta.as_ref().and_then(|meta| {
        let gb_id = meta.gb_id?;
        let item = remote_dates.get(&gb_id)?;
        updates::check_mod_update(meta, item)
    });

    LibraryModDto {
        id: entry.id,
        folder_name: entry.folder_name,
        display_name: entry.display_name,
        path: entry.path.to_string_lossy().into_owned(),
        group: entry.group,
        enabled: entry.enabled,
        character: entry.character,
        character_id: entry.character_id,
        preview_path: entry.preview_path.map(|p| p.to_string_lossy().into_owned()),
        preview_paths: entry
            .preview_paths
            .into_iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect(),
        meta: entry.meta,
        meta_corrupt: entry.meta_corrupt,
        has_update: update_file.is_some(),
        update_file,
        conflicts,
    }
}

/// Scans `mods_dir` and enriches each mod with conflict reports and cached update status.
pub fn list_library_in_dir(
    mods_dir: &Path,
    conflicts_index: &mut ConflictIndex,
    remote_dates: &HashMap<u64, ItemDate>,
) -> Result<Vec<LibraryModDto>, String> {
    if !mods_dir.is_dir() {
        return Ok(Vec::new());
    }
    let entries = library::scan(mods_dir).map_err(|e| e.to_string())?;
    let active_mods: Vec<(String, PathBuf)> = entries
        .iter()
        .filter(|e| e.enabled)
        .map(|e| (e.id.clone(), e.path.clone()))
        .collect();

    let mut dtos = Vec::with_capacity(entries.len());
    for entry in entries {
        let conflicts = if entry.enabled {
            let others: Vec<(String, PathBuf)> = active_mods
                .iter()
                .filter(|(id, _)| id != &entry.id)
                .cloned()
                .collect();
            conflicts_index
                .conflicts_for(&entry.path, &others)
                .unwrap_or_default()
        } else {
            conflicts_index
                .conflicts_for(&entry.path, &active_mods)
                .unwrap_or_default()
        };
        dtos.push(to_library_mod_dto(entry, conflicts, remote_dates));
    }

    Ok(dtos)
}

/// Toggles a mod on or off in `mods_dir`, checking active INI hash conflicts when enabling.
#[allow(clippy::too_many_arguments)]
pub fn toggle_mod_in_dir(
    mods_dir: &Path,
    conflicts_index: &mut ConflictIndex,
    settings_store: &mut SettingsStore,
    remote_dates: &HashMap<u64, ItemDate>,
    id: &str,
    enabled: bool,
    policy: Option<ConflictPolicy>,
    remember: Option<bool>,
) -> Result<ToggleOutcome, String> {
    if !enabled {
        let entry = library::toggle(mods_dir, id, false).map_err(|e| e.to_string())?;
        let entries = library::scan(mods_dir).unwrap_or_default();
        let active_mods: Vec<(String, PathBuf)> = entries
            .into_iter()
            .filter(|e| e.enabled)
            .map(|e| (e.id, e.path))
            .collect();
        let conflicts = conflicts_index
            .conflicts_for(&entry.path, &active_mods)
            .unwrap_or_default();
        return Ok(ToggleOutcome::Toggled {
            mod_entry: Box::new(to_library_mod_dto(entry, conflicts, remote_dates)),
            disabled_ids: Vec::new(),
        });
    }

    let entries = library::scan(mods_dir).map_err(|e| e.to_string())?;
    let normalized_id = id.replace('\\', "/");
    let target = entries
        .iter()
        .find(|e| e.id == normalized_id)
        .ok_or_else(|| format!("Mod not found: {id}"))?;

    if target.enabled {
        let others: Vec<(String, PathBuf)> = entries
            .iter()
            .filter(|e| e.enabled && e.id != target.id)
            .map(|e| (e.id.clone(), e.path.clone()))
            .collect();
        let conflicts = conflicts_index
            .conflicts_for(&target.path, &others)
            .unwrap_or_default();
        return Ok(ToggleOutcome::Toggled {
            mod_entry: Box::new(to_library_mod_dto(target.clone(), conflicts, remote_dates)),
            disabled_ids: Vec::new(),
        });
    }

    let active_mods: Vec<(String, PathBuf)> = entries
        .iter()
        .filter(|e| e.enabled && e.id != target.id)
        .map(|e| (e.id.clone(), e.path.clone()))
        .collect();

    let conflicts = conflicts_index
        .conflicts_for(&target.path, &active_mods)
        .map_err(|e| e.to_string())?;

    let mut disabled_ids = Vec::new();
    let mut final_conflicts = conflicts.clone();

    if !conflicts.is_empty() {
        let Some(chosen) = policy.or(settings_store.settings.conflict_policy_remembered) else {
            return Ok(ToggleOutcome::Conflict { conflicts });
        };

        if remember == Some(true) && policy.is_some() {
            settings_store.settings.conflict_policy_remembered = policy;
            settings_store.save()?;
        }

        if chosen == ConflictPolicy::Replace {
            let mut rollback_ids = Vec::new();
            for conflict in &conflicts {
                match library::toggle(mods_dir, &conflict.mod_id, false) {
                    Ok(disabled_entry) => {
                        disabled_ids.push(conflict.mod_id.clone());
                        rollback_ids.push(disabled_entry.id);
                    }
                    Err(err) => {
                        for prev_id in rollback_ids.iter().rev() {
                            let _ = library::toggle(mods_dir, prev_id, true);
                        }
                        return Err(err.to_string());
                    }
                }
            }

            match library::toggle(mods_dir, id, true) {
                Ok(entry) => {
                    return Ok(ToggleOutcome::Toggled {
                        mod_entry: Box::new(to_library_mod_dto(entry, Vec::new(), remote_dates)),
                        disabled_ids,
                    });
                }
                Err(err) => {
                    for prev_id in rollback_ids.iter().rev() {
                        let _ = library::toggle(mods_dir, prev_id, true);
                    }
                    return Err(err.to_string());
                }
            }
        }
    } else {
        final_conflicts.clear();
    }

    let entry = library::toggle(mods_dir, id, true).map_err(|e| e.to_string())?;
    Ok(ToggleOutcome::Toggled {
        mod_entry: Box::new(to_library_mod_dto(entry, final_conflicts, remote_dates)),
        disabled_ids,
    })
}

/// Mirrors mod `ShaderFixes/` into the global folder in the background; never fails the caller.
fn spawn_shaderfixes_sync(app: AppHandle, mods_dir: PathBuf) {
    tauri::async_runtime::spawn_blocking(move || {
        let log_dir = app.state::<AppState>().app_data_dir.clone();
        match library::shaderfixes::sync_and_report_changes(&mods_dir) {
            Ok(Some(report)) => {
                crate::applog::log_line(&log_dir, "WARN", &format!("ShaderFixes sync: {report:?}"));
                let _ = app.emit("shaderfixes://report", report);
            }
            Ok(None) => {}
            Err(err) => crate::applog::log_line(&log_dir, "ERROR", &format!("ShaderFixes sync failed: {err}")),
        }
    });
}

fn resolve_mods_dir(state: &AppState) -> Result<PathBuf, String> {
    let store = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned".to_string())?;
    store
        .settings
        .mods_dir
        .clone()
        .ok_or_else(|| "Mods directory is not configured".to_string())
}

async fn build_download_urls(gb: &GameBananaClient, file: &GbRemoteFile) -> (Vec<Url>, Vec<Url>) {
    let servers = gb.fileservers().await.unwrap_or_default();
    let mut up_servers: Vec<_> = servers
        .into_iter()
        .filter(|fs| fs.state.eq_ignore_ascii_case("up"))
        .collect();
    up_servers.sort_by_key(|fs| Reverse(fs.rate_bytes));

    let mirror_urls: Vec<Url> = up_servers
        .into_iter()
        .filter_map(|fs| {
            let mut u = Url::parse(&format!("https://{}", fs.domain)).ok()?;
            u.path_segments_mut().ok()?.push("mods").push(&file.name);
            (u.scheme() == "https" && download::host_allowed(&u)).then_some(u)
        })
        .collect();

    let mut std_urls = Vec::new();
    let mut seen = HashSet::new();
    for raw in [
        file.download_url.clone(),
        format!("https://gamebanana.com/dl/{}", file.id),
    ] {
        if let Ok(u) = Url::parse(&raw)
            && u.scheme() == "https"
            && download::host_allowed(&u)
            && seen.insert(u.as_str().to_string())
        {
            std_urls.push(u);
        }
    }

    (std_urls, mirror_urls)
}

fn build_meta_from_profile(
    profile: &ModProfile,
    file: &GbRemoteFile,
    installed_at: i64,
) -> ZmmMeta {
    let (character, character_id) = match profile.category_name.as_deref() {
        Some(name) => {
            let (c, cid) = library::character::canonicalize_character(name, profile.category_id);
            (Some(c), cid)
        }
        None => {
            let (c, cid) = library::character::canonicalize_character("", profile.category_id);
            if c.is_empty() {
                (None, cid)
            } else {
                (Some(c), cid)
            }
        }
    };
    ZmmMeta {
        v: 1,
        gb_id: Some(profile.id),
        file_id: Some(file.id),
        file_name: Some(file.name.clone()),
        character,
        character_id,
        installed_at: Some(installed_at),
        source_mdate: Some(profile.date_modified.max(file.date_added)),
        title: Some(profile.name.clone()),
        author: Some(profile.submitter_name.clone()),
        ..Default::default()
    }
}

/// Picks the file `update_mod` installs: the requested `file_id` (reinstall, no update needed),
/// else the pending update, the same upload by base name, or the first file.
fn pick_update_target(
    meta: &ZmmMeta,
    item: &ItemDate,
    file_id: Option<u64>,
) -> Result<GbRemoteFile, String> {
    if let Some(fid) = file_id {
        return item
            .files
            .iter()
            .find(|f| f.id == fid)
            .cloned()
            .ok_or_else(|| format!("File {fid} not found on mod {}", item.mod_id));
    }
    updates::check_mod_update(meta, item)
        .or_else(|| {
            meta.file_name.as_deref().and_then(|name| {
                let base = updates::upload_base_name(name);
                item.files
                    .iter()
                    .find(|f| updates::upload_base_name(&f.name) == base)
                    .cloned()
            })
        })
        .or_else(|| item.files.first().cloned())
        .ok_or_else(|| format!("GameBanana mod {} has no downloadable files", item.mod_id))
}

/// Permanently removes a scanned mod folder, refusing anything that resolves outside `mods_dir`.
pub fn delete_mod_in_dir(mods_dir: &Path, id: &str) -> Result<(), String> {
    let (path, _) = library::resolve_mod_path(mods_dir, id).map_err(|e| e.to_string())?;
    // Only ids the scanner lists, so a bare group folder name cannot wipe the whole group
    let normalized = id.replace('\\', "/");
    let listed = library::scan(mods_dir)
        .map_err(|e| e.to_string())?
        .iter()
        .any(|e| e.id == normalized);
    if !listed {
        return Err(format!("Mod not found: {id}"));
    }
    let root = mods_dir.canonicalize().map_err(|e| e.to_string())?;
    let target = path.canonicalize().map_err(|e| e.to_string())?;
    if target == root || !target.starts_with(&root) {
        return Err(format!("Refusing to delete a folder outside the mods directory: {id}"));
    }
    // Non-canonical path: a top-level link is removed, never the folder it points to
    fs::remove_dir_all(&path).map_err(|e| e.to_string())?;
    // An emptied group folder would otherwise be scanned as a mod
    if let Some(parent) = path.parent()
        && parent != mods_dir
    {
        let _ = fs::remove_dir(parent);
    }
    Ok(())
}

const MAX_PREVIEW_BYTES: usize = 15 * 1024 * 1024;
const MAX_PREVIEW_REDIRECTS: usize = 5;

async fn download_preview_best_effort(mod_dir: &Path, preview_url: &str) {
    download_image_best_effort(&mod_dir.join("preview.jpg"), preview_url).await;
}

const MAX_EXTRA_PREVIEWS: usize = 7;

/// Saves gallery images 2..=8 under `.zmm-previews/`, one at a time through the client's
/// rate limiter. Skipped when the folder already exists, so updates do not re-download.
/// Returns whether anything was written.
async fn download_extra_previews(
    gb: &GameBananaClient,
    mod_dir: &Path,
    images: &[GbImage],
) -> bool {
    let dir = mod_dir.join(library::EXTRA_PREVIEWS_DIR);
    if dir.exists() || tokio::fs::create_dir_all(&dir).await.is_err() {
        return false;
    }
    let mut saved = 0;
    for img in images.iter().skip(1).take(MAX_EXTRA_PREVIEWS) {
        let Some(url) = img.best_url() else {
            continue;
        };
        gb.throttle().await;
        let dest = dir.join(format!("{:02}.jpg", saved + 2));
        download_image_best_effort(&dest, url).await;
        if dest.is_file() {
            saved += 1;
        }
    }
    if saved == 0 {
        let _ = tokio::fs::remove_dir(&dir).await;
    }
    saved > 0
}

async fn download_image_best_effort(dest: &Path, preview_url: &str) {
    let Ok(url) = Url::parse(preview_url) else {
        return;
    };
    if url.scheme() != "https" || !download::host_allowed(&url) {
        return;
    }

    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_PREVIEW_REDIRECTS {
            attempt.error("too many redirects")
        } else if attempt.url().scheme() == "https" && download::host_allowed(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("redirect to a host that is not allowed")
        }
    });

    let Ok(client) = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .redirect(policy)
        .build()
    else {
        return;
    };

    let Ok(resp) = client.get(url).send().await else {
        return;
    };
    if !resp.status().is_success() {
        return;
    }
    if resp
        .content_length()
        .is_some_and(|len| len > MAX_PREVIEW_BYTES as u64)
    {
        return;
    }

    let mut stream = resp.bytes_stream();
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else {
            return;
        };
        if bytes.len().saturating_add(chunk.len()) > MAX_PREVIEW_BYTES {
            return;
        }
        bytes.extend_from_slice(&chunk);
    }

    if !bytes.is_empty() {
        let _ = tokio::fs::write(dest, &bytes).await;
    }
}

// ---------------------------------------------------------------------------
// Tauri IPC commands (16)
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<SettingsDto, String> {
    let store = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned".to_string())?;
    Ok(store.to_dto())
}

#[tauri::command]
pub fn set_mods_dir(
    state: State<'_, AppState>,
    app: AppHandle,
    path: String,
) -> Result<SettingsDto, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Mods directory path cannot be empty".to_string());
    }
    let dir = PathBuf::from(trimmed);
    if !dir.is_dir() {
        return Err(format!("Directory does not exist: {}", dir.display()));
    }

    let dto = {
        let mut store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        store.settings.mods_dir = Some(dir);
        store.save()?;
        store.to_dto()
    };

    let _ = app.emit("library://changed", ());
    Ok(dto)
}

#[tauri::command]
pub fn set_download_mode(
    state: State<'_, AppState>,
    mode: download::Mode,
) -> Result<SettingsDto, String> {
    let mut store = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned".to_string())?;
    store.settings.download_mode = mode;
    store.save()?;
    Ok(store.to_dto())
}

#[tauri::command]
pub fn set_conflict_policy(
    state: State<'_, AppState>,
    policy: Option<ConflictPolicy>,
) -> Result<SettingsDto, String> {
    let mut store = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned".to_string())?;
    store.settings.conflict_policy_remembered = policy;
    store.save()?;
    Ok(store.to_dto())
}

#[tauri::command]
pub async fn list_library(state: State<'_, AppState>) -> Result<Vec<LibraryModDto>, String> {
    let settings = Arc::clone(&state.settings);
    let conflicts = Arc::clone(&state.conflicts);
    let remote_dates = Arc::clone(&state.remote_dates);

    tokio::task::spawn_blocking(move || {
        let mods_dir = {
            let store = settings
                .lock()
                .map_err(|_| "settings lock poisoned".to_string())?;
            store.settings.mods_dir.clone()
        };
        let Some(mods_dir) = mods_dir else {
            return Ok(Vec::new());
        };

        let mut conflicts = conflicts
            .lock()
            .map_err(|_| "conflicts lock poisoned".to_string())?;
        let remote_dates = remote_dates
            .lock()
            .map_err(|_| "remote_dates lock poisoned".to_string())?;

        list_library_in_dir(&mods_dir, &mut conflicts, &remote_dates)
    })
    .await
    .map_err(|e| format!("list_library task failed: {e}"))?
}

#[tauri::command]
pub async fn toggle_mod(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
    enabled: bool,
    policy: Option<ConflictPolicy>,
    remember: Option<bool>,
) -> Result<ToggleOutcome, String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let sync_dir = mods_dir.clone();
    let settings = Arc::clone(&state.settings);
    let conflicts = Arc::clone(&state.conflicts);
    let remote_dates = Arc::clone(&state.remote_dates);

    let outcome = tokio::task::spawn_blocking(move || {
        let mut store = settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        let mut conflicts = conflicts
            .lock()
            .map_err(|_| "conflicts lock poisoned".to_string())?;
        let remote_dates = remote_dates
            .lock()
            .map_err(|_| "remote_dates lock poisoned".to_string())?;

        toggle_mod_in_dir(
            &mods_dir,
            &mut conflicts,
            &mut store,
            &remote_dates,
            &id,
            enabled,
            policy,
            remember,
        )
    })
    .await
    .map_err(|e| format!("toggle_mod task failed: {e}"))??;

    if matches!(outcome, ToggleOutcome::Toggled { .. }) {
        spawn_shaderfixes_sync(app.clone(), sync_dir);
        let _ = app.emit("library://changed", ());
    }
    Ok(outcome)
}

#[tauri::command]
pub async fn assign_character(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
    character: String,
    character_id: Option<u32>,
) -> Result<LibraryModDto, String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let conflicts = Arc::clone(&state.conflicts);
    let remote_dates = Arc::clone(&state.remote_dates);

    let (character, character_id) =
        library::character::canonicalize_character(&character, character_id);

    let dto = tokio::task::spawn_blocking(move || {
        let entry = library::assign_character(&mods_dir, &id, &character, character_id)
            .map_err(|e| e.to_string())?;

        let all_entries = library::scan(&mods_dir).unwrap_or_default();
        let active_mods: Vec<(String, PathBuf)> = all_entries
            .into_iter()
            .filter(|e| e.enabled && e.id != entry.id)
            .map(|e| (e.id, e.path))
            .collect();

        let mut conflicts_index = conflicts
            .lock()
            .map_err(|_| "conflicts lock poisoned".to_string())?;
        let conflicts = conflicts_index
            .conflicts_for(&entry.path, &active_mods)
            .unwrap_or_default();

        let remote_dates = remote_dates
            .lock()
            .map_err(|_| "remote_dates lock poisoned".to_string())?;

        Ok::<_, String>(to_library_mod_dto(entry, conflicts, &remote_dates))
    })
    .await
    .map_err(|e| format!("assign_character task failed: {e}"))??;

    let _ = app.emit("library://changed", ());
    Ok(dto)
}

/// Imports every path, continuing past failures; each error names the file it came from.
fn import_paths_in_dir(mods_dir: &Path, paths: &[String]) -> (Vec<ModEntry>, Vec<String>) {
    let mut imported = Vec::with_capacity(paths.len());
    let mut errors = Vec::new();
    for raw in paths {
        let path = Path::new(raw);
        match library::import::import_archive_or_dir(mods_dir, path, None, None) {
            Ok(entry) => imported.push(entry),
            Err(e) => {
                let name = path.file_name().map_or_else(|| raw.into(), |n| n.to_string_lossy());
                errors.push(format!("{name}: {e}"));
            }
        }
    }
    (imported, errors)
}

#[tauri::command]
pub async fn import_paths(
    state: State<'_, AppState>,
    app: AppHandle,
    paths: Vec<String>,
) -> Result<Vec<LibraryModDto>, String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let sync_dir = mods_dir.clone();
    let imported = tokio::task::spawn_blocking(move || import_paths_in_dir(&mods_dir, &paths))
        .await
        .map_err(|e| format!("import task failed: {e}"))?;
    spawn_shaderfixes_sync(app.clone(), sync_dir);
    let (imported_entries, errors) = imported;
    if !errors.is_empty() {
        // The other paths are already on disk, so the library must still refresh
        let _ = app.emit("library://changed", ());
        return Err(errors.join("\n"));
    }

    let remote_dates = state
        .remote_dates
        .lock()
        .map_err(|_| "remote_dates lock poisoned".to_string())?;
    let dtos: Vec<LibraryModDto> = imported_entries
        .into_iter()
        .map(|e| to_library_mod_dto(e, Vec::new(), &remote_dates))
        .collect();

    let _ = app.emit("library://changed", ());
    Ok(dtos)
}

#[tauri::command]
pub async fn gb_characters(
    state: State<'_, AppState>,
    root_id: Option<u32>,
) -> Result<Vec<Category>, String> {
    state
        .gb
        .characters(root_id.unwrap_or(CHARACTER_SKINS_CATEGORY_ID))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_root_categories(state: State<'_, AppState>) -> Result<Vec<RootCategory>, String> {
    state.gb.root_categories().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_trending(state: State<'_, AppState>) -> Result<Vec<TopSub>, String> {
    state.gb.trending().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_list_featured(
    state: State<'_, AppState>,
    page: u32,
    per_page: u32,
) -> Result<Page<ModSummary>, String> {
    state
        .gb
        .list_mods_ext(None, page, Sort::Recent, None, per_page, true)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_list(
    state: State<'_, AppState>,
    category_id: Option<u32>,
    page: u32,
    sort: Sort,
    search: Option<String>,
    per_page: Option<u32>,
) -> Result<Page<ModSummary>, String> {
    state
        .gb
        .list_mods_ext(
            category_id,
            page,
            sort,
            search.as_deref(),
            per_page.unwrap_or(15),
            false,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_profile(state: State<'_, AppState>, mod_id: u64) -> Result<ModProfile, String> {
    state.gb.profile(mod_id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_updates(
    state: State<'_, AppState>,
    mod_id: u64,
    page: u32,
) -> Result<Page<ModUpdate>, String> {
    state.gb.updates(mod_id, page).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_download_counts(
    state: State<'_, AppState>,
    ids: Vec<u64>,
) -> Result<Vec<DownloadCountEntry>, String> {
    state.gb.download_counts(&ids).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn gb_content_ratings(
    state: State<'_, AppState>,
    ids: Vec<u64>,
) -> Result<Vec<RatingsEntry>, String> {
    state.gb.content_ratings(&ids).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn download(
    state: State<'_, AppState>,
    app: AppHandle,
    mod_id: u64,
    file_id: Option<u64>,
) -> Result<u64, String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let download_mode = {
        let store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        store.settings.download_mode
    };

    let profile = state.gb.profile(mod_id).await.map_err(|e| e.to_string())?;
    let target_file = match file_id {
        Some(fid) => profile
            .files
            .iter()
            .find(|f| f.id == fid)
            .cloned()
            .ok_or_else(|| format!("File {fid} not found on mod {mod_id}"))?,
        None => profile
            .files
            .first()
            .cloned()
            .ok_or_else(|| format!("Mod {mod_id} has no downloadable files"))?,
    };

    let (std_urls, mirror_urls) = build_download_urls(&state.gb, &target_file).await;
    let staging_dir = state
        .app_data_dir
        .join("downloads")
        .join(format!("job-{:016x}", fastrand::u64(..)));
    let job = Job::new(
        mod_id,
        GbFile {
            id: target_file.id,
            url: target_file.download_url.clone(),
            md5: target_file.md5.clone(),
            size: target_file.size,
            name: target_file.name.clone(),
        },
        staging_dir.clone(),
        std_urls,
        mirror_urls,
        download_mode,
    );

    let downloader = state.downloader.clone();
    let gb = Arc::clone(&state.gb);
    let job_id = downloader.enqueue(job);

    tauri::async_runtime::spawn(async move {
        if let Ok(archive_path) = downloader.wait_job(job_id).await {
            let meta = build_meta_from_profile(&profile, &target_file, now_epoch_secs());
            // Files of one mod share a title; name the folder after the file so variants differ.
            let folder_hint = (profile.files.len() > 1)
                .then(|| library::import::variant_folder_name(&profile.name, &target_file.name));
            let import_src = archive_path.clone();
            let import_mods_dir = mods_dir.clone();
            let imported = tokio::task::spawn_blocking(move || -> Result<_, library::LibraryError> {
                let entry = library::import::import_archive_or_dir(
                    &import_mods_dir,
                    &import_src,
                    Some(meta),
                    folder_hint.as_deref(),
                )?;
                // Downloaded mods start disabled so the user explicitly enables them.
                if entry.enabled {
                    Ok(library::toggle(&import_mods_dir, &entry.id, false).unwrap_or(entry))
                } else {
                    Ok(entry)
                }
            })
            .await;
            let _ = tokio::fs::remove_file(&archive_path).await;

            match imported {
                Ok(Ok(entry)) => {
                    spawn_shaderfixes_sync(app.clone(), mods_dir.clone());
                    if entry.preview_path.is_none()
                        && let Some(preview_url) = profile.preview_urls.first()
                    {
                        download_preview_best_effort(&entry.path, preview_url).await;
                    }
                    let _ = gb.invalidate_mdate_cache(mod_id);
                    let _ = app.emit("library://changed", ());
                    if download_extra_previews(&gb, &entry.path, &profile.image_urls).await {
                        let _ = app.emit("library://changed", ());
                    }
                }
                Ok(Err(err)) => {
                    let _ = app.emit(
                        "download://import_error",
                        ImportErrorEvent {
                            job_id,
                            mod_id,
                            file_name: target_file.name.clone(),
                            error: err.to_string(),
                        },
                    );
                }
                Err(join_err) => {
                    let _ = app.emit(
                        "download://import_error",
                        ImportErrorEvent {
                            job_id,
                            mod_id,
                            file_name: target_file.name.clone(),
                            error: format!("import task failed: {join_err}"),
                        },
                    );
                }
            }
        }
        let _ = tokio::fs::remove_dir_all(&staging_dir).await;
    });

    Ok(job_id)
}

#[tauri::command]
pub fn cancel_download(state: State<'_, AppState>, job_id: u64) -> Result<(), String> {
    state.downloader.cancel(job_id);
    Ok(())
}

#[tauri::command]
pub async fn update_mod(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
    file_id: Option<u64>,
) -> Result<LibraryModDto, String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let download_mode = {
        let store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        store.settings.download_mode
    };

    let scan_dir = mods_dir.clone();
    let target_id = id.replace('\\', "/");
    let existing = tokio::task::spawn_blocking(move || {
        library::scan(&scan_dir).map(|all| all.into_iter().find(|e| e.id == target_id))
    })
    .await
    .map_err(|e| format!("scan task failed: {e}"))?
    .map_err(|e| e.to_string())?
    .ok_or_else(|| format!("Mod not found: {id}"))?;

    let existing_meta = existing
        .meta
        .as_ref()
        .ok_or_else(|| format!("Mod {id} has no .zmm.json metadata"))?;
    let gb_id = existing_meta
        .gb_id
        .ok_or_else(|| format!("Mod {id} has no GameBanana mod id"))?;

    let profile = state.gb.profile(gb_id).await.map_err(|e| e.to_string())?;
    let item_date = ItemDate {
        mod_id: gb_id,
        profile_url: Some(profile.profile_url.clone()),
        mdate: profile.date_modified,
        files: profile.files.clone(),
    };

    let target_file = pick_update_target(existing_meta, &item_date, file_id)?;

    let (std_urls, mirror_urls) = build_download_urls(&state.gb, &target_file).await;
    let staging_dir = state
        .app_data_dir
        .join("downloads")
        .join(format!("job-{:016x}", fastrand::u64(..)));
    let job = Job::new(
        gb_id,
        GbFile {
            id: target_file.id,
            url: target_file.download_url.clone(),
            md5: target_file.md5.clone(),
            size: target_file.size,
            name: target_file.name.clone(),
        },
        staging_dir.clone(),
        std_urls,
        mirror_urls,
        download_mode,
    );

    let job_id = state.downloader.enqueue(job);
    let archive_path = match state.downloader.wait_job(job_id).await {
        Ok(p) => p,
        Err(e) => {
            let _ = tokio::fs::remove_dir_all(&staging_dir).await;
            return Err(e.to_string());
        }
    };

    let new_meta = build_meta_from_profile(&profile, &target_file, now_epoch_secs());
    let update_mods_dir = mods_dir.clone();
    let update_id = id.clone();
    let update_archive = archive_path.clone();
    let updated_res = tokio::task::spawn_blocking(move || {
        library::import::update_in_place(&update_mods_dir, &update_id, &update_archive, new_meta)
    })
    .await
    .map_err(|e| format!("update task failed: {e}"));
    let _ = tokio::fs::remove_file(&archive_path).await;
    let _ = tokio::fs::remove_dir_all(&staging_dir).await;
    let mut updated_entry = updated_res?.map_err(|e| e.to_string())?;
    spawn_shaderfixes_sync(app.clone(), mods_dir.clone());

    if updated_entry.preview_path.is_none()
        && let Some(preview_url) = profile.preview_urls.first()
    {
        download_preview_best_effort(&updated_entry.path, preview_url).await;
        let preview_path = updated_entry.path.join("preview.jpg");
        if preview_path.is_file() {
            updated_entry.preview_path = Some(preview_path);
        }
    }
    download_extra_previews(&state.gb, &updated_entry.path, &profile.image_urls).await;

    let _ = state.gb.invalidate_mdate_cache(gb_id);
    {
        let mut cache = state
            .remote_dates
            .lock()
            .map_err(|_| "remote_dates lock poisoned".to_string())?;
        cache.insert(gb_id, item_date);
    }

    let updated_ids = updates::refresh_updates_for_state(&state, false)
        .await
        .unwrap_or_default();
    let _ = app.emit("library://changed", ());
    let _ = app.emit("updates://changed", updated_ids);

    let conflicts_arc = Arc::clone(&state.conflicts);
    let remote_dates_arc = Arc::clone(&state.remote_dates);
    tokio::task::spawn_blocking(move || {
        let all_entries = library::scan(&mods_dir).unwrap_or_default();
        let active_mods: Vec<(String, PathBuf)> = all_entries
            .into_iter()
            .filter(|e| e.enabled && e.id != updated_entry.id)
            .map(|e| (e.id, e.path))
            .collect();
        let mut conflicts_index = conflicts_arc
            .lock()
            .map_err(|_| "conflicts lock poisoned".to_string())?;
        let conflicts = conflicts_index
            .conflicts_for(&updated_entry.path, &active_mods)
            .unwrap_or_default();
        let remote_dates = remote_dates_arc
            .lock()
            .map_err(|_| "remote_dates lock poisoned".to_string())?;

        Ok(to_library_mod_dto(updated_entry, conflicts, &remote_dates))
    })
    .await
    .map_err(|e| format!("update_mod scan task failed: {e}"))?
}

#[tauri::command]
pub async fn delete_mod(
    state: State<'_, AppState>,
    app: AppHandle,
    id: String,
) -> Result<(), String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let sync_dir = mods_dir.clone();
    tokio::task::spawn_blocking(move || delete_mod_in_dir(&mods_dir, &id))
        .await
        .map_err(|e| format!("delete_mod task failed: {e}"))??;
    spawn_shaderfixes_sync(app.clone(), sync_dir);
    let _ = app.emit("library://changed", ());
    Ok(())
}

/// Startup sync, called once by the frontend after the first library load. Returns the report
/// instead of emitting it so the warning cannot race the event listener registration.
#[tauri::command]
pub async fn library_sync_shaderfixes(
    state: State<'_, AppState>,
) -> Result<library::shaderfixes::SyncReport, String> {
    let Ok(mods_dir) = resolve_mods_dir(&state) else {
        return Ok(Default::default());
    };
    let log_dir = state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || match library::shaderfixes::sync_and_report_changes(&mods_dir) {
        Ok(Some(report)) => {
            crate::applog::log_line(&log_dir, "WARN", &format!("ShaderFixes sync: {report:?}"));
            report
        }
        Ok(None) => Default::default(),
        Err(err) => {
            crate::applog::log_line(&log_dir, "ERROR", &format!("ShaderFixes sync failed: {err}"));
            Default::default()
        }
    })
    .await
    .map_err(|e| format!("shaderfixes task failed: {e}"))
}

#[tauri::command]
pub async fn get_overlaps(state: State<'_, AppState>) -> Result<Vec<OverlapGroup>, String> {
    let Ok(mods_dir) = resolve_mods_dir(&state) else {
        return Ok(Vec::new());
    };
    let index = Arc::clone(&state.overlaps);
    let app_data_dir = state.app_data_dir.clone();
    tokio::task::spawn_blocking(move || {
        let active = overlaps::active_mods(&mods_dir)?;
        let mut index = index
            .lock()
            .map_err(|_| "overlaps lock poisoned".to_string())?;
        Ok(index.groups(&active, LAST_LOADED_WINS, &overlaps::load_ok_keys(&app_data_dir)))
    })
    .await
    .map_err(|e| format!("get_overlaps task failed: {e}"))?
}

/// Returns old id -> new id for every renamed mod.
#[tauri::command]
pub async fn load_first(
    state: State<'_, AppState>,
    app: AppHandle,
    mod_id: String,
    group_mod_ids: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let sync_dir = mods_dir.clone();
    let index = Arc::clone(&state.overlaps);
    let renamed = tokio::task::spawn_blocking(move || {
        let mut index = index
            .lock()
            .map_err(|_| "overlaps lock poisoned".to_string())?;
        overlaps::load_first(&mods_dir, &mut index, &mod_id, &group_mod_ids, LAST_LOADED_WINS)
    })
    .await
    .map_err(|e| format!("load_first task failed: {e}"))??;
    if !renamed.is_empty() {
        spawn_shaderfixes_sync(app.clone(), sync_dir);
        let _ = app.emit("library://changed", ());
    }
    Ok(renamed)
}

#[tauri::command]
pub fn set_overlap_ok(state: State<'_, AppState>, key: String, ok: bool) -> Result<(), String> {
    overlaps::set_ok(&state.app_data_dir, &key, ok)
}

#[tauri::command]
pub async fn get_mod_keybinds(
    state: State<'_, AppState>,
    mod_id: String,
) -> Result<Vec<ModKeybind>, String> {
    let Ok(mods_dir) = resolve_mods_dir(&state) else {
        return Ok(Vec::new());
    };
    let index = Arc::clone(&state.keybinds);
    tokio::task::spawn_blocking(move || {
        let entries = library::scan(&mods_dir).map_err(|e| e.to_string())?;
        let normalized_id = mod_id.replace('\\', "/");
        let target = entries
            .iter()
            .find(|e| e.id == normalized_id)
            .ok_or_else(|| format!("Mod not found: {mod_id}"))?;
        let mut index = index
            .lock()
            .map_err(|_| "keybinds lock poisoned".to_string())?;
        index
            .keybinds_for_mod(&target.path)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| format!("get_mod_keybinds task failed: {e}"))?
}

#[tauri::command]
pub async fn set_mod_keybind(
    state: State<'_, AppState>,
    mod_id: String,
    file: String,
    section: String,
    field: String,
    value: String,
) -> Result<(), String> {
    let mods_dir = resolve_mods_dir(&state)?;
    tokio::task::spawn_blocking(move || {
        let entries = library::scan(&mods_dir).map_err(|e| e.to_string())?;
        let normalized_id = mod_id.replace('\\', "/");
        let target = entries
            .iter()
            .find(|e| e.id == normalized_id)
            .ok_or_else(|| format!("Mod not found: {mod_id}"))?;
        if target.meta_corrupt {
            return Err("Changes are blocked for mods with corrupt .zmm.json metadata.".to_string());
        }
        keybinds::set_ini_keybind(&target.path, &file, &section, &field, &value)
    })
    .await
    .map_err(|e| format!("set_mod_keybind task failed: {e}"))?
}

#[tauri::command]
pub async fn open_mod_folder(
    state: State<'_, AppState>,
    app: AppHandle,
    id: Option<String>,
) -> Result<(), String> {
    let mods_dir = resolve_mods_dir(&state)?;
    let target = match id {
        Some(mod_id) => tokio::task::spawn_blocking(move || {
            library::resolve_mod_path(&mods_dir, &mod_id)
                .map(|(p, _)| p)
                .map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| format!("open_mod_folder task failed: {e}"))??,
        None => mods_dir,
    };

    let target_str = target.to_string_lossy().into_owned();
    if app.opener().open_path(&target_str, None::<&str>).is_err() {
        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("explorer")
                .arg(&target)
                .spawn()
                .map_err(|e| e.to_string())?;
        }
        #[cfg(not(target_os = "windows"))]
        {
            return Err(format!("Failed to open folder: {target_str}"));
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn check_updates_now(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    updates::refresh_updates_for_state(&state, true).await
}

#[tauri::command]
pub fn detect_zzmi(state: State<'_, AppState>, app: AppHandle) -> Result<SettingsDto, String> {
    let (dto, mods_dir_changed) = {
        let mut store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        let det = crate::xxmi::detect_xxmi(
            store.settings.mods_dir.as_deref(),
            store.settings.xxmi_exe.as_deref(),
        );
        let mut changed = false;
        let mut mods_dir_changed = false;
        if det.mods_dir.is_some()
            && !store.settings.mods_dir.as_deref().is_some_and(Path::is_dir)
        {
            store.settings.mods_dir = det.mods_dir;
            changed = true;
            mods_dir_changed = true;
        }
        if det.xxmi_exe.is_some()
            && !store
                .settings
                .xxmi_exe
                .as_deref()
                .is_some_and(Path::is_file)
        {
            store.settings.xxmi_exe = det.xxmi_exe;
            changed = true;
        }
        if changed && !store.corrupt {
            store.save()?;
        }
        (store.to_dto(), mods_dir_changed)
    };

    if mods_dir_changed {
        let _ = app.emit("library://changed", ());
    }
    Ok(dto)
}

#[tauri::command]
pub fn set_zzmi_folder(
    state: State<'_, AppState>,
    app: AppHandle,
    path: String,
) -> Result<SettingsDto, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Folder path cannot be empty".to_string());
    }
    let det = crate::xxmi::resolve_picked_folder(Path::new(trimmed))?;

    let dto = {
        let mut store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        if det.mods_dir.is_some() {
            store.settings.mods_dir = det.mods_dir;
        }
        if det.xxmi_exe.is_some() {
            store.settings.xxmi_exe = det.xxmi_exe;
        }
        store.save()?;
        store.to_dto()
    };

    let _ = app.emit("library://changed", ());
    Ok(dto)
}

#[tauri::command]
pub async fn install_xxmi(app: AppHandle) -> Result<String, String> {
    crate::xxmi::install_xxmi(&app).await
}

#[tauri::command]
pub fn launch_game(state: State<'_, AppState>, app: AppHandle) -> Result<(), String> {
    let (mods_dir, xxmi_exe) = {
        let store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        (store.settings.mods_dir.clone(), store.settings.xxmi_exe.clone())
    };
    let exe = xxmi_exe
        .filter(|p| p.is_file())
        .or_else(|| crate::xxmi::detect_xxmi(mods_dir.as_deref(), None).xxmi_exe)
        .or_else(|| crate::xxmi::detect_xxmi(None, None).xxmi_exe)
        .ok_or_else(|| {
            "XXMI Launcher executable not found. Install XXMI or choose your XXMI folder."
                .to_string()
        })?;
    if let Some(dir) = mods_dir.filter(|p| p.is_dir()) {
        spawn_shaderfixes_sync(app, dir);
    }
    crate::xxmi::launch_game(&exe)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn write_mod(mods_dir: &Path, folder: &str, ini_content: &str) {
        let dir = mods_dir.join(folder);
        fs::create_dir_all(&dir).expect("create mod dir");
        fs::write(dir.join("mod.ini"), ini_content).expect("write ini");
    }

    #[test]
    fn toggle_mod_in_dir_detects_conflict_and_replaces_when_requested() {
        let tmp = TempDir::new().expect("tempdir");
        let mods_dir = tmp.path().join("Mods");
        let app_data = tmp.path().join("AppData");
        fs::create_dir_all(&mods_dir).expect("create mods_dir");
        fs::create_dir_all(&app_data).expect("create app_data");

        write_mod(
            &mods_dir,
            "Ellen_Active",
            "[TextureOverrideBody]\nhash = deadbeef\n",
        );
        write_mod(
            &mods_dir,
            "DISABLED_Ellen_New",
            "[TextureOverrideBody]\nhash = deadbeef\n",
        );

        let mut conflicts = ConflictIndex::new();
        let mut settings = SettingsStore::load(&app_data);
        let remote_dates = HashMap::new();

        // Without policy -> returns Conflict without modifying disk.
        let outcome = toggle_mod_in_dir(
            &mods_dir,
            &mut conflicts,
            &mut settings,
            &remote_dates,
            "DISABLED_Ellen_New",
            true,
            None,
            None,
        )
        .expect("conflict outcome");

        assert!(
            matches!(outcome, ToggleOutcome::Conflict { ref conflicts } if conflicts.len() == 1)
        );
        assert!(mods_dir.join("Ellen_Active").is_dir());
        assert!(mods_dir.join("DISABLED_Ellen_New").is_dir());

        // With ConflictPolicy::Replace -> disables colliding active mod and enables target.
        let outcome = toggle_mod_in_dir(
            &mods_dir,
            &mut conflicts,
            &mut settings,
            &remote_dates,
            "DISABLED_Ellen_New",
            true,
            Some(ConflictPolicy::Replace),
            None,
        )
        .expect("replace outcome");

        match outcome {
            ToggleOutcome::Toggled {
                mod_entry,
                disabled_ids,
            } => {
                assert!(mod_entry.enabled);
                assert_eq!(mod_entry.id, "Ellen_New");
                assert_eq!(disabled_ids, vec!["Ellen_Active".to_string()]);
            }
            other => panic!("expected Toggled, got {other:?}"),
        }

        assert!(mods_dir.join("DISABLED_Ellen_Active").is_dir());
        assert!(mods_dir.join("Ellen_New").is_dir());
    }

    #[test]
    fn delete_mod_in_dir_removes_folder_and_refuses_bad_ids() {
        let tmp = TempDir::new().expect("tempdir");
        let mods_dir = tmp.path().join("Mods");
        write_mod(&mods_dir, "DISABLED_Ellen", "[Constants]\n");
        write_mod(&mods_dir, "Group/Ellen_A", "[Constants]\n");
        fs::create_dir_all(tmp.path().join("Outside")).expect("outside");

        delete_mod_in_dir(&mods_dir, "DISABLED_Ellen").expect("delete disabled mod");
        assert!(!mods_dir.join("DISABLED_Ellen").exists());

        assert!(delete_mod_in_dir(&mods_dir, "../Outside").is_err());
        assert!(delete_mod_in_dir(&mods_dir, "").is_err());
        assert!(tmp.path().join("Outside").is_dir());
        // Group folder itself is not a mod id
        assert!(delete_mod_in_dir(&mods_dir, "Group").is_err());
        assert!(mods_dir.join("Group/Ellen_A").is_dir());

        let err = delete_mod_in_dir(&mods_dir, "Missing").expect_err("missing mod");
        assert!(err.contains("Mod not found"), "{err}");

        delete_mod_in_dir(&mods_dir, "Group/Ellen_A").expect("delete grouped mod");
        assert!(!mods_dir.join("Group/Ellen_A").exists());
        assert!(!mods_dir.join("Group").exists());
    }

    #[test]
    fn pick_update_target_honors_file_id_and_keeps_fallbacks() {
        let file = |id: u64, name: &str| GbRemoteFile {
            id,
            name: name.to_string(),
            size: 1,
            download_url: String::new(),
            md5: None,
            date_added: 10,
            description: None,
            download_count: None,
        };
        let item = ItemDate {
            mod_id: 7,
            profile_url: None,
            mdate: 10,
            files: vec![file(1, "addon.zip"), file(2, "ellen_v1.zip")],
        };
        // No update pending (mdate == source_mdate), file_id still wins
        let meta = ZmmMeta {
            file_id: Some(2),
            file_name: Some("ellen_v1.zip".to_string()),
            source_mdate: Some(10),
            ..Default::default()
        };
        assert_eq!(pick_update_target(&meta, &item, Some(1)).expect("by id").id, 1);
        assert!(pick_update_target(&meta, &item, Some(99)).is_err());
        assert_eq!(pick_update_target(&meta, &item, None).expect("by name").id, 2);
    }

    #[test]
    fn settings_write_gate_refuses_to_overwrite_corrupt_json() {
        let tmp = TempDir::new().expect("tempdir");
        let settings_path = tmp.path().join("settings.json");
        fs::write(&settings_path, "{ corrupt json !!!").expect("write corrupt settings");

        let mut store = SettingsStore::load(tmp.path());
        assert!(store.corrupt);
        store.settings.download_mode = download::Mode::Default;

        let err = store
            .save()
            .expect_err("write gate must refuse corrupt overwrite");
        assert!(err.contains("corrupt"));
        assert_eq!(
            fs::read_to_string(&settings_path).expect("read settings"),
            "{ corrupt json !!!"
        );
    }

    fn zip_with(path: &Path, entries: &[(&str, &[u8])]) {
        use std::io::Write;
        let mut zip = zip::ZipWriter::new(fs::File::create(path).expect("create zip"));
        for (name, data) in entries {
            zip.start_file(*name, zip::write::SimpleFileOptions::default())
                .expect("start file");
            zip.write_all(data).expect("write");
        }
        zip.finish().expect("finish zip");
    }

    #[test]
    fn import_paths_in_dir_keeps_going_past_a_bad_item() {
        let tmp = TempDir::new().expect("tempdir");
        let mods_dir = tmp.path().join("Mods");
        let src = tmp.path().join("Drop Zone");
        fs::create_dir_all(&src).expect("src");

        let upper = src.join("Censor Remover & No Outlines.ZIP");
        zip_with(&upper, &[("Wrapper/mod.ini", b"[Constants]\n")]);
        let bad = src.join("notes.txt");
        fs::write(&bad, "x").expect("bad");
        let folder = src.join("Pasta Ação");
        fs::create_dir_all(folder.join("Only Child")).expect("folder");
        fs::write(folder.join("Only Child").join("a.ini"), "[Constants]\n").expect("ini");
        let corrupt = src.join("broken.7Z");
        fs::write(&corrupt, "not a 7z").expect("corrupt");

        let paths: Vec<String> = [&upper, &bad, &folder, &corrupt]
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        let (imported, errors) = import_paths_in_dir(&mods_dir, &paths);

        let names: Vec<_> = imported.iter().map(|e| e.folder_name.as_str()).collect();
        assert_eq!(names, ["Censor Remover & No Outlines", "Pasta Ação"]);
        assert!(mods_dir.join("Censor Remover & No Outlines/mod.ini").is_file());
        assert!(mods_dir.join("Pasta Ação/a.ini").is_file());
        assert_eq!(errors.len(), 2, "{errors:?}");
        assert!(errors[0].starts_with("notes.txt: "), "{errors:?}");
        assert!(errors[1].starts_with("broken.7Z: "), "{errors:?}");
        let leftovers = fs::read_dir(&mods_dir)
            .expect("read")
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with(".zmm-"))
            .count();
        assert_eq!(leftovers, 0);
    }

    #[test]
    fn settings_without_download_mode_default_to_automatic() {
        let tmp = TempDir::new().expect("tempdir");
        fs::write(tmp.path().join("settings.json"), r#"{"mods_dir":null}"#).expect("write");
        let store = SettingsStore::load(tmp.path());
        assert!(!store.corrupt);
        assert_eq!(store.settings.download_mode, download::Mode::Automatic);

        fs::write(
            tmp.path().join("settings.json"),
            r#"{"mods_dir":null,"download_mode":"Default"}"#,
        )
        .expect("write");
        assert_eq!(SettingsStore::load(tmp.path()).settings.download_mode, download::Mode::Default);

        // Unknown mode trips the write gate instead of silently resetting the file
        fs::write(
            tmp.path().join("settings.json"),
            r#"{"mods_dir":null,"download_mode":"Turbo"}"#,
        )
        .expect("write");
        assert!(SettingsStore::load(tmp.path()).corrupt);
    }

    #[tokio::test]
    async fn download_preview_best_effort_rejects_disallowed_urls() {
        let tmp = TempDir::new().expect("tempdir");
        download_preview_best_effort(tmp.path(), "http://images.gamebanana.com/img.jpg").await;
        download_preview_best_effort(tmp.path(), "https://evil.example.com/img.jpg").await;
        assert!(!tmp.path().join("preview.jpg").exists());
    }
}

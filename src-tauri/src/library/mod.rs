// Mod library scanning, toggling, preview discovery, and metadata persistence.
//
// Preview discovery adapted from PeakyModManager_v3 (MIT License, Tian-W001/PeakyModManager_v3,
// `src/main/domain/modInfo.ts`).
// `DISABLED*` folder naming and exclusion conventions adapted from XXMI-Launcher (GPLv3 License,
// SpectrumQT/XXMI-Launcher, `mod_manager.py`).

pub mod character;
pub mod import;
pub mod shaderfixes;

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};
use thiserror::Error;

const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "webp", "gif"];

#[derive(Debug, Error)]
pub enum LibraryError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("Refusing to overwrite corrupt or unreadable metadata at {0}")]
    WriteGateBlocked(PathBuf),
    #[error("Target path already exists: {0}")]
    TargetExists(PathBuf),
    #[error("Mod not found: {0}")]
    ModNotFound(String),
    #[error("Invalid mod id: {0}")]
    InvalidModId(String),
    #[error("Unsafe path traversal detected in archive entry: {0}")]
    PathTraversal(String),
    #[error("Unsupported archive or source: {0}")]
    UnsupportedArchive(String),
    #[error("Archive extraction error: {0}")]
    Archive(String),
    #[error("RAR import needs bsdtar (Windows 10+ has it; on Linux install libarchive-tools)")]
    BsdtarMissing,
    #[error("No .ini files found in updated mod")]
    NoIniFound,
}

fn default_meta_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ZmmMeta {
    #[serde(default = "default_meta_version")]
    pub v: u32,
    pub gb_id: Option<u64>,
    pub file_id: Option<u64>,
    pub file_name: Option<String>,
    pub character: Option<String>,
    pub character_id: Option<u32>,
    pub installed_at: Option<i64>,
    pub source_mdate: Option<i64>,
    pub title: Option<String>,
    pub author: Option<String>,
    pub version: Option<String>,
    pub preview: Option<String>,
}

impl Default for ZmmMeta {
    fn default() -> Self {
        Self {
            v: 1,
            gb_id: None,
            file_id: None,
            file_name: None,
            character: None,
            character_id: None,
            installed_at: None,
            source_mdate: None,
            title: None,
            author: None,
            version: None,
            preview: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ModEntry {
    pub id: String,
    pub folder_name: String,
    pub display_name: String,
    pub path: PathBuf,
    pub group: Option<String>,
    pub enabled: bool,
    pub character: String,
    pub character_id: Option<u32>,
    pub preview_path: Option<PathBuf>,
    /// `preview_path` first, then saved gallery images from `EXTRA_PREVIEWS_DIR`.
    #[serde(default)]
    pub preview_paths: Vec<PathBuf>,
    pub meta: Option<ZmmMeta>,
    pub meta_corrupt: bool,
}

/// Checks `%APPDATA%\XXMI Launcher\ZZMI\Mods` and returns it if the directory exists.
pub fn default_mods_dir() -> Option<PathBuf> {
    let appdata = std::env::var_os("APPDATA")?;
    let path = PathBuf::from(appdata)
        .join("XXMI Launcher")
        .join("ZZMI")
        .join("Mods");
    if path.is_dir() { Some(path) } else { None }
}

pub(crate) fn is_ignored_dir_name(name: &str) -> bool {
    name.starts_with('.') || name.starts_with(".zmm-tmp-") || name.starts_with(".zmm-old-")
}

pub(crate) fn is_enabled_folder_name(folder_name: &str) -> bool {
    !folder_name
        .get(..8)
        .is_some_and(|p| p.eq_ignore_ascii_case("DISABLED"))
}

/// Strips leading `DISABLED_` / `DISABLED ` / `DISABLED` (case-insensitive) when followed by a name.
pub(crate) fn strip_disabled_prefix(folder_name: &str) -> &str {
    if folder_name
        .get(..9)
        .is_some_and(|p| p.eq_ignore_ascii_case("DISABLED_") || p.eq_ignore_ascii_case("DISABLED "))
        && folder_name.len() > 9
    {
        return &folder_name[9..];
    }
    if folder_name
        .get(..8)
        .is_some_and(|p| p.eq_ignore_ascii_case("DISABLED"))
        && folder_name.len() > 8
    {
        return &folder_name[8..];
    }
    folder_name
}

/// Strips the app's load-order marker `[Pnn] ` (any digit count) when followed by a name.
pub(crate) fn strip_priority_prefix(folder_name: &str) -> &str {
    let Some(rest) = folder_name.strip_prefix("[P") else {
        return folder_name;
    };
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    match rest[digits..].strip_prefix("] ") {
        Some(name) if digits > 0 && !name.is_empty() => name,
        _ => folder_name,
    }
}

/// Reads `.zmm.json` from `mod_dir`.
/// Returns `(None, false)` when missing, `(Some(meta), false)` when valid,
/// and `(None, true)` when the file exists but cannot be read or parsed.
pub(crate) fn read_meta(mod_dir: &Path) -> (Option<ZmmMeta>, bool) {
    let meta_path = mod_dir.join(".zmm.json");
    match fs::symlink_metadata(&meta_path) {
        Err(e) if e.kind() == ErrorKind::NotFound => (None, false),
        Err(_) => (None, true),
        Ok(_) => match fs::read_to_string(&meta_path) {
            Ok(raw) => match serde_json::from_str::<ZmmMeta>(&raw) {
                Ok(meta) => (Some(meta), false),
                Err(_) => (None, true),
            },
            Err(_) => (None, true),
        },
    }
}

/// Writes `.zmm.json` via a temp file + atomic rename, enforcing the write gate:
/// if `.zmm.json` already exists and is unreadable or invalid JSON, refuses to overwrite.
pub(crate) fn write_meta_atomic(mod_dir: &Path, meta: &ZmmMeta) -> Result<(), LibraryError> {
    let meta_path = mod_dir.join(".zmm.json");
    let (_, corrupt) = read_meta(mod_dir);
    if corrupt {
        return Err(LibraryError::WriteGateBlocked(meta_path));
    }

    let tmp_name = format!(".zmm.json.tmp.{:016x}", fastrand::u64(..));
    let tmp_path = mod_dir.join(tmp_name);
    let json = serde_json::to_string_pretty(meta)?;

    if let Err(err) = fs::write(&tmp_path, json) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    if let Err(err) = fs::rename(&tmp_path, &meta_path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    Ok(())
}

fn is_safe_relative_subpath(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\0') {
        return false;
    }
    let path = Path::new(rel);
    let mut has_normal = false;
    for comp in path.components() {
        match comp {
            Component::Normal(_) => has_normal = true,
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return false,
        }
    }
    has_normal
}

fn has_image_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| IMAGE_EXTENSIONS.iter().any(|k| ext.eq_ignore_ascii_case(k)))
}

fn looks_like_texture_file(path: &Path) -> bool {
    let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
        return false;
    };
    let lower = stem.to_ascii_lowercase();
    if lower.len() == 8 && lower.bytes().all(|b| b.is_ascii_hexdigit()) {
        return true;
    }
    const TEXTURE_TOKENS: &[&str] = &[
        "diffuse",
        "normal",
        "normalmap",
        "lightmap",
        "materialmap",
        "metalmap",
        "shadow",
        "ramp",
        "mask",
        "alpha",
        "emissive",
        "texture",
        "body",
        "hair",
        "face",
        "head",
        "dress",
        "cloth",
        "weapon",
        "eyes",
        "skin",
        "glow",
        "outline",
        "decal",
    ];
    if TEXTURE_TOKENS.iter().any(|tok| lower.contains(tok)) {
        return true;
    }
    lower.ends_with("_d")
        || lower.ends_with("_n")
        || lower.ends_with("_l")
        || lower.ends_with("_m")
        || lower.ends_with("_ao")
        || lower.ends_with("_tex")
}

fn list_extra_previews(mod_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(mod_dir.join(EXTRA_PREVIEWS_DIR)) else {
        return Vec::new();
    };
    let mut extras: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter_map(|e| {
            let is_plain_file = e.file_type().is_ok_and(|t| t.is_file());
            let path = e.path();
            (is_plain_file && has_image_extension(&path)).then_some(path)
        })
        .collect();
    extras.sort();
    extras
}

fn discover_preview(mod_dir: &Path, meta: Option<&ZmmMeta>) -> Option<PathBuf> {
    if let Some(preview_rel) = meta.and_then(|m| m.preview.as_deref())
        && is_safe_relative_subpath(preview_rel)
    {
        let candidate = mod_dir.join(preview_rel);
        if has_image_extension(&candidate)
            && fs::symlink_metadata(&candidate)
                .is_ok_and(|m| m.is_file() && !m.file_type().is_symlink())
        {
            return Some(candidate);
        }
    }

    let mut root_images: Vec<PathBuf> = fs::read_dir(mod_dir)
        .ok()
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|e| e.path())
                .filter(|p| p.is_file() && has_image_extension(p))
                .collect()
        })
        .unwrap_or_default();

    root_images.sort_by(|a, b| {
        let an = a
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let bn = b
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        an.cmp(&bn)
    });

    if let Some(preview) = root_images.iter().find(|p| {
        p.file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|s| {
                s.eq_ignore_ascii_case("preview")
                    || s.eq_ignore_ascii_case("thumb")
                    || s.eq_ignore_ascii_case("cover")
            })
    }) {
        return Some(preview.clone());
    }

    if let Some(first_extra) = list_extra_previews(mod_dir).into_iter().next() {
        return Some(first_extra);
    }

    root_images
        .into_iter()
        .find(|p| !looks_like_texture_file(p))
}

/// Hidden folder (ignored by the scanner) holding extra gallery images saved at download time.
pub const EXTRA_PREVIEWS_DIR: &str = ".zmm-previews";

fn discover_preview_paths(mod_dir: &Path, preview_path: Option<&PathBuf>) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = preview_path.cloned().into_iter().collect();
    for extra in list_extra_previews(mod_dir) {
        if !paths.contains(&extra) {
            paths.push(extra);
        }
    }
    paths
}

fn is_ini_file(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("ini"))
}

fn dir_has_direct_ini_or_meta(dir: &Path) -> bool {
    if dir.join(".zmm.json").is_file() {
        return true;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries
        .filter_map(Result::ok)
        .any(|e| is_ini_file(&e.path()))
}

fn dir_contains_ini_or_meta_recursive(dir: &Path) -> bool {
    if dir_has_direct_ini_or_meta(dir) {
        return true;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if path.is_dir() {
            let name = entry.file_name();
            if name.to_str().is_some_and(is_ignored_dir_name) {
                continue;
            }
            if dir_contains_ini_or_meta_recursive(&path) {
                return true;
            }
        }
    }
    false
}

fn is_group_folder(dir: &Path) -> bool {
    if dir_has_direct_ini_or_meta(dir) {
        return false;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if is_ignored_dir_name(&name) {
            continue;
        }
        if dir_contains_ini_or_meta_recursive(&path) {
            return true;
        }
    }
    false
}

pub(crate) fn build_mod_entry(mod_dir: &Path, id: String, group: Option<String>) -> ModEntry {
    let folder_name = mod_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_string();
    let enabled = is_enabled_folder_name(&folder_name);
    let display_name = strip_priority_prefix(strip_disabled_prefix(&folder_name)).to_string();
    let (meta, meta_corrupt) = read_meta(mod_dir);
    let preview_path = discover_preview(mod_dir, meta.as_ref());
    let preview_paths = discover_preview_paths(mod_dir, preview_path.as_ref());

    let raw_character = meta
        .as_ref()
        .and_then(|m| m.character.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| character::infer_character(mod_dir));
    let raw_character_id = meta.as_ref().and_then(|m| m.character_id);
    let (character, character_id) =
        character::canonicalize_character(&raw_character, raw_character_id);

    ModEntry {
        id,
        folder_name,
        display_name,
        path: mod_dir.to_path_buf(),
        group,
        enabled,
        character,
        character_id,
        preview_path,
        preview_paths,
        meta,
        meta_corrupt,
    }
}

/// Resolves a relative mod `id` (e.g. `"Maid_Ellen"` or `"Group/Maid_Ellen"`) under `mods_dir`.
pub(crate) fn resolve_mod_path(
    mods_dir: &Path,
    id: &str,
) -> Result<(PathBuf, Option<String>), LibraryError> {
    if id.is_empty() || id.contains('\0') {
        return Err(LibraryError::InvalidModId(id.to_string()));
    }
    let normalized = id.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').collect();
    if parts.is_empty() || parts.len() > 2 {
        return Err(LibraryError::InvalidModId(id.to_string()));
    }
    for part in &parts {
        if part.is_empty() || *part == "." || *part == ".." || part.contains(':') {
            return Err(LibraryError::InvalidModId(id.to_string()));
        }
    }

    let mut path = mods_dir.to_path_buf();
    for part in &parts {
        path.push(part);
    }

    let group = if parts.len() == 2 {
        Some(parts[0].to_string())
    } else {
        None
    };

    if !path.is_dir() {
        return Err(LibraryError::ModNotFound(id.to_string()));
    }

    Ok((path, group))
}

/// Scans `mods_dir` for installed mods (including 1-level group folders).
pub fn scan(mods_dir: &Path) -> Result<Vec<ModEntry>, LibraryError> {
    let mut mods = Vec::new();

    for entry in fs::read_dir(mods_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if is_ignored_dir_name(&name) {
            continue;
        }

        if is_group_folder(&path) {
            for child in fs::read_dir(&path)? {
                let child = child?;
                let child_path = child.path();
                if !child_path.is_dir() {
                    continue;
                }
                let Some(child_name) = child.file_name().to_str().map(str::to_string) else {
                    continue;
                };
                if is_ignored_dir_name(&child_name) {
                    continue;
                }
                let id = format!("{name}/{child_name}");
                mods.push(build_mod_entry(&child_path, id, Some(name.clone())));
            }
        } else {
            mods.push(build_mod_entry(&path, name, None));
        }
    }

    mods.sort_by(|a, b| {
        a.id.to_ascii_lowercase()
            .cmp(&b.id.to_ascii_lowercase())
            .then_with(|| a.id.cmp(&b.id))
    });

    Ok(mods)
}

/// Toggles a mod between enabled (`<Name>`) and disabled (`DISABLED_<Name>`) via atomic rename.
/// Returns `LibraryError::TargetExists` if the destination folder already exists.
pub fn toggle(mods_dir: &Path, id: &str, enabled: bool) -> Result<ModEntry, LibraryError> {
    let (mod_path, group) = resolve_mod_path(mods_dir, id)?;
    let folder_name = mod_path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| LibraryError::InvalidModId(id.to_string()))?
        .to_string();

    let currently_enabled = is_enabled_folder_name(&folder_name);
    if currently_enabled == enabled {
        return Ok(build_mod_entry(&mod_path, id.replace('\\', "/"), group));
    }

    let base_name = strip_disabled_prefix(&folder_name);
    let target_name = if enabled {
        base_name.to_string()
    } else {
        format!("DISABLED_{base_name}")
    };

    let parent = mod_path
        .parent()
        .ok_or_else(|| LibraryError::InvalidModId(id.to_string()))?;
    let target_path = parent.join(&target_name);

    if fs::symlink_metadata(&target_path).is_ok() {
        return Err(LibraryError::TargetExists(target_path));
    }

    fs::rename(&mod_path, &target_path)?;

    let new_id = match &group {
        Some(g) => format!("{g}/{target_name}"),
        None => target_name,
    };

    Ok(build_mod_entry(&target_path, new_id, group))
}

/// Assigns a character to a mod and persists it to `.zmm.json` (respecting the write gate).
pub fn assign_character(
    mods_dir: &Path,
    id: &str,
    character: &str,
    character_id: Option<u32>,
) -> Result<ModEntry, LibraryError> {
    let (mod_path, group) = resolve_mod_path(mods_dir, id)?;
    let (existing_meta, corrupt) = read_meta(&mod_path);
    if corrupt {
        return Err(LibraryError::WriteGateBlocked(mod_path.join(".zmm.json")));
    }

    let mut meta = existing_meta.unwrap_or_default();
    meta.character = Some(character.to_string());
    meta.character_id = character_id;

    write_meta_atomic(&mod_path, &meta)?;

    Ok(build_mod_entry(&mod_path, id.replace('\\', "/"), group))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn toggle_enabled_disabled_roundtrip() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path();
        let mod_dir = mods_dir.join("Maid_Ellen");
        fs::create_dir_all(&mod_dir).expect("create mod dir");
        fs::write(mod_dir.join("ellen.ini"), "[Constants]\n").expect("write ini");

        let disabled = toggle(mods_dir, "Maid_Ellen", false).expect("disable mod");
        assert!(!disabled.enabled);
        assert_eq!(disabled.folder_name, "DISABLED_Maid_Ellen");
        assert_eq!(disabled.display_name, "Maid_Ellen");
        assert_eq!(disabled.id, "DISABLED_Maid_Ellen");
        assert!(mods_dir.join("DISABLED_Maid_Ellen").is_dir());
        assert!(!mods_dir.join("Maid_Ellen").exists());

        let reenabled = toggle(mods_dir, "DISABLED_Maid_Ellen", true).expect("enable mod");
        assert!(reenabled.enabled);
        assert_eq!(reenabled.folder_name, "Maid_Ellen");
        assert_eq!(reenabled.display_name, "Maid_Ellen");
        assert_eq!(reenabled.id, "Maid_Ellen");
        assert!(mods_dir.join("Maid_Ellen").is_dir());
        assert!(!mods_dir.join("DISABLED_Maid_Ellen").exists());

        // Also handle DISABLEDFoo (without underscore) when enabling.
        let no_underscore = mods_dir.join("DISABLEDFoo");
        fs::create_dir_all(&no_underscore).expect("create no_underscore");
        fs::write(no_underscore.join("foo.ini"), "[Constants]\n").expect("write ini");
        let enabled_foo = toggle(mods_dir, "DISABLEDFoo", true).expect("enable DISABLEDFoo");
        assert!(enabled_foo.enabled);
        assert_eq!(enabled_foo.folder_name, "Foo");
        assert!(mods_dir.join("Foo").is_dir());
    }

    #[test]
    fn toggle_keeps_priority_marker_and_hides_it_in_display_name() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path();
        fs::create_dir_all(mods_dir.join("[P02] Ellen")).expect("create mod dir");

        let disabled = toggle(mods_dir, "[P02] Ellen", false).expect("disable");
        assert_eq!(disabled.id, "DISABLED_[P02] Ellen");
        assert_eq!(disabled.display_name, "Ellen");
        let enabled = toggle(mods_dir, "DISABLED_[P02] Ellen", true).expect("enable");
        assert_eq!(enabled.id, "[P02] Ellen");
        assert_eq!(enabled.display_name, "Ellen");

        assert_eq!(strip_priority_prefix("[P123] X"), "X");
        assert_eq!(strip_priority_prefix("[P] X"), "[P] X");
        assert_eq!(strip_priority_prefix("[P01] "), "[P01] ");
        assert_eq!(strip_priority_prefix("[P01]X"), "[P01]X");
    }

    #[test]
    fn toggle_refused_if_target_exists() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path();

        let enabled_dir = mods_dir.join("Ellen_Skin");
        let disabled_dir = mods_dir.join("DISABLED_Ellen_Skin");
        fs::create_dir_all(&enabled_dir).expect("create enabled");
        fs::create_dir_all(&disabled_dir).expect("create disabled");
        fs::write(enabled_dir.join("a.ini"), "enabled").expect("write enabled ini");
        fs::write(disabled_dir.join("b.ini"), "disabled").expect("write disabled ini");

        let err = toggle(mods_dir, "Ellen_Skin", false).expect_err("must refuse collision");
        assert!(matches!(err, LibraryError::TargetExists(_)));
        assert!(enabled_dir.join("a.ini").is_file());
        assert!(disabled_dir.join("b.ini").is_file());
    }

    #[test]
    fn corrupt_meta_blocks_write_gate_and_flags_scan() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path();
        let mod_dir = mods_dir.join("Ellen_BrokenMeta");
        fs::create_dir_all(&mod_dir).expect("create mod");
        fs::write(mod_dir.join("ellen.ini"), "[Constants]\n").expect("write ini");
        fs::write(mod_dir.join(".zmm.json"), "{ invalid json").expect("write corrupt meta");

        let scanned = scan(mods_dir).expect("scan");
        assert_eq!(scanned.len(), 1);
        assert!(scanned[0].meta.is_none());
        assert!(scanned[0].meta_corrupt);

        let err = assign_character(mods_dir, "Ellen_BrokenMeta", "Ellen Joe", Some(1))
            .expect_err("write gate should block corrupt meta overwrite");
        assert!(matches!(err, LibraryError::WriteGateBlocked(_)));
        assert_eq!(
            fs::read_to_string(mod_dir.join(".zmm.json")).expect("read corrupt"),
            "{ invalid json"
        );
    }

    #[test]
    fn discover_preview_requires_image_extension_for_meta_preview() {
        let tmp = TempDir::new().expect("temp dir");
        let mod_dir = tmp.path();
        fs::write(mod_dir.join("notes.txt"), "not an image").expect("write txt");
        let meta = ZmmMeta {
            preview: Some("notes.txt".to_string()),
            ..Default::default()
        };
        assert_eq!(discover_preview(mod_dir, Some(&meta)), None);
    }

    #[test]
    fn preview_paths_lists_main_preview_then_sorted_extras() {
        let tmp = TempDir::new().expect("temp dir");
        let mod_dir = tmp.path();
        let extras = mod_dir.join(EXTRA_PREVIEWS_DIR);
        fs::create_dir(&extras).expect("mkdir");
        for name in ["03.jpg", "02.jpg"] {
            fs::write(extras.join(name), "x").expect("write");
        }
        fs::write(extras.join("note.txt"), "x").expect("write");
        let main = mod_dir.join("preview.jpg");
        let paths = discover_preview_paths(mod_dir, Some(&main));
        assert_eq!(
            paths,
            vec![main, extras.join("02.jpg"), extras.join("03.jpg")]
        );
        assert!(discover_preview_paths(mod_dir.join("none").as_path(), None).is_empty());
    }
}

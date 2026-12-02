// Mod archive import, path-traversal protection, wrapper flattening, and atomic in-place updates.
//
// Lossless 3DMigoto `[Constants]` `global persist` value preservation and `d3dx_user.ini` sync
// adapted from PeakyModManager_v3 (MIT License, Tian-W001/PeakyModManager_v3,
// `src/main/domain/iniSync.ts` and `src/shared/threeDMigoto/parser.ts`).
// `DISABLED*` folder naming preservation adapted from XXMI-Launcher (GPLv3 License,
// SpectrumQT/XXMI-Launcher, `mod_manager.py`).

use crate::library::{
    build_mod_entry, is_ignored_dir_name, read_meta, resolve_mod_path, write_meta_atomic,
    LibraryError, ModEntry, ZmmMeta,
};
use sevenz_rust::{Password, SevenZReader};
use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::{self, BufReader};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Output};
use zip::ZipArchive;

/// RAII guard that removes a staging directory unless defused after rename.
struct TempDirGuard {
    path: Option<PathBuf>,
}

impl TempDirGuard {
    fn new(path: PathBuf) -> Self {
        Self { path: Some(path) }
    }

    fn defuse(&mut self) {
        self.path = None;
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        if let Some(ref p) = self.path {
            let _ = fs::remove_dir_all(p);
        }
    }
}

/// RAII guard for `update_in_place` that cleans up staging and restores `.zmm-old-*` on failure.
struct UpdateTransactionGuard {
    old_backup: Option<PathBuf>,
    target_path: PathBuf,
    staging_dir: Option<PathBuf>,
}

impl UpdateTransactionGuard {
    fn new(old_backup: PathBuf, target_path: PathBuf) -> Self {
        Self {
            old_backup: Some(old_backup),
            target_path,
            staging_dir: None,
        }
    }

    fn set_staging(&mut self, staging: PathBuf) {
        self.staging_dir = Some(staging);
    }

    fn commit(&mut self) {
        self.staging_dir = None;
        if let Some(old) = self.old_backup.take() {
            let _ = fs::remove_dir_all(old);
        }
    }
}

impl Drop for UpdateTransactionGuard {
    fn drop(&mut self) {
        if let Some(ref staging) = self.staging_dir {
            let _ = fs::remove_dir_all(staging);
        }
        if let Some(ref old) = self.old_backup
            && old.exists()
            && !self.target_path.exists()
        {
            if let Some(parent) = self.target_path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::rename(old, &self.target_path);
        }
    }
}

/// Validates an archive entry path against directory traversal, absolute paths, Windows prefixes,
/// and null bytes. Returns a sanitized relative `PathBuf` (empty if the entry is just `.`).
fn validate_archive_entry_path(raw: &str) -> Result<PathBuf, LibraryError> {
    if raw.contains('\0') {
        return Err(LibraryError::PathTraversal(raw.to_string()));
    }
    if raw.starts_with('/') || raw.starts_with('\\') {
        return Err(LibraryError::PathTraversal(raw.to_string()));
    }
    let bytes = raw.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(LibraryError::PathTraversal(raw.to_string()));
    }

    let mut clean = PathBuf::new();
    for segment in raw.split(['/', '\\']) {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." {
            return Err(LibraryError::PathTraversal(raw.to_string()));
        }
        if segment.contains(':') {
            return Err(LibraryError::PathTraversal(raw.to_string()));
        }
        clean.push(segment);
    }

    for comp in Path::new(raw).components() {
        match comp {
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(LibraryError::PathTraversal(raw.to_string()));
            }
            Component::CurDir | Component::Normal(_) => {}
        }
    }

    Ok(clean)
}

fn create_staging_dir(mods_dir: &Path) -> Result<PathBuf, LibraryError> {
    fs::create_dir_all(mods_dir)?;
    let staging = mods_dir.join(format!(".zmm-tmp-{:016x}", fastrand::u64(..)));
    fs::create_dir_all(&staging)?;
    Ok(staging)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), LibraryError> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name();
        if name
            .to_str()
            .is_some_and(|n| n.starts_with(".zmm-tmp-") || n.starts_with(".zmm-old-"))
        {
            continue;
        }
        let target = dst.join(&name);
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if file_type.is_file() {
            fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

fn extract_zip(src_path: &Path, staging_dir: &Path) -> Result<(), LibraryError> {
    let file = File::open(src_path)?;
    let mut archive =
        ZipArchive::new(BufReader::new(file)).map_err(|e| LibraryError::Archive(e.to_string()))?;

    // Pre-validate all entry paths before writing anything to disk.
    let mut validated_paths = Vec::with_capacity(archive.len());
    for i in 0..archive.len() {
        let entry = archive
            .by_index_raw(i)
            .map_err(|e| LibraryError::Archive(e.to_string()))?;
        if let Some(mode) = entry.unix_mode()
            && (mode & 0o170000) == 0o120000
        {
            return Err(LibraryError::PathTraversal(entry.name().to_string()));
        }
        let rel = validate_archive_entry_path(entry.name())?;
        validated_paths.push(rel);
    }

    for (i, rel) in validated_paths.into_iter().enumerate() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| LibraryError::Archive(e.to_string()))?;
        if rel.as_os_str().is_empty() {
            continue;
        }
        let out_path = staging_dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out_path)?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut out_file = File::create(&out_path)?;
            io::copy(&mut entry, &mut out_file)?;
        }
    }

    Ok(())
}

fn extract_7z(src_path: &Path, staging_dir: &Path) -> Result<(), LibraryError> {
    let mut file = File::open(src_path)?;
    let len = file.metadata()?.len();
    let mut reader = SevenZReader::new(&mut file, len, Password::empty())
        .map_err(|e| LibraryError::Archive(e.to_string()))?;

    for entry in &reader.archive().files {
        validate_archive_entry_path(entry.name())?;
    }

    reader
        .for_each_entries(|entry, r| {
            let rel = validate_archive_entry_path(entry.name())
                .map_err(|e| sevenz_rust::Error::other(e.to_string()))?;
            if rel.as_os_str().is_empty() {
                return Ok(true);
            }
            let out_path = staging_dir.join(&rel);
            if entry.is_directory() {
                fs::create_dir_all(&out_path).map_err(sevenz_rust::Error::io)?;
            } else {
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(sevenz_rust::Error::io)?;
                }
                let mut out_file = File::create(&out_path).map_err(sevenz_rust::Error::io)?;
                io::copy(r, &mut out_file).map_err(sevenz_rust::Error::io)?;
            }
            Ok(true)
        })
        .map_err(|e| LibraryError::Archive(e.to_string()))?;

    Ok(())
}

fn bsdtar_path() -> Result<PathBuf, LibraryError> {
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").ok_or(LibraryError::BsdtarMissing)?;
        let tar = PathBuf::from(root).join("System32").join("tar.exe");
        if tar.is_file() {
            Ok(tar)
        } else {
            Err(LibraryError::BsdtarMissing)
        }
    }
    #[cfg(not(windows))]
    {
        Ok(PathBuf::from("bsdtar"))
    }
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|dir| dir.join(name))
        .find(|p| p.is_file())
}

fn sevenzip_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        ["ProgramFiles", "ProgramFiles(x86)"]
            .into_iter()
            .filter_map(std::env::var_os)
            .map(|root| PathBuf::from(root).join("7-Zip").join("7z.exe"))
            .find(|p| p.is_file())
            .or_else(|| find_in_path("7z.exe"))
    }
    #[cfg(not(windows))]
    {
        ["7zz", "7z", "7za"].into_iter().find_map(find_in_path)
    }
}

fn run_archiver(program: &Path, args: &[&OsStr]) -> Result<Output, LibraryError> {
    let mut cmd = Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output()?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let line = stderr
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .unwrap_or("archive tool failed");
        return Err(LibraryError::Archive(line.to_string()));
    }
    Ok(out)
}

fn run_bsdtar(args: &[&OsStr]) -> Result<Output, LibraryError> {
    run_archiver(&bsdtar_path()?, args).map_err(|e| match e {
        LibraryError::Io(io_err) if io_err.kind() == io::ErrorKind::NotFound => {
            LibraryError::BsdtarMissing
        }
        other => other,
    })
}

fn find_symlink(dir: &Path) -> Result<Option<PathBuf>, LibraryError> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            return Ok(Some(entry.path()));
        }
        if file_type.is_dir()
            && let Some(link) = find_symlink(&entry.path())?
        {
            return Ok(Some(link));
        }
    }
    Ok(None)
}

fn reject_symlinks(staging_dir: &Path) -> Result<(), LibraryError> {
    if let Some(link) = find_symlink(staging_dir)? {
        let name = link
            .strip_prefix(staging_dir)
            .unwrap_or(&link)
            .display()
            .to_string();
        let _ = fs::remove_dir_all(staging_dir);
        return Err(LibraryError::PathTraversal(name));
    }
    Ok(())
}

fn extract_rar_bsdtar(src_path: &Path, staging_dir: &Path) -> Result<(), LibraryError> {
    let listing = run_bsdtar(&[OsStr::new("-tf"), src_path.as_os_str()])?;
    for name in String::from_utf8_lossy(&listing.stdout)
        .lines()
        .filter(|l| !l.is_empty())
    {
        validate_archive_entry_path(name)?;
    }

    run_bsdtar(&[
        OsStr::new("-xf"),
        src_path.as_os_str(),
        OsStr::new("-C"),
        staging_dir.as_os_str(),
    ])?;

    reject_symlinks(staging_dir)
}

fn extract_rar_7z(sevenzip: &Path, src_path: &Path, staging_dir: &Path) -> Result<(), LibraryError> {
    let listing = run_archiver(
        sevenzip,
        &[
            OsStr::new("l"),
            OsStr::new("-slt"),
            OsStr::new("-ba"),
            OsStr::new("-sccUTF-8"),
            src_path.as_os_str(),
        ],
    )?;
    for name in String::from_utf8_lossy(&listing.stdout)
        .lines()
        .filter_map(|l| l.strip_prefix("Path = "))
    {
        validate_archive_entry_path(name)?;
    }

    let mut out_dir = OsString::from("-o");
    out_dir.push(staging_dir);
    run_archiver(
        sevenzip,
        &[
            OsStr::new("x"),
            OsStr::new("-y"),
            &out_dir,
            OsStr::new("-scsUTF-8"),
            src_path.as_os_str(),
        ],
    )?;

    reject_symlinks(staging_dir)
}

fn extract_rar(src_path: &Path, staging_dir: &Path) -> Result<(), LibraryError> {
    match extract_rar_bsdtar(src_path, staging_dir) {
        Err(err @ (LibraryError::Archive(_) | LibraryError::BsdtarMissing)) => {
            let Some(sevenzip) = sevenzip_path() else {
                return Err(match err {
                    LibraryError::Archive(msg) => LibraryError::Archive(format!(
                        "{msg}. This RAR may need 7-Zip installed (for example, file names outside the Windows code page)"
                    )),
                    other => other,
                });
            };
            fs::remove_dir_all(staging_dir)?;
            fs::create_dir(staging_dir)?;
            extract_rar_7z(&sevenzip, src_path, staging_dir)
        }
        result => result,
    }
}

fn extract_to_staging(src_path: &Path, staging_dir: &Path) -> Result<(), LibraryError> {
    if src_path.is_dir() {
        return copy_dir_recursive(src_path, staging_dir);
    }
    if !src_path.is_file() {
        return Err(LibraryError::UnsupportedArchive(
            src_path.display().to_string(),
        ));
    }

    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();

    match ext.as_str() {
        "zip" => extract_zip(src_path, staging_dir),
        "7z" => extract_7z(src_path, staging_dir),
        "rar" => extract_rar(src_path, staging_dir),
        _ => Err(LibraryError::UnsupportedArchive(
            src_path.display().to_string(),
        )),
    }
}

/// Repeatedly flattens single-directory wrappers (e.g. `WrapperFolder/Mod/mod.ini` -> `mod.ini`
/// in `staging_dir`), returning the last unwrapped directory name if any.
fn flatten_wrapper_dirs(staging_dir: &Path) -> Result<Option<String>, LibraryError> {
    let mut unwrapped_name = None;

    loop {
        let mut entries: Vec<_> = fs::read_dir(staging_dir)?
            .filter_map(Result::ok)
            .collect();

        if entries.len() != 1 {
            break;
        }

        let only = entries.pop().expect("len == 1");
        let only_path = only.path();
        if !only_path.is_dir() {
            break;
        }

        if let Some(name) = only.file_name().to_str() {
            unwrapped_name = Some(name.to_string());
        }

        // Rename through a temporary unique name first so nested identical names (e.g. Mod/Mod/)
        // never collide during move-up.
        let lift_dir = staging_dir.join(format!(".zmm-lift-{:016x}", fastrand::u64(..)));
        fs::rename(&only_path, &lift_dir)?;

        for child in fs::read_dir(&lift_dir)? {
            let child = child?;
            let dst = staging_dir.join(child.file_name());
            fs::rename(child.path(), dst)?;
        }
        fs::remove_dir(&lift_dir)?;
    }

    Ok(unwrapped_name)
}

fn sanitize_folder_name(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if matches!(ch, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
            || ch.is_control()
        {
            out.push('_');
        } else {
            out.push(ch);
        }
    }

    let trimmed = out.trim().trim_end_matches(['.', ' ']).trim_start_matches('.');
    let candidate = if trimmed.is_empty() {
        "ImportedMod"
    } else {
        trimmed
    };

    let upper = candidate.to_ascii_uppercase();
    let is_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );

    if is_reserved {
        format!("{candidate}_mod")
    } else {
        candidate.to_string()
    }
}

const MAX_VARIANT_FOLDER_CHARS: usize = 120;

/// Folder name for one file of a multi-file mod: "{title} - {file stem}", capped for Windows paths.
/// The title is cut first so the file name, the part that tells variants apart, survives.
pub fn variant_folder_name(title: &str, file_name: &str) -> String {
    let file_name = file_name.trim();
    let lower = file_name.to_ascii_lowercase();
    let stem = [".zip", ".7z", ".rar"]
        .iter()
        .find(|ext| lower.ends_with(*ext))
        .map_or(file_name, |ext| &file_name[..file_name.len() - ext.len()])
        .trim();
    let title = title.trim();

    let joined = if title.is_empty() || stem.is_empty() {
        format!("{title}{stem}")
    } else {
        let room = MAX_VARIANT_FOLDER_CHARS.saturating_sub(stem.chars().count() + 3);
        let short: String = title.chars().take(room).collect();
        let short = short.trim_end();
        if short.is_empty() {
            stem.to_string()
        } else {
            format!("{short} - {stem}")
        }
    };
    let capped: String = joined.chars().take(MAX_VARIANT_FOLDER_CHARS).collect();
    sanitize_folder_name(&capped)
}

fn unique_target_name(mods_dir: &Path, base: &str) -> String {
    let sanitized = sanitize_folder_name(base);
    if !mods_dir.join(&sanitized).exists() {
        return sanitized;
    }
    let mut idx = 2usize;
    loop {
        let candidate = format!("{sanitized}_{idx}");
        if !mods_dir.join(&candidate).exists() {
            return candidate;
        }
        idx += 1;
    }
}

/// Imports a `.zip`, `.7z`, `.rar`, or directory into `mods_dir` safely using a staging folder.
/// `folder_hint`, when given, names the folder instead of the title (which stays the display title).
pub fn import_archive_or_dir(
    mods_dir: &Path,
    src_path: &Path,
    meta: Option<ZmmMeta>,
    folder_hint: Option<&str>,
) -> Result<ModEntry, LibraryError> {
    let staging_dir = create_staging_dir(mods_dir)?;
    let mut guard = TempDirGuard::new(staging_dir.clone());

    extract_to_staging(src_path, &staging_dir)?;
    let unwrapped_name = flatten_wrapper_dirs(&staging_dir)?;

    let raw_name = meta
        .as_ref()
        .and_then(|m| m.title.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| {
            if src_path.is_dir() {
                src_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(str::to_string)
            } else {
                src_path
                    .file_stem()
                    .and_then(|n| n.to_str())
                    .map(str::to_string)
            }
        })
        .or(unwrapped_name)
        .unwrap_or_else(|| "ImportedMod".to_string());

    if let Some(mut m) = meta {
        if m.v == 0 {
            m.v = 1;
        }
        write_meta_atomic(&staging_dir, &m)?;
    }

    let target_name = unique_target_name(mods_dir, folder_hint.unwrap_or(&raw_name));
    let target_dir = mods_dir.join(&target_name);
    fs::rename(&staging_dir, &target_dir)?;
    guard.defuse();

    Ok(build_mod_entry(&target_dir, target_name, None))
}

fn collect_ini_files_relative(
    root: &Path,
    rel: &Path,
    out: &mut Vec<PathBuf>,
) -> Result<(), LibraryError> {
    let current = root.join(rel);
    for entry in fs::read_dir(&current)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        if name.to_str().is_some_and(is_ignored_dir_name) {
            continue;
        }
        let child_rel = rel.join(&name);
        if path.is_dir() {
            collect_ini_files_relative(root, &child_rel, out)?;
        } else if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("ini"))
        {
            out.push(child_rel);
        }
    }
    Ok(())
}

fn normalize_rel_ini_key(rel: &Path) -> String {
    rel.to_string_lossy()
        .replace('\\', "/")
        .to_ascii_lowercase()
}

/// Parses a `global persist $var = val [; comment]` line inside `[Constants]`.
/// Returns `(var_key_lowercase_no_dollar, value_trimmed, byte_start_of_value, byte_end_of_value)`.
fn parse_global_persist_line(line: &str) -> Option<(String, String, usize, usize)> {
    let trimmed_start = line.trim_start();
    let indent_len = line.len() - trimmed_start.len();
    if trimmed_start.starts_with(';') || trimmed_start.is_empty() {
        return None;
    }

    // Parse first two keywords: `global` and `persist` (either order).
    let mut rest = trimmed_start;
    let kw1_end = rest.find(char::is_whitespace)?;
    let kw1 = &rest[..kw1_end];
    rest = rest[kw1_end..].trim_start();
    let kw2_end = rest.find(char::is_whitespace)?;
    let kw2 = &rest[..kw2_end];
    let after_kw2 = rest[kw2_end..].trim_start();

    let is_global_persist = (kw1.eq_ignore_ascii_case("global")
        && kw2.eq_ignore_ascii_case("persist"))
        || (kw1.eq_ignore_ascii_case("persist") && kw2.eq_ignore_ascii_case("global"));
    if !is_global_persist {
        return None;
    }

    if !after_kw2.starts_with('$') {
        return None;
    }

    let eq_rel = after_kw2.find('=')?;
    let var_token = after_kw2[..eq_rel].trim();
    if var_token.len() <= 1 || var_token.contains(char::is_whitespace) {
        return None;
    }
    let var_key = var_token.trim_start_matches('$').to_ascii_lowercase();

    let after_eq_offset = line.len() - after_kw2[eq_rel + 1..].len();
    let after_eq = &line[after_eq_offset..];
    let leading_val_ws = after_eq.len() - after_eq.trim_start_matches([' ', '\t']).len();
    let val_start = after_eq_offset + leading_val_ws;

    let before_comment = match line[val_start..].find(';') {
        Some(semi_rel) => &line[val_start..val_start + semi_rel],
        None => &line[val_start..],
    };
    let trimmed_val = before_comment.trim_end();
    let val_end = val_start + trimmed_val.len();

    let _ = indent_len;
    Some((var_key, trimmed_val.to_string(), val_start, val_end))
}

fn is_constants_section_header(line: &str) -> Option<bool> {
    let trimmed = line.trim_start_matches('\u{FEFF}').trim();
    let no_comment = trimmed.split(';').next().unwrap_or("").trim();
    if no_comment.starts_with('[') && no_comment.ends_with(']') {
        let name = no_comment[1..no_comment.len() - 1].trim();
        return Some(name.eq_ignore_ascii_case("constants"));
    }
    None
}

#[derive(Default)]
struct SavedIniValues {
    by_file_and_var: HashMap<(String, String), String>,
    by_var: HashMap<String, String>,
}

fn collect_saved_ini_values(old_dir: &Path) -> Result<SavedIniValues, LibraryError> {
    let mut saved = SavedIniValues::default();
    let mut ini_files = Vec::new();
    collect_ini_files_relative(old_dir, Path::new(""), &mut ini_files)?;
    ini_files.sort();

    for rel in ini_files {
        let Ok(content) = fs::read_to_string(old_dir.join(&rel)) else {
            continue;
        };
        let rel_key = normalize_rel_ini_key(&rel);
        let mut in_constants = false;

        for raw_line in content.lines() {
            if let Some(is_const) = is_constants_section_header(raw_line) {
                in_constants = is_const;
                continue;
            }
            if !in_constants {
                continue;
            }
            if let Some((var_key, val, _, _)) = parse_global_persist_line(raw_line) {
                saved
                    .by_file_and_var
                    .insert((rel_key.clone(), var_key.clone()), val.clone());
                saved.by_var.entry(var_key).or_insert(val);
            }
        }
    }

    Ok(saved)
}

fn merge_d3dx_user_overrides(
    mods_dir: &Path,
    mod_id: &str,
    saved: &mut SavedIniValues,
) {
    let Some(user_ini_path) = mods_dir.parent().map(|p| p.join("d3dx_user.ini")) else {
        return;
    };
    let Ok(content) = fs::read_to_string(user_ini_path) else {
        return;
    };

    let normalized_id = mod_id.replace('\\', "/").to_ascii_lowercase();
    let stripped_id = normalized_id
        .split('/')
        .map(crate::library::strip_disabled_prefix)
        .collect::<Vec<_>>()
        .join("/");

    for raw_line in content.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() || trimmed.starts_with(';') || trimmed.starts_with('[') {
            continue;
        }
        let Some((lhs, rhs)) = trimmed.split_once('=') else {
            continue;
        };
        let lhs_norm = lhs.trim().replace('\\', "/").to_ascii_lowercase();
        let Some(after_mods) = lhs_norm.strip_prefix("$/mods/").or_else(|| lhs_norm.strip_prefix("$\\mods\\")) else {
            continue;
        };

        let remainder = after_mods
            .strip_prefix(&format!("{normalized_id}/"))
            .or_else(|| after_mods.strip_prefix(&format!("{stripped_id}/")));
        let Some(rest) = remainder else {
            continue;
        };

        let Some((ini_rel, var_name)) = rest.rsplit_once('/') else {
            continue;
        };
        let var_key = var_name.trim().trim_start_matches('$').to_ascii_lowercase();
        let val = rhs.split(';').next().unwrap_or("").trim().to_string();
        if !var_key.is_empty() && !val.is_empty() {
            saved
                .by_file_and_var
                .insert((ini_rel.to_string(), var_key.clone()), val.clone());
            saved.by_var.insert(var_key, val);
        }
    }
}

fn apply_saved_ini_values(new_dir: &Path, saved: &SavedIniValues) -> Result<(), LibraryError> {
    if saved.by_file_and_var.is_empty() && saved.by_var.is_empty() {
        return Ok(());
    }

    let mut ini_files = Vec::new();
    collect_ini_files_relative(new_dir, Path::new(""), &mut ini_files)?;

    for rel in ini_files {
        let full_path = new_dir.join(&rel);
        let Ok(content) = fs::read_to_string(&full_path) else {
            continue;
        };
        let rel_key = normalize_rel_ini_key(&rel);

        let mut out = String::with_capacity(content.len());
        let mut changed = false;
        let mut in_constants = false;

        for segment in content.split_inclusive('\n') {
            let (line, eol) = if let Some(stripped) = segment.strip_suffix("\r\n") {
                (stripped, "\r\n")
            } else if let Some(stripped) = segment.strip_suffix('\n') {
                (stripped, "\n")
            } else {
                (segment, "")
            };

            if let Some(is_const) = is_constants_section_header(line) {
                in_constants = is_const;
                out.push_str(line);
                out.push_str(eol);
                continue;
            }

            if in_constants
                && let Some((var_key, current_val, val_start, val_end)) =
                    parse_global_persist_line(line)
            {
                let target_val = saved
                    .by_file_and_var
                    .get(&(rel_key.clone(), var_key.clone()))
                    .or_else(|| saved.by_var.get(&var_key));

                if let Some(new_val) = target_val
                    && new_val != &current_val
                {
                    out.push_str(&line[..val_start]);
                    out.push_str(new_val);
                    out.push_str(&line[val_end..]);
                    out.push_str(eol);
                    changed = true;
                    continue;
                }
            }

            out.push_str(line);
            out.push_str(eol);
        }

        if changed {
            fs::write(&full_path, out)?;
        }
    }

    Ok(())
}

/// Updates an existing mod in place with transactional rollback on any failure.
/// Preserves user `global persist` values in `[Constants]` (plus `d3dx_user.ini` overrides)
/// and preserves `character` / `character_id` when `new_meta` omits them.
pub fn update_in_place(
    mods_dir: &Path,
    id: &str,
    new_archive: &Path,
    new_meta: ZmmMeta,
) -> Result<ModEntry, LibraryError> {
    let (target_path, group) = resolve_mod_path(mods_dir, id)?;
    let (old_meta, meta_corrupt) = read_meta(&target_path);
    if meta_corrupt {
        return Err(LibraryError::WriteGateBlocked(
            target_path.join(".zmm.json"),
        ));
    }

    let old_backup = mods_dir.join(format!(".zmm-old-{:016x}", fastrand::u64(..)));
    fs::rename(&target_path, &old_backup)?;
    let mut tx = UpdateTransactionGuard::new(old_backup.clone(), target_path.clone());

    let staging_dir = create_staging_dir(mods_dir)?;
    tx.set_staging(staging_dir.clone());

    extract_to_staging(new_archive, &staging_dir)?;
    flatten_wrapper_dirs(&staging_dir)?;

    let mut new_inis = Vec::new();
    collect_ini_files_relative(&staging_dir, Path::new(""), &mut new_inis)?;
    if new_inis.is_empty() {
        return Err(LibraryError::NoIniFound);
    }

    let mut saved = collect_saved_ini_values(&old_backup)?;
    merge_d3dx_user_overrides(mods_dir, id, &mut saved);
    apply_saved_ini_values(&staging_dir, &saved)?;

    let mut merged_meta = new_meta;
    if merged_meta.v == 0 {
        merged_meta.v = 1;
    }
    if let Some(ref prev) = old_meta {
        if merged_meta.character.is_none() {
            merged_meta.character = prev.character.clone();
        }
        if merged_meta.character_id.is_none() {
            merged_meta.character_id = prev.character_id;
        }
    }
    write_meta_atomic(&staging_dir, &merged_meta)?;

    fs::rename(&staging_dir, &target_path)?;
    tx.commit();

    Ok(build_mod_entry(
        &target_path,
        id.replace('\\', "/"),
        group,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::TempDir;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    #[test]
    fn variant_folder_name_joins_title_and_stem() {
        assert_eq!(
            variant_folder_name("Censor Remover & No Outlines", "no_outlines_0ef81.zip"),
            "Censor Remover & No Outlines - no_outlines_0ef81"
        );
        assert_eq!(variant_folder_name("Mod", "a.7z"), "Mod - a");
        assert_eq!(variant_folder_name("Mod", "a.RAR"), "Mod - a");
        assert_eq!(variant_folder_name("Mod", "readme.txt"), "Mod - readme.txt");
    }

    #[test]
    fn variant_folder_name_sanitizes_windows_chars() {
        assert_eq!(
            variant_folder_name("A: B?", "x<y>|z.zip"),
            "A_ B_ - x_y__z"
        );
        assert_eq!(variant_folder_name("Mod.", "v1..zip"), "Mod. - v1");
    }

    #[test]
    fn variant_folder_name_handles_empty_parts() {
        assert_eq!(variant_folder_name("  ", "file.zip"), "file");
        assert_eq!(variant_folder_name("Title", ".zip"), "Title");
        assert_eq!(variant_folder_name("", ""), "ImportedMod");
    }

    #[test]
    fn variant_folder_name_truncates_title_first() {
        let title = "T".repeat(300);
        let name = variant_folder_name(&title, "variant_b.zip");
        assert_eq!(name.chars().count(), MAX_VARIANT_FOLDER_CHARS);
        assert!(name.ends_with(" - variant_b"));

        let long_file = format!("{}.zip", "f".repeat(200));
        let name = variant_folder_name("Title", &long_file);
        assert_eq!(name, "f".repeat(MAX_VARIANT_FOLDER_CHARS));
    }

    fn create_zip_file(path: &Path, entries: &[(&str, &[u8])]) {
        let file = File::create(path).expect("create zip");
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default();
        for (name, data) in entries {
            if name.ends_with('/') {
                zip.add_directory(*name, options).expect("add zip dir");
            } else {
                zip.start_file(*name, options).expect("start zip file");
                zip.write_all(data).expect("write zip data");
            }
        }
        zip.finish().expect("finish zip");
    }

    #[test]
    fn nested_zip_is_flattened_on_import() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let zip_path = tmp.path().join("Ellen_Maid.zip");

        create_zip_file(
            &zip_path,
            &[
                ("WrapperFolder/Mod/mod.ini", b"[Constants]\nglobal persist $var = 1\n"),
                ("WrapperFolder/Mod/preview.png", b"pngbytes"),
            ],
        );

        let entry = import_archive_or_dir(&mods_dir, &zip_path, None, None).expect("import zip");
        assert_eq!(entry.folder_name, "Ellen_Maid");
        assert_eq!(entry.character, "Ellen Joe");
        assert!(entry.path.join("mod.ini").is_file());
        assert_eq!(
            entry.preview_path,
            Some(entry.path.join("preview.png"))
        );
        assert!(!entry.path.join("WrapperFolder").exists());
    }

    #[test]
    fn zip_with_path_traversal_is_rejected_and_cleaned_up() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let zip_path = tmp.path().join("evil.zip");

        create_zip_file(
            &zip_path,
            &[
                ("safe.ini", b"[Constants]\n"),
                ("../evil.ini", b"pwned"),
            ],
        );

        let err = import_archive_or_dir(&mods_dir, &zip_path, None, None)
            .expect_err("must reject traversal");
        assert!(matches!(err, LibraryError::PathTraversal(_)));
        assert!(!tmp.path().join("evil.ini").exists());

        // Ensure no leftover .zmm-tmp-* dirs remain in mods_dir.
        let leftovers: Vec<_> = fs::read_dir(&mods_dir)
            .expect("read mods_dir")
            .filter_map(Result::ok)
            .collect();
        assert!(leftovers.is_empty(), "leftover staging dirs: {leftovers:?}");
    }

    #[test]
    fn failed_update_in_place_restores_backup_intact_and_preserves_ini_on_success() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let mod_dir = mods_dir.join("DISABLED_Ellen_Test");
        fs::create_dir_all(&mod_dir).expect("create mod");

        let original_ini = "\u{FEFF}[Constants]\r\nglobal persist $outfit = 2  ; keep me\r\n";
        fs::write(mod_dir.join("ellen.ini"), original_ini).expect("write old ini");
        fs::write(mod_dir.join("marker.txt"), "old_version").expect("write marker");
        let old_meta = ZmmMeta {
            character: Some("Ellen Joe".to_string()),
            character_id: Some(42),
            version: Some("1.0".to_string()),
            ..Default::default()
        };
        write_meta_atomic(&mod_dir, &old_meta).expect("write old meta");

        // 1. Archive without any .ini must fail and restore .zmm-old-* intact.
        let bad_zip = tmp.path().join("no_ini.zip");
        create_zip_file(&bad_zip, &[("readme.txt", b"no ini here")]);

        let err = update_in_place(
            &mods_dir,
            "DISABLED_Ellen_Test",
            &bad_zip,
            ZmmMeta {
                version: Some("2.0".to_string()),
                ..Default::default()
            },
        )
        .expect_err("update without ini must fail");
        assert!(matches!(err, LibraryError::NoIniFound));

        assert!(mod_dir.is_dir());
        assert_eq!(
            fs::read_to_string(mod_dir.join("marker.txt")).expect("read marker"),
            "old_version"
        );
        assert_eq!(
            fs::read_to_string(mod_dir.join("ellen.ini")).expect("read ini"),
            original_ini
        );
        let leftovers: Vec<_> = fs::read_dir(&mods_dir)
            .expect("read mods_dir")
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().starts_with(".zmm-"))
            .collect();
        assert!(leftovers.is_empty(), "leftover temp dirs: {leftovers:?}");

        // 2. Valid update preserves $outfit = 2, comments, CRLF, BOM, disabled prefix, and character.
        let good_zip = tmp.path().join("update_v2.zip");
        create_zip_file(
            &good_zip,
            &[(
                "Ellen_Test/ellen.ini",
                "\u{FEFF}[Constants]\r\nglobal persist $outfit = 0  ; 0=default, 2=maid\r\n"
                    .as_bytes(),
            )],
        );

        let updated = update_in_place(
            &mods_dir,
            "DISABLED_Ellen_Test",
            &good_zip,
            ZmmMeta {
                version: Some("2.0".to_string()),
                ..Default::default()
            },
        )
        .expect("valid update should succeed");

        assert!(!updated.enabled);
        assert_eq!(updated.folder_name, "DISABLED_Ellen_Test");
        assert_eq!(updated.character, "Ellen Joe");
        assert_eq!(updated.character_id, Some(42));
        assert_eq!(
            fs::read_to_string(mod_dir.join("ellen.ini")).expect("read updated ini"),
            "\u{FEFF}[Constants]\r\nglobal persist $outfit = 2  ; 0=default, 2=maid\r\n"
        );
    }

    #[test]
    fn zip_with_unix_symlink_is_rejected() {
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let zip_path = tmp.path().join("symlink.zip");

        let file = File::create(&zip_path).expect("create zip");
        let mut zip = ZipWriter::new(file);
        zip.add_symlink("evil_link", "/etc/passwd", SimpleFileOptions::default())
            .expect("add symlink");
        zip.finish().expect("finish zip");

        let err = import_archive_or_dir(&mods_dir, &zip_path, None, None)
            .expect_err("must reject unix symlink entry");
        assert!(matches!(err, LibraryError::PathTraversal(_)));
    }

    fn bsdtar_available() -> bool {
        bsdtar_path().is_ok_and(|p| Command::new(p).arg("--version").output().is_ok())
    }

    fn rar_fixture(name: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures")
            .join(name)
    }

    fn assert_rar_imports(fixture: &str) {
        if !bsdtar_available() {
            return;
        }
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let entry = import_archive_or_dir(&mods_dir, &rar_fixture(fixture), None, None)
            .expect("import rar");
        assert_eq!(
            fs::read_to_string(entry.path.join("mod.ini")).expect("read mod.ini"),
            "[Constants]\nglobal persist $var = 1\n"
        );
        assert_eq!(
            fs::read_to_string(entry.path.join("readme.txt")).expect("read readme"),
            "hello from rar\n"
        );
    }

    #[test]
    fn rar4_imports_via_bsdtar() {
        assert_rar_imports("sample_rar4.rar");
    }

    #[test]
    fn rar5_imports_via_bsdtar() {
        assert_rar_imports("sample_rar5.rar");
    }

    #[test]
    fn rar5_with_cjk_name_falls_back_to_7zip() {
        if !bsdtar_available() {
            return;
        }
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let result =
            import_archive_or_dir(&mods_dir, &rar_fixture("sample_rar5_cjk.rar"), None, None);
        match (result, sevenzip_path()) {
            (Ok(entry), _) => assert_eq!(
                fs::read_to_string(entry.path.join("mod.ini")).expect("read mod.ini"),
                "[Constants]\nglobal persist $var = 1\n"
            ),
            (Err(err), None) => assert!(matches!(err, LibraryError::Archive(_)), "got {err:?}"),
            (Err(err), Some(_)) => panic!("7-Zip fallback failed: {err:?}"),
        }
    }

    #[test]
    fn rar_with_path_traversal_is_rejected_and_cleaned_up() {
        if !bsdtar_available() {
            return;
        }
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let rar_path = tmp.path().join("evil.rar");
        fs::copy(rar_fixture("evil_rar4.rar"), &rar_path).expect("copy fixture");

        let err = import_archive_or_dir(&mods_dir, &rar_path, None, None)
            .expect_err("must reject traversal");
        assert!(matches!(err, LibraryError::PathTraversal(_)));
        assert!(!tmp.path().join("evil.txt").exists());
        let leftovers: Vec<_> = fs::read_dir(&mods_dir)
            .expect("read mods_dir")
            .filter_map(Result::ok)
            .collect();
        assert!(leftovers.is_empty(), "leftover staging dirs: {leftovers:?}");
    }

    #[test]
    fn corrupt_rar_returns_archive_error() {
        if !bsdtar_available() {
            return;
        }
        let tmp = TempDir::new().expect("temp dir");
        let mods_dir = tmp.path().join("Mods");
        let rar_path = tmp.path().join("broken.rar");
        let junk: Vec<u8> = (0..4096u32)
            .map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8)
            .collect();
        fs::write(&rar_path, junk).expect("write junk");

        let err = import_archive_or_dir(&mods_dir, &rar_path, None, None)
            .expect_err("must reject corrupt archive");
        assert!(matches!(err, LibraryError::Archive(_)), "got {err:?}");
    }
}

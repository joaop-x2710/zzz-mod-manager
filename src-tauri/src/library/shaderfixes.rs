// Copies `ShaderFixes/` folders shipped inside enabled mods into the global ZZMI `ShaderFixes`,
// the only one 3DMigoto reads. A manifest lists the files the app copied, so only those are ever
// overwritten or removed; anything else in the global folder belongs to the user.

use super::{LibraryError, is_safe_relative_subpath, scan};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

const SHADERFIXES_DIR: &str = "ShaderFixes";
const MANIFEST_NAME: &str = ".zmm-shaderfixes.json";

// Toggles, imports and finished downloads can sync at the same time; the manifest needs one writer.
// Holds the last report returned by `sync_and_report_changes` in this session, lists sorted.
static SYNC_LOCK: Mutex<SyncReport> =
    Mutex::new(SyncReport { skipped_conflicts: Vec::new(), failed: Vec::new() });

#[derive(Debug, Default, Clone, Serialize, PartialEq, Eq)]
pub struct SyncReport {
    /// Not installed: a different file the app did not install is already there.
    pub skipped_conflicts: Vec<String>,
    /// Could not be written or removed, usually because the running game holds them.
    pub failed: Vec<String>,
}

impl SyncReport {
    pub fn needs_attention(&self) -> bool {
        !self.skipped_conflicts.is_empty() || !self.failed.is_empty()
    }
}

#[derive(Serialize, Deserialize)]
struct Manifest {
    v: u32,
    files: BTreeSet<String>,
}

/// Unreadable, corrupt or unknown-version manifests read as empty, so nothing gets removed.
fn read_manifest(path: &Path) -> BTreeSet<String> {
    fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Manifest>(&raw).ok())
        .filter(|m| m.v == 1)
        .map(|m| m.files)
        .unwrap_or_default()
}

fn write_manifest_atomic(path: &Path, files: BTreeSet<String>) -> Result<(), LibraryError> {
    let json = serde_json::to_string_pretty(&Manifest { v: 1, files })?;
    let tmp = path.with_file_name(format!("{MANIFEST_NAME}.tmp.{:016x}", fastrand::u64(..)));
    if let Err(err) = fs::write(&tmp, json).and_then(|()| fs::rename(&tmp, path)) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

fn is_safe_manifest_path(rel: &str) -> bool {
    // ':' would address an NTFS alternate data stream
    is_safe_relative_subpath(rel) && !rel.contains(':')
}

fn inside(dir: &Path, root_real: &Path) -> bool {
    dir.canonicalize().is_ok_and(|d| d.starts_with(root_real))
}

fn same_contents(a: &Path, b: &Path) -> bool {
    matches!((fs::read(a), fs::read(b)), (Ok(x), Ok(y)) if x == y)
}

/// Plain files under `dir` keyed by `/`-joined relative path; symlinks and junctions are skipped.
/// The first mod (in scan order) that ships a path wins.
// shortcut: paths differing only in case count as different files, fine while shader names are lowercase hashes.
fn collect_files(dir: &Path, prefix: &str, out: &mut BTreeMap<String, PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let (Ok(kind), Some(name)) = (entry.file_type(), entry.file_name().to_str().map(str::to_string))
        else {
            continue;
        };
        let rel = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
        if kind.is_dir() {
            collect_files(&entry.path(), &rel, out);
        } else if kind.is_file() && rel != MANIFEST_NAME {
            out.entry(rel).or_insert_with(|| entry.path());
        }
    }
}

/// Removes directories left empty by a removed file, stopping at the global `ShaderFixes`.
fn prune_empty_dirs(file: &Path, global: &Path) {
    let mut dir = file.parent();
    while let Some(d) = dir.filter(|d| *d != global) {
        if fs::remove_dir(d).is_err() {
            break;
        }
        dir = d.parent();
    }
}

/// Returns the report only when it needs attention and differs from the last one seen, so a
/// persistent conflict warns once. An empty report resets the memory.
fn take_if_changed(last: &mut SyncReport, mut report: SyncReport) -> Option<SyncReport> {
    report.skipped_conflicts.sort();
    report.failed.sort();
    if report == *last {
        return None;
    }
    *last = report.clone();
    report.needs_attention().then_some(report)
}

/// Syncs and returns the report only when the user has not been told about it yet this session.
pub fn sync_and_report_changes(mods_dir: &Path) -> Result<Option<SyncReport>, LibraryError> {
    let mut last = SYNC_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    Ok(take_if_changed(&mut last, sync(mods_dir)?))
}

/// Brings the global `ShaderFixes` (sibling of `mods_dir`) in line with the enabled mods.
/// Does nothing when `mods_dir` is not inside a ZZMI folder (no `d3dx.ini` or `ShaderFixes`).
/// Callers must hold `SYNC_LOCK`.
fn sync(mods_dir: &Path) -> Result<SyncReport, LibraryError> {
    let mut report = SyncReport::default();
    let Some(root) = mods_dir.parent() else {
        return Ok(report);
    };
    let global = root.join(SHADERFIXES_DIR);
    if !root.join("d3dx.ini").is_file() && !global.is_dir() {
        return Ok(report);
    }
    fs::create_dir_all(&global)?;
    let global_real = global.canonicalize()?;

    let mut desired = BTreeMap::new();
    for entry in scan(mods_dir)?.into_iter().filter(|e| e.enabled) {
        let Ok(children) = fs::read_dir(&entry.path) else {
            continue;
        };
        for child in children.filter_map(Result::ok) {
            if child.file_type().is_ok_and(|t| t.is_dir())
                && child
                    .file_name()
                    .to_str()
                    .is_some_and(|n| n.eq_ignore_ascii_case(SHADERFIXES_DIR))
            {
                collect_files(&child.path(), "", &mut desired);
            }
        }
    }

    let manifest_path = global.join(MANIFEST_NAME);
    let old = read_manifest(&manifest_path);
    let mut owned: BTreeSet<String> = old.iter().filter(|r| is_safe_manifest_path(r)).cloned().collect();

    // Persist the intent before copying, so a crash or a failed final write never orphans a copy.
    // Listing a file that never got copied is harmless.
    let mut on_disk = old;
    let intent: BTreeSet<String> = owned
        .iter()
        .cloned()
        .chain(desired.keys().filter(|rel| {
            fs::symlink_metadata(global.join(rel)).is_err_and(|e| e.kind() == ErrorKind::NotFound)
        }).cloned())
        .collect();
    if intent != on_disk {
        if write_manifest_atomic(&manifest_path, intent.clone()).is_err() {
            report.failed.push(MANIFEST_NAME.to_string());
            return Ok(report);
        }
        on_disk = intent.clone();
    }

    for (rel, src) in &desired {
        let dest = global.join(rel);
        let Some(parent) = dest.parent() else {
            continue;
        };
        if fs::create_dir_all(parent).is_err() || !inside(parent, &global_real) {
            report.failed.push(rel.clone());
            continue;
        }
        match fs::symlink_metadata(&dest) {
            // Missing from the intent only if it vanished since the check; the next sync picks it up
            Err(e) if e.kind() == ErrorKind::NotFound && intent.contains(rel) => {
                // Recorded before copying so a partial copy is still ours to fix or remove
                owned.insert(rel.clone());
                if fs::copy(src, &dest).is_err() {
                    report.failed.push(rel.clone());
                }
            }
            Err(_) => report.failed.push(rel.clone()),
            Ok(meta) if meta.is_file() && same_contents(src, &dest) => {}
            Ok(meta) if meta.is_file() && owned.contains(rel) => {
                if fs::copy(src, &dest).is_err() {
                    report.failed.push(rel.clone());
                }
            }
            Ok(_) => report.skipped_conflicts.push(rel.clone()),
        }
    }

    let stale: Vec<String> = owned.iter().filter(|r| !desired.contains_key(*r)).cloned().collect();
    for rel in stale {
        let dest = global.join(&rel);
        let gone = match fs::symlink_metadata(&dest) {
            Err(e) if e.kind() == ErrorKind::NotFound => true,
            Err(_) => false,
            Ok(meta) if meta.is_file() && dest.parent().is_some_and(|p| inside(p, &global_real)) => {
                match fs::remove_file(&dest) {
                    Ok(()) => {
                        prune_empty_dirs(&dest, &global);
                        true
                    }
                    Err(e) => e.kind() == ErrorKind::NotFound,
                }
            }
            // No longer a plain file inside ShaderFixes: not ours to touch, just forget it
            Ok(_) => true,
        };
        if gone {
            owned.remove(&rel);
        } else {
            report.failed.push(rel);
        }
    }

    // On failure the intent manifest stays, a safe superset of what is installed
    if owned != on_disk && write_manifest_atomic(&manifest_path, owned).is_err() {
        report.failed.push(MANIFEST_NAME.to_string());
    }
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::toggle;
    use tempfile::TempDir;

    const SHADER: &str = "abc123-ps_replace.txt";

    /// `<tmp>/ZZMI/{Mods, ShaderFixes, d3dx.ini}`, with a user file in ShaderFixes.
    fn zzmi() -> (TempDir, PathBuf, PathBuf) {
        let tmp = TempDir::new().expect("tempdir");
        let root = tmp.path().join("ZZMI");
        let mods = root.join("Mods");
        let global = root.join(SHADERFIXES_DIR);
        fs::create_dir_all(&mods).expect("mods");
        fs::create_dir_all(&global).expect("global");
        fs::write(root.join("d3dx.ini"), "[Loader]\n").expect("d3dx");
        fs::write(global.join("Sucrose.png"), "user").expect("user file");
        (tmp, mods, global)
    }

    fn shader_mod(mods: &Path, folder: &str, files: &[(&str, &str)]) {
        let dir = mods.join(folder);
        fs::create_dir_all(&dir).expect("mod dir");
        fs::write(dir.join("mod.ini"), "[Constants]\n").expect("ini");
        for (rel, body) in files {
            let path = dir.join("ShaderFixes").join(rel);
            fs::create_dir_all(path.parent().expect("parent")).expect("sf dir");
            fs::write(path, body).expect("shader");
        }
    }

    fn manifest(global: &Path) -> BTreeSet<String> {
        read_manifest(&global.join(MANIFEST_NAME))
    }

    #[test]
    fn installs_on_enable_and_removes_on_disable() {
        let (_tmp, mods, global) = zzmi();
        shader_mod(&mods, "NoOutlines", &[(SHADER, "a"), ("sub/x-ps_replace.bin", "b")]);

        let report = sync(&mods).expect("sync");
        assert!(!report.needs_attention());
        assert_eq!(fs::read_to_string(global.join(SHADER)).expect("copied"), "a");
        assert!(global.join("sub/x-ps_replace.bin").is_file());
        assert_eq!(manifest(&global).len(), 2);

        toggle(&mods, "NoOutlines", false).expect("disable");
        sync(&mods).expect("sync");
        assert!(!global.join(SHADER).exists());
        assert!(!global.join("sub").exists());
        assert!(global.is_dir());
        assert_eq!(fs::read_to_string(global.join("Sucrose.png")).expect("user"), "user");
        assert!(manifest(&global).is_empty());
    }

    #[test]
    fn shared_file_stays_until_both_mods_are_disabled() {
        let (_tmp, mods, global) = zzmi();
        shader_mod(&mods, "A", &[(SHADER, "same")]);
        shader_mod(&mods, "B", &[(SHADER, "same")]);
        sync(&mods).expect("sync");

        toggle(&mods, "A", false).expect("disable A");
        sync(&mods).expect("sync");
        assert!(global.join(SHADER).is_file());

        toggle(&mods, "B", false).expect("disable B");
        sync(&mods).expect("sync");
        assert!(!global.join(SHADER).exists());
    }

    #[test]
    fn foreign_files_are_never_overwritten_or_claimed() {
        let (_tmp, mods, global) = zzmi();
        fs::write(global.join("diff-ps_replace.txt"), "theirs").expect("foreign");
        fs::write(global.join("same-ps_replace.txt"), "x").expect("identical");
        shader_mod(&mods, "M", &[("diff-ps_replace.txt", "ours"), ("same-ps_replace.txt", "x")]);

        let report = sync(&mods).expect("sync");
        assert_eq!(report.skipped_conflicts, vec!["diff-ps_replace.txt".to_string()]);
        assert_eq!(fs::read_to_string(global.join("diff-ps_replace.txt")).expect("kept"), "theirs");
        assert!(manifest(&global).is_empty());

        toggle(&mods, "M", false).expect("disable");
        sync(&mods).expect("sync");
        assert!(global.join("diff-ps_replace.txt").is_file());
        assert!(global.join("same-ps_replace.txt").is_file());
    }

    #[test]
    fn owned_file_is_updated_when_mod_content_changes() {
        let (_tmp, mods, global) = zzmi();
        shader_mod(&mods, "M", &[(SHADER, "v1")]);
        sync(&mods).expect("sync");
        shader_mod(&mods, "M", &[(SHADER, "v2")]);
        assert!(!sync(&mods).expect("sync").needs_attention());
        assert_eq!(fs::read_to_string(global.join(SHADER)).expect("updated"), "v2");
    }

    #[test]
    fn corrupt_manifest_removes_nothing() {
        let (_tmp, mods, global) = zzmi();
        fs::write(global.join(SHADER), "left over").expect("file");
        fs::write(global.join(MANIFEST_NAME), "{ not json").expect("corrupt");
        sync(&mods).expect("sync");
        assert!(global.join(SHADER).is_file());
        assert!(global.join("Sucrose.png").is_file());
    }

    #[test]
    fn manifest_traversal_entries_are_ignored() {
        let (tmp, mods, global) = zzmi();
        let victim = tmp.path().join("ZZMI").join("d3dx.ini");
        let json = r#"{"v":1,"files":["../d3dx.ini","C:/Windows/x","a:stream"]}"#;
        fs::write(global.join(MANIFEST_NAME), json).expect("manifest");
        sync(&mods).expect("sync");
        assert!(victim.is_file());
        assert!(manifest(&global).is_empty());
    }

    #[test]
    fn unwritable_manifest_aborts_before_copying() {
        let (_tmp, mods, global) = zzmi();
        fs::create_dir(global.join(MANIFEST_NAME)).expect("dir in place of manifest");
        shader_mod(&mods, "M", &[(SHADER, "a")]);

        let report = sync(&mods).expect("sync");
        assert_eq!(report.failed, vec![MANIFEST_NAME.to_string()]);
        assert!(!global.join(SHADER).exists());
    }

    #[test]
    fn same_problems_are_reported_once_until_they_clear() {
        let report = |conflicts: &[&str], failed: &[&str]| SyncReport {
            skipped_conflicts: conflicts.iter().map(|s| s.to_string()).collect(),
            failed: failed.iter().map(|s| s.to_string()).collect(),
        };
        let mut last = SyncReport::default();
        assert!(take_if_changed(&mut last, report(&["b", "a"], &[])).is_some());
        assert!(take_if_changed(&mut last, report(&["a", "b"], &[])).is_none());
        assert!(take_if_changed(&mut last, report(&["a", "b"], &["locked"])).is_some());
        assert!(take_if_changed(&mut last, report(&[], &[])).is_none());
        assert!(take_if_changed(&mut last, report(&["a", "b"], &[])).is_some());
    }

    #[test]
    fn mods_dir_outside_zzmi_does_nothing() {
        let tmp = TempDir::new().expect("tempdir");
        let mods = tmp.path().join("Mods");
        shader_mod(&mods, "M", &[(SHADER, "a")]);
        assert_eq!(sync(&mods).expect("sync"), SyncReport::default());
        assert!(!tmp.path().join(SHADERFIXES_DIR).exists());
    }
}

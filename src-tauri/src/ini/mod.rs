// 3DMigoto INI hash parsing and mod directory scanning.
//
// Section classification (`[TextureOverride*]` / `[ShaderOverride*]`) is adapted
// from `PeakyModManager_v3` (MIT License) (`src/shared/threeDMigoto/parser.ts`).
// `DISABLED*` exclusion rules are adapted from `XXMI-Launcher` (GNU GPLv3)
// (`mod_manager.py` / `IniValidator.should_exclude`).

pub mod conflicts;
pub mod keybinds;
pub mod overlaps;

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, thiserror::Error)]
pub enum IniError {
    #[error("I/O error at {path}: {source}")]
    Io {
        path: PathBuf,
        #[source]
        source: std::io::Error,
    },
}

/// Parses `[TextureOverride*]` and `[ShaderOverride*]` `hash = <hex>` entries from INI text.
///
/// Strips a leading UTF-8 BOM, handles CRLF and LF line endings, strips `;` comments
/// (full-line and inline), and normalizes valid ASCII hex hashes to lowercase.
pub fn parse_ini_hashes_str(content: &str) -> HashSet<String> {
    let content = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let mut hashes = HashSet::new();
    let mut in_override_section = false;

    for line in content.lines() {
        let no_comment = match line.split_once(';') {
            Some((before, _)) => before,
            None => line,
        };
        let trimmed = no_comment.trim();
        if trimmed.is_empty() {
            continue;
        }

        if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
            let section_name = trimmed[1..trimmed.len() - 1].trim().to_ascii_lowercase();
            in_override_section = section_name.starts_with("textureoverride")
                || section_name.starts_with("shaderoverride");
            continue;
        }

        if !in_override_section {
            continue;
        }

        if let Some((key, val)) = trimmed.split_once('=')
            && key.trim().eq_ignore_ascii_case("hash")
        {
            let hex = val.trim();
            if !hex.is_empty() && hex.bytes().all(|b| b.is_ascii_hexdigit()) {
                hashes.insert(hex.to_ascii_lowercase());
            }
        }
    }

    hashes
}

/// Reads an `.ini` file and extracts normalized `hash` values from override sections.
pub fn parse_ini_hashes(path: &Path) -> Result<HashSet<String>, IniError> {
    let bytes = fs::read(path).map_err(|source| IniError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let content = String::from_utf8_lossy(&bytes);
    Ok(parse_ini_hashes_str(&content))
}

fn should_skip_entry(name: &str, is_dir: bool) -> bool {
    let lower = name.to_ascii_lowercase();
    if lower.starts_with("disabled") {
        return true;
    }
    if is_dir {
        return lower.starts_with(".zmm-tmp-") || lower.starts_with(".zmm-old-");
    }
    lower == "desktop.ini"
}

fn collect_ini_files_recursive(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), IniError> {
    let entries = fs::read_dir(dir).map_err(|source| IniError::Io {
        path: dir.to_path_buf(),
        source,
    })?;

    for entry_res in entries {
        let entry = entry_res.map_err(|source| IniError::Io {
            path: dir.to_path_buf(),
            source,
        })?;
        let file_type = entry.file_type().map_err(|source| IniError::Io {
            path: entry.path(),
            source,
        })?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        let is_dir = file_type.is_dir();

        if should_skip_entry(&name_str, is_dir) {
            continue;
        }

        let path = entry.path();
        if is_dir {
            collect_ini_files_recursive(&path, out)?;
        } else if file_type.is_file()
            && path
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| ext.eq_ignore_ascii_case("ini"))
        {
            out.push(path);
        }
    }

    Ok(())
}

/// Collects all active `.ini` files inside `mod_dir`, ignoring `DISABLED*`,
/// `desktop.ini`, and `.zmm-tmp-*` / `.zmm-old-*` directories.
pub fn collect_mod_ini_files(mod_dir: &Path) -> Result<Vec<PathBuf>, IniError> {
    let mut files = Vec::new();
    collect_ini_files_recursive(mod_dir, &mut files)?;
    files.sort();
    Ok(files)
}

/// Recursively scans `mod_dir` and returns all active override hashes.
pub fn scan_mod_hashes(mod_dir: &Path) -> Result<HashSet<String>, IniError> {
    let ini_files = collect_mod_ini_files(mod_dir)?;
    let mut all_hashes = HashSet::new();
    for path in ini_files {
        all_hashes.extend(parse_ini_hashes(&path)?);
    }
    Ok(all_hashes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_bom_crlf_and_comments_accurately() {
        let ini = concat!(
            "\u{FEFF}; Leading full-line comment\r\n",
            "[Constants]\r\n",
            "hash = 11111111 ; must be ignored outside override sections\r\n",
            "\r\n",
            "[TextureOverrideBody] ; inline section comment\r\n",
            "  HASH  =  AbCdEf01  ; inline hash comment\r\n",
            "match_priority = 0\r\n",
            "\r\n",
            "; [TextureOverrideCommentedOut]\r\n",
            "; hash = 22222222\r\n",
            "\r\n",
            "[shaderoverrideGlow]\n",
            "hash=DEADBEEF\n",
            "hash = not_hex_123\n",
            "hash = \n",
            "[ResourceMesh]\n",
            "hash = 99999999\n",
        );

        let hashes = parse_ini_hashes_str(ini);
        let expected: HashSet<String> = ["abcdef01".to_string(), "deadbeef".to_string()]
            .into_iter()
            .collect();
        assert_eq!(hashes, expected);
    }

    #[test]
    fn scan_mod_hashes_ignores_disabled_desktop_and_zmm_dirs() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        fs::write(
            root.join("mod.ini"),
            "[TextureOverrideMain]\nhash = AAAA1111\n",
        )
        .unwrap();
        fs::write(
            root.join("DISABLED_alt.ini"),
            "[TextureOverrideAlt]\nhash = BBBB2222\n",
        )
        .unwrap();
        fs::write(
            root.join("desktop.ini"),
            "[TextureOverrideDesktop]\nhash = CCCC3333\n",
        )
        .unwrap();

        let sub_disabled = root.join("DISABLED_subdir");
        fs::create_dir_all(&sub_disabled).unwrap();
        fs::write(
            sub_disabled.join("extra.ini"),
            "[ShaderOverrideSub]\nhash = DDDD4444\n",
        )
        .unwrap();

        let tmp_dir = root.join(".zmm-tmp-123");
        fs::create_dir_all(&tmp_dir).unwrap();
        fs::write(
            tmp_dir.join("tmp.ini"),
            "[TextureOverrideTmp]\nhash = EEEE5555\n",
        )
        .unwrap();

        let old_dir = root.join(".zmm-old-456");
        fs::create_dir_all(&old_dir).unwrap();
        fs::write(
            old_dir.join("old.ini"),
            "[TextureOverrideOld]\nhash = FFFF6666\n",
        )
        .unwrap();

        let active_sub = root.join("Variants");
        fs::create_dir_all(&active_sub).unwrap();
        fs::write(
            active_sub.join("variant.INI"),
            "[ShaderOverrideVar]\nhash = 1234ABCD\n",
        )
        .unwrap();

        let hashes = scan_mod_hashes(root).unwrap();
        let expected: HashSet<String> = ["aaaa1111".to_string(), "1234abcd".to_string()]
            .into_iter()
            .collect();
        assert_eq!(hashes, expected);
    }
}

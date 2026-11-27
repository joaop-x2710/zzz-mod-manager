// 3DMigoto `[Key*]` keybind parsing and surgical INI editing.

use std::collections::{BTreeSet, HashMap};
use std::fs::{self, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::conflicts::{FileCacheKey, file_cache_key};
use super::{IniError, collect_mod_ini_files};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeybindVar {
    pub name: String,
    pub values: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedKeybind {
    pub section: String,
    pub label: String,
    pub key: Option<String>,
    pub key_line: Option<usize>,
    pub back: Option<String>,
    pub back_line: Option<usize>,
    pub kind: Option<String>,
    pub vars: Vec<KeybindVar>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModKeybind {
    pub file: String,
    pub section: String,
    pub label: String,
    pub key: Option<String>,
    pub key_line: Option<usize>,
    pub back: Option<String>,
    pub back_line: Option<usize>,
    pub kind: Option<String>,
    pub vars: Vec<KeybindVar>,
    pub original_key: Option<String>,
    pub original_back: Option<String>,
}

fn strip_ci_prefix<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    if s.len() >= prefix.len() && s[..prefix.len()].eq_ignore_ascii_case(prefix) {
        Some(&s[prefix.len()..])
    } else {
        None
    }
}

fn clean_var_label(raw: &str) -> String {
    let base = raw.strip_prefix('$').unwrap_or(raw).trim();
    let stripped = strip_ci_prefix(base, "swap_")
        .or_else(|| strip_ci_prefix(base, "toggle_"))
        .or_else(|| strip_ci_prefix(base, "key_"))
        .filter(|rest| !rest.is_empty())
        .unwrap_or(base);
    stripped.to_string()
}

fn clean_section_label(section: &str) -> String {
    let stripped = strip_ci_prefix(section, "keyswap")
        .or_else(|| strip_ci_prefix(section, "key"))
        .unwrap_or(section)
        .trim_start_matches(['_', '-', ' '])
        .trim();
    if stripped.is_empty() {
        section.to_string()
    } else {
        stripped.to_string()
    }
}

fn derive_label(section: &str, vars: &[KeybindVar]) -> String {
    if !vars.is_empty() {
        vars.iter()
            .map(|v| clean_var_label(&v.name))
            .collect::<Vec<_>>()
            .join(", ")
    } else {
        clean_section_label(section)
    }
}

/// Parses `[Key*]` sections containing `key =` or `back =` from INI text.
/// Line numbers are 1-based.
pub fn parse_ini_keybinds_str(content: &str) -> Vec<ParsedKeybind> {
    let content = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let mut out = Vec::new();
    let mut current: Option<ParsedKeybind> = None;

    let flush = |slot: &mut Option<ParsedKeybind>, out: &mut Vec<ParsedKeybind>| {
        if let Some(mut kb) = slot.take()
            && (kb.key.is_some() || kb.back.is_some())
        {
            kb.label = derive_label(&kb.section, &kb.vars);
            out.push(kb);
        }
    };

    for (idx, line) in content.lines().enumerate() {
        let line_no = idx + 1;
        let no_comment = line.split_once(';').map_or(line, |(before, _)| before);
        let trimmed = no_comment.trim();
        if trimmed.is_empty() {
            continue;
        }

        if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
            flush(&mut current, &mut out);
            let name = trimmed[1..trimmed.len() - 1].trim();
            if name.len() >= 3 && name[..3].eq_ignore_ascii_case("key") {
                current = Some(ParsedKeybind {
                    section: name.to_string(),
                    label: String::new(),
                    key: None,
                    key_line: None,
                    back: None,
                    back_line: None,
                    kind: None,
                    vars: Vec::new(),
                });
            }
            continue;
        }

        let Some(kb) = current.as_mut() else {
            continue;
        };
        let Some((k, v)) = trimmed.split_once('=') else {
            continue;
        };
        let k = k.trim();
        let v = v.trim();
        if v.is_empty() {
            continue;
        }

        if k.eq_ignore_ascii_case("key") && kb.key.is_none() {
            kb.key = Some(v.to_string());
            kb.key_line = Some(line_no);
        } else if k.eq_ignore_ascii_case("back") && kb.back.is_none() {
            kb.back = Some(v.to_string());
            kb.back_line = Some(line_no);
        } else if k.eq_ignore_ascii_case("type") && kb.kind.is_none() {
            kb.kind = Some(v.to_ascii_lowercase());
        } else if k.starts_with('$') {
            let values: Vec<String> = v
                .split(',')
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            kb.vars.push(KeybindVar {
                name: k.to_string(),
                values,
            });
        }
    }

    flush(&mut current, &mut out);
    out
}

pub fn parse_ini_keybinds(path: &Path) -> Result<Vec<ParsedKeybind>, IniError> {
    let bytes = fs::read(path).map_err(|source| IniError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let content = String::from_utf8_lossy(&bytes);
    Ok(parse_ini_keybinds_str(&content))
}

/// Rewrites only the target `key` or `back` value in `[section]`, preserving
/// indentation, spacing around `=`, trailing comments, CRLF/LF line endings, and UTF-8 BOM.
pub fn rewrite_ini_keybind_str(
    content: &str,
    section: &str,
    field: &str,
    new_value: &str,
) -> Result<String, String> {
    if !field.eq_ignore_ascii_case("key") && !field.eq_ignore_ascii_case("back") {
        return Err(format!("Only 'key' and 'back' fields can be edited (got '{field}')"));
    }
    let trimmed_val = new_value.trim();
    if trimmed_val.is_empty() || trimmed_val.chars().any(|c| matches!(c, '\r' | '\n' | ';')) {
        return Err("Invalid keybind value".to_string());
    }

    let mut out = String::with_capacity(content.len() + 16);
    let mut in_target = false;
    let mut replaced = false;

    for (idx, chunk) in content.split_inclusive('\n').enumerate() {
        let (body, eol) = if let Some(b) = chunk.strip_suffix("\r\n") {
            (b, "\r\n")
        } else if let Some(b) = chunk.strip_suffix('\n') {
            (b, "\n")
        } else {
            (chunk, "")
        };

        let parse_body = if idx == 0 {
            body.strip_prefix('\u{FEFF}').unwrap_or(body)
        } else {
            body
        };

        let no_comment = parse_body.split_once(';').map_or(parse_body, |(b, _)| b);
        let trimmed = no_comment.trim();

        if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
            let name = trimmed[1..trimmed.len() - 1].trim();
            in_target = name.eq_ignore_ascii_case(section);
            out.push_str(chunk);
            continue;
        }

        if in_target && !replaced {
            let (code_part, comment_part) = match body.find(';') {
                Some(pos) => (&body[..pos], &body[pos..]),
                None => (body, ""),
            };
            if let Some((lhs, rhs)) = code_part.split_once('=')
                && lhs.trim().eq_ignore_ascii_case(field)
            {
                let leading_len = rhs.len() - rhs.trim_start().len();
                let leading_ws = &rhs[..leading_len];
                let trimmed_rhs = rhs.trim();
                let trailing_ws = if trimmed_rhs.is_empty() {
                    ""
                } else {
                    &rhs[leading_len + trimmed_rhs.len()..]
                };

                out.push_str(lhs);
                out.push('=');
                out.push_str(leading_ws);
                out.push_str(trimmed_val);
                out.push_str(trailing_ws);
                out.push_str(comment_part);
                out.push_str(eol);
                replaced = true;
                continue;
            }
        }

        out.push_str(chunk);
    }

    if !replaced {
        return Err(format!("Field '{field}' not found in section '[{section}]'"));
    }

    Ok(out)
}

/// Validates that `rel_file` resolves to an existing `.ini` file inside `mod_dir`.
fn resolve_mod_ini_path(mod_dir: &Path, rel_file: &str) -> Result<PathBuf, String> {
    let rel = Path::new(rel_file);
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
    {
        return Err(format!("Invalid .ini file path: {rel_file}"));
    }
    let full = mod_dir.join(rel);
    if !full
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("ini"))
    {
        return Err(format!("Not an .ini file: {rel_file}"));
    }
    let canon_dir = mod_dir.canonicalize().map_err(|e| e.to_string())?;
    let canon_file = full.canonicalize().map_err(|e| e.to_string())?;
    if !canon_file.starts_with(&canon_dir) || !canon_file.is_file() {
        return Err(format!("File is outside mod folder: {rel_file}"));
    }
    Ok(full)
}

fn is_locked_error(err: &std::io::Error) -> bool {
    err.kind() == ErrorKind::PermissionDenied
        || matches!(err.raw_os_error(), Some(32) | Some(33) | Some(5))
}

/// Creates `<name>.ini.zmm-bak` next to `ini_path` once (never overwrites an existing backup).
fn ensure_backup(ini_path: &Path, original_bytes: &[u8]) -> Result<(), String> {
    let mut bak_os = ini_path.as_os_str().to_os_string();
    bak_os.push(".zmm-bak");
    let bak_path = PathBuf::from(bak_os);

    match OpenOptions::new().write(true).create_new(true).open(&bak_path) {
        Ok(mut f) => f
            .write_all(original_bytes)
            .map_err(|e| format!("Could not write backup {}: {e}", bak_path.display())),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(e) => Err(format!("Could not create backup {}: {e}", bak_path.display())),
    }
}

/// Atomically updates a single keybind field in `mod_dir/rel_file`, creating a one-time `.zmm-bak`.
pub fn set_ini_keybind(
    mod_dir: &Path,
    rel_file: &str,
    section: &str,
    field: &str,
    value: &str,
) -> Result<(), String> {
    let ini_path = resolve_mod_ini_path(mod_dir, rel_file)?;
    let original_bytes = fs::read(&ini_path).map_err(|e| {
        if is_locked_error(&e) {
            "Could not read .ini file: it may be locked by the game.".to_string()
        } else {
            e.to_string()
        }
    })?;
    let content = String::from_utf8(original_bytes.clone())
        .map_err(|_| format!("File is not valid UTF-8: {rel_file}"))?;

    let updated = rewrite_ini_keybind_str(&content, section, field, value)?;

    ensure_backup(&ini_path, &original_bytes)?;

    let tmp_name = format!(
        ".{}.tmp.{:016x}",
        ini_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("keybind"),
        fastrand::u64(..)
    );
    let tmp_path = ini_path.with_file_name(tmp_name);
    if let Err(err) = fs::write(&tmp_path, updated.as_bytes()) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.to_string());
    }
    if let Err(err) = fs::rename(&tmp_path, &ini_path) {
        let _ = fs::remove_file(&tmp_path);
        if is_locked_error(&err) {
            return Err(
                "Could not save keybind: the .ini file is in use by the game or another program."
                    .to_string(),
            );
        }
        return Err(err.to_string());
    }

    Ok(())
}

/// Caches parsed `[Key*]` entries per `.ini` file keyed by `(PathBuf, mtime_nanos, size)`.
#[derive(Debug, Default)]
pub struct KeybindIndex {
    cache: HashMap<FileCacheKey, Vec<ParsedKeybind>>,
}

impl KeybindIndex {
    pub fn new() -> Self {
        Self::default()
    }

    fn file_keybinds_cached(&mut self, path: &Path) -> Result<Vec<ParsedKeybind>, IniError> {
        let key = file_cache_key(path)?;
        if let Some(cached) = self.cache.get(&key) {
            return Ok(cached.clone());
        }
        let parsed = parse_ini_keybinds(path)?;
        self.cache.insert(key, parsed.clone());
        Ok(parsed)
    }

    /// Returns all `(relative_file, ParsedKeybind)` entries for a mod directory.
    pub fn mod_keybinds(&mut self, mod_dir: &Path) -> Result<Vec<(String, ParsedKeybind)>, IniError> {
        let files = collect_mod_ini_files(mod_dir)?;
        let mut out = Vec::new();
        for path in files {
            let rel = path
                .strip_prefix(mod_dir)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            for kb in self.file_keybinds_cached(&path)? {
                out.push((rel.clone(), kb));
            }
        }
        Ok(out)
    }

    /// Returns keybinds for `target_mod_dir`, annotated with original values from `.zmm-bak` when customized.
    pub fn keybinds_for_mod(&mut self, target_mod_dir: &Path) -> Result<Vec<ModKeybind>, IniError> {
        let raw = self.mod_keybinds(target_mod_dir)?;
        if raw.is_empty() {
            return Ok(Vec::new());
        }

        // Load original values from one-time `.zmm-bak` files when present.
        let mut bak_originals: HashMap<(String, String), (Option<String>, Option<String>)> =
            HashMap::new();
        let mut checked_files: BTreeSet<String> = BTreeSet::new();
        for (rel, _) in &raw {
            if !checked_files.insert(rel.clone()) {
                continue;
            }
            let mut bak_os = target_mod_dir.join(rel).into_os_string();
            bak_os.push(".zmm-bak");
            let bak_path = PathBuf::from(bak_os);
            if let Ok(bak_kbs) = self.file_keybinds_cached(&bak_path) {
                for bkb in bak_kbs {
                    bak_originals.insert(
                        (rel.clone(), bkb.section.to_ascii_lowercase()),
                        (bkb.key, bkb.back),
                    );
                }
            }
        }

        Ok(raw
            .into_iter()
            .map(|(file, kb)| {
                let (orig_k, orig_b) = bak_originals
                    .get(&(file.clone(), kb.section.to_ascii_lowercase()))
                    .cloned()
                    .unwrap_or((None, None));
                let original_key = orig_k.filter(|o| kb.key.as_deref() != Some(o.as_str()));
                let original_back = orig_b.filter(|o| kb.back.as_deref() != Some(o.as_str()));
                ModKeybind {
                    file,
                    section: kb.section,
                    label: kb.label,
                    key: kb.key,
                    key_line: kb.key_line,
                    back: kb.back,
                    back_line: kb.back_line,
                    kind: kb.kind,
                    vars: kb.vars,
                    original_key,
                    original_back,
                }
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_simple_key_and_derives_var_label() {
        let ini = concat!(
            "[KeySwapOutfit]\n",
            "key = VK_UP\n",
            "$outfit = 0, 1, 2\n",
        );
        let parsed = parse_ini_keybinds_str(ini);
        assert_eq!(parsed.len(), 1);
        let kb = &parsed[0];
        assert_eq!(kb.section, "KeySwapOutfit");
        assert_eq!(kb.label, "outfit");
        assert_eq!(kb.key.as_deref(), Some("VK_UP"));
        assert_eq!(kb.key_line, Some(2));
        assert_eq!(kb.back, None);
        assert_eq!(kb.kind, None);
        assert_eq!(
            kb.vars,
            vec![KeybindVar {
                name: "$outfit".to_string(),
                values: vec!["0".to_string(), "1".to_string(), "2".to_string()],
            }]
        );
    }

    #[test]
    fn parses_cycle_with_back_and_modifiers_and_inline_comments() {
        let ini = concat!(
            "\u{FEFF}[KeySwapHair] ; hair toggle\r\n",
            "  key = no_alt Q ; next hair\r\n",
            "  back = ctrl alt F5 ; previous hair\r\n",
            "  type = cycle\r\n",
            "  $swap_hair = 0,1,2,3\r\n",
        );
        let parsed = parse_ini_keybinds_str(ini);
        assert_eq!(parsed.len(), 1);
        let kb = &parsed[0];
        assert_eq!(kb.section, "KeySwapHair");
        assert_eq!(kb.label, "hair");
        assert_eq!(kb.key.as_deref(), Some("no_alt Q"));
        assert_eq!(kb.key_line, Some(2));
        assert_eq!(kb.back.as_deref(), Some("ctrl alt F5"));
        assert_eq!(kb.back_line, Some(3));
        assert_eq!(kb.kind.as_deref(), Some("cycle"));
    }

    #[test]
    fn ignores_key_section_without_key_or_back_and_non_key_sections() {
        let ini = concat!(
            "[Constants]\n",
            "key = F1\n",
            "[KeyEmpty]\n",
            "type = cycle\n",
            "$x = 0,1\n",
            "[key_hat]\n",
            "key = H\n",
        );
        let parsed = parse_ini_keybinds_str(ini);
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].section, "key_hat");
        assert_eq!(parsed[0].label, "hat");
        assert_eq!(parsed[0].key.as_deref(), Some("H"));
    }

    #[test]
    fn rewrite_preserves_bom_crlf_indentation_spacing_and_comments() {
        let original = concat!(
            "\u{FEFF}; header comment\r\n",
            "[Constants]\r\n",
            "global persist $outfit = 0\r\n",
            "\r\n",
            "[KeySwapOutfit]\r\n",
            "  key  =  VK_UP   ; cycle forward\r\n",
            "  back = VK_DOWN ; cycle back\r\n",
            "  type = cycle\r\n",
            "  $outfit = 0,1,2\r\n",
        );
        let updated = rewrite_ini_keybind_str(original, "KeySwapOutfit", "key", "ctrl F6").unwrap();
        let expected = concat!(
            "\u{FEFF}; header comment\r\n",
            "[Constants]\r\n",
            "global persist $outfit = 0\r\n",
            "\r\n",
            "[KeySwapOutfit]\r\n",
            "  key  =  ctrl F6   ; cycle forward\r\n",
            "  back = VK_DOWN ; cycle back\r\n",
            "  type = cycle\r\n",
            "  $outfit = 0,1,2\r\n",
        );
        assert_eq!(updated, expected);

        let updated_back =
            rewrite_ini_keybind_str(&updated, "KeySwapOutfit", "back", "alt VK_LEFT").unwrap();
        assert!(updated_back.contains("  back = alt VK_LEFT ; cycle back\r\n"));
        assert!(updated_back.starts_with('\u{FEFF}'));
    }

    #[test]
    fn set_ini_keybind_creates_backup_once_and_preserves_original() {
        let dir = tempdir().unwrap();
        let ini_path = dir.path().join("mod.ini");
        let original = "\u{FEFF}[KeySwap]\r\nkey = K ; toggle\r\n$x = 0,1\r\n";
        fs::write(&ini_path, original.as_bytes()).unwrap();

        set_ini_keybind(dir.path(), "mod.ini", "KeySwap", "key", "J").unwrap();
        let bak_path = dir.path().join("mod.ini.zmm-bak");
        assert!(bak_path.is_file());
        assert_eq!(fs::read(&bak_path).unwrap(), original.as_bytes());
        assert_eq!(
            fs::read_to_string(&ini_path).unwrap(),
            "\u{FEFF}[KeySwap]\r\nkey = J ; toggle\r\n$x = 0,1\r\n"
        );

        // Second edit must NOT overwrite the original .zmm-bak
        set_ini_keybind(dir.path(), "mod.ini", "KeySwap", "key", "L").unwrap();
        assert_eq!(fs::read(&bak_path).unwrap(), original.as_bytes());
        assert_eq!(
            fs::read_to_string(&ini_path).unwrap(),
            "\u{FEFF}[KeySwap]\r\nkey = L ; toggle\r\n$x = 0,1\r\n"
        );
    }

    #[test]
    fn reports_original_key_only_when_customized_and_clears_on_reset() {
        let dir = tempdir().unwrap();
        let mod_dir = dir.path().join("ModA");
        fs::create_dir_all(&mod_dir).unwrap();
        fs::write(
            mod_dir.join("mod.ini"),
            "[KeySwap]\nkey = VK_UP\nback = VK_DOWN\n$x = 0,1\n",
        )
        .unwrap();

        let mut idx = KeybindIndex::new();
        let before = idx.keybinds_for_mod(&mod_dir).unwrap();
        assert_eq!(before[0].original_key, None);
        assert_eq!(before[0].original_back, None);

        set_ini_keybind(&mod_dir, "mod.ini", "KeySwap", "key", "ctrl F5").unwrap();
        let edited = idx.keybinds_for_mod(&mod_dir).unwrap();
        assert_eq!(edited[0].key.as_deref(), Some("ctrl F5"));
        assert_eq!(edited[0].original_key.as_deref(), Some("VK_UP"));
        assert_eq!(edited[0].original_back, None);

        set_ini_keybind(&mod_dir, "mod.ini", "KeySwap", "key", "VK_UP").unwrap();
        let reset = idx.keybinds_for_mod(&mod_dir).unwrap();
        assert_eq!(reset[0].key.as_deref(), Some("VK_UP"));
        assert_eq!(reset[0].original_key, None);
    }
}

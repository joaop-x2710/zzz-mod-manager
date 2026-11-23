// 3Dmigoto INI conflict detection and cached hash indexing.
//
// `DISABLED*` folder conventions and mtime/size caching strategy are adapted from
// `XXMI-Launcher` (GNU GPLv3) (`mod_manager.py` / `IniValidatorCache`).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use super::{IniError, collect_mod_ini_files, parse_ini_hashes};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConflictReport {
    pub mod_id: String,
    pub hashes: Vec<String>,
}

pub(super) type FileCacheKey = (PathBuf, u128, u64);

pub(super) fn file_cache_key(path: &Path) -> Result<FileCacheKey, IniError> {
    let meta = fs::metadata(path).map_err(|source| IniError::Io {
        path: path.to_path_buf(),
        source,
    })?;
    let modified_nanos = meta
        .modified()
        .map_err(|source| IniError::Io {
            path: path.to_path_buf(),
            source,
        })?
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    Ok((path.to_path_buf(), modified_nanos, meta.len()))
}

/// Caches parsed `.ini` hashes keyed by `(PathBuf, modified_nanos, file_size)`
/// so unchanged `.ini` files are not re-parsed across scans.
#[derive(Debug, Default)]
pub struct ConflictIndex {
    cache: HashMap<FileCacheKey, HashSet<String>>,
}

impl ConflictIndex {
    pub fn new() -> Self {
        Self::default()
    }

    fn file_hashes_cached(&mut self, path: &Path) -> Result<HashSet<String>, IniError> {
        let key = file_cache_key(path)?;
        if let Some(cached) = self.cache.get(&key) {
            return Ok(cached.clone());
        }

        let parsed = parse_ini_hashes(path)?;
        self.cache.insert(key, parsed.clone());
        Ok(parsed)
    }

    fn mod_hashes_cached(&mut self, mod_dir: &Path) -> Result<HashSet<String>, IniError> {
        let ini_files = collect_mod_ini_files(mod_dir)?;
        let mut hashes = HashSet::new();
        for ini_path in ini_files {
            hashes.extend(self.file_hashes_cached(&ini_path)?);
        }
        Ok(hashes)
    }

    /// Builds an inverted index mapping each normalized hash to sorted, deduplicated `mod_id`s.
    pub fn index(
        &mut self,
        active_mods: &[(String, PathBuf)],
    ) -> Result<HashMap<String, Vec<String>>, IniError> {
        let mut hash_to_mods: HashMap<String, Vec<String>> = HashMap::new();

        for (mod_id, mod_dir) in active_mods {
            let hashes = self.mod_hashes_cached(mod_dir)?;
            for hash in hashes {
                hash_to_mods.entry(hash).or_default().push(mod_id.clone());
            }
        }

        for mod_ids in hash_to_mods.values_mut() {
            mod_ids.sort();
            mod_ids.dedup();
        }

        Ok(hash_to_mods)
    }

    /// Compares `candidate_mod_dir` against every mod in `active_mods`, returning
    /// every colliding active mod with sorted shared `hashes`.
    ///
    /// Note: Even if `candidate_mod_dir` itself is named `DISABLED_*`, its internal
    /// active `.ini` files are scanned while internal `DISABLED*` files/folders are ignored.
    pub fn conflicts_for(
        &mut self,
        candidate_mod_dir: &Path,
        active_mods: &[(String, PathBuf)],
    ) -> Result<Vec<ConflictReport>, IniError> {
        let candidate_hashes = self.mod_hashes_cached(candidate_mod_dir)?;
        if candidate_hashes.is_empty() {
            return Ok(Vec::new());
        }

        let mut reports = Vec::new();
        for (mod_id, mod_dir) in active_mods {
            let active_hashes = self.mod_hashes_cached(mod_dir)?;
            let mut shared: Vec<String> = candidate_hashes
                .intersection(&active_hashes)
                .cloned()
                .collect();
            if !shared.is_empty() {
                shared.sort();
                reports.push(ConflictReport {
                    mod_id: mod_id.clone(),
                    hashes: shared,
                });
            }
        }

        reports.sort_by(|a, b| a.mod_id.cmp(&b.mod_id));
        Ok(reports)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn three_mods_index_and_conflicts_for() {
        let root = tempdir().unwrap();

        let mod_a_dir = root.path().join("ModA");
        let mod_b_dir = root.path().join("DISABLED_ModB");
        let mod_c_dir = root.path().join("ModC");
        fs::create_dir_all(&mod_a_dir).unwrap();
        fs::create_dir_all(&mod_b_dir).unwrap();
        fs::create_dir_all(&mod_c_dir).unwrap();

        // Mod A and Mod B collide on "aaaa1111" and "bbbb2222".
        fs::write(
            mod_a_dir.join("a.ini"),
            "[TextureOverrideA1]\nhash = AAAA1111\n[ShaderOverrideA2]\nhash = bbbb2222\n[TextureOverrideA3]\nhash = cccc3333\n",
        )
        .unwrap();

        // Candidate mod B is itself DISABLED_* on disk, and also contains an internal DISABLED file.
        fs::write(
            mod_b_dir.join("b.ini"),
            "[TextureOverrideB1]\nhash = bbbb2222\n[TextureOverrideB2]\nhash = aaaa1111\n",
        )
        .unwrap();
        fs::write(
            mod_b_dir.join("DISABLED_alt.ini"),
            "[TextureOverrideIgnored]\nhash = dddd4444\n",
        )
        .unwrap();

        // Mod C has disjoint hash "dddd4444".
        fs::write(
            mod_c_dir.join("c.ini"),
            "[TextureOverrideC]\nhash = dddd4444\n",
        )
        .unwrap();

        let active_mods = vec![
            ("mod-a".to_string(), mod_a_dir.clone()),
            ("mod-c".to_string(), mod_c_dir.clone()),
        ];

        let mut index = ConflictIndex::new();
        let indexed = index.index(&active_mods).unwrap();
        assert_eq!(indexed.get("aaaa1111"), Some(&vec!["mod-a".to_string()]));
        assert_eq!(indexed.get("bbbb2222"), Some(&vec!["mod-a".to_string()]));
        assert_eq!(indexed.get("cccc3333"), Some(&vec!["mod-a".to_string()]));
        assert_eq!(indexed.get("dddd4444"), Some(&vec!["mod-c".to_string()]));

        // Candidate Mod B collides with Mod A on aaaa1111 and bbbb2222, not Mod C (since DISABLED_alt.ini is ignored).
        let reports = index.conflicts_for(&mod_b_dir, &active_mods).unwrap();
        assert_eq!(
            reports,
            vec![ConflictReport {
                mod_id: "mod-a".to_string(),
                hashes: vec!["aaaa1111".to_string(), "bbbb2222".to_string()],
            }]
        );

        // Indexing with both Mod A and Mod B active records sorted/deduped mod_ids per shared hash.
        let both_active = vec![
            ("mod-b".to_string(), mod_b_dir),
            ("mod-a".to_string(), mod_a_dir),
            ("mod-a".to_string(), root.path().join("ModA")),
        ];
        let indexed_both = index.index(&both_active).unwrap();
        assert_eq!(
            indexed_both.get("aaaa1111"),
            Some(&vec!["mod-a".to_string(), "mod-b".to_string()])
        );
    }

    #[test]
    fn cache_reuses_unchanged_ini_and_invalidates_on_change() {
        let root = tempdir().unwrap();
        let mod_dir = root.path().join("ModCache");
        fs::create_dir_all(&mod_dir).unwrap();
        let ini_path = mod_dir.join("mod.ini");
        fs::write(&ini_path, "[TextureOverrideX]\nhash = 11112222\n").unwrap();

        let mods = vec![("mod-cache".to_string(), mod_dir.clone())];
        let mut index = ConflictIndex::new();

        let first = index.index(&mods).unwrap();
        assert!(first.contains_key("11112222"));
        assert_eq!(index.cache.len(), 1);

        // Second scan on unchanged file must reuse the single cached entry.
        let second = index.index(&mods).unwrap();
        assert_eq!(first, second);
        assert_eq!(index.cache.len(), 1);

        // Modifying the file changes size (and mtime), triggering a new parse.
        fs::write(
            &ini_path,
            "[TextureOverrideX]\nhash = 11112222\nhash = 33334444\n",
        )
        .unwrap();
        let third = index.index(&mods).unwrap();
        assert!(third.contains_key("33334444"));
        assert_eq!(index.cache.len(), 2);
    }
}

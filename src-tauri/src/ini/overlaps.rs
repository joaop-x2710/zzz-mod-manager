// Overlaps between enabled mods: the same `[TextureOverride*]` / `[ShaderOverride*]` hash in 2+
// mods, resolved to the override sections and the `[Resource*]` files they reach. Also the
// "Load first" folder renames and the "Mark as fine" manifest.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::conflicts::{FileCacheKey, file_cache_key};
use super::{IniError, collect_mod_ini_files};
use crate::library::{self, strip_disabled_prefix, strip_priority_prefix};

/// Assumes 3DMigoto reads `.ini` files sorted by path and the last copy of a hash is used.
// unverified: confirm in game, flip if the first one wins
pub const LAST_LOADED_WINS: bool = true;

const OK_FILE: &str = "overlaps_ok.json";
const STALE: &str = "These overlaps changed since the list was loaded. Refresh and try again.";

/// Override sections and resource file basenames one mod uses for one hash.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct HashUse {
    pub sections: BTreeSet<String>,
    pub files: BTreeSet<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OverlapMod {
    pub id: String,
    /// 1 = its copy is used in game.
    pub rank: u32,
    pub wins: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OverlapEntry {
    pub hash: String,
    /// Same order as `OverlapGroup::mods`.
    pub uses: Vec<HashUse>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct OverlapGroup {
    pub key: String,
    pub ok: bool,
    /// Current load order.
    pub mods: Vec<OverlapMod>,
    pub entries: Vec<OverlapEntry>,
    pub count: usize,
}

type Lines = Vec<(String, String)>;

fn basename(path: &str) -> String {
    let path = path.trim().trim_matches('"');
    path.rsplit(['/', '\\']).next().unwrap_or(path).to_string()
}

/// Collects resource files referenced from `lines`, following `run = CommandList*` while `depth < 2`.
fn reach(by_name: &HashMap<String, &Lines>, lines: &Lines, depth: u8, files: &mut BTreeSet<String>) {
    for (key, val) in lines {
        let val = val.to_ascii_lowercase();
        if key == "run" {
            if depth < 2
                && val.starts_with("commandlist")
                && let Some(next) = by_name.get(&val)
            {
                reach(by_name, next, depth + 1, files);
            }
            continue;
        }
        let target = val
            .strip_prefix("ref ")
            .or_else(|| val.strip_prefix("copy "))
            .unwrap_or(&val)
            .trim();
        if target.starts_with("resource")
            && let Some((_, file)) = by_name
                .get(target)
                .and_then(|res| res.iter().find(|(k, _)| k == "filename"))
        {
            files.insert(basename(file));
        }
    }
}

/// Maps each override hash in INI text to the sections defining it and the files they reach.
/// Comments, BOM and hash validation follow `parse_ini_hashes_str`.
pub fn parse_ini_overrides_str(content: &str) -> HashMap<String, HashUse> {
    let content = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let mut sections: Vec<(String, Lines)> = Vec::new();
    for line in content.lines() {
        let trimmed = line.split_once(';').map_or(line, |(before, _)| before).trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
            sections.push((trimmed[1..trimmed.len() - 1].trim().to_string(), Vec::new()));
        } else if let (Some((_, lines)), Some((k, v))) = (sections.last_mut(), trimmed.split_once('=')) {
            lines.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    let by_name: HashMap<String, &Lines> =
        sections.iter().map(|(name, lines)| (name.to_ascii_lowercase(), lines)).collect();

    let mut out: HashMap<String, HashUse> = HashMap::new();
    for (name, lines) in &sections {
        let lower = name.to_ascii_lowercase();
        if !lower.starts_with("textureoverride") && !lower.starts_with("shaderoverride") {
            continue;
        }
        let hashes = lines.iter().filter(|(k, v)| {
            k == "hash" && !v.is_empty() && v.bytes().all(|b| b.is_ascii_hexdigit())
        });
        for (_, hash) in hashes {
            let usage = out.entry(hash.to_ascii_lowercase()).or_default();
            usage.sections.insert(name.clone());
            reach(&by_name, lines, 1, &mut usage.files);
        }
    }
    out
}

/// Assumed 3DMigoto order: ini paths sorted case-insensitively. The trailing separator makes a
/// mod folder sort like the files inside it (`X\a.ini` before `X2\a.ini`).
fn load_order_key(id: &str) -> String {
    format!("{}\\", id.replace('/', "\\")).to_lowercase()
}

fn fnv1a64(bytes: &[u8]) -> u64 {
    bytes
        .iter()
        .fold(0xcbf2_9ce4_8422_2325, |h, &b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3))
}

fn split_id(id: &str) -> (Option<&str>, &str) {
    match id.rsplit_once('/') {
        Some((group, name)) => (Some(group), name),
        None => (None, id),
    }
}

fn stable_mod_name(id: &str) -> String {
    let (group, name) = split_id(id);
    let base = strip_priority_prefix(strip_disabled_prefix(name));
    group.map_or_else(|| base.to_string(), |g| format!("{g}/{base}"))
}

/// Survives priority and `DISABLED_` renames; changes when the shared hashes change.
pub fn ok_key<'a>(mod_ids: impl Iterator<Item = &'a str>, sorted_hashes: &[&str]) -> String {
    let mut names: Vec<String> = mod_ids.map(stable_mod_name).collect();
    names.sort();
    format!("{}#{:016x}", names.join("|"), fnv1a64(sorted_hashes.join(",").as_bytes()))
}

/// Caches parsed `.ini` overrides keyed like `ConflictIndex`.
#[derive(Debug, Default)]
pub struct OverlapIndex {
    cache: HashMap<FileCacheKey, HashMap<String, HashUse>>,
}

impl OverlapIndex {
    pub fn new() -> Self {
        Self::default()
    }

    fn mod_overrides(&mut self, mod_dir: &Path) -> Result<HashMap<String, HashUse>, IniError> {
        let mut merged: HashMap<String, HashUse> = HashMap::new();
        for ini in collect_mod_ini_files(mod_dir)? {
            let key = file_cache_key(&ini)?;
            if !self.cache.contains_key(&key) {
                let bytes = fs::read(&ini).map_err(|source| IniError::Io {
                    path: ini.clone(),
                    source,
                })?;
                let parsed = parse_ini_overrides_str(&String::from_utf8_lossy(&bytes));
                self.cache.insert(key.clone(), parsed);
            }
            for (hash, usage) in &self.cache[&key] {
                let m = merged.entry(hash.clone()).or_default();
                m.sections.extend(usage.sections.iter().cloned());
                m.files.extend(usage.files.iter().cloned());
            }
        }
        Ok(merged)
    }

    /// One group per exact set of mods sharing hashes. A mod that cannot be read counts as empty.
    pub fn groups(
        &mut self,
        active_mods: &[(String, PathBuf)],
        last_wins: bool,
        ok_keys: &HashSet<String>,
    ) -> Vec<OverlapGroup> {
        let mut mods: Vec<&(String, PathBuf)> = active_mods.iter().collect();
        mods.sort_by_cached_key(|(id, _)| load_order_key(id));
        let uses: Vec<HashMap<String, HashUse>> = mods
            .iter()
            .map(|(_, dir)| self.mod_overrides(dir).unwrap_or_default())
            .collect();

        let mut by_hash: HashMap<&str, Vec<usize>> = HashMap::new();
        for (i, mod_uses) in uses.iter().enumerate() {
            for hash in mod_uses.keys() {
                by_hash.entry(hash).or_default().push(i);
            }
        }
        let mut by_set: BTreeMap<Vec<usize>, Vec<&str>> = BTreeMap::new();
        for (hash, idxs) in by_hash {
            if idxs.len() >= 2 {
                by_set.entry(idxs).or_default().push(hash);
            }
        }

        by_set
            .into_iter()
            .map(|(idxs, mut hashes)| {
                hashes.sort_unstable();
                let n = idxs.len();
                let group_mods: Vec<OverlapMod> = idxs
                    .iter()
                    .enumerate()
                    .map(|(pos, &i)| OverlapMod {
                        id: mods[i].0.clone(),
                        rank: (if last_wins { n - pos } else { pos + 1 }) as u32,
                        wins: pos == if last_wins { n - 1 } else { 0 },
                    })
                    .collect();
                let entries = hashes
                    .iter()
                    .map(|h| OverlapEntry {
                        hash: h.to_string(),
                        uses: idxs.iter().map(|&i| uses[i][*h].clone()).collect(),
                    })
                    .collect();
                let key = ok_key(group_mods.iter().map(|m| m.id.as_str()), &hashes);
                OverlapGroup {
                    ok: ok_keys.contains(&key),
                    key,
                    mods: group_mods,
                    entries,
                    count: hashes.len(),
                }
            })
            .collect()
    }
}

/// Enabled mods in `mods_dir` as `(id, path)`.
pub fn active_mods(mods_dir: &Path) -> Result<Vec<(String, PathBuf)>, String> {
    if !mods_dir.is_dir() {
        return Ok(Vec::new());
    }
    Ok(library::scan(mods_dir)
        .map_err(|e| e.to_string())?
        .into_iter()
        .filter(|e| e.enabled)
        .map(|e| (e.id, e.path))
        .collect())
}

/// Every mod linked to `start` through shared hashes.
fn component_of(groups: &[OverlapGroup], start: &str) -> BTreeSet<String> {
    let mut comp = BTreeSet::from([start.to_string()]);
    loop {
        let before = comp.len();
        for g in groups {
            if g.mods.iter().any(|m| comp.contains(&m.id)) {
                comp.extend(g.mods.iter().map(|m| m.id.clone()));
            }
        }
        if comp.len() == before {
            return comp;
        }
    }
}

fn rename_folder(mods_dir: &Path, old_id: &str, new_name: &str) -> Result<(PathBuf, PathBuf), String> {
    let (from, _) = library::resolve_mod_path(mods_dir, old_id).map_err(|e| e.to_string())?;
    let to = from.with_file_name(new_name);
    if to.parent() != from.parent() || !to.starts_with(mods_dir) {
        return Err(format!("Invalid mod id: {old_id}"));
    }
    let case_only = from
        .file_name()
        .is_some_and(|n| n.to_string_lossy().eq_ignore_ascii_case(new_name));
    if !case_only && fs::symlink_metadata(&to).is_ok() {
        return Err(format!("A folder named \"{new_name}\" already exists"));
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())?;
    Ok((from, to))
}

/// Makes `mod_id` win in its overlap component by renaming every folder in it to `[Pnn] Name`,
/// keeping the others in their current order. Returns old id -> new id for renamed mods.
pub fn load_first(
    mods_dir: &Path,
    index: &mut OverlapIndex,
    mod_id: &str,
    group_mod_ids: &[String],
    last_wins: bool,
) -> Result<HashMap<String, String>, String> {
    let groups = index.groups(&active_mods(mods_dir)?, last_wins, &HashSet::new());
    let comp = component_of(&groups, mod_id);
    if comp.len() < 2
        || !group_mod_ids.iter().any(|id| id == mod_id)
        || !group_mod_ids.iter().all(|id| comp.contains(id))
    {
        return Err(STALE.to_string());
    }

    let mut order: Vec<&str> = comp.iter().map(String::as_str).filter(|id| *id != mod_id).collect();
    order.sort_by_cached_key(|id| load_order_key(id));
    if last_wins {
        order.push(mod_id);
    } else {
        order.insert(0, mod_id);
    }

    let width = order.len().to_string().len().max(2);
    let plan: Vec<(&str, String, String)> = order
        .iter()
        .enumerate()
        .map(|(i, id)| {
            let (group, name) = split_id(id);
            let new_name = format!("[P{:0width$}] {}", i + 1, strip_priority_prefix(name));
            let new_id = group.map_or_else(|| new_name.clone(), |g| format!("{g}/{new_name}"));
            (*id, new_name, new_id)
        })
        .collect();

    // Group folder names sort before the marker, so mods in different groups may not reorder.
    let chosen_key = load_order_key(&plan[if last_wins { plan.len() - 1 } else { 0 }].2);
    let new_keys = plan.iter().map(|(_, _, new_id)| load_order_key(new_id));
    let extreme = if last_wins { new_keys.max() } else { new_keys.min() };
    if extreme.as_ref() != Some(&chosen_key) {
        return Err("Can't change the order: these mods are in different group folders.".to_string());
    }

    let mut done: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut renamed = HashMap::new();
    for (old_id, new_name, new_id) in &plan {
        if old_id == new_id {
            continue;
        }
        match rename_folder(mods_dir, old_id, new_name) {
            Ok(pair) => {
                done.push(pair);
                renamed.insert(old_id.to_string(), new_id.clone());
            }
            Err(err) => {
                for (from, to) in done.iter().rev() {
                    let _ = fs::rename(to, from);
                }
                return Err(err);
            }
        }
    }
    Ok(renamed)
}

/// Missing file = empty; unreadable or corrupt = Err so it is never overwritten.
fn read_ok_file(path: &Path) -> Result<BTreeSet<String>, String> {
    match fs::read_to_string(path) {
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(BTreeSet::new()),
        Err(e) => Err(e.to_string()),
        Ok(raw) => serde_json::from_str(&raw).map_err(|e| e.to_string()),
    }
}

pub fn load_ok_keys(app_data_dir: &Path) -> HashSet<String> {
    read_ok_file(&app_data_dir.join(OK_FILE))
        .unwrap_or_default()
        .into_iter()
        .collect()
}

pub fn set_ok(app_data_dir: &Path, key: &str, ok: bool) -> Result<(), String> {
    let path = app_data_dir.join(OK_FILE);
    let mut keys = read_ok_file(&path).map_err(|_| {
        format!("Refusing to overwrite unreadable overlaps file at {}", path.display())
    })?;
    if ok {
        keys.insert(key.to_string());
    } else {
        keys.remove(key);
    }
    let json = serde_json::to_string_pretty(&keys).map_err(|e| e.to_string())?;
    let tmp = path.with_file_name(format!(".{OK_FILE}.tmp.{:016x}", fastrand::u64(..)));
    if let Err(err) = fs::write(&tmp, json).and_then(|()| fs::rename(&tmp, &path)) {
        let _ = fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    fn mk_mod(root: &Path, id: &str, ini: &str) {
        let dir = root.join(id);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("mod.ini"), ini).unwrap();
    }

    fn tex(hashes: &[&str]) -> String {
        hashes
            .iter()
            .map(|h| format!("[TextureOverride{h}]\nhash = {h}\n"))
            .collect()
    }

    fn set(items: &[&str]) -> BTreeSet<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn resolves_sections_files_and_one_commandlist_level_without_looping() {
        let ini = concat!(
            "\u{FEFF}[TextureOverrideBody]\r\n",
            "hash = AAAA1111 ; body\r\n",
            "ps-t0 = ResourceBodyDiffuse\r\n",
            "vb0 = ref ResourceBodyPos\r\n",
            "; ps-t9 = ResourceCommented\r\n",
            "run = CommandListBody\r\n",
            "[TextureOverrideBodyAlt]\n",
            "hash = aaaa1111\n",
            "[CommandListBody]\n",
            "ps-t1 = copy ResourceBodyNormal\n",
            "run = CommandListLoop\n",
            "[CommandListLoop]\n",
            "run = CommandListBody\n",
            "ps-t2 = ResourceDeep\n",
            "[ShaderOverrideGlow]\n",
            "hash = deadbeef\n",
            "run = CommandListSelf\n",
            "[CommandListSelf]\n",
            "run = CommandListSelf\n",
            "[ResourceBodyDiffuse]\nfilename = Textures\\Body.dds\n",
            "[ResourceBodyPos]\nfilename = \"Meshes/BodyPosition.buf\"\n",
            "[ResourceBodyNormal]\nfilename = BodyNormal.dds\n",
            "[ResourceDeep]\nfilename = Deep.dds\n",
            "[ResourceCommented]\nfilename = Commented.dds\n",
        );
        let parsed = parse_ini_overrides_str(ini);
        assert_eq!(parsed.len(), 2);
        let body = &parsed["aaaa1111"];
        assert_eq!(body.sections, set(&["TextureOverrideBody", "TextureOverrideBodyAlt"]));
        assert_eq!(body.files, set(&["Body.dds", "BodyNormal.dds", "BodyPosition.buf"]));
        let glow = &parsed["deadbeef"];
        assert_eq!(glow.sections, set(&["ShaderOverrideGlow"]));
        assert!(glow.files.is_empty());
    }

    #[test]
    fn groups_three_mods_overlapping_in_pairs_with_rank_and_wins() {
        let root = tempdir().unwrap();
        mk_mod(root.path(), "Alpha", &tex(&["aaaa0001", "cccc0003"]));
        mk_mod(root.path(), "beta", &tex(&["aaaa0001", "bbbb0002"]));
        mk_mod(root.path(), "Gamma", &tex(&["bbbb0002", "cccc0003", "dddd0004"]));
        let active = active_mods(root.path()).unwrap();
        let mut index = OverlapIndex::new();

        let groups = index.groups(&active, true, &HashSet::new());
        let sets: Vec<(Vec<&str>, Vec<&str>)> = groups
            .iter()
            .map(|g| {
                (
                    g.mods.iter().map(|m| m.id.as_str()).collect(),
                    g.entries.iter().map(|e| e.hash.as_str()).collect(),
                )
            })
            .collect();
        assert_eq!(
            sets,
            vec![
                (vec!["Alpha", "beta"], vec!["aaaa0001"]),
                (vec!["Alpha", "Gamma"], vec!["cccc0003"]),
                (vec!["beta", "Gamma"], vec!["bbbb0002"]),
            ]
        );
        let first = &groups[0];
        assert_eq!(first.count, 1);
        assert_eq!(first.entries[0].uses[0].sections, set(&["TextureOverrideaaaa0001"]));
        assert_eq!(
            first.mods.iter().map(|m| (m.rank, m.wins)).collect::<Vec<_>>(),
            vec![(2, false), (1, true)]
        );

        let groups = index.groups(&active, false, &HashSet::new());
        assert_eq!(
            groups[0].mods.iter().map(|m| (m.rank, m.wins)).collect::<Vec<_>>(),
            vec![(1, true), (2, false)]
        );
    }

    fn winner(index: &mut OverlapIndex, root: &Path, last_wins: bool) -> String {
        let groups = index.groups(&active_mods(root).unwrap(), last_wins, &HashSet::new());
        assert_eq!(groups.len(), 1);
        groups[0].mods.iter().find(|m| m.wins).unwrap().id.clone()
    }

    #[test]
    fn load_first_wins_and_never_stacks_markers() {
        for last_wins in [true, false] {
            let root = tempdir().unwrap();
            let r = root.path();
            mk_mod(r, "Alpha", &tex(&["aaaa0001"]));
            mk_mod(r, "Beta", &tex(&["aaaa0001"]));
            mk_mod(r, "Other", &tex(&["ffff0009"]));
            let mut index = OverlapIndex::new();
            let loser = if last_wins { "Alpha" } else { "Beta" };
            assert_ne!(winner(&mut index, r, last_wins), loser);

            let ids = vec!["Alpha".to_string(), "Beta".to_string()];
            let map = load_first(r, &mut index, loser, &ids, last_wins).unwrap();
            let new_loser = map[loser].clone();
            assert_eq!(winner(&mut index, r, last_wins), new_loser);
            assert!(r.join("Other").is_dir(), "mods outside the group stay untouched");

            let ids: Vec<String> = ["Alpha", "Beta"]
                .iter()
                .map(|id| map.get(*id).cloned().unwrap_or(id.to_string()))
                .collect();
            let other = ids.iter().find(|id| **id != new_loser).unwrap().clone();
            let map2 = load_first(r, &mut index, &other, &ids, last_wins).unwrap();
            assert_eq!(winner(&mut index, r, last_wins), map2[&other]);
            let mut names: Vec<String> = fs::read_dir(r)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            assert_eq!(names, ["Other", "[P01] Alpha", "[P02] Beta"]);
        }
    }

    #[test]
    fn load_first_inside_group_and_refuses_unorderable_groups() {
        let root = tempdir().unwrap();
        let r = root.path();
        mk_mod(r, "Grp/Alpha", &tex(&["aaaa0001"]));
        mk_mod(r, "Grp/Beta", &tex(&["aaaa0001"]));
        let mut index = OverlapIndex::new();
        let ids = vec!["Grp/Alpha".to_string(), "Grp/Beta".to_string()];
        let map = load_first(r, &mut index, "Grp/Alpha", &ids, true).unwrap();
        assert_eq!(map["Grp/Alpha"], "Grp/[P02] Alpha");
        assert!(r.join("Grp").join("[P01] Beta").is_dir());

        let root = tempdir().unwrap();
        let r = root.path();
        mk_mod(r, "0Grp/Alpha", &tex(&["aaaa0001"]));
        mk_mod(r, "Zed", &tex(&["aaaa0001"]));
        let ids = vec!["0Grp/Alpha".to_string(), "Zed".to_string()];
        assert!(load_first(r, &mut index, "0Grp/Alpha", &ids, true).is_err());
        assert!(r.join("0Grp").join("Alpha").is_dir() && r.join("Zed").is_dir());

        assert_eq!(load_first(r, &mut index, "Zed", &["Zed".to_string(), "Nope".to_string()], true), Err(STALE.to_string()));
    }

    #[test]
    fn load_first_rolls_back_on_collision() {
        let root = tempdir().unwrap();
        let r = root.path();
        mk_mod(r, "Alpha", &tex(&["aaaa0001"]));
        mk_mod(r, "Beta", &tex(&["aaaa0001"]));
        // Plan renames Beta to [P01] first, then Alpha to [P02], which is taken.
        fs::create_dir(r.join("[P02] Alpha")).unwrap();
        let mut index = OverlapIndex::new();
        let ids = vec!["Alpha".to_string(), "Beta".to_string()];
        assert!(load_first(r, &mut index, "Alpha", &ids, true).is_err());
        assert!(r.join("Alpha").is_dir() && r.join("Beta").is_dir());
        assert!(!r.join("[P01] Beta").exists());
    }

    #[test]
    fn ok_key_survives_priority_and_disabled_renames() {
        let hashes = ["aaaa0001", "bbbb0002"];
        let a = ok_key(["Alpha", "Grp/Beta"].into_iter(), &hashes);
        let b = ok_key(["Grp/DISABLED_[P02] Beta", "[P01] Alpha"].into_iter(), &hashes);
        assert_eq!(a, b);
        assert_ne!(a, ok_key(["Alpha", "Grp/Beta"].into_iter(), &["aaaa0001"]));
        assert_eq!(a, format!("Alpha|Grp/Beta#{:016x}", fnv1a64(b"aaaa0001,bbbb0002")));
        assert_eq!(fnv1a64(b"a"), 0xaf63_dc4c_8601_ec8c);
    }

    #[test]
    fn ok_manifest_roundtrip_and_corrupt_is_left_alone() {
        let dir = tempdir().unwrap();
        set_ok(dir.path(), "k1", true).unwrap();
        set_ok(dir.path(), "k2", true).unwrap();
        set_ok(dir.path(), "k1", false).unwrap();
        assert_eq!(load_ok_keys(dir.path()), HashSet::from(["k2".to_string()]));

        let path = dir.path().join(OK_FILE);
        fs::write(&path, "{ not json").unwrap();
        assert!(load_ok_keys(dir.path()).is_empty());
        assert!(set_ok(dir.path(), "k3", true).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json");
    }
}

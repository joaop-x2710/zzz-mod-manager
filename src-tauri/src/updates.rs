use std::collections::{HashMap, HashSet};
use std::time::Duration;

use tauri::{Emitter, Manager};

use crate::commands::AppState;
use crate::gamebanana::{GbRemoteFile, ItemDate};
use crate::library::{self, ZmmMeta};

const INITIAL_JITTER_MAX_SECS: u64 = 10;
const CHECK_INTERVAL_SECS: u64 = 300;

/// Normalizes `filename` to lowercase and strips a trailing `_[a-z0-9]{5}` GameBanana
/// upload suffix from the stem before rejoining the extension.
pub fn upload_base_name(filename: &str) -> String {
    let lower = filename.trim().to_ascii_lowercase();
    match lower.rsplit_once('.') {
        Some((stem, ext)) => {
            let stripped = strip_gb_upload_suffix(stem);
            format!("{stripped}.{ext}")
        }
        None => strip_gb_upload_suffix(&lower).to_string(),
    }
}

fn strip_gb_upload_suffix(stem: &str) -> &str {
    let bytes = stem.as_bytes();
    if bytes.len() >= 6
        && bytes[bytes.len() - 6] == b'_'
        && bytes[bytes.len() - 5..]
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    {
        &stem[..stem.len() - 6]
    } else {
        stem
    }
}

/// Checks whether a locally installed mod has a newer remote file on GameBanana.
pub fn check_mod_update(meta: &ZmmMeta, item: &ItemDate) -> Option<GbRemoteFile> {
    let source_mdate = meta.source_mdate.or(meta.installed_at)?;
    if item.mdate <= source_mdate {
        return None;
    }

    if let Some(installed_id) = meta.file_id {
        if let Some(exact) = item
            .files
            .iter()
            .find(|f| f.id == installed_id && f.date_added > source_mdate)
        {
            return Some(exact.clone());
        }

        if let Some(installed_name) = meta.file_name.as_deref() {
            let target_base = upload_base_name(installed_name);
            if let Some(replaced) = item
                .files
                .iter()
                .filter(|f| {
                    f.id != installed_id
                        && f.date_added > source_mdate
                        && upload_base_name(&f.name) == target_base
                })
                .max_by_key(|f| (f.date_added, f.id))
            {
                return Some(replaced.clone());
            }
        }

        if !item.files.iter().any(|f| f.id == installed_id) {
            if let Some(installed_name) = meta.file_name.as_deref() {
                let target_base = upload_base_name(installed_name);
                if let Some(matched) = item
                    .files
                    .iter()
                    .filter(|f| f.date_added > source_mdate && upload_base_name(&f.name) == target_base)
                    .max_by_key(|f| (f.date_added, f.id))
                {
                    return Some(matched.clone());
                }
            }

            return item
                .files
                .iter()
                .filter(|f| f.date_added > source_mdate)
                .max_by_key(|f| (f.date_added, f.id))
                .cloned();
        }

        return None;
    }

    item.files
        .iter()
        .filter(|f| f.date_added > source_mdate)
        .max_by_key(|f| (f.date_added, f.id))
        .cloned()
}

/// Refreshes `remote_dates` in `AppState` for all installed mods with a `gb_id`
/// and returns the sorted list of `ModEntry.id`s that have available updates.
/// `force` drops the cached dates first, so a manual check sees an update published minutes ago.
pub async fn refresh_updates_for_state(state: &AppState, force: bool) -> Result<Vec<String>, String> {
    let mods_dir = {
        let store = state
            .settings
            .lock()
            .map_err(|_| "settings lock poisoned".to_string())?;
        store.settings.mods_dir.clone()
    };

    let Some(mods_dir) = mods_dir.filter(|p| p.is_dir()) else {
        return Ok(Vec::new());
    };

    let entries = tokio::task::spawn_blocking(move || library::scan(&mods_dir))
        .await
        .map_err(|e| format!("scan task failed: {e}"))?
        .map_err(|e| e.to_string())?;

    let mut gb_ids = Vec::new();
    let mut seen = HashSet::new();
    for entry in &entries {
        if let Some(gb_id) = entry.meta.as_ref().and_then(|m| m.gb_id)
            && seen.insert(gb_id)
        {
            gb_ids.push(gb_id);
        }
    }

    if gb_ids.is_empty() {
        return Ok(Vec::new());
    }

    if force {
        for id in &gb_ids {
            let _ = state.gb.invalidate_mdate_cache(*id);
        }
    }

    let items = state
        .gb
        .bulk_mdate(&gb_ids)
        .await
        .map_err(|e| e.to_string())?;

    let by_id: HashMap<u64, ItemDate> = items.into_iter().map(|i| (i.mod_id, i)).collect();

    {
        let mut cache = state
            .remote_dates
            .lock()
            .map_err(|_| "remote_dates lock poisoned".to_string())?;
        for (gb_id, item) in &by_id {
            cache.insert(*gb_id, item.clone());
        }
    }

    let mut updated_ids = Vec::new();
    for entry in &entries {
        if let Some(meta) = entry.meta.as_ref()
            && let Some(gb_id) = meta.gb_id
            && let Some(item) = by_id.get(&gb_id)
            && check_mod_update(meta, item).is_some()
        {
            updated_ids.push(entry.id.clone());
        }
    }
    updated_ids.sort();

    Ok(updated_ids)
}

/// Spawns a background task that periodically checks GameBanana for mod updates
/// and emits `"updates://changed"` when the set of updatable mod IDs changes.
pub fn spawn_update_checker(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        let jitter = fastrand::u64(0..=INITIAL_JITTER_MAX_SECS);
        if jitter > 0 {
            tokio::time::sleep(Duration::from_secs(jitter)).await;
        }

        let mut prev_updates: Vec<String> = Vec::new();
        let mut interval = tokio::time::interval(Duration::from_secs(CHECK_INTERVAL_SECS));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

        loop {
            interval.tick().await;
            let state = app.state::<AppState>();
            if let Ok(current) = refresh_updates_for_state(&state, false).await
                && current != prev_updates
            {
                prev_updates = current.clone();
                let _ = app.emit("updates://changed", current);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn remote_file(id: u64, name: &str, date_added: i64) -> GbRemoteFile {
        GbRemoteFile {
            id,
            name: name.to_string(),
            size: 1024,
            download_url: format!("https://gamebanana.com/dl/{id}"),
            md5: None,
            date_added,
            description: None,
            download_count: None,
        }
    }

    fn base_meta(file_id: u64, file_name: &str, source_mdate: i64) -> ZmmMeta {
        ZmmMeta {
            gb_id: Some(742448),
            file_id: Some(file_id),
            file_name: Some(file_name.to_string()),
            installed_at: Some(source_mdate),
            source_mdate: Some(source_mdate),
            ..Default::default()
        }
    }

    #[test]
    fn upload_base_name_strips_five_char_alnum_suffix() {
        assert_eq!(upload_base_name("Maid_Ellen_ab12c.zip"), "maid_ellen.zip");
        assert_eq!(upload_base_name("Maid_Ellen_Z9X0A.7Z"), "maid_ellen.7z");
        assert_eq!(
            upload_base_name("Maid_Ellen_v2_1234.zip"),
            "maid_ellen_v2_1234.zip"
        );
        assert_eq!(
            upload_base_name("Maid_Ellen_toolong1.zip"),
            "maid_ellen_toolong1.zip"
        );
    }

    #[test]
    fn check_mod_update_text_only_edit_returns_none() {
        let meta = base_meta(100, "ellen_skin_a1b2c.zip", 1_700_000_000);
        let item = ItemDate {
            mod_id: 742448,
            profile_url: None,
            mdate: 1_700_000_500, // Mod page mdate bumped (e.g., description edit)
            files: vec![remote_file(100, "ellen_skin_a1b2c.zip", 1_699_999_000)],
        };

        assert_eq!(check_mod_update(&meta, &item), None);
    }

    #[test]
    fn check_mod_update_replaced_file_with_matching_base_name_returns_some() {
        let meta = base_meta(100, "ellen_skin_a1b2c.zip", 1_700_000_000);
        let new_file = remote_file(205, "ellen_skin_z9y8x.zip", 1_700_001_000);
        let item = ItemDate {
            mod_id: 742448,
            profile_url: None,
            mdate: 1_700_001_000,
            files: vec![
                remote_file(100, "ellen_skin_a1b2c.zip", 1_699_999_000),
                new_file.clone(),
            ],
        };

        assert_eq!(check_mod_update(&meta, &item), Some(new_file));
    }

    #[test]
    fn check_mod_update_unrelated_optional_file_returns_none() {
        let meta = base_meta(100, "ellen_skin_a1b2c.zip", 1_700_000_000);
        let item = ItemDate {
            mod_id: 742448,
            profile_url: None,
            mdate: 1_700_002_000,
            files: vec![
                remote_file(100, "ellen_skin_a1b2c.zip", 1_699_999_000),
                remote_file(206, "optional_alt_hair_q1w2e.zip", 1_700_002_000),
            ],
        };

        assert_eq!(check_mod_update(&meta, &item), None);
    }

    fn item(mdate: i64, files: Vec<GbRemoteFile>) -> ItemDate {
        ItemDate { mod_id: 742448, profile_url: None, mdate, files }
    }

    #[test]
    fn check_mod_update_installed_file_removed_picks_newest_upload() {
        let meta = base_meta(100, "ellen_v1_a1b2c.zip", 1_700_000_000);
        let newest = remote_file(302, "ellen_v2_q1w2e.zip", 1_700_003_000);
        let got = check_mod_update(
            &meta,
            &item(1_700_003_000, vec![remote_file(301, "old_extra.zip", 1_699_000_000), newest.clone()]),
        );
        assert_eq!(got, Some(newest));
    }

    #[test]
    fn check_mod_update_installed_file_removed_nothing_newer_returns_none() {
        let meta = base_meta(100, "ellen_v1_a1b2c.zip", 1_700_000_000);
        let got = check_mod_update(&meta, &item(1_700_003_000, vec![remote_file(301, "x.zip", 1_699_000_000)]));
        assert_eq!(got, None);
    }

    #[test]
    fn check_mod_update_same_second_is_not_an_update() {
        let meta = base_meta(100, "ellen_a1b2c.zip", 1_700_000_000);
        let got = check_mod_update(
            &meta,
            &item(1_700_000_000, vec![remote_file(205, "ellen_z9y8x.zip", 1_700_000_000)]),
        );
        assert_eq!(got, None);
    }

    #[test]
    fn check_mod_update_without_dates_or_remote_row() {
        // Removed or private mod: Core/Item/Data row parses to mdate 0, no files
        let meta = base_meta(100, "ellen_a1b2c.zip", 1_700_000_000);
        assert_eq!(check_mod_update(&meta, &item(0, vec![])), None);

        // No source_mdate nor installed_at: nothing to compare against
        let bare = ZmmMeta { gb_id: Some(742448), ..Default::default() };
        assert_eq!(check_mod_update(&bare, &item(1_700_003_000, vec![remote_file(1, "a.zip", 1_700_003_000)])), None);

        // Legacy meta without file_id falls back to installed_at and the newest newer file
        let legacy = ZmmMeta { gb_id: Some(742448), installed_at: Some(1_700_000_000), ..Default::default() };
        let newer = remote_file(2, "b.zip", 1_700_002_000);
        let got = check_mod_update(
            &legacy,
            &item(1_700_002_000, vec![remote_file(1, "a.zip", 1_699_000_000), newer.clone()]),
        );
        assert_eq!(got, Some(newer));
    }
}

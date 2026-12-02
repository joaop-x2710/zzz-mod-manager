pub mod applog;
pub mod commands;
pub mod download;
pub mod gamebanana;
pub mod ini;
pub mod library;
pub mod updates;
pub mod xxmi;

use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data_dir)?;

            let state = commands::AppState::new(app_data_dir).map_err(std::io::Error::other)?;
            let mut progress_rx = state.downloader.subscribe();
            app.manage(state);

            let progress_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    match progress_rx.recv().await {
                        Ok(progress) => {
                            let _ = progress_handle.emit("download://progress", progress);
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            });

            updates::spawn_update_checker(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::set_mods_dir,
            commands::set_download_mode,
            commands::set_conflict_policy,
            commands::list_library,
            commands::toggle_mod,
            commands::assign_character,
            commands::import_paths,
            commands::gb_characters,
            commands::gb_root_categories,
            commands::gb_trending,
            commands::gb_list_featured,
            commands::gb_list,
            commands::gb_profile,
            commands::gb_updates,
            commands::gb_content_ratings,
            commands::gb_download_counts,
            commands::download,
            commands::cancel_download,
            commands::update_mod,
            commands::delete_mod,
            commands::library_sync_shaderfixes,
            commands::get_overlaps,
            commands::load_first,
            commands::set_overlap_ok,
            commands::get_mod_keybinds,
            commands::set_mod_keybind,
            commands::open_mod_folder,
            commands::check_updates_now,
            commands::detect_zzmi,
            commands::set_zzmi_folder,
            commands::install_xxmi,
            commands::launch_game,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    #[test]
    fn archive_and_sqlite_crates_link() {
        // Verify rusqlite (bundled SQLite C library) links and opens in memory.
        let conn = rusqlite::Connection::open_in_memory().expect("sqlite in-memory");
        conn.execute_batch("SELECT 1;").expect("sqlite query");

        // Verify unrar (C++ UnRAR library) links.
        let res = unrar::Archive::new("nonexistent.rar").open_for_listing();
        assert!(res.is_err());

        // Verify zip and sevenz-rust types are available and compile cleanly.
        let _ = std::any::type_name::<zip::ZipArchive<std::io::Cursor<Vec<u8>>>>();
        let _ = std::any::type_name::<sevenz_rust::SevenZReader<std::io::Cursor<Vec<u8>>>>();
    }
}

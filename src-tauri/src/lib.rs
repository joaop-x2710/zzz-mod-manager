pub mod commands;
pub mod download;
pub mod gamebanana;
pub mod ini;
pub mod library;
pub mod updates;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![greet])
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

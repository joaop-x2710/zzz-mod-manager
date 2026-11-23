// Minimal append-only log in the app data dir. Logging never fails the caller.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

const LOG_NAME: &str = "zmm.log";
const MAX_BYTES: u64 = 512 * 1024;

/// Appends `<epoch secs> <level> <msg>`; past 512 KB the log moves to `zmm.log.1`, replacing it.
pub fn log_line(app_data_dir: &Path, level: &str, msg: &str) {
    let path = app_data_dir.join(LOG_NAME);
    if fs::metadata(&path).is_ok_and(|m| m.len() > MAX_BYTES) {
        let _ = fs::rename(&path, app_data_dir.join(format!("{LOG_NAME}.1")));
    }
    let secs = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{secs} {level} {msg}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotates_past_limit_and_replaces_old_backup() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let dir = tmp.path();
        fs::write(dir.join("zmm.log.1"), "older").expect("old backup");
        fs::write(dir.join(LOG_NAME), vec![b'x'; MAX_BYTES as usize + 1]).expect("big log");

        log_line(dir, "WARN", "after rotation");

        assert_eq!(fs::metadata(dir.join("zmm.log.1")).expect("backup").len(), MAX_BYTES + 1);
        let fresh = fs::read_to_string(dir.join(LOG_NAME)).expect("new log");
        assert!(fresh.ends_with(" WARN after rotation\n"));
        assert_eq!(fresh.lines().count(), 1);

        log_line(dir, "INFO", "second");
        assert_eq!(fs::read_to_string(dir.join(LOG_NAME)).expect("log").lines().count(), 2);
    }

    #[test]
    fn missing_dir_is_swallowed() {
        log_line(Path::new("Z:/definitely/not/here"), "ERROR", "nothing");
    }
}

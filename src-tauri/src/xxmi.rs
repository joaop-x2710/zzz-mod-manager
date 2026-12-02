use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use futures::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use url::Url;

pub const XXMI_RELEASES_URL: &str =
    "https://github.com/SpectrumQT/XXMI-Launcher/releases/latest";
const XXMI_RELEASES_API_URL: &str =
    "https://api.github.com/repos/SpectrumQT/XXMI-Launcher/releases/latest";
const MAX_INSTALLER_BYTES: u64 = 300 * 1024 * 1024;
const MAX_INSTALLER_REDIRECTS: usize = 8;
const PROGRESS_THROTTLE: Duration = Duration::from_millis(150);

const ALLOWED_INSTALLER_HOSTS: &[&str] = &[
    "github.com",
    "api.github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ZzmiStatus {
    Ready,
    XxmiWithoutZzmi,
    NotFound,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct XxmiDetection {
    pub status: ZzmiStatus,
    pub xxmi_dir: Option<PathBuf>,
    pub xxmi_exe: Option<PathBuf>,
    pub zzmi_dir: Option<PathBuf>,
    pub mods_dir: Option<PathBuf>,
}

impl XxmiDetection {
    fn not_found() -> Self {
        Self {
            status: ZzmiStatus::NotFound,
            xxmi_dir: None,
            xxmi_exe: None,
            zzmi_dir: None,
            mods_dir: None,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct XxmiInstallProgress {
    pub stage: String,
    pub bytes: u64,
    pub total: u64,
    pub message: Option<String>,
}

fn find_xxmi_exe(root: &Path) -> Option<PathBuf> {
    let bin_exe = root.join("Resources").join("Bin").join("XXMI Launcher.exe");
    if bin_exe.is_file() {
        return Some(bin_exe);
    }
    let direct_exe = root.join("XXMI Launcher.exe");
    if direct_exe.is_file() {
        return Some(direct_exe);
    }
    None
}

fn has_zzmi_markers(dir: &Path) -> bool {
    dir.join("d3dx.ini").is_file() || dir.join("d3d11.dll").is_file()
}

pub fn inspect_xxmi_root(root: &Path) -> Option<XxmiDetection> {
    if !root.is_dir() {
        return None;
    }
    let xxmi_exe = find_xxmi_exe(root);
    let zzmi_dir = root.join("ZZMI");
    let mods_dir = zzmi_dir.join("Mods");

    if mods_dir.is_dir() {
        return Some(XxmiDetection {
            status: ZzmiStatus::Ready,
            xxmi_dir: Some(root.to_path_buf()),
            xxmi_exe,
            zzmi_dir: Some(zzmi_dir),
            mods_dir: Some(mods_dir),
        });
    }

    if xxmi_exe.is_some() {
        return Some(XxmiDetection {
            status: ZzmiStatus::XxmiWithoutZzmi,
            xxmi_dir: Some(root.to_path_buf()),
            xxmi_exe,
            zzmi_dir: zzmi_dir.is_dir().then_some(zzmi_dir),
            mods_dir: None,
        });
    }

    None
}

pub fn resolve_picked_folder(path: &Path) -> Result<XxmiDetection, String> {
    if !path.is_dir() {
        return Err(format!("Directory does not exist: {}", path.display()));
    }

    let zzmi_sub = path.join("ZZMI");
    if find_xxmi_exe(path).is_some() || zzmi_sub.is_dir() {
        let mods_sub = zzmi_sub.join("Mods");
        if has_zzmi_markers(&zzmi_sub) && !mods_sub.is_dir() {
            fs::create_dir_all(&mods_sub)
                .map_err(|e| format!("Failed to create Mods directory: {e}"))?;
        }
        if let Some(det) = inspect_xxmi_root(path) {
            return Ok(det);
        }
    }

    let is_zzmi_named_with_mods = path
        .file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case("ZZMI"))
        && path.join("Mods").is_dir();
    if has_zzmi_markers(path) || is_zzmi_named_with_mods {
        let mods_dir = path.join("Mods");
        if !mods_dir.is_dir() {
            fs::create_dir_all(&mods_dir)
                .map_err(|e| format!("Failed to create Mods directory: {e}"))?;
        }
        let parent = path.parent().map(Path::to_path_buf);
        let xxmi_exe = parent.as_deref().and_then(find_xxmi_exe);
        let xxmi_dir = if xxmi_exe.is_some() { parent } else { None };
        return Ok(XxmiDetection {
            status: ZzmiStatus::Ready,
            xxmi_dir,
            xxmi_exe,
            zzmi_dir: Some(path.to_path_buf()),
            mods_dir: Some(mods_dir),
        });
    }

    let parent1 = path.parent();
    let parent2 = parent1.and_then(Path::parent);
    let xxmi_exe = parent2.and_then(find_xxmi_exe);
    let xxmi_dir = if xxmi_exe.is_some() {
        parent2.map(Path::to_path_buf)
    } else {
        None
    };
    let zzmi_dir = parent1
        .filter(|p| {
            has_zzmi_markers(p)
                || (xxmi_exe.is_some()
                    && p.file_name()
                        .is_some_and(|n| n.eq_ignore_ascii_case("ZZMI")))
        })
        .map(Path::to_path_buf);

    Ok(XxmiDetection {
        status: ZzmiStatus::Ready,
        xxmi_dir,
        xxmi_exe,
        zzmi_dir,
        mods_dir: Some(path.to_path_buf()),
    })
}

#[cfg(windows)]
fn parse_reg_install_location(stdout: &str) -> Option<PathBuf> {
    for line in stdout.lines() {
        let trimmed = line.trim();
        if !trimmed.to_ascii_lowercase().starts_with("installlocation") {
            continue;
        }
        let value = trimmed
            .split_once("REG_EXPAND_SZ")
            .or_else(|| trimmed.split_once("REG_SZ"))
            .map(|(_, v)| v.trim().trim_matches('"').trim());
        if let Some(val) = value
            && !val.is_empty()
        {
            return Some(PathBuf::from(val));
        }
    }
    None
}

#[cfg(windows)]
fn registry_xxmi_roots() -> Vec<PathBuf> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const UNINSTALL_KEYS: &[&str] = &[
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall",
        r"HKLM\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    ];

    let mut roots = Vec::new();
    for key in UNINSTALL_KEYS {
        let Ok(out) = Command::new("reg")
            .args(["query", key, "/s", "/f", "XXMI Launcher"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            continue;
        };
        if !out.status.success() {
            continue;
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        for line in stdout.lines() {
            let trimmed = line.trim();
            if !trimmed.starts_with("HKEY_") {
                continue;
            }
            let Ok(loc_out) = Command::new("reg")
                .args(["query", trimmed, "/v", "InstallLocation"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            else {
                continue;
            };
            if !loc_out.status.success() {
                continue;
            }
            let loc_stdout = String::from_utf8_lossy(&loc_out.stdout);
            if let Some(path) = parse_reg_install_location(&loc_stdout)
                && !roots.contains(&path)
            {
                roots.push(path);
            }
        }
    }
    roots
}

#[cfg(not(windows))]
fn registry_xxmi_roots() -> Vec<PathBuf> {
    Vec::new()
}

pub fn detect_xxmi(
    current_mods_dir: Option<&Path>,
    current_xxmi_exe: Option<&Path>,
) -> XxmiDetection {
    if let Some(mods_dir) = current_mods_dir.filter(|p| p.is_dir()) {
        let zzmi_dir = mods_dir.parent().map(Path::to_path_buf);
        let xxmi_dir = zzmi_dir.as_deref().and_then(Path::parent).map(Path::to_path_buf);
        let xxmi_exe = xxmi_dir
            .as_deref()
            .and_then(find_xxmi_exe)
            .or_else(|| current_xxmi_exe.filter(|p| p.is_file()).map(Path::to_path_buf));
        return XxmiDetection {
            status: ZzmiStatus::Ready,
            xxmi_dir,
            xxmi_exe,
            zzmi_dir,
            mods_dir: Some(mods_dir.to_path_buf()),
        };
    }

    let mut first_without_zzmi: Option<XxmiDetection> = None;
    let mut check_root = |root: &Path| -> Option<XxmiDetection> {
        let det = inspect_xxmi_root(root)?;
        match det.status {
            ZzmiStatus::Ready => Some(det),
            ZzmiStatus::XxmiWithoutZzmi => {
                if first_without_zzmi.is_none() {
                    first_without_zzmi = Some(det);
                }
                None
            }
            ZzmiStatus::NotFound => None,
        }
    };

    if let Some(exe) = current_xxmi_exe.filter(|p| p.is_file()) {
        if let Some(root3) = exe.parent().and_then(Path::parent).and_then(Path::parent)
            && let Some(ready) = check_root(root3)
        {
            return ready;
        }
        if let Some(root1) = exe.parent()
            && let Some(ready) = check_root(root1)
        {
            return ready;
        }
    }

    for env_key in ["APPDATA", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(env_key) {
            let root = PathBuf::from(base).join("XXMI Launcher");
            if let Some(ready) = check_root(&root) {
                return ready;
            }
        }
    }

    for root in registry_xxmi_roots() {
        if let Some(ready) = check_root(&root) {
            return ready;
        }
    }

    for fixed in [r"C:\XXMI Launcher", r"D:\XXMI Launcher"] {
        if let Some(ready) = check_root(Path::new(fixed)) {
            return ready;
        }
    }

    first_without_zzmi.unwrap_or_else(XxmiDetection::not_found)
}

#[cfg(windows)]
#[link(name = "shell32")]
unsafe extern "system" {
    fn ShellExecuteW(
        hwnd: *mut std::ffi::c_void,
        lp_operation: *const u16,
        lp_file: *const u16,
        lp_parameters: *const u16,
        lp_directory: *const u16,
        n_show_cmd: i32,
    ) -> isize;
}

#[cfg(windows)]
fn to_wide_null(s: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.encode_wide().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn launch_elevated_windows(
    exe: &Path,
    params: &str,
    dir: Option<&Path>,
) -> Result<(), String> {
    use std::ffi::OsStr;

    let verb = to_wide_null(OsStr::new("runas"));
    let file = to_wide_null(exe.as_os_str());
    let parameters = to_wide_null(OsStr::new(params));
    let directory = dir.map(|p| to_wide_null(p.as_os_str()));
    let dir_ptr = directory.as_ref().map_or(std::ptr::null(), Vec::as_ptr);

    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            parameters.as_ptr(),
            dir_ptr,
            1,
        )
    };

    if res > 32 {
        Ok(())
    } else if res == 5 || std::io::Error::last_os_error().raw_os_error() == Some(1223) {
        Err("Launch cancelled (administrator permission required).".to_string())
    } else {
        Err(format!(
            "Failed to launch XXMI Launcher with elevation (code {res})."
        ))
    }
}

pub fn launch_game(xxmi_exe: &Path) -> Result<(), String> {
    if !xxmi_exe.is_file() {
        return Err(format!(
            "XXMI Launcher executable not found: {}",
            xxmi_exe.display()
        ));
    }
    let parent = xxmi_exe.parent().filter(|p| !p.as_os_str().is_empty());
    let mut cmd = Command::new(xxmi_exe);
    cmd.args(["--nogui", "--xxmi", "ZZMI"]);
    if let Some(dir) = parent {
        cmd.current_dir(dir);
    }
    match cmd.spawn() {
        Ok(_) => Ok(()),
        #[cfg(windows)]
        Err(e) if e.raw_os_error() == Some(740) => {
            launch_elevated_windows(xxmi_exe, "--nogui --xxmi ZZMI", parent)
        }
        Err(e) => Err(format!("Failed to launch XXMI Launcher: {e}")),
    }
}

pub(crate) fn installer_host_allowed(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    ALLOWED_INSTALLER_HOSTS
        .iter()
        .any(|allowed| host == *allowed || host.ends_with(&format!(".{allowed}")))
}

#[derive(Deserialize)]
struct GitHubRelease {
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

fn sanitize_installer_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.contains('\0')
    {
        return Err(format!("Unsafe installer filename: {raw}"));
    }
    let mut comps = Path::new(trimmed).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(name)), None) => Ok(name.to_string_lossy().into_owned()),
        _ => Err(format!("Unsafe installer filename: {raw}")),
    }
}

fn emit_progress(
    app: &AppHandle,
    stage: &str,
    bytes: u64,
    total: u64,
    message: Option<String>,
) {
    let _ = app.emit(
        "xxmi://install_progress",
        XxmiInstallProgress {
            stage: stage.to_string(),
            bytes,
            total,
            message,
        },
    );
}

pub async fn install_xxmi(app: &AppHandle) -> Result<String, String> {
    let mut partial_dest: Option<PathBuf> = None;
    match install_xxmi_inner(app, &mut partial_dest).await {
        Ok(name) => Ok(name),
        Err(msg) => {
            if let Some(path) = partial_dest {
                let _ = tokio::fs::remove_file(path).await;
            }
            emit_progress(app, "error", 0, 0, Some(msg.clone()));
            Err(msg)
        }
    }
}

async fn install_xxmi_inner(
    app: &AppHandle,
    partial_dest: &mut Option<PathBuf>,
) -> Result<String, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_INSTALLER_REDIRECTS {
            attempt.error("too many redirects")
        } else if installer_host_allowed(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("redirect to disallowed host")
        }
    });

    let client = reqwest::Client::builder()
        .user_agent("zzz-mod-manager")
        .connect_timeout(Duration::from_secs(10))
        .redirect(policy)
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    emit_progress(
        app,
        "downloading",
        0,
        0,
        Some("Fetching latest XXMI Launcher release...".to_string()),
    );

    let release_resp = client
        .get(XXMI_RELEASES_API_URL)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Failed to query GitHub releases: {e}"))?;

    if !release_resp.status().is_success() {
        return Err(format!(
            "GitHub releases API returned HTTP {}",
            release_resp.status().as_u16()
        ));
    }

    let release: GitHubRelease = release_resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub release response: {e}"))?;

    let asset = release
        .assets
        .iter()
        .find(|a| {
            a.name.starts_with("XXMI-Launcher-Installer-Online-")
                && a.name.to_ascii_lowercase().ends_with(".msi")
        })
        .or_else(|| {
            release
                .assets
                .iter()
                .find(|a| a.name.to_ascii_lowercase().ends_with(".msi"))
        })
        .ok_or_else(|| "No .msi installer asset found in latest XXMI release".to_string())?;

    let download_url = Url::parse(&asset.browser_download_url)
        .map_err(|e| format!("Invalid installer download URL: {e}"))?;
    if !installer_host_allowed(&download_url) {
        return Err("Installer download URL host is not allowed".to_string());
    }

    let safe_name = sanitize_installer_name(&asset.name)?;
    let dest = std::env::temp_dir().join(&safe_name);

    let download_resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("Failed to download XXMI installer: {e}"))?;

    if !download_resp.status().is_success() {
        return Err(format!(
            "XXMI installer download returned HTTP {}",
            download_resp.status().as_u16()
        ));
    }

    let total = download_resp.content_length().unwrap_or(0);
    if total > MAX_INSTALLER_BYTES {
        return Err(format!(
            "Installer size ({total} bytes) exceeds 300 MiB limit"
        ));
    }

    let mut file = tokio::fs::File::create(&dest)
        .await
        .map_err(|e| format!("Failed to create installer file: {e}"))?;
    *partial_dest = Some(dest.clone());

    let mut stream = download_resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now()
        .checked_sub(PROGRESS_THROTTLE)
        .unwrap_or_else(Instant::now);

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("Installer download interrupted: {e}"))?;
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_INSTALLER_BYTES {
            drop(file);
            return Err("Installer download exceeded 300 MiB limit".to_string());
        }
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("Failed to write installer file: {e}"))?;
        if last_emit.elapsed() >= PROGRESS_THROTTLE {
            emit_progress(app, "downloading", downloaded, total, None);
            last_emit = Instant::now();
        }
    }

    if downloaded == 0 {
        drop(file);
        return Err("Downloaded installer file is empty".to_string());
    }

    file.flush()
        .await
        .map_err(|e| format!("Failed to flush installer file: {e}"))?;
    // Close handle before msiexec opens the file on Windows.
    drop(file);

    let final_total = total.max(downloaded);
    emit_progress(
        app,
        "launching",
        downloaded,
        final_total,
        Some(format!("Launching {safe_name}...")),
    );

    let dest_str = dest.to_string_lossy().into_owned();
    Command::new("msiexec")
        .args(["/i", &dest_str])
        .spawn()
        .map_err(|e| format!("Failed to launch Windows Installer: {e}"))?;

    *partial_dest = None;
    emit_progress(app, "done", downloaded, final_total, None);
    Ok(safe_name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn inspect_and_detect_ready_layout() {
        let tmp = TempDir::new().expect("tempdir");
        let root = tmp.path().join("XXMI Launcher");
        let exe = root.join("Resources").join("Bin").join("XXMI Launcher.exe");
        let zzmi = root.join("ZZMI");
        let mods = zzmi.join("Mods");

        fs::create_dir_all(exe.parent().unwrap()).expect("bin dir");
        fs::write(&exe, b"stub").expect("exe");
        fs::create_dir_all(&mods).expect("mods dir");

        let inspected = inspect_xxmi_root(&root).expect("should detect ready");
        assert_eq!(inspected.status, ZzmiStatus::Ready);
        assert_eq!(inspected.xxmi_dir.as_deref(), Some(root.as_path()));
        assert_eq!(inspected.xxmi_exe.as_deref(), Some(exe.as_path()));
        assert_eq!(inspected.zzmi_dir.as_deref(), Some(zzmi.as_path()));
        assert_eq!(inspected.mods_dir.as_deref(), Some(mods.as_path()));

        let detected_from_mods = detect_xxmi(Some(&mods), None);
        assert_eq!(detected_from_mods, inspected);

        let detected_from_exe = detect_xxmi(None, Some(&exe));
        assert_eq!(detected_from_exe, inspected);
    }

    #[test]
    fn inspect_xxmi_without_zzmi() {
        let tmp = TempDir::new().expect("tempdir");
        let root = tmp.path().join("XXMI Launcher");
        let exe = root.join("Resources").join("Bin").join("XXMI Launcher.exe");
        fs::create_dir_all(exe.parent().unwrap()).expect("bin dir");
        fs::write(&exe, b"stub").expect("exe");

        let inspected = inspect_xxmi_root(&root).expect("should detect xxmi without zzmi");
        assert_eq!(inspected.status, ZzmiStatus::XxmiWithoutZzmi);
        assert_eq!(inspected.xxmi_dir.as_deref(), Some(root.as_path()));
        assert_eq!(inspected.xxmi_exe.as_deref(), Some(exe.as_path()));
        assert_eq!(inspected.zzmi_dir, None);
        assert_eq!(inspected.mods_dir, None);
        assert!(!root.join("ZZMI").exists());
    }

    #[test]
    fn resolve_picked_folder_all_three_levels() {
        let tmp = TempDir::new().expect("tempdir");
        let root = tmp.path().join("XXMI Launcher");
        let exe = root.join("Resources").join("Bin").join("XXMI Launcher.exe");
        let zzmi = root.join("ZZMI");
        let mods = zzmi.join("Mods");

        fs::create_dir_all(exe.parent().unwrap()).expect("bin dir");
        fs::write(&exe, b"stub").expect("exe");
        fs::create_dir_all(&zzmi).expect("zzmi dir");
        fs::write(zzmi.join("d3dx.ini"), b"[Loader]\n").expect("d3dx.ini");

        let from_root = resolve_picked_folder(&root).expect("root resolve");
        assert_eq!(from_root.status, ZzmiStatus::Ready);
        assert_eq!(from_root.xxmi_exe.as_deref(), Some(exe.as_path()));
        assert_eq!(from_root.mods_dir.as_deref(), Some(mods.as_path()));
        assert!(mods.is_dir());

        fs::remove_dir(&mods).expect("remove mods to test zzmi creation");
        let from_zzmi = resolve_picked_folder(&zzmi).expect("zzmi resolve");
        assert_eq!(from_zzmi.status, ZzmiStatus::Ready);
        assert_eq!(from_zzmi.xxmi_dir.as_deref(), Some(root.as_path()));
        assert_eq!(from_zzmi.xxmi_exe.as_deref(), Some(exe.as_path()));
        assert_eq!(from_zzmi.zzmi_dir.as_deref(), Some(zzmi.as_path()));
        assert_eq!(from_zzmi.mods_dir.as_deref(), Some(mods.as_path()));
        assert!(mods.is_dir());

        let from_mods = resolve_picked_folder(&mods).expect("mods resolve");
        assert_eq!(from_mods.status, ZzmiStatus::Ready);
        assert_eq!(from_mods.xxmi_dir.as_deref(), Some(root.as_path()));
        assert_eq!(from_mods.xxmi_exe.as_deref(), Some(exe.as_path()));
        assert_eq!(from_mods.zzmi_dir.as_deref(), Some(zzmi.as_path()));
        assert_eq!(from_mods.mods_dir.as_deref(), Some(mods.as_path()));
    }

    #[test]
    fn installer_host_allowed_checks_allowlist() {
        for ok in [
            "https://github.com/SpectrumQT/XXMI-Launcher/releases/latest",
            "https://api.github.com/repos/SpectrumQT/XXMI-Launcher/releases/latest",
            "https://objects.githubusercontent.com/github-production-release-asset/foo.msi",
            "https://release-assets.githubusercontent.com/assets/foo.msi",
            "https://sub.objects.githubusercontent.com/foo.msi",
        ] {
            let url = Url::parse(ok).expect("valid url");
            assert!(installer_host_allowed(&url), "expected allowed: {ok}");
        }

        for bad in [
            "http://github.com/SpectrumQT/XXMI-Launcher/releases/latest",
            "https://evilgithub.com/foo.msi",
            "https://github.com.evil.com/foo.msi",
            "https://example.com/foo.msi",
            "file:///C:/foo.msi",
        ] {
            let url = Url::parse(bad).expect("valid url");
            assert!(!installer_host_allowed(&url), "expected rejected: {bad}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn to_wide_null_terminates_with_zero() {
        use std::ffi::OsStr;

        let ascii = to_wide_null(OsStr::new("runas"));
        assert_eq!(ascii.last(), Some(&0));
        assert_eq!(
            &ascii[..ascii.len() - 1],
            "runas".encode_utf16().collect::<Vec<_>>().as_slice()
        );

        let unicode = to_wide_null(OsStr::new("C:\\Jogos\\ZZZ\\ação.exe"));
        assert_eq!(unicode.last(), Some(&0));
        assert_eq!(
            &unicode[..unicode.len() - 1],
            "C:\\Jogos\\ZZZ\\ação.exe"
                .encode_utf16()
                .collect::<Vec<_>>()
                .as_slice()
        );
    }
}

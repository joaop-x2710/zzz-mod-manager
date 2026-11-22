use std::cmp::Reverse;
use std::collections::HashSet;

use url::Url;
use zzz_mod_manager_lib::download::{DownloadManager, GbFile, Job, Mode};
use zzz_mod_manager_lib::gamebanana::{GameBananaClient, GbRemoteFile, Sort};

fn build_urls(file: &GbRemoteFile, domains: &[String]) -> (Vec<Url>, Vec<Url>) {
    let mirror_urls: Vec<Url> = domains
        .iter()
        .filter_map(|d| Url::parse(&format!("https://{d}/mods/{}", file.name)).ok())
        .collect();

    let mut std_urls = Vec::new();
    let mut seen = HashSet::new();
    for raw in [
        file.download_url.clone(),
        format!("https://gamebanana.com/dl/{}", file.id),
    ] {
        if let Ok(u) = Url::parse(&raw)
            && seen.insert(u.as_str().to_string())
        {
            std_urls.push(u);
        }
    }
    (std_urls, mirror_urls)
}

#[tokio::test]
#[ignore]
async fn live_gb_ellen_and_download() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let gb = GameBananaClient::new(tmp.path().join("gb_cache.db")).expect("gb client");

    let categories = gb.characters(30305).await.expect("characters");
    let ellen = categories
        .iter()
        .find(|c| c.name.to_ascii_lowercase().contains("ellen"))
        .expect("Ellen category should exist");

    let page = gb
        .list_mods(Some(ellen.id), 1, Sort::Popular, None)
        .await
        .expect("list ellen mods");
    assert!(
        !page.records.is_empty(),
        "Ellen mod list should not be empty"
    );

    let mut chosen: Option<(u64, GbRemoteFile)> = None;
    for summary in page.records.iter().take(10) {
        let Ok(profile) = gb.profile(summary.id).await else {
            continue;
        };
        if let Some(smallest) = profile
            .files
            .into_iter()
            .filter(|f| f.size > 0)
            .min_by_key(|f| f.size)
        {
            let replace = chosen
                .as_ref()
                .is_none_or(|(_, cur)| smallest.size < cur.size);
            if replace {
                chosen = Some((summary.id, smallest));
            }
            if chosen
                .as_ref()
                .is_some_and(|(_, f)| f.size <= 5 * 1024 * 1024)
            {
                break;
            }
        }
    }

    let (mod_id, file) = chosen.expect("found a downloadable Ellen mod file");
    let mut servers = gb.fileservers().await.unwrap_or_default();
    servers.retain(|fs| fs.state.eq_ignore_ascii_case("up"));
    servers.sort_by_key(|fs| Reverse(fs.rate_bytes));
    let domains: Vec<String> = servers.into_iter().map(|s| s.domain).collect();

    let (std_urls, mirror_urls) = build_urls(&file, &domains);
    let dl = DownloadManager::new();

    for (idx, mode) in [Mode::Default, Mode::Automatic].into_iter().enumerate() {
        let dest_dir = tmp.path().join(format!("mode_{idx}"));
        let job = Job::new(
            mod_id,
            GbFile {
                id: file.id,
                url: file.download_url.clone(),
                md5: file.md5.clone(),
                size: file.size,
                name: file.name.clone(),
            },
            dest_dir,
            std_urls.clone(),
            mirror_urls.clone(),
            mode,
        );
        let job_id = dl.enqueue(job);
        let path = dl.wait_job(job_id).await.expect("download succeeds");
        assert!(path.is_file(), "downloaded file should exist at {path:?}");
    }
}

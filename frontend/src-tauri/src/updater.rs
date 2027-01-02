use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{async_runtime, AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

#[cfg(windows)]
use super::open_release_in_browser;

const RELEASE_POLICY_JSON: &str = include_str!("../../../shared/release-policy.json");

#[derive(Deserialize)]
struct TrustedHostRule {
    allowed_path_prefixes: Vec<String>,
    allow_exact_prefix: bool,
    allow_query: bool,
}

#[derive(Deserialize)]
struct ManifestFieldAliases {
    version: Vec<String>,
    url: Vec<String>,
    signature: Vec<String>,
    notes: Vec<String>,
    pub_date: Vec<String>,
    min_server_version: Vec<String>,
}

#[derive(Deserialize)]
struct ReleasePolicy {
    trusted_hosts: HashMap<String, TrustedHostRule>,
    blocked_path_substrings: Vec<String>,
    desktop_update_endpoints: Vec<String>,
    manifest_field_aliases: ManifestFieldAliases,
}

fn release_policy() -> &'static ReleasePolicy {
    static POLICY: OnceLock<ReleasePolicy> = OnceLock::new();
    POLICY.get_or_init(|| {
        serde_json::from_str(RELEASE_POLICY_JSON)
            .expect("embedded shared/release-policy.json must be valid")
    })
}

fn configured_update_endpoints() -> Result<Vec<Url>, String> {
    if let Ok(endpoint) = std::env::var("DAILYOS_UPDATER_ENDPOINT") {
        if let Ok(parsed) = Url::parse(&endpoint) {
            if parsed.scheme() == "https" {
                return Ok(vec![parsed]);
            }
        }
    }
    release_policy()
        .desktop_update_endpoints
        .iter()
        .map(|endpoint| Url::parse(endpoint).map_err(|error| error.to_string()))
        .collect()
}

fn remove_first_alias(
    object: &mut serde_json::Map<String, serde_json::Value>,
    aliases: &[String],
) -> Option<serde_json::Value> {
    for alias in aliases {
        if let Some(value) = object.remove(alias) {
            return Some(value);
        }
    }
    None
}

fn get_first_string_alias(raw: &serde_json::Value, aliases: &[String]) -> Option<String> {
    aliases.iter().find_map(|name| {
        raw.get(name)
            .and_then(|value| value.as_str())
            .map(str::to_owned)
    })
}

fn normalize_release(mut release: serde_json::Value) -> Result<serde_json::Value, String> {
    let aliases = &release_policy().manifest_field_aliases;
    let object = release
        .as_object_mut()
        .ok_or_else(|| "Update service returned invalid release metadata".to_string())?;
    if object.contains_key("platforms") {
        if !object.contains_key("min_server_version") {
            if let Some(value) = remove_first_alias(object, &aliases.min_server_version) {
                object.insert("min_server_version".to_string(), value);
            }
        }
        return Ok(release);
    }
    let version = remove_first_alias(object, &aliases.version)
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or_else(|| "Update metadata is missing a version".to_string())?;
    let download_url = remove_first_alias(object, &aliases.url)
        .and_then(|value| value.as_str().map(str::to_owned))
        .ok_or_else(|| "Update metadata is missing a package URL".to_string())?;
    let signature = aliases
        .signature
        .iter()
        .find_map(|name| object.get(name).and_then(|value| value.as_str()))
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "Update metadata is missing a package signature".to_string())?
        .to_owned();
    let notes = remove_first_alias(object, &aliases.notes).unwrap_or(serde_json::Value::Null);
    let pub_date = remove_first_alias(object, &aliases.pub_date).unwrap_or(serde_json::Value::Null);
    let min_server_version =
        remove_first_alias(object, &aliases.min_server_version).unwrap_or(serde_json::Value::Null);
    Url::parse(&download_url)
        .map_err(|error| error.to_string())?
        .scheme()
        .eq("https")
        .then_some(())
        .ok_or_else(|| "Update package URL must use HTTPS".to_string())?;
    Ok(serde_json::json!({
        "version": version,
        "url": download_url,
        "signature": signature,
        "notes": notes,
        "pub_date": pub_date,
        "min_server_version": min_server_version
    }))
}

#[derive(Clone, Serialize)]
pub(crate) struct DesktopUpdateMeta {
    version: String,
    notes: String,
    pub_date: String,
    min_server_version: Option<String>,
    endpoint: String,
}

#[derive(Clone, Serialize)]
pub(crate) struct DesktopUpdateReady {
    version: String,
    notes: String,
    pub_date: String,
    min_server_version: Option<String>,
    ready: bool,
}

impl DesktopUpdateMeta {
    fn ready(&self) -> DesktopUpdateReady {
        DesktopUpdateReady {
            version: self.version.clone(),
            notes: self.notes.clone(),
            pub_date: self.pub_date.clone(),
            min_server_version: self.min_server_version.clone(),
            ready: true,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum UpdatePhase {
    Downloading,
    Installing,
    Restarting,
}

#[derive(Clone, Serialize)]
struct UpdateProgress {
    phase: UpdatePhase,
    downloaded: u64,
    total: Option<u64>,
    percent: Option<u8>,
}

#[derive(Default)]
struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
    last_emitted: Option<(UpdatePhase, Option<u8>)>,
}

impl DownloadProgress {
    fn percent(&self) -> Option<u8> {
        self.total
            .filter(|&total| total > 0)
            .map(|total| (u128::from(self.downloaded) * 100 / u128::from(total)).min(100) as u8)
    }

    fn emit(&mut self, app: &AppHandle, phase: UpdatePhase) {
        let percent = match phase {
            UpdatePhase::Downloading => self.percent(),
            UpdatePhase::Installing | UpdatePhase::Restarting => Some(100),
        };
        if self.last_emitted == Some((phase, percent)) {
            return;
        }
        self.last_emitted = Some((phase, percent));
        let _ = app.emit(
            "dailyos://desktop-update-progress",
            UpdateProgress {
                phase,
                downloaded: self.downloaded,
                total: self.total,
                percent,
            },
        );
    }
}

struct AvailableUpdate {
    update: Update,
    meta: DesktopUpdateMeta,
    progress: Arc<Mutex<DownloadProgress>>,
}

pub(crate) struct StagedUpdate {
    available: AvailableUpdate,
    bytes: Vec<u8>,
}

pub(crate) type PendingDesktopUpdate = async_runtime::Mutex<Option<StagedUpdate>>;

fn emit_update_progress(app: &AppHandle, progress: &Mutex<DownloadProgress>, phase: UpdatePhase) {
    progress
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .emit(app, phase);
}

fn release_metadata(raw: &serde_json::Value, update: &Update, endpoint: &Url) -> DesktopUpdateMeta {
    let aliases = &release_policy().manifest_field_aliases;
    DesktopUpdateMeta {
        version: update.version.clone(),
        notes: get_first_string_alias(raw, &aliases.notes).unwrap_or_default(),
        pub_date: get_first_string_alias(raw, &aliases.pub_date).unwrap_or_default(),
        min_server_version: get_first_string_alias(raw, &aliases.min_server_version),
        endpoint: endpoint.to_string(),
    }
}

async fn fetch_update(app: &AppHandle) -> Result<Option<AvailableUpdate>, String> {
    let endpoints = configured_update_endpoints()?;
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|error| format!("Unable to initialize the update connection: {error}"))?;
    let mut last_error = None;
    for endpoint in endpoints {
        let response = match client.get(endpoint.clone()).send().await {
            Ok(response) => response,
            Err(error) => {
                last_error = Some(format!("Unable to connect to update service: {error}"));
                continue;
            }
        };
        if response.status() == reqwest::StatusCode::NO_CONTENT || !response.status().is_success() {
            last_error = Some(format!(
                "Update service returned status {}",
                response.status()
            ));
            continue;
        }
        let release = match response.json::<serde_json::Value>().await {
            Ok(release) => release,
            Err(error) => {
                last_error = Some(format!("Unable to read update metadata: {error}"));
                continue;
            }
        };
        let manifest = match normalize_release(release.clone()) {
            Ok(manifest) => manifest,
            Err(error) => {
                last_error = Some(error);
                continue;
            }
        };
        let builder = match app.updater_builder().endpoints(vec![endpoint.clone()]) {
            Ok(builder) => builder.configure_client(|client| client.https_only(true)),
            Err(error) => {
                last_error = Some(error.to_string());
                continue;
            }
        };
        let progress = Arc::new(Mutex::new(DownloadProgress::default()));
        #[cfg(windows)]
        let builder = {
            let app = app.clone();
            let progress = Arc::clone(&progress);
            // The Windows installer relaunches the app after the updater exits the process.
            builder.on_before_exit(move || {
                emit_update_progress(&app, &progress, UpdatePhase::Restarting);
                app.cleanup_before_exit();
            })
        };
        let updater = match builder.build() {
            Ok(updater) => updater,
            Err(error) => {
                last_error = Some(error.to_string());
                continue;
            }
        };
        match updater.restore_update(manifest) {
            Ok(Some(update)) => {
                let meta = release_metadata(&release, &update, &endpoint);
                return Ok(Some(AvailableUpdate {
                    update,
                    meta,
                    progress,
                }));
            }
            Ok(None) => return Ok(None),
            Err(error) => last_error = Some(error.to_string()),
        }
    }
    match last_error {
        Some(error) => Err(error),
        None => Ok(None),
    }
}

#[tauri::command]
pub(crate) async fn check_desktop_update(
    app: AppHandle,
) -> Result<Option<DesktopUpdateMeta>, String> {
    // Development builds keep a placeholder public key. Treat updater restoration failures as
    // an unavailable update so a background check never crashes or surfaces a native dialog.
    match fetch_update(&app).await {
        Ok(update) => Ok(update.map(|available| available.meta)),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub(crate) async fn predownload_desktop_update(
    app: AppHandle,
) -> Result<DesktopUpdateReady, String> {
    let pending = app
        .try_state::<PendingDesktopUpdate>()
        .ok_or_else(|| "Pending update state is unavailable".to_string())?;
    let mut pending = pending.lock().await;
    let available = fetch_update(&app)
        .await?
        .ok_or_else(|| "No desktop update is available".to_string())?;
    if let Some(staged) = pending
        .as_ref()
        .filter(|staged| staged.available.meta.version == available.meta.version)
    {
        return Ok(staged.available.meta.ready());
    }
    let bytes = available
        .update
        .download(
            |chunk, total| {
                let mut progress = available
                    .progress
                    .lock()
                    .unwrap_or_else(|error| error.into_inner());
                progress.downloaded += chunk as u64;
                progress.total = total;
                progress.emit(&app, UpdatePhase::Downloading);
            },
            || {},
        )
        .await
        .map_err(|error| format!("Unable to download update: {error}"))?;
    let ready = available.meta.ready();
    *pending = Some(StagedUpdate { available, bytes });
    Ok(ready)
}

#[tauri::command]
pub(crate) async fn install_predownloaded_update(app: AppHandle) -> Result<(), String> {
    let pending = app
        .try_state::<PendingDesktopUpdate>()
        .ok_or_else(|| "Pending update state is unavailable".to_string())?;
    let mut pending = pending.lock().await;
    let staged = pending
        .as_ref()
        .ok_or_else(|| "No predownloaded update is ready".to_string())?;
    let AvailableUpdate {
        update, progress, ..
    } = &staged.available;
    emit_update_progress(&app, progress, UpdatePhase::Installing);
    update
        .install(&staged.bytes)
        .map_err(|error| format!("Unable to install update: {error}"))?;
    emit_update_progress(&app, progress, UpdatePhase::Restarting);
    *pending = None;
    drop(pending);
    app.restart();
}

fn split_raw_https_authority_and_path(input: &str) -> Option<(String, String)> {
    let prefix = input.get(..8)?;
    if !prefix.eq_ignore_ascii_case("https://") {
        return None;
    }
    let rest = &input[8..];
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    if authority_end == 0 {
        return None;
    }
    let authority = rest[..authority_end].to_ascii_lowercase();
    let after_authority = &rest[authority_end..];
    let path_end = after_authority
        .find(['?', '#'])
        .unwrap_or(after_authority.len());
    let raw_path = after_authority[..path_end].to_ascii_lowercase();
    Some((authority, raw_path))
}

fn trusted_release_url(input: &str) -> Option<Url> {
    if input.is_empty()
        || input.chars().any(|character| {
            character == '\\'
                || character == '#'
                || character.is_control()
                || character.is_whitespace()
        })
    {
        return None;
    }
    let (raw_authority, raw_path) = split_raw_https_authority_and_path(input)?;
    let url = Url::parse(input).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
    {
        return None;
    }

    let host = url.host_str()?.to_ascii_lowercase();
    if raw_authority != host && raw_authority != format!("{host}:443") {
        return None;
    }

    let policy = release_policy();
    let rule = policy.trusted_hosts.get(&host)?;
    if !rule.allow_query && input.contains('?') {
        return None;
    }

    let parsed_path = url.path().to_ascii_lowercase();
    if policy.blocked_path_substrings.iter().any(|token| {
        let lowered = token.to_ascii_lowercase();
        raw_path.contains(&lowered) || parsed_path.contains(&lowered)
    }) {
        return None;
    }

    if rule.allowed_path_prefixes.is_empty() {
        return Some(url);
    }

    let trusted = rule.allowed_path_prefixes.iter().any(|prefix| {
        let normalized = prefix.to_ascii_lowercase();
        parsed_path.starts_with(&format!("{normalized}/"))
            || (rule.allow_exact_prefix && parsed_path == normalized)
    });
    trusted.then_some(url)
}

#[tauri::command]
pub(crate) async fn open_trusted_release_url(url: String) -> Result<(), String> {
    let target = trusted_release_url(&url).ok_or_else(|| "Untrusted release URL".to_string())?;
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || open_release_in_browser(target))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("The desktop release opener is only available on Windows".to_string())
    }
}

#[cfg(test)]
mod download_progress_tests {
    use super::DownloadProgress;

    #[test]
    fn computes_and_clamps_download_percent_without_overflow() {
        for (downloaded, total, expected) in [
            (0, 100, 0),
            (1, 3, 33),
            (100, 100, 100),
            (110, 100, 100),
            (u64::MAX - 1, u64::MAX, 99),
            (u64::MAX, u64::MAX, 100),
        ] {
            let progress = DownloadProgress {
                downloaded,
                total: Some(total),
                ..Default::default()
            };
            assert_eq!(progress.percent(), Some(expected));
        }
    }

    #[test]
    fn leaves_percent_unknown_without_a_positive_total() {
        for total in [None, Some(0)] {
            let progress = DownloadProgress {
                downloaded: 10,
                total,
                ..Default::default()
            };
            assert_eq!(progress.percent(), None);
        }
    }
}

#[cfg(test)]
mod release_url_tests {
    use super::{normalize_release, release_policy, trusted_release_url};
    use serde::Deserialize;
    use serde_json::Value;

    const VECTORS_JSON: &str = include_str!("../../../shared/release-policy-vectors.json");

    #[derive(Deserialize)]
    struct ManifestVector {
        name: String,
        input: Value,
        expected: Value,
    }

    #[derive(Deserialize)]
    struct PolicyVectors {
        trusted_urls: Vec<String>,
        rejected_urls: Vec<String>,
        manifest_normalization: Vec<ManifestVector>,
    }

    #[test]
    fn accepts_public_dailyos_release_hosts() {
        for url in [
            "https://github.com/jzhoucdt/folven-day/releases/latest",
            "https://github.com/jzhoucdt/folven-day/releases/download/v1.0.0/FolvenDay-v1.0.0-windows-x64-setup.exe",
            "https://github.com/jzhoucdt/DailyOS/releases/latest",
            "https://github.com/jzhoucdt/DailyOS/releases/download/v1.0/DailyOS.msi",
            "https://objects.githubusercontent.com/releases/download/file?token=public",
            "https://release-assets.githubusercontent.com/releases/file?token=public",
            "https://dl.jzhou.zj.cn/dailyos/latest.json",
            "https://dl.jzhou.zj.cn/dailyos/windows/latest.json",
            "https://dl.folven.cn/folven-day/latest.json",
            "https://dl.folven.cn/folven-day/windows/latest.json",
            "https://dl.folven.cn/dailyos/latest.json",
            "https://dl.folven.cn/dailyos/windows/latest.json",
        ] {
            assert!(trusted_release_url(url).is_some(), "{url}");
        }
    }

    #[test]
    fn rejects_untrusted_release_urls() {
        for url in [
            "https://github.com/other/folven-day/releases",
            "https://github.com/other/DailyOS/releases",
            "https://github.com/jzhoucdt/other/releases",
            "https://github.com.untrusted.example/jzhoucdt/DailyOS/releases",
            "http://github.com/jzhoucdt/DailyOS/releases",
            "https://user@github.com/jzhoucdt/DailyOS/releases",
            "https://github.com:444/jzhoucdt/DailyOS/releases",
            "https://github.com/jzhoucdt/DailyOS/releases/../archive",
            "https://github.com/jzhoucdt/DailyOS/releases/tag%2fother",
            "https://untrusted.example/releases",
            "https://dl.jzhou.zj.cn/other/latest.json",
            "https://dl.jzhou.zj.cn/dailyos/%2e%2e/other.json",
            "http://dl.jzhou.zj.cn/dailyos/latest.json",
            "https://dl.folven.cn/other/latest.json",
            "https://dl.folven.cn/folven-day/%2e%2e/other.json",
            "http://dl.folven.cn/folven-day/latest.json",
        ] {
            assert!(trusted_release_url(url).is_none(), "{url}");
        }
    }

    #[test]
    fn extracts_min_server_version_from_release_manifests() {
        let tauri = serde_json::json!({
            "version": "0.3.0",
            "min_server_version": "0.2.9",
            "platforms": { "windows-x86_64": { "url": "https://dl.jzhou.zj.cn/dailyos/app.exe", "signature": "sig" } }
        });
        assert_eq!(
            normalize_release(tauri).unwrap()["min_server_version"],
            "0.2.9"
        );
        let flat = serde_json::json!({
            "version": "0.3.0",
            "url": "https://dl.jzhou.zj.cn/dailyos/app.exe",
            "signature": "sig",
            "minServerVersion": "0.2.9"
        });
        assert_eq!(
            normalize_release(flat).unwrap()["min_server_version"],
            "0.2.9"
        );
    }

    #[test]
    fn passes_all_shared_trusted_and_rejected_url_vectors() {
        let vectors: PolicyVectors = serde_json::from_str(VECTORS_JSON).unwrap();
        for url in &vectors.trusted_urls {
            assert!(
                trusted_release_url(url).is_some(),
                "expected trusted URL vector to be accepted: {url}"
            );
        }
        for url in &vectors.rejected_urls {
            assert!(
                trusted_release_url(url).is_none(),
                "expected rejected URL vector to be blocked: {url}"
            );
        }
    }

    #[test]
    fn passes_all_shared_manifest_normalization_vectors() {
        let vectors: PolicyVectors = serde_json::from_str(VECTORS_JSON).unwrap();
        for case in vectors.manifest_normalization {
            let normalized = normalize_release(case.input)
                .unwrap_or_else(|err| panic!("manifest vector '{}' failed: {err}", case.name));
            for (key, expected_val) in case.expected.as_object().unwrap() {
                assert_eq!(
                    normalized.get(key),
                    Some(expected_val),
                    "manifest vector '{}' mismatch on field '{}'",
                    case.name,
                    key
                );
            }
        }
    }

    #[test]
    fn policy_contains_all_five_official_hosts() {
        let hosts = &release_policy().trusted_hosts;
        for host in [
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "dl.jzhou.zj.cn",
            "dl.folven.cn",
        ] {
            assert!(hosts.contains_key(host), "missing host {host}");
        }
    }
}

#[cfg(test)]
mod updater_config_tests {
    use super::release_policy;
    use serde_json::Value;

    #[test]
    fn updater_configuration_uses_nsis_and_ordered_endpoints() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["bundle"]["targets"], serde_json::json!(["nsis"]));
        assert_eq!(
            config["bundle"]["windows"]["nsis"]["installMode"],
            "currentUser"
        );
        assert_eq!(
            config["plugins"]["updater"]["windows"]["installMode"],
            "quiet"
        );
        let endpoints = config["plugins"]["updater"]["endpoints"]
            .as_array()
            .unwrap();
        assert_eq!(endpoints[0], "https://dl.jzhou.zj.cn/dailyos/latest.json");
        assert_eq!(
            endpoints[1],
            "https://github.com/jzhoucdt/folven-day/releases/latest/download/latest.json"
        );
        assert_eq!(endpoints[2], "https://dl.folven.cn/folven-day/latest.json");
        assert_eq!(
            release_policy().desktop_update_endpoints,
            [
                "https://dl.jzhou.zj.cn/dailyos/latest.json",
                "https://github.com/jzhoucdt/folven-day/releases/latest/download/latest.json",
                "https://dl.folven.cn/folven-day/latest.json",
            ]
        );
    }

    #[test]
    fn updater_configuration_uses_nsis_and_canonical_ordered_endpoints() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["bundle"]["targets"], serde_json::json!(["nsis"]));
        assert_eq!(
            config["bundle"]["windows"]["nsis"]["installMode"],
            "currentUser"
        );
        assert_eq!(
            config["plugins"]["updater"]["windows"]["installMode"],
            "quiet"
        );
        let endpoints: Vec<String> = config["plugins"]["updater"]["endpoints"]
            .as_array()
            .unwrap()
            .iter()
            .map(|value| value.as_str().unwrap().to_string())
            .collect();
        assert_eq!(endpoints, release_policy().desktop_update_endpoints);
    }
}

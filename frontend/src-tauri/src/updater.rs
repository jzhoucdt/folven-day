use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_updater::{Update, UpdaterExt};
use url::Url;

use crate::tray::{desktop_is_zh, desktop_text};

pub(crate) const DEFAULT_UPDATE_ENDPOINTS: [&str; 3] = [
    "https://dl.jzhou.zj.cn/dailyos/latest.json",
    "https://github.com/jzhoucdt/folven-day/releases/latest/download/latest.json",
    "https://dl.folven.cn/folven-day/latest.json",
];

fn configured_update_endpoints() -> Result<Vec<Url>, String> {
    if let Ok(endpoint) = std::env::var("DAILYOS_UPDATER_ENDPOINT") {
        if let Ok(parsed) = Url::parse(&endpoint) {
            if parsed.scheme() == "https" {
                return Ok(vec![parsed]);
            }
        }
    }
    DEFAULT_UPDATE_ENDPOINTS.iter().map(|endpoint| Url::parse(endpoint).map_err(|error| error.to_string())).collect()
}

fn normalize_release(mut release: serde_json::Value) -> Result<serde_json::Value, String> {
    let object = release.as_object_mut().ok_or_else(|| "Update service returned invalid release metadata".to_string())?;
    if object.contains_key("platforms") {
        if !object.contains_key("min_server_version") {
            if let Some(value) = object.remove("minServerVersion") { object.insert("min_server_version".to_string(), value); }
        }
        return Ok(release);
    }
    let version = object.remove("version").or_else(|| object.remove("version_name")).and_then(|value| value.as_str().map(str::to_owned)).ok_or_else(|| "Update metadata is missing a version".to_string())?;
    let download_url = object.remove("url").or_else(|| object.remove("download_url")).and_then(|value| value.as_str().map(str::to_owned)).ok_or_else(|| "Update metadata is missing a package URL".to_string())?;
    let signature = object.get("signature").and_then(|value| value.as_str()).filter(|value| !value.trim().is_empty()).ok_or_else(|| "Update metadata is missing a package signature".to_string())?.to_owned();
    let notes = object.remove("notes").or_else(|| object.remove("changelog")).unwrap_or(serde_json::Value::Null);
    let pub_date = object.remove("pub_date").or_else(|| object.remove("created_at")).unwrap_or(serde_json::Value::Null);
    let min_server_version = object.remove("min_server_version").or_else(|| object.remove("minServerVersion")).unwrap_or(serde_json::Value::Null);
    Url::parse(&download_url).map_err(|error| error.to_string())?.scheme().eq("https").then_some(()).ok_or_else(|| "Update package URL must use HTTPS".to_string())?;
    Ok(serde_json::json!({"version": version, "url": download_url, "signature": signature, "notes": notes, "pub_date": pub_date, "min_server_version": min_server_version}))
}

#[derive(Clone, Serialize)]
pub(crate) struct DesktopUpdateMeta { version: String, notes: String, pub_date: String, min_server_version: Option<String>, endpoint: String }

#[derive(Clone, Serialize)]
pub(crate) struct DesktopUpdateReady { version: String, notes: String, pub_date: String, min_server_version: Option<String>, ready: bool }

pub(crate) struct StagedUpdate { update: Update, bytes: Vec<u8>, meta: DesktopUpdateMeta }
pub(crate) type PendingDesktopUpdate = Mutex<Option<StagedUpdate>>;

fn release_metadata(raw: &serde_json::Value, update: &Update, endpoint: &Url) -> DesktopUpdateMeta {
    let string_field = |names: &[&str]| names.iter().find_map(|name| raw.get(*name).and_then(|value| value.as_str()).map(str::to_owned));
    DesktopUpdateMeta {
        version: update.version.clone(),
        notes: string_field(&["notes", "changelog"]).unwrap_or_default(),
        pub_date: string_field(&["pub_date", "pubDate", "created_at"]).unwrap_or_default(),
        min_server_version: string_field(&["min_server_version", "minServerVersion"]),
        endpoint: endpoint.to_string(),
    }
}

async fn fetch_update(app: &AppHandle) -> Result<Option<(Update, DesktopUpdateMeta)>, String> {
    let endpoints = configured_update_endpoints()?;
    let client = reqwest::Client::new();
    let mut last_error = None;
    for endpoint in endpoints {
        let response = match client.get(endpoint.clone()).send().await { Ok(response) => response, Err(error) => { last_error = Some(format!("Unable to connect to update service: {error}")); continue; } };
        if response.status() == reqwest::StatusCode::NO_CONTENT || response.status() == reqwest::StatusCode::NOT_FOUND || !response.status().is_success() { last_error = Some(format!("Update service returned status {}", response.status())); continue; }
        let release = match response.json::<serde_json::Value>().await { Ok(release) => release, Err(error) => { last_error = Some(format!("Unable to read update metadata: {error}")); continue; } };
        let manifest = match normalize_release(release.clone()) { Ok(manifest) => manifest, Err(error) => { last_error = Some(error); continue; } };
        let updater = match app.updater_builder().endpoints(vec![endpoint.clone()]) { Ok(builder) => match builder.build() { Ok(updater) => updater, Err(error) => { last_error = Some(error.to_string()); continue; } }, Err(error) => { last_error = Some(error.to_string()); continue; } };
        match updater.restore_update(manifest) { Ok(Some(update)) => { let meta = release_metadata(&release, &update, &endpoint); return Ok(Some((update, meta))); }, Ok(None) => return Ok(None), Err(error) => last_error = Some(error.to_string()) }
    }
    match last_error { Some(error) => Err(error), None => Ok(None) }
}

#[tauri::command]
pub(crate) async fn check_desktop_update(app: AppHandle) -> Result<Option<DesktopUpdateMeta>, String> {
    // Development builds keep a placeholder public key. Treat updater restoration failures as
    // an unavailable update so a background check never crashes or surfaces a native dialog.
    match fetch_update(&app).await {
        Ok(update) => Ok(update.map(|(_, meta)| meta)),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub(crate) async fn predownload_desktop_update(app: AppHandle) -> Result<DesktopUpdateReady, String> {
    let (update, meta) = fetch_update(&app).await?.ok_or_else(|| "No desktop update is available".to_string())?;
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|error| format!("Unable to download update: {error}"))?;
    let ready = DesktopUpdateReady { version: meta.version.clone(), notes: meta.notes.clone(), pub_date: meta.pub_date.clone(), min_server_version: meta.min_server_version.clone(), ready: true };
    let pending = app.try_state::<PendingDesktopUpdate>().ok_or_else(|| "Pending update state is unavailable".to_string())?;
    *pending.lock().map_err(|_| "Pending update state is unavailable".to_string())? = Some(StagedUpdate { update, bytes, meta });
    Ok(ready)
}

#[tauri::command]
pub(crate) fn install_predownloaded_update(app: AppHandle) -> Result<(), String> {
    let pending = app.try_state::<PendingDesktopUpdate>().ok_or_else(|| "Pending update state is unavailable".to_string())?;
    let staged = pending.lock().map_err(|_| "Pending update state is unavailable".to_string())?.take().ok_or_else(|| "No predownloaded update is ready".to_string())?;
    let StagedUpdate { update, bytes, meta: _meta } = staged;
    update.install(bytes).map_err(|error| format!("Unable to install update: {error}"))?;
    app.restart();
}

#[tauri::command]
pub(crate) async fn check_for_updates(app: AppHandle, silent: Option<bool>) -> Result<Option<String>, String> {
    let is_zh = desktop_is_zh(&app);
    let ok = desktop_text(is_zh, "确定", "OK").to_string();
    let Some((update, _meta)) = fetch_update(&app).await? else {
        if silent.unwrap_or_default() {
            return Ok(None);
        }
        let _ = app
            .dialog()
            .message(desktop_text(is_zh, "DailyOS 已是最新版本。", "DailyOS is up to date."))
            .title(desktop_text(is_zh, "检查更新", "Check for Updates"))
            .buttons(MessageDialogButtons::OkCustom(ok))
            .blocking_show();
        return Ok(None);
    };

    let version = update.version.clone();
    let message = if is_zh {
        format!("发现 DailyOS {version}。现在下载并安装更新吗？")
    } else {
        format!("DailyOS {version} is available. Download and install it now?")
    };
    let should_install = app
        .dialog()
        .message(message)
        .title(desktop_text(is_zh, "DailyOS 更新", "DailyOS Update"))
        .buttons(MessageDialogButtons::OkCancelCustom(ok, desktop_text(is_zh, "取消", "Cancel").to_string()))
        .blocking_show();
    if !should_install {
        return Ok(Some(version));
    }

    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|error| format!("无法安装更新: {error}"))?;
    Ok(Some(version))
}

fn trusted_release_url(input: &str) -> Option<Url> {
    let url = Url::parse(input).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
        || url.fragment().is_some()
        || input.chars().any(|character| character == '\\' || character.is_control() || character.is_whitespace())
    {
        return None;
    }

    let host = url.host_str()?.to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    if host == "github.com" && url.query().is_some() {
        return None;
    }
    if path.contains("%2f") || path.contains("%5c") || path.contains("%2e") {
        return None;
    }
    let trusted = match host.as_str() {
        "github.com" => path == "/jzhoucdt/folven-day/releases"
            || path.starts_with("/jzhoucdt/folven-day/releases/")
            || path == "/jzhoucdt/dailyos/releases"
            || path.starts_with("/jzhoucdt/dailyos/releases/"),
        "dl.jzhou.zj.cn" => path == "/dailyos/latest.json"
            || (path.starts_with("/dailyos/") && !path.contains("..")),
        "dl.folven.cn" => path == "/folven-day/latest.json"
            || path == "/dailyos/latest.json"
            || ((path.starts_with("/folven-day/") || path.starts_with("/dailyos/")) && !path.contains("..")),
        "objects.githubusercontent.com" | "release-assets.githubusercontent.com" => true,
        _ => false,
    };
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

fn trusted_external_action_url(input: &str, server_base_url: Option<&str>) -> Option<Url> {
    if input.trim().is_empty() || input.chars().any(|character| character.is_whitespace() || character.is_control() || character == '\\') {
        return None;
    }
    let target = Url::parse(input).ok()?;
    if !target.username().is_empty() || target.password().is_some() {
        return None;
    }
    let raw_host = target.host_str()?.to_ascii_lowercase();
    let host = raw_host.trim_end_matches('.').to_string();
    let local_http = target.scheme() == "http" && (raw_host == "localhost" || raw_host == "127.0.0.1");
    if target.scheme() != "https" && !local_http {
        return None;
    }

    let same_server_root = server_base_url.and_then(|input| Url::parse(input).ok()).filter(|server| {
        server.scheme() == "http" || server.scheme() == "https"
    }).and_then(|server| {
        let server_host = server.host_str()?.trim_end_matches('.').to_ascii_lowercase();
        let target_root = registrable_domain(&host);
        let server_root = registrable_domain(&server_host);
        Some(host == server_host || target_root.is_some() && target_root == server_root)
    }).unwrap_or(false);
    let trusted_folven = host == "folven.cn" || host.ends_with(".folven.cn");
    let path = target.path().to_ascii_lowercase();
    let trusted_github = host == "github.com"
        && !path.contains("%2f") && !path.contains("%5c") && !path.contains("%2e") && !path.contains("..")
        && (path == "/jzhoucdt/folven-day" || path.starts_with("/jzhoucdt/folven-day/"));
    (same_server_root || trusted_folven || trusted_github).then_some(target)
}

fn registrable_domain(host: &str) -> Option<String> {
    if host.is_empty() || host.starts_with('[') || host.parse::<std::net::IpAddr>().is_ok() {
        return None;
    }
    let normalized_host = host.trim_end_matches('.').to_ascii_lowercase();
    let labels: Vec<&str> = normalized_host.split('.').collect();
    if labels.len() < 2 || labels.iter().any(|label| label.is_empty() || label.len() > 63
        || !label.as_bytes().iter().all(|character| character.is_ascii_alphanumeric() || *character == b'-')
        || label.starts_with('-') || label.ends_with('-')) {
        return None;
    }
    let suffix = format!("{}.{}", labels[labels.len() - 2], labels[labels.len() - 1]);
    const MULTI_PART: &[&str] = &[
        "com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn", "mil.cn", "zj.cn", "bj.cn", "sh.cn", "tj.cn", "cq.cn",
        "he.cn", "sx.cn", "nm.cn", "ln.cn", "jl.cn", "hl.cn", "js.cn", "ah.cn", "fj.cn", "jx.cn", "sd.cn", "ha.cn",
        "hb.cn", "hn.cn", "gd.cn", "gx.cn", "hi.cn", "sc.cn", "gz.cn", "yn.cn", "xz.cn", "sn.cn", "gs.cn", "qh.cn",
        "nx.cn", "xj.cn", "tw.cn", "hk.cn", "mo.cn", "co.uk", "org.uk", "ac.uk", "gov.uk", "me.uk", "net.uk",
        "co.jp", "ne.jp", "or.jp", "go.jp", "ac.jp", "ed.jp", "com.au", "net.au", "org.au", "edu.au", "gov.au",
        "com.hk", "edu.hk", "gov.hk", "org.hk", "net.hk", "com.tw", "org.tw", "edu.tw", "gov.tw", "net.tw",
        "com.sg", "org.sg", "edu.sg", "gov.sg", "co.kr", "or.kr", "go.kr", "ac.kr", "com.br", "org.br", "co.nz",
        "co.in", "com.mx", "com.my", "co.za", "com.tr", "eu.org",
    ];
    if MULTI_PART.contains(&suffix.as_str()) {
        return (labels.len() >= 3).then(|| labels[labels.len() - 3..].join("."));
    }
    Some(labels[labels.len() - 2..].join("."))
}

#[tauri::command(async)]
pub(crate) async fn open_external_action_url(url: String, server_base_url: Option<String>) -> Result<(), String> {
    let target = trusted_external_action_url(&url, server_base_url.as_deref())
        .ok_or_else(|| "Untrusted external action URL".to_string())?;
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || open_release_in_browser(target))
            .await
            .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = target;
        Err("The desktop external opener is only available on Windows".to_string())
    }
}

#[cfg(windows)]
fn open_release_in_browser(target: Url) -> Result<(), String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};

    let address: Vec<u16> = target.as_str().encode_utf16().chain([0]).collect();
    let result = unsafe {
        ShellExecuteW(null_mut(), windows_sys::w!("open"), address.as_ptr(), null(), null(), SW_SHOWNORMAL)
    } as isize;
    if result <= 32 {
        return Err(format!("Could not open the release in the system browser ({result})"));
    }
    Ok(())
}

#[cfg(test)]
mod external_action_url_tests {
    use super::trusted_external_action_url;

    #[test]
    fn validates_server_root_and_public_suffixes() {
        assert!(trusted_external_action_url("https://billing.example.zj.cn/upgrade", Some("https://daily.example.zj.cn")).is_some());
        assert!(trusted_external_action_url("https://example.zj.cn/pay", Some("https://daily.example.zj.cn")).is_some());
        assert!(trusted_external_action_url("https://evil.zj.cn/upgrade", Some("https://daily.example.zj.cn")).is_none());
        assert!(trusted_external_action_url("https://folven.cn/pricing", None).is_some());
    }

    #[test]
    fn rejects_unsafe_schemes_and_non_local_http() {
        assert!(trusted_external_action_url("javascript:alert(1)", Some("https://daily.example.zj.cn")).is_none());
        assert!(trusted_external_action_url("http://daily.example.zj.cn/upgrade", Some("https://daily.example.zj.cn")).is_none());
    }
}

#[cfg(test)]
mod release_url_tests {
    use super::{normalize_release, trusted_release_url};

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
        assert_eq!(normalize_release(tauri).unwrap()["min_server_version"], "0.2.9");
        let flat = serde_json::json!({
            "version": "0.3.0",
            "url": "https://dl.jzhou.zj.cn/dailyos/app.exe",
            "signature": "sig",
            "minServerVersion": "0.2.9"
        });
        assert_eq!(normalize_release(flat).unwrap()["min_server_version"], "0.2.9");
    }
}

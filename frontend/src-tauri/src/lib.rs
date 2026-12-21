mod reminders;
mod tray;
mod updater;
mod widget;

use std::sync::{atomic::AtomicBool, Mutex};

use tauri::Manager;

pub(crate) const MAIN_LABEL: &str = "main";

#[cfg(windows)]
struct StartupLock(windows_sys::Win32::Foundation::HANDLE);

#[cfg(windows)]
impl StartupLock {
    fn acquire(identifier: &str) -> std::io::Result<Self> {
        use windows_sys::Win32::{
            Foundation::{CloseHandle, WAIT_ABANDONED, WAIT_OBJECT_0},
            System::Threading::{CreateMutexW, WaitForSingleObject, INFINITE},
        };

        let name: Vec<u16> = format!("{identifier}-startup")
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        // The single-instance plugin creates its activation window after claiming its mutex.
        // Serialize startup until that window exists so a simultaneous launch cannot miss it.
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        if handle.is_null() {
            return Err(std::io::Error::last_os_error());
        }
        if matches!(
            unsafe { WaitForSingleObject(handle, INFINITE) },
            WAIT_OBJECT_0 | WAIT_ABANDONED
        ) {
            return Ok(Self(handle));
        }
        let error = std::io::Error::last_os_error();
        unsafe { CloseHandle(handle) };
        Err(error)
    }
}

#[cfg(windows)]
impl Drop for StartupLock {
    fn drop(&mut self) {
        use windows_sys::Win32::{Foundation::CloseHandle, System::Threading::ReleaseMutex};

        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(windows)]
    let startup_lock = StartupLock::acquire(&context.config().identifier)
        .expect("could not serialize DailyOS startup");

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        // Return from the synchronous Windows activation message before showing the window.
        let app = app.clone();
        tauri::async_runtime::spawn(async move { tray::restore_main_window(&app) });
    }));

    let app = builder
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            widget::toggle_desktop_widget,
            widget::get_desktop_widget,
            widget::notify_desktop_widget,
            tray::get_launch_at_login,
            tray::set_launch_at_login,
            widget::set_widget_opacity,
            widget::set_widget_pinned,
            widget::get_widget_pinned,
            tray::show_main_window,
            tray::set_desktop_locale,
            reminders::show_native_notification,
            reminders::show_task_reminder,
            tray::get_main_window_state,
            reminders::show_desktop_reminder_card,
            reminders::dismiss_desktop_reminder_card,
            reminders::get_reminder_card_geometry,
            reminders::set_reminder_window_height,
            reminders::list_desktop_reminder_cards,
            reminders::reminder_card_action,
            updater::check_desktop_update,
            updater::predownload_desktop_update,
            updater::install_predownloaded_update,
            updater::check_for_updates,
            updater::open_trusted_release_url,
            updater::open_external_action_url
        ])
        .setup(|app| {
            app.manage(Mutex::new(widget::load_state(app.handle())));
            app.manage(Mutex::<reminders::ReminderStack>::default());
            app.manage(updater::PendingDesktopUpdate::new(None));
            app.manage(tray::DesktopLocale(AtomicBool::new(false)));
            tray::build_tray(app.handle())?;
            tray::install_window_handlers(app.handle());
            reminders::install_task_reminder_actions(app.handle())?;
            Ok(())
        })
        .build(context)
        .expect("DailyOS desktop shell failed to start");
    #[cfg(windows)]
    drop(startup_lock);
    app.run(|_, _| {});
}

#[cfg(test)]
mod csp_config_tests {
    use serde_json::Value;

    #[test]
    fn desktop_shell_uses_restricted_csp_without_global_tauri() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["app"]["withGlobalTauri"], false);
        let csp = config["app"]["security"]["csp"].as_str().unwrap();
        let script_src = csp.split(';').find(|part| part.trim().starts_with("script-src ")).unwrap();
        assert!(!script_src.contains("'unsafe-inline'"));
        assert!(script_src.contains("alicdn.com"));
        assert!(!csp.contains("https:;") && !csp.contains("http:;"));
    }

    #[test]
    fn updater_configuration_uses_nsis_and_ordered_endpoints() {
        let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["bundle"]["targets"], serde_json::json!(["nsis"]));
        assert_eq!(config["bundle"]["windows"]["nsis"]["installMode"], "currentUser");
        assert_eq!(config["plugins"]["updater"]["windows"]["installMode"], "passive");
        let endpoints = config["plugins"]["updater"]["endpoints"].as_array().unwrap();
        assert_eq!(endpoints[0], "https://dl.jzhou.zj.cn/dailyos/latest.json");
        assert_eq!(endpoints[1], "https://github.com/jzhoucdt/folven-day/releases/latest/download/latest.json");
        assert_eq!(endpoints[2], "https://dl.folven.cn/folven-day/latest.json");
        assert_eq!(crate::updater::DEFAULT_UPDATE_ENDPOINTS, [
            "https://dl.jzhou.zj.cn/dailyos/latest.json",
            "https://github.com/jzhoucdt/folven-day/releases/latest/download/latest.json",
            "https://dl.folven.cn/folven-day/latest.json",
        ]);
    }
}

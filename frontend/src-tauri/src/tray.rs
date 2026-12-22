use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Runtime, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as AutostartExt;

use crate::{
    reminders::REMINDER_LABEL,
    updater::check_desktop_update,
    widget::{install_widget_window_handlers, toggle_widget, WIDGET_LABEL},
    MAIN_LABEL,
};

pub(crate) struct DesktopLocale(pub(crate) AtomicBool);

pub(crate) fn desktop_is_zh<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<DesktopLocale>().0.load(Ordering::Relaxed)
}

pub(crate) fn desktop_text(is_zh: bool, zh: &'static str, en: &'static str) -> &'static str {
    if is_zh { zh } else { en }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct MainWindowState {
    minimized: bool,
    focused: bool,
    visible: bool,
}

#[tauri::command(async)]
pub(crate) fn set_desktop_locale(app: AppHandle, locale: String) -> Result<(), String> {
    let is_zh = locale == "zh-CN";
    app.state::<DesktopLocale>().0.store(is_zh, Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id("dailyos-tray") {
        let menu = desktop_tray_menu(&app, is_zh).map_err(|error| error.to_string())?;
        tray.set_menu(Some(menu)).map_err(|error| error.to_string())?;
    }
    for (label, title) in [
        (MAIN_LABEL, desktop_text(is_zh, "行板 · Folven Day", "Folven Day")),
        (WIDGET_LABEL, desktop_text(is_zh, "行板 · Folven Day 桌面小组件", "Folven Day Desktop Widget")),
        (REMINDER_LABEL, desktop_text(is_zh, "行板 · Folven Day 提醒", "Folven Day Reminders")),
    ] {
        if let Some(window) = app.get_webview_window(label) {
            window.set_title(title).map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn get_launch_at_login(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if enabled { launcher.enable() } else { launcher.disable() }
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn show_main_window(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "行板 · Folven Day 主窗口不可用".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn get_main_window_state(app: AppHandle) -> Result<MainWindowState, String> {
    let window = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "行板 · Folven Day 主窗口不可用".to_string())?;
    Ok(MainWindowState {
        minimized: window
            .is_minimized()
            .map_err(|error| format!("无法读取主窗口最小化状态：{error}"))?,
        focused: window
            .is_focused()
            .map_err(|error| format!("无法读取主窗口焦点状态：{error}"))?,
        visible: window
            .is_visible()
            .map_err(|error| format!("无法读取主窗口可见状态：{error}"))?,
    })
}

pub(crate) fn restore_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn emit_sleep_toggle<R: Runtime>(app: &AppHandle<R>) {
    let _ = app.emit_to(MAIN_LABEL, "dailyos://toggle-sleep", ());
}

fn quit<R: Runtime>(app: &AppHandle<R>) {
    app.exit(0);
}

fn desktop_tray_menu(app: &AppHandle, is_zh: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let open = MenuItem::with_id(app, "open", desktop_text(is_zh, "打开 行板 · Folven Day", "Open Folven Day"), true, None::<&str>)?;
    let widget = MenuItem::with_id(app, "widget", desktop_text(is_zh, "显示或隐藏桌面小组件", "Show or Hide Desktop Widget"), true, None::<&str>)?;
    let sleep = MenuItem::with_id(app, "sleep", desktop_text(is_zh, "晚安 Sleep 模式", "Toggle Sleep Mode"), true, None::<&str>)?;
    let updates = MenuItem::with_id(app, "updates", desktop_text(is_zh, "检查更新", "Check for Updates"), true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "exit", desktop_text(is_zh, "退出", "Quit"), true, None::<&str>)?;
    Menu::with_items(app, &[&open, &widget, &sleep, &updates, &exit])
}

pub(crate) fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = desktop_tray_menu(app, desktop_is_zh(app))?;
    let icon_bytes = include_bytes!("../../public/icons/dailyos-192.png");
    let icon = tauri::image::Image::from_bytes(icon_bytes)?;
    TrayIconBuilder::with_id("dailyos-tray")
        .icon(icon)
        .tooltip("行板 · Folven Day")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => restore_main_window(app),
            "widget" => toggle_widget(app),
            "sleep" => emit_sleep_toggle(app),
            "updates" => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = check_desktop_update(handle).await {
                        eprintln!("Folven Day update check failed: {error}");
                    }
                });
            }
            "exit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub(crate) fn install_window_handlers<R: Runtime>(app: &AppHandle<R>) {
    if let Some(main) = app.get_webview_window(MAIN_LABEL) {
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        let _ = main.set_decorations(true);

        main.on_window_event({
            let main = main.clone();
            move |event| {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = main.hide();
                }
            }
        });
    }

    install_widget_window_handlers(app);
}

use std::{
    fs,
    io::{self, Read, Write},
    net::{TcpListener, TcpStream},
    path::PathBuf,
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex, MutexGuard},
    thread,
    time::{Duration, Instant},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_notification::{Action, ActionType, NotificationExt};
use url::Url;

mod updater;
use updater::{
    check_desktop_update, install_predownloaded_update, open_trusted_release_url,
    predownload_desktop_update, PendingDesktopUpdate,
};

const WIDGET_LABEL: &str = "desktop-widget";
const MAIN_LABEL: &str = "main";
const REMINDER_LABEL: &str = "desktop-reminder";
const REMINDER_URL: &str = "reminder.html";
const REMINDER_CARD_WIDTH: f64 = 396.0;
// Estimated card height in CSS px before the frontend measures the stack.
const REMINDER_CARD_HEIGHT: f64 = 172.0;
const REMINDER_CARD_GAP: f64 = 12.0;
const REMINDER_PADDING_Y: f64 = 24.0;
const REMINDER_BADGE_HEIGHT: f64 = 24.0;
const REMINDER_MARGIN: f64 = 16.0;
const REMINDER_MAX_CARDS: usize = 3;
const REMINDER_FALLBACK_TASKBAR: f64 = 48.0;
const WIDGET_OPACITY_KEY: &str = "--widget-opacity";

struct DesktopLocale(AtomicBool);

fn desktop_is_zh<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.state::<DesktopLocale>().0.load(Ordering::Relaxed)
}

fn desktop_text(is_zh: bool, zh: &'static str, en: &'static str) -> &'static str {
    if is_zh { zh } else { en }
}

#[tauri::command(async)]
fn set_desktop_locale(app: AppHandle, locale: String) -> Result<(), String> {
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

#[derive(Serialize)]
struct WidgetSettings {
    visible: bool,
    opacity: f64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderCardPayload {
    id: String,
    task_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    entity_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    entity_id: Option<String>,
    title: String,
    body: String,
    due_at: Option<String>,
    timing: Option<ReminderTiming>,
}

#[derive(Default)]
struct ReminderStack {
    cards: Vec<ReminderCardPayload>,
    height_css: Option<f64>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderTiming {
    start_at: String,
    end_at: Option<String>,
    is_all_day: bool,
    timezone: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MainWindowState {
    minimized: bool,
    focused: bool,
    visible: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReminderCardGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
    card_width: f64,
    margin: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
struct DesktopState {
    widget_pinned: bool,
    widget_opacity: f64,
    widget_position: Option<(i32, i32)>,
    widget_size: Option<(u32, u32)>,
}

impl Default for DesktopState {
    fn default() -> Self {
        Self {
            widget_pinned: false,
            widget_opacity: 0.86,
            widget_position: None,
            widget_size: None,
        }
    }
}

fn state_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let directory = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    Ok(directory.join("desktop-state.json"))
}

fn load_state<R: Runtime>(app: &AppHandle<R>) -> DesktopState {
    if let Some(state) = app.try_state::<Mutex<DesktopState>>() {
        return state.lock().map(|state| state.clone()).unwrap_or_default();
    }
    state_path(app)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|contents| serde_json::from_slice(&contents).ok())
        .unwrap_or_default()
}

fn save_state<R: Runtime>(app: &AppHandle<R>, state: &DesktopState) -> Result<(), String> {
    let path = state_path(app)?;
    let contents = serde_json::to_vec_pretty(state).map_err(|error| error.to_string())?;
    fs::write(path, contents).map_err(|error| error.to_string())
}

fn update_saved_state<R: Runtime>(
    app: &AppHandle<R>,
    update: impl FnOnce(&mut DesktopState),
) -> Result<DesktopState, String> {
    let managed_state = app
        .try_state::<Mutex<DesktopState>>()
        .ok_or_else(|| "桌面状态尚未初始化".to_string())?;
    let mut state = managed_state
        .lock()
        .map_err(|_| "桌面状态不可用".to_string())?;
    update(&mut state);
    save_state(app, &state)?;
    Ok(state.clone())
}

fn widget_window<R: Runtime>(app: &AppHandle<R>) -> Result<WebviewWindow<R>, String> {
    app.get_webview_window(WIDGET_LABEL)
        .ok_or_else(|| "桌面小组件窗口不可用".to_string())
}

fn apply_opacity<R: Runtime>(window: &WebviewWindow<R>, opacity: f64) -> Result<(), String> {
    let opacity = opacity.clamp(0.35, 1.0);
    let script = format!(
        "document.documentElement.style.setProperty('{}', '{}')",
        WIDGET_OPACITY_KEY, opacity
    );
    window.eval(&script).map_err(|error| error.to_string())
}

fn restore_widget_state<R: Runtime>(app: &AppHandle<R>) {
    let state = load_state(app);
    let Ok(window) = widget_window(app) else {
        return;
    };

    if let Some((x, y)) = state.widget_position {
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    }
    if let Some((width, height)) = state.widget_size {
        let width = width.max(300);
        let height = height.max(360);
        let _ = window.set_size(tauri::PhysicalSize::new(width, height));
    }
    let _ = apply_opacity(&window, state.widget_opacity);
    let _ = window.set_always_on_bottom(!state.widget_pinned);
    let _ = window.set_always_on_top(state.widget_pinned);
}

fn save_widget_geometry<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let Ok(position) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.inner_size() else {
        return;
    };
    let _ = update_saved_state(app, |state| {
        state.widget_position = Some((position.x, position.y));
        state.widget_size = Some((size.width, size.height));
    });
}

#[tauri::command]
fn toggle_desktop_widget(app: AppHandle) -> Result<bool, String> {
    let window = widget_window(&app)?;
    if window.is_visible().map_err(|error| error.to_string())? {
        window.hide().map_err(|error| error.to_string())?;
        Ok(false)
    } else {
        window.show().map_err(|error| error.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn get_desktop_widget(app: AppHandle) -> Result<WidgetSettings, String> {
    let visible = widget_window(&app)?.is_visible().map_err(|error| error.to_string())?;
    Ok(WidgetSettings { visible, opacity: load_state(&app).widget_opacity })
}

#[tauri::command]
fn notify_desktop_widget(app: AppHandle, focus_status: String) -> Result<(), String> {
    widget_window(&app)?
        .emit("dailyos://widget-update", focus_status)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn get_launch_at_login(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if enabled { launcher.enable() } else { launcher.disable() }
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn set_widget_opacity(app: AppHandle, opacity: f64) -> Result<(), String> {
    if !opacity.is_finite() {
        return Err("透明度必须是有限数值".to_string());
    }
    let opacity = opacity.clamp(0.35, 1.0);
    let window = widget_window(&app)?;
    apply_opacity(&window, opacity)?;
    update_saved_state(&app, |state| state.widget_opacity = opacity)?;
    window.emit("dailyos://widget-opacity", opacity).map_err(|error| error.to_string())
}

#[tauri::command]
fn set_widget_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
    let window = widget_window(&app)?;
    window
        .set_always_on_bottom(!pinned)
        .map_err(|error| error.to_string())?;
    window
        .set_always_on_top(pinned)
        .map_err(|error| error.to_string())?;
    update_saved_state(&app, |state| state.widget_pinned = pinned)?;
    Ok(())
}

#[tauri::command]
fn get_widget_pinned(app: AppHandle) -> bool {
    load_state(&app).widget_pinned
}

#[tauri::command]
fn show_main_window(app: AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(MAIN_LABEL)
        .ok_or_else(|| "行板 · Folven Day 主窗口不可用".to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
fn show_native_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn show_task_reminder(
    app: AppHandle,
    task_id: String,
    title: String,
    body: String,
    entity_type: Option<String>,
    entity_id: Option<String>,
) -> Result<(), String> {
    let resolved_type = entity_type.unwrap_or_else(|| "task".to_string());
    let resolved_id = entity_id.unwrap_or_else(|| task_id.clone());
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .extra("taskId", task_id)
        .extra("entityType", resolved_type)
        .extra("entityId", resolved_id)
        .action_type_id(desktop_text(desktop_is_zh(&app), "task-reminder-zh", "task-reminder-en"))
        .show()
        .map_err(|error| error.to_string())
}

fn select_reminder_monitor<T>(
    primary: impl FnOnce() -> Option<T>,
    main_current: impl FnOnce() -> Option<T>,
    first_available: impl FnOnce() -> Option<T>,
) -> Option<T> {
    primary().or_else(main_current).or_else(first_available)
}

fn reminder_monitor<R: Runtime>(app: &AppHandle<R>) -> Option<Monitor> {
    select_reminder_monitor(
        || app.primary_monitor().ok().flatten(),
        || {
            app.get_webview_window(MAIN_LABEL)
                .and_then(|window| window.current_monitor().ok().flatten())
        },
        || app.available_monitors().ok().and_then(|monitors| monitors.into_iter().next()),
    )
}

/// Synthetic work-area rectangle in physical pixels; keeps the geometry math testable without a live Monitor.
#[derive(Debug, Clone, Copy)]
struct ReminderWorkArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    reserve_fallback_taskbar: bool,
}

/// CSS-px window height for `visible` cards plus an optional overflow badge row.
fn reminder_window_height_css(visible: usize, overflow: bool) -> f64 {
    let cards = visible.clamp(1, REMINDER_MAX_CARDS);
    let gaps = cards.saturating_sub(1) as f64 * REMINDER_CARD_GAP;
    let badge = if overflow { REMINDER_BADGE_HEIGHT + REMINDER_CARD_GAP } else { 0.0 };
    REMINDER_PADDING_Y * 2.0 + cards as f64 * REMINDER_CARD_HEIGHT + gaps + badge
}

fn reminder_expected_height_css(card_count: usize) -> f64 {
    let visible = card_count.clamp(1, REMINDER_MAX_CARDS);
    let overflow = card_count > REMINDER_MAX_CARDS;
    reminder_window_height_css(visible, overflow)
}

fn reminder_work_area(monitor: &Monitor) -> ReminderWorkArea {
    let work_area = monitor.work_area();
    let reserve_fallback_taskbar = work_area.size.width == 0 || work_area.size.height == 0;
    let (position, size) = if reserve_fallback_taskbar {
        (monitor.position(), monitor.size())
    } else {
        (&work_area.position, &work_area.size)
    };
    ReminderWorkArea {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        reserve_fallback_taskbar,
    }
}

/// Anchor a `width_css × height_css` window to the bottom-right of the work area; returns physical position/size.
fn reminder_rect(
    work: &ReminderWorkArea,
    scale: f64,
    width_css: f64,
    height_css: f64,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>) {
    let margin = (REMINDER_MARGIN * scale).round() as u32;
    let work_height = if work.reserve_fallback_taskbar {
        work.height
            .saturating_sub((REMINDER_FALLBACK_TASKBAR * scale).round() as u32)
    } else {
        work.height
    };
    let max_height = work_height.saturating_sub(margin.saturating_mul(2)).max(1);
    let size = PhysicalSize::new(
        (width_css * scale).round() as u32,
        ((height_css * scale).ceil() as u32).clamp(1, max_height),
    );
    let margin = i64::from(margin);
    let position = PhysicalPosition::new(
        (i64::from(work.x) + i64::from(work.width) - i64::from(size.width) - margin) as i32,
        (i64::from(work.y) + i64::from(work_height) - i64::from(size.height) - margin) as i32,
    );
    (position, size)
}

fn apply_reminder_geometry<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    height_css: f64,
) -> Result<(PhysicalPosition<i32>, PhysicalSize<u32>, f64), String> {
    let monitor = reminder_monitor(app).ok_or_else(|| "找不到提醒窗口的显示器".to_string())?;
    let geometry = |monitor: &Monitor| {
        let scale = monitor.scale_factor();
        let (position, size) =
            reminder_rect(&reminder_work_area(monitor), scale, REMINDER_CARD_WIDTH, height_css);
        (position, size, scale)
    };
    let set_size = |size| {
        window.set_size(size).map_err(|error| format!("无法调整提醒窗口尺寸：{error}"))
    };
    let set_position = |position| {
        window.set_position(position).map_err(|error| format!("无法重贴提醒窗口位置：{error}"))
    };

    let (mut position, mut size, mut scale) = geometry(&monitor);
    let same_monitor_and_scale = window.is_visible().unwrap_or(false)
        && window.current_monitor().ok().flatten().is_some_and(|current| {
            current.position() == monitor.position()
                && current.size() == monitor.size()
                && (current.scale_factor() - scale).abs() < 1e-6
        });
    if same_monitor_and_scale && window.inner_size().ok().is_some_and(|cur| size.height <= cur.height) {
        set_size(size)?;
    } else {
        // Move before sizing so a cross-DPI move can apply its suggested rectangle first.
        set_position(position)?;
        set_size(size)?;
        if let Some(updated_monitor) = reminder_monitor(app) {
            let (updated_position, updated_size, updated_scale) = geometry(&updated_monitor);
            if updated_size != size {
                set_size(updated_size)?;
            }
            (position, size, scale) = (updated_position, updated_size, updated_scale);
        }
    }
    set_position(position)?;
    Ok((position, size, scale))
}

fn ensure_reminder_window<R: Runtime>(
    app: &AppHandle<R>,
    card_count: usize,
) -> Result<WebviewWindow<R>, String> {
    let height_css = reminder_expected_height_css(card_count);
    if let Some(window) = app.get_webview_window(REMINDER_LABEL) {
        return Ok(window);
    }

    let window = WebviewWindowBuilder::new(app, REMINDER_LABEL, WebviewUrl::App(REMINDER_URL.into()))
        .title(desktop_text(desktop_is_zh(app), "行板 · Folven Day 提醒", "Folven Day Reminders"))
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(true)
        .inner_size(REMINDER_CARD_WIDTH, height_css)
        .resizable(false)
        .shadow(false)
        .visible(false)
        .build()
        .map_err(|error| format!("无法创建提醒窗口：{error}"))?;

    if let Err(error) = apply_reminder_geometry(app, &window, height_css) {
        let _ = window.destroy();
        return Err(error);
    }

    window.on_window_event({
        let app = app.clone();
        let window = window.clone();
        move |event| {
            if matches!(event, WindowEvent::ScaleFactorChanged { .. }) {
                let app = app.clone();
                let window = window.clone();
                // Monitor queries in card commands can wait for the UI thread while holding
                // the card lock, so the scale event must return before we acquire that lock.
                tauri::async_runtime::spawn_blocking(move || {
                    if let Ok(stack) = reminder_stack(&app) {
                        if stack.cards.is_empty() {
                            return;
                        }
                        let height_css = stack
                            .height_css
                            .unwrap_or_else(|| reminder_expected_height_css(stack.cards.len()));
                        let _ = apply_reminder_geometry(&app, &window, height_css);
                    }
                });
            }
        }
    });
    Ok(window)
}

#[cfg(windows)]
fn show_reminder_window<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    use windows_sys::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{
            SetWindowPos, ShowWindow, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
            SWP_SHOWWINDOW, SW_SHOWNOACTIVATE,
        },
    };

    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let result = target
                .hwnd()
                .map_err(|error| error.to_string())
                .and_then(|hwnd| {
                    let hwnd: HWND = hwnd.0;
                    // Run on the UI thread after queued set_position/set_size calls so the
                    // first visible frame is already anchored, without stealing keyboard focus.
                    unsafe {
                        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                        if SetWindowPos(
                            hwnd,
                            HWND_TOPMOST,
                            0,
                            0,
                            0,
                            0,
                            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
                        ) == 0
                        {
                            return Err(io::Error::last_os_error().to_string());
                        }
                    }
                    Ok(())
                });
            let _ = tx.send(result);
        })
        .map_err(|error| error.to_string())?;
    rx.recv().map_err(|error| error.to_string())?
}

#[cfg(not(windows))]
fn show_reminder_window<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    window.show().map_err(|error| error.to_string())
}

#[cfg(windows)]
fn hide_reminder_window<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    use windows_sys::Win32::{
        Foundation::HWND,
        UI::WindowsAndMessaging::{ShowWindow, SW_HIDE},
    };

    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let result = target.hwnd().map_err(|error| error.to_string()).map(|hwnd| {
                let hwnd: HWND = hwnd.0;
                // The native show leaves Tao's cached visibility flag unset; hide on the UI thread.
                unsafe { ShowWindow(hwnd, SW_HIDE) };
            });
            let _ = tx.send(result);
        })
        .map_err(|error| error.to_string())?;
    rx.recv().map_err(|error| error.to_string())?
}

#[cfg(not(windows))]
fn hide_reminder_window<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

fn reminder_stack<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<MutexGuard<'_, ReminderStack>, String> {
    app.state::<Mutex<ReminderStack>>()
        .inner()
        .lock()
        .map_err(|_| "桌面提醒状态不可用".to_string())
}

fn take_reminder_card(
    cards: &mut Vec<ReminderCardPayload>,
    id: &str,
    task_id: Option<&str>,
) -> Option<bool> {
    let index = cards
        .iter()
        .position(|card| card.id == id && task_id.map_or(true, |id| card.task_id == id))?;
    cards.remove(index);
    Some(cards.is_empty())
}

fn remove_reminder_card(
    app: &AppHandle,
    id: &str,
    task_id: Option<&str>,
) -> Result<bool, String> {
    // Serialize queue changes, their events and window visibility with show.
    let mut stack = reminder_stack(app)?;
    let removed = take_reminder_card(&mut stack.cards, id, task_id).is_some();
    let stack_empty = stack.cards.is_empty();
    if stack_empty {
        stack.height_css = None;
    }
    if let Some(window) = app.get_webview_window(REMINDER_LABEL) {
        let dismiss = window
            .emit_to(
                REMINDER_LABEL,
                "dailyos://reminder-card-dismiss",
                serde_json::json!({ "id": id }),
            )
            .map_err(|error| format!("无法发送提醒移除事件：{error}"));
        // With survivors, the frontend measures the stack after its exit animation.
        let hide = if stack_empty {
            hide_reminder_window(&window).map_err(|error| format!("无法隐藏提醒窗口：{error}"))
        } else {
            Ok(())
        };
        let reconciled = hide.and(dismiss);
        if removed {
            reconciled?;
        } else if let Err(error) = reconciled {
            eprintln!("{error}");
        }
    }
    Ok(removed)
}

#[tauri::command]
fn get_main_window_state(app: AppHandle) -> Result<MainWindowState, String> {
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

// Run card commands off the UI thread so WebView2 can create the window while cards are locked.
#[tauri::command(async)]
fn show_desktop_reminder_card(
    app: AppHandle,
    payload: ReminderCardPayload,
    fallback_body: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut stack = reminder_stack(&app)?;
    let window = match ensure_reminder_window(&app, stack.cards.len()) {
        Ok(window) => window,
        Err(reason) => {
            drop(stack);
            if let Some(body) = fallback_body {
                show_task_reminder(
                    app,
                    payload.task_id,
                    payload.title,
                    body,
                    payload.entity_type,
                    payload.entity_id,
                )?;
            }
            return Ok(serde_json::json!({ "fallback": true, "reason": reason }));
        }
    };

    let height = if let Some(card) = stack.cards.iter_mut().find(|card| card.id == payload.id) {
        *card = payload.clone();
        stack
            .height_css
            .unwrap_or_else(|| reminder_expected_height_css(stack.cards.len()))
    } else {
        stack.cards.push(payload.clone());
        // Grow ahead of the upsert event when needed. Let the rendered stack
        // report its exact height once the new card is on screen.
        reminder_expected_height_css(stack.cards.len()).max(stack.height_css.unwrap_or(0.0))
    };
    // Resolve the monitor again on show, including moves between equal-DPI displays.
    match apply_reminder_geometry(&app, &window, height) {
        Ok(_) => stack.height_css = Some(height),
        Err(error) => eprintln!("{error}"),
    }
    window
        .emit_to(REMINDER_LABEL, "dailyos://reminder-card", payload)
        .map_err(|error| format!("无法发送桌面提醒：{error}"))?;
    show_reminder_window(&window).map_err(|error| format!("无法显示提醒窗口：{error}"))?;
    Ok(serde_json::json!({ "fallback": false }))
}

#[tauri::command(async)]
fn dismiss_desktop_reminder_card(app: AppHandle, id: String) -> Result<(), String> {
    remove_reminder_card(&app, &id, None)?;
    Ok(())
}

#[tauri::command]
fn get_reminder_card_geometry(app: AppHandle) -> Result<ReminderCardGeometry, String> {
    let monitor = reminder_monitor(&app).ok_or_else(|| "找不到提醒窗口的显示器".to_string())?;
    let (position, size) = reminder_rect(
        &reminder_work_area(&monitor),
        monitor.scale_factor(),
        REMINDER_CARD_WIDTH,
        reminder_expected_height_css(1),
    );
    Ok(ReminderCardGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale_factor: monitor.scale_factor(),
        card_width: REMINDER_CARD_WIDTH,
        margin: REMINDER_MARGIN,
    })
}

/// Resize the reminder window to the frontend-measured CSS-px height and re-anchor it bottom-right.
#[tauri::command(async)]
fn set_reminder_window_height(
    app: AppHandle,
    height: f64,
    card_count: usize,
) -> Result<Option<ReminderCardGeometry>, String> {
    let mut stack = reminder_stack(&app)?;
    if stack.cards.is_empty() || stack.cards.len() != card_count {
        return Ok(None);
    }
    let window = app
        .get_webview_window(REMINDER_LABEL)
        .ok_or_else(|| "提醒窗口不可用".to_string())?;
    let height = if height.is_finite() && height > 0.0 {
        height
    } else {
        reminder_expected_height_css(card_count)
    };
    let (position, size, scale) = apply_reminder_geometry(&app, &window, height)?;
    stack.height_css = Some(height);
    Ok(Some(ReminderCardGeometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale_factor: scale,
        card_width: REMINDER_CARD_WIDTH,
        margin: REMINDER_MARGIN,
    }))
}

#[tauri::command(async)]
fn list_desktop_reminder_cards(app: AppHandle) -> Result<Vec<ReminderCardPayload>, String> {
    Ok(reminder_stack(&app)?.cards.clone())
}

const DEFAULT_SNOOZE_MINUTES: u32 = 15;
const MAX_SNOOZE_MINUTES: u32 = 24 * 60;

fn normalize_snooze_minutes(minutes: Option<u32>) -> u32 {
    minutes.unwrap_or(DEFAULT_SNOOZE_MINUTES).clamp(1, MAX_SNOOZE_MINUTES)
}

#[tauri::command(async)]
fn reminder_card_action(
    app: AppHandle,
    card_id: String,
    task_id: String,
    action: String,
    minutes: Option<u32>,
    entity_type: Option<String>,
    entity_id: Option<String>,
) -> Result<(), String> {
    if !matches!(action.as_str(), "complete" | "snooze" | "open") {
        return Err("不支持的桌面提醒操作".to_string());
    }

    if !remove_reminder_card(&app, &card_id, Some(&task_id))? {
        return Ok(());
    }
    let resolved_type = entity_type.unwrap_or_else(|| "task".to_string());
    let resolved_id = entity_id.unwrap_or_else(|| task_id.clone());
    if action == "open" {
        app.emit_to(
            MAIN_LABEL,
            "dailyos://task-reminder-open",
            serde_json::json!({ "taskId": task_id, "entityType": resolved_type, "entityId": resolved_id }),
        )
        .map_err(|error| format!("无法发送提醒打开事件：{error}"))?;
        restore_main_window(&app);
    } else {
        let snooze_minutes = if action == "snooze" {
            Some(normalize_snooze_minutes(minutes))
        } else {
            None
        };
        app.emit_to(
            MAIN_LABEL,
            "dailyos://task-reminder-action",
            serde_json::json!({
                "taskId": task_id,
                "entityType": resolved_type,
                "entityId": resolved_id,
                "action": action,
                "minutes": snooze_minutes,
            }),
        )
        .map_err(|error| format!("无法发送提醒操作事件：{error}"))?;
    }
    Ok(())
}

fn install_task_reminder_actions(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
    let actions = [true, false].into_iter().map(|is_zh| {
        ActionType::builder(desktop_text(is_zh, "task-reminder-zh", "task-reminder-en"))
            .actions(vec![
                Action::builder("complete", desktop_text(is_zh, "完成", "Complete")).build(),
                Action::builder("snooze", desktop_text(is_zh, "推迟 15 分钟", "Snooze for 15 minutes")).build(),
            ])
            .build()
    }).collect();
    app.notification().register_action_types(actions)?;
    let handle = app.clone();
    app.notification().on_action(move |event| {
        let action = event.action_id();
        if action == "tap" {
            restore_main_window(&handle);
            return;
        }
        if !matches!(action, "complete" | "snooze") {
            return;
        }
        if let Some(note) = event.notification() {
            if let Some(task_id) = note.extra().get("taskId") {
                let entity_type = note
                    .extra()
                    .get("entityType")
                    .cloned()
                    .unwrap_or_else(|| serde_json::json!("task"));
                let entity_id = note
                    .extra()
                    .get("entityId")
                    .cloned()
                    .unwrap_or_else(|| task_id.clone());
                let _ = handle.emit_to(
                    MAIN_LABEL,
                    "dailyos://task-reminder-action",
                    serde_json::json!({
                        "taskId": task_id,
                        "entityType": entity_type,
                        "entityId": entity_id,
                        "action": action,
                    }),
                );
            }
        }
    })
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
async fn open_external_action_url(url: String, server_base_url: Option<String>) -> Result<(), String> {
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

const DESKTOP_OIDC_CALLBACK_PATH: &str = "/oidc/callback";
const DESKTOP_OIDC_TIMEOUT: Duration = Duration::from_secs(5 * 60);
const DESKTOP_OIDC_POLL_INTERVAL: Duration = Duration::from_millis(50);
const DESKTOP_OIDC_SOCKET_TIMEOUT: Duration = Duration::from_millis(300);

#[derive(Default)]
struct DesktopOidcState(Mutex<Option<Arc<AtomicBool>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopOidcCallback {
    code: Option<String>,
    error: Option<String>,
    desktop_verifier: String,
    cancelled: bool,
}

#[derive(Debug, PartialEq, Eq)]
enum DesktopOidcResponse {
    Code(String),
    Error(String),
}

enum DesktopOidcRequest {
    Callback(DesktopOidcResponse),
    Favicon,
}

fn desktop_oidc_server_url(input: &str) -> Option<Url> {
    let (_, address) = input.split_once("://")?;
    let authority = address.split(['/', '?', '#']).next()?;
    if authority.is_empty()
        || authority.contains('@')
        || input.chars().any(|character| {
            character.is_whitespace() || character.is_control() || character == '\\'
        })
    {
        return None;
    }

    let server = Url::parse(input).ok()?;
    let host = server.host_str()?;
    if !server.username().is_empty() || server.password().is_some() || server.fragment().is_some() {
        return None;
    }
    let allowed_scheme = server.scheme() == "https"
        || (server.scheme() == "http" && matches!(host, "localhost" | "127.0.0.1" | "[::1]"));
    allowed_scheme.then_some(server)
}

fn desktop_oidc_nonce() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::getrandom(&mut bytes).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn desktop_oidc_challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn desktop_oidc_login_url(
    server: &Url,
    port: u16,
    state: &str,
    challenge: &str,
    invite_code: Option<&str>,
) -> Result<Url, String> {
    let mut url = server
        .join("/api/v1/auth/oidc/login")
        .map_err(|error| error.to_string())?;
    let callback = format!("http://127.0.0.1:{port}{DESKTOP_OIDC_CALLBACK_PATH}");
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("desktop_redirect", &callback)
            .append_pair("desktop_state", state)
            .append_pair("desktop_challenge", challenge);
        if let Some(invite) = invite_code
            .map(str::trim)
            .filter(|invite| !invite.is_empty())
        {
            query.append_pair("invite", invite);
        }
    }
    Ok(url)
}

fn desktop_oidc_state_matches(actual: &[u8], expected: &[u8]) -> bool {
    actual.len() == expected.len()
        && actual
            .iter()
            .zip(expected)
            .fold(0, |diff, (actual, expected)| diff | (actual ^ expected))
            == 0
}

fn parse_desktop_oidc_request(line: &str, expected_state: &str) -> Option<DesktopOidcRequest> {
    let mut parts = line.split(' ');
    if parts.next()? != "GET" {
        return None;
    }
    let target = parts.next()?;
    if !matches!(parts.next()?, "HTTP/1.0" | "HTTP/1.1")
        || parts.next().is_some()
        || target.contains('#')
    {
        return None;
    }
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path == "/favicon.ico" {
        return Some(DesktopOidcRequest::Favicon);
    }
    if path != DESKTOP_OIDC_CALLBACK_PATH {
        return None;
    }

    let mut state = None;
    let mut callback = None;
    for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
        match key.as_ref() {
            "desktop_state" if state.is_none() => state = Some(value),
            "oidc_code" if callback.is_none() && !value.is_empty() => {
                callback = Some(DesktopOidcResponse::Code(value.into_owned()));
            }
            "oidc_error" if callback.is_none() && !value.is_empty() => {
                callback = Some(DesktopOidcResponse::Error(value.into_owned()));
            }
            "desktop_state" | "oidc_code" | "oidc_error" => return None,
            _ => {}
        }
    }
    if !desktop_oidc_state_matches(state?.as_bytes(), expected_state.as_bytes()) {
        return None;
    }
    callback.map(DesktopOidcRequest::Callback)
}

fn read_desktop_oidc_request(
    stream: &mut TcpStream,
    expected_state: &str,
    deadline: Instant,
) -> Option<DesktopOidcRequest> {
    stream.set_nonblocking(false).ok()?;
    let mut buffer = [0; 8192];
    let mut used = 0;
    while used < buffer.len() {
        let remaining = deadline
            .checked_duration_since(Instant::now())?
            .max(Duration::from_millis(1));
        stream.set_read_timeout(Some(remaining)).ok()?;
        let read = stream.read(&mut buffer[used..]).ok()?;
        if read == 0 {
            return None;
        }
        // Consume the headers before replying so unread request bytes cannot reset the response.
        let scan_from = used.saturating_sub(3);
        used += read;
        if buffer[scan_from..used]
            .windows(4)
            .any(|bytes| bytes == b"\r\n\r\n")
        {
            let newline = buffer[..used].iter().position(|&byte| byte == b'\n')?;
            let line = buffer[..newline].strip_suffix(b"\r")?;
            return parse_desktop_oidc_request(std::str::from_utf8(line).ok()?, expected_state);
        }
    }
    None
}

fn write_desktop_oidc_response(stream: &mut TcpStream, status: &str, body: &str) -> io::Result<()> {
    stream.set_write_timeout(Some(DESKTOP_OIDC_SOCKET_TIMEOUT))?;
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n\
         Referrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{body}",
        body.len(),
    );
    stream.write_all(response.as_bytes())
}

fn desktop_oidc_browser_page(response: &DesktopOidcResponse, is_zh: bool) -> String {
    let lang = desktop_text(is_zh, "zh-CN", "en");
    let heading = match response {
        DesktopOidcResponse::Code(_) => desktop_text(is_zh, "登录成功", "Sign-in succeeded"),
        DesktopOidcResponse::Error(_) => desktop_text(is_zh, "登录失败", "Sign-in failed"),
    };
    let instructions = desktop_text(
        is_zh,
        "您可以关闭此标签页并返回行板 · Folven Day。",
        "You can close this tab and return to Folven Day.",
    );
    format!(
        "<!doctype html><html lang=\"{lang}\"><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\
         <title>{heading} · Folven Day</title>\
         <body style=\"font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem\">\
         <h1>{heading}</h1><p>{instructions}</p></body></html>"
    )
}

fn wait_for_desktop_oidc_callback(
    listener: TcpListener,
    expected_state: &str,
    cancelled: &AtomicBool,
    is_zh: bool,
    timeout: Duration,
) -> Result<Option<DesktopOidcResponse>, String> {
    let deadline = Instant::now() + timeout;
    while !cancelled.load(Ordering::Acquire) {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err("Desktop OIDC login timed out".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                let request = read_desktop_oidc_request(
                    &mut stream,
                    expected_state,
                    deadline.min(Instant::now() + DESKTOP_OIDC_SOCKET_TIMEOUT),
                );
                if cancelled.load(Ordering::Acquire) {
                    return Ok(None);
                }
                match request {
                    Some(DesktopOidcRequest::Callback(response)) => {
                        let page = desktop_oidc_browser_page(&response, is_zh);
                        let _ = write_desktop_oidc_response(&mut stream, "200 OK", &page);
                        return Ok(Some(response));
                    }
                    Some(DesktopOidcRequest::Favicon) => {
                        let _ = write_desktop_oidc_response(&mut stream, "404 Not Found", "");
                    }
                    None => {
                        let _ = write_desktop_oidc_response(&mut stream, "400 Bad Request", "");
                    }
                }
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(DESKTOP_OIDC_POLL_INTERVAL.min(remaining));
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(None)
}

fn run_desktop_oidc_login(
    app: &AppHandle,
    server_base_url: &str,
    invite_code: Option<&str>,
    cancelled: &AtomicBool,
) -> Result<DesktopOidcCallback, String> {
    let server = desktop_oidc_server_url(server_base_url)
        .ok_or_else(|| "Invalid desktop OIDC server URL".to_string())?;
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|error| error.to_string())?;
    listener
        .set_nonblocking(true)
        .map_err(|error| error.to_string())?;
    let port = listener
        .local_addr()
        .map_err(|error| error.to_string())?
        .port();
    let state = desktop_oidc_nonce()?;
    let desktop_verifier = desktop_oidc_nonce()?;
    let challenge = desktop_oidc_challenge(&desktop_verifier);
    let login_url = desktop_oidc_login_url(&server, port, &state, &challenge, invite_code)?;
    let response = if cancelled.load(Ordering::Acquire) {
        None
    } else {
        #[cfg(windows)]
        let open_result = open_release_in_browser(login_url);
        #[cfg(not(windows))]
        let open_result: Result<(), String> = {
            let _ = login_url;
            Err("The desktop system browser opener is only available on Windows".to_string())
        };
        open_result?;
        wait_for_desktop_oidc_callback(
            listener,
            &state,
            cancelled,
            desktop_is_zh(app),
            DESKTOP_OIDC_TIMEOUT,
        )?
    };
    let Some(response) = response.filter(|_| !cancelled.load(Ordering::Acquire)) else {
        return Ok(DesktopOidcCallback {
            code: None,
            error: None,
            desktop_verifier,
            cancelled: true,
        });
    };
    let (code, error) = match response {
        DesktopOidcResponse::Code(code) => (Some(code), None),
        DesktopOidcResponse::Error(error) => (None, Some(error)),
    };
    restore_main_window(app);
    Ok(DesktopOidcCallback {
        code,
        error,
        desktop_verifier,
        cancelled: false,
    })
}

#[tauri::command]
async fn start_desktop_oidc_login(
    app: AppHandle,
    server_base_url: String,
    invite_code: Option<String>,
) -> Result<DesktopOidcCallback, String> {
    let state = app.state::<DesktopOidcState>();
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.0.lock().map_err(|error| error.to_string())?;
        if let Some(previous) = active.replace(cancelled.clone()) {
            previous.store(true, Ordering::Release);
        }
    }
    let result = tauri::async_runtime::spawn_blocking({
        let app = app.clone();
        let cancelled = cancelled.clone();
        move || run_desktop_oidc_login(&app, &server_base_url, invite_code.as_deref(), &cancelled)
    })
    .await;

    let mut active = state.0.lock().map_err(|error| error.to_string())?;
    if active
        .as_ref()
        .is_some_and(|flag| Arc::ptr_eq(flag, &cancelled))
    {
        active.take();
    }
    result.map_err(|error| error.to_string())?
}

#[tauri::command]
fn cancel_desktop_oidc_login(app: AppHandle) -> Result<(), String> {
    let state = app.state::<DesktopOidcState>();
    let active = state.0.lock().map_err(|error| error.to_string())?;
    if let Some(flag) = active.as_ref() {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

fn restore_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn toggle_widget<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(WIDGET_LABEL) {
        let visible = window.is_visible().unwrap_or(false);
        if visible {
            let _ = window.hide();
        } else {
            let _ = window.show();
        }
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

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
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

fn install_window_handlers<R: Runtime>(app: &AppHandle<R>) {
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

    if let Some(widget) = app.get_webview_window(WIDGET_LABEL) {
        widget.on_window_event({
            let app = app.clone();
            let widget = widget.clone();
            move |event| {
                if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                    save_widget_geometry(&app, &widget);
                }
            }
        });
        restore_widget_state(app);
        let effects = tauri::window::EffectsBuilder::new()
            .effect(tauri::window::Effect::Acrylic)
            .color(Color(250, 249, 246, 224))
            .build();
        let _ = widget.set_effects(Some(effects));
    }
}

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
        tauri::async_runtime::spawn(async move { restore_main_window(&app) });
    }));

    let app = builder
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            toggle_desktop_widget,
            get_desktop_widget,
            notify_desktop_widget,
            get_launch_at_login,
            set_launch_at_login,
            set_widget_opacity,
            set_widget_pinned,
            get_widget_pinned,
            show_main_window,
            set_desktop_locale,
            show_native_notification,
            show_task_reminder,
            get_main_window_state,
            show_desktop_reminder_card,
            dismiss_desktop_reminder_card,
            get_reminder_card_geometry,
            set_reminder_window_height,
            list_desktop_reminder_cards,
            reminder_card_action,
            check_desktop_update,
            predownload_desktop_update,
            install_predownloaded_update,
            open_trusted_release_url,
            open_external_action_url,
            start_desktop_oidc_login,
            cancel_desktop_oidc_login
        ])
        .setup(|app| {
            app.manage(Mutex::new(load_state(app.handle())));
            app.manage(Mutex::<ReminderStack>::default());
            app.manage(PendingDesktopUpdate::new(None));
            app.manage(DesktopLocale(AtomicBool::new(false)));
            app.manage(DesktopOidcState::default());
            build_tray(app.handle())?;
            install_window_handlers(app.handle());
            install_task_reminder_actions(app.handle())?;
            Ok(())
        })
        .build(context)
        .expect("DailyOS desktop shell failed to start");
    #[cfg(windows)]
    drop(startup_lock);
    app.run(|_, _| {});
}

#[cfg(test)]
mod desktop_oidc_tests {
    use super::*;
    use std::{net::SocketAddr, thread::JoinHandle};

    #[test]
    fn allows_https_and_the_loopback_http_origins() {
        for server in [
            "https://daily.example.com",
            "https://daily.example.com:8443/path",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
            "http://[::1]:8000",
        ] {
            assert!(desktop_oidc_server_url(server).is_some(), "{server}");
        }
    }

    #[test]
    fn rejects_other_http_hosts_schemes_userinfo_and_fragments() {
        for server in [
            "http://daily.example.com",
            "http://127.0.0.2",
            "http://localhost.example.com",
            "http://[::2]:8000",
            "https://alice:secret@daily.example.com",
            "https://alice@daily.example.com",
            "https://@daily.example.com",
            "https:////@daily.example.com",
            "https://daily.example.com/#fragment",
            "https://daily.example.com/#",
            "https://",
            "ftp://localhost",
            "javascript:alert(1)",
        ] {
            assert!(desktop_oidc_server_url(server).is_none(), "{server}");
        }
    }

    #[test]
    fn pkce_s256_matches_rfc_7636_appendix_b() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        assert_eq!(
            desktop_oidc_challenge(verifier),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn nonces_encode_32_random_bytes_without_padding() {
        let state = desktop_oidc_nonce().unwrap();
        let verifier = desktop_oidc_nonce().unwrap();
        for nonce in [&state, &verifier] {
            assert_eq!(nonce.len(), 43);
            assert_eq!(URL_SAFE_NO_PAD.decode(nonce).unwrap().len(), 32);
        }
        assert_ne!(state, verifier);
    }

    #[test]
    fn login_url_uses_server_origin_and_encodes_loopback_pkce_and_invite() {
        let server =
            desktop_oidc_server_url("https://daily.example.com:8443/base?previous=1").unwrap();
        let url = desktop_oidc_login_url(&server, 54321, "state", "challenge", Some("  a&b + c  "))
            .unwrap();
        assert_eq!(url.origin(), server.origin());
        assert_eq!(url.path(), "/api/v1/auth/oidc/login");
        let query: Vec<_> = url.query_pairs().collect();
        assert_eq!(
            query
                .iter()
                .map(|(key, value)| (key.as_ref(), value.as_ref()))
                .collect::<Vec<_>>(),
            [
                ("desktop_redirect", "http://127.0.0.1:54321/oidc/callback"),
                ("desktop_state", "state"),
                ("desktop_challenge", "challenge"),
                ("invite", "a&b + c"),
            ],
        );
        for invite in [None, Some("  ")] {
            let url = desktop_oidc_login_url(&server, 54321, "state", "challenge", invite).unwrap();
            assert_eq!(url.query_pairs().count(), 3);
        }
    }

    type TestCallback = JoinHandle<Result<Option<DesktopOidcResponse>, String>>;

    fn listen(is_zh: bool) -> (SocketAddr, Arc<AtomicBool>, TestCallback) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = listener.local_addr().unwrap();
        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = cancelled.clone();
        let handle = thread::spawn(move || {
            wait_for_desktop_oidc_callback(
                listener,
                "test-state",
                &flag,
                is_zh,
                Duration::from_secs(5),
            )
        });
        (address, cancelled, handle)
    }

    fn request(address: SocketAddr, line: &str) -> String {
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        write!(
            stream,
            "{line}\r\nHost: {address}\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
        let mut result = String::new();
        stream.read_to_string(&mut result).unwrap();
        result
    }

    #[test]
    fn loopback_returns_code_with_a_noncacheable_browser_confirmation() {
        let (address, _, handle) = listen(false);
        let page = request(
            address,
            "GET /oidc/callback?oidc_code=exchange-code&desktop_state=test-state HTTP/1.1",
        );
        assert!(page.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(page.contains("\r\nContent-Type: text/html; charset=utf-8\r\n"));
        assert!(page.contains("\r\nCache-Control: no-store\r\n"));
        assert!(page.contains(
            "\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n"
        ));
        assert!(page.contains("\r\nConnection: close\r\n"));
        assert!(page.contains("Sign-in succeeded"));
        assert!(page.contains("You can close this tab and return to Folven Day."));
        assert!(!page.contains("exchange-code"));
        assert_eq!(
            handle.join().unwrap().unwrap(),
            Some(DesktopOidcResponse::Code("exchange-code".into()))
        );
    }

    #[test]
    fn loopback_returns_oidc_error_with_a_localized_browser_confirmation() {
        let (address, _, handle) = listen(true);
        let page = request(
            address,
            "GET /oidc/callback?oidc_error=invite_required&desktop_state=test-state HTTP/1.1",
        );
        assert!(page.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(page.contains("<html lang=\"zh-CN\">"));
        assert!(page.contains("登录失败"));
        assert!(page.contains("您可以关闭此标签页并返回"));
        assert!(!page.contains("invite_required"));
        assert_eq!(
            handle.join().unwrap().unwrap(),
            Some(DesktopOidcResponse::Error("invite_required".into()))
        );
    }

    #[test]
    fn loopback_reads_request_headers_split_across_writes() {
        let (address, _, handle) = listen(false);
        let mut stream = TcpStream::connect(address).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        write!(stream, "GET /oidc/callback?oidc_code=valid&desktop_state=test-state HTTP/1.1\r\nHost: {address}\r\n").unwrap();
        thread::sleep(Duration::from_millis(60));
        stream.write_all(b"Connection: close\r\n\r\n").unwrap();

        let mut page = String::new();
        stream.read_to_string(&mut page).unwrap();
        assert!(page.starts_with("HTTP/1.1 200 OK\r\n"));
        assert_eq!(
            handle.join().unwrap().unwrap(),
            Some(DesktopOidcResponse::Code("valid".into()))
        );
    }

    #[test]
    fn loopback_ignores_favicon_and_invalid_requests_until_a_valid_callback() {
        let (address, _, handle) = listen(false);
        assert!(
            request(address, "GET /favicon.ico HTTP/1.1").starts_with("HTTP/1.1 404 Not Found\r\n")
        );
        for line in [
            "POST /oidc/callback?oidc_code=one&desktop_state=test-state HTTP/1.1",
            "GET /wrong?oidc_code=one&desktop_state=test-state HTTP/1.1",
            "GET /oidc/callback?oidc_code=one&desktop_state=bad--state HTTP/1.1",
            "GET /oidc/callback?oidc_code=one&desktop_state=test-state&desktop_state=test-state HTTP/1.1",
            "GET /oidc/callback?oidc_code=one&oidc_error=failed&desktop_state=test-state HTTP/1.1",
            "GET /oidc/callback?desktop_state=test-state HTTP/1.1",
        ] {
            assert!(request(address, line).starts_with("HTTP/1.1 400 Bad Request\r\n"), "{line}");
        }
        let response = request(
            address,
            "GET /oidc/callback?oidc_code=valid&desktop_state=test-state HTTP/1.1",
        );
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"));
        assert_eq!(
            handle.join().unwrap().unwrap(),
            Some(DesktopOidcResponse::Code("valid".into()))
        );
    }

    #[test]
    fn loopback_stops_waiting_on_cancellation() {
        let (address, cancelled, handle) = listen(false);
        assert!(
            request(address, "GET /favicon.ico HTTP/1.1").starts_with("HTTP/1.1 404 Not Found\r\n")
        );
        cancelled.store(true, Ordering::Release);
        assert_eq!(handle.join().unwrap().unwrap(), None);
        assert!(TcpStream::connect(address).is_err());
    }

    #[test]
    fn loopback_times_out_without_a_callback() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let timeout = Duration::from_millis(10);
        let result = wait_for_desktop_oidc_callback(
            listener,
            "test-state",
            &AtomicBool::new(false),
            false,
            timeout,
        );
        assert_eq!(result.unwrap_err(), "Desktop OIDC login timed out");
    }
}

#[cfg(test)]
mod reminder_geometry_tests {
    use super::*;

    #[test]
    fn selects_primary_without_querying_fallbacks() {
        assert_eq!(
            select_reminder_monitor(
                || Some("primary"),
                || panic!("main monitor queried with a primary monitor available"),
                || panic!("available monitors queried with a primary monitor available"),
            ),
            Some("primary"),
        );
    }

    #[test]
    fn selects_main_monitor_when_primary_is_missing() {
        assert_eq!(
            select_reminder_monitor(
                || None,
                || Some("main"),
                || panic!("available monitors queried with a main monitor available"),
            ),
            Some("main"),
        );
    }

    #[test]
    fn selects_first_available_when_primary_and_main_are_missing() {
        assert_eq!(
            select_reminder_monitor(|| None, || None, || Some("first available")),
            Some("first available"),
        );
    }

    #[test]
    fn returns_none_when_every_monitor_query_is_empty() {
        assert_eq!(
            select_reminder_monitor::<()>(|| None, || None, || None),
            None,
        );
    }

    fn work_area(x: i32, y: i32, width: u32, height: u32) -> ReminderWorkArea {
        ReminderWorkArea {
            x,
            y,
            width,
            height,
            reserve_fallback_taskbar: false,
        }
    }

    #[test]
    fn height_follows_card_count_and_badge() {
        let h1 = reminder_window_height_css(1, false);
        let h2 = reminder_window_height_css(2, false);
        let h3 = reminder_window_height_css(3, false);
        let h3_badge = reminder_window_height_css(3, true);
        let expected = |cards: usize, badge: f64| {
            REMINDER_PADDING_Y * 2.0
                + cards as f64 * REMINDER_CARD_HEIGHT
                + (cards - 1) as f64 * REMINDER_CARD_GAP
                + badge
        };
        assert!((h1 - expected(1, 0.0)).abs() < 1e-9);
        assert!((h2 - expected(2, 0.0)).abs() < 1e-9);
        assert!((h3 - expected(3, 0.0)).abs() < 1e-9);
        assert!(
            (h3_badge - expected(3, REMINDER_BADGE_HEIGHT + REMINDER_CARD_GAP)).abs() < 1e-9
        );
        assert!(h2 > h1 && h3 > h2 && h3_badge > h3);
    }

    #[test]
    fn anchors_bottom_right_1080p_scale_1() {
        let work = work_area(0, 0, 1920, 1080);
        let h = reminder_window_height_css(1, false);
        let (pos, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, h);
        assert_eq!(size.width, REMINDER_CARD_WIDTH as u32);
        assert_eq!(size.height, h.round() as u32);
        assert_eq!(pos.x + size.width as i32, 1920 - 16);
        assert_eq!(pos.y + size.height as i32, 1080 - 16);
    }

    #[test]
    fn anchors_bottom_right_4k_scale_150() {
        let work = work_area(0, 0, 3840, 2160);
        let h = reminder_window_height_css(3, true);
        let (pos, size) = reminder_rect(&work, 1.5, REMINDER_CARD_WIDTH, h);
        assert_eq!(size.width, (REMINDER_CARD_WIDTH * 1.5).round() as u32);
        assert_eq!(size.height, (h * 1.5).round() as u32);
        let margin = (REMINDER_MARGIN * 1.5).round() as i32;
        assert_eq!(pos.x + size.width as i32, 3840 - margin);
        assert_eq!(pos.y + size.height as i32, 2160 - margin);
    }

    #[test]
    fn respects_taskbar_work_area() {
        // 1920x1080 monitor with a 48px taskbar: available height 1032.
        let work = work_area(0, 0, 1920, 1032);
        let h = reminder_window_height_css(2, false);
        let (pos, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, h);
        assert_eq!(pos.y + size.height as i32, 1032 - 16);
        assert_eq!(pos.x + size.width as i32, 1920 - 16);

        let fallback = ReminderWorkArea {
            reserve_fallback_taskbar: true,
            ..work_area(0, 0, 1920, 1080)
        };
        let scale = 1.5;
        let margin = (REMINDER_MARGIN * scale).round() as i32;
        let taskbar = (REMINDER_FALLBACK_TASKBAR * scale).round() as i32;
        let (pos, size) = reminder_rect(&fallback, scale, REMINDER_CARD_WIDTH, h);
        assert_eq!(pos.y + size.height as i32, 1080 - taskbar - margin);
        assert_eq!(pos.x + size.width as i32, 1920 - margin);
    }

    #[test]
    fn anchors_bottom_right_on_offset_secondary_monitor() {
        let work = work_area(2560, -525, 1440, 2560);
        let height = reminder_window_height_css(2, false);
        let (pos, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, height);
        assert_eq!(pos.x + size.width as i32, 2560 + 1440 - 16);
        assert_eq!(pos.y + size.height as i32, -525 + 2560 - 16);
        assert_eq!(size.width, REMINDER_CARD_WIDTH as u32);
        assert_eq!(size.height, height.round() as u32);
    }

    #[test]
    fn anchors_to_landscape_primary_with_mixed_dpi_portrait_secondary() {
        let height_css = reminder_expected_height_css(4) + 0.25;
        for (primary_width, primary_height, primary_scale, secondary_scale) in [
            (1920, 1080, 1.0, 1.5),
            (2560, 1440, 1.25, 2.0),
            (3840, 2160, 1.5, 1.0),
            (3840, 2160, 2.0, 1.25),
        ] {
            let measured_taskbar = (40.0_f64 * primary_scale).round() as u32;
            let fallback_taskbar = (REMINDER_FALLBACK_TASKBAR * primary_scale).round() as u32;
            let margin = (REMINDER_MARGIN * primary_scale).round() as i32;
            let expected_size = PhysicalSize::new(
                (REMINDER_CARD_WIDTH * primary_scale).round() as u32,
                (height_css * primary_scale).ceil() as u32,
            );

            for (secondary_x, secondary_y) in [(-1440, -520), (primary_width as i32, 180)] {
                let secondary = (
                    work_area(secondary_x, secondary_y, 1440, 2560),
                    secondary_scale,
                );
                for (primary, taskbar) in [
                    (
                        work_area(0, 0, primary_width, primary_height - measured_taskbar),
                        measured_taskbar,
                    ),
                    (
                        ReminderWorkArea {
                            reserve_fallback_taskbar: true,
                            ..work_area(0, 0, primary_width, primary_height)
                        },
                        fallback_taskbar,
                    ),
                ] {
                    let (work, scale) = select_reminder_monitor(
                        || Some((primary, primary_scale)),
                        || Some(secondary),
                        || Some(secondary),
                    )
                    .unwrap();
                    let (position, size) =
                        reminder_rect(&work, scale, REMINDER_CARD_WIDTH, height_css);
                    let expected_position = PhysicalPosition::new(
                        primary_width as i32 - expected_size.width as i32 - margin,
                        (primary_height - taskbar) as i32 - expected_size.height as i32 - margin,
                    );
                    assert_eq!(
                        (position, size),
                        (expected_position, expected_size),
                        "primary scale {primary_scale}, secondary at ({secondary_x}, {secondary_y}), taskbar {taskbar}px",
                    );
                }
            }
        }
    }

    #[test]
    fn anchors_bottom_right_at_each_card_count() {
        let work = work_area(0, 0, 1920, 1080);
        for (count, visible, badge) in [(1, 1, false), (2, 2, false), (3, 3, false), (4, 3, true)] {
            let (pos, size) = reminder_rect(
                &work,
                1.0,
                REMINDER_CARD_WIDTH,
                reminder_expected_height_css(count),
            );
            assert_eq!(pos.x + size.width as i32, 1920 - 16);
            assert_eq!(pos.y + size.height as i32, 1080 - 16);
            assert_eq!(
                size.height,
                reminder_window_height_css(visible, badge).round() as u32,
            );
        }
    }

    #[test]
    fn anchors_two_cards_at_150_percent_scale() {
        let work = work_area(0, 0, 1920, 1080);
        let scale = 1.5;
        let height = reminder_window_height_css(2, false);
        let margin = (REMINDER_MARGIN * scale).round() as i32;
        let (pos, size) = reminder_rect(&work, scale, REMINDER_CARD_WIDTH, height);
        assert_eq!(size.width, (REMINDER_CARD_WIDTH * scale).round() as u32);
        assert_eq!(size.height, (height * scale).round() as u32);
        assert_eq!(pos.x + size.width as i32, 1920 - margin);
        assert_eq!(pos.y + size.height as i32, 1080 - margin);
    }

    #[test]
    fn expected_height_handles_empty_and_overflow_counts() {
        for (count, visible, badge) in [(0, 1, false), (1, 1, false), (3, 3, false), (5, 3, true)] {
            assert_eq!(
                reminder_expected_height_css(count),
                reminder_window_height_css(visible, badge),
            );
        }
        assert!(reminder_expected_height_css(5) > reminder_expected_height_css(3));
        assert!(reminder_expected_height_css(1) > 0.0);
    }

    #[test]
    fn measured_height_can_exceed_estimate_up_to_work_area() {
        let work = work_area(0, 0, 1920, 1032);
        for (height, expected) in [(170.0, 170), (675.0, 675), (9999.0, 1000)] {
            let (position, size) = reminder_rect(&work, 1.0, REMINDER_CARD_WIDTH, height);
            assert_eq!(size.height, expected);
            assert_eq!(position.y + size.height as i32, 1032 - 16);
        }
    }

    #[test]
    fn removing_cards_keeps_window_visible_until_the_last_card() {
        let card = |id: &str| ReminderCardPayload {
            id: id.into(),
            task_id: "same-task".into(),
            entity_type: None,
            entity_id: None,
            title: String::new(),
            body: String::new(),
            due_at: None,
            timing: None,
        };
        let mut cards = vec![card("first"), card("second"), card("third")];

        assert_eq!(take_reminder_card(&mut cards, "first", Some("other-task")), None);
        assert_eq!(take_reminder_card(&mut cards, "second", Some("same-task")), Some(false));
        assert_eq!(
            cards.iter().map(|card| card.id.as_str()).collect::<Vec<_>>(),
            ["first", "third"],
        );
        assert_eq!(take_reminder_card(&mut cards, "second", None), None);
        assert_eq!(take_reminder_card(&mut cards, "first", None), Some(false));
        assert_eq!(cards[0].id, "third");
        assert_eq!(take_reminder_card(&mut cards, "third", None), Some(true));
        assert!(cards.is_empty());
        assert_eq!(take_reminder_card(&mut cards, "third", None), None);
    }

    #[test]
    fn stale_removal_id_does_not_remove_a_new_card_for_the_same_task() {
        let replacement = ReminderCardPayload {
            id: "replacement".into(),
            task_id: "same-task".into(),
            entity_type: None,
            entity_id: None,
            title: String::new(),
            body: String::new(),
            due_at: None,
            timing: None,
        };
        let mut cards = vec![replacement];

        assert_eq!(
            take_reminder_card(&mut cards, "expired", Some("same-task")),
            None,
        );
        assert_eq!(take_reminder_card(&mut cards, "expired", None), None);
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].id, "replacement");
        assert_eq!(
            take_reminder_card(&mut cards, "replacement", None),
            Some(true),
        );
        assert_eq!(take_reminder_card(&mut cards, "replacement", None), None);
        assert!(cards.is_empty());
    }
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

}

#[cfg(test)]
mod snooze_minutes_tests {
    use super::{normalize_snooze_minutes, DEFAULT_SNOOZE_MINUTES, MAX_SNOOZE_MINUTES};

    #[test]
    fn preserves_supported_snooze_choices() {
        assert_eq!(normalize_snooze_minutes(Some(5)), 5);
        assert_eq!(normalize_snooze_minutes(Some(15)), 15);
        assert_eq!(normalize_snooze_minutes(Some(60)), 60);
    }

    #[test]
    fn omitted_snooze_minutes_default_to_fifteen() {
        assert_eq!(normalize_snooze_minutes(None), DEFAULT_SNOOZE_MINUTES);
    }

    #[test]
    fn clamps_invalid_snooze_minutes() {
        assert_eq!(normalize_snooze_minutes(Some(0)), 1);
        assert_eq!(normalize_snooze_minutes(Some(u32::MAX)), MAX_SNOOZE_MINUTES);
    }
}
    #[test]
    fn reminder_card_payload_preserves_legacy_and_habit_metadata() {
        let legacy_json = serde_json::json!({
            "id": "legacy-card",
            "taskId": "task-1",
            "title": "Task",
            "body": "",
        });
        let legacy: ReminderCardPayload = serde_json::from_value(legacy_json).unwrap();
        assert_eq!(legacy.entity_type, None);
        assert_eq!(legacy.entity_id, None);
        let serialized_legacy = serde_json::to_value(legacy).unwrap();
        assert!(serialized_legacy.get("entityType").is_none());
        assert!(serialized_legacy.get("entityId").is_none());

        let habit_json = serde_json::json!({
            "id": "habit-card",
            "taskId": "habit-1",
            "entityType": "habit",
            "entityId": "habit-1",
            "title": "Habit",
            "body": "",
        });
        let habit: ReminderCardPayload = serde_json::from_value(habit_json).unwrap();
        assert_eq!(habit.entity_type.as_deref(), Some("habit"));
        assert_eq!(habit.entity_id.as_deref(), Some("habit-1"));
        let serialized_habit = serde_json::to_value(habit).unwrap();
        assert_eq!(serialized_habit["entityType"], "habit");
        assert_eq!(serialized_habit["entityId"], "habit-1");
    }

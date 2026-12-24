use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Runtime, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_notification::{Action, ActionType, NotificationExt};

use crate::{
    tray::{desktop_is_zh, desktop_text, restore_main_window},
    MAIN_LABEL,
};

pub(crate) const REMINDER_LABEL: &str = "desktop-reminder";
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

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReminderCardPayload {
    id: String,
    task_id: String,
    title: String,
    body: String,
    due_at: Option<String>,
    timing: Option<ReminderTiming>,
}

#[derive(Default)]
pub(crate) struct ReminderStack {
    cards: Vec<ReminderCardPayload>,
    height_css: Option<f64>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReminderTiming {
    start_at: String,
    end_at: Option<String>,
    is_all_day: bool,
    timezone: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReminderCardGeometry {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale_factor: f64,
    card_width: f64,
    margin: f64,
}

#[tauri::command]
pub(crate) fn show_native_notification(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn show_task_reminder(app: AppHandle, task_id: String, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .extra("taskId", task_id)
        .action_type_id(desktop_text(desktop_is_zh(&app), "task-reminder-zh", "task-reminder-en"))
        .show()
        .map_err(|error| error.to_string())
}

fn reminder_monitor<R: Runtime>(app: &AppHandle<R>) -> Option<Monitor> {
    app.get_webview_window(MAIN_LABEL)
        .and_then(|window| window.current_monitor().ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())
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
    let cards = visible.min(REMINDER_MAX_CARDS).max(1);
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
    let work = reminder_work_area(&monitor);
    let scale = monitor.scale_factor();
    let (position, size) = reminder_rect(&work, scale, REMINDER_CARD_WIDTH, height_css);
    window
        .set_size(size)
        .map_err(|error| format!("无法调整提醒窗口尺寸：{error}"))?;
    window
        .set_position(position)
        .map_err(|error| format!("无法重贴提醒窗口位置：{error}"))?;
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
        .focusable(false)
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
    let Some(last_card) = take_reminder_card(&mut stack.cards, id, task_id) else {
        return Ok(false);
    };
    if last_card {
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
        if last_card {
            window
                .hide()
                .map_err(|error| format!("无法隐藏提醒窗口：{error}"))?;
        }
        dismiss?;
    }
    Ok(true)
}

// Run card commands off the UI thread so WebView2 can create the window while cards are locked.
#[tauri::command(async)]
pub(crate) fn show_desktop_reminder_card(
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
                show_task_reminder(app, payload.task_id, payload.title, body)?;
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
    window
        .show()
        .map_err(|error| format!("无法显示提醒窗口：{error}"))?;
    Ok(serde_json::json!({ "fallback": false }))
}

#[tauri::command(async)]
pub(crate) fn dismiss_desktop_reminder_card(app: AppHandle, id: String) -> Result<(), String> {
    remove_reminder_card(&app, &id, None)?;
    Ok(())
}

#[tauri::command]
pub(crate) fn get_reminder_card_geometry(app: AppHandle) -> Result<ReminderCardGeometry, String> {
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
pub(crate) fn set_reminder_window_height(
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
pub(crate) fn list_desktop_reminder_cards(app: AppHandle) -> Result<Vec<ReminderCardPayload>, String> {
    Ok(reminder_stack(&app)?.cards.clone())
}

const DEFAULT_SNOOZE_MINUTES: u32 = 15;
const MAX_SNOOZE_MINUTES: u32 = 24 * 60;

fn normalize_snooze_minutes(minutes: Option<u32>) -> u32 {
    minutes.unwrap_or(DEFAULT_SNOOZE_MINUTES).clamp(1, MAX_SNOOZE_MINUTES)
}

#[tauri::command(async)]
pub(crate) fn reminder_card_action(
    app: AppHandle,
    card_id: String,
    task_id: String,
    action: String,
    minutes: Option<u32>,
) -> Result<(), String> {
    if !matches!(action.as_str(), "complete" | "snooze" | "open") {
        return Err("不支持的桌面提醒操作".to_string());
    }

    if !remove_reminder_card(&app, &card_id, Some(&task_id))? {
        return Ok(());
    }
    if action == "open" {
        app.emit_to(
            MAIN_LABEL,
            "dailyos://task-reminder-open",
            serde_json::json!({ "taskId": task_id }),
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
            serde_json::json!({ "taskId": task_id, "action": action, "minutes": snooze_minutes }),
        )
        .map_err(|error| format!("无法发送提醒操作事件：{error}"))?;
    }
    Ok(())
}

pub(crate) fn install_task_reminder_actions(app: &AppHandle) -> tauri_plugin_notification::Result<()> {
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
        if let Some(task_id) = event.notification().and_then(|note| note.extra().get("taskId")) {
            let _ = handle.emit_to(
                MAIN_LABEL,
                "dailyos://task-reminder-action",
                serde_json::json!({ "taskId": task_id, "action": action }),
            );
        }
    })
}

#[cfg(test)]
mod reminder_geometry_tests {
    use super::*;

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

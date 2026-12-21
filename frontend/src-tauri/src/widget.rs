use std::{fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::{window::Color, AppHandle, Emitter, Manager, Runtime, WebviewWindow, WindowEvent};

pub(crate) const WIDGET_LABEL: &str = "desktop-widget";
const WIDGET_OPACITY_KEY: &str = "--widget-opacity";

#[derive(Serialize)]
pub(crate) struct WidgetSettings {
    visible: bool,
    opacity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct DesktopState {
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

pub(crate) fn load_state<R: Runtime>(app: &AppHandle<R>) -> DesktopState {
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

pub(crate) fn toggle_widget<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(WIDGET_LABEL) {
        let visible = window.is_visible().unwrap_or(false);
        if visible {
            let _ = window.hide();
        } else {
            let _ = window.show();
        }
    }
}

pub(crate) fn install_widget_window_handlers<R: Runtime>(app: &AppHandle<R>) {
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

#[tauri::command]
pub(crate) fn toggle_desktop_widget(app: AppHandle) -> Result<bool, String> {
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
pub(crate) fn get_desktop_widget(app: AppHandle) -> Result<WidgetSettings, String> {
    let visible = widget_window(&app)?.is_visible().map_err(|error| error.to_string())?;
    Ok(WidgetSettings { visible, opacity: load_state(&app).widget_opacity })
}

#[tauri::command]
pub(crate) fn notify_desktop_widget(app: AppHandle, focus_status: String) -> Result<(), String> {
    widget_window(&app)?
        .emit("dailyos://widget-update", focus_status)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn set_widget_opacity(app: AppHandle, opacity: f64) -> Result<(), String> {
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
pub(crate) fn set_widget_pinned(app: AppHandle, pinned: bool) -> Result<(), String> {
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
pub(crate) fn get_widget_pinned(app: AppHandle) -> bool {
    load_state(&app).widget_pinned
}

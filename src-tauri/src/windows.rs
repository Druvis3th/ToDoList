use chrono::Local;
use tauri::{AppHandle, Emitter, Manager};

use crate::commands::AppState;
use crate::models::ActiveReminderItem;

pub const DESKTOP_WINDOW_LABEL: &str = "desktop-widget";
pub const POPUP_WINDOW_LABEL: &str = "reminder-popup";
pub const SETTINGS_WINDOW_LABEL: &str = "settings-window";

pub fn emit_state_changed(app: &AppHandle) {
    let state = app.state::<AppState>();
    let snapshot = state.snapshot();
    let _ = app.emit("state-changed", snapshot);
}

pub fn trigger_test_reminder_internal(app: &AppHandle) {
    let now_hhmm = Local::now().format("%H:%M").to_string();
    {
        let state = app.state::<AppState>();
        let mut core = state.core.lock().unwrap();
        core.test_reminder = Some(ActiveReminderItem {
            task_id: "__test_reminder__".to_string(),
            title: "打下班卡（测试预览）".to_string(),
            reminder_time: now_hhmm,
            snooze_count: 0,
            is_overdue: false,
            is_test: true,
        });
    }
    open_or_update_reminder_popup(app, true);
}

#[cfg(desktop)]
mod imp {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{
        AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl,
        WebviewWindowBuilder, WindowEvent,
    };
    use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;

    use super::{
        emit_state_changed, trigger_test_reminder_internal, DESKTOP_WINDOW_LABEL,
        POPUP_WINDOW_LABEL, SETTINGS_WINDOW_LABEL,
    };
    use crate::commands::AppState;
    use crate::models::{PopupStyle, WidgetBounds};
    use crate::win32;

    #[cfg(target_os = "windows")]
    fn window_hwnd(win: &tauri::WebviewWindow) -> Option<isize> {
        win.hwnd().ok().map(|h| h.0 as isize)
    }

    #[cfg(not(target_os = "windows"))]
    fn window_hwnd(_win: &tauri::WebviewWindow) -> Option<isize> {
        None
    }

    pub fn setup_desktop_widget(app: &AppHandle) {
    let Some(win) = app.get_webview_window(DESKTOP_WINDOW_LABEL) else {
        return;
    };

    let (saved_bounds, layer_mode) = {
        let state = app.state::<AppState>();
        let core = state.core.lock().unwrap();
        (core.settings.widget_bounds, core.settings.desktop_layer_mode)
    };

    let primary = win32::primary_monitor_work_area();
    let all = win32::all_monitor_work_areas();
    let scale = win.scale_factor().unwrap_or(1.0);
    let default_w = (324.0 * scale).round() as i32;
    let default_h = (470.0 * scale).round() as i32;
    let default_bounds = WidgetBounds {
        x: primary.right - default_w - (28.0 * scale).round() as i32,
        y: primary.top + (28.0 * scale).round() as i32,
        width: default_w,
        height: default_h,
    };

    let bounds = win32::clamp_bounds_to_monitors(saved_bounds.unwrap_or(default_bounds), &all, primary);
    let _ = win.set_size(PhysicalSize::new(bounds.width as u32, bounds.height as u32));
    let _ = win.set_position(PhysicalPosition::new(bounds.x, bounds.y));

    // Prevent closing desktop widget from quitting app
    let win_clone = win.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_clone.hide();
        }
    });

    // Apply Win32 toolwindow & desktop owner BEFORE showing to avoid taskbar/Alt+Tab flash
    if let Some(hwnd) = window_hwnd(&win) {
        win32::apply_desktop_widget_win32(hwnd, layer_mode);
    }
    let _ = win.show();
    if let Some(hwnd) = window_hwnd(&win) {
        win32::apply_desktop_widget_win32(hwnd, layer_mode);
    }
}

pub fn settings_window_hwnd(app: &AppHandle) -> isize {
    app.get_webview_window(SETTINGS_WINDOW_LABEL)
        .and_then(|w| window_hwnd(&w))
        .unwrap_or(0)
}

pub fn resize_desktop_widget_logical(app: &AppHandle, width: u32, height: u32) -> Option<WidgetBounds> {
    let win = app.get_webview_window(DESKTOP_WINDOW_LABEL)?;
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = win.outer_position().ok()?;
    let cur_size = win.outer_size().ok()?;

    let primary = win32::primary_monitor_work_area();
    let all = win32::all_monitor_work_areas();
    let center_x = pos.x + (cur_size.width as i32) / 2;
    let center_y = pos.y + (cur_size.height as i32) / 2;
    let monitor = all
        .iter()
        .copied()
        .find(|m| m.contains_point(center_x, center_y))
        .unwrap_or(primary);

    let min_phys_w = (260.0 * scale).round() as i32;
    let min_phys_h = (280.0 * scale).round() as i32;
    let margin = (8.0 * scale).round() as i32;
    let avail_h = (monitor.bottom - pos.y - margin)
        .max(min_phys_h)
        .min(monitor.height());
    let max_phys_h = ((960.0 * scale).round() as i32).min(avail_h);

    let phys_w = ((width.clamp(260, 720) as f64 * scale).round() as i32)
        .min(monitor.width())
        .max(min_phys_w) as u32;
    let phys_h = ((height.clamp(280, 960) as f64 * scale).round() as i32)
        .min(max_phys_h)
        .max(min_phys_h) as u32;

    let _ = win.set_size(PhysicalSize::new(phys_w, phys_h));
    let next_pos = win.outer_position().unwrap_or(pos);
    Some(WidgetBounds {
        x: next_pos.x,
        y: next_pos.y,
        width: phys_w as i32,
        height: phys_h as i32,
    })
}

pub fn reapply_desktop_layer_mode(app: &AppHandle) {
    let Some(win) = app.get_webview_window(DESKTOP_WINDOW_LABEL) else {
        return;
    };
    let mode = {
        let state = app.state::<AppState>();
        let mode = state.core.lock().unwrap().settings.desktop_layer_mode;
        mode
    };
    if let Some(hwnd) = window_hwnd(&win) {
        win32::apply_desktop_widget_win32(hwnd, mode);
    }
}

pub fn show_desktop_widget(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(DESKTOP_WINDOW_LABEL) {
        let _ = win.show();
        let _ = win.unminimize();
        if let Some(hwnd) = window_hwnd(&win) {
            win32::bring_desktop_widget_to_front_once(hwnd);
        }
    }
}

pub fn open_or_update_reminder_popup(app: &AppHandle, newly_triggered: bool) {
    let (has_items, popup_style, popup_position, sound_enabled, popup_mascot_size) = {
        let state = app.state::<AppState>();
        let core = state.core.lock().unwrap();
        let has_items = !core.active_popup_queue.is_empty() || core.test_reminder.is_some();
        (
            has_items,
            core.settings.popup_style,
            core.settings.popup_position,
            core.settings.sound_enabled,
            core.settings.popup_mascot_size,
        )
    };

    if !has_items {
        return;
    }

    let (logical_w, logical_h) = match popup_style {
        PopupStyle::Mascot => {
            let m = (popup_mascot_size as f64).clamp(88.0, 240.0);
            ((316.0 + m).clamp(420.0, 580.0), (m + 90.0).max(216.0))
        }
        PopupStyle::Minimal => (368.0_f64, 158.0_f64),
    };

    let scale = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .or_else(|| {
            app.get_webview_window(POPUP_WINDOW_LABEL)
                .and_then(|w| w.scale_factor().ok())
        })
        .unwrap_or(1.0);
    let phys_w = (logical_w * scale).round() as i32;
    let phys_h = (logical_h * scale).round() as i32;
    let primary = win32::primary_monitor_work_area();
    let (x, y) = win32::compute_popup_origin(popup_position, phys_w, phys_h, primary);

    if let Some(existing) = app.get_webview_window(POPUP_WINDOW_LABEL) {
        let _ = existing.set_size(PhysicalSize::new(phys_w as u32, phys_h as u32));
        if let Some(hwnd) = window_hwnd(&existing) {
            win32::apply_popup_noactivate_topmost(hwnd, x, y);
        } else {
            let _ = existing.set_position(PhysicalPosition::new(x, y));
            let _ = existing.show();
        }
        emit_state_changed(app);
    } else {
        let builder = WebviewWindowBuilder::new(
            app,
            POPUP_WINDOW_LABEL,
            WebviewUrl::App("index.html#popup".into()),
        )
        .title("DeskTodo Reminder")
        .inner_size(logical_w, logical_h)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .resizable(false)
        .visible(false);

        if let Ok(win) = builder.build() {
            let _ = win.set_position(PhysicalPosition::new(x, y));
            if let Some(hwnd) = window_hwnd(&win) {
                win32::apply_popup_noactivate_topmost(hwnd, x, y);
            } else {
                let _ = win.show();
            }
            emit_state_changed(app);
        }
    }

    if newly_triggered && sound_enabled {
        win32::play_subtle_chime();
    }
}

pub fn reassert_reminder_popup_if_open(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(POPUP_WINDOW_LABEL) {
        if let Some(hwnd) = window_hwnd(&win) {
            win32::reassert_popup_topmost(hwnd);
        }
    }
}

pub fn destroy_reminder_popup_if_empty(app: &AppHandle) {
    let is_empty = {
        let state = app.state::<AppState>();
        let core = state.core.lock().unwrap();
        core.active_popup_queue.is_empty() && core.test_reminder.is_none()
    };
    if is_empty {
        if let Some(win) = app.get_webview_window(POPUP_WINDOW_LABEL) {
            let _ = win.destroy();
        }
    }
}

pub fn open_settings_window(app: &AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }

    WebviewWindowBuilder::new(
        app,
        SETTINGS_WINDOW_LABEL,
        WebviewUrl::App("index.html#settings".into()),
    )
    .title("DeskTodo 设置")
    .inner_size(740.0, 590.0)
    .min_inner_size(640.0, 480.0)
    .center()
    .resizable(true)
    .build()
    .map_err(|e| format!("无法打开设置窗口: {e}"))?;

    Ok(())
}

pub fn sync_autostart(app: &AppHandle, enabled: bool) {
    let autolaunch = app.autolaunch();
    if enabled {
        let _ = autolaunch.enable();
    } else {
        let _ = autolaunch.disable();
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show_desktop", "显示/置前桌面清单", true, None::<&str>)?;
    let add_item = MenuItem::with_id(app, "quick_add", "快速新建待办", true, None::<&str>)?;
    let test_item = MenuItem::with_id(app, "test_popup", "测试提醒弹窗", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;
    let lock_item = MenuItem::with_id(app, "toggle_lock", "锁定/解锁桌面位置", true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "open_settings", "打开设置", true, None::<&str>)?;
    let autostart_item = MenuItem::with_id(app, "toggle_autostart", "切换开机自启", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &add_item,
            &test_item,
            &sep1,
            &lock_item,
            &settings_item,
            &autostart_item,
            &sep2,
            &quit_item,
        ],
    )?;

    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/icon.png"))?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .tooltip("DeskTodo 桌面清单")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show_desktop" => show_desktop_widget(app),
            "quick_add" => {
                show_desktop_widget(app);
                let _ = app.emit_to(DESKTOP_WINDOW_LABEL, "focus-quick-add", ());
            }
            "test_popup" => {
                let h = app.clone();
                tauri::async_runtime::spawn(async move {
                    trigger_test_reminder_internal(&h);
                });
            }
            "toggle_lock" => {
                let state = app.state::<AppState>();
                {
                    let mut core = state.core.lock().unwrap();
                    core.settings.locked = !core.settings.locked;
                    let _ = state.storage.save_settings(&core.settings);
                }
                emit_state_changed(app);
            }
            "open_settings" => {
                let h = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = open_settings_window(&h);
                });
            }
            "toggle_autostart" => {
                let enabled = {
                    let state = app.state::<AppState>();
                    let mut core = state.core.lock().unwrap();
                    core.settings.auto_start = !core.settings.auto_start;
                    let _ = state.storage.save_settings(&core.settings);
                    core.settings.auto_start
                };
                sync_autostart(app, enabled);
                emit_state_changed(app);
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_desktop_widget(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}
}

#[cfg(not(desktop))]
mod imp {
    use tauri::AppHandle;

    use super::emit_state_changed;
    use crate::models::WidgetBounds;

    pub fn settings_window_hwnd(_app: &AppHandle) -> isize {
        0
    }

    pub fn resize_desktop_widget_logical(
        _app: &AppHandle,
        _width: u32,
        _height: u32,
    ) -> Option<WidgetBounds> {
        None
    }

    pub fn reapply_desktop_layer_mode(_app: &AppHandle) {}

    pub fn open_or_update_reminder_popup(app: &AppHandle, _newly_triggered: bool) {
        emit_state_changed(app);
    }

    pub fn destroy_reminder_popup_if_empty(_app: &AppHandle) {}

    pub fn open_settings_window(_app: &AppHandle) -> Result<(), String> {
        Ok(())
    }

    pub fn sync_autostart(_app: &AppHandle, _enabled: bool) {}
}

pub use imp::{
    destroy_reminder_popup_if_empty, open_or_update_reminder_popup, open_settings_window,
    reapply_desktop_layer_mode, resize_desktop_widget_logical, settings_window_hwnd,
    sync_autostart,
};

#[cfg(desktop)]
pub use imp::{
    reassert_reminder_popup_if_open, setup_desktop_widget, setup_tray, show_desktop_widget,
};

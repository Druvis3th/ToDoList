pub mod commands;
pub mod holidays;
pub mod models;
pub mod scheduler;
pub mod storage;
pub mod win32;
pub mod windows;

use std::time::Duration;
use tauri::Manager;

use crate::commands::AppState;
use crate::storage::Storage;

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            windows::show_desktop_widget(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve app_data_dir");
            let storage = Storage::new(app_data_dir).expect("failed to init local storage");
            let state = AppState::load(storage);
            app.manage(state);

            let handle = app.handle().clone();
            windows::setup_desktop_widget(&handle);
            windows::setup_tray(&handle)?;

            // Run initial daily reset & overdue catch-up on startup
            {
                let st = handle.state::<AppState>();
                let (changed, newly_due) = st.run_scheduler_pass();
                if newly_due {
                    windows::open_or_update_reminder_popup(&handle, true);
                } else if changed {
                    windows::emit_state_changed(&handle);
                }
            }

            // Spawn lightweight 1-second reminder ticker
            let tick_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut interval = tokio::time::interval(Duration::from_secs(1));
                loop {
                    interval.tick().await;
                    let st = tick_handle.state::<AppState>();
                    let (changed, newly_due) = st.run_scheduler_pass();
                    if newly_due {
                        windows::open_or_update_reminder_popup(&tick_handle, true);
                    } else if changed {
                        windows::destroy_reminder_popup_if_empty(&tick_handle);
                        windows::emit_state_changed(&tick_handle);
                    }
                }
            });

            // Listen for Windows lock-screen unlock & sleep wake events
            let unlock_handle = handle.clone();
            win32::start_session_unlock_listener(move || {
                let h = unlock_handle.clone();
                let h_inner = h.clone();
                let _ = h.run_on_main_thread(move || {
                    let st = h_inner.state::<AppState>();
                    let (changed, newly_due) = st.run_scheduler_pass();
                    if newly_due {
                        windows::open_or_update_reminder_popup(&h_inner, true);
                    } else {
                        windows::reassert_reminder_popup_if_open(&h_inner);
                        if changed {
                            windows::emit_state_changed(&h_inner);
                        }
                    }
                });
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_snapshot,
            commands::create_task,
            commands::update_task,
            commands::delete_task,
            commands::toggle_task_complete,
            commands::toggle_task_pin,
            commands::complete_reminder,
            commands::snooze_reminder,
            commands::dismiss_test_or_empty_popup,
            commands::trigger_test_reminder,
            commands::update_settings,
            commands::save_widget_bounds,
            commands::add_custom_mascot,
            commands::update_mascot,
            commands::delete_mascot,
            commands::import_holiday_calendar,
            commands::open_settings_window,
        ])
        .run(tauri::generate_context!())
        .expect("error while running DeskTodo");
}

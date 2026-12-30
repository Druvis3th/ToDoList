use std::fs;
use std::path::Path;
use std::sync::Mutex;

use chrono::{Local, NaiveDate};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::models::{
    ActiveReminderItem, AppSnapshot, HolidayCalendar, Mascot, MascotLines, MascotStore,
    PopupPayload, RepeatRule, ScheduledNotificationHint, Settings, Task, TaskStore, WidgetBounds,
};
use crate::scheduler::{
    build_active_reminder_items, complete_task_in_store, compute_upcoming_notifications,
    evaluate_due_reminders, parse_hhmm, reset_for_new_day, snooze_task_in_store,
};
use crate::storage::Storage;
use crate::windows;

pub struct CoreState {
    pub tasks: TaskStore,
    pub settings: Settings,
    pub mascots: MascotStore,
    pub holidays: HolidayCalendar,
    pub active_popup_queue: Vec<String>,
    pub test_reminder: Option<ActiveReminderItem>,
}

pub struct AppState {
    pub storage: Storage,
    pub core: Mutex<CoreState>,
}

impl AppState {
    pub fn load(storage: Storage) -> Self {
        let tasks = storage.load_tasks();
        let settings = storage.load_settings();
        let mascots = storage.load_mascots();
        let holidays = storage.load_holidays();

        Self {
            storage,
            core: Mutex::new(CoreState {
                tasks,
                settings,
                mascots,
                holidays,
                active_popup_queue: Vec::new(),
                test_reminder: None,
            }),
        }
    }

    pub fn snapshot(&self) -> AppSnapshot {
        let core = self.core.lock().unwrap();
        let today = Local::now().date_naive();
        let mut items = build_active_reminder_items(&core.tasks, &core.active_popup_queue, today);
        if let Some(ref test_item) = core.test_reminder {
            items.push(test_item.clone());
        }
        AppSnapshot {
            tasks: core.tasks.tasks.clone(),
            settings: core.settings.clone(),
            mascots: core.mascots.mascots.clone(),
            holidays: core.holidays.clone(),
            popup: PopupPayload { items },
            today: today.format("%Y-%m-%d").to_string(),
        }
    }

    pub fn run_scheduler_pass(&self) -> (bool, bool) {
        let now = Local::now();
        let today = now.date_naive();
        let mut guard = self.core.lock().unwrap();
        let core = &mut *guard;
        let reset_changed = reset_for_new_day(&mut core.tasks, &mut core.active_popup_queue, today);
        let holidays = core.holidays.clone();
        let tick = evaluate_due_reminders(&mut core.tasks, &mut core.active_popup_queue, now, &holidays);

        let store_dirty = reset_changed || tick.store_changed;
        if store_dirty {
            let _ = self.storage.save_tasks(&core.tasks);
        }
        let newly_due = !tick.newly_due.is_empty();
        let state_changed = store_dirty || newly_due || !tick.removed_from_queue.is_empty();
        (state_changed, newly_due)
    }
}

pub fn sanitize_task_title(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("待办标题不能为空".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_optional_time(time: Option<String>) -> Result<Option<String>, String> {
    match time {
        None => Ok(None),
        Some(t) if t.trim().is_empty() => Ok(None),
        Some(t) => {
            let parsed = parse_hhmm(&t).ok_or_else(|| "提醒时间格式必须为 HH:mm".to_string())?;
            Ok(Some(parsed.format("%H:%M").to_string()))
        }
    }
}

fn validate_optional_date(date: Option<String>) -> Result<Option<String>, String> {
    match date {
        None => Ok(None),
        Some(d) if d.trim().is_empty() => Ok(None),
        Some(d) => {
            let parsed = NaiveDate::parse_from_str(d.trim(), "%Y-%m-%d")
                .map_err(|_| "日期格式必须为 YYYY-MM-DD".to_string())?;
            Ok(Some(parsed.format("%Y-%m-%d").to_string()))
        }
    }
}

pub fn remove_mascot_from_store(store: &mut MascotStore, id: &str) -> Result<String, String> {
    let idx = store
        .mascots
        .iter()
        .position(|m| m.id == id)
        .ok_or_else(|| "未找到该角色".to_string())?;
    if store.mascots[idx].builtin {
        return Err("内置角色不可删除".to_string());
    }
    let removed = store.mascots.remove(idx);
    Ok(removed.image_source)
}

pub fn resolve_onetime_default_date(
    clean_time: Option<&str>,
    clean_date: Option<String>,
    now: chrono::DateTime<Local>,
) -> Option<String> {
    if clean_date.is_some() {
        return clean_date;
    }
    let time_str = clean_time?;
    let today = now.date_naive();
    let target_date = match parse_hhmm(time_str) {
        Some(t) if t <= now.time() => today.succ_opt().unwrap_or(today),
        _ => today,
    };
    Some(target_date.format("%Y-%m-%d").to_string())
}

pub fn apply_task_edit(
    task: &mut Task,
    clean_title: String,
    clean_time: Option<String>,
    clean_date: Option<String>,
    repeat: RepeatRule,
    pinned: bool,
    now_ts: i64,
) -> bool {
    let schedule_changed =
        task.reminder_time != clean_time || task.reminder_date != clean_date || task.repeat != repeat;
    task.title = clean_title;
    task.pinned = pinned;
    task.reminder_time = clean_time;
    task.reminder_date = clean_date;
    task.repeat = repeat;
    if schedule_changed {
        task.snoozed_until = None;
        task.snooze_count = 0;
        task.schedule_updated_at = Some(now_ts);
    }
    schedule_changed
}

pub fn merge_settings_preserving_bounds(
    mut incoming: Settings,
    existing_bounds: Option<WidgetBounds>,
) -> Settings {
    if existing_bounds.is_some() {
        incoming.widget_bounds = existing_bounds;
    }
    incoming
}

pub fn clamp_settings_values(settings: &mut Settings) {
    settings.opacity = settings.opacity.clamp(0.0, 0.98);
    settings.default_snooze_minutes = settings.default_snooze_minutes.clamp(1, 120);
    settings.desktop_mascot_size = settings.desktop_mascot_size.clamp(44, 180);
    settings.popup_mascot_size = settings.popup_mascot_size.clamp(88, 240);
}

#[tauri::command]
pub fn get_snapshot(state: State<'_, AppState>) -> AppSnapshot {
    state.snapshot()
}

#[tauri::command]
pub fn is_mobile() -> bool {
    cfg!(mobile)
}

#[tauri::command]
pub fn get_upcoming_notifications(state: State<'_, AppState>) -> Vec<ScheduledNotificationHint> {
    let core = state.core.lock().unwrap();
    compute_upcoming_notifications(&core.tasks, Local::now(), &core.holidays, 30)
}

#[tauri::command]
pub async fn create_task(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    reminder_time: Option<String>,
    reminder_date: Option<String>,
    repeat: RepeatRule,
    pinned: bool,
) -> Result<AppSnapshot, String> {
    let clean_title = sanitize_task_title(&title)?;
    let clean_time = validate_optional_time(reminder_time)?;
    let mut clean_date = validate_optional_date(reminder_date)?;
    let now = Local::now();

    if repeat == RepeatRule::None {
        clean_date = resolve_onetime_default_date(clean_time.as_deref(), clean_date, now);
    } else {
        clean_date = None;
    }

    let task = Task {
        id: Uuid::new_v4().to_string(),
        title: clean_title,
        pinned,
        reminder_time: clean_time,
        reminder_date: clean_date,
        repeat,
        completed: false,
        completed_date: None,
        snoozed_until: None,
        snooze_count: 0,
        created_at: now.timestamp(),
        schedule_updated_at: None,
    };

    {
        let mut core = state.core.lock().unwrap();
        core.tasks.tasks.push(task);
        state.storage.save_tasks(&core.tasks)?;
    }

    let (_, newly_due) = state.run_scheduler_pass();
    if newly_due {
        windows::open_or_update_reminder_popup(&app, true);
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub async fn update_task(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    title: String,
    reminder_time: Option<String>,
    reminder_date: Option<String>,
    repeat: RepeatRule,
    pinned: bool,
) -> Result<AppSnapshot, String> {
    let clean_title = sanitize_task_title(&title)?;
    let clean_time = validate_optional_time(reminder_time)?;
    let mut clean_date = validate_optional_date(reminder_date)?;
    let now = Local::now();

    if repeat == RepeatRule::None {
        clean_date = resolve_onetime_default_date(clean_time.as_deref(), clean_date, now);
    } else {
        clean_date = None;
    }

    let schedule_changed = {
        let mut core = state.core.lock().unwrap();
        let task = core
            .tasks
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or_else(|| "未找到该待办".to_string())?;
        let changed = apply_task_edit(
            task,
            clean_title,
            clean_time,
            clean_date,
            repeat,
            pinned,
            now.timestamp(),
        );
        if changed {
            core.active_popup_queue.retain(|q| q != &id);
        }
        state.storage.save_tasks(&core.tasks)?;
        changed
    };

    if schedule_changed {
        let (_, newly_due) = state.run_scheduler_pass();
        if newly_due {
            windows::open_or_update_reminder_popup(&app, true);
        } else {
            windows::destroy_reminder_popup_if_empty(&app);
        }
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub async fn delete_task(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSnapshot, String> {
    {
        let mut core = state.core.lock().unwrap();
        core.tasks.tasks.retain(|t| t.id != id);
        core.active_popup_queue.retain(|q| q != &id);
        state.storage.save_tasks(&core.tasks)?;
    }
    windows::destroy_reminder_popup_if_empty(&app);
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub async fn toggle_task_complete(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSnapshot, String> {
    let today = Local::now().date_naive();
    {
        let mut core = state.core.lock().unwrap();
        let is_done = core
            .tasks
            .tasks
            .iter()
            .find(|t| t.id == id)
            .map(|t| t.completed)
            .ok_or_else(|| "未找到该待办".to_string())?;

        if is_done {
            if let Some(t) = core.tasks.tasks.iter_mut().find(|t| t.id == id) {
                t.completed = false;
                t.completed_date = None;
            }
        } else {
            let mut queue = std::mem::take(&mut core.active_popup_queue);
            let res = complete_task_in_store(&mut core.tasks, &mut queue, &id, today);
            core.active_popup_queue = queue;
            res?;
        }
        state.storage.save_tasks(&core.tasks)?;
    }
    windows::destroy_reminder_popup_if_empty(&app);
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn toggle_task_pin(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSnapshot, String> {
    {
        let mut core = state.core.lock().unwrap();
        let task = core
            .tasks
            .tasks
            .iter_mut()
            .find(|t| t.id == id)
            .ok_or_else(|| "未找到该待办".to_string())?;
        task.pinned = !task.pinned;
        state.storage.save_tasks(&core.tasks)?;
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn complete_reminder(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
) -> Result<AppSnapshot, String> {
    let today = Local::now().date_naive();
    {
        let mut core = state.core.lock().unwrap();
        if core
            .test_reminder
            .as_ref()
            .map(|t| t.task_id == task_id)
            .unwrap_or(false)
        {
            core.test_reminder = None;
        } else {
            let mut queue = std::mem::take(&mut core.active_popup_queue);
            let res = complete_task_in_store(&mut core.tasks, &mut queue, &task_id, today);
            core.active_popup_queue = queue;
            res?;
            state.storage.save_tasks(&core.tasks)?;
        }
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub async fn snooze_reminder(
    app: AppHandle,
    state: State<'_, AppState>,
    task_id: String,
    minutes: u32,
) -> Result<AppSnapshot, String> {
    let now = Local::now();
    {
        let mut core = state.core.lock().unwrap();
        if core
            .test_reminder
            .as_ref()
            .map(|t| t.task_id == task_id)
            .unwrap_or(false)
        {
            core.test_reminder = None;
        } else {
            let mut queue = std::mem::take(&mut core.active_popup_queue);
            let res = snooze_task_in_store(&mut core.tasks, &mut queue, &task_id, now, minutes);
            core.active_popup_queue = queue;
            res?;
            state.storage.save_tasks(&core.tasks)?;
        }
    }
    windows::destroy_reminder_popup_if_empty(&app);
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub async fn dismiss_test_or_empty_popup(app: AppHandle) -> Result<(), String> {
    windows::destroy_reminder_popup_if_empty(&app);
    Ok(())
}

#[tauri::command]
pub async fn trigger_test_reminder(app: AppHandle) -> Result<(), String> {
    windows::trigger_test_reminder_internal(&app);
    Ok(())
}

#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut settings: Settings,
) -> Result<AppSnapshot, String> {
    clamp_settings_values(&mut settings);

    let (layer_changed, autostart_changed, new_autostart, popup_layout_changed) = {
        let mut core = state.core.lock().unwrap();
        let existing_bounds = core.settings.widget_bounds;
        let settings = merge_settings_preserving_bounds(settings, existing_bounds);
        let layer_changed = core.settings.desktop_layer_mode != settings.desktop_layer_mode;
        let autostart_changed = core.settings.auto_start != settings.auto_start;
        let popup_layout_changed = core.settings.popup_style != settings.popup_style
            || core.settings.popup_position != settings.popup_position
            || core.settings.popup_mascot_size != settings.popup_mascot_size;
        let new_autostart = settings.auto_start;
        core.settings = settings;
        state.storage.save_settings(&core.settings)?;
        (
            layer_changed,
            autostart_changed,
            new_autostart,
            popup_layout_changed,
        )
    };

    if layer_changed {
        windows::reapply_desktop_layer_mode(&app);
    }
    if autostart_changed {
        windows::sync_autostart(&app, new_autostart);
    }
    if popup_layout_changed {
        windows::open_or_update_reminder_popup(&app, false);
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn save_widget_bounds(
    state: State<'_, AppState>,
    bounds: WidgetBounds,
) -> Result<(), String> {
    let mut core = state.core.lock().unwrap();
    core.settings.widget_bounds = Some(bounds);
    state.storage.save_settings(&core.settings)
}

#[tauri::command]
pub async fn resize_desktop_widget(
    app: AppHandle,
    state: State<'_, AppState>,
    width: u32,
    height: u32,
) -> Result<AppSnapshot, String> {
    if let Some(bounds) = windows::resize_desktop_widget_logical(&app, width, height) {
        let mut core = state.core.lock().unwrap();
        core.settings.widget_bounds = Some(bounds);
        state.storage.save_settings(&core.settings)?;
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn add_custom_mascot(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    image_path: String,
    lines: MascotLines,
) -> Result<AppSnapshot, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("角色名称不能为空".to_string());
    }
    let id = format!("custom_{}", Uuid::new_v4().simple());
    let dest = state
        .storage
        .import_mascot_image(&id, Path::new(&image_path))?;

    let mascot = Mascot {
        id: id.clone(),
        name: clean_name.to_string(),
        builtin: false,
        image_source: dest,
        lines: sanitize_lines(lines),
    };

    {
        let mut core = state.core.lock().unwrap();
        core.mascots.mascots.push(mascot);
        core.settings.active_mascot_id = id;
        state.storage.save_mascots(&core.mascots)?;
        state.storage.save_settings(&core.settings)?;
    }

    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn add_custom_mascot_bytes(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    ext: String,
    bytes: Vec<u8>,
    lines: MascotLines,
) -> Result<AppSnapshot, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("角色名称不能为空".to_string());
    }
    let id = format!("custom_{}", Uuid::new_v4().simple());
    let dest = state.storage.import_mascot_image_bytes(&id, &ext, &bytes)?;

    let mascot = Mascot {
        id: id.clone(),
        name: clean_name.to_string(),
        builtin: false,
        image_source: dest,
        lines: sanitize_lines(lines),
    };

    {
        let mut core = state.core.lock().unwrap();
        core.mascots.mascots.push(mascot);
        core.settings.active_mascot_id = id;
        state.storage.save_mascots(&core.mascots)?;
        state.storage.save_settings(&core.settings)?;
    }

    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

fn sanitize_lines(mut lines: MascotLines) -> MascotLines {
    lines.initial.retain(|s| !s.trim().is_empty());
    lines.snooze.retain(|s| !s.trim().is_empty());
    lines.complete.retain(|s| !s.trim().is_empty());
    if lines.initial.is_empty() {
        lines.initial.push("到点啦！记得处理这件事哦～".to_string());
    }
    if lines.snooze.is_empty() {
        lines.snooze.push("已经推迟过啦，快去处理吧！".to_string());
    }
    if lines.complete.is_empty() {
        lines.complete.push("太棒啦，已完成！".to_string());
    }
    lines
}

#[tauri::command]
pub fn update_mascot(
    app: AppHandle,
    state: State<'_, AppState>,
    mascot: Mascot,
) -> Result<AppSnapshot, String> {
    let clean_name = mascot.name.trim();
    if clean_name.is_empty() {
        return Err("角色名称不能为空".to_string());
    }

    {
        let mut core = state.core.lock().unwrap();
        let target = core
            .mascots
            .mascots
            .iter_mut()
            .find(|m| m.id == mascot.id)
            .ok_or_else(|| "未找到该角色".to_string())?;
        target.name = clean_name.to_string();
        target.lines = sanitize_lines(mascot.lines);
        state.storage.save_mascots(&core.mascots)?;
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn delete_mascot(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSnapshot, String> {
    let removed_image = {
        let mut core = state.core.lock().unwrap();
        let removed_image = remove_mascot_from_store(&mut core.mascots, &id)?;
        if core.settings.active_mascot_id == id {
            core.settings.active_mascot_id = "dafeiyu".to_string();
            state.storage.save_settings(&core.settings)?;
        }
        state.storage.save_mascots(&core.mascots)?;
        removed_image
    };
    state.storage.remove_mascot_image(&removed_image);
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn import_holiday_calendar(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
) -> Result<AppSnapshot, String> {
    let raw = fs::read_to_string(&file_path).map_err(|e| format!("无法读取节假日文件: {e}"))?;
    let cal = state.storage.save_holidays_raw(&raw)?;
    {
        let mut core = state.core.lock().unwrap();
        core.holidays = cal;
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub fn import_holiday_calendar_content(
    app: AppHandle,
    state: State<'_, AppState>,
    raw_json: String,
) -> Result<AppSnapshot, String> {
    let cal = state.storage.save_holidays_raw(&raw_json)?;
    {
        let mut core = state.core.lock().unwrap();
        core.holidays = cal;
    }
    windows::emit_state_changed(&app);
    Ok(state.snapshot())
}

#[tauri::command]
pub async fn open_settings_window(app: AppHandle) -> Result<(), String> {
    windows::open_settings_window(&app)
}

#[tauri::command]
pub async fn pick_file(
    app: AppHandle,
    title: String,
    filter_name: String,
    extensions: Vec<String>,
) -> Result<Option<String>, String> {
    let hwnd_owner = windows::settings_window_hwnd(&app);
    tauri::async_runtime::spawn_blocking(move || {
        crate::win32::pick_file_dialog(hwnd_owner, &title, &filter_name, &extensions)
    })
    .await
    .map_err(|e| format!("打开文件对话框失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_validate_task_title_rejects_blank() {
        assert!(sanitize_task_title("   \t\n ").is_err());
        assert_eq!(sanitize_task_title("  打下班卡  ").unwrap(), "打下班卡");
    }

    #[test]
    fn test_delete_builtin_mascot_rejected() {
        let mut store = MascotStore::default();
        assert!(remove_mascot_from_store(&mut store, "dafeiyu").is_err());
        assert!(remove_mascot_from_store(&mut store, "hajimi").is_err());
        assert!(remove_mascot_from_store(&mut store, "xiaozhan").is_err());

        store.mascots.push(Mascot {
            id: "custom-1".into(),
            name: "测试角色".into(),
            builtin: false,
            image_source: "C:\\tmp\\custom-1.png".into(),
            lines: MascotLines {
                initial: vec!["a".into()],
                snooze: vec!["b".into()],
                complete: vec!["c".into()],
            },
        });
        let removed_path = remove_mascot_from_store(&mut store, "custom-1").unwrap();
        assert_eq!(removed_path, "C:\\tmp\\custom-1.png");
        assert!(!store.mascots.iter().any(|m| m.id == "custom-1"));
    }

    #[test]
    fn test_resolve_onetime_default_date_uses_tomorrow_when_time_passed() {
        use chrono::{NaiveTime, TimeZone};
        let now = Local
            .from_local_datetime(&chrono::NaiveDateTime::new(
                NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(),
                NaiveTime::from_hms_opt(19, 0, 0).unwrap(),
            ))
            .single()
            .unwrap();
        assert_eq!(
            resolve_onetime_default_date(Some("09:00"), None, now),
            Some("2026-12-30".to_string())
        );
        assert_eq!(
            resolve_onetime_default_date(Some("20:00"), None, now),
            Some("2026-12-29".to_string())
        );
        assert_eq!(
            resolve_onetime_default_date(Some("09:00"), Some("2026-12-29".into()), now),
            Some("2026-12-29".to_string())
        );
    }

    #[test]
    fn test_apply_task_edit_preserves_snooze_when_only_title_changes() {
        let mut task = Task {
            id: "t1".into(),
            title: "打下班卡".into(),
            pinned: false,
            reminder_time: Some("18:00".into()),
            reminder_date: None,
            repeat: RepeatRule::CnWorkday,
            completed: false,
            completed_date: None,
            snoozed_until: Some(1798550000),
            snooze_count: 1,
            created_at: 1798500000,
            schedule_updated_at: None,
        };
        let schedule_changed = apply_task_edit(
            &mut task,
            "打下班卡！".into(),
            Some("18:00".into()),
            None,
            RepeatRule::CnWorkday,
            true,
            1798545000,
        );
        assert!(!schedule_changed);
        assert_eq!(task.snoozed_until, Some(1798550000));
        assert_eq!(task.snooze_count, 1);

        let schedule_changed_2 = apply_task_edit(
            &mut task,
            "打下班卡！".into(),
            Some("17:30".into()),
            None,
            RepeatRule::CnWorkday,
            true,
            1798546000,
        );
        assert!(schedule_changed_2);
        assert!(task.snoozed_until.is_none());
        assert_eq!(task.schedule_updated_at, Some(1798546000));
    }

    #[test]
    fn test_merge_settings_always_preserves_existing_widget_bounds() {
        let existing = WidgetBounds {
            x: 1200,
            y: 40,
            width: 320,
            height: 460,
        };
        let stale = WidgetBounds {
            x: 100,
            y: 100,
            width: 320,
            height: 460,
        };
        let mut incoming = Settings::default();
        incoming.widget_bounds = Some(stale);
        let merged = merge_settings_preserving_bounds(incoming, Some(existing));
        assert_eq!(merged.widget_bounds, Some(existing));
    }

    #[test]
    fn test_clamp_settings_values_clamps_opacity_and_mascot_sizes() {
        let mut s = Settings::default();
        assert_eq!(s.desktop_mascot_size, 76);
        assert_eq!(s.popup_mascot_size, 136);
        s.opacity = -0.2;
        s.desktop_mascot_size = 999;
        s.popup_mascot_size = 10;
        clamp_settings_values(&mut s);
        assert!((s.opacity - 0.0).abs() < 0.001);
        assert_eq!(s.desktop_mascot_size, 180);
        assert_eq!(s.popup_mascot_size, 88);
    }

    #[test]
    fn test_settings_visual_style_defaults_when_missing_from_legacy_json() {
        let legacy = r#"{
            "version": 1,
            "theme": "light",
            "opacity": 0.6,
            "locked": false,
            "show_desktop_mascot": true,
            "desktop_layer_mode": "desktop_pin",
            "popup_style": "mascot",
            "active_mascot_id": "dafeiyu",
            "popup_position": "bottom_right",
            "sound_enabled": false,
            "auto_start": false,
            "default_snooze_minutes": 5,
            "widget_bounds": null
        }"#;
        let parsed: Settings = serde_json::from_str(legacy).expect("parse legacy settings");
        assert_eq!(parsed.visual_style, crate::models::VisualStyle::FloatingPills);
        assert_eq!(
            parsed.desktop_mascot_position,
            crate::models::DesktopMascotPosition::BottomRight
        );
    }
}

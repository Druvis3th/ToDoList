use chrono::{DateTime, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};

use crate::holidays::matches_repeat_on_date;
use crate::models::{
    ActiveReminderItem, HolidayCalendar, RepeatRule, ScheduledNotificationHint, Task, TaskStore,
};

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SchedulerTickResult {
    pub store_changed: bool,
    pub newly_due: Vec<String>,
    pub removed_from_queue: Vec<String>,
}

pub fn parse_hhmm(time_str: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(time_str.trim(), "%H:%M").ok()
}

fn task_created_local(task: &Task) -> Option<DateTime<Local>> {
    Local.timestamp_opt(task.created_at, 0).single()
}

fn task_schedule_anchor_local(task: &Task) -> Option<DateTime<Local>> {
    let ts = task.schedule_updated_at.unwrap_or(task.created_at);
    Local.timestamp_opt(ts, 0).single()
}

fn onetime_target_date(task: &Task) -> Option<NaiveDate> {
    if let Some(ref d) = task.reminder_date {
        if let Ok(parsed) = NaiveDate::parse_from_str(d, "%Y-%m-%d") {
            return Some(parsed);
        }
    }
    task_created_local(task).map(|dt| dt.date_naive())
}

pub fn reset_for_new_day(
    store: &mut TaskStore,
    active_queue: &mut Vec<String>,
    today: NaiveDate,
) -> bool {
    let today_str = today.format("%Y-%m-%d").to_string();
    let needs_reset = match store.last_reset_date.as_deref() {
        Some(prev) => prev < today_str.as_str(),
        None => true,
    };
    if !needs_reset {
        return false;
    }

    let mut recurring_ids = Vec::new();
    for task in &mut store.tasks {
        if task.repeat != RepeatRule::None {
            task.completed = false;
            task.completed_date = None;
            task.snoozed_until = None;
            task.snooze_count = 0;
            recurring_ids.push(task.id.clone());
        }
    }
    active_queue.retain(|id| !recurring_ids.contains(id));
    store.last_reset_date = Some(today_str);
    true
}

pub fn evaluate_due_reminders(
    store: &mut TaskStore,
    active_queue: &mut Vec<String>,
    now: DateTime<Local>,
    cal: &HolidayCalendar,
) -> SchedulerTickResult {
    let mut result = SchedulerTickResult::default();
    let today = now.date_naive();
    let now_naive = now.naive_local();
    let now_ts = now.timestamp();

    // Prune deleted or completed items from active_queue
    let before_queue = active_queue.clone();
    active_queue.retain(|id| {
        store
            .tasks
            .iter()
            .any(|t| t.id == *id && !t.completed && t.reminder_time.is_some())
    });
    for id in before_queue {
        if !active_queue.contains(&id) {
            result.removed_from_queue.push(id);
        }
    }

    for task in &mut store.tasks {
        if task.completed || active_queue.contains(&task.id) {
            continue;
        }
        let Some(ref time_str) = task.reminder_time else {
            continue;
        };
        let Some(scheduled_time) = parse_hhmm(time_str) else {
            continue;
        };

        if let Some(snooze_ts) = task.snoozed_until {
            if now_ts >= snooze_ts {
                task.snoozed_until = None;
                result.store_changed = true;
                active_queue.push(task.id.clone());
                result.newly_due.push(task.id.clone());
            }
            continue;
        }

        let is_due = match task.repeat {
            RepeatRule::None => match onetime_target_date(task) {
                Some(target_date) => NaiveDateTime::new(target_date, scheduled_time) <= now_naive,
                None => false,
            },
            _ => {
                if !matches_repeat_on_date(&task.repeat, today, cal) {
                    false
                } else {
                    let anchor_after_today_slot = task_schedule_anchor_local(task)
                        .map(|cdt| cdt.date_naive() == today && cdt.time() > scheduled_time)
                        .unwrap_or(false);
                    if anchor_after_today_slot {
                        false
                    } else {
                        NaiveDateTime::new(today, scheduled_time) <= now_naive
                    }
                }
            }
        };

        if is_due {
            active_queue.push(task.id.clone());
            result.newly_due.push(task.id.clone());
        }
    }

    result
}

pub fn complete_task_in_store(
    store: &mut TaskStore,
    active_queue: &mut Vec<String>,
    task_id: &str,
    today: NaiveDate,
) -> Result<bool, String> {
    let task = store
        .tasks
        .iter_mut()
        .find(|t| t.id == task_id)
        .ok_or_else(|| format!("未找到任务: {task_id}"))?;

    let today_str = today.format("%Y-%m-%d").to_string();
    let changed = !task.completed
        || task.completed_date.as_deref() != Some(today_str.as_str())
        || task.snoozed_until.is_some()
        || task.snooze_count != 0;

    task.completed = true;
    task.completed_date = Some(today_str);
    task.snoozed_until = None;
    task.snooze_count = 0;

    let queue_before = active_queue.len();
    active_queue.retain(|id| id != task_id);
    Ok(changed || active_queue.len() != queue_before)
}

pub fn snooze_task_in_store(
    store: &mut TaskStore,
    active_queue: &mut Vec<String>,
    task_id: &str,
    now: DateTime<Local>,
    minutes: u32,
) -> Result<bool, String> {
    let mins = minutes.clamp(1, 240);
    let task = store
        .tasks
        .iter_mut()
        .find(|t| t.id == task_id)
        .ok_or_else(|| format!("未找到任务: {task_id}"))?;

    if task.completed {
        active_queue.retain(|id| id != task_id);
        return Ok(false);
    }

    if !active_queue.iter().any(|id| id == task_id) {
        return Ok(false);
    }

    task.snoozed_until = Some(now.timestamp() + (mins as i64) * 60);
    task.snooze_count = task.snooze_count.saturating_add(1);
    active_queue.retain(|id| id != task_id);
    Ok(true)
}

pub fn build_active_reminder_items(
    store: &TaskStore,
    active_queue: &[String],
    today: NaiveDate,
) -> Vec<ActiveReminderItem> {
    active_queue
        .iter()
        .filter_map(|id| store.tasks.iter().find(|t| t.id == *id && !t.completed))
        .map(|t| {
            let is_overdue = t.repeat == RepeatRule::None
                && onetime_target_date(t).map(|d| d < today).unwrap_or(false);
            ActiveReminderItem {
                task_id: t.id.clone(),
                title: t.title.clone(),
                reminder_time: t.reminder_time.clone().unwrap_or_default(),
                snooze_count: t.snooze_count,
                is_overdue,
                is_test: false,
            }
        })
        .collect()
}

fn local_datetime_ms(date: NaiveDate, time: NaiveTime) -> Option<i64> {
    let ndt = NaiveDateTime::new(date, time);
    Local
        .from_local_datetime(&ndt)
        .earliest()
        .map(|dt| dt.timestamp_millis())
}

/// Computes upcoming future local notification / native overlay trigger times
/// (used by mobile OS scheduling so reminders still fire across apps & after days offline).
pub fn compute_upcoming_notifications(
    store: &TaskStore,
    now: DateTime<Local>,
    cal: &HolidayCalendar,
    horizon_days: i64,
) -> Vec<ScheduledNotificationHint> {
    const MAX_OCCURRENCES_PER_RECURRING_TASK: usize = 5;
    let now_ts = now.timestamp();
    let now_ms = now.timestamp_millis();
    let today = now.date_naive();
    let max_days = horizon_days.clamp(1, 90);
    let mut out = Vec::new();

    for task in &store.tasks {
        let Some(ref time_str) = task.reminder_time else {
            continue;
        };
        let Some(scheduled_time) = parse_hhmm(time_str) else {
            continue;
        };

        let is_recurring = !matches!(task.repeat, RepeatRule::None);
        if task.completed && !is_recurring {
            continue;
        }

        let mut start_offset: i64 = if task.completed { 1 } else { 0 };

        if !task.completed {
            if let Some(snooze_ts) = task.snoozed_until {
                if snooze_ts > now_ts {
                    out.push(ScheduledNotificationHint {
                        task_id: task.id.clone(),
                        title: task.title.clone(),
                        reminder_time: time_str.clone(),
                        trigger_at_ms: snooze_ts * 1000,
                        is_snooze: true,
                        snooze_count: task.snooze_count,
                    });
                    if !is_recurring {
                        continue;
                    }
                    // For recurring tasks currently snoozed today, still schedule future days
                    start_offset = 1;
                } else if !is_recurring {
                    continue;
                }
            }
        }

        match task.repeat {
            RepeatRule::None => {
                if let Some(trigger_at_ms) = onetime_target_date(task)
                    .and_then(|d| local_datetime_ms(d, scheduled_time))
                    .filter(|&ms| ms > now_ms)
                {
                    out.push(ScheduledNotificationHint {
                        task_id: task.id.clone(),
                        title: task.title.clone(),
                        reminder_time: time_str.clone(),
                        trigger_at_ms,
                        is_snooze: false,
                        snooze_count: 0,
                    });
                }
            }
            _ => {
                let mut scheduled_for_task = 0usize;
                for offset in start_offset..=max_days {
                    let candidate = today + Duration::days(offset);
                    if !matches_repeat_on_date(&task.repeat, candidate, cal) {
                        continue;
                    }
                    if offset == 0 {
                        let anchor_after_today_slot = task_schedule_anchor_local(task)
                            .map(|cdt| cdt.date_naive() == today && cdt.time() > scheduled_time)
                            .unwrap_or(false);
                        if anchor_after_today_slot {
                            continue;
                        }
                    }
                    if let Some(trigger_at_ms) = local_datetime_ms(candidate, scheduled_time) {
                        if trigger_at_ms > now_ms {
                            out.push(ScheduledNotificationHint {
                                task_id: task.id.clone(),
                                title: task.title.clone(),
                                reminder_time: time_str.clone(),
                                trigger_at_ms,
                                is_snooze: false,
                                snooze_count: 0,
                            });
                            scheduled_for_task += 1;
                            if scheduled_for_task >= MAX_OCCURRENCES_PER_RECURRING_TASK {
                                break;
                            }
                        }
                    }
                }
            }
        }
    }

    out.sort_by_key(|n| n.trigger_at_ms);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::holidays::default_cn_holidays;

    fn local_dt(y: i32, m: u32, d: u32, hh: u32, mm: u32) -> DateTime<Local> {
        let ndt = NaiveDateTime::new(
            NaiveDate::from_ymd_opt(y, m, d).unwrap(),
            NaiveTime::from_hms_opt(hh, mm, 0).unwrap(),
        );
        Local.from_local_datetime(&ndt).single().unwrap()
    }

    fn make_task(
        id: &str,
        title: &str,
        time: Option<&str>,
        date: Option<&str>,
        repeat: RepeatRule,
        created: DateTime<Local>,
    ) -> Task {
        Task {
            id: id.into(),
            title: title.into(),
            pinned: false,
            reminder_time: time.map(Into::into),
            reminder_date: date.map(Into::into),
            repeat,
            completed: false,
            completed_date: None,
            snoozed_until: None,
            snooze_count: 0,
            created_at: created.timestamp(),
            schedule_updated_at: None,
        }
    }

    #[test]
    fn test_midnight_unconditionally_resets_completed_snoozed_and_unacked_recurring_tasks() {
        let created = local_dt(2026, 12, 28, 9, 0);
        let mut t_completed =
            make_task("r1", "打卡1", Some("18:00"), None, RepeatRule::CnWorkday, created);
        t_completed.completed = true;
        t_completed.completed_date = Some("2026-12-28".into());

        let mut t_snoozed =
            make_task("r2", "打卡2", Some("18:00"), None, RepeatRule::Daily, created);
        t_snoozed.snoozed_until = Some(local_dt(2026, 12, 28, 18, 10).timestamp());
        t_snoozed.snooze_count = 2;

        let t_unacked =
            make_task("r3", "打卡3", Some("18:00"), None, RepeatRule::Daily, created);
        let t_once = make_task(
            "o1",
            "单次逾期",
            Some("15:00"),
            Some("2026-12-28"),
            RepeatRule::None,
            created,
        );

        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-28".into()),
            tasks: vec![t_completed, t_snoozed, t_unacked, t_once],
        };
        let mut queue = vec!["r3".into(), "o1".into()];

        let changed = reset_for_new_day(
            &mut store,
            &mut queue,
            NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(),
        );
        assert!(changed);
        assert_eq!(store.last_reset_date.as_deref(), Some("2026-12-29"));
        for id in ["r1", "r2", "r3"] {
            let t = store.tasks.iter().find(|t| t.id == id).unwrap();
            assert!(!t.completed);
            assert!(t.completed_date.is_none());
            assert!(t.snoozed_until.is_none());
            assert_eq!(t.snooze_count, 0);
        }
        assert!(!queue.contains(&"r3".to_string()));
        assert!(queue.contains(&"o1".to_string()));
    }

    #[test]
    fn test_recurring_task_created_after_scheduled_time_does_not_fire_same_day() {
        let cal = default_cn_holidays();
        let created_late = local_dt(2026, 12, 29, 19, 0);
        let t = make_task(
            "r1",
            "打下班卡",
            Some("18:00"),
            None,
            RepeatRule::CnWorkday,
            created_late,
        );
        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![t],
        };
        let mut queue = vec![];

        let res1 =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 19, 1), &cal);
        assert!(res1.newly_due.is_empty());
        assert!(queue.is_empty());

        let res2 =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 30, 18, 0), &cal);
        assert_eq!(res2.newly_due, vec!["r1".to_string()]);
        assert_eq!(queue, vec!["r1".to_string()]);
    }

    #[test]
    fn test_same_day_restart_re_queues_unacknowledged_due_task() {
        let cal = default_cn_holidays();
        let created = local_dt(2026, 12, 29, 9, 0);
        let t = make_task(
            "r1",
            "打下班卡",
            Some("18:00"),
            None,
            RepeatRule::CnWorkday,
            created,
        );
        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![t],
        };
        let mut queue = vec![];

        let res1 =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 18, 5), &cal);
        assert_eq!(res1.newly_due, vec!["r1".to_string()]);
        assert_eq!(queue.len(), 1);

        let res2 =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 18, 6), &cal);
        assert!(res2.newly_due.is_empty());
        assert_eq!(queue.len(), 1);
    }

    #[test]
    fn test_overdue_onetime_task_from_past_day_fires_with_overdue_flag() {
        let cal = default_cn_holidays();
        let created = local_dt(2026, 12, 28, 10, 0);
        let t = make_task(
            "o1",
            "提交报销",
            Some("15:00"),
            Some("2026-12-28"),
            RepeatRule::None,
            created,
        );
        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![t],
        };
        let mut queue = vec![];

        let res =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 9, 0), &cal);
        assert_eq!(res.newly_due, vec!["o1".to_string()]);

        let items = build_active_reminder_items(
            &store,
            &queue,
            NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(),
        );
        assert_eq!(items.len(), 1);
        assert!(items[0].is_overdue);
    }

    #[test]
    fn test_snooze_and_idempotent_double_complete() {
        let cal = default_cn_holidays();
        let created = local_dt(2026, 12, 29, 9, 0);
        let t = make_task(
            "r1",
            "打下班卡",
            Some("18:00"),
            None,
            RepeatRule::CnWorkday,
            created,
        );
        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![t],
        };
        let mut queue = vec!["r1".into()];

        snooze_task_in_store(&mut store, &mut queue, "r1", local_dt(2026, 12, 29, 18, 0), 5)
            .unwrap();
        assert!(queue.is_empty());
        assert_eq!(store.tasks[0].snooze_count, 1);

        let r_early =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 18, 4), &cal);
        assert!(r_early.newly_due.is_empty());

        let r_due =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 18, 5), &cal);
        assert_eq!(r_due.newly_due, vec!["r1".to_string()]);
        assert_eq!(store.tasks[0].snooze_count, 1);
        assert!(store.tasks[0].snoozed_until.is_none());

        let today = NaiveDate::from_ymd_opt(2026, 12, 29).unwrap();
        complete_task_in_store(&mut store, &mut queue, "r1", today).unwrap();
        complete_task_in_store(&mut store, &mut queue, "r1", today).unwrap();
        assert!(store.tasks[0].completed);
        assert!(queue.is_empty());

        let r_after =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 18, 6), &cal);
        assert!(r_after.newly_due.is_empty());
    }

    #[test]
    fn test_double_snooze_when_not_in_active_queue_is_idempotent() {
        let created = local_dt(2026, 12, 29, 9, 0);
        let t = make_task(
            "r1",
            "打下班卡",
            Some("18:00"),
            None,
            RepeatRule::CnWorkday,
            created,
        );
        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![t],
        };
        let mut queue = vec!["r1".into()];

        let first =
            snooze_task_in_store(&mut store, &mut queue, "r1", local_dt(2026, 12, 29, 18, 0), 5)
                .unwrap();
        let second =
            snooze_task_in_store(&mut store, &mut queue, "r1", local_dt(2026, 12, 29, 18, 0), 5)
                .unwrap();
        assert!(first);
        assert!(!second);
        assert_eq!(store.tasks[0].snooze_count, 1);
    }

    #[test]
    fn test_recurring_task_edited_to_earlier_time_today_does_not_fire_immediately() {
        let cal = default_cn_holidays();
        let created = local_dt(2026, 12, 29, 9, 0);
        let mut t = make_task(
            "r1",
            "打下班卡",
            Some("18:00"),
            None,
            RepeatRule::CnWorkday,
            created,
        );
        // Simulate schedule updated at 19:00 on 2026-12-29
        t.schedule_updated_at = Some(local_dt(2026, 12, 29, 19, 0).timestamp());
        let mut store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-29".into()),
            tasks: vec![t],
        };
        let mut queue = vec![];

        let res_today =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 29, 19, 1), &cal);
        assert!(res_today.newly_due.is_empty());

        let res_next_day =
            evaluate_due_reminders(&mut store, &mut queue, local_dt(2026, 12, 30, 18, 0), &cal);
        assert_eq!(res_next_day.newly_due, vec!["r1".to_string()]);
    }

    #[test]
    fn test_compute_upcoming_notifications_respects_workdays_and_snooze() {
        let cal = default_cn_holidays();
        let created = local_dt(2026, 12, 30, 9, 0);
        let t_workday = make_task(
            "w1",
            "打下班卡",
            Some("18:00"),
            None,
            RepeatRule::CnWorkday,
            created,
        );
        let mut t_snoozed = make_task(
            "s1",
            "喝水",
            Some("10:00"),
            None,
            RepeatRule::Daily,
            created,
        );
        t_snoozed.snoozed_until = Some(local_dt(2026, 12, 30, 10, 15).timestamp());
        t_snoozed.snooze_count = 1;
        let t_done_once = Task {
            completed: true,
            ..make_task("d1", "一次性已完成", Some("12:00"), None, RepeatRule::None, created)
        };
        let t_done_daily = Task {
            completed: true,
            ..make_task("d2", "每日已完成", Some("11:00"), None, RepeatRule::Daily, created)
        };

        let store = TaskStore {
            version: 1,
            last_reset_date: Some("2026-12-30".into()),
            tasks: vec![t_workday, t_snoozed, t_done_once, t_done_daily],
        };

        let upcoming =
            compute_upcoming_notifications(&store, local_dt(2026, 12, 30, 10, 5), &cal, 30);

        // One-time completed task must never be scheduled
        assert!(!upcoming.iter().any(|n| n.task_id == "d1"));

        // First item is today's snoozed reminder
        assert_eq!(upcoming[0].task_id, "s1");
        assert!(upcoming[0].is_snooze);
        assert_eq!(upcoming[0].snooze_count, 1);

        // Second item is today's workday clock-out
        assert_eq!(upcoming[1].task_id, "w1");
        assert!(!upcoming[1].is_snooze);
        assert_eq!(
            upcoming[1].trigger_at_ms,
            local_dt(2026, 12, 30, 18, 0).timestamp_millis()
        );

        // Completed daily task skips today (12-30 11:00) and schedules tomorrow (12-31 11:00)
        let first_d2 = upcoming.iter().find(|n| n.task_id == "d2").expect("d2 scheduled for tomorrow");
        assert_eq!(
            first_d2.trigger_at_ms,
            local_dt(2026, 12, 31, 11, 0).timestamp_millis()
        );
    }
}

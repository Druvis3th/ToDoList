import type { HolidayCalendar, RepeatRule, Task } from "../types";

export interface PartitionedTasks {
  todayActive: Task[];
  plannedOffDay: Task[];
  todayCompleted: Task[];
}

function isoWeekday(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  const jsDay = dt.getDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 7 : jsDay;
}

export function isCnWorkday(isoDate: string, cal: HolidayCalendar): boolean {
  if (cal.work_days.includes(isoDate)) return true;
  if (cal.off_days.includes(isoDate)) return false;
  const wd = isoWeekday(isoDate);
  return wd >= 1 && wd <= 5;
}

export function matchesRepeatOnDate(
  repeat: RepeatRule,
  isoDate: string,
  cal: HolidayCalendar
): boolean {
  switch (repeat.type) {
    case "none":
      return false;
    case "daily":
      return true;
    case "weekly":
      return repeat.days.includes(isoWeekday(isoDate));
    case "cn_workday":
      return isCnWorkday(isoDate, cal);
  }
}

export function isTaskOverdue(task: Task, todayIso: string): boolean {
  if (task.completed || task.repeat.type !== "none") return false;
  if (!task.reminder_date) return false;
  return task.reminder_date < todayIso;
}

export function formatRepeatLabel(repeat: RepeatRule, reminderDate: string | null): string {
  switch (repeat.type) {
    case "none":
      return reminderDate ? reminderDate.slice(5) : "";
    case "daily":
      return "每天";
    case "cn_workday":
      return "工作日";
    case "weekly": {
      const names = ["", "一", "二", "三", "四", "五", "六", "日"];
      const sorted = [...repeat.days].sort((a, b) => a - b);
      return sorted.length ? `周${sorted.map((d) => names[d] || "").join("、")}` : "每周";
    }
  }
}

function compareActiveTasks(a: Task, b: Task): number {
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  if (a.reminder_time && b.reminder_time) {
    const cmp = a.reminder_time.localeCompare(b.reminder_time);
    if (cmp !== 0) return cmp;
  } else if (a.reminder_time !== b.reminder_time) {
    return a.reminder_time ? -1 : 1;
  }
  return a.created_at - b.created_at;
}

export function partitionTasks(
  tasks: Task[],
  todayIso: string,
  holidays: HolidayCalendar
): PartitionedTasks {
  const todayActive: Task[] = [];
  const plannedOffDay: Task[] = [];
  const todayCompleted: Task[] = [];

  for (const task of tasks) {
    if (task.completed) {
      if (!task.completed_date || task.completed_date === todayIso) {
        todayCompleted.push(task);
      }
      continue;
    }

    if (task.repeat.type === "none") {
      if (!task.reminder_date || task.reminder_date <= todayIso) {
        todayActive.push(task);
      } else {
        plannedOffDay.push(task);
      }
    } else if (matchesRepeatOnDate(task.repeat, todayIso, holidays)) {
      todayActive.push(task);
    } else {
      plannedOffDay.push(task);
    }
  }

  todayActive.sort(compareActiveTasks);
  plannedOffDay.sort(compareActiveTasks);
  todayCompleted.sort((a, b) => b.created_at - a.created_at);

  return { todayActive, plannedOffDay, todayCompleted };
}

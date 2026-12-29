import { describe, expect, it } from "vitest";
import type { HolidayCalendar, Task } from "../types";
import { isTaskOverdue, partitionTasks } from "./taskGrouping";

const sampleHolidays: HolidayCalendar = {
  version: 1,
  label: "test",
  off_days: ["2026-10-01"],
  work_days: ["2026-10-10"],
};

function makeTask(partial: Partial<Task> & Pick<Task, "id" | "title">): Task {
  return {
    pinned: false,
    reminder_time: null,
    reminder_date: null,
    repeat: { type: "none" },
    completed: false,
    completed_date: null,
    snoozed_until: null,
    snooze_count: 0,
    created_at: 1798540800,
    ...partial,
  };
}

describe("partitionTasks", () => {
  it("places pinned tasks first in todayActive and moves Saturday workday task to plannedOffDay", () => {
    const tasks: Task[] = [
      makeTask({ id: "t1", title: "普通待办" }),
      makeTask({ id: "t2", title: "置顶待办", pinned: true }),
      makeTask({
        id: "t3",
        title: "打下班卡",
        reminder_time: "18:00",
        repeat: { type: "cn_workday" },
      }),
    ];
    // 2026-12-26 is Saturday (not a make-up workday)
    const grouped = partitionTasks(tasks, "2026-12-26", sampleHolidays);
    expect(grouped.todayActive.map((t) => t.id)).toEqual(["t2", "t1"]);
    expect(grouped.plannedOffDay.map((t) => t.id)).toEqual(["t3"]);
    expect(grouped.todayCompleted).toEqual([]);
  });

  it("keeps overdue past-day one-time task in todayActive and future one-time task in plannedOffDay", () => {
    const tasks: Task[] = [
      makeTask({
        id: "overdue",
        title: "昨天报销",
        reminder_time: "15:00",
        reminder_date: "2026-12-28",
        repeat: { type: "none" },
      }),
      makeTask({
        id: "future",
        title: "后天会议",
        reminder_time: "10:00",
        reminder_date: "2026-12-31",
        repeat: { type: "none" },
      }),
    ];
    const grouped = partitionTasks(tasks, "2026-12-29", sampleHolidays);
    expect(grouped.todayActive.map((t) => t.id)).toEqual(["overdue"]);
    expect(grouped.plannedOffDay.map((t) => t.id)).toEqual(["future"]);
    expect(isTaskOverdue(tasks[0], "2026-12-29")).toBe(true);
    expect(isTaskOverdue(tasks[1], "2026-12-29")).toBe(false);
  });

  it("moves only today completed tasks to todayCompleted and excludes older completed one-time tasks", () => {
    const tasks: Task[] = [
      makeTask({ id: "c1", title: "今日完成", completed: true, completed_date: "2026-12-29" }),
      makeTask({ id: "c_old", title: "上周完成", completed: true, completed_date: "2026-12-20" }),
    ];
    const grouped = partitionTasks(tasks, "2026-12-29", sampleHolidays);
    expect(grouped.todayActive).toEqual([]);
    expect(grouped.todayCompleted.map((t) => t.id)).toEqual(["c1"]);
  });
});

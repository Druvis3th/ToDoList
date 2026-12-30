import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppSnapshot, ScheduledNotificationHint } from "../types";
import {
  buildOverlayConfigPayload,
  buildOverlayRemindersPayload,
  consumePendingAndroidOverlayActions,
  parsePendingNativeActions,
  syncAndroidOverlayState,
  type AndroidOverlayBridge,
} from "./androidOverlay";

const sampleSnapshot: AppSnapshot = {
  tasks: [],
  today: "2026-12-30",
  holidays: {
    version: 1,
    label: "2026-2027",
    off_days: [],
    work_days: [],
  },
  popup: { items: [] },
  mascots: [
    {
      id: "xiaozhan",
      name: "小栈",
      builtin: true,
      image_source: "builtin:xiaozhan",
      lines: {
        initial: ["咕～到点啦！"],
        snooze: ["咕咕～又到时间啦"],
        complete: ["打好勾啦！"],
      },
    },
  ],
  settings: {
    version: 1,
    theme: "dark",
    visual_style: "anime_card",
    opacity: 0.85,
    locked: false,
    show_desktop_mascot: true,
    desktop_mascot_position: "bottom_right",
    desktop_mascot_size: 76,
    popup_mascot_size: 144,
    desktop_layer_mode: "desktop_pin",
    popup_style: "mascot",
    active_mascot_id: "xiaozhan",
    popup_position: "bottom_right",
    sound_enabled: true,
    auto_start: false,
    default_snooze_minutes: 10,
    widget_bounds: null,
  },
};

describe("androidOverlay helpers", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it("serializes active mascot and theme into native overlay config", () => {
    const cfg = buildOverlayConfigPayload(sampleSnapshot);
    expect(cfg.mascot_id).toBe("xiaozhan");
    expect(cfg.mascot_name).toBe("小栈");
    expect(cfg.mascot_image_source).toBe("builtin:xiaozhan");
    expect(cfg.theme).toBe("dark");
    expect(cfg.sound_enabled).toBe(true);
    expect(cfg.default_snooze_minutes).toBe(10);
    expect(cfg.initial_lines).toEqual(["咕～到点啦！"]);
  });

  it("maps upcoming notifications to native reminder schedule payload", () => {
    const hints: ScheduledNotificationHint[] = [
      {
        task_id: "t1",
        title: "打下班卡",
        reminder_time: "18:00",
        trigger_at_ms: 1_800_000_000_000,
        is_snooze: true,
        snooze_count: 2,
      },
    ];
    const out = buildOverlayRemindersPayload(hints);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      task_id: "t1",
      title: "打下班卡",
      is_snooze: true,
      snooze_count: 2,
      is_test: false,
    });
  });

  it("filters malformed entries when parsing pending native actions", () => {
    const raw = JSON.stringify([
      { action_id: "a1", task_id: "t1", action: "complete", snooze_minutes: 0, timestamp_ms: 1 },
      { action_id: "a2", task_id: "", action: "snooze", snooze_minutes: 5, timestamp_ms: 2 },
      { action_id: "a3", task_id: "t2", action: "invalid", snooze_minutes: 5, timestamp_ms: 3 },
      { action_id: "a4", task_id: "t3", action: "snooze", snooze_minutes: 15, timestamp_ms: 4 },
    ]);
    const parsed = parsePendingNativeActions(raw);
    expect(parsed.map((p) => `${p.task_id}:${p.action}`)).toEqual(["t1:complete", "t3:snooze"]);
  });

  it("syncs overlay state and replays pending native actions through bridge", async () => {
    const syncOverlayState = vi.fn();
    const drainPendingActions = vi.fn(() =>
      JSON.stringify([
        { action_id: "1", task_id: "t1", action: "complete", snooze_minutes: 0, timestamp_ms: 10 },
        { action_id: "2", task_id: "t2", action: "snooze", snooze_minutes: 10, timestamp_ms: 20 },
      ])
    );

    const mockBridge: AndroidOverlayBridge = {
      isAvailable: () => true,
      canDrawOverlays: () => true,
      requestOverlayPermission: () => true,
      canScheduleExactAlarms: () => true,
      requestExactAlarmPermission: () => true,
      syncOverlayState,
      showOverlayNow: () => true,
      scheduleTestOverlay: () => true,
      dismissOverlayForTask: () => {},
      drainPendingActions,
    };

    (globalThis as { window?: { DeskTodoAndroid?: AndroidOverlayBridge } }).window = {
      DeskTodoAndroid: mockBridge,
    };

    expect(syncAndroidOverlayState(sampleSnapshot, [])).toBe(true);
    expect(syncOverlayState).toHaveBeenCalledTimes(1);

    const completeReminder = vi.fn(async () => sampleSnapshot);
    const snoozeReminder = vi.fn(async () => sampleSnapshot);
    const res = await consumePendingAndroidOverlayActions({ completeReminder, snoozeReminder });

    expect(res).toBe(sampleSnapshot);
    expect(completeReminder).toHaveBeenCalledWith("t1");
    expect(snoozeReminder).toHaveBeenCalledWith("t2", 10);
  });
});

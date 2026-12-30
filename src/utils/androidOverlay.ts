import type { ActiveReminderItem, AppSnapshot, ScheduledNotificationHint } from "../types";

export interface AndroidOverlayBridge {
  isAvailable(): boolean;
  canDrawOverlays(): boolean;
  requestOverlayPermission(): boolean;
  isIgnoringBatteryOptimizations?(): boolean;
  requestIgnoreBatteryOptimizations?(): boolean;
  isGuardServiceRunning?(): boolean;
  openOppoAutoStartSettings?(): boolean;
  openAppDetailsSettings?(): boolean;
  getLastOverlayError?(): string;
  getDiagnosticLog?(): string;
  canScheduleExactAlarms(): boolean;
  requestExactAlarmPermission(): boolean;
  syncOverlayState(configJson: string, remindersJson: string): void;
  showOverlayNow(itemJson: string): boolean;
  scheduleTestOverlay(delayMs: number, itemJson: string): boolean;
  dismissOverlayForTask(taskId: string): void;
  drainPendingActions(): string;
}

export interface NativeOverlayConfigPayload {
  mascot_id: string;
  mascot_name: string;
  mascot_image_source: string;
  initial_lines: string[];
  snooze_lines: string[];
  complete_lines: string[];
  popup_style: string;
  theme: string;
  sound_enabled: boolean;
  default_snooze_minutes: number;
  popup_mascot_size: number;
}

export interface NativeOverlayReminderPayload {
  task_id: string;
  title: string;
  reminder_time: string;
  trigger_at_ms: number;
  is_snooze: boolean;
  snooze_count: number;
  is_overdue: boolean;
  is_test: boolean;
}

export interface PendingNativeAction {
  action_id: string;
  task_id: string;
  action: "complete" | "snooze";
  snooze_minutes: number;
  timestamp_ms: number;
}

declare global {
  interface Window {
    DeskTodoAndroid?: AndroidOverlayBridge;
  }
}

export function getAndroidOverlayBridge(): AndroidOverlayBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = window.DeskTodoAndroid;
  if (!bridge) return null;
  try {
    return bridge.isAvailable() ? bridge : null;
  } catch {
    return null;
  }
}

export function hasAndroidOverlayBridge(): boolean {
  return getAndroidOverlayBridge() !== null;
}

export function canDrawAndroidOverlays(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return false;
  try {
    return bridge.canDrawOverlays();
  } catch {
    return false;
  }
}

export function requestAndroidOverlayPermission(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return false;
  try {
    return bridge.requestOverlayPermission();
  } catch {
    return false;
  }
}

export function isAndroidIgnoringBatteryOptimizations(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.isIgnoringBatteryOptimizations) return true;
  try {
    return bridge.isIgnoringBatteryOptimizations();
  } catch {
    return true;
  }
}

export function requestAndroidIgnoreBatteryOptimizations(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.requestIgnoreBatteryOptimizations) return false;
  try {
    return bridge.requestIgnoreBatteryOptimizations();
  } catch {
    return false;
  }
}

export function isAndroidGuardServiceRunning(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.isGuardServiceRunning) return false;
  try {
    return bridge.isGuardServiceRunning();
  } catch {
    return false;
  }
}

export function openAndroidOppoAutoStartSettings(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.openOppoAutoStartSettings) return openAndroidAppDetailsSettings();
  try {
    return bridge.openOppoAutoStartSettings();
  } catch {
    return openAndroidAppDetailsSettings();
  }
}

export function openAndroidAppDetailsSettings(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.openAppDetailsSettings) return false;
  try {
    return bridge.openAppDetailsSettings();
  } catch {
    return false;
  }
}

export function getLastAndroidOverlayError(): string {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.getLastOverlayError) return "";
  try {
    return bridge.getLastOverlayError() || "";
  } catch {
    return "";
  }
}

export function getAndroidDiagnosticLog(): string {
  const bridge = getAndroidOverlayBridge();
  if (!bridge?.getDiagnosticLog) return "";
  try {
    return bridge.getDiagnosticLog() || "";
  } catch {
    return "";
  }
}

export function canScheduleAndroidExactAlarms(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return true;
  try {
    return bridge.canScheduleExactAlarms();
  } catch {
    return true;
  }
}

export function requestAndroidExactAlarmPermission(): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return false;
  try {
    return bridge.requestExactAlarmPermission();
  } catch {
    return false;
  }
}

export function buildOverlayConfigPayload(snapshot: AppSnapshot): NativeOverlayConfigPayload {
  const mascot =
    snapshot.mascots.find((m) => m.id === snapshot.settings.active_mascot_id) ??
    snapshot.mascots[0];

  return {
    mascot_id: mascot?.id ?? "dafeiyu",
    mascot_name: mascot?.name ?? "大肥鱼",
    mascot_image_source: mascot?.image_source ?? "builtin:dafeiyu",
    initial_lines: mascot?.lines.initial ?? ["到点啦！别忘了处理这件事哦～"],
    snooze_lines: mascot?.lines.snooze ?? ["已经推迟过啦，快去处理吧！"],
    complete_lines: mascot?.lines.complete ?? ["太棒啦！任务完成～"],
    popup_style: snapshot.settings.popup_style,
    theme: snapshot.settings.theme,
    sound_enabled: snapshot.settings.sound_enabled,
    default_snooze_minutes: snapshot.settings.default_snooze_minutes,
    popup_mascot_size: snapshot.settings.popup_mascot_size ?? 136,
  };
}

export function buildOverlayRemindersPayload(
  upcoming: ScheduledNotificationHint[]
): NativeOverlayReminderPayload[] {
  return upcoming.map((item) => ({
    task_id: item.task_id,
    title: item.title,
    reminder_time: item.reminder_time,
    trigger_at_ms: item.trigger_at_ms,
    is_snooze: item.is_snooze,
    snooze_count: item.snooze_count ?? (item.is_snooze ? 1 : 0),
    is_overdue: false,
    is_test: false,
  }));
}

export function syncAndroidOverlayState(
  snapshot: AppSnapshot,
  upcoming: ScheduledNotificationHint[]
): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return false;
  try {
    const config = buildOverlayConfigPayload(snapshot);
    const reminders = buildOverlayRemindersPayload(upcoming);
    bridge.syncOverlayState(JSON.stringify(config), JSON.stringify(reminders));
    return true;
  } catch {
    return false;
  }
}

export function showAndroidOverlayForItem(item: ActiveReminderItem): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge || !canDrawAndroidOverlays()) return false;
  try {
    const payload: NativeOverlayReminderPayload = {
      task_id: item.task_id,
      title: item.title,
      reminder_time: item.reminder_time,
      trigger_at_ms: Date.now(),
      is_snooze: item.snooze_count > 0,
      snooze_count: item.snooze_count,
      is_overdue: item.is_overdue,
      is_test: item.is_test,
    };
    return bridge.showOverlayNow(JSON.stringify(payload));
  } catch {
    return false;
  }
}

export function triggerAndroidTestOverlay(delayMs = 0): boolean {
  const bridge = getAndroidOverlayBridge();
  if (!bridge || !canDrawAndroidOverlays()) return false;
  try {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const payload: NativeOverlayReminderPayload = {
      task_id: "__test_overlay__",
      title: "打下班卡（跨应用悬浮预览）",
      reminder_time: `${hh}:${mm}`,
      trigger_at_ms: Date.now() + delayMs,
      is_snooze: false,
      snooze_count: 0,
      is_overdue: false,
      is_test: true,
    };
    return bridge.scheduleTestOverlay(delayMs, JSON.stringify(payload));
  } catch {
    return false;
  }
}

export function dismissAndroidOverlayForTask(taskId: string): void {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return;
  try {
    bridge.dismissOverlayForTask(taskId);
  } catch {
    // ignore
  }
}

export function parsePendingNativeActions(raw: string): PendingNativeAction[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PendingNativeAction =>
        Boolean(item) &&
        typeof item.task_id === "string" &&
        item.task_id.length > 0 &&
        (item.action === "complete" || item.action === "snooze")
    );
  } catch {
    return [];
  }
}

export async function consumePendingAndroidOverlayActions(handlers: {
  completeReminder: (taskId: string) => Promise<AppSnapshot>;
  snoozeReminder: (taskId: string, minutes: number) => Promise<AppSnapshot>;
}): Promise<AppSnapshot | null> {
  const bridge = getAndroidOverlayBridge();
  if (!bridge) return null;

  let actions: PendingNativeAction[] = [];
  try {
    actions = parsePendingNativeActions(bridge.drainPendingActions());
  } catch {
    return null;
  }
  if (actions.length === 0) return null;

  let latestSnapshot: AppSnapshot | null = null;
  for (const act of actions) {
    try {
      if (act.action === "complete") {
        latestSnapshot = await handlers.completeReminder(act.task_id);
      } else if (act.action === "snooze") {
        const mins = Math.max(1, Math.min(120, Math.round(act.snooze_minutes || 5)));
        latestSnapshot = await handlers.snoozeReminder(act.task_id, mins);
      }
    } catch {
      // Ignore stale task ids that may have been deleted
    }
  }
  return latestSnapshot;
}

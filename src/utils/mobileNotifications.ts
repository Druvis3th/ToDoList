import {
  cancelAll,
  createChannel,
  Importance,
  isPermissionGranted,
  requestPermission,
  Schedule,
  sendNotification,
  Visibility,
} from "@tauri-apps/plugin-notification";
import type { ScheduledNotificationHint } from "../types";

const CHANNEL_SILENT = "desktodo_reminders_silent";
const CHANNEL_SOUND = "desktodo_reminders_sound";
const MAX_SCHEDULED = 32;

let channelsReady = false;

function hashNotificationId(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 1) || 1;
}

async function ensureChannels(): Promise<void> {
  if (channelsReady) return;
  try {
    await createChannel({
      id: CHANNEL_SILENT,
      name: "待办提醒（静音）",
      description: "静默弹出 DeskTodo 定时待办提醒",
      importance: Importance.High,
      visibility: Visibility.Public,
      vibration: true,
      lights: true,
    });
    await createChannel({
      id: CHANNEL_SOUND,
      name: "待办提醒（提示音）",
      description: "带提示音弹出 DeskTodo 定时待办提醒",
      importance: Importance.High,
      visibility: Visibility.Public,
      vibration: true,
      lights: true,
      sound: "default",
    });
    channelsReady = true;
  } catch {
    // Channels are Android-only; safely ignore if unsupported
  }
}

export async function checkNotificationPermission(): Promise<boolean> {
  try {
    return await isPermissionGranted();
  } catch {
    return false;
  }
}

export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      const result = await requestPermission();
      granted = result === "granted";
    }
    if (granted) {
      await ensureChannels();
    }
    return granted;
  } catch {
    return false;
  }
}

export async function cancelScheduledMobileNotifications(): Promise<void> {
  try {
    await cancelAll();
  } catch {
    // Ignore when plugin is unavailable
  }
}

export async function syncMobileNotifications(
  upcoming: ScheduledNotificationHint[],
  mascotName: string,
  soundEnabled: boolean
): Promise<void> {
  try {
    const granted = await isPermissionGranted();
    if (!granted) return;

    await ensureChannels();
    await cancelAll();

    const now = Date.now();
    const channelId = soundEnabled ? CHANNEL_SOUND : CHANNEL_SILENT;
    const futureItems = upcoming
      .filter((item) => item.trigger_at_ms > now + 1500)
      .slice(0, MAX_SCHEDULED);

    for (const item of futureItems) {
      const id = hashNotificationId(`${item.task_id}:${item.trigger_at_ms}`);
      const title = item.is_snooze
        ? `${mascotName}再次提醒：${item.title}`
        : `${mascotName}提醒：${item.title}`;
      const body = item.is_snooze
        ? "推迟的时间到啦，点击打开 DeskTodo 打卡完成～"
        : `计划时间 ${item.reminder_time}，点击打开 DeskTodo 处理`;

      sendNotification({
        id,
        channelId,
        title,
        body,
        autoCancel: true,
        schedule: Schedule.at(new Date(item.trigger_at_ms), false, true),
        extra: { taskId: item.task_id },
      });
    }
  } catch {
    // Ignore transient mobile plugin errors so UI stays responsive
  }
}

export async function sendTestMobileNotification(
  mascotName: string,
  soundEnabled: boolean
): Promise<boolean> {
  try {
    const granted = await ensureNotificationPermission();
    if (!granted) return false;
    await ensureChannels();
    sendNotification({
      id: hashNotificationId(`test:${Date.now()}`),
      channelId: soundEnabled ? CHANNEL_SOUND : CHANNEL_SILENT,
      title: `${mascotName}：测试系统通知`,
      body: "如果看到这条通知，说明手机通知栏提醒已正常工作～",
      autoCancel: true,
    });
    return true;
  } catch {
    return false;
  }
}

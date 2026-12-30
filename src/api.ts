import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppSnapshot,
  Mascot,
  MascotLines,
  RepeatRule,
  ScheduledNotificationHint,
  Settings,
  WidgetBounds,
} from "./types";

export const api = {
  getSnapshot: () => invoke<AppSnapshot>("get_snapshot"),
  isMobile: () => invoke<boolean>("is_mobile"),
  getUpcomingNotifications: () =>
    invoke<ScheduledNotificationHint[]>("get_upcoming_notifications"),

  createTask: (params: {
    title: string;
    reminderTime: string | null;
    reminderDate: string | null;
    repeat: RepeatRule;
    pinned: boolean;
  }) =>
    invoke<AppSnapshot>("create_task", {
      title: params.title,
      reminderTime: params.reminderTime,
      reminderDate: params.reminderDate,
      repeat: params.repeat,
      pinned: params.pinned,
    }),

  updateTask: (params: {
    id: string;
    title: string;
    reminderTime: string | null;
    reminderDate: string | null;
    repeat: RepeatRule;
    pinned: boolean;
  }) =>
    invoke<AppSnapshot>("update_task", {
      id: params.id,
      title: params.title,
      reminderTime: params.reminderTime,
      reminderDate: params.reminderDate,
      repeat: params.repeat,
      pinned: params.pinned,
    }),

  deleteTask: (id: string) => invoke<AppSnapshot>("delete_task", { id }),
  toggleTaskComplete: (id: string) => invoke<AppSnapshot>("toggle_task_complete", { id }),
  toggleTaskPin: (id: string) => invoke<AppSnapshot>("toggle_task_pin", { id }),

  completeReminder: (taskId: string) => invoke<AppSnapshot>("complete_reminder", { taskId }),
  snoozeReminder: (taskId: string, minutes: number) =>
    invoke<AppSnapshot>("snooze_reminder", { taskId, minutes }),
  dismissTestOrEmptyPopup: () => invoke<void>("dismiss_test_or_empty_popup"),
  triggerTestReminder: () => invoke<void>("trigger_test_reminder"),

  updateSettings: (settings: Settings) => invoke<AppSnapshot>("update_settings", { settings }),
  saveWidgetBounds: (bounds: WidgetBounds) => invoke<void>("save_widget_bounds", { bounds }),
  resizeDesktopWidget: (width: number, height: number) =>
    invoke<AppSnapshot>("resize_desktop_widget", { width, height }),

  addCustomMascot: (name: string, imagePath: string, lines: MascotLines) =>
    invoke<AppSnapshot>("add_custom_mascot", { name, imagePath, lines }),
  addCustomMascotBytes: (name: string, ext: string, bytes: number[], lines: MascotLines) =>
    invoke<AppSnapshot>("add_custom_mascot_bytes", { name, ext, bytes, lines }),
  updateMascot: (mascot: Mascot) => invoke<AppSnapshot>("update_mascot", { mascot }),
  deleteMascot: (id: string) => invoke<AppSnapshot>("delete_mascot", { id }),
  importHolidayCalendar: (filePath: string) =>
    invoke<AppSnapshot>("import_holiday_calendar", { filePath }),
  importHolidayCalendarContent: (rawJson: string) =>
    invoke<AppSnapshot>("import_holiday_calendar_content", { rawJson }),
  openSettingsWindow: () => invoke<void>("open_settings_window"),
  pickFile: (title: string, filterName: string, extensions: string[]) =>
    invoke<string | null>("pick_file", { title, filterName, extensions }),
};

export function subscribeSnapshot(cb: (snapshot: AppSnapshot) => void): Promise<UnlistenFn> {
  return listen<AppSnapshot>("state-changed", (event) => cb(event.payload));
}

export type RepeatRule =
  | { type: "none" }
  | { type: "daily" }
  | { type: "weekly"; days: number[] }
  | { type: "cn_workday" };

export interface Task {
  id: string;
  title: string;
  pinned: boolean;
  reminder_time: string | null;
  reminder_date: string | null;
  repeat: RepeatRule;
  completed: boolean;
  completed_date: string | null;
  snoozed_until: number | null;
  snooze_count: number;
  created_at: number;
}

export interface MascotLines {
  initial: string[];
  snooze: string[];
  complete: string[];
}

export interface Mascot {
  id: string;
  name: string;
  builtin: boolean;
  image_source: string;
  lines: MascotLines;
}

export type PopupStyle = "mascot" | "minimal";
export type PopupPosition = "bottom_right" | "top_center" | "center";
export type ThemeMode = "light" | "dark";
export type VisualStyle = "floating_pills" | "anime_card";
export type DesktopMascotPosition = "top" | "bottom_right";
export type DesktopLayerMode = "desktop_pin" | "bottom_only";

export interface WidgetBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Settings {
  version: number;
  theme: ThemeMode;
  visual_style: VisualStyle;
  opacity: number;
  locked: boolean;
  show_desktop_mascot: boolean;
  desktop_mascot_position: DesktopMascotPosition;
  desktop_mascot_size: number;
  popup_mascot_size: number;
  desktop_layer_mode: DesktopLayerMode;
  popup_style: PopupStyle;
  active_mascot_id: string;
  popup_position: PopupPosition;
  sound_enabled: boolean;
  auto_start: boolean;
  default_snooze_minutes: number;
  widget_bounds: WidgetBounds | null;
}

export interface HolidayCalendar {
  version: number;
  label: string;
  off_days: string[];
  work_days: string[];
}

export interface ActiveReminderItem {
  task_id: string;
  title: string;
  reminder_time: string;
  snooze_count: number;
  is_overdue: boolean;
  is_test: boolean;
}

export interface PopupPayload {
  items: ActiveReminderItem[];
}

export interface ScheduledNotificationHint {
  task_id: string;
  title: string;
  reminder_time: string;
  trigger_at_ms: number;
  is_snooze: boolean;
  snooze_count?: number;
}

export interface AppSnapshot {
  tasks: Task[];
  settings: Settings;
  mascots: Mascot[];
  holidays: HolidayCalendar;
  popup: PopupPayload;
  today: string;
}

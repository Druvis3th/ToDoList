use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RepeatRule {
    None,
    Daily,
    Weekly { days: Vec<u8> },
    CnWorkday,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Task {
    pub id: String,
    pub title: String,
    pub pinned: bool,
    pub reminder_time: Option<String>, // "HH:mm"
    pub reminder_date: Option<String>, // "YYYY-MM-DD" for RepeatRule::None
    pub repeat: RepeatRule,
    pub completed: bool,
    pub completed_date: Option<String>, // "YYYY-MM-DD"
    pub snoozed_until: Option<i64>,     // Unix timestamp seconds
    pub snooze_count: u32,
    pub created_at: i64, // Unix timestamp seconds
    #[serde(default)]
    pub schedule_updated_at: Option<i64>, // Unix timestamp seconds when reminder schedule was edited
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskStore {
    pub version: u32,
    pub last_reset_date: Option<String>,
    pub tasks: Vec<Task>,
}

impl Default for TaskStore {
    fn default() -> Self {
        Self {
            version: 1,
            last_reset_date: None,
            tasks: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MascotLines {
    pub initial: Vec<String>,
    pub snooze: Vec<String>,
    pub complete: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Mascot {
    pub id: String,
    pub name: String,
    pub builtin: bool,
    /// Built-in mascots use "builtin:<id>";
    /// custom mascots store an absolute file path inside app_data_dir/mascots/.
    pub image_source: String,
    pub lines: MascotLines,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MascotStore {
    pub version: u32,
    pub mascots: Vec<Mascot>,
}

pub fn builtin_mascots() -> Vec<Mascot> {
    vec![
        Mascot {
            id: "dafeiyu".to_string(),
            name: "大肥鱼".to_string(),
            builtin: true,
            image_source: "builtin:dafeiyu".to_string(),
            lines: MascotLines {
                initial: vec![
                    "到点啦！快去处理这件事，别又忘咯～".to_string(),
                    "滴答滴答～大肥鱼来叫你按时行动啦！".to_string(),
                ],
                snooze: vec![
                    "刚才已经推迟过啦，再拖下去真要忘记咯！".to_string(),
                    "大肥鱼再次上线催单！这次别再推迟啦～".to_string(),
                ],
                complete: vec![
                    "搞定啦！准点完成的感觉真爽，辛苦啦～".to_string(),
                    "打卡成功！大肥鱼给你点个大大的赞！".to_string(),
                ],
            },
        },
        Mascot {
            id: "hajimi".to_string(),
            name: "哈基米".to_string(),
            builtin: true,
            image_source: "builtin:hajimi".to_string(),
            lines: MascotLines {
                initial: vec![
                    "哈基米提醒时间到！快去搞定它吧✨".to_string(),
                    "叮咚～到点啦，这件事可不能忘记喵！".to_string(),
                ],
                snooze: vec![
                    "喵！已经推迟一次啦，现在就去处理好不好～".to_string(),
                    "哈基米盯着你呢！再不处理就要错过时间啦✨".to_string(),
                ],
                complete: vec![
                    "太棒啦！任务完成，开心收工喵✨".to_string(),
                    "耶！圆满完成，哈基米为你鼓掌～".to_string(),
                ],
            },
        },
        Mascot {
            id: "xiaozhan".to_string(),
            name: "小栈".to_string(),
            builtin: true,
            image_source: "builtin:xiaozhan".to_string(),
            lines: MascotLines {
                initial: vec![
                    "咕～到点啦！小栈把本子翻到这一页了。".to_string(),
                    "书签夹在这儿呢，咱们先做第一步吧！".to_string(),
                ],
                snooze: vec![
                    "咕咕～又到约好的时间啦，这页还给你留着呢。".to_string(),
                    "小栈又飞回来啦！这次先试着做两分钟？".to_string(),
                ],
                complete: vec![
                    "打好勾啦！再给这页添颗小星星。".to_string(),
                    "咕～又完成一件！一起伸个懒腰吧。".to_string(),
                ],
            },
        },
    ]
}

impl Default for MascotStore {
    fn default() -> Self {
        Self {
            version: 1,
            mascots: builtin_mascots(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PopupStyle {
    Mascot,
    Minimal,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PopupPosition {
    BottomRight,
    TopCenter,
    Center,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ThemeMode {
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum VisualStyle {
    #[default]
    FloatingPills,
    AnimeCard,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum DesktopMascotPosition {
    Top,
    #[default]
    BottomRight,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DesktopLayerMode {
    DesktopPin,
    BottomOnly,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
pub struct WidgetBounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

fn default_desktop_mascot_size() -> u32 {
    76
}

fn default_popup_mascot_size() -> u32 {
    136
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Settings {
    pub version: u32,
    pub theme: ThemeMode,
    #[serde(default)]
    pub visual_style: VisualStyle,
    pub opacity: f32,
    pub locked: bool,
    pub show_desktop_mascot: bool,
    #[serde(default)]
    pub desktop_mascot_position: DesktopMascotPosition,
    #[serde(default = "default_desktop_mascot_size")]
    pub desktop_mascot_size: u32,
    #[serde(default = "default_popup_mascot_size")]
    pub popup_mascot_size: u32,
    pub desktop_layer_mode: DesktopLayerMode,
    pub popup_style: PopupStyle,
    pub active_mascot_id: String,
    pub popup_position: PopupPosition,
    pub sound_enabled: bool,
    pub auto_start: bool,
    pub default_snooze_minutes: u32,
    pub widget_bounds: Option<WidgetBounds>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: 1,
            theme: ThemeMode::Light,
            visual_style: VisualStyle::FloatingPills,
            opacity: 0.82,
            locked: false,
            show_desktop_mascot: true,
            desktop_mascot_position: DesktopMascotPosition::BottomRight,
            desktop_mascot_size: default_desktop_mascot_size(),
            popup_mascot_size: default_popup_mascot_size(),
            desktop_layer_mode: DesktopLayerMode::DesktopPin,
            popup_style: PopupStyle::Mascot,
            active_mascot_id: "dafeiyu".to_string(),
            popup_position: PopupPosition::BottomRight,
            sound_enabled: false,
            auto_start: false,
            default_snooze_minutes: 5,
            widget_bounds: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HolidayCalendar {
    pub version: u32,
    pub label: String,
    pub off_days: Vec<String>,
    pub work_days: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ActiveReminderItem {
    pub task_id: String,
    pub title: String,
    pub reminder_time: String,
    pub snooze_count: u32,
    pub is_overdue: bool,
    pub is_test: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PopupPayload {
    pub items: Vec<ActiveReminderItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScheduledNotificationHint {
    pub task_id: String,
    pub title: String,
    pub reminder_time: String,
    pub trigger_at_ms: i64,
    pub is_snooze: bool,
    #[serde(default)]
    pub snooze_count: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct AppSnapshot {
    pub tasks: Vec<Task>,
    pub settings: Settings,
    pub mascots: Vec<Mascot>,
    pub holidays: HolidayCalendar,
    pub popup: PopupPayload,
    pub today: String,
}

# Windows Desktop To-Do & Silent Reminder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a fast, ultra-lean Windows 11 desktop To-Do list and silent always-on-top timed reminder app with a desktop-layer checklist (featuring an overhanging mini anime mascot) and switchable minimal / anime mascot reminder popup cards (built-in 大肥鱼, 哈基米, 小栈 + custom PNG/GIF import).

**Architecture:** Tauri v2 desktop app with a Rust backend (`desktodo_lib`) owning all state, atomic local JSON persistence, Chinese workday/holiday scheduling, Win32 desktop-layer pinning (`HWND_BOTTOM` + `Win+D` resilience), and session-unlock catch-up hooks. A single lightweight Vite + React + TypeScript + pure-CSS bundle serves three hash-routed windows: 1 resident `desktop-widget`, and 2 lazy-created/destroyed-on-close windows (`reminder-popup` and `settings-window`).

**Tech Stack:** Tauri v2 (Rust `1.100+`, `windows-sys`, `chrono`, `serde`, `uuid`, `tauri-plugin-autostart`, `tauri-plugin-dialog`, `tauri-plugin-single-instance`), Vite + React + TypeScript + pure CSS + Vitest (no heavy UI component frameworks).

**Spec:** `docs/superpowers/specs/2026-12-29-windows-desktop-todo-design.md`

## Global Constraints

- **Target platform:** Windows 11 (verified Build `26300`, WebView2 `159.x`), compatible with Windows 10 + WebView2.
- **Toolchain:** Node.js `v24.14.0` + `pnpm`, Rust `1.100.1` (`stable-x86_64-pc-windows-msvc`) + MSVC Build Tools.
- **Fast & non-bloated:** Single resident WebView2 window at idle (`desktop-widget`); `reminder-popup` and `settings-window` are lazy-created on demand and destroyed when closed. Zero heavy UI component libraries (no Ant Design, MUI, etc.); pure CSS + inline SVGs only.
- **No loud defaults / no auto-dismiss:** Reminder popups are silent by default (optional subtle chime off by default), appear with `WS_EX_NOACTIVATE` + `HWND_TOPMOST` without stealing keyboard focus, and never auto-dismiss until the user clicks「已完成」or「稍后再提醒」.
- **Desktop transparency & mascot:** `desktop-widget` uses CSS semi-transparent glass (no Win32 DWM Acrylic/Mica) so the overhanging mini mascot has zero rectangular blur box and dragging never stutters.
- **Local-first & atomic:** All data saved under Tauri `app_data_dir` via temp-file + atomic rename; zero login, zero cloud dependency.
- **Original built-in assets:** Built-in `dafeiyu` (大肥鱼), `hajimi` (哈基米), and `xiaozhan` (小栈) are original transparent Q-version chibi PNGs; users can import any local `PNG/GIF/WebP` + customize three-state dialogue lines (initial / snooze / complete).

## Review Focus

1. **Unplugged monitor / off-screen saved bounds:** Restoring `desktop-widget` at `(x, y)` from a disconnected monitor must clamp the window back inside the primary monitor's visible work area. *(Pinned in Task 4)*
2. **Corrupted local JSON on disk:** Invalid or truncated `tasks.json` / `settings.json` / `mascots.json` must be backed up to `*.corrupt.bak` and recovered cleanly with defaults rather than crashing startup. *(Pinned in Task 2)*
3. **Deleted or unsupported custom mascot file:** Importing non-image extensions (`png`/`gif`/`webp` only) must fail cleanly with a clear error; if a previously imported mascot image is deleted on disk, UI must fall back to built-in `dafeiyu` without broken images. *(Pinned in Task 2 & Task 6)*
4. **Creating a recurring task after today's scheduled time:** Creating "打下班卡 18:00 工作日" at 19:00 must NOT immediately fire a popup for today's already-passed 18:00; it waits for the next matching day. *(Pinned in Task 3)*
5. **Rapid double-click / whitespace-only input:** Submitting blank/whitespace task titles must be rejected cleanly, and rapidly clicking「已完成」twice or racing with the 1-second ticker must stay idempotent without resurrecting the reminder. *(Pinned in Task 3 & Task 6)*

---

## File Structure

```text
f:\ToDoList\
├── package.json
├── tsconfig.json
├── vite.config.ts
├── index.html
├── src/
│   ├── main.tsx                        # Hash router: #desktop | #popup | #settings
│   ├── types.ts                        # TS types mirroring Rust models.rs
│   ├── api.ts                          # Typed Tauri invoke() & listen() wrappers
│   ├── utils/
│   │   ├── taskGrouping.ts             # Pure Today / Planned / Completed partition + sorting
│   │   └── taskGrouping.test.ts        # Vitest unit tests
│   ├── styles/
│   │   ├── theme.css                   # CSS vars (light/dark translucent), typography, keyframes
│   │   ├── desktop.css                 # Desktop checklist card & overhanging mascot styles
│   │   ├── popup.css                   # Transparent pop-out mascot bubble & minimal card styles
│   │   └── settings.css                # Clean compact settings & mascot manager styles
│   ├── components/
│   │   ├── MascotAvatar.tsx            # Renders built-in PNG or custom asset src with fallback
│   │   └── Icons.tsx                   # Minimal inline SVGs (pin, lock, gear, bell, check, etc.)
│   ├── views/
│   │   ├── DesktopWidget.tsx           # Resident desktop checklist + mini mascot
│   │   ├── ReminderPopup.tsx           # Silent topmost popup (mascot bubble + minimal mode)
│   │   └── SettingsWindow.tsx          # Preferences, mascot CRUD/import, holiday JSON import
│   └── assets/mascots/
│       ├── dafeiyu.png                 # Original transparent blue whale chibi PNG
│       ├── hajimi.png                  # Original transparent starry cat chibi PNG
│       └── xiaozhan.png                # Mint and gold owl with a notebook
└── src-tauri/
    ├── Cargo.toml
    ├── build.rs
    ├── tauri.conf.json
    ├── capabilities/default.json
    ├── icons/                          # Generated app & tray PNG/ICO icons
    ├── resources/
    │   └── holidays_cn.json            # Bundled 2026-2027 Chinese statutory holidays & workdays
    └── src/
        ├── main.rs                     # Windows subsystem entry -> desktodo_lib::run()
        ├── lib.rs                      # Tauri setup, plugins, state wiring, tray & scheduler boot
        ├── models.rs                   # Serializable domain structs & enums
        ├── holidays.rs                 # Chinese workday/holiday rule evaluator + JSON validation
        ├── storage.rs                  # Atomic JSON I/O, corrupt backup, mascot file import/delete
        ├── scheduler.rs                # Pure reminder state machine + 1s background tokio ticker
        ├── win32.rs                    # HWND_BOTTOM, Win+D hook, NOACTIVATE topmost, monitor clamp, unlock hook
        ├── windows.rs                  # Multi-window create/show/destroy + System Tray menu
        └── commands.rs                 # Tauri IPC commands + state-changed event emitter
```

---

### Task 1: Project Scaffold, Original Mascot Assets, Domain Models & Chinese Holiday Evaluator

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `.gitignore`
- Create: `src-tauri/Cargo.toml`, `src-tauri/build.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/default.json`
- Create: `src-tauri/resources/holidays_cn.json`
- Create: `src/assets/mascots/dafeiyu.png`, `src/assets/mascots/hajimi.png`, `src/assets/mascots/xiaozhan.png`, `src-tauri/icons/icon.ico`, `src-tauri/icons/icon.png`
- Create: `src-tauri/src/main.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/models.rs`, `src-tauri/src/holidays.rs`

**Interfaces:**
- Consumes: None (initial repository scaffold)
- Produces:
  - `models.rs`: `RepeatRule`, `Task`, `TaskStore`, `MascotLines`, `Mascot`, `MascotStore`, `PopupStyle`, `PopupPosition`, `ThemeMode`, `DesktopLayerMode`, `WidgetBounds`, `Settings`, `HolidayCalendar`, `ActiveReminderItem`, `PopupPayload`, `AppSnapshot`
  - `holidays.rs`: `default_cn_holidays() -> HolidayCalendar`, `parse_and_validate_holidays(raw: &str) -> Result<HolidayCalendar, String>`, `is_cn_workday(date: NaiveDate, cal: &HolidayCalendar) -> bool`, `matches_repeat_on_date(repeat: &RepeatRule, date: NaiveDate, cal: &HolidayCalendar) -> bool`

- [ ] **Step 1: Initialize Git repo and scaffold Tauri v2 + Vite + React + TS project files**

Initialize `git init` in `f:\ToDoList` with a `.gitignore` covering `node_modules/`, `dist/`, `src-tauri/target/`, and `*.corrupt.bak`. Create `package.json` (`react`, `react-dom`, `@tauri-apps/api`, `@tauri-apps/plugin-dialog`, `@tauri-apps/plugin-autostart`, `vite`, `typescript`, `@vitejs/plugin-react`, `vitest`), `tsconfig.json`, `vite.config.ts`, `index.html`, `src-tauri/Cargo.toml` (`tauri = { version = "2", features = ["tray-icon", "protocol-asset"] }`, `tauri-plugin-autostart = "2"`, `tauri-plugin-dialog = "2"`, `tauri-plugin-single-instance = "2"`, `serde`, `serde_json`, `chrono`, `uuid`, `tokio`, `windows-sys` with `Win32_Foundation`, `Win32_UI_WindowsAndMessaging`, `Win32_Graphics_Gdi`, `Win32_System_RemoteDesktop`, `Win32_System_Power`, `Win32_Media_Audio`), `src-tauri/build.rs`, `src-tauri/tauri.conf.json` (identifier `com.desktodo.app`, asset protocol enabled for `$APPDATA/mascots/**`, single startup window `desktop-widget` with `decorations: false`, `transparent: true`, `skipTaskbar: true`, `visible: false` until styled), and `src-tauri/capabilities/default.json`. Run `pnpm install`.

- [ ] **Step 2: Generate original transparent mascot PNGs and app icons**

Generate three original, cute transparent-background chibi illustrations via `image-generator` (and ensure clean alpha transparency if needed):
- `src/assets/mascots/dafeiyu.png`: cute deep-blue whale-hoodie anime chibi mascot holding a tiny clock/check-in card.
- `src/assets/mascots/hajimi.png`: cute pastel starry cat-eared anime chibi mascot waving cheerfully.
- `src/assets/mascots/xiaozhan.png`: mint and gold owl chibi holding a notebook, matching 大肥鱼’s proportions and linework.
Also create a clean app/tray icon (`src-tauri/icons/icon.png` and `icon.ico`).

- [ ] **Step 3: Create `src-tauri/resources/holidays_cn.json` with 2026–2027 Chinese statutory holidays & make-up workdays**

Populate `off_days` and `work_days` (`YYYY-MM-DD` strings) for 2026 (full statutory schedule) and 2027 (statutory baseline), embedded via `include_str!("../resources/holidays_cn.json")` inside `holidays.rs`.

- [ ] **Step 4: Write failing unit tests for `models.rs` and `holidays.rs`**

In `src-tauri/src/holidays.rs` (`#[cfg(test)] mod tests`), add tests:
```rust
#[test]
fn test_cn_workday_respects_off_days_work_days_and_fallback() {
    let cal = HolidayCalendar {
        version: 1,
        label: "test".into(),
        off_days: vec!["2026-10-01".into()], // Thursday holiday
        work_days: vec!["2026-10-10".into()], // Saturday make-up workday
    };
    assert!(!is_cn_workday(NaiveDate::from_ymd_opt(2026, 10, 1).unwrap(), &cal));
    assert!(is_cn_workday(NaiveDate::from_ymd_opt(2026, 10, 10).unwrap(), &cal));
    assert!(is_cn_workday(NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(), &cal)); // Tue
    assert!(!is_cn_workday(NaiveDate::from_ymd_opt(2026, 12, 27).unwrap(), &cal)); // Sun
}

#[test]
fn test_matches_repeat_weekly_and_daily() {
    let cal = default_cn_holidays();
    let tue = NaiveDate::from_ymd_opt(2026, 12, 29).unwrap(); // ISO weekday 2
    assert!(matches_repeat_on_date(&RepeatRule::Daily, tue, &cal));
    assert!(matches_repeat_on_date(&RepeatRule::Weekly { days: vec![2, 5] }, tue, &cal));
    assert!(!matches_repeat_on_date(&RepeatRule::Weekly { days: vec![1, 3] }, tue, &cal));
}

#[test]
fn test_parse_and_validate_holidays_rejects_bad_date_format() {
    let bad = r#"{"version":1,"label":"bad","off_days":["2026/10/01"],"work_days":[]}"#;
    assert!(parse_and_validate_holidays(bad).is_err());
}
```

- [ ] **Step 5: Run `cargo test` to verify failing compilation/tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: FAIL because `models.rs` and `holidays.rs` implementations do not exist yet.

- [ ] **Step 6: Implement `models.rs`, `holidays.rs`, minimal `lib.rs` and `main.rs`**

Implement all structs/enums in `models.rs` matching Section 5.2 of the spec (including `Default` impls for `Settings`, `TaskStore`, `MascotStore` with built-in `dafeiyu`, `hajimi`, and `xiaozhan` mascots and their 3-state Chinese dialogue lines) and implement `holidays.rs` functions.

- [ ] **Step 7: Run `cargo test` to verify Task 1 passes**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS (all holiday & model tests pass).

- [ ] **Step 8: Commit**

```bash
git add .
git commit -m "feat: scaffold Tauri v2 app, mascot assets, models and CN holiday rules"
```

---

### Task 2: Atomic Local Storage & Custom Mascot File Manager (`storage.rs`)

**Files:**
- Create: `src-tauri/src/storage.rs`
- Modify: `src-tauri/src/lib.rs` (declare `pub mod storage;`)

**Interfaces:**
- Consumes: `models.rs` (`TaskStore`, `Settings`, `Mascot`, `MascotStore`, `HolidayCalendar`), `holidays.rs` (`default_cn_holidays`, `parse_and_validate_holidays`)
- Produces:
  - `pub struct Storage { root: PathBuf }`
  - `Storage::new(root: PathBuf) -> Result<Self, String>`
  - `Storage::load_tasks(&self) -> TaskStore`
  - `Storage::save_tasks(&self, store: &TaskStore) -> Result<(), String>`
  - `Storage::load_settings(&self) -> Settings`
  - `Storage::save_settings(&self, settings: &Settings) -> Result<(), String>`
  - `Storage::load_mascots(&self) -> MascotStore`
  - `Storage::save_mascots(&self, store: &MascotStore) -> Result<(), String>`
  - `Storage::load_holidays(&self) -> HolidayCalendar`
  - `Storage::save_holidays_raw(&self, raw: &str) -> Result<HolidayCalendar, String>`
  - `Storage::import_mascot_image(&self, mascot_id: &str, source_path: &Path) -> Result<String, String>` (returns absolute destination path under `root/mascots/<mascot_id>.<ext>`)
  - `Storage::remove_mascot_image(&self, image_path: &str)`

- [ ] **Step 1: Write failing unit tests in `storage.rs`**

Add unit tests using a unique temp directory under `std::env::temp_dir()`:
```rust
#[test]
fn test_atomic_save_and_reload_tasks() { /* save 1 task, reload, assert title & no leftover .tmp file */ }

#[test]
fn test_corrupt_json_backs_up_and_recovers_default() {
    // Write "{broken json" to tasks.json
    // Assert load_tasks() returns empty default TaskStore
    // Assert a *.corrupt.bak file was created alongside tasks.json
}

#[test]
fn test_import_mascot_image_copies_allowed_ext_and_rejects_disallowed() {
    // Valid .png / .gif / .webp copied into root/mascots/<id>.<ext>
    // Invalid .exe / .txt returns Err(...)
    // File > 15MB returns Err(...)
}

#[test]
fn test_load_mascots_always_ensures_builtin_mascots_exist() {
    // Even if mascots.json has empty custom list, all three built-in mascots exist
}
```

- [ ] **Step 2: Run test to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml storage::tests`
Expected: FAIL (`storage` module missing).

- [ ] **Step 3: Implement `src-tauri/src/storage.rs`**

Implement `write_atomic(path, bytes)` writing to `<filename>.tmp` then `fs::rename` (replacing existing file on Windows cleanly via temp-rename fallback if target exists), `load_json_or_recover<T: DeserializeOwned + Default>` which renames unparseable files to `<filename>.<ts>.corrupt.bak` before returning default, mascot image copy validation (`png`, `gif`, `webp`, max 15 MB), and built-in mascot merge on load so built-in `dafeiyu`, `hajimi`, and `xiaozhan` can have their lines edited without ever being lost.

- [ ] **Step 4: Run tests to verify pass**

Run: `cargo test --manifest-path src-tauri/Cargo.toml storage::tests`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/storage.rs src-tauri/src/lib.rs
git commit -m "feat: add atomic JSON storage, corrupt-file recovery and mascot file import"
```

---

### Task 3: Deterministic Reminder Scheduler & State Machine (`scheduler.rs`)

**Files:**
- Create: `src-tauri/src/scheduler.rs`
- Modify: `src-tauri/src/lib.rs` (declare `pub mod scheduler;`)

**Interfaces:**
- Consumes: `models.rs` (`Task`, `TaskStore`, `RepeatRule`, `HolidayCalendar`, `ActiveReminderItem`), `holidays.rs` (`matches_repeat_on_date`)
- Produces:
  - `pub struct SchedulerTickResult { pub store_changed: bool, pub newly_due: Vec<String>, pub removed_from_queue: Vec<String> }`
  - `reset_for_new_day(store: &mut TaskStore, active_queue: &mut Vec<String>, today: NaiveDate) -> bool`
  - `evaluate_due_reminders(store: &mut TaskStore, active_queue: &mut Vec<String>, now: DateTime<Local>, cal: &HolidayCalendar) -> SchedulerTickResult`
  - `complete_task_in_store(store: &mut TaskStore, active_queue: &mut Vec<String>, task_id: &str, today: NaiveDate) -> Result<bool, String>`
  - `snooze_task_in_store(store: &mut TaskStore, active_queue: &mut Vec<String>, task_id: &str, now: DateTime<Local>, minutes: u32) -> Result<bool, String>`
  - `build_active_reminder_items(store: &TaskStore, active_queue: &[String], today: NaiveDate) -> Vec<ActiveReminderItem>`

- [ ] **Step 1: Write failing unit tests in `scheduler.rs`**

Cover every spec rule and Review Focus #4 & #5:
```rust
#[test]
fn test_midnight_unconditionally_resets_completed_snoozed_and_unacked_recurring_tasks() {
    // 3 recurring tasks from yesterday: completed, snoozed, and left in active_queue unacknowledged.
    // Call reset_for_new_day for today -> all 3 reset (completed=false, snoozed_until=None, snooze_count=0),
    // recurring IDs removed from active_queue, last_reset_date updated to today.
    // One-time incomplete task from yesterday stays untouched & remains overdue.
}

#[test]
fn test_recurring_task_created_after_scheduled_time_does_not_fire_same_day() {
    // Task "打下班卡" at 18:00 created at 2026-12-29 19:00 local.
    // evaluate_due_reminders at 2026-12-29 19:01 -> newly_due is empty!
    // evaluate_due_reminders next workday 2026-12-30 18:00 -> fires!
}

#[test]
fn test_same_day_restart_re_queues_unacknowledged_due_task() {
    // Task scheduled 18:00 created at 09:00. Simulated restart -> fresh empty active_queue at 18:05.
    // evaluate_due_reminders -> adds task to active_queue immediately.
    // Calling evaluate_due_reminders again at 18:06 -> does not duplicate in active_queue.
}

#[test]
fn test_overdue_onetime_task_from_past_day_fires_with_overdue_flag() {
    // One-time task scheduled yesterday 15:00, completed=false.
    // evaluate_due_reminders today 09:00 -> fires, and build_active_reminder_items marks is_overdue=true.
}

#[test]
fn test_snooze_and_idempotent_double_complete() {
    // snooze_task_in_store(5 min) removes from active_queue, sets snooze_count=1, snoozed_until=now+300.
    // Before now+300 -> does not fire; at now+300 -> clears snoozed_until, re-adds to active_queue with snooze_count=1.
    // Calling complete_task_in_store twice -> idempotent Ok, does not panic, stays completed on next evaluate_due_reminders.
}
```

- [ ] **Step 2: Run test to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml scheduler::tests`
Expected: FAIL (`scheduler` module missing).

- [ ] **Step 3: Implement `src-tauri/src/scheduler.rs`**

Implement the pure state-machine functions cleanly with `chrono::Local` and `NaiveDate`/`NaiveTime` parsing (`"HH:mm"`). Ensure `created_at` local date/time comparison skips same-day firing only for recurring tasks whose `created_date == today && created_local_time > scheduled_time`. Ensure `complete_task_in_store` is idempotent.

- [ ] **Step 4: Run tests to verify pass**

Run: `cargo test --manifest-path src-tauri/Cargo.toml scheduler::tests`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/scheduler.rs src-tauri/src/lib.rs
git commit -m "feat: implement deterministic reminder scheduler, midnight reset and overdue catch-up"
```

---

### Task 4: Windows 11 Win32 Desktop Pinning, No-Activate Topmost, Monitor Clamping & Unlock Listener (`win32.rs`)

**Files:**
- Create: `src-tauri/src/win32.rs`
- Modify: `src-tauri/src/lib.rs` (declare `pub mod win32;`)

**Interfaces:**
- Consumes: `models.rs` (`DesktopLayerMode`, `PopupPosition`, `WidgetBounds`)
- Produces:
  - `pub struct Rect { pub left: i32, pub top: i32, pub right: i32, pub bottom: i32 }`
  - `clamp_bounds_to_monitors(bounds: WidgetBounds, monitors: &[Rect], primary: Rect) -> WidgetBounds`
  - `compute_popup_origin(position: PopupPosition, popup_w: i32, popup_h: i32, primary_work_area: Rect) -> (i32, i32)`
  - `apply_desktop_widget_win32(hwnd: isize, mode: DesktopLayerMode)` (sets `WS_EX_TOOLWINDOW`, installs Win32 subclass enforcing `HWND_BOTTOM` + `Win+D` resilience)
  - `bring_desktop_widget_to_front_once(hwnd: isize)` (for tray "显示/置前桌面清单")
  - `apply_popup_noactivate_topmost(hwnd: isize, x: i32, y: i32)` (sets `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`, calls `SetWindowPos(HWND_TOPMOST, ..., SWP_NOACTIVATE | SWP_SHOWWINDOW)`)
  - `reassert_popup_topmost(hwnd: isize)`
  - `primary_monitor_work_area() -> Rect` & `all_monitor_work_areas() -> Vec<Rect>`
  - `start_session_unlock_listener<F: Fn() + Send + 'static>(on_unlock_or_resume: F)` (spawns dedicated lightweight Win32 message thread with hidden message-only window registered via `WTSRegisterSessionNotification(..., NOTIFY_FOR_THIS_SESSION)` handling `WM_WTSSESSION_CHANGE(WTS_SESSION_UNLOCK)` and `WM_POWERBROADCAST(PBT_APMRESUMEAUTOMATIC)`)
  - `play_subtle_chime()` (gentle Windows `MB_OK` or subtle wave/system chime)

- [ ] **Step 1: Write failing unit tests for pure geometry functions in `win32.rs`**

Cover Review Focus #1 (unplugged monitor bounds clamping) and popup positioning:
```rust
#[test]
fn test_clamp_bounds_recovers_offscreen_unplugged_monitor() {
    let primary = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let saved = WidgetBounds { x: 2500, y: 120, width: 320, height: 480 };
    let clamped = clamp_bounds_to_monitors(saved, &[primary], primary);
    assert!(clamped.x >= primary.left && clamped.x + clamped.width <= primary.right);
    assert!(clamped.y >= primary.top && clamped.y + clamped.height <= primary.bottom);
}

#[test]
fn test_clamp_bounds_preserves_valid_secondary_monitor_position() {
    let primary = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let secondary = Rect { left: 1920, top: 0, right: 3840, bottom: 1080 };
    let saved = WidgetBounds { x: 2100, y: 100, width: 320, height: 480 };
    let clamped = clamp_bounds_to_monitors(saved, &[primary, secondary], primary);
    assert_eq!(clamped.x, 2100);
    assert_eq!(clamped.y, 100);
}

#[test]
fn test_compute_popup_origin_positions() {
    let wa = Rect { left: 0, top: 0, right: 1920, bottom: 1040 };
    let (br_x, br_y) = compute_popup_origin(PopupPosition::BottomRight, 420, 210, wa);
    assert_eq!((br_x, br_y), (1920 - 420 - 20, 1040 - 210 - 20));
    let (tc_x, tc_y) = compute_popup_origin(PopupPosition::TopCenter, 420, 210, wa);
    assert_eq!((tc_x, tc_y), ((1920 - 420) / 2, 24));
}
```

- [ ] **Step 2: Run test to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml win32::tests`
Expected: FAIL (`win32` module missing).

- [ ] **Step 3: Implement `src-tauri/src/win32.rs`**

Implement the pure monitor clamping & popup coordinate functions, plus the `#[cfg(target_os = "windows")]` Win32 helpers using `windows-sys`:
- `apply_desktop_widget_win32`: removes `WS_EX_APPWINDOW`, adds `WS_EX_TOOLWINDOW`. In `DesktopLayerMode::DesktopPin` (default), sets owner handle via `SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, progman_or_workerw)` (NOT `SetParent`, preserving full WebView2 alpha transparency & mouse/keyboard input!) AND subclasses via `SetWindowSubclass` to keep `WM_WINDOWPOSCHANGING` at `HWND_BOTTOM` (unless temporarily raised) and block `SC_MINIMIZE` from `Win+D`. In `DesktopLayerMode::BottomOnly` fallback, skips desktop owner binding and only maintains `HWND_BOTTOM` + `WS_EX_TOOLWINDOW`.
- `apply_popup_noactivate_topmost` / `reassert_popup_topmost`: sets `WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE` and places at `HWND_TOPMOST` with `SWP_NOACTIVATE | SWP_SHOWWINDOW`.
- `start_session_unlock_listener`: hidden top-level window registered with `WTSRegisterSessionNotification` listening for `WTS_SESSION_UNLOCK` and `PBT_APMRESUMEAUTOMATIC` and invoking the callback.

- [ ] **Step 4: Run tests and check Windows compilation**

Run: `cargo test --manifest-path src-tauri/Cargo.toml win32::tests`
Expected: PASS (compiles cleanly with MSVC & all geometry tests pass).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/win32.rs src-tauri/src/lib.rs
git commit -m "feat: add Win32 desktop-bottom pinning, no-activate topmost, monitor clamping and unlock hooks"
```

---

### Task 5: Tauri Multi-Window Lifecycle, System Tray & IPC Commands (`windows.rs`, `commands.rs`, `lib.rs`)

**Files:**
- Create: `src-tauri/src/windows.rs`, `src-tauri/src/commands.rs`
- Modify: `src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `models.rs`, `storage.rs`, `scheduler.rs`, `win32.rs`
- Produces:
  - `AppState` (managed Tauri state wrapping `Mutex<CoreState>` + `Storage`)
  - IPC commands exposed via `tauri::generate_handler!`:
    - `get_snapshot() -> AppSnapshot`
    - `create_task(title: String, reminder_time: Option<String>, reminder_date: Option<String>, repeat: RepeatRule, pinned: bool) -> Result<AppSnapshot, String>`
    - `update_task(id: String, title: String, reminder_time: Option<String>, reminder_date: Option<String>, repeat: RepeatRule, pinned: bool) -> Result<AppSnapshot, String>`
    - `delete_task(id: String) -> Result<AppSnapshot, String>`
    - `toggle_task_complete(id: String) -> Result<AppSnapshot, String>`
    - `toggle_task_pin(id: String) -> Result<AppSnapshot, String>`
    - `complete_reminder(task_id: String) -> Result<AppSnapshot, String>`
    - `snooze_reminder(task_id: String, minutes: u32) -> Result<AppSnapshot, String>`
    - `trigger_test_reminder() -> Result<(), String>`
    - `update_settings(settings: Settings) -> Result<AppSnapshot, String>`
    - `save_widget_bounds(bounds: WidgetBounds) -> Result<(), String>`
    - `add_custom_mascot(name: String, image_path: String, lines: MascotLines) -> Result<AppSnapshot, String>`
    - `update_mascot(mascot: Mascot) -> Result<AppSnapshot, String>`
    - `delete_mascot(id: String) -> Result<AppSnapshot, String>`
    - `import_holiday_calendar(file_path: String) -> Result<AppSnapshot, String>`
    - `open_settings_window() -> Result<(), String>`
    - `dismiss_test_or_empty_popup() -> Result<(), String>`
  - Broadcast event: `state-changed` emitting `AppSnapshot` to all open windows.

- [ ] **Step 1: Write failing unit tests for command validation logic in `commands.rs`**

Add unit tests covering Review Focus #5 (whitespace-only title rejection) and built-in mascot delete protection:
```rust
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
}
```

- [ ] **Step 2: Run test to verify failure**

Run: `cargo test --manifest-path src-tauri/Cargo.toml commands::tests`
Expected: FAIL (`commands` module missing).

- [ ] **Step 3: Implement `windows.rs`, `commands.rs`, and wire `lib.rs`**

- `windows.rs`:
  - `setup_desktop_widget`: clamps saved `settings.widget_bounds` via `win32::clamp_bounds_to_monitors`, applies size/position, applies `win32::apply_desktop_widget_win32`, shows window, intercepts `CloseRequested` to prevent exiting.
  - `sync_reminder_popup`: if `active_popup_queue` is non-empty (or test reminder active), lazily creates `reminder-popup` (`WebviewUrl::App("index.html#popup".into())`, transparent, frameless, `always_on_top(true)`, `skip_taskbar(true)`, size ~`440x230` for mascot mode / `360x160` for minimal mode) and applies `win32::apply_popup_noactivate_topmost` at `compute_popup_origin`; if already open, re-asserts topmost and emits `state-changed`; if queue becomes empty (after frontend signals completion praise done via `dismiss_test_or_empty_popup`), destroys `reminder-popup` to free WebView2 renderer RAM.
  - `open_settings_window`: lazily creates `settings-window` (`index.html#settings`, decorated standard window `720x580`, centered) or focuses existing one; closing destroys it naturally.
  - `setup_tray`: builds tray icon with right-click menu: 「显示/置前桌面清单」「快速新建待办」（置前桌面清单并向前端发送 `focus-quick-add` 事件自动聚焦输入框）「测试提醒弹窗」「锁定/解锁桌面位置」「打开设置」「开机自启」「退出」.
- `commands.rs`: implements all IPC commands cleanly, syncs `tauri-plugin-autostart` whenever `settings.auto_start` toggles, re-applies `desktop_layer_mode` when changed, and emits `state-changed`.
- `lib.rs`: registers `tauri-plugin-single-instance` (focusing/raising `desktop-widget` if user launches `.exe` a second time), `tauri-plugin-autostart`, `tauri-plugin-dialog`, runs initial `reset_for_new_day` + `evaluate_due_reminders` on boot, spawns 1-second tokio scheduler ticker, and starts `win32::start_session_unlock_listener` triggering immediate catch-up evaluation + topmost re-assertion.

- [ ] **Step 4: Run `cargo test` and verify clean compile**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: PASS (all unit tests pass, zero compile errors).

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/windows.rs src-tauri/src/commands.rs src-tauri/src/lib.rs
git commit -m "feat: wire multi-window lifecycle, lazy popup/settings windows, tray and IPC commands"
```

---

### Task 6: Frontend — Shared Theme, API Layer, Task Grouping & Desktop Checklist Widget

**Files:**
- Create: `src/types.ts`, `src/api.ts`, `src/utils/taskGrouping.ts`, `src/utils/taskGrouping.test.ts`
- Create: `src/styles/theme.css`, `src/styles/desktop.css`
- Create: `src/components/Icons.tsx`, `src/components/MascotAvatar.tsx`
- Create: `src/views/DesktopWidget.tsx`, `src/main.tsx`

**Interfaces:**
- Consumes: IPC commands & `AppSnapshot` / `state-changed` event from Task 5
- Produces:
  - `src/types.ts`: exact TS interfaces matching `models.rs`
  - `src/api.ts`: typed `api.*` methods + `subscribeSnapshot(cb)`
  - `src/components/MascotAvatar.tsx`: `<MascotAvatar mascot={...} size={number} className={string} />` (maps `builtin:dafeiyu` / `builtin:hajimi` / `builtin:xiaozhan` to static Vite imports and custom file paths via `convertFileSrc`, with `onError` fallback to `dafeiyu.png`)
  - `src/utils/taskGrouping.ts`: `partitionTasks(tasks: Task[], todayIso: string, holidays: HolidayCalendar) -> { todayActive: Task[], plannedOffDay: Task[], todayCompleted: Task[] }`, `isTaskOverdue(task: Task, now: Date) -> boolean`

- [ ] **Step 1: Write failing Vitest unit tests in `src/utils/taskGrouping.test.ts`**

Cover task partitioning, pinning order, off-day recurring tasks, future one-time tasks, and overdue detection:
```ts
describe('partitionTasks', () => {
  it('places pinned tasks first in todayActive and moves Saturday workday task to plannedOffDay', () => {
    // Saturday 2026-12-26: cn_workday task goes to plannedOffDay; unscheduled & pinned tasks stay in todayActive
  });
  it('keeps overdue past-day one-time task in todayActive and future one-time task in plannedOffDay', () => {
    // 2026-12-28 one-time incomplete -> todayActive (isTaskOverdue=true)
    // 2026-12-31 one-time incomplete -> plannedOffDay
  });
  it('moves completed tasks to todayCompleted', () => {
    // completed=true -> todayCompleted
  });
});
```

- [ ] **Step 2: Run Vitest to verify failure**

Run: `pnpm vitest run src/utils/taskGrouping.test.ts`
Expected: FAIL (`taskGrouping.ts` does not exist).

- [ ] **Step 3: Implement `types.ts`, `api.ts`, `taskGrouping.ts`, `theme.css`, `Icons.tsx`, `MascotAvatar.tsx`, `DesktopWidget.tsx`, `desktop.css`, `main.tsx`**

Key details from spec:
- `DesktopWidget.tsx`:
  - Transparent outer canvas with top padding (`~28px`) so the overhanging mini mascot (`~58px`) peeks cleanly above the top-right edge of the translucent card without clipping!
  - Hovering mini mascot triggers subtle CSS bounce; clicking mini mascot cycles/shows a quick playful status bubble or opens mascot switcher.
  - Header bar: draggable via Tauri `startDragging()` ONLY when `!settings.locked`; title + today's date + lock toggle button + gear button (opens `settings-window`).
  - Quick-add bar: text input (rejects blank/whitespace cleanly, Enter to submit) + compact inline time (`HH:mm`) & repeat pill (`不重复 / 每天 / 工作日 / 每周几`, plus optional date when `不重复`). When a newly added task lands in `plannedOffDay`, briefly display an inline hint「已加入「计划中 / 非今日」」and auto-expand that section briefly.
  - Main list (`今日待办`): checkbox (disabled during in-flight click to prevent double-click race), title, time/repeat badge, 「已逾期」badge if overdue, hover actions (pin, edit inline, delete).
  - Collapsible section 1: 「计划中 / 非今日 (N)」 (default collapsed; non-today recurring tasks show rule badge + edit/delete only, no today checkbox).
  - Collapsible section 2: 「今日已完成 (N)」 (default collapsed; allows unchecking).
  - Persists widget position/size changes (debounced 400ms via `save_widget_bounds`).
- `MascotAvatar.tsx`: handles `onError` cleanly by falling back to bundled `dafeiyu.png` (Review Focus #3).

- [ ] **Step 4: Run Vitest and TypeScript/Vite build verification**

Run: `pnpm vitest run && pnpm tsc --noEmit && pnpm vite build`
Expected: PASS (all Vitest tests pass, zero TS errors, Vite build succeeds).

- [ ] **Step 5: Commit**

```bash
git add src/ index.html
git commit -m "feat: implement desktop checklist widget, overhanging mascot and task grouping"
```

---

### Task 7: Frontend — Reminder Popup Card, Settings/Mascot Manager & Full Release Verification

**Files:**
- Create: `src/views/ReminderPopup.tsx`, `src/styles/popup.css`
- Create: `src/views/SettingsWindow.tsx`, `src/styles/settings.css`
- Modify: `src/main.tsx` (wire `#popup` and `#settings` views)

**Interfaces:**
- Consumes: `src/types.ts`, `src/api.ts`, `src/components/MascotAvatar.tsx`, `src/components/Icons.tsx`, `src/styles/theme.css`
- Produces: Complete functional `#popup` and `#settings` windows + release Windows binary.

- [ ] **Step 1: Implement `ReminderPopup.tsx` and `popup.css`**

Key details from spec:
- Reads `snapshot.popup_payload` (`items`, `is_test`).
- **二次元角色气泡模式 (`popup_style === 'mascot'`)**:
  - Full-transparent window; overhanging character PNG/GIF (~`128px`) on the left, clean speech bubble on the right with subtle tail, mascot name, state-selected dialogue line (`snooze_count === 0` -> `lines.initial`, `snooze_count >= 1` -> `lines.snooze`, on clicking「已完成」-> swaps to `lines.complete` for `1200ms` before calling `complete_reminder` / advancing queue or `dismiss_test_or_empty_popup`).
  - Task title + scheduled time badge + 「已逾期」tag if `is_overdue` + queue counter badge (`1 / N`) when `items.length > 1`.
  - Action buttons: primary「已完成」(idempotent guarded while praising) +「稍后再提醒」(default `settings.default_snooze_minutes` button + compact `5m / 10m / 15m` pills).
- **极简纯卡片模式 (`popup_style === 'minimal'`)**:
  - Clean card without mascot or speech bubble; task title, time, queue badge, 「已完成」and「稍后再提醒」buttons.
- **2-minute gentle visual pulse**: after staying unacknowledged for 120 seconds, applies a subtle silent CSS breathing border animation (`@keyframes gentle-pulse`) — zero sound, zero jarring shake.

- [ ] **Step 2: Implement `SettingsWindow.tsx` and `settings.css`**

Clean, lightweight single-column or compact side-nav settings window (no bloated UI libraries):
- **提醒设置**: 提醒样式（二次元气泡 / 极简纯卡片）、弹出位置（右下角 / 顶部居中 / 屏幕正中）、默认稍后时长（5 / 10 / 15 分钟）、静音 / 极轻提示音开关、一键「测试提醒弹窗」按钮。
- **角色与台词管理**:
  - 卡片网格切换当前启用角色（内置「大肥鱼」「哈基米」「小栈」+ 自定义角色），同时联动桌面挂件与提醒弹窗。
  - 点击「导入自定义角色」：调用 `@tauri-apps/plugin-dialog` 选择本地 `png`/`gif`/`webp` 文件，填写名称与三态台词（首次提醒 / 推迟催促 / 完成夸奖），实时预览效果。
  - 支持编辑所有角色（含内置角色）的三态台词；自定义角色支持删除。
- **桌面清单外观**: 浅色/深色半透明主题、透明度滑块（35%–95%）、显示/隐藏桌面小角色挂件、锁定/解锁桌面位置、桌面底层模式切换（推荐桌面锚定 / 仅置底兼容模式）。
- **系统与节假日**: 开机自启开关、当前中国法定节假日表标签与覆盖范围展示、一键导入自定义节假日 JSON 文件按钮。

- [ ] **Step 3: Wire `#popup` and `#settings` in `src/main.tsx` and run full test & build verification**

Run:
```powershell
pnpm vitest run
pnpm tsc --noEmit
cargo test --manifest-path src-tauri/Cargo.toml
pnpm tauri build
```
Expected: All Rust & Vitest unit tests PASS; `pnpm tauri build` compiles a clean Windows release executable & installer in `src-tauri/target/release/`.

- [ ] **Step 4: Live Windows 11 Verification Checklist**

Launch the built binary and verify:
1. `desktop-widget` renders cleanly on desktop with translucent card + overhanging mini mascot (`大肥鱼` / `哈基米` / `小栈`), hidden from Taskbar & `Alt+Tab`, stays visible after `Win+D`.
2. Creating "打下班卡" (18:00, 工作日) works in < 3 seconds; switching mascot updates desktop mini mascot immediately.
3. Triggering「测试提醒弹窗」and an actual 1-minute timed task pops `reminder-popup` over a maximized browser/IDE without stealing keyboard focus, persists until clicked, plays 1.2s praise line on「已完成」, and destroys popup window cleanly afterward.
4. Importing a custom PNG/GIF mascot and editing dialogue lines works and survives restart.
5. Check Task Manager idle memory footprint (1 active WebView2 window, Rust binary lightweight) and bundle size in `src-tauri/target/release/`.

- [ ] **Step 5: Commit**

```bash
git add src/ src-tauri/
git commit -m "feat: add reminder popup card, settings/mascot manager and complete release build"
```

use crate::models::{PopupPosition, WidgetBounds};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(self) -> i32 {
        (self.right - self.left).max(1)
    }

    pub fn height(self) -> i32 {
        (self.bottom - self.top).max(1)
    }

    pub fn contains_point(self, x: i32, y: i32) -> bool {
        x >= self.left && x < self.right && y >= self.top && y < self.bottom
    }
}

pub fn clamp_bounds_to_monitors(
    bounds: WidgetBounds,
    monitors: &[Rect],
    primary: Rect,
) -> WidgetBounds {
    let w = bounds.width.clamp(260, primary.width());
    let h = bounds.height.clamp(280, primary.height());
    let center_x = bounds.x + w / 2;
    let center_y = bounds.y + h / 2;

    let target_rect = monitors
        .iter()
        .copied()
        .find(|m| m.contains_point(center_x, center_y))
        .unwrap_or(primary);

    let max_x = (target_rect.right - w).max(target_rect.left);
    let max_y = (target_rect.bottom - h).max(target_rect.top);

    let x = bounds.x.clamp(target_rect.left, max_x);
    let y = bounds.y.clamp(target_rect.top, max_y);

    WidgetBounds {
        x,
        y,
        width: w.min(target_rect.width()),
        height: h.min(target_rect.height()),
    }
}

pub fn compute_popup_origin(
    position: PopupPosition,
    popup_w: i32,
    popup_h: i32,
    primary_work_area: Rect,
) -> (i32, i32) {
    let wa = primary_work_area;
    match position {
        PopupPosition::BottomRight => (wa.right - popup_w - 20, wa.bottom - popup_h - 20),
        PopupPosition::TopCenter => (wa.left + (wa.width() - popup_w) / 2, wa.top + 24),
        PopupPosition::Center => (
            wa.left + (wa.width() - popup_w) / 2,
            wa.top + (wa.height() - popup_h) / 2,
        ),
    }
}

#[cfg(target_os = "windows")]
mod imp {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicI64, Ordering};
    use std::sync::OnceLock;
    use std::time::{SystemTime, UNIX_EPOCH};

    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    use windows_sys::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO,
    };
    use windows_sys::Win32::System::Diagnostics::Debug::MessageBeep;
    use windows_sys::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
    use windows_sys::Win32::System::RemoteDesktop::{
        WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
    };
    use windows_sys::Win32::UI::Controls::Dialogs::{
        GetOpenFileNameW, OFN_EXPLORER, OFN_FILEMUSTEXIST, OFN_NOCHANGEDIR, OFN_PATHMUSTEXIST,
        OPENFILENAMEW,
    };
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, EnumWindows, FindWindowExW,
        FindWindowW, GetMessageW, GetWindowLongPtrW, RegisterClassW, SetForegroundWindow,
        SetWindowLongPtrW, SetWindowPos, TranslateMessage, GWL_EXSTYLE, GWLP_HWNDPARENT,
        HWND_BOTTOM, HWND_TOP, HWND_TOPMOST, MB_OK, MONITORINFOF_PRIMARY, MSG,
        PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, SC_MINIMIZE, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, WINDOWPOS,
        WM_ENTERSIZEMOVE, WM_EXITSIZEMOVE, WM_POWERBROADCAST, WM_SYSCOMMAND,
        WM_WINDOWPOSCHANGING, WM_WTSSESSION_CHANGE, WNDCLASSW,
        WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_OVERLAPPEDWINDOW,
        WTS_SESSION_UNLOCK,
    };

    use super::Rect;
    use crate::models::DesktopLayerMode;

    const DESKTOP_SUBCLASS_ID: usize = 0xD357_0001;
    static ALLOW_RAISE_UNTIL_MS: AtomicI64 = AtomicI64::new(0);
    static UNLOCK_CALLBACK: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

    #[repr(C)]
    struct AccentPolicy {
        accent_state: u32,
        accent_flags: u32,
        gradient_color: u32,
        animation_id: u32,
    }

    #[repr(C)]
    struct WindowCompositionAttribData {
        attrib: u32,
        pv_data: *mut c_void,
        cb_data: usize,
    }

    const WCA_ACCENT_POLICY: u32 = 19;
    const ACCENT_ENABLE_BLURBEHIND: u32 = 3;
    const ACCENT_ENABLE_ACRYLICBLURBEHIND: u32 = 4;

    unsafe fn set_window_accent(hwnd: HWND, accent_state: u32, gradient_color: u32) {
        let user32_name = wide_null("user32.dll");
        let hmod = GetModuleHandleW(user32_name.as_ptr());
        if hmod.is_null() {
            return;
        }
        let proc = GetProcAddress(hmod, b"SetWindowCompositionAttribute\0".as_ptr());
        let Some(func) = proc else {
            return;
        };
        let set_wca: unsafe extern "system" fn(HWND, *mut WindowCompositionAttribData) -> BOOL =
            std::mem::transmute(func);
        let mut policy = AccentPolicy {
            accent_state,
            accent_flags: 2,
            gradient_color,
            animation_id: 0,
        };
        let mut data = WindowCompositionAttribData {
            attrib: WCA_ACCENT_POLICY,
            pv_data: (&mut policy as *mut AccentPolicy) as *mut c_void,
            cb_data: size_of::<AccentPolicy>(),
        };
        let _ = set_wca(hwnd, &mut data);
    }

    unsafe fn apply_liquid_glass_acrylic(hwnd: HWND) {
        // Hardware-antialiased Windows 11 rounded corners + real GPU Acrylic desktop blur
        // Minimal 1% tint (0x01FFFFFF) so CSS Liquid Glass fully controls light/dark & opacity
        let pref = DWMWCP_ROUND as u32;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&pref as *const u32) as *const c_void,
            size_of::<u32>() as u32,
        );
        set_window_accent(hwnd, ACCENT_ENABLE_ACRYLICBLURBEHIND, 0x01FF_FFFF);
    }

    fn now_ms() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0)
    }

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe extern "system" fn find_workerw_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let defview_name = wide_null("SHELLDLL_DefView");
        let defview = FindWindowExW(hwnd, null_mut(), defview_name.as_ptr(), null());
        if !defview.is_null() {
            // Return the top-level WorkerW hosting SHELLDLL_DefView (not the child itself)
            let out = lparam as *mut HWND;
            *out = hwnd;
            return 0;
        }
        1
    }

    unsafe fn find_desktop_owner() -> HWND {
        let progman_name = wide_null("Progman");
        let progman = FindWindowW(progman_name.as_ptr(), null());
        if !progman.is_null() {
            let defview_name = wide_null("SHELLDLL_DefView");
            let defview = FindWindowExW(progman, null_mut(), defview_name.as_ptr(), null());
            if !defview.is_null() {
                return progman;
            }
        }
        let mut found: HWND = null_mut();
        EnumWindows(Some(find_workerw_proc), (&mut found as *mut HWND) as LPARAM);
        if !found.is_null() {
            return found;
        }
        progman
    }

    unsafe extern "system" fn desktop_subclass_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _uid_subclass: usize,
        _dw_ref_data: usize,
    ) -> LRESULT {
        match msg {
            WM_SYSCOMMAND => {
                if (wparam & 0xFFF0) == (SC_MINIMIZE as usize) {
                    return 0;
                }
            }
            WM_ENTERSIZEMOVE => {
                // Switch to standard blur-behind during active drag for 60fps zero-stutter dragging
                set_window_accent(hwnd, ACCENT_ENABLE_BLURBEHIND, 0x01FF_FFFF);
            }
            WM_EXITSIZEMOVE => {
                // Restore rich GPU Acrylic blur right when drag finishes
                set_window_accent(hwnd, ACCENT_ENABLE_ACRYLICBLURBEHIND, 0x01FF_FFFF);
            }
            WM_WINDOWPOSCHANGING => {
                if now_ms() > ALLOW_RAISE_UNTIL_MS.load(Ordering::Relaxed) && lparam != 0 {
                    let wp = &mut *(lparam as *mut WINDOWPOS);
                    wp.hwndInsertAfter = HWND_BOTTOM;
                    wp.flags &= !SWP_NOZORDER;
                }
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    pub fn apply_desktop_widget_win32(hwnd_raw: isize, mode: DesktopLayerMode) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() {
            return;
        }
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_ex = (ex & !(WS_EX_APPWINDOW as isize)) | (WS_EX_TOOLWINDOW as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex);

            match mode {
                DesktopLayerMode::DesktopPin => {
                    let owner = find_desktop_owner();
                    if !owner.is_null() {
                        SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, owner as isize);
                    }
                }
                DesktopLayerMode::BottomOnly => {
                    SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
                }
            }

            let _ = SetWindowSubclass(hwnd, Some(desktop_subclass_proc), DESKTOP_SUBCLASS_ID, 0);
            apply_liquid_glass_acrylic(hwnd);
            SetWindowPos(
                hwnd,
                HWND_BOTTOM,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    pub fn bring_desktop_widget_to_front_once(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() {
            return;
        }
        ALLOW_RAISE_UNTIL_MS.store(now_ms() + 4_000, Ordering::Relaxed);
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOP,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            SetForegroundWindow(hwnd);
        }
    }

    pub fn apply_popup_noactivate_topmost(hwnd_raw: isize, x: i32, y: i32) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() {
            return;
        }
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_ex = (ex & !(WS_EX_APPWINDOW as isize))
                | (WS_EX_TOOLWINDOW as isize)
                | (WS_EX_NOACTIVATE as isize)
                | (WS_EX_TOPMOST as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex);
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                x,
                y,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
            );
        }
    }

    pub fn reassert_popup_topmost(hwnd_raw: isize) {
        let hwnd = hwnd_raw as HWND;
        if hwnd.is_null() {
            return;
        }
        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }

    struct MonitorCollector {
        all: Vec<Rect>,
        primary: Option<Rect>,
    }

    unsafe extern "system" fn enum_monitors_proc(
        hmon: HMONITOR,
        _hdc: HDC,
        _rect: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let mut info: MONITORINFO = zeroed();
        info.cbSize = size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut info) != 0 {
            let r = Rect {
                left: info.rcWork.left,
                top: info.rcWork.top,
                right: info.rcWork.right,
                bottom: info.rcWork.bottom,
            };
            let collector = &mut *(lparam as *mut MonitorCollector);
            if (info.dwFlags & MONITORINFOF_PRIMARY) != 0 {
                collector.primary = Some(r);
            }
            collector.all.push(r);
        }
        1
    }

    fn query_monitors() -> MonitorCollector {
        let mut collector = MonitorCollector {
            all: Vec::new(),
            primary: None,
        };
        unsafe {
            EnumDisplayMonitors(
                null_mut(),
                null(),
                Some(enum_monitors_proc),
                (&mut collector as *mut MonitorCollector) as LPARAM,
            );
        }
        if collector.all.is_empty() {
            let fallback = Rect {
                left: 0,
                top: 0,
                right: 1920,
                bottom: 1040,
            };
            collector.all.push(fallback);
            collector.primary = Some(fallback);
        }
        collector
    }

    pub fn primary_monitor_work_area() -> Rect {
        let c = query_monitors();
        c.primary.unwrap_or(c.all[0])
    }

    pub fn all_monitor_work_areas() -> Vec<Rect> {
        query_monitors().all
    }

    unsafe extern "system" fn session_wnd_proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        match msg {
            WM_WTSSESSION_CHANGE => {
                if wparam == (WTS_SESSION_UNLOCK as usize) {
                    if let Some(cb) = UNLOCK_CALLBACK.get() {
                        cb();
                    }
                }
            }
            WM_POWERBROADCAST => {
                if wparam == (PBT_APMRESUMEAUTOMATIC as usize)
                    || wparam == (PBT_APMRESUMESUSPEND as usize)
                {
                    if let Some(cb) = UNLOCK_CALLBACK.get() {
                        cb();
                    }
                }
            }
            _ => {}
        }
        DefWindowProcW(hwnd, msg, wparam, lparam)
    }

    pub fn start_session_unlock_listener<F: Fn() + Send + Sync + 'static>(on_unlock_or_resume: F) {
        if UNLOCK_CALLBACK.set(Box::new(on_unlock_or_resume)).is_err() {
            return;
        }
        let _ = std::thread::Builder::new()
            .name("desktodo-session-listener".to_string())
            .spawn(|| unsafe {
                let hinstance = GetModuleHandleW(null());
                let class_name = wide_null("DeskTodoSessionHiddenWnd");
                let wc = WNDCLASSW {
                    style: 0,
                    lpfnWndProc: Some(session_wnd_proc),
                    cbClsExtra: 0,
                    cbWndExtra: 0,
                    hInstance: hinstance,
                    hIcon: null_mut(),
                    hCursor: null_mut(),
                    hbrBackground: null_mut(),
                    lpszMenuName: null(),
                    lpszClassName: class_name.as_ptr(),
                };
                RegisterClassW(&wc);
                let hwnd = CreateWindowExW(
                    0,
                    class_name.as_ptr(),
                    class_name.as_ptr(),
                    WS_OVERLAPPEDWINDOW,
                    0,
                    0,
                    0,
                    0,
                    null_mut(),
                    null_mut(),
                    hinstance,
                    null::<c_void>(),
                );
                if hwnd.is_null() {
                    return;
                }
                let _ = WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION);
                let mut msg: MSG = zeroed();
                while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                    TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            });
    }

    pub fn play_subtle_chime() {
        unsafe {
            let _ = MessageBeep(MB_OK);
        }
    }

    pub fn pick_file_dialog(
        hwnd_owner: isize,
        title: &str,
        filter_name: &str,
        extensions: &[String],
    ) -> Option<String> {
        let pattern = if extensions.is_empty() {
            "*.*".to_string()
        } else {
            extensions
                .iter()
                .map(|e| format!("*.{}", e.trim_start_matches('.')))
                .collect::<Vec<_>>()
                .join(";")
        };
        let label = format!("{filter_name} ({pattern})");
        let mut filter: Vec<u16> = Vec::new();
        filter.extend(label.encode_utf16());
        filter.push(0);
        filter.extend(pattern.encode_utf16());
        filter.push(0);
        filter.push(0);

        let title_w = wide_null(title);
        let mut file_buf: Vec<u16> = vec![0; 4096];

        unsafe {
            let mut ofn: OPENFILENAMEW = zeroed();
            ofn.lStructSize = size_of::<OPENFILENAMEW>() as u32;
            ofn.hwndOwner = hwnd_owner as HWND;
            ofn.lpstrFilter = filter.as_ptr();
            ofn.lpstrFile = file_buf.as_mut_ptr();
            ofn.nMaxFile = file_buf.len() as u32;
            ofn.lpstrTitle = title_w.as_ptr();
            ofn.Flags = OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;

            if GetOpenFileNameW(&mut ofn) != 0 {
                let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
                let path = String::from_utf16_lossy(&file_buf[..len]);
                if !path.is_empty() {
                    return Some(path);
                }
            }
        }
        None
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::Rect;
    use crate::models::DesktopLayerMode;

    pub fn apply_desktop_widget_win32(_hwnd: isize, _mode: DesktopLayerMode) {}
    pub fn bring_desktop_widget_to_front_once(_hwnd: isize) {}
    pub fn apply_popup_noactivate_topmost(_hwnd: isize, _x: i32, _y: i32) {}
    pub fn reassert_popup_topmost(_hwnd: isize) {}
    pub fn primary_monitor_work_area() -> Rect {
        Rect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        }
    }
    pub fn all_monitor_work_areas() -> Vec<Rect> {
        vec![primary_monitor_work_area()]
    }
    pub fn start_session_unlock_listener<F: Fn() + Send + Sync + 'static>(_cb: F) {}
    pub fn play_subtle_chime() {}
    pub fn pick_file_dialog(
        _hwnd_owner: isize,
        _title: &str,
        _filter_name: &str,
        _extensions: &[String],
    ) -> Option<String> {
        None
    }
}

pub use imp::{
    all_monitor_work_areas, apply_desktop_widget_win32, apply_popup_noactivate_topmost,
    bring_desktop_widget_to_front_once, pick_file_dialog, play_subtle_chime,
    primary_monitor_work_area, reassert_popup_topmost, start_session_unlock_listener,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clamp_bounds_recovers_offscreen_unplugged_monitor() {
        let primary = Rect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        let saved = WidgetBounds {
            x: 2500,
            y: 120,
            width: 320,
            height: 480,
        };
        let clamped = clamp_bounds_to_monitors(saved, &[primary], primary);
        assert!(clamped.x >= primary.left && clamped.x + clamped.width <= primary.right);
        assert!(clamped.y >= primary.top && clamped.y + clamped.height <= primary.bottom);
    }

    #[test]
    fn test_clamp_bounds_preserves_valid_secondary_monitor_position() {
        let primary = Rect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        let secondary = Rect {
            left: 1920,
            top: 0,
            right: 3840,
            bottom: 1080,
        };
        let saved = WidgetBounds {
            x: 2100,
            y: 100,
            width: 320,
            height: 480,
        };
        let clamped = clamp_bounds_to_monitors(saved, &[primary, secondary], primary);
        assert_eq!(clamped.x, 2100);
        assert_eq!(clamped.y, 100);
    }

    #[test]
    fn test_compute_popup_origin_positions() {
        let wa = Rect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        let (br_x, br_y) = compute_popup_origin(PopupPosition::BottomRight, 420, 210, wa);
        assert_eq!((br_x, br_y), (1920 - 420 - 20, 1040 - 210 - 20));
        let (tc_x, tc_y) = compute_popup_origin(PopupPosition::TopCenter, 420, 210, wa);
        assert_eq!((tc_x, tc_y), ((1920 - 420) / 2, 24));
        let (c_x, c_y) = compute_popup_origin(PopupPosition::Center, 420, 210, wa);
        assert_eq!((c_x, c_y), ((1920 - 420) / 2, (1040 - 210) / 2));
    }
}

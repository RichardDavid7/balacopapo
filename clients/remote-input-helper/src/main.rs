//! Balacopapo Native Remote Input Helper (Windows)
//!
//! Reads line-delimited input commands from stdin and dispatches them via Win32
//! `SendInput` with Per-Monitor V2 DPI awareness, exact DWM window frame bounds
//! (`MW`), multi-monitor virtual-desktop absolute positioning (`M`), and raw
//! relative mouse deltas (`MR`) for 3D camera / Pointer Lock games.

#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("balacopapo-remote-input only runs on Windows.");
    std::process::exit(1);
}

#[cfg(target_os = "windows")]
mod win_input {
    use std::io::{self, BufRead};
    use std::mem::{size_of, zeroed};

    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBDINPUT,
        KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, MOUSEEVENTF_ABSOLUTE,
        MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP,
        MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK,
        MOUSEEVENTF_WHEEL, MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, GetWindowRect, IsWindow, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    fn enable_dpi_awareness() {
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
    }

    fn send_mouse_abs(abs_x: i32, abs_y: i32) {
        let mut input: INPUT = unsafe { zeroed() };
        input.r#type = INPUT_MOUSE;
        input.Anonymous = INPUT_0 {
            mi: MOUSEINPUT {
                dx: abs_x.clamp(0, 65535),
                dy: abs_y.clamp(0, 65535),
                mouseData: 0,
                dwFlags: MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
                time: 0,
                dwExtraInfo: 0,
            },
        };
        unsafe {
            let _ = SendInput(1, &input, size_of::<INPUT>() as i32);
        }
    }

    fn send_mouse_rel(dx: i32, dy: i32) {
        if dx == 0 && dy == 0 {
            return;
        }
        let mut input: INPUT = unsafe { zeroed() };
        input.r#type = INPUT_MOUSE;
        input.Anonymous = INPUT_0 {
            mi: MOUSEINPUT {
                dx: dx.clamp(-8192, 8192),
                dy: dy.clamp(-8192, 8192),
                mouseData: 0,
                dwFlags: MOUSEEVENTF_MOVE,
                time: 0,
                dwExtraInfo: 0,
            },
        };
        unsafe {
            let _ = SendInput(1, &input, size_of::<INPUT>() as i32);
        }
    }

    fn query_window_frame_rect(hwnd: HWND) -> Option<RECT> {
        unsafe {
            if IsWindow(hwnd) == 0 {
                return None;
            }
            let mut rect: RECT = zeroed();
            let hr = DwmGetWindowAttribute(
                hwnd,
                DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                (&mut rect as *mut RECT).cast(),
                size_of::<RECT>() as u32,
            );
            if hr == 0 && rect.right > rect.left && rect.bottom > rect.top {
                return Some(rect);
            }
            if GetWindowRect(hwnd, &mut rect) != 0
                && rect.right > rect.left
                && rect.bottom > rect.top
            {
                return Some(rect);
            }
            None
        }
    }

    /// Maps normalized `[0..65535]` coordinates inside `hwnd`'s visible DWM frame
    /// to virtual-desktop `[0..65535]` coordinates and moves the cursor there.
    fn send_mouse_window(hwnd_val: usize, norm_x: i32, norm_y: i32) -> bool {
        let hwnd = hwnd_val as HWND;
        let Some(rect) = query_window_frame_rect(hwnd) else {
            return false;
        };

        let nx = norm_x.clamp(0, 65535) as i64;
        let ny = norm_y.clamp(0, 65535) as i64;
        let w = (rect.right - rect.left - 1).max(1) as i64;
        let h = (rect.bottom - rect.top - 1).max(1) as i64;

        let px = rect.left as i64 + (nx * w) / 65535;
        let py = rect.top as i64 + (ny * h) / 65535;

        let (vx, vy, vw, vh) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN) as i64,
                GetSystemMetrics(SM_YVIRTUALSCREEN) as i64,
                (GetSystemMetrics(SM_CXVIRTUALSCREEN) - 1).max(1) as i64,
                (GetSystemMetrics(SM_CYVIRTUALSCREEN) - 1).max(1) as i64,
            )
        };

        let abs_x = (((px - vx) * 65535) / vw).clamp(0, 65535) as i32;
        let abs_y = (((py - vy) * 65535) / vh).clamp(0, 65535) as i32;
        send_mouse_abs(abs_x, abs_y);
        true
    }

    fn send_mouse_button(btn: i32, down: bool) {
        let flag = match (btn, down) {
            (0, true) => MOUSEEVENTF_LEFTDOWN,
            (0, false) => MOUSEEVENTF_LEFTUP,
            (2, true) => MOUSEEVENTF_RIGHTDOWN,
            (2, false) => MOUSEEVENTF_RIGHTUP,
            (1, true) => MOUSEEVENTF_MIDDLEDOWN,
            (1, false) => MOUSEEVENTF_MIDDLEUP,
            _ => return,
        };
        let mut input: INPUT = unsafe { zeroed() };
        input.r#type = INPUT_MOUSE;
        input.Anonymous = INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: 0,
                dwFlags: flag,
                time: 0,
                dwExtraInfo: 0,
            },
        };
        unsafe {
            let _ = SendInput(1, &input, size_of::<INPUT>() as i32);
        }
    }

    fn send_mouse_wheel(delta: i32) {
        if delta == 0 {
            return;
        }
        let mut input: INPUT = unsafe { zeroed() };
        input.r#type = INPUT_MOUSE;
        input.Anonymous = INPUT_0 {
            mi: MOUSEINPUT {
                dx: 0,
                dy: 0,
                mouseData: delta as u32,
                dwFlags: MOUSEEVENTF_WHEEL,
                time: 0,
                dwExtraInfo: 0,
            },
        };
        unsafe {
            let _ = SendInput(1, &input, size_of::<INPUT>() as i32);
        }
    }

    fn is_extended_vk(vk: u16) -> bool {
        matches!(
            vk,
            0x21..=0x28 | 0x2d | 0x2e | 0x5b | 0x5c | 0xa3 | 0xa5
        )
    }

    fn send_key(vk: u16, down: bool) {
        if vk == 0 {
            return;
        }
        let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) as u16 };
        let mut flags = if down { 0 } else { KEYEVENTF_KEYUP };
        if is_extended_vk(vk) {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }

        let mut input: INPUT = unsafe { zeroed() };
        input.r#type = INPUT_KEYBOARD;
        input.Anonymous = INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: scan,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        };
        unsafe {
            let _ = SendInput(1, &input, size_of::<INPUT>() as i32);
        }
    }

    pub fn dispatch_line(line: &str) -> bool {
        let mut parts = line.split_whitespace();
        let Some(cmd) = parts.next() else {
            return true;
        };
        match cmd {
            "READY" | "PING" => {}
            "Q" => return false,
            "M" => {
                if let (Some(x), Some(y)) = (parts.next(), parts.next()) {
                    if let (Ok(ax), Ok(ay)) = (x.parse::<i32>(), y.parse::<i32>()) {
                        send_mouse_abs(ax, ay);
                    }
                }
            }
            "MR" => {
                if let (Some(dx), Some(dy)) = (parts.next(), parts.next()) {
                    if let (Ok(rx), Ok(ry)) = (dx.parse::<i32>(), dy.parse::<i32>()) {
                        send_mouse_rel(rx, ry);
                    }
                }
            }
            "MW" => {
                if let (Some(h), Some(nx), Some(ny)) = (parts.next(), parts.next(), parts.next()) {
                    if let (Ok(hwnd), Ok(ix), Ok(iy)) = (
                        h.parse::<usize>(),
                        nx.parse::<i32>(),
                        ny.parse::<i32>(),
                    ) {
                        let _ = send_mouse_window(hwnd, ix, iy);
                    }
                }
            }
            "B" => {
                if let (Some(b), Some(d)) = (parts.next(), parts.next()) {
                    if let Ok(btn) = b.parse::<i32>() {
                        send_mouse_button(btn, d == "1");
                    }
                }
            }
            "W" => {
                if let Some(d) = parts.next() {
                    if let Ok(delta) = d.parse::<i32>() {
                        send_mouse_wheel(delta);
                    }
                }
            }
            "K" => {
                if let (Some(v), Some(d)) = (parts.next(), parts.next()) {
                    if let Ok(vk) = v.parse::<u16>() {
                        send_key(vk, d == "1");
                    }
                }
            }
            _ => {}
        }
        true
    }

    pub fn run() {
        enable_dpi_awareness();
        let stdin = io::stdin();
        for line in stdin.lock().lines() {
            match line {
                Ok(text) => {
                    if !dispatch_line(text.trim()) {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn quit_and_noop_commands_parse_cleanly() {
            assert!(dispatch_line("READY"));
            assert!(dispatch_line("PING"));
            assert!(dispatch_line(""));
            assert!(!dispatch_line("Q"));
        }

        #[test]
        fn extended_virtual_keys_match_navigation_and_right_modifiers() {
            assert!(is_extended_vk(0x25)); // ArrowLeft
            assert!(is_extended_vk(0x5b)); // MetaLeft
            assert!(is_extended_vk(0xa3)); // ControlRight
            assert!(!is_extended_vk(0x57)); // KeyW
        }
    }
}

#[cfg(target_os = "windows")]
fn main() {
    win_input::run();
}

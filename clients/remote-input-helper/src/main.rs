//! Balacopapo Native Remote Input Helper (Windows)
//!
//! Reads line-delimited input commands from stdin and dispatches them via Win32
//! `SendInput` with Per-Monitor V2 DPI awareness, exact DWM window frame bounds
//! (`MW`), multi-monitor virtual-desktop absolute positioning (`M`), raw
//! relative mouse deltas (`MR`) for 3D camera / Pointer Lock games, and up to
//! 4 independent virtual Xbox 360 gamepads (`GP` / `GP_PLUG` / `GP_UNPLUG` /
//! `GP_UNPLUG_ALL`) via the Windows `ViGEmBus` kernel driver.

#[cfg(not(target_os = "windows"))]
fn main() {
    if std::env::args().any(|a| a == "--probe") {
        println!("{{\"mouseKeyboard\":false,\"gamepad\":false,\"gamepadBackend\":\"none\"}}");
        return;
    }
    if std::env::args().any(|a| a == "--keywatch") {
        eprintln!("balacopapo-remote-input --keywatch only runs on Windows.");
        std::process::exit(1);
    }
    eprintln!("balacopapo-remote-input only runs on Windows.");
    std::process::exit(1);
}

#[cfg(target_os = "windows")]
mod win_input {
    use std::io::{self, BufRead, Write};
    use std::mem::{size_of, zeroed};
    use std::sync::mpsc::{self, TryRecvError};
    use std::time::Duration;

    use windows_sys::Win32::Foundation::{HWND, RECT};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows_sys::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE,
        KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, MOUSEEVENTF_ABSOLUTE,
        MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP,
        MOUSEEVENTF_MOVE, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK,
        MOUSEEVENTF_WHEEL, MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, GetWindowRect, IsWindow, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    pub mod vigem {
        use std::ffi::c_void;
        use std::mem::{size_of, zeroed};
        use std::ptr::{null, null_mut};
        use std::thread;
        use std::time::Duration;

        use windows_sys::core::GUID;
        use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
            SetupDiDestroyDeviceInfoList, SetupDiEnumDeviceInterfaces, SetupDiGetClassDevsW,
            SetupDiGetDeviceInterfaceDetailW, DIGCF_DEVICEINTERFACE, DIGCF_PRESENT,
            SP_DEVICE_INTERFACE_DATA, SP_DEVICE_INTERFACE_DETAIL_DATA_W,
        };
        use windows_sys::Win32::Foundation::{
            CloseHandle, GetLastError, ERROR_IO_PENDING, GENERIC_READ, GENERIC_WRITE, HANDLE,
            INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
        };
        use windows_sys::Win32::Storage::FileSystem::{
            CreateFileW, FILE_FLAG_OVERLAPPED, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
        };
        use windows_sys::Win32::System::IO::{
            CancelIoEx, DeviceIoControl, GetOverlappedResult, OVERLAPPED,
        };
        use windows_sys::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

        /// `{96E42B22-F5E9-42F8-B043-ED0F932F014F}` — `GUID_DEVINTERFACE_BUSENUM_VIGEM`.
        pub const GUID_DEVINTERFACE_BUSENUM_VIGEM: GUID = GUID {
            data1: 0x96E4_2B22,
            data2: 0xF5E9,
            data3: 0x42F8,
            data4: [0xB0, 0x43, 0xED, 0x0F, 0x93, 0x2F, 0x01, 0x4F],
        };

        pub const FILE_DEVICE_BUSENUM: u32 = 0x0000_002A;
        pub const METHOD_BUFFERED: u32 = 0;
        pub const FILE_READ_DATA: u32 = 0x0001;
        pub const FILE_WRITE_DATA: u32 = 0x0002;
        pub const IOCTL_VIGEM_BASE: u32 = 0x801;
        pub const VIGEM_COMMON_VERSION: u32 = 0x0001;

        pub const VIGEM_TARGET_XBOX360_WIRED: u32 = 0;
        pub const XBOX360_VID: u16 = 0x045E;
        pub const XBOX360_PID: u16 = 0x028E;

        pub const fn ctl_code(device_type: u32, function: u32, method: u32, access: u32) -> u32 {
            (device_type << 16) | (access << 14) | (function << 2) | method
        }

        pub const IOCTL_VIGEM_PLUGIN_TARGET: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        pub const IOCTL_VIGEM_UNPLUG_TARGET: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x001,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        pub const IOCTL_VIGEM_CHECK_VERSION: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x002,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        pub const IOCTL_XUSB_SUBMIT_REPORT: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x005,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        pub const IOCTL_VIGEM_WAIT_DEVICE_READY: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x007,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        pub const IOCTL_XUSB_GET_USER_INDEX: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x008,
            METHOD_BUFFERED,
            FILE_READ_DATA | FILE_WRITE_DATA,
        );

        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct VigemCheckVersion {
            pub size: u32,
            pub version: u32,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct VigemPluginTarget {
            pub size: u32,
            pub serial_no: u32,
            pub target_type: u32,
            pub vendor_id: u16,
            pub product_id: u16,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct VigemUnplugTarget {
            pub size: u32,
            pub serial_no: u32,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct VigemWaitDeviceReady {
            pub size: u32,
            pub serial_no: u32,
        }

        #[repr(C)]
        #[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
        pub struct XusbReport {
            pub w_buttons: u16,
            pub b_left_trigger: u8,
            pub b_right_trigger: u8,
            pub s_thumb_lx: i16,
            pub s_thumb_ly: i16,
            pub s_thumb_rx: i16,
            pub s_thumb_ry: i16,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct XusbSubmitReport {
            pub size: u32,
            pub serial_no: u32,
            pub report: XusbReport,
        }

        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct XusbGetUserIndex {
            pub size: u32,
            pub serial_no: u32,
            pub user_index: u32,
        }

        #[derive(Clone, Copy, Debug)]
        struct PluggedPad {
            serial: u32,
            _xinput_index: Option<u32>,
        }

        fn ioctl_overlapped(
            handle: HANDLE,
            code: u32,
            in_ptr: *const c_void,
            in_len: u32,
            out_ptr: *mut c_void,
            out_len: u32,
            timeout_ms: u32,
        ) -> bool {
            unsafe {
                let event = CreateEventW(null(), 1, 0, null());
                if event.is_null() {
                    return false;
                }
                let mut ov: OVERLAPPED = zeroed();
                ov.hEvent = event;
                let mut transferred: u32 = 0;

                let ok = DeviceIoControl(
                    handle,
                    code,
                    in_ptr,
                    in_len,
                    out_ptr,
                    out_len,
                    &mut transferred,
                    &mut ov,
                );
                let result = if ok != 0 {
                    true
                } else if GetLastError() == ERROR_IO_PENDING {
                    let wait = WaitForSingleObject(event, timeout_ms);
                    if wait == WAIT_OBJECT_0 {
                        GetOverlappedResult(handle, &ov, &mut transferred, 0) != 0
                    } else {
                        let _ = CancelIoEx(handle, &ov);
                        let _ = WaitForSingleObject(event, 100);
                        false
                    }
                } else {
                    false
                };
                let _ = CloseHandle(event);
                result
            }
        }

        fn open_vigem_bus_handle() -> Option<HANDLE> {
            unsafe {
                let dev_info = SetupDiGetClassDevsW(
                    &GUID_DEVINTERFACE_BUSENUM_VIGEM,
                    null(),
                    null_mut(),
                    DIGCF_PRESENT | DIGCF_DEVICEINTERFACE,
                );
                if dev_info == -1 || dev_info == 0 {
                    return None;
                }

                let mut iface_data: SP_DEVICE_INTERFACE_DATA = zeroed();
                iface_data.cbSize = size_of::<SP_DEVICE_INTERFACE_DATA>() as u32;
                let mut member_index: u32 = 0;
                let mut found: Option<HANDLE> = None;

                while SetupDiEnumDeviceInterfaces(
                    dev_info,
                    null(),
                    &GUID_DEVINTERFACE_BUSENUM_VIGEM,
                    member_index,
                    &mut iface_data,
                ) != 0
                {
                    member_index += 1;
                    let mut required_size: u32 = 0;
                    let _ = SetupDiGetDeviceInterfaceDetailW(
                        dev_info,
                        &iface_data,
                        null_mut(),
                        0,
                        &mut required_size,
                        null_mut(),
                    );
                    if required_size < size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32 {
                        continue;
                    }

                    let mut buf = vec![0u8; required_size as usize];
                    let detail = buf.as_mut_ptr() as *mut SP_DEVICE_INTERFACE_DETAIL_DATA_W;
                    (*detail).cbSize = size_of::<SP_DEVICE_INTERFACE_DETAIL_DATA_W>() as u32;

                    if SetupDiGetDeviceInterfaceDetailW(
                        dev_info,
                        &iface_data,
                        detail,
                        required_size,
                        null_mut(),
                        null_mut(),
                    ) == 0
                    {
                        continue;
                    }

                    let path_ptr = (*detail).DevicePath.as_ptr();
                    let handle = CreateFileW(
                        path_ptr,
                        GENERIC_READ | GENERIC_WRITE,
                        FILE_SHARE_READ | FILE_SHARE_WRITE,
                        null(),
                        OPEN_EXISTING,
                        FILE_FLAG_OVERLAPPED,
                        null_mut(),
                    );
                    if handle == INVALID_HANDLE_VALUE || handle.is_null() {
                        continue;
                    }

                    let check = VigemCheckVersion {
                        size: size_of::<VigemCheckVersion>() as u32,
                        version: VIGEM_COMMON_VERSION,
                    };
                    if ioctl_overlapped(
                        handle,
                        IOCTL_VIGEM_CHECK_VERSION,
                        (&check as *const VigemCheckVersion).cast(),
                        size_of::<VigemCheckVersion>() as u32,
                        null_mut(),
                        0,
                        300,
                    ) {
                        found = Some(handle);
                        break;
                    }

                    let _ = CloseHandle(handle);
                }

                let _ = SetupDiDestroyDeviceInfoList(dev_info);
                found
            }
        }

        pub struct VigemManager {
            handle: Option<HANDLE>,
            connect_attempted: bool,
            slots: [Option<PluggedPad>; 4],
        }

        impl Default for VigemManager {
            fn default() -> Self {
                Self::new()
            }
        }

        impl VigemManager {
            pub fn new() -> Self {
                Self {
                    handle: None,
                    connect_attempted: false,
                    slots: [None; 4],
                }
            }

            pub fn probe_available() -> bool {
                if let Some(handle) = open_vigem_bus_handle() {
                    unsafe {
                        let _ = CloseHandle(handle);
                    }
                    true
                } else {
                    false
                }
            }

            fn ensure_handle(&mut self) -> Option<HANDLE> {
                if let Some(h) = self.handle {
                    return Some(h);
                }
                if self.connect_attempted {
                    return None;
                }
                self.connect_attempted = true;
                self.handle = open_vigem_bus_handle();
                self.handle
            }

            fn plug_raw(handle: HANDLE, serial: u32) -> bool {
                let plugin = VigemPluginTarget {
                    size: size_of::<VigemPluginTarget>() as u32,
                    serial_no: serial,
                    target_type: VIGEM_TARGET_XBOX360_WIRED,
                    vendor_id: XBOX360_VID,
                    product_id: XBOX360_PID,
                };
                if !ioctl_overlapped(
                    handle,
                    IOCTL_VIGEM_PLUGIN_TARGET,
                    (&plugin as *const VigemPluginTarget).cast(),
                    size_of::<VigemPluginTarget>() as u32,
                    null_mut(),
                    0,
                    500,
                ) {
                    return false;
                }
                let wait = VigemWaitDeviceReady {
                    size: size_of::<VigemWaitDeviceReady>() as u32,
                    serial_no: serial,
                };
                // Older ViGEmBus (<1.17) may not implement WAIT_DEVICE_READY; proceed best-effort.
                let _ = ioctl_overlapped(
                    handle,
                    IOCTL_VIGEM_WAIT_DEVICE_READY,
                    (&wait as *const VigemWaitDeviceReady).cast(),
                    size_of::<VigemWaitDeviceReady>() as u32,
                    null_mut(),
                    0,
                    400,
                );
                true
            }

            fn unplug_raw(handle: HANDLE, serial: u32) {
                let unplug = VigemUnplugTarget {
                    size: size_of::<VigemUnplugTarget>() as u32,
                    serial_no: serial,
                };
                let _ = ioctl_overlapped(
                    handle,
                    IOCTL_VIGEM_UNPLUG_TARGET,
                    (&unplug as *const VigemUnplugTarget).cast(),
                    size_of::<VigemUnplugTarget>() as u32,
                    null_mut(),
                    0,
                    300,
                );
            }

            fn submit_raw(handle: HANDLE, serial: u32, report: XusbReport) -> bool {
                let submit = XusbSubmitReport {
                    size: size_of::<XusbSubmitReport>() as u32,
                    serial_no: serial,
                    report,
                };
                ioctl_overlapped(
                    handle,
                    IOCTL_XUSB_SUBMIT_REPORT,
                    (&submit as *const XusbSubmitReport).cast(),
                    size_of::<XusbSubmitReport>() as u32,
                    null_mut(),
                    0,
                    150,
                )
            }

            fn query_user_index(handle: HANDLE, serial: u32) -> Option<u32> {
                for attempt in 0..5 {
                    let mut req = XusbGetUserIndex {
                        size: size_of::<XusbGetUserIndex>() as u32,
                        serial_no: serial,
                        user_index: 0,
                    };
                    if ioctl_overlapped(
                        handle,
                        IOCTL_XUSB_GET_USER_INDEX,
                        (&req as *const XusbGetUserIndex).cast(),
                        size_of::<XusbGetUserIndex>() as u32,
                        (&mut req as *mut XusbGetUserIndex).cast(),
                        size_of::<XusbGetUserIndex>() as u32,
                        150,
                    ) && req.user_index < 4
                    {
                        return Some(req.user_index);
                    }
                    if attempt < 4 {
                        thread::sleep(Duration::from_millis(12));
                    }
                }
                None
            }

            /// Plugs a virtual Xbox 360 controller for logical player `slot` (`1..=4`).
            /// When lower XInput quadrants are unoccupied, transient spacer targets are
            /// plugged and immediately removed so `xusb22.sys` pins this controller to
            /// exact XInput quadrant `slot - 1` (Player 1..4).
            pub fn plug_slot(&mut self, slot: u8) -> bool {
                if !(1..=4).contains(&slot) {
                    return false;
                }
                let idx = (slot - 1) as usize;
                if self.slots[idx].is_some() {
                    return true;
                }
                let Some(handle) = self.ensure_handle() else {
                    return false;
                };

                let serial = 100 + u32::from(slot);
                let desired_xinput = u32::from(slot - 1);

                if !Self::plug_raw(handle, serial) {
                    return false;
                }

                let mut assigned = Self::query_user_index(handle, serial);
                if let Some(got) = assigned {
                    if got < desired_xinput {
                        // Re-plug using transient spacers to claim the requested XInput quadrant.
                        Self::unplug_raw(handle, serial);
                        let mut spacers: Vec<u32> = Vec::new();
                        let needed = (desired_xinput - got).min(3);
                        for s_i in 0..needed {
                            let spacer_serial = 201 + s_i;
                            if Self::plug_raw(handle, spacer_serial) {
                                spacers.push(spacer_serial);
                            }
                        }
                        if Self::plug_raw(handle, serial) {
                            assigned = Self::query_user_index(handle, serial);
                        } else {
                            for sp in spacers {
                                Self::unplug_raw(handle, sp);
                            }
                            return false;
                        }
                        for sp in spacers {
                            Self::unplug_raw(handle, sp);
                        }
                    }
                }

                let _ = Self::submit_raw(handle, serial, XusbReport::default());
                self.slots[idx] = Some(PluggedPad {
                    serial,
                    _xinput_index: assigned,
                });
                true
            }

            pub fn submit_slot(&mut self, slot: u8, report: XusbReport) -> bool {
                if !(1..=4).contains(&slot) {
                    return false;
                }
                let idx = (slot - 1) as usize;
                if self.slots[idx].is_none() && !self.plug_slot(slot) {
                    return false;
                }
                let (Some(handle), Some(pad)) = (self.handle, self.slots[idx]) else {
                    return false;
                };
                Self::submit_raw(handle, pad.serial, report)
            }

            pub fn unplug_slot(&mut self, slot: u8) {
                if !(1..=4).contains(&slot) {
                    return;
                }
                let idx = (slot - 1) as usize;
                if let Some(pad) = self.slots[idx].take() {
                    if let Some(handle) = self.handle {
                        let _ = Self::submit_raw(handle, pad.serial, XusbReport::default());
                        Self::unplug_raw(handle, pad.serial);
                    }
                }
            }

            pub fn unplug_all(&mut self) {
                for slot in 1..=4 {
                    self.unplug_slot(slot);
                }
            }
        }

        impl Drop for VigemManager {
            fn drop(&mut self) {
                self.unplug_all();
                if let Some(handle) = self.handle.take() {
                    unsafe {
                        let _ = CloseHandle(handle);
                    }
                }
            }
        }
    }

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

    pub fn parse_gamepad_command(parts: &mut std::str::SplitWhitespace<'_>) -> Option<(u8, vigem::XusbReport)> {
        let slot = parts.next()?.parse::<u8>().ok()?;
        if !(1..=4).contains(&slot) {
            return None;
        }
        let buttons = parts.next()?.parse::<u16>().ok()?;
        let lt = parts.next()?.parse::<u8>().ok()?;
        let rt = parts.next()?.parse::<u8>().ok()?;
        let lx = parts.next()?.parse::<i16>().ok()?;
        let ly = parts.next()?.parse::<i16>().ok()?;
        let rx = parts.next()?.parse::<i16>().ok()?;
        let ry = parts.next()?.parse::<i16>().ok()?;
        Some((
            slot,
            vigem::XusbReport {
                w_buttons: buttons,
                b_left_trigger: lt,
                b_right_trigger: rt,
                s_thumb_lx: lx,
                s_thumb_ly: ly,
                s_thumb_rx: rx,
                s_thumb_ry: ry,
            },
        ))
    }

    pub fn dispatch_line(line: &str, pads: &mut vigem::VigemManager) -> bool {
        let mut parts = line.split_whitespace();
        let Some(cmd) = parts.next() else {
            return true;
        };
        match cmd {
            "READY" | "PING" => {}
            "Q" => {
                pads.unplug_all();
                return false;
            }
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
            "GP" => {
                if let Some((slot, report)) = parse_gamepad_command(&mut parts) {
                    let _ = pads.submit_slot(slot, report);
                }
            }
            "GP_PLUG" => {
                if let Some(s) = parts.next() {
                    if let Ok(slot) = s.parse::<u8>() {
                        let _ = pads.plug_slot(slot);
                    }
                }
            }
            "GP_UNPLUG" => {
                if let Some(s) = parts.next() {
                    if let Ok(slot) = s.parse::<u8>() {
                        pads.unplug_slot(slot);
                    }
                }
            }
            "GP_UNPLUG_ALL" => {
                pads.unplug_all();
            }
            _ => {}
        }
        true
    }

    const MAX_WATCHED_VKS: usize = 128;

    enum KeywatchCommand {
        Update(Vec<u16>),
        Quit,
    }

    pub fn parse_vk_token(token: &str) -> Option<u16> {
        let parsed = if let Some(hex) = token
            .strip_prefix("0x")
            .or_else(|| token.strip_prefix("0X"))
        {
            u16::from_str_radix(hex, 16).ok()?
        } else {
            token.parse::<u16>().ok()?
        };
        if (1..=254).contains(&parsed) {
            Some(parsed)
        } else {
            None
        }
    }

    pub fn parse_watch_line(line: &str) -> Option<Vec<u16>> {
        let mut parts = line.split_whitespace();
        if parts.next()? != "WATCH" {
            return None;
        }
        let mut seen = [false; 256];
        let mut vks = Vec::new();
        for token in parts {
            if vks.len() >= MAX_WATCHED_VKS {
                break;
            }
            if let Some(vk) = parse_vk_token(token) {
                let idx = vk as usize;
                if !seen[idx] {
                    seen[idx] = true;
                    vks.push(vk);
                }
            }
        }
        Some(vks)
    }

    pub fn apply_watch_update(
        watched_vks: &mut Vec<u16>,
        down: &mut [bool; 256],
        next_vks: Vec<u16>,
    ) {
        let mut next_set = [false; 256];
        for &vk in &next_vks {
            if (1..=254).contains(&vk) {
                next_set[vk as usize] = true;
            }
        }
        for &old_vk in watched_vks.iter() {
            let idx = old_vk as usize;
            if idx < 256 && !next_set[idx] {
                down[idx] = false;
            }
        }
        *watched_vks = next_vks;
    }

    pub fn poll_keywatch_tick<F, W>(
        watched_vks: &[u16],
        down: &mut [bool; 256],
        mut is_vk_down: F,
        out: &mut W,
    ) -> io::Result<bool>
    where
        F: FnMut(u16) -> bool,
        W: Write,
    {
        let mut wrote = false;
        for &vk in watched_vks {
            let idx = vk as usize;
            if idx == 0 || idx > 254 {
                continue;
            }
            let is_down = is_vk_down(vk);
            if is_down != down[idx] {
                down[idx] = is_down;
                if is_down {
                    writeln!(out, "KD {}", vk)?;
                } else {
                    writeln!(out, "KU {}", vk)?;
                }
                wrote = true;
            }
        }
        if wrote {
            out.flush()?;
        }
        Ok(wrote)
    }

    /// Hook-free global key/button watcher using `GetAsyncKeyState` polling (10ms).
    /// Never installs `SetWindowsHookEx` (`WH_MOUSE_LL` / `WH_KEYBOARD_LL`), so
    /// high-polling-rate mice (1k–8kHz) never stall across Windows.
    fn run_keywatch() {
        let (tx, rx) = mpsc::channel::<KeywatchCommand>();

        std::thread::spawn(move || {
            let stdin = io::stdin();
            for line in stdin.lock().lines() {
                let Ok(text) = line else {
                    break;
                };
                let trimmed = text.trim();
                if trimmed == "Q" {
                    let _ = tx.send(KeywatchCommand::Quit);
                    break;
                }
                if let Some(vks) = parse_watch_line(trimmed) {
                    if tx.send(KeywatchCommand::Update(vks)).is_err() {
                        break;
                    }
                }
            }
        });

        let mut watched_vks: Vec<u16> = Vec::new();
        let mut down = [false; 256];
        let stdout = io::stdout();
        let mut out = stdout.lock();

        loop {
            loop {
                match rx.try_recv() {
                    Ok(KeywatchCommand::Update(next_vks)) => {
                        apply_watch_update(&mut watched_vks, &mut down, next_vks);
                    }
                    Ok(KeywatchCommand::Quit) | Err(TryRecvError::Disconnected) => {
                        return;
                    }
                    Err(TryRecvError::Empty) => break,
                }
            }

            if watched_vks.is_empty() {
                match rx.recv() {
                    Ok(KeywatchCommand::Update(next_vks)) => {
                        apply_watch_update(&mut watched_vks, &mut down, next_vks);
                    }
                    Ok(KeywatchCommand::Quit) | Err(_) => return,
                }
                continue;
            }

            if poll_keywatch_tick(
                &watched_vks,
                &mut down,
                |vk| unsafe { (GetAsyncKeyState(i32::from(vk)) as u16 & 0x8000) != 0 },
                &mut out,
            )
            .is_err()
            {
                return;
            }

            std::thread::sleep(Duration::from_millis(10));
        }
    }

    pub fn run() {
        if std::env::args().any(|a| a == "--probe") {
            let gamepad = vigem::VigemManager::probe_available();
            let backend = if gamepad { "win32_vigem" } else { "none" };
            println!(
                "{{\"mouseKeyboard\":true,\"gamepad\":{},\"gamepadBackend\":\"{}\"}}",
                gamepad, backend
            );
            return;
        }
        if std::env::args().any(|a| a == "--keywatch") {
            run_keywatch();
            return;
        }
        enable_dpi_awareness();
        let mut pads = vigem::VigemManager::new();
        let stdin = io::stdin();
        for line in stdin.lock().lines() {
            match line {
                Ok(text) => {
                    if !dispatch_line(text.trim(), &mut pads) {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
        pads.unplug_all();
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::mem::{align_of, size_of};

        #[test]
        fn quit_and_noop_commands_parse_cleanly() {
            let mut pads = vigem::VigemManager::new();
            assert!(dispatch_line("READY", &mut pads));
            assert!(dispatch_line("PING", &mut pads));
            assert!(dispatch_line("", &mut pads));
            assert!(dispatch_line("GP_UNPLUG 2", &mut pads));
            assert!(dispatch_line("GP_UNPLUG_ALL", &mut pads));
            assert!(!dispatch_line("Q", &mut pads));
        }

        #[test]
        fn extended_virtual_keys_match_navigation_and_right_modifiers() {
            assert!(is_extended_vk(0x25)); // ArrowLeft
            assert!(is_extended_vk(0x5b)); // MetaLeft
            assert!(is_extended_vk(0xa3)); // ControlRight
            assert!(!is_extended_vk(0x57)); // KeyW
        }

        #[test]
        fn vigem_ioctl_codes_and_struct_layouts_match_bus_shared_h() {
            assert_eq!(vigem::IOCTL_VIGEM_PLUGIN_TARGET, 0x002A_A004);
            assert_eq!(vigem::IOCTL_VIGEM_UNPLUG_TARGET, 0x002A_A008);
            assert_eq!(vigem::IOCTL_VIGEM_CHECK_VERSION, 0x002A_A00C);
            assert_eq!(vigem::IOCTL_XUSB_SUBMIT_REPORT, 0x002A_A018);
            assert_eq!(vigem::IOCTL_VIGEM_WAIT_DEVICE_READY, 0x002A_A020);
            assert_eq!(vigem::IOCTL_XUSB_GET_USER_INDEX, 0x002A_E024);

            assert_eq!(size_of::<vigem::VigemCheckVersion>(), 8);
            assert_eq!(size_of::<vigem::VigemPluginTarget>(), 16);
            assert_eq!(size_of::<vigem::VigemUnplugTarget>(), 8);
            assert_eq!(size_of::<vigem::VigemWaitDeviceReady>(), 8);
            assert_eq!(size_of::<vigem::XusbReport>(), 12);
            assert_eq!(size_of::<vigem::XusbSubmitReport>(), 20);
            assert_eq!(size_of::<vigem::XusbGetUserIndex>(), 12);
            assert_eq!(align_of::<vigem::XusbSubmitReport>(), 4);
        }

        #[test]
        fn parses_gamepad_command_and_rejects_invalid_slots() {
            let mut parts = "2 4096 128 255 -32768 32767 100 -200".split_whitespace();
            let parsed = parse_gamepad_command(&mut parts).expect("valid slot 2 report");
            assert_eq!(parsed.0, 2);
            assert_eq!(
                parsed.1,
                vigem::XusbReport {
                    w_buttons: 0x1000,
                    b_left_trigger: 128,
                    b_right_trigger: 255,
                    s_thumb_lx: -32768,
                    s_thumb_ly: 32767,
                    s_thumb_rx: 100,
                    s_thumb_ry: -200,
                }
            );

            let mut invalid_slot = "5 0 0 0 0 0 0 0".split_whitespace();
            assert!(parse_gamepad_command(&mut invalid_slot).is_none());
            let mut zero_slot = "0 0 0 0 0 0 0 0".split_whitespace();
            assert!(parse_gamepad_command(&mut zero_slot).is_none());
        }

        #[test]
        fn parses_watch_line_with_decimal_hex_dedup_range_and_cap() {
            assert_eq!(
                parse_watch_line("WATCH 162 164 27 0x05"),
                Some(vec![162, 164, 27, 5])
            );
            assert_eq!(
                parse_watch_line("WATCH 162 0xa2 0xA2 27 27 0x05 5"),
                Some(vec![162, 27, 5])
            );
            assert_eq!(
                parse_watch_line("WATCH 0 255 256 -1 bogus 0x00 0xFF 0x100 1 254"),
                Some(vec![1, 254])
            );
            assert_eq!(parse_watch_line("WATCH"), Some(vec![]));
            assert_eq!(parse_watch_line("WATCH   "), Some(vec![]));
            assert_eq!(parse_watch_line("PING"), None);
            assert_eq!(parse_watch_line(""), None);

            let mut over_cap = String::from("WATCH");
            for vk in 1u16..=150 {
                over_cap.push(' ');
                over_cap.push_str(&vk.to_string());
            }
            let capped = parse_watch_line(&over_cap).expect("valid WATCH command");
            assert_eq!(capped.len(), MAX_WATCHED_VKS);
            assert_eq!(capped.first().copied(), Some(1));
            assert_eq!(capped.last().copied(), Some(MAX_WATCHED_VKS as u16));
        }

        #[test]
        fn keywatch_tick_emits_kd_ku_diffs_and_clears_removed_vks() {
            let mut watched = vec![162, 164, 27];
            let mut down = [false; 256];
            let mut out: Vec<u8> = Vec::new();

            // Idle tick -> nothing emitted
            assert!(!poll_keywatch_tick(&watched, &mut down, |_| false, &mut out).unwrap());
            assert!(out.is_empty());

            // Press 162 and 27
            assert!(
                poll_keywatch_tick(&watched, &mut down, |vk| vk == 162 || vk == 27, &mut out)
                    .unwrap()
            );
            assert_eq!(String::from_utf8(out.clone()).unwrap(), "KD 162\nKD 27\n");
            assert!(down[162]);
            assert!(!down[164]);
            assert!(down[27]);

            // Still held -> no duplicate events
            out.clear();
            assert!(
                !poll_keywatch_tick(&watched, &mut down, |vk| vk == 162 || vk == 27, &mut out)
                    .unwrap()
            );
            assert!(out.is_empty());

            // Release 27 while 162 remains held
            assert!(poll_keywatch_tick(&watched, &mut down, |vk| vk == 162, &mut out).unwrap());
            assert_eq!(String::from_utf8(out.clone()).unwrap(), "KU 27\n");
            assert!(down[162]);
            assert!(!down[27]);

            // Removing 162 via a new WATCH resets down[162] so it cannot stay stuck
            apply_watch_update(&mut watched, &mut down, vec![164, 27]);
            assert!(!down[162]);

            // Re-adding 162 while pressed cleanly emits KD 162 again
            out.clear();
            apply_watch_update(&mut watched, &mut down, vec![162, 164, 27]);
            assert!(poll_keywatch_tick(&watched, &mut down, |vk| vk == 162, &mut out).unwrap());
            assert_eq!(String::from_utf8(out).unwrap(), "KD 162\n");
        }
    }
}

#[cfg(target_os = "windows")]
fn main() {
    win_input::run();
}

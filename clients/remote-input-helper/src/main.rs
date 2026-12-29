//! Balacopapo Native Remote Input Helper (Windows)
//!
//! Reads line-delimited input commands from stdin and dispatches them via Win32
//! `SendInput` with Per-Monitor V2 DPI awareness, exact DWM window frame bounds
//! (`MW`), multi-monitor virtual-desktop absolute positioning (`M`), raw
//! relative mouse deltas (`MR`) for 3D camera / Pointer Lock games, and up to
//! 4 independent virtual Xbox gamepads (`GP` / `GP_PLUG` / `GP_UNPLUG` /
//! `GP_UNPLUG_ALL`) across a prioritized multi-backend stack:
//!   1. `WinUHid` (modern signed UMDF2/VHF driver, HVCI / Windows 11 safe, Xbox One HID)
//!   2. `ViGEmBus` (legacy Xbox 360 kernel bus driver if already installed)
//!   3. `Windows.UI.Input.Preview.Injection` (zero-driver WinRT fallback)

#[cfg(not(target_os = "windows"))]
fn main() {
    if std::env::args().any(|a| a == "--probe") {
        println!("{{\"mouseKeyboard\":false,\"gamepad\":false,\"gamepadBackend\":\"none\"}}");
        return;
    }
    if std::env::args().any(|a| a == "--probe-local-gamepads") {
        println!("{{\"pads\":[]}}");
        return;
    }
    if std::env::args().any(|a| a == "--keywatch") {
        eprintln!("balacopapo-remote-input --keywatch only runs on Windows.");
        std::process::exit(1);
    }
    if std::env::args().any(|a| a == "--gamepad-watch") {
        eprintln!("balacopapo-remote-input --gamepad-watch only runs on Windows.");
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
    use std::time::{Duration, Instant};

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
        GetAncestor, GetForegroundWindow, GetSystemMetrics, GetWindowRect, IsWindow, GA_ROOTOWNER,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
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
        pub const IOCTL_VIGEM_WAIT_DEVICE_READY: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x003,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        // Target-specific ViGEmBus IOCTLs start at IOCTL_VIGEM_BASE + 0x200 (0xA01):
        //   +0x200: IOCTL_XUSB_REQUEST_NOTIFICATION
        //   +0x201: IOCTL_DS4_REQUEST_NOTIFICATION
        //   +0x202: IOCTL_XUSB_SUBMIT_REPORT (0x002AA80C)
        //   +0x206: IOCTL_XUSB_GET_USER_INDEX (0x002AE81C)
        pub const IOCTL_XUSB_SUBMIT_REPORT: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x202,
            METHOD_BUFFERED,
            FILE_WRITE_DATA,
        );
        pub const IOCTL_XUSB_GET_USER_INDEX: u32 = ctl_code(
            FILE_DEVICE_BUSENUM,
            IOCTL_VIGEM_BASE + 0x206,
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
                    2000,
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

    pub mod winuhid {
        use std::ffi::c_void;
        use std::mem::{size_of, zeroed};
        use std::ptr::{null, null_mut};
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        use std::thread::{self, JoinHandle};

        use windows_sys::core::GUID;
        use windows_sys::Win32::Foundation::{
            CloseHandle, GetLastError, ERROR_INSUFFICIENT_BUFFER, ERROR_IO_PENDING, GENERIC_READ,
            GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
        };
        use windows_sys::Win32::Storage::FileSystem::{
            CreateFileW, WriteFile, FILE_FLAG_OVERLAPPED, FILE_SHARE_DELETE, FILE_SHARE_READ,
            FILE_SHARE_WRITE, OPEN_EXISTING,
        };
        use windows_sys::Win32::System::IO::{
            CancelIoEx, DeviceIoControl, GetOverlappedResult, OVERLAPPED,
        };
        use windows_sys::Win32::System::Threading::{
            CreateEventW, ResetEvent, WaitForSingleObject, INFINITE,
        };

        use super::vigem::{ctl_code, XusbReport};

        pub const FILE_DEVICE_UNKNOWN: u32 = 0x0000_0022;
        pub const METHOD_BUFFERED: u32 = 0;
        pub const FILE_ANY_ACCESS: u32 = 0;
        pub const FILE_WRITE_DATA: u32 = 0x0002;

        pub const WINUHID_VERSION_LATEST: u32 = 1;
        pub const WINUHID_EVENT_SET_FEATURE: u32 = 0x2;
        pub const WINUHID_EVENT_WRITE_REPORT: u32 = 0x4;

        pub const XONE_VID: u16 = 0x045E;
        pub const XONE_PID: u16 = 0x02FF;

        pub const IOCTL_WINUHID_SET_DEVICE_INFO: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x800, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_SET_REPORT_DESCRIPTOR: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x801, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_SET_INSTANCE_ID: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x802, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_SET_HARDWARE_IDS: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x803, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_CREATE_DEVICE: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x804, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_START_DEVICE: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x805, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_GET_NEXT_EVENT: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x806, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_COMPLETE_WRITE_EVENT: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x807, METHOD_BUFFERED, FILE_WRITE_DATA);
        pub const IOCTL_WINUHID_GET_INTERFACE_VERSION: u32 =
            ctl_code(FILE_DEVICE_UNKNOWN, 0x809, METHOD_BUFFERED, FILE_ANY_ACCESS);

        /// `L"\\\\.\\WinUHid\0"`
        const WINUHID_WIN32_PATH_UTF16: [u16; 12] = [
            b'\\' as u16,
            b'\\' as u16,
            b'.' as u16,
            b'\\' as u16,
            b'W' as u16,
            b'i' as u16,
            b'n' as u16,
            b'U' as u16,
            b'H' as u16,
            b'i' as u16,
            b'd' as u16,
            0,
        ];

        /// Xbox One HID Report Descriptor (`k_XOneReportDescriptor` from `WinUHidXOne.cpp`).
        pub const XONE_REPORT_DESCRIPTOR: &[u8] = &[
            0x05, 0x01, 0x09, 0x05, 0xA1, 0x01, // Generic Desktop / Game Pad / App Collection
            0xA1, 0x00, 0x09, 0x30, 0x09, 0x31, 0x15, 0x00, 0x27, 0xFF, 0xFF, 0x00, 0x00, 0x95,
            0x02, 0x75, 0x10, 0x81, 0x02, 0xC0, // Left Stick X/Y (u16 x2)
            0xA1, 0x00, 0x09, 0x33, 0x09, 0x34, 0x15, 0x00, 0x27, 0xFF, 0xFF, 0x00, 0x00, 0x95,
            0x02, 0x75, 0x10, 0x81, 0x02, 0xC0, // Right Stick Rx/Ry (u16 x2)
            0x05, 0x01, 0x09, 0x32, 0x15, 0x00, 0x26, 0xFF, 0x03, 0x95, 0x01, 0x75, 0x0A, 0x81,
            0x02, 0x15, 0x00, 0x25, 0x00, 0x75, 0x06, 0x95, 0x01, 0x81,
            0x03, // Left Trigger Z (10-bit + 6-bit pad)
            0x05, 0x01, 0x09, 0x35, 0x15, 0x00, 0x26, 0xFF, 0x03, 0x95, 0x01, 0x75, 0x0A, 0x81,
            0x02, 0x15, 0x00, 0x25, 0x00, 0x75, 0x06, 0x95, 0x01, 0x81,
            0x03, // Right Trigger Rz (10-bit + 6-bit pad)
            0x05, 0x09, 0x19, 0x01, 0x29, 0x0A, 0x95, 0x0A, 0x75, 0x01, 0x81, 0x02, 0x15, 0x00,
            0x25, 0x00, 0x75, 0x06, 0x95, 0x01, 0x81,
            0x03, // 10 Buttons + 6-bit pad
            0x05, 0x01, 0x09, 0x39, 0x15, 0x01, 0x25, 0x08, 0x35, 0x00, 0x46, 0x3B, 0x01, 0x66,
            0x14, 0x00, 0x75, 0x04, 0x95, 0x01, 0x81, 0x42, // Hat Switch (4-bit)
            0x75, 0x04, 0x95, 0x01, 0x15, 0x00, 0x25, 0x00, 0x35, 0x00, 0x45, 0x00, 0x65, 0x00,
            0x81, 0x03, // 4-bit pad
            0xA1, 0x02, 0x05, 0x0F, 0x09, 0x97, 0x15, 0x00, 0x25, 0x01, 0x75, 0x04, 0x95, 0x01,
            0x91, 0x02, 0x15, 0x00, 0x25, 0x00, 0x91, 0x03, 0x09, 0x70, 0x15, 0x00, 0x25, 0x64,
            0x75, 0x08, 0x95, 0x04, 0x91, 0x02, 0x09, 0x50, 0x66, 0x01, 0x10, 0x55, 0x0E, 0x26,
            0xFF, 0x00, 0x95, 0x01, 0x91, 0x02, 0x09, 0xA7, 0x91, 0x02, 0x65, 0x00, 0x55, 0x00,
            0x09, 0x7C, 0x91, 0x02, 0xC0, // PID Rumble Output Report
            0x05, 0x01, 0x09, 0x80, 0xA1, 0x00, 0x09, 0x85, 0x15, 0x00, 0x25, 0x01, 0x95, 0x01,
            0x75, 0x01, 0x81, 0x02, 0x15, 0x00, 0x25, 0x00, 0x75, 0x07, 0x95, 0x01, 0x81, 0x03,
            0xC0, // Guide / Home button (1-bit + 7-bit pad)
            0x05, 0x06, 0x09, 0x20, 0x15, 0x00, 0x26, 0xFF, 0x00, 0x75, 0x08, 0x95, 0x01, 0x81,
            0x02, 0xC0, // Battery Strength (u8) + End Collection
        ];

        /// Matches `WINUHID_DEVICE_INFO` in `WinUHid Driver/Public.h` (default alignment, 32 bytes).
        #[repr(C)]
        #[derive(Clone, Copy)]
        pub struct WinUHidDeviceInfo {
            pub interface_version: u32,
            pub supported_events: u32,
            pub vendor_id: u16,
            pub product_id: u16,
            pub version_number: u16,
            pub container_id: GUID,
        }

        /// Matches `#include <pshpack1.h> WINUHID_WRITE_EVENT_COMPLETE` (8 bytes).
        #[repr(C, packed)]
        #[derive(Clone, Copy)]
        pub struct WinUHidWriteEventComplete {
            pub request_id: u32,
            pub status: i32,
        }

        /// Matches `#include <pshpack1.h> WINUHID_XONE_INPUT_REPORT` (17 bytes).
        #[repr(C, packed)]
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        pub struct WinUHidXOneInputReport {
            pub left_stick_x: u16,
            pub left_stick_y: u16,
            pub right_stick_x: u16,
            pub right_stick_y: u16,
            pub left_trigger: u16,
            pub right_trigger: u16,
            pub buttons_low: u8,
            pub buttons_high: u8,
            pub hat: u8,
            pub home: u8,
            pub battery_level: u8,
        }

        impl Default for WinUHidXOneInputReport {
            fn default() -> Self {
                Self {
                    left_stick_x: 0x8000,
                    left_stick_y: 0x8000,
                    right_stick_x: 0x8000,
                    right_stick_y: 0x8000,
                    left_trigger: 0,
                    right_trigger: 0,
                    buttons_low: 0,
                    buttons_high: 0,
                    hat: 0,
                    home: 0,
                    battery_level: 0xFF,
                }
            }
        }

        /// Converts an XInput/XUSB report to a 17-byte WinUHid Xbox One HID input report.
        pub fn xusb_to_xone_hid(r: XusbReport) -> WinUHidXOneInputReport {
            let left_stick_x = (i32::from(r.s_thumb_lx) + 32768).clamp(0, 65535) as u16;
            let left_stick_y = (-i32::from(r.s_thumb_ly) + 32768).clamp(0, 65535) as u16;
            let right_stick_x = (i32::from(r.s_thumb_rx) + 32768).clamp(0, 65535) as u16;
            let right_stick_y = (-i32::from(r.s_thumb_ry) + 32768).clamp(0, 65535) as u16;

            let left_trigger = ((u32::from(r.b_left_trigger) * 0x03FF) / 0xFF) as u16;
            let right_trigger = ((u32::from(r.b_right_trigger) * 0x03FF) / 0xFF) as u16;

            let b = r.w_buttons;
            let mut buttons_low: u8 = 0;
            if (b & 0x1000) != 0 {
                buttons_low |= 1 << 0; // A
            }
            if (b & 0x2000) != 0 {
                buttons_low |= 1 << 1; // B
            }
            if (b & 0x4000) != 0 {
                buttons_low |= 1 << 2; // X
            }
            if (b & 0x8000) != 0 {
                buttons_low |= 1 << 3; // Y
            }
            if (b & 0x0100) != 0 {
                buttons_low |= 1 << 4; // LB
            }
            if (b & 0x0200) != 0 {
                buttons_low |= 1 << 5; // RB
            }
            if (b & 0x0020) != 0 {
                buttons_low |= 1 << 6; // Back / View
            }
            if (b & 0x0010) != 0 {
                buttons_low |= 1 << 7; // Start / Menu
            }

            let mut buttons_high: u8 = 0;
            if (b & 0x0040) != 0 {
                buttons_high |= 1 << 0; // LS
            }
            if (b & 0x0080) != 0 {
                buttons_high |= 1 << 1; // RS
            }

            let home = if (b & 0x0400) != 0 { 1 } else { 0 };

            let hat_x = i8::from((b & 0x0008) != 0) - i8::from((b & 0x0004) != 0);
            let hat_y = i8::from((b & 0x0002) != 0) - i8::from((b & 0x0001) != 0);
            let hat = match (hat_x, hat_y) {
                (0, 0) => 0x0,
                (0, -1) => 0x1,  // Up
                (1, -1) => 0x2,  // Up-Right
                (1, 0) => 0x3,   // Right
                (1, 1) => 0x4,   // Down-Right
                (0, 1) => 0x5,   // Down
                (-1, 1) => 0x6,  // Down-Left
                (-1, 0) => 0x7,  // Left
                (-1, -1) => 0x8, // Up-Left
                _ => 0x0,
            };

            WinUHidXOneInputReport {
                left_stick_x,
                left_stick_y,
                right_stick_x,
                right_stick_y,
                left_trigger,
                right_trigger,
                buttons_low,
                buttons_high,
                hat,
                home,
                battery_level: 0xFF,
            }
        }

        struct SendHandle(HANDLE);
        // SAFETY: Win32 overlapped file handles support concurrent I/O across threads;
        // the handle is only closed after the drain thread is joined.
        unsafe impl Send for SendHandle {}

        impl SendHandle {
            fn into_raw(self) -> HANDLE {
                self.0
            }
        }

        fn ioctl_overlapped_in(
            handle: HANDLE,
            code: u32,
            in_ptr: *const c_void,
            in_len: u32,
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
                    null_mut(),
                    0,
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

        fn write_report_overlapped(handle: HANDLE, report: &WinUHidXOneInputReport) -> bool {
            unsafe {
                let event = CreateEventW(null(), 1, 0, null());
                if event.is_null() {
                    return false;
                }
                let mut ov: OVERLAPPED = zeroed();
                ov.hEvent = event;
                let mut written: u32 = 0;

                let ok = WriteFile(
                    handle,
                    (report as *const WinUHidXOneInputReport).cast(),
                    size_of::<WinUHidXOneInputReport>() as u32,
                    &mut written,
                    &mut ov,
                );
                let result = if ok != 0 {
                    true
                } else if GetLastError() == ERROR_IO_PENDING {
                    let wait = WaitForSingleObject(event, 150);
                    if wait == WAIT_OBJECT_0 {
                        GetOverlappedResult(handle, &ov, &mut written, 0) != 0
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

        fn spawn_event_drain_thread(handle: HANDLE, stopping: Arc<AtomicBool>) -> Option<JoinHandle<()>> {
            let send_handle = SendHandle(handle);
            thread::Builder::new()
                .name("winuhid-drain".to_string())
                .spawn(move || {
                    let handle = send_handle.into_raw();
                    unsafe {
                        let poll_event = CreateEventW(null(), 1, 0, null());
                        if poll_event.is_null() {
                            return;
                        }
                        let mut buf = vec![0u8; 256];
                        while !stopping.load(Ordering::Relaxed) {
                            let _ = ResetEvent(poll_event);
                            let mut ov: OVERLAPPED = zeroed();
                            ov.hEvent = poll_event;
                            let mut transferred: u32 = 0;

                            let mut ok = DeviceIoControl(
                                handle,
                                IOCTL_WINUHID_GET_NEXT_EVENT,
                                null(),
                                0,
                                buf.as_mut_ptr().cast(),
                                buf.len() as u32,
                                &mut transferred,
                                &mut ov,
                            );
                            if ok == 0 {
                                let err = GetLastError();
                                if err == ERROR_IO_PENDING {
                                    if WaitForSingleObject(poll_event, INFINITE) != WAIT_OBJECT_0 {
                                        break;
                                    }
                                    ok = GetOverlappedResult(handle, &ov, &mut transferred, 0);
                                } else if err == ERROR_INSUFFICIENT_BUFFER && buf.len() < 4096 {
                                    buf.resize(buf.len() * 2, 0);
                                    continue;
                                } else {
                                    break;
                                }
                            }
                            if ok == 0 {
                                if !stopping.load(Ordering::Relaxed)
                                    && GetLastError() == ERROR_INSUFFICIENT_BUFFER
                                    && buf.len() < 4096
                                {
                                    buf.resize(buf.len() * 2, 0);
                                    continue;
                                }
                                break;
                            }
                            if transferred >= 9 {
                                let event_type =
                                    u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]);
                                let request_id =
                                    u32::from_le_bytes([buf[4], buf[5], buf[6], buf[7]]);
                                if event_type == WINUHID_EVENT_WRITE_REPORT
                                    || event_type == WINUHID_EVENT_SET_FEATURE
                                {
                                    let complete = WinUHidWriteEventComplete {
                                        request_id,
                                        status: 0, // STATUS_SUCCESS
                                    };
                                    let _ = ioctl_overlapped_in(
                                        handle,
                                        IOCTL_WINUHID_COMPLETE_WRITE_EVENT,
                                        (&complete as *const WinUHidWriteEventComplete).cast(),
                                        size_of::<WinUHidWriteEventComplete>() as u32,
                                        300,
                                    );
                                }
                            }
                        }
                        let _ = CloseHandle(poll_event);
                    }
                })
                .ok()
        }

        struct WinUHidPad {
            handle: HANDLE,
            stopping: Arc<AtomicBool>,
            drain_thread: Option<JoinHandle<()>>,
        }

        impl WinUHidPad {
            fn close(mut self) {
                let _ = write_report_overlapped(self.handle, &WinUHidXOneInputReport::default());
                self.stopping.store(true, Ordering::Relaxed);
                unsafe {
                    let _ = CancelIoEx(self.handle, null());
                }
                if let Some(t) = self.drain_thread.take() {
                    let _ = t.join();
                }
                unsafe {
                    let _ = CloseHandle(self.handle);
                }
            }
        }

        pub struct WinUHidManager {
            slots: [Option<WinUHidPad>; 4],
            driver_unavailable: bool,
        }

        impl Default for WinUHidManager {
            fn default() -> Self {
                Self::new()
            }
        }

        impl WinUHidManager {
            pub fn new() -> Self {
                Self {
                    slots: [None, None, None, None],
                    driver_unavailable: false,
                }
            }

            pub fn probe_available() -> bool {
                unsafe {
                    let handle = CreateFileW(
                        WINUHID_WIN32_PATH_UTF16.as_ptr(),
                        GENERIC_READ | GENERIC_WRITE,
                        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                        null(),
                        OPEN_EXISTING,
                        0,
                        null_mut(),
                    );
                    if handle == INVALID_HANDLE_VALUE || handle.is_null() {
                        return false;
                    }
                    let mut version: u32 = 0;
                    let mut returned: u32 = 0;
                    let ok = DeviceIoControl(
                        handle,
                        IOCTL_WINUHID_GET_INTERFACE_VERSION,
                        null(),
                        0,
                        (&mut version as *mut u32).cast(),
                        size_of::<u32>() as u32,
                        &mut returned,
                        null_mut(),
                    );
                    let _ = CloseHandle(handle);
                    ok != 0 && version >= WINUHID_VERSION_LATEST
                }
            }

            pub fn plug_slot(&mut self, slot: u8) -> bool {
                if !(1..=4).contains(&slot) {
                    return false;
                }
                let idx = (slot - 1) as usize;
                if self.slots[idx].is_some() {
                    return true;
                }
                if self.driver_unavailable {
                    return false;
                }

                let handle = unsafe {
                    CreateFileW(
                        WINUHID_WIN32_PATH_UTF16.as_ptr(),
                        GENERIC_READ | GENERIC_WRITE,
                        FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                        null(),
                        OPEN_EXISTING,
                        FILE_FLAG_OVERLAPPED,
                        null_mut(),
                    )
                };
                if handle == INVALID_HANDLE_VALUE || handle.is_null() {
                    self.driver_unavailable = true;
                    return false;
                }

                let dev_info = WinUHidDeviceInfo {
                    interface_version: WINUHID_VERSION_LATEST,
                    supported_events: WINUHID_EVENT_WRITE_REPORT,
                    vendor_id: XONE_VID,
                    product_id: XONE_PID,
                    version_number: 0,
                    container_id: unsafe { zeroed() },
                };

                let instance_id: Vec<u16> = format!("BalacopapoXOneSlot{}\0", slot)
                    .encode_utf16()
                    .collect();
                // REG_MULTI_SZ: null-terminated string followed by a second terminating null.
                let mut hardware_ids: Vec<u16> = "HID\\VID_045E&PID_02FF&IG_00"
                    .encode_utf16()
                    .collect();
                hardware_ids.push(0);
                hardware_ids.push(0);

                let setup_ok = ioctl_overlapped_in(
                    handle,
                    IOCTL_WINUHID_SET_DEVICE_INFO,
                    (&dev_info as *const WinUHidDeviceInfo).cast(),
                    size_of::<WinUHidDeviceInfo>() as u32,
                    500,
                ) && ioctl_overlapped_in(
                    handle,
                    IOCTL_WINUHID_SET_REPORT_DESCRIPTOR,
                    XONE_REPORT_DESCRIPTOR.as_ptr().cast(),
                    XONE_REPORT_DESCRIPTOR.len() as u32,
                    500,
                ) && ioctl_overlapped_in(
                    handle,
                    IOCTL_WINUHID_SET_INSTANCE_ID,
                    instance_id.as_ptr().cast(),
                    (instance_id.len() * size_of::<u16>()) as u32,
                    500,
                ) && ioctl_overlapped_in(
                    handle,
                    IOCTL_WINUHID_SET_HARDWARE_IDS,
                    hardware_ids.as_ptr().cast(),
                    (hardware_ids.len() * size_of::<u16>()) as u32,
                    500,
                ) && ioctl_overlapped_in(
                    handle,
                    IOCTL_WINUHID_CREATE_DEVICE,
                    null(),
                    0,
                    800,
                ) && ioctl_overlapped_in(
                    handle,
                    IOCTL_WINUHID_START_DEVICE,
                    null(),
                    0,
                    800,
                );

                if !setup_ok {
                    unsafe {
                        let _ = CloseHandle(handle);
                    }
                    return false;
                }

                let stopping = Arc::new(AtomicBool::new(false));
                let drain_thread = spawn_event_drain_thread(handle, Arc::clone(&stopping));
                let _ = write_report_overlapped(handle, &WinUHidXOneInputReport::default());

                self.slots[idx] = Some(WinUHidPad {
                    handle,
                    stopping,
                    drain_thread,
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
                let Some(pad) = self.slots[idx].as_ref() else {
                    return false;
                };
                let hid = xusb_to_xone_hid(report);
                write_report_overlapped(pad.handle, &hid)
            }

            pub fn unplug_slot(&mut self, slot: u8) {
                if !(1..=4).contains(&slot) {
                    return;
                }
                if let Some(pad) = self.slots[(slot - 1) as usize].take() {
                    pad.close();
                }
            }

            pub fn unplug_all(&mut self) {
                for slot in 1..=4 {
                    self.unplug_slot(slot);
                }
            }
        }

        impl Drop for WinUHidManager {
            fn drop(&mut self) {
                self.unplug_all();
            }
        }
    }

    pub mod winrt_gamepad {
        use std::ffi::c_void;
        use std::mem::{transmute, zeroed};
        use std::ptr::null_mut;
        use std::sync::OnceLock;

        use windows_sys::core::GUID;

        use super::vigem::XusbReport;

        #[link(name = "kernel32")]
        extern "system" {
            fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
            fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *mut c_void;
        }

        const RO_INIT_MULTITHREADED: i32 = 1;
        const RPC_E_CHANGED_MODE: i32 = 0x8001_0106u32 as i32;

        /// `DEAE6943-7402-4141-A5C6-0C01AA57B16A` — `IInputInjectorStatics`
        const IID_IINPUT_INJECTOR_STATICS: GUID = GUID {
            data1: 0xDEAE_6943,
            data2: 0x7402,
            data3: 0x4141,
            data4: [0xA5, 0xC6, 0x0C, 0x01, 0xAA, 0x57, 0xB1, 0x6A],
        };

        /// `8E7A905D-1453-43A7-9BCB-06D6D7B305F7` — `IInputInjector2`
        const IID_IINPUT_INJECTOR2: GUID = GUID {
            data1: 0x8E7A_905D,
            data2: 0x1453,
            data3: 0x43A7,
            data4: [0x9B, 0xCB, 0x06, 0xD6, 0xD7, 0xB3, 0x05, 0xF7],
        };

        /// `20AE9A3F-DF11-4572-A9AB-D75B8A5E48AD` — `IInjectedInputGamepadInfo`
        const IID_IINJECTED_INPUT_GAMEPAD_INFO: GUID = GUID {
            data1: 0x20AE_9A3F,
            data2: 0xDF11,
            data3: 0x4572,
            data4: [0xA9, 0xAB, 0xD7, 0x5B, 0x8A, 0x5E, 0x48, 0xAD],
        };

        #[repr(C, align(8))]
        struct HStringHeader([u8; 24]);

        type RoInitializeFn = unsafe extern "system" fn(i32) -> i32;
        type WindowsCreateStringReferenceFn =
            unsafe extern "system" fn(*const u16, u32, *mut HStringHeader, *mut *mut c_void) -> i32;
        type RoGetActivationFactoryFn =
            unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32;
        type RoActivateInstanceFn =
            unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32;

        #[derive(Clone, Copy)]
        struct CombaseApi {
            ro_initialize: RoInitializeFn,
            create_string_ref: WindowsCreateStringReferenceFn,
            get_activation_factory: RoGetActivationFactoryFn,
            activate_instance: RoActivateInstanceFn,
        }

        // SAFETY: Function pointers loaded from combase.dll remain valid for the process lifetime.
        unsafe impl Send for CombaseApi {}
        unsafe impl Sync for CombaseApi {}

        static COMBASE: OnceLock<Option<CombaseApi>> = OnceLock::new();

        fn load_combase() -> Option<CombaseApi> {
            *COMBASE.get_or_init(|| unsafe {
                let dll_name: Vec<u16> = "combase.dll\0".encode_utf16().collect();
                let module = LoadLibraryW(dll_name.as_ptr());
                if module.is_null() {
                    return None;
                }
                let p_init = GetProcAddress(module, b"RoInitialize\0".as_ptr());
                let p_str = GetProcAddress(module, b"WindowsCreateStringReference\0".as_ptr());
                let p_fac = GetProcAddress(module, b"RoGetActivationFactory\0".as_ptr());
                let p_act = GetProcAddress(module, b"RoActivateInstance\0".as_ptr());
                if p_init.is_null() || p_str.is_null() || p_fac.is_null() || p_act.is_null() {
                    return None;
                }
                let api = CombaseApi {
                    ro_initialize: transmute::<*mut c_void, RoInitializeFn>(p_init),
                    create_string_ref: transmute::<*mut c_void, WindowsCreateStringReferenceFn>(
                        p_str,
                    ),
                    get_activation_factory: transmute::<*mut c_void, RoGetActivationFactoryFn>(
                        p_fac,
                    ),
                    activate_instance: transmute::<*mut c_void, RoActivateInstanceFn>(p_act),
                };
                let hr = (api.ro_initialize)(RO_INIT_MULTITHREADED);
                if hr < 0 && hr != RPC_E_CHANGED_MODE {
                    return None;
                }
                Some(api)
            })
        }

        #[inline]
        unsafe fn vtable_slot(obj: *mut c_void, index: usize) -> *const c_void {
            let vtbl = *(obj as *const *const *const c_void);
            *vtbl.add(index)
        }

        unsafe fn com_release(obj: *mut c_void) {
            if obj.is_null() {
                return;
            }
            let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                transmute(vtable_slot(obj, 2));
            let _ = release(obj);
        }

        unsafe fn com_query_interface(obj: *mut c_void, iid: &GUID) -> Option<*mut c_void> {
            let qi: unsafe extern "system" fn(*mut c_void, *const GUID, *mut *mut c_void) -> i32 =
                transmute(vtable_slot(obj, 0));
            let mut out = null_mut();
            let hr = qi(obj, iid, &mut out);
            if hr >= 0 && !out.is_null() {
                Some(out)
            } else {
                None
            }
        }

        #[derive(Clone, Copy, Debug, PartialEq)]
        pub struct WinRtGamepadValues {
            pub buttons: u32,
            pub left_thumbstick_x: f64,
            pub left_thumbstick_y: f64,
            pub left_trigger: f64,
            pub right_thumbstick_x: f64,
            pub right_thumbstick_y: f64,
            pub right_trigger: f64,
        }

        pub fn axis_i16_to_f64(v: i16) -> f64 {
            let norm = if v >= 0 {
                f64::from(v) / 32767.0
            } else {
                f64::from(v) / 32768.0
            };
            norm.clamp(-1.0, 1.0)
        }

        pub fn trigger_u8_to_f64(v: u8) -> f64 {
            (f64::from(v) / 255.0).clamp(0.0, 1.0)
        }

        /// Converts an XUSB report to `Windows.Gaming.Input.GamepadButtons` + normalized f64 axes.
        pub fn xusb_to_winrt_values(r: XusbReport) -> WinRtGamepadValues {
            let b = r.w_buttons;
            let mut buttons: u32 = 0;
            if (b & 0x0010) != 0 {
                buttons |= 0x0001; // Menu (Start)
            }
            if (b & 0x0020) != 0 {
                buttons |= 0x0002; // View (Back)
            }
            if (b & 0x1000) != 0 {
                buttons |= 0x0004; // A
            }
            if (b & 0x2000) != 0 {
                buttons |= 0x0008; // B
            }
            if (b & 0x4000) != 0 {
                buttons |= 0x0010; // X
            }
            if (b & 0x8000) != 0 {
                buttons |= 0x0020; // Y
            }
            if (b & 0x0001) != 0 {
                buttons |= 0x0040; // DPadUp
            }
            if (b & 0x0002) != 0 {
                buttons |= 0x0080; // DPadDown
            }
            if (b & 0x0004) != 0 {
                buttons |= 0x0100; // DPadLeft
            }
            if (b & 0x0008) != 0 {
                buttons |= 0x0200; // DPadRight
            }
            if (b & 0x0100) != 0 {
                buttons |= 0x0400; // LeftShoulder
            }
            if (b & 0x0200) != 0 {
                buttons |= 0x0800; // RightShoulder
            }
            if (b & 0x0040) != 0 {
                buttons |= 0x1000; // LeftThumbstick
            }
            if (b & 0x0080) != 0 {
                buttons |= 0x2000; // RightThumbstick
            }

            WinRtGamepadValues {
                buttons,
                left_thumbstick_x: axis_i16_to_f64(r.s_thumb_lx),
                left_thumbstick_y: axis_i16_to_f64(r.s_thumb_ly),
                left_trigger: trigger_u8_to_f64(r.b_left_trigger),
                right_thumbstick_x: axis_i16_to_f64(r.s_thumb_rx),
                right_thumbstick_y: axis_i16_to_f64(r.s_thumb_ry),
                right_trigger: trigger_u8_to_f64(r.b_right_trigger),
            }
        }

        unsafe fn create_injector2(api: CombaseApi) -> Option<*mut c_void> {
            let class_name: Vec<u16> = "Windows.UI.Input.Preview.Injection.InputInjector\0"
                .encode_utf16()
                .collect();
            let mut header: HStringHeader = zeroed();
            let mut hstr = null_mut();
            let hr = (api.create_string_ref)(
                class_name.as_ptr(),
                (class_name.len() - 1) as u32,
                &mut header,
                &mut hstr,
            );
            if hr < 0 {
                return None;
            }
            let mut statics = null_mut();
            let hr = (api.get_activation_factory)(hstr, &IID_IINPUT_INJECTOR_STATICS, &mut statics);
            if hr < 0 || statics.is_null() {
                return None;
            }
            let try_create: unsafe extern "system" fn(*mut c_void, *mut *mut c_void) -> i32 =
                transmute(vtable_slot(statics, 6));
            let mut raw_injector = null_mut();
            let hr = try_create(statics, &mut raw_injector);
            com_release(statics);
            if hr < 0 || raw_injector.is_null() {
                return None;
            }
            let injector2 = com_query_interface(raw_injector, &IID_IINPUT_INJECTOR2);
            com_release(raw_injector);
            injector2
        }

        unsafe fn create_gamepad_info(api: CombaseApi) -> Option<*mut c_void> {
            let class_name: Vec<u16> =
                "Windows.UI.Input.Preview.Injection.InjectedInputGamepadInfo\0"
                    .encode_utf16()
                    .collect();
            let mut header: HStringHeader = zeroed();
            let mut hstr = null_mut();
            let hr = (api.create_string_ref)(
                class_name.as_ptr(),
                (class_name.len() - 1) as u32,
                &mut header,
                &mut hstr,
            );
            if hr < 0 {
                return None;
            }
            let mut raw_info = null_mut();
            let hr = (api.activate_instance)(hstr, &mut raw_info);
            if hr < 0 || raw_info.is_null() {
                return None;
            }
            let info = com_query_interface(raw_info, &IID_IINJECTED_INPUT_GAMEPAD_INFO);
            com_release(raw_info);
            info
        }

        struct WinRtPad {
            injector2: *mut c_void,
            gamepad_info: *mut c_void,
        }

        impl WinRtPad {
            fn inject(&self, report: XusbReport) -> bool {
                let vals = xusb_to_winrt_values(report);
                unsafe {
                    let put_buttons: unsafe extern "system" fn(*mut c_void, u32) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 7));
                    let put_lx: unsafe extern "system" fn(*mut c_void, f64) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 9));
                    let put_ly: unsafe extern "system" fn(*mut c_void, f64) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 11));
                    let put_lt: unsafe extern "system" fn(*mut c_void, f64) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 13));
                    let put_rx: unsafe extern "system" fn(*mut c_void, f64) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 15));
                    let put_ry: unsafe extern "system" fn(*mut c_void, f64) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 17));
                    let put_rt: unsafe extern "system" fn(*mut c_void, f64) -> i32 =
                        transmute(vtable_slot(self.gamepad_info, 19));

                    if put_buttons(self.gamepad_info, vals.buttons) < 0
                        || put_lx(self.gamepad_info, vals.left_thumbstick_x) < 0
                        || put_ly(self.gamepad_info, vals.left_thumbstick_y) < 0
                        || put_lt(self.gamepad_info, vals.left_trigger) < 0
                        || put_rx(self.gamepad_info, vals.right_thumbstick_x) < 0
                        || put_ry(self.gamepad_info, vals.right_thumbstick_y) < 0
                        || put_rt(self.gamepad_info, vals.right_trigger) < 0
                    {
                        return false;
                    }

                    let inject_fn: unsafe extern "system" fn(*mut c_void, *mut c_void) -> i32 =
                        transmute(vtable_slot(self.injector2, 7));
                    inject_fn(self.injector2, self.gamepad_info) >= 0
                }
            }

            fn close(self) {
                let _ = self.inject(XusbReport::default());
                unsafe {
                    let uninit_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
                        transmute(vtable_slot(self.injector2, 8));
                    let _ = uninit_fn(self.injector2);
                    com_release(self.gamepad_info);
                    com_release(self.injector2);
                }
            }
        }

        pub struct WinRtGamepadManager {
            slots: [Option<WinRtPad>; 4],
            unavailable: bool,
        }

        impl Default for WinRtGamepadManager {
            fn default() -> Self {
                Self::new()
            }
        }

        impl WinRtGamepadManager {
            pub fn new() -> Self {
                Self {
                    slots: [None, None, None, None],
                    unavailable: false,
                }
            }

            pub fn probe_available() -> bool {
                let Some(api) = load_combase() else {
                    return false;
                };
                unsafe {
                    let Some(injector2) = create_injector2(api) else {
                        return false;
                    };
                    let init_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
                        transmute(vtable_slot(injector2, 6));
                    let uninit_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
                        transmute(vtable_slot(injector2, 8));
                    let ok = init_fn(injector2) >= 0;
                    if ok {
                        let _ = uninit_fn(injector2);
                    }
                    com_release(injector2);
                    ok
                }
            }

            pub fn plug_slot(&mut self, slot: u8) -> bool {
                if !(1..=4).contains(&slot) {
                    return false;
                }
                let idx = (slot - 1) as usize;
                if self.slots[idx].is_some() {
                    return true;
                }
                if self.unavailable {
                    return false;
                }
                let Some(api) = load_combase() else {
                    self.unavailable = true;
                    return false;
                };
                unsafe {
                    let Some(injector2) = create_injector2(api) else {
                        self.unavailable = true;
                        return false;
                    };
                    let init_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
                        transmute(vtable_slot(injector2, 6));
                    if init_fn(injector2) < 0 {
                        com_release(injector2);
                        self.unavailable = true;
                        return false;
                    }
                    let Some(gamepad_info) = create_gamepad_info(api) else {
                        let uninit_fn: unsafe extern "system" fn(*mut c_void) -> i32 =
                            transmute(vtable_slot(injector2, 8));
                        let _ = uninit_fn(injector2);
                        com_release(injector2);
                        self.unavailable = true;
                        return false;
                    };
                    let pad = WinRtPad {
                        injector2,
                        gamepad_info,
                    };
                    let _ = pad.inject(XusbReport::default());
                    self.slots[idx] = Some(pad);
                    true
                }
            }

            pub fn submit_slot(&mut self, slot: u8, report: XusbReport) -> bool {
                if !(1..=4).contains(&slot) {
                    return false;
                }
                let idx = (slot - 1) as usize;
                if self.slots[idx].is_none() && !self.plug_slot(slot) {
                    return false;
                }
                let Some(pad) = self.slots[idx].as_ref() else {
                    return false;
                };
                pad.inject(report)
            }

            pub fn unplug_slot(&mut self, slot: u8) {
                if !(1..=4).contains(&slot) {
                    return;
                }
                if let Some(pad) = self.slots[(slot - 1) as usize].take() {
                    pad.close();
                }
            }

            pub fn unplug_all(&mut self) {
                for slot in 1..=4 {
                    self.unplug_slot(slot);
                }
            }
        }

        impl Drop for WinRtGamepadManager {
            fn drop(&mut self) {
                self.unplug_all();
            }
        }
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum ActivePadBackend {
        WinUHid,
        Vigem,
        WinRt,
    }

    /// Multi-backend virtual gamepad dispatcher.
    ///
    /// Priority order on Windows:
    /// 1. `win32_winuhid` (modern signed UMDF2/VHF Xbox One HID driver, HVCI safe)
    /// 2. `win32_vigem` (legacy Xbox 360 kernel driver if already installed)
    /// 3. `win32_winrt_injector` (zero-driver Windows 10/11 WinRT fallback)
    pub struct GamepadDispatcher {
        winuhid: winuhid::WinUHidManager,
        vigem: vigem::VigemManager,
        winrt: winrt_gamepad::WinRtGamepadManager,
        slot_backend: [Option<ActivePadBackend>; 4],
    }

    impl Default for GamepadDispatcher {
        fn default() -> Self {
            Self::new()
        }
    }

    impl GamepadDispatcher {
        pub fn new() -> Self {
            Self {
                winuhid: winuhid::WinUHidManager::new(),
                vigem: vigem::VigemManager::new(),
                winrt: winrt_gamepad::WinRtGamepadManager::new(),
                slot_backend: [None; 4],
            }
        }

        pub fn probe() -> (bool, &'static str) {
            if winuhid::WinUHidManager::probe_available() {
                (true, "win32_winuhid")
            } else if vigem::VigemManager::probe_available() {
                (true, "win32_vigem")
            } else if winrt_gamepad::WinRtGamepadManager::probe_available() {
                (true, "win32_winrt_injector")
            } else {
                (false, "none")
            }
        }

        pub fn plug_slot(&mut self, slot: u8) -> bool {
            if !(1..=4).contains(&slot) {
                return false;
            }
            let idx = (slot - 1) as usize;
            if self.slot_backend[idx].is_some() {
                return true;
            }
            if self.winuhid.plug_slot(slot) {
                self.slot_backend[idx] = Some(ActivePadBackend::WinUHid);
                return true;
            }
            if self.vigem.plug_slot(slot) {
                self.slot_backend[idx] = Some(ActivePadBackend::Vigem);
                return true;
            }
            if self.winrt.plug_slot(slot) {
                self.slot_backend[idx] = Some(ActivePadBackend::WinRt);
                return true;
            }
            false
        }

        pub fn submit_slot(&mut self, slot: u8, report: vigem::XusbReport) -> bool {
            if !(1..=4).contains(&slot) {
                return false;
            }
            let idx = (slot - 1) as usize;
            if self.slot_backend[idx].is_none() && !self.plug_slot(slot) {
                return false;
            }
            match self.slot_backend[idx] {
                Some(ActivePadBackend::WinUHid) => self.winuhid.submit_slot(slot, report),
                Some(ActivePadBackend::Vigem) => self.vigem.submit_slot(slot, report),
                Some(ActivePadBackend::WinRt) => self.winrt.submit_slot(slot, report),
                None => false,
            }
        }

        pub fn unplug_slot(&mut self, slot: u8) {
            if !(1..=4).contains(&slot) {
                return;
            }
            let idx = (slot - 1) as usize;
            match self.slot_backend[idx].take() {
                Some(ActivePadBackend::WinUHid) => self.winuhid.unplug_slot(slot),
                Some(ActivePadBackend::Vigem) => self.vigem.unplug_slot(slot),
                Some(ActivePadBackend::WinRt) => self.winrt.unplug_slot(slot),
                None => {}
            }
        }

        pub fn unplug_all(&mut self) {
            for slot in 1..=4 {
                self.unplug_slot(slot);
            }
        }
    }

    impl Drop for GamepadDispatcher {
        fn drop(&mut self) {
            self.unplug_all();
        }
    }

    fn enable_dpi_awareness() {
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
    }

    /// Guards against flooding Windows' desktop input queue with blocked `SendInput`
    /// calls when UIPI or a UAC Secure Desktop is active (e.g., an elevated game
    /// updater). After 3 consecutive `SendInput == 0` failures, input dispatch backs
    /// off for 250ms so physical keyboard/NumLock responsiveness never degrades.
    #[derive(Default)]
    pub struct InputBackoff {
        consecutive_failures: u32,
        backoff_until: Option<Instant>,
    }

    impl InputBackoff {
        const FAILURE_THRESHOLD: u32 = 3;
        const BACKOFF_DURATION: Duration = Duration::from_millis(250);

        pub fn should_skip(&self, now: Instant) -> bool {
            self.backoff_until.is_some_and(|until| now < until)
        }

        pub fn record(&mut self, sent: u32, now: Instant) {
            if sent > 0 {
                self.consecutive_failures = 0;
                self.backoff_until = None;
            } else {
                self.consecutive_failures = self.consecutive_failures.saturating_add(1);
                if self.consecutive_failures >= Self::FAILURE_THRESHOLD {
                    self.backoff_until = Some(now + Self::BACKOFF_DURATION);
                }
            }
        }
    }

    fn dispatch_send_input(input: &INPUT, backoff: &mut InputBackoff) {
        let now = Instant::now();
        if backoff.should_skip(now) {
            return;
        }
        let sent = unsafe { SendInput(1, input, size_of::<INPUT>() as i32) };
        backoff.record(sent, now);
    }

    fn send_mouse_abs(abs_x: i32, abs_y: i32, backoff: &mut InputBackoff) {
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
        dispatch_send_input(&input, backoff);
    }

    fn send_mouse_rel(dx: i32, dy: i32, backoff: &mut InputBackoff) {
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
        dispatch_send_input(&input, backoff);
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
    fn send_mouse_window(hwnd_val: usize, norm_x: i32, norm_y: i32, backoff: &mut InputBackoff) -> bool {
        if backoff.should_skip(Instant::now()) {
            return false;
        }
        let hwnd = hwnd_val as HWND;
        // Security (HIGH-W2): only inject targeted-window mouse events while that
        // window (or one of its owned dialogs) is the active foreground window, so
        // remote clicks cannot land on an unrelated elevated/sensitive window.
        let fg = unsafe { GetForegroundWindow() };
        if fg.is_null() {
            return false;
        }
        let fg_root = unsafe { GetAncestor(fg, GA_ROOTOWNER) };
        let target_root = unsafe { GetAncestor(hwnd, GA_ROOTOWNER) };
        if fg != hwnd && (fg_root.is_null() || fg_root != target_root) {
            return false;
        }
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
        send_mouse_abs(abs_x, abs_y, backoff);
        true
    }

    fn send_mouse_button(btn: i32, down: bool, backoff: &mut InputBackoff) {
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
        dispatch_send_input(&input, backoff);
    }

    fn send_mouse_wheel(delta: i32, backoff: &mut InputBackoff) {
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
        dispatch_send_input(&input, backoff);
    }

    fn is_extended_vk(vk: u16) -> bool {
        matches!(
            vk,
            0x21..=0x28 | 0x2d | 0x2e | 0x5b | 0x5c | 0xa3 | 0xa5
        )
    }

    fn is_blocked_os_shortcut_vk(vk: u16) -> bool {
        let down = |k: i32| unsafe { (GetAsyncKeyState(k) as u16 & 0x8000) != 0 };
        let has_win = down(0x5B) || down(0x5C);
        let has_alt = down(0x12) || down(0xA4) || down(0xA5);
        let has_ctrl = down(0x11) || down(0xA2) || down(0xA3);
        let has_shift = down(0x10) || down(0xA0) || down(0xA1);
        // Security (HIGH-W2): block OS-escape shortcuts in the native helper.
        if has_win && matches!(vk, 0x52 | 0x58 | 0x4C) {
            return true; // Win+R, Win+X, Win+L
        }
        if has_alt && matches!(vk, 0x09 | 0x73 | 0x1B) {
            return true; // Alt+Tab, Alt+F4, Alt+Esc
        }
        if has_ctrl && has_shift && vk == 0x1B {
            return true; // Ctrl+Shift+Esc
        }
        if has_ctrl && has_alt && matches!(vk, 0x2E | 0x1B) {
            return true; // Ctrl+Alt+Del, Ctrl+Alt+Esc
        }
        false
    }

    fn send_key(vk: u16, down: bool, backoff: &mut InputBackoff) {
        if vk == 0 {
            return;
        }
        if down && is_blocked_os_shortcut_vk(vk) {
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
        dispatch_send_input(&input, backoff);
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

    pub fn dispatch_line(line: &str, pads: &mut GamepadDispatcher, backoff: &mut InputBackoff) -> bool {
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
                        send_mouse_abs(ax, ay, backoff);
                    }
                }
            }
            "MR" => {
                if let (Some(dx), Some(dy)) = (parts.next(), parts.next()) {
                    if let (Ok(rx), Ok(ry)) = (dx.parse::<i32>(), dy.parse::<i32>()) {
                        send_mouse_rel(rx, ry, backoff);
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
                        let _ = send_mouse_window(hwnd, ix, iy, backoff);
                    }
                }
            }
            "B" => {
                if let (Some(b), Some(d)) = (parts.next(), parts.next()) {
                    if let Ok(btn) = b.parse::<i32>() {
                        send_mouse_button(btn, d == "1", backoff);
                    }
                }
            }
            "W" => {
                if let Some(d) = parts.next() {
                    if let Ok(delta) = d.parse::<i32>() {
                        send_mouse_wheel(delta, backoff);
                    }
                }
            }
            "K" => {
                if let (Some(v), Some(d)) = (parts.next(), parts.next()) {
                    if let Ok(vk) = v.parse::<u16>() {
                        send_key(vk, d == "1", backoff);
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

    const MAX_WATCHED_VKS: usize = 16;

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

    pub mod local_gamepad {
        use std::ffi::c_void;
        use std::io::{self, BufRead, Write};
        use std::mem::{size_of, transmute, zeroed};
        use std::sync::mpsc::{self, TryRecvError};
        use std::sync::OnceLock;
        use std::time::{Duration, Instant};

        use super::vigem::XusbReport;

        #[link(name = "kernel32")]
        extern "system" {
            fn LoadLibraryW(lp_lib_file_name: *const u16) -> *mut c_void;
            fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *mut c_void;
        }

        #[repr(C)]
        #[derive(Clone, Copy, Default)]
        struct XInputGamepad {
            w_buttons: u16,
            b_left_trigger: u8,
            b_right_trigger: u8,
            s_thumb_lx: i16,
            s_thumb_ly: i16,
            s_thumb_rx: i16,
            s_thumb_ry: i16,
        }

        #[repr(C)]
        #[derive(Clone, Copy, Default)]
        struct XInputState {
            dw_packet_number: u32,
            gamepad: XInputGamepad,
        }

        type XInputGetStateFn = unsafe extern "system" fn(u32, *mut XInputState) -> u32;

        #[repr(C)]
        #[derive(Clone, Copy, Default)]
        pub struct JoyInfoEx {
            pub dw_size: u32,
            pub dw_flags: u32,
            pub dw_xpos: u32,
            pub dw_ypos: u32,
            pub dw_zpos: u32,
            pub dw_rpos: u32,
            pub dw_upos: u32,
            pub dw_vpos: u32,
            pub dw_buttons: u32,
            pub dw_button_number: u32,
            pub dw_pov: u32,
            pub dw_reserved1: u32,
            pub dw_reserved2: u32,
        }

        const JOY_RETURNALL: u32 = 0x0000_00FF;
        const JOY_POVCENTERED: u32 = 0xFFFF;

        type JoyGetNumDevsFn = unsafe extern "system" fn() -> u32;
        type JoyGetPosExFn = unsafe extern "system" fn(u32, *mut JoyInfoEx) -> u32;
        type JoyGetDevCapsWFn = unsafe extern "system" fn(usize, *mut u8, u32) -> u32;

        #[derive(Clone, Copy)]
        struct WinmmApi {
            get_num_devs: JoyGetNumDevsFn,
            get_pos_ex: JoyGetPosExFn,
            get_dev_caps_w: JoyGetDevCapsWFn,
        }

        unsafe impl Send for WinmmApi {}
        unsafe impl Sync for WinmmApi {}

        static XINPUT_GET_STATE: OnceLock<Option<XInputGetStateFn>> = OnceLock::new();
        static WINMM_API: OnceLock<Option<WinmmApi>> = OnceLock::new();

        fn load_xinput() -> Option<XInputGetStateFn> {
            *XINPUT_GET_STATE.get_or_init(|| unsafe {
                for dll in ["xinput1_4.dll\0", "xinput1_3.dll\0", "xinput9_1_0.dll\0"] {
                    let wide: Vec<u16> = dll.encode_utf16().collect();
                    let module = LoadLibraryW(wide.as_ptr());
                    if module.is_null() {
                        continue;
                    }
                    let proc = GetProcAddress(module, b"XInputGetState\0".as_ptr());
                    if !proc.is_null() {
                        return Some(transmute::<*mut c_void, XInputGetStateFn>(proc));
                    }
                }
                None
            })
        }

        fn load_winmm() -> Option<WinmmApi> {
            *WINMM_API.get_or_init(|| unsafe {
                let wide: Vec<u16> = "winmm.dll\0".encode_utf16().collect();
                let module = LoadLibraryW(wide.as_ptr());
                if module.is_null() {
                    return None;
                }
                let p_num = GetProcAddress(module, b"joyGetNumDevs\0".as_ptr());
                let p_pos = GetProcAddress(module, b"joyGetPosEx\0".as_ptr());
                let p_caps = GetProcAddress(module, b"joyGetDevCapsW\0".as_ptr());
                if p_num.is_null() || p_pos.is_null() || p_caps.is_null() {
                    return None;
                }
                Some(WinmmApi {
                    get_num_devs: transmute::<*mut c_void, JoyGetNumDevsFn>(p_num),
                    get_pos_ex: transmute::<*mut c_void, JoyGetPosExFn>(p_pos),
                    get_dev_caps_w: transmute::<*mut c_void, JoyGetDevCapsWFn>(p_caps),
                })
            })
        }

        #[derive(Clone, Debug, PartialEq, Eq)]
        pub struct LocalGamepadInfo {
            pub index: u32,
            pub name: String,
            pub backend: &'static str,
        }

        fn json_escape(s: &str) -> String {
            let mut out = String::with_capacity(s.len());
            for ch in s.chars() {
                match ch {
                    '"' => out.push_str("\\\""),
                    '\\' => out.push_str("\\\\"),
                    '\n' => out.push_str("\\n"),
                    '\r' => out.push_str("\\r"),
                    '\t' => out.push_str("\\t"),
                    c if (c as u32) < 0x20 => {}
                    c => out.push(c),
                }
            }
            out
        }

        pub fn format_pads_json(pads: &[LocalGamepadInfo]) -> String {
            let mut out = String::from("[");
            for (i, pad) in pads.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&format!(
                    "{{\"index\":{},\"name\":\"{}\",\"backend\":\"{}\"}}",
                    pad.index,
                    json_escape(&pad.name),
                    pad.backend
                ));
            }
            out.push(']');
            out
        }

        fn apply_stick_deadzone(v: i16, threshold: i16) -> i16 {
            if v > -threshold && v < threshold {
                0
            } else {
                v
            }
        }

        pub fn u16_axis_to_i16(raw: u32, invert: bool) -> i16 {
            let clamped = raw.min(65535) as i32;
            let centered = clamped - 32768;
            let val = if invert { -centered - 1 } else { centered };
            val.clamp(i16::MIN as i32, i16::MAX as i32) as i16
        }

        pub fn joyinfoex_to_xusb(ji: &JoyInfoEx) -> XusbReport {
            let b = ji.dw_buttons;
            let mut w_buttons: u16 = 0;

            // Standard DirectInput / generic USB gamepad button mapping
            if (b & (1 << 0)) != 0 {
                w_buttons |= 0x1000; // A
            }
            if (b & (1 << 1)) != 0 {
                w_buttons |= 0x2000; // B
            }
            if (b & (1 << 2)) != 0 {
                w_buttons |= 0x4000; // X
            }
            if (b & (1 << 3)) != 0 {
                w_buttons |= 0x8000; // Y
            }
            if (b & (1 << 4)) != 0 {
                w_buttons |= 0x0100; // LB
            }
            if (b & (1 << 5)) != 0 {
                w_buttons |= 0x0200; // RB
            }
            if (b & (1 << 8)) != 0 {
                w_buttons |= 0x0020; // Back / View
            }
            if (b & (1 << 9)) != 0 {
                w_buttons |= 0x0010; // Start / Menu
            }
            if (b & (1 << 10)) != 0 {
                w_buttons |= 0x0040; // Left Thumb
            }
            if (b & (1 << 11)) != 0 {
                w_buttons |= 0x0080; // Right Thumb
            }

            // POV hat (0 = up, 9000 = right, 18000 = down, 27000 = left, 65535 = centered)
            if ji.dw_pov != JOY_POVCENTERED && ji.dw_pov < 36000 {
                let deg = ji.dw_pov;
                if deg >= 31500 || deg <= 4500 {
                    w_buttons |= 0x0001; // DPad Up
                }
                if (4500..=13500).contains(&deg) {
                    w_buttons |= 0x0008; // DPad Right
                }
                if (13500..=22500).contains(&deg) {
                    w_buttons |= 0x0002; // DPad Down
                }
                if (22500..=31500).contains(&deg) {
                    w_buttons |= 0x0004; // DPad Left
                }
            }

            let lt = if (b & (1 << 6)) != 0 { 255 } else { 0 };
            let rt = if (b & (1 << 7)) != 0 { 255 } else { 0 };

            XusbReport {
                w_buttons,
                b_left_trigger: lt,
                b_right_trigger: rt,
                s_thumb_lx: apply_stick_deadzone(u16_axis_to_i16(ji.dw_xpos, false), 1500),
                s_thumb_ly: apply_stick_deadzone(u16_axis_to_i16(ji.dw_ypos, true), 1500),
                s_thumb_rx: apply_stick_deadzone(u16_axis_to_i16(ji.dw_zpos, false), 1500),
                s_thumb_ry: apply_stick_deadzone(u16_axis_to_i16(ji.dw_rpos, true), 1500),
            }
        }

        fn read_winmm_device_name(api: WinmmApi, joy_id: u32) -> String {
            // JOYCAPSW is 728 bytes on Windows; szPname[32] (UTF-16) starts at byte offset 4.
            let mut buf = [0u8; 728];
            let res = unsafe { (api.get_dev_caps_w)(joy_id as usize, buf.as_mut_ptr(), buf.len() as u32) };
            if res == 0 {
                let mut wide = [0u16; 32];
                for i in 0..32 {
                    let off = 4 + i * 2;
                    wide[i] = u16::from_le_bytes([buf[off], buf[off + 1]]);
                }
                let len = wide.iter().position(|&c| c == 0).unwrap_or(wide.len());
                let name = String::from_utf16_lossy(&wide[..len]).trim().to_string();
                if !name.is_empty() && name != "Microsoft PC-joystick driver" {
                    return name;
                }
            }
            format!("DirectInput Controller #{}", joy_id + 1)
        }

        pub fn list_connected_pads() -> Vec<LocalGamepadInfo> {
            let mut pads = Vec::new();
            if let Some(get_state) = load_xinput() {
                for slot in 0u32..4u32 {
                    let mut st: XInputState = unsafe { zeroed() };
                    let rc = unsafe { get_state(slot, &mut st) };
                    if rc == 0 {
                        pads.push(LocalGamepadInfo {
                            index: slot,
                            name: format!("Xbox Controller (XInput #{})", slot + 1),
                            backend: "xinput",
                        });
                    }
                }
            }
            if !pads.is_empty() {
                return pads;
            }
            if let Some(api) = load_winmm() {
                let count = unsafe { (api.get_num_devs)() }.min(16);
                for joy_id in 0..count {
                    let mut ji = JoyInfoEx {
                        dw_size: size_of::<JoyInfoEx>() as u32,
                        dw_flags: JOY_RETURNALL,
                        ..Default::default()
                    };
                    let rc = unsafe { (api.get_pos_ex)(joy_id, &mut ji) };
                    if rc == 0 {
                        pads.push(LocalGamepadInfo {
                            index: joy_id,
                            name: read_winmm_device_name(api, joy_id),
                            backend: "winmm",
                        });
                    }
                }
            }
            pads
        }

        fn read_pad_report(pad: &LocalGamepadInfo) -> Option<XusbReport> {
            if pad.backend == "xinput" {
                let get_state = load_xinput()?;
                let mut st: XInputState = unsafe { zeroed() };
                if unsafe { get_state(pad.index, &mut st) } != 0 {
                    return None;
                }
                let g = st.gamepad;
                return Some(XusbReport {
                    w_buttons: g.w_buttons,
                    b_left_trigger: if g.b_left_trigger < 10 { 0 } else { g.b_left_trigger },
                    b_right_trigger: if g.b_right_trigger < 10 { 0 } else { g.b_right_trigger },
                    s_thumb_lx: apply_stick_deadzone(g.s_thumb_lx, 1500),
                    s_thumb_ly: apply_stick_deadzone(g.s_thumb_ly, 1500),
                    s_thumb_rx: apply_stick_deadzone(g.s_thumb_rx, 1500),
                    s_thumb_ry: apply_stick_deadzone(g.s_thumb_ry, 1500),
                });
            }
            if pad.backend == "winmm" {
                let api = load_winmm()?;
                let mut ji = JoyInfoEx {
                    dw_size: size_of::<JoyInfoEx>() as u32,
                    dw_flags: JOY_RETURNALL,
                    ..Default::default()
                };
                if unsafe { (api.get_pos_ex)(pad.index, &mut ji) } != 0 {
                    return None;
                }
                return Some(joyinfoex_to_xusb(&ji));
            }
            None
        }

        pub fn run_probe() {
            let pads = list_connected_pads();
            println!("{{\"pads\":{}}}", format_pads_json(&pads));
        }

        enum WatchCmd {
            Select(Option<u32>),
            Quit,
        }

        pub fn run_watch() {
            let (tx, rx) = mpsc::channel::<WatchCmd>();
            std::thread::spawn(move || {
                let stdin = io::stdin();
                for line in stdin.lock().lines() {
                    let Ok(text) = line else {
                        break;
                    };
                    let trimmed = text.trim();
                    if trimmed == "Q" {
                        let _ = tx.send(WatchCmd::Quit);
                        break;
                    }
                    if let Some(rest) = trimmed.strip_prefix("SELECT ") {
                        let idx = rest.trim().parse::<u32>().ok();
                        let _ = tx.send(WatchCmd::Select(idx));
                    } else if trimmed == "SELECT_AUTO" {
                        let _ = tx.send(WatchCmd::Select(None));
                    }
                }
                let _ = tx.send(WatchCmd::Quit);
            });

            let stdout = io::stdout();
            let mut out = stdout.lock();
            let mut selected_idx: Option<u32> = None;
            let mut last_pads: Vec<LocalGamepadInfo> = Vec::new();
            let mut last_report: Option<XusbReport> = None;
            let mut last_sent_at = Instant::now() - Duration::from_secs(1);
            let mut last_probe_at = Instant::now() - Duration::from_secs(1);

            loop {
                loop {
                    match rx.try_recv() {
                        Ok(WatchCmd::Select(idx)) => {
                            selected_idx = idx;
                            last_report = None;
                        }
                        Ok(WatchCmd::Quit) | Err(TryRecvError::Disconnected) => return,
                        Err(TryRecvError::Empty) => break,
                    }
                }

                let now = Instant::now();
                // Re-enumerate connected pads every 250ms (or immediately on startup)
                if now.duration_since(last_probe_at) >= Duration::from_millis(250) {
                    last_probe_at = now;
                    let pads = list_connected_pads();
                    if pads != last_pads {
                        if writeln!(out, "PADS {}", format_pads_json(&pads)).is_err()
                            || out.flush().is_err()
                        {
                            return;
                        }
                        if pads.is_empty() && last_report.is_some() {
                            last_report = None;
                        }
                        last_pads = pads;
                    }
                }

                let active_pad = selected_idx
                    .and_then(|idx| last_pads.iter().find(|p| p.index == idx))
                    .or_else(|| last_pads.first());

                if let Some(pad) = active_pad {
                    if let Some(report) = read_pad_report(pad) {
                        let changed = last_report != Some(report);
                        let keepalive_due = now.duration_since(last_sent_at) >= Duration::from_millis(500);
                        if changed || keepalive_due {
                            if writeln!(
                                out,
                                "GP_STATE {} {} {} {} {} {} {} {}",
                                pad.index,
                                report.w_buttons,
                                report.b_left_trigger,
                                report.b_right_trigger,
                                report.s_thumb_lx,
                                report.s_thumb_ly,
                                report.s_thumb_rx,
                                report.s_thumb_ry
                            )
                            .is_err()
                                || out.flush().is_err()
                            {
                                return;
                            }
                            last_report = Some(report);
                            last_sent_at = now;
                        }
                    }
                }

                std::thread::sleep(Duration::from_millis(16));
            }
        }
    }

    pub fn run() {
        if std::env::args().any(|a| a == "--probe") {
            let (gamepad, backend) = GamepadDispatcher::probe();
            println!(
                "{{\"mouseKeyboard\":true,\"gamepad\":{},\"gamepadBackend\":\"{}\"}}",
                gamepad, backend
            );
            return;
        }
        if std::env::args().any(|a| a == "--probe-local-gamepads") {
            local_gamepad::run_probe();
            return;
        }
        if std::env::args().any(|a| a == "--keywatch") {
            run_keywatch();
            return;
        }
        if std::env::args().any(|a| a == "--gamepad-watch") {
            local_gamepad::run_watch();
            return;
        }
        enable_dpi_awareness();
        let mut pads = GamepadDispatcher::new();
        let mut backoff = InputBackoff::default();
        let stdin = io::stdin();
        for line in stdin.lock().lines() {
            match line {
                Ok(text) => {
                    if !dispatch_line(text.trim(), &mut pads, &mut backoff) {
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
            let mut pads = GamepadDispatcher::new();
            let mut backoff = InputBackoff::default();
            assert!(dispatch_line("READY", &mut pads, &mut backoff));
            assert!(dispatch_line("PING", &mut pads, &mut backoff));
            assert!(dispatch_line("", &mut pads, &mut backoff));
            assert!(dispatch_line("GP_UNPLUG 2", &mut pads, &mut backoff));
            assert!(dispatch_line("GP_UNPLUG_ALL", &mut pads, &mut backoff));
            assert!(!dispatch_line("Q", &mut pads, &mut backoff));
        }

        #[test]
        fn input_backoff_opens_after_uac_failures_and_recovers() {
            let mut backoff = InputBackoff::default();
            let t0 = Instant::now();
            assert!(!backoff.should_skip(t0));
            backoff.record(0, t0);
            backoff.record(0, t0);
            assert!(!backoff.should_skip(t0));
            backoff.record(0, t0);
            assert!(backoff.should_skip(t0 + Duration::from_millis(100)));
            assert!(!backoff.should_skip(t0 + Duration::from_millis(300)));
            backoff.record(1, t0 + Duration::from_millis(300));
            assert!(!backoff.should_skip(t0 + Duration::from_millis(301)));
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
            assert_eq!(vigem::IOCTL_VIGEM_WAIT_DEVICE_READY, 0x002A_A010);
            assert_eq!(vigem::IOCTL_XUSB_SUBMIT_REPORT, 0x002A_A80C);
            assert_eq!(vigem::IOCTL_XUSB_GET_USER_INDEX, 0x002A_E81C);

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
        fn winuhid_ioctl_codes_and_struct_layouts_match_public_h() {
            assert_eq!(winuhid::IOCTL_WINUHID_SET_DEVICE_INFO, 0x0022_A000);
            assert_eq!(winuhid::IOCTL_WINUHID_SET_REPORT_DESCRIPTOR, 0x0022_A004);
            assert_eq!(winuhid::IOCTL_WINUHID_SET_INSTANCE_ID, 0x0022_A008);
            assert_eq!(winuhid::IOCTL_WINUHID_SET_HARDWARE_IDS, 0x0022_A00C);
            assert_eq!(winuhid::IOCTL_WINUHID_CREATE_DEVICE, 0x0022_A010);
            assert_eq!(winuhid::IOCTL_WINUHID_START_DEVICE, 0x0022_A014);
            assert_eq!(winuhid::IOCTL_WINUHID_GET_NEXT_EVENT, 0x0022_A018);
            assert_eq!(winuhid::IOCTL_WINUHID_COMPLETE_WRITE_EVENT, 0x0022_A01C);
            assert_eq!(winuhid::IOCTL_WINUHID_GET_INTERFACE_VERSION, 0x0022_2024);

            assert_eq!(size_of::<winuhid::WinUHidDeviceInfo>(), 32);
            assert_eq!(align_of::<winuhid::WinUHidDeviceInfo>(), 4);
            assert_eq!(size_of::<winuhid::WinUHidWriteEventComplete>(), 8);
            assert_eq!(size_of::<winuhid::WinUHidXOneInputReport>(), 17);
        }

        #[test]
        fn converts_xusb_report_to_winuhid_xone_hid_report() {
            let neutral = winuhid::xusb_to_xone_hid(vigem::XusbReport::default());
            assert_eq!(neutral, winuhid::WinUHidXOneInputReport::default());

            let report = vigem::XusbReport {
                w_buttons: 0x1000 | 0x0010 | 0x0040 | 0x0400 | 0x0001 | 0x0008, // A + Start + LS + Guide + Up-Right
                b_left_trigger: 255,
                b_right_trigger: 128,
                s_thumb_lx: -32768,
                s_thumb_ly: 32767, // Full UP in XInput -> near 0 in HID Y
                s_thumb_rx: 32767,
                s_thumb_ry: -32768, // Full DOWN in XInput -> 0xFFFF in HID Y
            };
            let hid = winuhid::xusb_to_xone_hid(report);
            let lx = hid.left_stick_x;
            let ly = hid.left_stick_y;
            let rx = hid.right_stick_x;
            let ry = hid.right_stick_y;
            let lt = hid.left_trigger;
            let rt = hid.right_trigger;
            assert_eq!(lx, 0x0000);
            assert_eq!(ly, 0x0001);
            assert_eq!(rx, 0xFFFF);
            assert_eq!(ry, 0xFFFF);
            assert_eq!(lt, 0x03FF);
            assert_eq!(rt, (128u32 * 0x03FF / 0xFF) as u16);
            assert_eq!(hid.buttons_low, 0x01 | 0x80); // A + Menu
            assert_eq!(hid.buttons_high, 0x01); // LS
            assert_eq!(hid.hat, 0x02); // Up-Right
            assert_eq!(hid.home, 1); // Guide
            assert_eq!(hid.battery_level, 0xFF);
        }

        #[test]
        fn converts_xusb_report_to_winrt_gamepad_values() {
            let neutral = winrt_gamepad::xusb_to_winrt_values(vigem::XusbReport::default());
            assert_eq!(neutral.buttons, 0);
            assert_eq!(neutral.left_thumbstick_x, 0.0);
            assert_eq!(neutral.left_thumbstick_y, 0.0);
            assert_eq!(neutral.left_trigger, 0.0);
            assert_eq!(neutral.right_trigger, 0.0);

            let report = vigem::XusbReport {
                w_buttons: 0x0010 | 0x1000 | 0x0001 | 0x0100 | 0x0080, // Menu + A + DPadUp + LB + RS
                b_left_trigger: 255,
                b_right_trigger: 0,
                s_thumb_lx: 32767,
                s_thumb_ly: -32768,
                s_thumb_rx: -32768,
                s_thumb_ry: 32767,
            };
            let vals = winrt_gamepad::xusb_to_winrt_values(report);
            assert_eq!(vals.buttons, 0x0001 | 0x0004 | 0x0040 | 0x0400 | 0x2000);
            assert!((vals.left_thumbstick_x - 1.0).abs() < 1e-6);
            assert!((vals.left_thumbstick_y - (-1.0)).abs() < 1e-6);
            assert!((vals.right_thumbstick_x - (-1.0)).abs() < 1e-6);
            assert!((vals.right_thumbstick_y - 1.0).abs() < 1e-6);
            assert!((vals.left_trigger - 1.0).abs() < 1e-6);
            assert_eq!(vals.right_trigger, 0.0);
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

        #[test]
        fn converts_directinput_joyinfoex_to_xusb_and_formats_json() {
            assert_eq!(local_gamepad::u16_axis_to_i16(32768, false), 0);
            assert_eq!(local_gamepad::u16_axis_to_i16(65535, false), 32767);
            assert_eq!(local_gamepad::u16_axis_to_i16(0, false), -32768);
            assert_eq!(local_gamepad::u16_axis_to_i16(0, true), 32767);
            assert_eq!(local_gamepad::u16_axis_to_i16(65535, true), -32768);

            let ji = local_gamepad::JoyInfoEx {
                dw_xpos: 65535,
                dw_ypos: 0,
                dw_zpos: 32768,
                dw_rpos: 32768,
                dw_buttons: (1 << 0) | (1 << 4) | (1 << 7) | (1 << 9),
                dw_pov: 4500, // Up + Right
                ..Default::default()
            };
            let report = local_gamepad::joyinfoex_to_xusb(&ji);
            assert_eq!(report.w_buttons, 0x1000 | 0x0100 | 0x0010 | 0x0001 | 0x0008);
            assert_eq!(report.b_left_trigger, 0);
            assert_eq!(report.b_right_trigger, 255);
            assert_eq!(report.s_thumb_lx, 32767);
            assert_eq!(report.s_thumb_ly, 32767);
            assert_eq!(report.s_thumb_rx, 0);
            assert_eq!(report.s_thumb_ry, 0);

            let json = local_gamepad::format_pads_json(&[local_gamepad::LocalGamepadInfo {
                index: 0,
                name: "Xbox \"Series\" Controller".to_string(),
                backend: "xinput",
            }]);
            assert_eq!(
                json,
                "[{\"index\":0,\"name\":\"Xbox \\\"Series\\\" Controller\",\"backend\":\"xinput\"}]"
            );
        }
    }
}

#[cfg(target_os = "windows")]
fn main() {
    win_input::run();
}

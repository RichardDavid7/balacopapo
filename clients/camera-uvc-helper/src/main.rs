//! `balacopapo-camera-uvc` — Native Hardware UVC Camera Controller
//!
//! Controls UVC webcam registers directly at the OS driver level without
//! opening or locking a video capture stream, so it works concurrently while
//! Electron/Chromium or LiveKit is streaming from the camera:
//! - Windows: COM DirectShow + Kernel Streaming (`IKsTopologyInfo` / `IVideoProcAmp`
//!   / `IKsControl` / `IAMVideoProcAmp` / `IAMCameraControl`).
//! - Linux: Video4Linux2 (`V4L2_CID_POWER_LINE_FREQUENCY`,
//!   `V4L2_CID_EXPOSURE_AUTO_PRIORITY`, `V4L2_CID_FOCUS_AUTO`) via non-blocking `ioctl`.

use std::env;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlickerSetting {
    Off,
    Hz50,
    Hz60,
    Auto,
}

impl FlickerSetting {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "off" | "0" | "disabled" => Some(Self::Off),
            "50" | "50hz" => Some(Self::Hz50),
            "60" | "60hz" => Some(Self::Hz60),
            "auto" | "3" => Some(Self::Auto),
            _ => None,
        }
    }

    pub fn uvc_value(self) -> i32 {
        match self {
            Self::Off => 0,
            Self::Hz50 => 1,
            Self::Hz60 => 2,
            Self::Auto => 3,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct ApplyRequest {
    pub probe_only: bool,
    pub device_query: Option<String>,
    pub flicker: Option<FlickerSetting>,
    pub low_light_comp: Option<bool>,
    pub auto_focus: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct DeviceProbeInfo {
    pub index: usize,
    pub name: String,
    pub vid_pid: Option<String>,
    pub supports_power_line: bool,
    pub power_line_value: Option<i32>,
    pub supports_low_light_comp: bool,
    pub low_light_comp: Option<bool>,
    pub supports_auto_focus: bool,
    pub auto_focus: Option<bool>,
}

#[derive(Debug, Clone, Default)]
pub struct ApplySummary {
    pub matched: usize,
    pub applied_power_line: bool,
    pub applied_low_light_comp: bool,
    pub applied_auto_focus: bool,
    pub matched_names: Vec<String>,
}

pub fn extract_vid_pid(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    // Format 1: Windows DevicePath `vid_046d&pid_082d`
    if let Some(v_idx) = lower.find("vid_") {
        if let Some(vid_part) = lower.get(v_idx + 4..v_idx + 8) {
            if vid_part.chars().all(|c| c.is_ascii_hexdigit()) {
                if let Some(p_rel) = lower[v_idx + 8..].find("pid_") {
                    let p_idx = v_idx + 8 + p_rel;
                    if let Some(pid_part) = lower.get(p_idx + 4..p_idx + 8) {
                        if pid_part.chars().all(|c| c.is_ascii_hexdigit()) {
                            return Some(format!("{vid_part}:{pid_part}"));
                        }
                    }
                }
            }
        }
    }
    // Format 2: Chromium MediaDeviceInfo.label `(046d:082d)` or bare `046d:082d`
    let bytes = lower.as_bytes();
    if bytes.len() >= 9 {
        for i in 0..=bytes.len() - 9 {
            if bytes[i + 4] == b':'
                && bytes[i..i + 4].iter().all(u8::is_ascii_hexdigit)
                && bytes[i + 5..i + 9].iter().all(u8::is_ascii_hexdigit)
            {
                let vid = &lower[i..i + 4];
                let pid = &lower[i + 5..i + 9];
                return Some(format!("{vid}:{pid}"));
            }
        }
    }
    None
}

pub fn strip_vid_pid_suffix(label: &str) -> String {
    let trimmed = label.trim();
    if trimmed.ends_with(')') {
        if let Some(open_idx) = trimmed.rfind('(') {
            let inside = &trimmed[open_idx + 1..trimmed.len() - 1];
            if inside.len() == 9 && extract_vid_pid(inside).is_some() {
                return trimmed[..open_idx].trim().to_string();
            }
        }
    }
    trimmed.to_string()
}

pub fn device_matches_query(name: &str, vid_pid: Option<&str>, query: Option<&str>) -> bool {
    let Some(raw_q) = query.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    if let (Some(q_vp), Some(dev_vp)) = (extract_vid_pid(raw_q), vid_pid) {
        if q_vp.eq_ignore_ascii_case(dev_vp) {
            return true;
        }
    }
    let clean_q = strip_vid_pid_suffix(raw_q).to_ascii_lowercase();
    let clean_name = strip_vid_pid_suffix(name).to_ascii_lowercase();
    if clean_q.is_empty() {
        return true;
    }
    clean_name.contains(&clean_q) || clean_q.contains(&clean_name)
}

pub fn escape_json(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 4);
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out
}

pub fn parse_cli_args<I, S>(args: I) -> Result<ApplyRequest, String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut req = ApplyRequest::default();
    let mut iter = args.into_iter();
    while let Some(item) = iter.next() {
        let flag = item.as_ref();
        match flag {
            "--probe" => req.probe_only = true,
            "--apply" => {}
            "--device" => {
                let val = iter
                    .next()
                    .ok_or_else(|| "missing value for --device".to_string())?;
                req.device_query = Some(val.as_ref().to_string());
            }
            "--flicker" => {
                let val = iter
                    .next()
                    .ok_or_else(|| "missing value for --flicker".to_string())?;
                let parsed = FlickerSetting::parse(val.as_ref())
                    .ok_or_else(|| format!("invalid --flicker value: {}", val.as_ref()))?;
                req.flicker = Some(parsed);
            }
            "--low-light-comp" => {
                let val = iter
                    .next()
                    .ok_or_else(|| "missing value for --low-light-comp".to_string())?;
                match val.as_ref().trim().to_ascii_lowercase().as_str() {
                    "on" | "1" | "true" => req.low_light_comp = Some(true),
                    "off" | "0" | "false" => req.low_light_comp = Some(false),
                    other => return Err(format!("invalid --low-light-comp value: {other}")),
                }
            }
            "--auto-focus" => {
                let val = iter
                    .next()
                    .ok_or_else(|| "missing value for --auto-focus".to_string())?;
                match val.as_ref().trim().to_ascii_lowercase().as_str() {
                    "on" | "1" | "true" => req.auto_focus = Some(true),
                    "off" | "0" | "false" => req.auto_focus = Some(false),
                    other => return Err(format!("invalid --auto-focus value: {other}")),
                }
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    if !req.probe_only
        && req.flicker.is_none()
        && req.low_light_comp.is_none()
        && req.auto_focus.is_none()
    {
        req.probe_only = true;
    }
    Ok(req)
}

fn format_probe_json(platform: &str, supported: bool, devices: &[DeviceProbeInfo]) -> String {
    let mut items = Vec::with_capacity(devices.len());
    for d in devices {
        let vp = match &d.vid_pid {
            Some(v) => format!("\"{}\"", escape_json(v)),
            None => "null".to_string(),
        };
        let pl_val = match d.power_line_value {
            Some(v) => v.to_string(),
            None => "null".to_string(),
        };
        let llc_val = match d.low_light_comp {
            Some(v) => v.to_string(),
            None => "null".to_string(),
        };
        let af_val = match d.auto_focus {
            Some(v) => v.to_string(),
            None => "null".to_string(),
        };
        items.push(format!(
            "{{\"index\":{},\"name\":\"{}\",\"vidPid\":{},\"supportsPowerLine\":{},\"powerLineValue\":{},\"supportsLowLightComp\":{},\"lowLightComp\":{},\"supportsAutoFocus\":{},\"autoFocus\":{}}}",
            d.index,
            escape_json(&d.name),
            vp,
            d.supports_power_line,
            pl_val,
            d.supports_low_light_comp,
            llc_val,
            d.supports_auto_focus,
            af_val
        ));
    }
    format!(
        "{{\"ok\":true,\"platform\":\"{}\",\"supported\":{},\"devices\":[{}]}}",
        escape_json(platform),
        supported,
        items.join(",")
    )
}

fn format_apply_json(platform: &str, supported: bool, summary: &ApplySummary) -> String {
    let names: Vec<String> = summary
        .matched_names
        .iter()
        .map(|n| format!("\"{}\"", escape_json(n)))
        .collect();
    format!(
        "{{\"ok\":true,\"platform\":\"{}\",\"supported\":{},\"matched\":{},\"appliedPowerLine\":{},\"appliedLowLightComp\":{},\"appliedAutoFocus\":{},\"devices\":[{}]}}",
        escape_json(platform),
        supported,
        summary.matched,
        summary.applied_power_line,
        summary.applied_low_light_comp,
        summary.applied_auto_focus,
        names.join(",")
    )
}

#[cfg(windows)]
mod backend {
    use super::{
        device_matches_query, extract_vid_pid, ApplyRequest, ApplySummary, DeviceProbeInfo,
        FlickerSetting,
    };
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};

    type Hresult = i32;

    const S_OK: Hresult = 0;
    const COINIT_MULTITHREADED: u32 = 0x0;
    const CLSCTX_INPROC_SERVER: u32 = 0x1;
    const VT_BSTR: u16 = 8;

    const KSPROPERTY_TYPE_GET: u32 = 0x0000_0001;
    const KSPROPERTY_TYPE_SET: u32 = 0x0000_0002;
    const KSPROPERTY_TYPE_TOPOLOGY: u32 = 0x1000_0000;

    const FLAGS_AUTO: i32 = 0x0001;
    const FLAGS_MANUAL: i32 = 0x0002;

    const KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY: u32 = 13;
    const KSPROPERTY_CAMERACONTROL_FOCUS: i32 = 6;
    const KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY: u32 = 19;

    #[repr(C)]
    #[derive(Clone, Copy, PartialEq, Eq)]
    pub(super) struct Guid {
        pub(super) data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    const CLSID_SYSTEM_DEVICE_ENUM: Guid = Guid {
        data1: 0x62BE_5D10,
        data2: 0x60EB,
        data3: 0x11D0,
        data4: [0xBD, 0x3B, 0x00, 0xA0, 0xC9, 0x11, 0xCE, 0x86],
    };
    const IID_ICREATE_DEV_ENUM: Guid = Guid {
        data1: 0x2984_0822,
        data2: 0x5B84,
        data3: 0x11D0,
        data4: [0xBD, 0x3B, 0x00, 0xA0, 0xC9, 0x11, 0xCE, 0x86],
    };
    const CLSID_VIDEO_INPUT_DEVICE_CATEGORY: Guid = Guid {
        data1: 0x860B_B310,
        data2: 0x5D01,
        data3: 0x11D0,
        data4: [0xBD, 0x3B, 0x00, 0xA0, 0xC9, 0x11, 0xCE, 0x86],
    };
    const KSCATEGORY_VIDEO_CAMERA: Guid = Guid {
        data1: 0xE532_3777,
        data2: 0xF976,
        data3: 0x4F5B,
        data4: [0x9B, 0x55, 0xB9, 0x46, 0x99, 0xC4, 0x6E, 0x44],
    };
    const IID_IPROPERTY_BAG: Guid = Guid {
        data1: 0x5527_2A00,
        data2: 0x42CB,
        data3: 0x11CE,
        data4: [0x81, 0x35, 0x00, 0xAA, 0x00, 0x4B, 0xB8, 0x51],
    };
    const IID_IBASE_FILTER: Guid = Guid {
        data1: 0x56A8_6895,
        data2: 0x0AD4,
        data3: 0x11CE,
        data4: [0xB0, 0x3A, 0x00, 0x20, 0xAF, 0x0B, 0xA7, 0x70],
    };
    const IID_IKS_TOPOLOGY_INFO: Guid = Guid {
        data1: 0x720D_4AC0,
        data2: 0x7533,
        data3: 0x11D0,
        data4: [0xA5, 0xD6, 0x28, 0xDB, 0x04, 0xC1, 0x00, 0x00],
    };
    const IID_IVIDEO_PROC_AMP_NODE: Guid = Guid {
        data1: 0x4050_560E,
        data2: 0x42A7,
        data3: 0x413A,
        data4: [0x85, 0xC2, 0x09, 0x26, 0x9A, 0x2D, 0x0F, 0x44],
    };
    const IID_IKS_CONTROL: Guid = Guid {
        data1: 0x28F5_4685,
        data2: 0x06FD,
        data3: 0x11D2,
        data4: [0xB2, 0x7A, 0x00, 0xA0, 0xC9, 0x22, 0x31, 0x96],
    };
    pub(super) const KSNODETYPE_VIDEO_CAMERA_TERMINAL: Guid = Guid {
        data1: 0xDFF2_29E6,
        data2: 0xF70F,
        data3: 0x11D0,
        data4: [0xB9, 0x17, 0x00, 0xA0, 0xC9, 0x22, 0x31, 0x96],
    };
    pub(super) const KSNODETYPE_VIDEO_PROCESSING: Guid = Guid {
        data1: 0xDFF2_29E5,
        data2: 0xF70F,
        data3: 0x11D0,
        data4: [0xB9, 0x17, 0x00, 0xA0, 0xC9, 0x22, 0x31, 0x96],
    };
    const PROPSETID_VIDCAP_VIDEOPROCAMP: Guid = Guid {
        data1: 0xC6E1_3360,
        data2: 0x30AC,
        data3: 0x11D0,
        data4: [0xA1, 0x8C, 0x00, 0xA0, 0xC9, 0x11, 0x89, 0x56],
    };
    const PROPSETID_VIDCAP_CAMERACONTROL: Guid = Guid {
        data1: 0xC6E1_3370,
        data2: 0x30AC,
        data3: 0x11D0,
        data4: [0xA1, 0x8C, 0x00, 0xA0, 0xC9, 0x11, 0x89, 0x56],
    };

    #[repr(C, align(8))]
    struct Variant {
        vt: u16,
        r1: u16,
        r2: u16,
        r3: u16,
        bstr_val: *mut u16,
        pad: usize,
    }

    #[repr(C, align(8))]
    #[derive(Clone, Copy)]
    pub(super) struct KsProperty {
        set: Guid,
        id: u32,
        flags: u32,
    }

    #[repr(C, align(8))]
    #[derive(Clone, Copy)]
    pub(super) struct KspNode {
        property: KsProperty,
        node_id: u32,
        reserved: u32,
    }

    #[repr(C, align(8))]
    #[derive(Clone, Copy)]
    pub(super) struct KsPropertyMemberStruct {
        property: KsProperty,
        value: i32,
        flags: u32,
        capabilities: u32,
    }

    #[repr(C, align(8))]
    #[derive(Clone, Copy)]
    pub(super) struct KsPropertyNodeMemberStruct {
        node_property: KspNode,
        value: i32,
        flags: u32,
        capabilities: u32,
    }

    #[repr(C)]
    struct IUnknownVtbl {
        query_interface: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> Hresult,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
    }

    #[repr(C)]
    struct ComObj<V> {
        lp_vtbl: *const V,
    }

    #[repr(C)]
    struct ICreateDevEnumVtbl {
        base: IUnknownVtbl,
        create_class_enumerator: unsafe extern "system" fn(
            *mut c_void,
            *const Guid,
            *mut *mut ComObj<IEnumMonikerVtbl>,
            u32,
        ) -> Hresult,
    }

    #[repr(C)]
    struct IEnumMonikerVtbl {
        base: IUnknownVtbl,
        next: unsafe extern "system" fn(
            *mut c_void,
            u32,
            *mut *mut ComObj<IMonikerVtbl>,
            *mut u32,
        ) -> Hresult,
        skip: usize,
        reset: usize,
        clone: usize,
    }

    #[repr(C)]
    struct IMonikerVtbl {
        base: IUnknownVtbl,
        get_class_id: usize,
        is_dirty: usize,
        load: usize,
        save: usize,
        get_size_max: usize,
        bind_to_object: unsafe extern "system" fn(
            *mut c_void,
            *mut c_void,
            *mut c_void,
            *const Guid,
            *mut *mut c_void,
        ) -> Hresult,
        bind_to_storage: unsafe extern "system" fn(
            *mut c_void,
            *mut c_void,
            *mut c_void,
            *const Guid,
            *mut *mut c_void,
        ) -> Hresult,
    }

    #[repr(C)]
    struct IPropertyBagVtbl {
        base: IUnknownVtbl,
        read: unsafe extern "system" fn(*mut c_void, *const u16, *mut Variant, *mut c_void) -> Hresult,
        write: usize,
    }

    #[repr(C)]
    struct IKsTopologyInfoVtbl {
        base: IUnknownVtbl,
        get_num_categories: usize,
        get_category: usize,
        get_num_connections: usize,
        get_connection_info: usize,
        get_node_name: usize,
        get_num_nodes: unsafe extern "system" fn(*mut c_void, *mut u32) -> Hresult,
        get_node_type: unsafe extern "system" fn(*mut c_void, u32, *mut Guid) -> Hresult,
        create_node_instance: unsafe extern "system" fn(
            *mut c_void,
            u32,
            *const Guid,
            *mut *mut c_void,
        ) -> Hresult,
    }

    #[repr(C)]
    struct IVideoProcAmpNodeVtbl {
        base: IUnknownVtbl,
        backlight: [usize; 3],
        brightness: [usize; 3],
        color_enable: [usize; 3],
        contrast: [usize; 3],
        gamma: [usize; 3],
        saturation: [usize; 3],
        sharpness: [usize; 3],
        white_balance: [usize; 3],
        gain: [usize; 3],
        hue: [usize; 3],
        digital_multiplier: [usize; 3],
        get_powerline_frequency: unsafe extern "system" fn(*mut c_void, *mut i32, *mut i32) -> Hresult,
        put_powerline_frequency: unsafe extern "system" fn(*mut c_void, i32, i32) -> Hresult,
        get_range_powerline_frequency: unsafe extern "system" fn(
            *mut c_void,
            *mut i32,
            *mut i32,
            *mut i32,
            *mut i32,
            *mut i32,
        ) -> Hresult,
    }

    #[repr(C)]
    struct IKsControlVtbl {
        base: IUnknownVtbl,
        ks_property: unsafe extern "system" fn(
            *mut c_void,
            *mut c_void,
            u32,
            *mut c_void,
            u32,
            *mut u32,
        ) -> Hresult,
    }

    #[repr(C)]
    struct IDirectShowPropVtbl {
        base: IUnknownVtbl,
        get_range: unsafe extern "system" fn(
            *mut c_void,
            i32,
            *mut i32,
            *mut i32,
            *mut i32,
            *mut i32,
            *mut i32,
        ) -> Hresult,
        set: unsafe extern "system" fn(*mut c_void, i32, i32, i32) -> Hresult,
        get: unsafe extern "system" fn(*mut c_void, i32, *mut i32, *mut i32) -> Hresult,
    }

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *const c_void, dw_coinit: u32) -> Hresult;
        fn CoUninitialize();
        fn CoCreateInstance(
            rclsid: *const Guid,
            p_unk_outer: *mut c_void,
            dw_cls_context: u32,
            riid: *const Guid,
            ppv: *mut *mut c_void,
        ) -> Hresult;
    }

    #[link(name = "oleaut32")]
    extern "system" {
        fn VariantInit(pvarg: *mut Variant);
        fn VariantClear(pvarg: *mut Variant) -> Hresult;
    }

    unsafe fn release_obj<V>(ptr: *mut ComObj<V>) {
        if !ptr.is_null() {
            let vtbl = &*((*ptr).lp_vtbl as *const IUnknownVtbl);
            (vtbl.release)(ptr as *mut c_void);
        }
    }

    unsafe fn query_interface<V, TargetV>(
        ptr: *mut ComObj<V>,
        iid: &Guid,
    ) -> Option<*mut ComObj<TargetV>> {
        if ptr.is_null() {
            return None;
        }
        let vtbl = &*((*ptr).lp_vtbl as *const IUnknownVtbl);
        let mut out: *mut c_void = null_mut();
        let hr = (vtbl.query_interface)(ptr as *mut c_void, iid, &mut out);
        if hr >= 0 && !out.is_null() {
            Some(out as *mut ComObj<TargetV>)
        } else {
            None
        }
    }

    unsafe fn read_prop_bag_str(bag: *mut ComObj<IPropertyBagVtbl>, name: &str) -> Option<String> {
        let mut wide: Vec<u16> = name.encode_utf16().collect();
        wide.push(0);
        let mut var: Variant = zeroed();
        VariantInit(&mut var);
        let hr = ((*(*bag).lp_vtbl).read)(bag as *mut c_void, wide.as_ptr(), &mut var, null_mut());
        let result = if hr >= 0 && var.vt == VT_BSTR && !var.bstr_val.is_null() {
            let mut len = 0usize;
            while *var.bstr_val.add(len) != 0 && len < 1024 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(var.bstr_val, len);
            Some(String::from_utf16_lossy(slice))
        } else {
            None
        };
        let _ = VariantClear(&mut var);
        result
    }

    unsafe fn collect_preferred_nodes(
        topo: *mut ComObj<IKsTopologyInfoVtbl>,
        num_nodes: u32,
        preferred_type: &Guid,
    ) -> Vec<u32> {
        let mut matching = Vec::new();
        for node_id in 0..num_nodes {
            let mut node_type: Guid = zeroed();
            let hr = ((*(*topo).lp_vtbl).get_node_type)(
                topo as *mut c_void,
                node_id,
                &mut node_type,
            );
            if hr >= 0 && node_type == *preferred_type {
                matching.push(node_id);
            }
        }
        if matching.is_empty() {
            (0..num_nodes).collect()
        } else {
            matching
        }
    }

    unsafe fn filter_candidate_nodes(
        filter: *mut ComObj<IUnknownVtbl>,
        num_nodes: u32,
        preferred_type: &Guid,
    ) -> Vec<u32> {
        if num_nodes == 0 {
            return Vec::new();
        }
        if let Some(topo) =
            query_interface::<IUnknownVtbl, IKsTopologyInfoVtbl>(filter, &IID_IKS_TOPOLOGY_INFO)
        {
            let nodes = collect_preferred_nodes(topo, num_nodes, preferred_type);
            release_obj(topo);
            return nodes;
        }
        (0..num_nodes).collect()
    }

    unsafe fn ks_get_prop(
        filter: *mut ComObj<IUnknownVtbl>,
        set: Guid,
        id: u32,
        num_nodes: u32,
    ) -> Option<(i32, u32)> {
        let ks = query_interface::<IUnknownVtbl, IKsControlVtbl>(filter, &IID_IKS_CONTROL)?;
        let preferred_type = if set == PROPSETID_VIDCAP_CAMERACONTROL {
            &KSNODETYPE_VIDEO_CAMERA_TERMINAL
        } else {
            &KSNODETYPE_VIDEO_PROCESSING
        };
        let candidate_nodes = filter_candidate_nodes(filter, num_nodes, preferred_type);
        let mut found = None;
        for node_id in candidate_nodes {
            let mut cmd = KsPropertyNodeMemberStruct {
                node_property: KspNode {
                    property: KsProperty {
                        set,
                        id,
                        flags: KSPROPERTY_TYPE_GET | KSPROPERTY_TYPE_TOPOLOGY,
                    },
                    node_id,
                    reserved: 0,
                },
                value: 0,
                flags: 0,
                capabilities: 0,
            };
            let mut bytes = 0u32;
            let hr = ((*(*ks).lp_vtbl).ks_property)(
                ks as *mut c_void,
                &mut cmd.node_property as *mut KspNode as *mut c_void,
                size_of::<KspNode>() as u32,
                &mut cmd as *mut _ as *mut c_void,
                size_of::<KsPropertyNodeMemberStruct>() as u32,
                &mut bytes,
            );
            if hr >= 0 {
                found = Some((cmd.value, cmd.flags));
                break;
            }
        }
        if found.is_none() {
            let mut cmd = KsPropertyMemberStruct {
                property: KsProperty {
                    set,
                    id,
                    flags: KSPROPERTY_TYPE_GET,
                },
                value: 0,
                flags: 0,
                capabilities: 0,
            };
            let mut bytes = 0u32;
            let hr = ((*(*ks).lp_vtbl).ks_property)(
                ks as *mut c_void,
                &mut cmd.property as *mut KsProperty as *mut c_void,
                size_of::<KsProperty>() as u32,
                &mut cmd as *mut _ as *mut c_void,
                size_of::<KsPropertyMemberStruct>() as u32,
                &mut bytes,
            );
            if hr >= 0 {
                found = Some((cmd.value, cmd.flags));
            }
        }
        release_obj(ks);
        found
    }

    unsafe fn ks_set_prop(
        filter: *mut ComObj<IUnknownVtbl>,
        set: Guid,
        id: u32,
        value: i32,
        prop_flags: u32,
        num_nodes: u32,
    ) -> bool {
        let Some(ks) = query_interface::<IUnknownVtbl, IKsControlVtbl>(filter, &IID_IKS_CONTROL) else {
            return false;
        };
        let preferred_type = if set == PROPSETID_VIDCAP_CAMERACONTROL {
            &KSNODETYPE_VIDEO_CAMERA_TERMINAL
        } else {
            &KSNODETYPE_VIDEO_PROCESSING
        };
        let candidate_nodes = filter_candidate_nodes(filter, num_nodes, preferred_type);
        let mut ok = false;
        for node_id in candidate_nodes {
            let mut cmd = KsPropertyNodeMemberStruct {
                node_property: KspNode {
                    property: KsProperty {
                        set,
                        id,
                        flags: KSPROPERTY_TYPE_SET | KSPROPERTY_TYPE_TOPOLOGY,
                    },
                    node_id,
                    reserved: 0,
                },
                value,
                flags: prop_flags,
                capabilities: 0,
            };
            let mut bytes = 0u32;
            let hr = ((*(*ks).lp_vtbl).ks_property)(
                ks as *mut c_void,
                &mut cmd.node_property as *mut KspNode as *mut c_void,
                size_of::<KspNode>() as u32,
                &mut cmd as *mut _ as *mut c_void,
                size_of::<KsPropertyNodeMemberStruct>() as u32,
                &mut bytes,
            );
            if hr >= 0 {
                ok = true;
                break;
            }
        }
        if !ok {
            let mut cmd = KsPropertyMemberStruct {
                property: KsProperty {
                    set,
                    id,
                    flags: KSPROPERTY_TYPE_SET,
                },
                value,
                flags: prop_flags,
                capabilities: 0,
            };
            let mut bytes = 0u32;
            let hr = ((*(*ks).lp_vtbl).ks_property)(
                ks as *mut c_void,
                &mut cmd.property as *mut KsProperty as *mut c_void,
                size_of::<KsProperty>() as u32,
                &mut cmd as *mut _ as *mut c_void,
                size_of::<KsPropertyMemberStruct>() as u32,
                &mut bytes,
            );
            if hr >= 0 {
                ok = true;
            }
        }
        release_obj(ks);
        ok
    }

    unsafe fn probe_power_line(filter: *mut ComObj<IUnknownVtbl>, num_nodes: u32) -> Option<i32> {
        if let Some(topo) =
            query_interface::<IUnknownVtbl, IKsTopologyInfoVtbl>(filter, &IID_IKS_TOPOLOGY_INFO)
        {
            let candidate_nodes =
                collect_preferred_nodes(topo, num_nodes, &KSNODETYPE_VIDEO_PROCESSING);
            for node_id in candidate_nodes {
                let mut node_ptr: *mut c_void = null_mut();
                let hr = ((*(*topo).lp_vtbl).create_node_instance)(
                    topo as *mut c_void,
                    node_id,
                    &IID_IVIDEO_PROC_AMP_NODE,
                    &mut node_ptr,
                );
                if hr >= 0 && !node_ptr.is_null() {
                    let vpa = node_ptr as *mut ComObj<IVideoProcAmpNodeVtbl>;
                    let mut val = 0i32;
                    let mut fl = 0i32;
                    let ghr = ((*(*vpa).lp_vtbl).get_powerline_frequency)(
                        vpa as *mut c_void,
                        &mut val,
                        &mut fl,
                    );
                    release_obj(vpa);
                    if ghr >= 0 {
                        release_obj(topo);
                        return Some(val);
                    }
                }
            }
            release_obj(topo);
        }
        if let Some((v, _)) = ks_get_prop(
            filter,
            PROPSETID_VIDCAP_VIDEOPROCAMP,
            KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY,
            num_nodes,
        ) {
            return Some(v);
        }
        if let Some(dshow_vpa) = query_interface::<IUnknownVtbl, IDirectShowPropVtbl>(
            filter,
            &PROPSETID_VIDCAP_VIDEOPROCAMP,
        ) {
            let mut val = 0i32;
            let mut fl = 0i32;
            let hr = ((*(*dshow_vpa).lp_vtbl).get)(
                dshow_vpa as *mut c_void,
                KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY as i32,
                &mut val,
                &mut fl,
            );
            release_obj(dshow_vpa);
            if hr >= 0 {
                return Some(val);
            }
        }
        None
    }

    unsafe fn verify_power_line(
        filter: *mut ComObj<IUnknownVtbl>,
        num_nodes: u32,
        flicker: FlickerSetting,
    ) -> bool {
        if flicker == FlickerSetting::Auto {
            return true;
        }
        let expected = flicker.uvc_value();
        match probe_power_line(filter, num_nodes) {
            Some(actual) => actual == expected,
            None => true,
        }
    }

    unsafe fn apply_power_line(
        filter: *mut ComObj<IUnknownVtbl>,
        num_nodes: u32,
        flicker: FlickerSetting,
    ) -> bool {
        let target_val = flicker.uvc_value();

        // Tier 1: UVC Processing Unit node (`IVideoProcAmp::put_PowerlineFrequency`)
        if let Some(topo) =
            query_interface::<IUnknownVtbl, IKsTopologyInfoVtbl>(filter, &IID_IKS_TOPOLOGY_INFO)
        {
            let candidate_nodes =
                collect_preferred_nodes(topo, num_nodes, &KSNODETYPE_VIDEO_PROCESSING);
            for node_id in candidate_nodes {
                let mut node_ptr: *mut c_void = null_mut();
                let hr = ((*(*topo).lp_vtbl).create_node_instance)(
                    topo as *mut c_void,
                    node_id,
                    &IID_IVIDEO_PROC_AMP_NODE,
                    &mut node_ptr,
                );
                if hr >= 0 && !node_ptr.is_null() {
                    let vpa = node_ptr as *mut ComObj<IVideoProcAmpNodeVtbl>;
                    let mut min_v = 0i32;
                    let mut max_v = 3i32;
                    let mut step = 1i32;
                    let mut def_v = 2i32;
                    let mut caps = 0i32;
                    let _ = ((*(*vpa).lp_vtbl).get_range_powerline_frequency)(
                        vpa as *mut c_void,
                        &mut min_v,
                        &mut max_v,
                        &mut step,
                        &mut def_v,
                        &mut caps,
                    );
                    let clamped_def = def_v.clamp(min_v, max_v);
                    let set_hr = if flicker == FlickerSetting::Auto {
                        let mut hr_auto = ((*(*vpa).lp_vtbl).put_powerline_frequency)(
                            vpa as *mut c_void,
                            clamped_def,
                            FLAGS_AUTO,
                        );
                        if hr_auto < 0 && max_v >= 3 {
                            hr_auto = ((*(*vpa).lp_vtbl).put_powerline_frequency)(
                                vpa as *mut c_void,
                                3,
                                FLAGS_AUTO,
                            );
                        }
                        if hr_auto < 0 {
                            let manual_val = if max_v >= 3 { 3 } else { clamped_def };
                            hr_auto = ((*(*vpa).lp_vtbl).put_powerline_frequency)(
                                vpa as *mut c_void,
                                manual_val,
                                FLAGS_MANUAL,
                            );
                        }
                        hr_auto
                    } else {
                        let clamped_val = target_val.clamp(min_v, max_v);
                        ((*(*vpa).lp_vtbl).put_powerline_frequency)(
                            vpa as *mut c_void,
                            clamped_val,
                            FLAGS_MANUAL,
                        )
                    };
                    release_obj(vpa);
                    if set_hr >= 0 && verify_power_line(filter, num_nodes, flicker) {
                        release_obj(topo);
                        return true;
                    }
                }
            }
            release_obj(topo);
        }

        // Tier 2: Kernel Streaming `IKsControl::KsProperty`
        if flicker == FlickerSetting::Auto {
            if ks_set_prop(
                filter,
                PROPSETID_VIDCAP_VIDEOPROCAMP,
                KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY,
                3,
                FLAGS_AUTO as u32,
                num_nodes,
            ) || ks_set_prop(
                filter,
                PROPSETID_VIDCAP_VIDEOPROCAMP,
                KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY,
                2,
                FLAGS_AUTO as u32,
                num_nodes,
            ) || ks_set_prop(
                filter,
                PROPSETID_VIDCAP_VIDEOPROCAMP,
                KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY,
                3,
                FLAGS_MANUAL as u32,
                num_nodes,
            ) || ks_set_prop(
                filter,
                PROPSETID_VIDCAP_VIDEOPROCAMP,
                KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY,
                2,
                FLAGS_MANUAL as u32,
                num_nodes,
            ) {
                return true;
            }
        } else if ks_set_prop(
            filter,
            PROPSETID_VIDCAP_VIDEOPROCAMP,
            KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY,
            target_val,
            FLAGS_MANUAL as u32,
            num_nodes,
        ) && verify_power_line(filter, num_nodes, flicker)
        {
            return true;
        }

        // Tier 3: DirectShow `IAMVideoProcAmp::Set`
        if let Some(dshow_vpa) = query_interface::<IUnknownVtbl, IDirectShowPropVtbl>(
            filter,
            &PROPSETID_VIDCAP_VIDEOPROCAMP,
        ) {
            let ok = if flicker == FlickerSetting::Auto {
                let mut hr = ((*(*dshow_vpa).lp_vtbl).set)(
                    dshow_vpa as *mut c_void,
                    KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY as i32,
                    3,
                    FLAGS_AUTO,
                );
                if hr < 0 {
                    hr = ((*(*dshow_vpa).lp_vtbl).set)(
                        dshow_vpa as *mut c_void,
                        KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY as i32,
                        2,
                        FLAGS_AUTO,
                    );
                }
                if hr < 0 {
                    hr = ((*(*dshow_vpa).lp_vtbl).set)(
                        dshow_vpa as *mut c_void,
                        KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY as i32,
                        3,
                        FLAGS_MANUAL,
                    );
                }
                if hr < 0 {
                    hr = ((*(*dshow_vpa).lp_vtbl).set)(
                        dshow_vpa as *mut c_void,
                        KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY as i32,
                        2,
                        FLAGS_MANUAL,
                    );
                }
                hr >= 0
            } else {
                let hr = ((*(*dshow_vpa).lp_vtbl).set)(
                    dshow_vpa as *mut c_void,
                    KSPROPERTY_VIDEOPROCAMP_POWERLINE_FREQUENCY as i32,
                    target_val,
                    FLAGS_MANUAL,
                );
                hr >= 0 && verify_power_line(filter, num_nodes, flicker)
            };
            release_obj(dshow_vpa);
            if ok {
                return true;
            }
        }
        false
    }

    unsafe fn probe_low_light_comp(filter: *mut ComObj<IUnknownVtbl>, num_nodes: u32) -> Option<bool> {
        if let Some((v, _)) = ks_get_prop(
            filter,
            PROPSETID_VIDCAP_CAMERACONTROL,
            KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY,
            num_nodes,
        ) {
            return Some(v != 0);
        }
        if let Some(cc) = query_interface::<IUnknownVtbl, IDirectShowPropVtbl>(
            filter,
            &PROPSETID_VIDCAP_CAMERACONTROL,
        ) {
            let mut val = 0i32;
            let mut fl = 0i32;
            let hr = ((*(*cc).lp_vtbl).get)(
                cc as *mut c_void,
                KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY as i32,
                &mut val,
                &mut fl,
            );
            release_obj(cc);
            if hr >= 0 {
                return Some(val != 0);
            }
        }
        None
    }

    unsafe fn apply_low_light_comp(
        filter: *mut ComObj<IUnknownVtbl>,
        num_nodes: u32,
        enable: bool,
    ) -> bool {
        let val = i32::from(enable);
        if ks_set_prop(
            filter,
            PROPSETID_VIDCAP_CAMERACONTROL,
            KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY,
            val,
            FLAGS_MANUAL as u32,
            num_nodes,
        ) {
            return true;
        }
        if let Some(cc) = query_interface::<IUnknownVtbl, IDirectShowPropVtbl>(
            filter,
            &PROPSETID_VIDCAP_CAMERACONTROL,
        ) {
            let hr = ((*(*cc).lp_vtbl).set)(
                cc as *mut c_void,
                KSPROPERTY_CAMERACONTROL_AUTO_EXPOSURE_PRIORITY as i32,
                val,
                FLAGS_MANUAL,
            );
            release_obj(cc);
            if hr >= 0 {
                return true;
            }
        }
        false
    }

    unsafe fn probe_auto_focus(filter: *mut ComObj<IUnknownVtbl>) -> Option<bool> {
        let cc = query_interface::<IUnknownVtbl, IDirectShowPropVtbl>(
            filter,
            &PROPSETID_VIDCAP_CAMERACONTROL,
        )?;
        let mut val = 0i32;
        let mut fl = 0i32;
        let hr = ((*(*cc).lp_vtbl).get)(
            cc as *mut c_void,
            KSPROPERTY_CAMERACONTROL_FOCUS,
            &mut val,
            &mut fl,
        );
        release_obj(cc);
        if hr >= 0 {
            Some((fl & FLAGS_AUTO) != 0)
        } else {
            None
        }
    }

    unsafe fn apply_auto_focus(filter: *mut ComObj<IUnknownVtbl>, enable: bool) -> bool {
        let Some(cc) = query_interface::<IUnknownVtbl, IDirectShowPropVtbl>(
            filter,
            &PROPSETID_VIDCAP_CAMERACONTROL,
        ) else {
            return false;
        };
        let mut cur_val = 0i32;
        let mut cur_fl = 0i32;
        let _ = ((*(*cc).lp_vtbl).get)(
            cc as *mut c_void,
            KSPROPERTY_CAMERACONTROL_FOCUS,
            &mut cur_val,
            &mut cur_fl,
        );
        let flags = if enable { FLAGS_AUTO } else { FLAGS_MANUAL };
        let hr = ((*(*cc).lp_vtbl).set)(
            cc as *mut c_void,
            KSPROPERTY_CAMERACONTROL_FOCUS,
            cur_val,
            flags,
        );
        release_obj(cc);
        hr >= 0
    }

    unsafe fn count_topology_nodes(filter: *mut ComObj<IUnknownVtbl>) -> u32 {
        let Some(topo) =
            query_interface::<IUnknownVtbl, IKsTopologyInfoVtbl>(filter, &IID_IKS_TOPOLOGY_INFO)
        else {
            return 0;
        };
        let mut count = 0u32;
        let hr = ((*(*topo).lp_vtbl).get_num_nodes)(topo as *mut c_void, &mut count);
        release_obj(topo);
        if hr >= 0 {
            count.min(32)
        } else {
            0
        }
    }

    pub fn platform_name() -> &'static str {
        "win32"
    }

    pub fn is_supported() -> bool {
        true
    }

    pub fn probe_devices() -> Vec<DeviceProbeInfo> {
        let mut out = Vec::new();
        let mut seen_keys = std::collections::HashSet::<String>::new();
        unsafe {
            let co_hr = CoInitializeEx(null(), COINIT_MULTITHREADED);
            let mut dev_enum_raw: *mut c_void = null_mut();
            let hr = CoCreateInstance(
                &CLSID_SYSTEM_DEVICE_ENUM,
                null_mut(),
                CLSCTX_INPROC_SERVER,
                &IID_ICREATE_DEV_ENUM,
                &mut dev_enum_raw,
            );
            if hr >= 0 && !dev_enum_raw.is_null() {
                let dev_enum = dev_enum_raw as *mut ComObj<ICreateDevEnumVtbl>;
                let mut idx = 0usize;
                for category in [&CLSID_VIDEO_INPUT_DEVICE_CATEGORY, &KSCATEGORY_VIDEO_CAMERA] {
                    let mut enum_moniker: *mut ComObj<IEnumMonikerVtbl> = null_mut();
                    let enum_hr = ((*(*dev_enum).lp_vtbl).create_class_enumerator)(
                        dev_enum as *mut c_void,
                        category,
                        &mut enum_moniker,
                        0,
                    );
                    if enum_hr == S_OK && !enum_moniker.is_null() {
                        loop {
                            let mut moniker: *mut ComObj<IMonikerVtbl> = null_mut();
                            let mut fetched = 0u32;
                            let next_hr = ((*(*enum_moniker).lp_vtbl).next)(
                                enum_moniker as *mut c_void,
                                1,
                                &mut moniker,
                                &mut fetched,
                            );
                            if next_hr != S_OK || moniker.is_null() {
                                break;
                            }

                            let mut name = format!("Camera {}", idx + 1);
                            let mut dev_path = String::new();
                            let mut vid_pid = None;
                            let mut bag_raw: *mut c_void = null_mut();
                            if ((*(*moniker).lp_vtbl).bind_to_storage)(
                                moniker as *mut c_void,
                                null_mut(),
                                null_mut(),
                                &IID_IPROPERTY_BAG,
                                &mut bag_raw,
                            ) >= 0
                                && !bag_raw.is_null()
                            {
                                let bag = bag_raw as *mut ComObj<IPropertyBagVtbl>;
                                if let Some(n) = read_prop_bag_str(bag, "FriendlyName") {
                                    name = n;
                                }
                                if let Some(p) = read_prop_bag_str(bag, "DevicePath") {
                                    vid_pid = extract_vid_pid(&p);
                                    dev_path = p;
                                }
                                release_obj(bag);
                            }

                            let dedup_key = if !dev_path.is_empty() {
                                dev_path.to_ascii_lowercase()
                            } else {
                                name.to_ascii_lowercase()
                            };
                            if !seen_keys.insert(dedup_key) {
                                release_obj(moniker);
                                continue;
                            }

                            let mut pl_val = None;
                            let mut llc_val = None;
                            let mut af_val = None;

                            let mut filter_raw: *mut c_void = null_mut();
                            if ((*(*moniker).lp_vtbl).bind_to_object)(
                                moniker as *mut c_void,
                                null_mut(),
                                null_mut(),
                                &IID_IBASE_FILTER,
                                &mut filter_raw,
                            ) >= 0
                                && !filter_raw.is_null()
                            {
                                let filter = filter_raw as *mut ComObj<IUnknownVtbl>;
                                let num_nodes = count_topology_nodes(filter);
                                pl_val = probe_power_line(filter, num_nodes);
                                llc_val = probe_low_light_comp(filter, num_nodes);
                                af_val = probe_auto_focus(filter);
                                release_obj(filter);
                            }

                            release_obj(moniker);
                            out.push(DeviceProbeInfo {
                                index: idx,
                                name,
                                vid_pid,
                                supports_power_line: pl_val.is_some(),
                                power_line_value: pl_val,
                                supports_low_light_comp: llc_val.is_some(),
                                low_light_comp: llc_val,
                                supports_auto_focus: af_val.is_some(),
                                auto_focus: af_val,
                            });
                            idx += 1;
                        }
                        release_obj(enum_moniker);
                    }
                }
                release_obj(dev_enum);
            }
            if co_hr >= 0 {
                CoUninitialize();
            }
        }
        out
    }

    pub fn apply(req: &ApplyRequest) -> ApplySummary {
        let mut summary = ApplySummary::default();
        let mut seen_keys = std::collections::HashSet::<String>::new();
        unsafe {
            let co_hr = CoInitializeEx(null(), COINIT_MULTITHREADED);
            let mut dev_enum_raw: *mut c_void = null_mut();
            let hr = CoCreateInstance(
                &CLSID_SYSTEM_DEVICE_ENUM,
                null_mut(),
                CLSCTX_INPROC_SERVER,
                &IID_ICREATE_DEV_ENUM,
                &mut dev_enum_raw,
            );
            if hr >= 0 && !dev_enum_raw.is_null() {
                let dev_enum = dev_enum_raw as *mut ComObj<ICreateDevEnumVtbl>;
                for category in [&CLSID_VIDEO_INPUT_DEVICE_CATEGORY, &KSCATEGORY_VIDEO_CAMERA] {
                    let mut enum_moniker: *mut ComObj<IEnumMonikerVtbl> = null_mut();
                    let enum_hr = ((*(*dev_enum).lp_vtbl).create_class_enumerator)(
                        dev_enum as *mut c_void,
                        category,
                        &mut enum_moniker,
                        0,
                    );
                    if enum_hr == S_OK && !enum_moniker.is_null() {
                        loop {
                            let mut moniker: *mut ComObj<IMonikerVtbl> = null_mut();
                            let mut fetched = 0u32;
                            let next_hr = ((*(*enum_moniker).lp_vtbl).next)(
                                enum_moniker as *mut c_void,
                                1,
                                &mut moniker,
                                &mut fetched,
                            );
                            if next_hr != S_OK || moniker.is_null() {
                                break;
                            }

                            let mut name = String::new();
                            let mut dev_path = String::new();
                            let mut vid_pid = None;
                            let mut bag_raw: *mut c_void = null_mut();
                            if ((*(*moniker).lp_vtbl).bind_to_storage)(
                                moniker as *mut c_void,
                                null_mut(),
                                null_mut(),
                                &IID_IPROPERTY_BAG,
                                &mut bag_raw,
                            ) >= 0
                                && !bag_raw.is_null()
                            {
                                let bag = bag_raw as *mut ComObj<IPropertyBagVtbl>;
                                name = read_prop_bag_str(bag, "FriendlyName").unwrap_or_default();
                                if let Some(p) = read_prop_bag_str(bag, "DevicePath") {
                                    vid_pid = extract_vid_pid(&p);
                                    dev_path = p;
                                }
                                release_obj(bag);
                            }

                            let dedup_key = if !dev_path.is_empty() {
                                dev_path.to_ascii_lowercase()
                            } else {
                                name.to_ascii_lowercase()
                            };
                            if !seen_keys.insert(dedup_key) {
                                release_obj(moniker);
                                continue;
                            }

                            if device_matches_query(
                                &name,
                                vid_pid.as_deref(),
                                req.device_query.as_deref(),
                            ) {
                                let mut filter_raw: *mut c_void = null_mut();
                                if ((*(*moniker).lp_vtbl).bind_to_object)(
                                    moniker as *mut c_void,
                                    null_mut(),
                                    null_mut(),
                                    &IID_IBASE_FILTER,
                                    &mut filter_raw,
                                ) >= 0
                                    && !filter_raw.is_null()
                                {
                                    let filter = filter_raw as *mut ComObj<IUnknownVtbl>;
                                    let num_nodes = count_topology_nodes(filter);
                                    summary.matched += 1;
                                    summary.matched_names.push(name);

                                    if let Some(fl) = req.flicker {
                                        if apply_power_line(filter, num_nodes, fl) {
                                            summary.applied_power_line = true;
                                        }
                                    }
                                    if let Some(llc) = req.low_light_comp {
                                        if apply_low_light_comp(filter, num_nodes, llc) {
                                            summary.applied_low_light_comp = true;
                                        }
                                    }
                                    if let Some(af) = req.auto_focus {
                                        if apply_auto_focus(filter, af) {
                                            summary.applied_auto_focus = true;
                                        }
                                    }
                                    release_obj(filter);
                                }
                            }

                            release_obj(moniker);
                        }
                        release_obj(enum_moniker);
                    }
                }
                release_obj(dev_enum);
            }
            if co_hr >= 0 {
                CoUninitialize();
            }
        }
        summary
    }
}

#[cfg(target_os = "linux")]
mod backend {
    use super::{
        device_matches_query, ApplyRequest, ApplySummary, DeviceProbeInfo, FlickerSetting,
    };
    use std::fs::{self, OpenOptions};
    use std::os::unix::fs::OpenOptionsExt;
    use std::os::unix::io::AsRawFd;
    use std::path::Path;

    const O_NONBLOCK: i32 = 0x800;
    const VIDIOC_G_CTRL: usize = 0xC008_561B;
    const VIDIOC_S_CTRL: usize = 0xC008_561C;

    const V4L2_CID_POWER_LINE_FREQUENCY: u32 = 0x0098_0918;
    const V4L2_CID_EXPOSURE_AUTO_PRIORITY: u32 = 0x009A_0903;
    const V4L2_CID_FOCUS_AUTO: u32 = 0x009A_090C;

    #[repr(C)]
    struct V4l2Control {
        id: u32,
        value: i32,
    }

    extern "C" {
        fn ioctl(fd: i32, request: usize, ...) -> i32;
    }

    fn v4l2_get(fd: i32, id: u32) -> Option<i32> {
        let mut ctrl = V4l2Control { id, value: 0 };
        let rc = unsafe { ioctl(fd, VIDIOC_G_CTRL, &mut ctrl as *mut V4l2Control) };
        if rc == 0 {
            Some(ctrl.value)
        } else {
            None
        }
    }

    fn v4l2_set(fd: i32, id: u32, value: i32) -> bool {
        let mut ctrl = V4l2Control { id, value };
        let rc = unsafe { ioctl(fd, VIDIOC_S_CTRL, &mut ctrl as *mut V4l2Control) };
        rc == 0
    }

    fn read_usb_vid_pid(sys_dir: &Path) -> Option<String> {
        let mut cur = fs::canonicalize(sys_dir.join("device")).ok()?;
        for _ in 0..4 {
            let vid = fs::read_to_string(cur.join("idVendor")).ok();
            let pid = fs::read_to_string(cur.join("idProduct")).ok();
            if let (Some(v), Some(p)) = (vid, pid) {
                let vt = v.trim().to_ascii_lowercase();
                let pt = p.trim().to_ascii_lowercase();
                if vt.len() == 4 && pt.len() == 4 {
                    return Some(format!("{vt}:{pt}"));
                }
            }
            cur = cur.parent()?.to_path_buf();
        }
        None
    }

    fn list_v4l2_nodes() -> Vec<(String, String, Option<String>)> {
        let mut nodes = Vec::new();
        let Ok(entries) = fs::read_dir("/sys/class/video4linux") else {
            return nodes;
        };
        let mut dirs: Vec<_> = entries.flatten().collect();
        dirs.sort_by_key(|e| e.file_name());
        for entry in dirs {
            let file_name = entry.file_name();
            let dev_name = file_name.to_string_lossy();
            if !dev_name.starts_with("video") {
                continue;
            }
            let sys_path = entry.path();
            let friendly = fs::read_to_string(sys_path.join("name"))
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|_| dev_name.to_string());
            let vid_pid = read_usb_vid_pid(&sys_path);
            nodes.push((format!("/dev/{dev_name}"), friendly, vid_pid));
        }
        nodes
    }

    pub fn platform_name() -> &'static str {
        "linux"
    }

    pub fn is_supported() -> bool {
        true
    }

    pub fn probe_devices() -> Vec<DeviceProbeInfo> {
        let mut out = Vec::new();
        for (idx, (dev_path, name, vid_pid)) in list_v4l2_nodes().into_iter().enumerate() {
            let Ok(file) = OpenOptions::new()
                .read(true)
                .write(true)
                .custom_flags(O_NONBLOCK)
                .open(&dev_path)
            else {
                continue;
            };
            let fd = file.as_raw_fd();
            let pl = v4l2_get(fd, V4L2_CID_POWER_LINE_FREQUENCY);
            let llc = v4l2_get(fd, V4L2_CID_EXPOSURE_AUTO_PRIORITY).map(|v| v != 0);
            let af = v4l2_get(fd, V4L2_CID_FOCUS_AUTO).map(|v| v != 0);
            if pl.is_none() && llc.is_none() && af.is_none() {
                // Skip metadata-only secondary /dev/videoX nodes exposed by UVC drivers
                continue;
            }
            out.push(DeviceProbeInfo {
                index: idx,
                name,
                vid_pid,
                supports_power_line: pl.is_some(),
                power_line_value: pl,
                supports_low_light_comp: llc.is_some(),
                low_light_comp: llc,
                supports_auto_focus: af.is_some(),
                auto_focus: af,
            });
        }
        out
    }

    pub fn apply(req: &ApplyRequest) -> ApplySummary {
        let mut summary = ApplySummary::default();
        for (dev_path, name, vid_pid) in list_v4l2_nodes() {
            if !device_matches_query(&name, vid_pid.as_deref(), req.device_query.as_deref()) {
                continue;
            }
            let Ok(file) = OpenOptions::new()
                .read(true)
                .write(true)
                .custom_flags(O_NONBLOCK)
                .open(&dev_path)
            else {
                continue;
            };
            let fd = file.as_raw_fd();
            let mut touched = false;

            if let Some(fl) = req.flicker {
                let val = fl.uvc_value();
                if v4l2_set(fd, V4L2_CID_POWER_LINE_FREQUENCY, val)
                    || (fl == FlickerSetting::Auto && v4l2_set(fd, V4L2_CID_POWER_LINE_FREQUENCY, 2))
                {
                    summary.applied_power_line = true;
                    touched = true;
                }
            }
            if let Some(llc) = req.low_light_comp {
                if v4l2_set(fd, V4L2_CID_EXPOSURE_AUTO_PRIORITY, i32::from(llc)) {
                    summary.applied_low_light_comp = true;
                    touched = true;
                }
            }
            if let Some(af) = req.auto_focus {
                if v4l2_set(fd, V4L2_CID_FOCUS_AUTO, i32::from(af)) {
                    summary.applied_auto_focus = true;
                    touched = true;
                }
            }
            if touched {
                summary.matched += 1;
                summary.matched_names.push(name);
            }
        }
        summary
    }
}

#[cfg(not(any(windows, target_os = "linux")))]
mod backend {
    use super::{ApplyRequest, ApplySummary, DeviceProbeInfo};

    pub fn platform_name() -> &'static str {
        std::env::consts::OS
    }

    pub fn is_supported() -> bool {
        false
    }

    pub fn probe_devices() -> Vec<DeviceProbeInfo> {
        Vec::new()
    }

    pub fn apply(_req: &ApplyRequest) -> ApplySummary {
        ApplySummary::default()
    }
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let req = match parse_cli_args(&args) {
        Ok(r) => r,
        Err(err) => {
            println!("{{\"ok\":false,\"error\":\"{}\"}}", escape_json(&err));
            std::process::exit(2);
        }
    };

    if req.probe_only {
        let devices = backend::probe_devices();
        println!(
            "{}",
            format_probe_json(backend::platform_name(), backend::is_supported(), &devices)
        );
    } else {
        let summary = backend::apply(&req);
        println!(
            "{}",
            format_apply_json(backend::platform_name(), backend::is_supported(), &summary)
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_vid_pid_from_windows_device_path_and_chromium_label() {
        assert_eq!(
            extract_vid_pid(r"\\?\usb#vid_046d&pid_085e&mi_00#7&12345"),
            Some("046d:085e".to_string())
        );
        assert_eq!(
            extract_vid_pid("Logitech BRIO (046D:085E)"),
            Some("046d:085e".to_string())
        );
        assert_eq!(extract_vid_pid("OBS Virtual Camera"), None);
    }

    #[test]
    fn extracts_vid_pid_safely_with_multibyte_utf8_prefix() {
        assert_eq!(
            extract_vid_pid("Câmera Integrada: (046d:082d)"),
            Some("046d:082d".to_string())
        );
        assert_eq!(
            extract_vid_pid("àâêô: 046d:082d"),
            Some("046d:082d".to_string())
        );
        assert_eq!(extract_vid_pid("Câmera: sem vid"), None);
    }

    #[test]
    fn matches_device_by_vid_pid_or_friendly_name() {
        assert!(device_matches_query(
            "HD Pro Webcam C920",
            Some("046d:082d"),
            Some("HD Pro Webcam C920 (046d:082d)")
        ));
        assert!(device_matches_query(
            "Logitech Camera",
            Some("046d:082d"),
            Some("Custom Rename (046d:082d)")
        ));
        assert!(!device_matches_query(
            "OBS Virtual Camera",
            None,
            Some("HD Pro Webcam C920 (046d:082d)")
        ));
        assert!(device_matches_query("Any Camera", None, None));
    }

    #[test]
    fn parses_cli_flags_cleanly() {
        let req = parse_cli_args([
            "--apply",
            "--device",
            "HD Pro Webcam C920 (046d:082d)",
            "--flicker",
            "60hz",
            "--low-light-comp",
            "off",
            "--auto-focus",
            "on",
        ])
        .expect("valid cli");
        assert!(!req.probe_only);
        assert_eq!(req.flicker, Some(FlickerSetting::Hz60));
        assert_eq!(req.low_light_comp, Some(false));
        assert_eq!(req.auto_focus, Some(true));
        assert_eq!(
            req.device_query.as_deref(),
            Some("HD Pro Webcam C920 (046d:082d)")
        );
    }

    #[cfg(windows)]
    #[test]
    fn ks_structs_match_windows_ksmedia_sizes_and_alignment() {
        use std::mem::{align_of, size_of};

        assert_eq!(size_of::<backend::Guid>(), 16);
        assert_eq!(size_of::<backend::KsProperty>(), 24);
        assert_eq!(align_of::<backend::KsProperty>(), 8);
        assert_eq!(size_of::<backend::KspNode>(), 32);
        assert_eq!(align_of::<backend::KspNode>(), 8);
        assert_eq!(size_of::<backend::KsPropertyMemberStruct>(), 40);
        assert_eq!(align_of::<backend::KsPropertyMemberStruct>(), 8);
        assert_eq!(size_of::<backend::KsPropertyNodeMemberStruct>(), 48);
        assert_eq!(align_of::<backend::KsPropertyNodeMemberStruct>(), 8);
    }

    #[cfg(windows)]
    #[test]
    fn ks_node_type_guids_match_windows_ksmedia() {
        assert_eq!(backend::KSNODETYPE_VIDEO_CAMERA_TERMINAL.data1, 0xDFF2_29E6);
        assert_ne!(backend::KSNODETYPE_VIDEO_CAMERA_TERMINAL.data1, 0xDFF2_29E4);
        assert_eq!(backend::KSNODETYPE_VIDEO_PROCESSING.data1, 0xDFF2_29E5);
    }
}

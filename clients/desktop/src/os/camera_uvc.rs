#![allow(dead_code)]

use std::env;
use std::path::PathBuf;
use std::process::Command;

/// Localiza o binário auxiliar `balacopapo-camera-uvc` no diretório do executável
/// ou na árvore local do workspace durante o desenvolvimento.
pub fn resolve_camera_uvc_binary() -> Option<PathBuf> {
    let exe_name = if cfg!(windows) {
        "balacopapo-camera-uvc.exe"
    } else if cfg!(target_os = "linux") {
        "balacopapo-camera-uvc"
    } else {
        return None;
    };

    if let Ok(explicit) = env::var("BALACOPAPO_CAMERA_UVC_BIN") {
        let p = PathBuf::from(explicit.trim());
        if p.is_file() {
            return Some(p);
        }
    }

    if let Ok(current) = env::current_exe() {
        if let Some(dir) = current.parent() {
            for candidate in [
                dir.join(exe_name),
                dir.join("bin").join(exe_name),
                dir.join("..").join("camera-uvc-helper").join("target").join("release").join(exe_name),
            ] {
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
    }

    if let Ok(cwd) = env::current_dir() {
        for candidate in [
            cwd.join("clients").join("camera-uvc-helper").join("target").join("release").join(exe_name),
            cwd.join("..").join("camera-uvc-helper").join("target").join("release").join(exe_name),
        ] {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

/// Aplica configurações UVC diretamente no hardware (50/60 Hz e trava contra queda de FPS no escuro).
pub fn apply_hardware_uvc(
    device_label: Option<&str>,
    flicker: &str,
    low_light_compensation: bool,
) -> bool {
    let Some(bin) = resolve_camera_uvc_binary() else {
        return false;
    };
    let mut cmd = Command::new(bin);
    cmd.arg("--apply");
    if let Some(label) = device_label.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.arg("--device").arg(label);
    }
    let normalized_flicker = match flicker {
        "50hz" | "60hz" | "off" => flicker,
        _ => "auto",
    };
    cmd.arg("--flicker").arg(normalized_flicker);
    cmd.arg("--low-light-comp")
        .arg(if low_light_compensation { "on" } else { "off" });

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

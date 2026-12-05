//! Balacopapo Native GPU Stream Engine Sidecar (Phase A — Parsec-style pipeline outside Electron)
//!
//! Bypasses Chromium's `getDisplayMedia()`, GCC congestion control, and `<video>` compositor by
//! orchestrating native GPU capture (DXGI Desktop Duplication `ddagrab` on Windows, X11/PipeWire on
//! Linux), hardware 0-B-frame CBR encoding (NVENC / AMF / QSV / VAAPI), direct UDP transport, and
//! a native GPU-accelerated viewer window.
//!
//! Subcommands:
//!   - `probe`  -> prints JSON capability report (GPU encoder, DXGI support, local LAN IP, ffmpeg/ffplay)
//!   - `host`   -> starts native GPU capture + hardware CBR 0-B-frame encode -> UDP stream to peer
//!   - `viewer` -> starts native low-latency GPU viewer window listening on local UDP port

use std::env;
use std::net::UdpSocket;
use std::process::{Command, ExitCode, Stdio};

#[derive(Debug, Clone)]
struct ProbeResult {
    available: bool,
    ffmpeg_found: bool,
    ffplay_found: bool,
    capture_backend: String,
    gpu_encoder_hevc: Option<String>,
    gpu_encoder_h264: Option<String>,
    local_ip: Option<String>,
}

fn detect_local_ip() -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("1.1.1.1:80").ok()?;
    Some(sock.local_addr().ok()?.ip().to_string())
}

fn run_capture_stdout(program: &str, args: &[&str]) -> Option<String> {
    let output = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn probe_capabilities() -> ProbeResult {
    let encoders_out = run_capture_stdout("ffmpeg", &["-hide_banner", "-encoders"]);
    let ffmpeg_found = encoders_out.is_some();
    let ffplay_found = run_capture_stdout("ffplay", &["-version"]).is_some();

    let filters_out = run_capture_stdout("ffmpeg", &["-hide_banner", "-filters"]).unwrap_or_default();
    let encoders = encoders_out.unwrap_or_default();

    let capture_backend = if cfg!(target_os = "windows") {
        if filters_out.contains("ddagrab") {
            "dxgi".to_string()
        } else {
            "gdigrab".to_string()
        }
    } else if cfg!(target_os = "linux") {
        "x11grab".to_string()
    } else {
        "avfoundation".to_string()
    };

    let hevc_candidates = ["hevc_nvenc", "hevc_amf", "hevc_qsv", "hevc_vaapi"];
    let h264_candidates = ["h264_nvenc", "h264_amf", "h264_qsv", "h264_vaapi"];

    let gpu_encoder_hevc = hevc_candidates
        .iter()
        .find(|&&enc| encoders.contains(enc))
        .map(|s| (*s).to_string());
    let gpu_encoder_h264 = h264_candidates
        .iter()
        .find(|&&enc| encoders.contains(enc))
        .map(|s| (*s).to_string());

    let local_ip = detect_local_ip();
    let available = ffmpeg_found;

    ProbeResult {
        available,
        ffmpeg_found,
        ffplay_found,
        capture_backend,
        gpu_encoder_hevc,
        gpu_encoder_h264,
        local_ip,
    }
}

fn json_opt(val: &Option<String>) -> String {
    match val {
        Some(s) => format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"")),
        None => "null".to_string(),
    }
}

fn print_probe_json(p: &ProbeResult) {
    println!(
        "{{\"available\":{},\"ffmpegFound\":{},\"ffplayFound\":{},\"captureBackend\":\"{}\",\"gpuEncoderHevc\":{},\"gpuEncoderH264\":{},\"localIp\":{}}}",
        p.available,
        p.ffmpeg_found,
        p.ffplay_found,
        p.capture_backend,
        json_opt(&p.gpu_encoder_hevc),
        json_opt(&p.gpu_encoder_h264),
        json_opt(&p.local_ip),
    );
}

fn build_host_ffmpeg_args(
    probe: &ProbeResult,
    target: &str,
    codec: &str,
    bitrate_mbps: u32,
    fps: u32,
    monitor: u32,
) -> (String, Vec<String>) {
    let bitrate_str = format!("{}M", bitrate_mbps.clamp(5, 100));
    let fps_clamped = fps.clamp(30, 240);
    let gop = (fps_clamped * 2).to_string();

    let chosen_encoder = if codec.eq_ignore_ascii_case("hevc") {
        probe
            .gpu_encoder_hevc
            .clone()
            .or_else(|| probe.gpu_encoder_h264.clone())
            .unwrap_or_else(|| "libx264".to_string())
    } else {
        probe
            .gpu_encoder_h264
            .clone()
            .unwrap_or_else(|| "libx264".to_string())
    };

    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "warning".into(),
    ];

    if cfg!(target_os = "windows") && probe.capture_backend == "dxgi" {
        let gpu_direct = chosen_encoder.ends_with("_nvenc") || chosen_encoder.ends_with("_amf");
        let filter_chain = if gpu_direct {
            format!(
                "ddagrab=output_idx={}:framerate={}:draw_mouse=1",
                monitor, fps_clamped
            )
        } else {
            format!(
                "ddagrab=output_idx={}:framerate={}:draw_mouse=1,hwdownload,format=bgra,format=yuv420p",
                monitor, fps_clamped
            )
        };
        args.extend([
            "-init_hw_device".into(),
            "d3d11va".into(),
            "-filter_complex".into(),
            filter_chain,
        ]);
    } else if cfg!(target_os = "windows") {
        args.extend([
            "-f".into(),
            "gdigrab".into(),
            "-framerate".into(),
            fps_clamped.to_string(),
            "-draw_mouse".into(),
            "1".into(),
            "-i".into(),
            "desktop".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
    } else {
        args.extend([
            "-f".into(),
            "x11grab".into(),
            "-framerate".into(),
            fps_clamped.to_string(),
            "-i".into(),
            env::var("DISPLAY").unwrap_or_else(|_| ":0.0".into()),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
    }

    args.extend(["-c:v".into(), chosen_encoder.clone()]);

    if chosen_encoder.ends_with("_nvenc") {
        args.extend([
            "-preset".into(),
            "p1".into(),
            "-tune".into(),
            "ull".into(),
            "-rc".into(),
            "cbr".into(),
            "-zerolatency".into(),
            "1".into(),
            "-bf".into(),
            "0".into(),
            "-g".into(),
            gop,
            "-b:v".into(),
            bitrate_str.clone(),
            "-maxrate".into(),
            bitrate_str.clone(),
            "-bufsize".into(),
            bitrate_str,
        ]);
    } else if chosen_encoder.ends_with("_amf") {
        args.extend([
            "-usage".into(),
            "ultralowlatency".into(),
            "-rc".into(),
            "cbr".into(),
            "-bf".into(),
            "0".into(),
            "-g".into(),
            gop,
            "-b:v".into(),
            bitrate_str.clone(),
            "-maxrate".into(),
            bitrate_str.clone(),
            "-bufsize".into(),
            bitrate_str,
        ]);
    } else if chosen_encoder.ends_with("_qsv") {
        args.extend([
            "-preset".into(),
            "veryfast".into(),
            "-low_power".into(),
            "1".into(),
            "-bf".into(),
            "0".into(),
            "-g".into(),
            gop,
            "-b:v".into(),
            bitrate_str.clone(),
            "-maxrate".into(),
            bitrate_str.clone(),
            "-bufsize".into(),
            bitrate_str,
        ]);
    } else {
        args.extend([
            "-preset".into(),
            "ultrafast".into(),
            "-tune".into(),
            "zerolatency".into(),
            "-bf".into(),
            "0".into(),
            "-g".into(),
            gop,
            "-b:v".into(),
            bitrate_str.clone(),
            "-maxrate".into(),
            bitrate_str.clone(),
            "-bufsize".into(),
            bitrate_str,
        ]);
    }

    args.extend([
        "-f".into(),
        "mpegts".into(),
        format!("udp://{}?pkt_size=1316&buffer_size=4194304", target),
    ]);

    (chosen_encoder, args)
}

fn parse_flag(args: &[String], name: &str) -> Option<String> {
    args.windows(2)
        .find(|w| w[0] == name)
        .map(|w| w[1].clone())
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(|s| s.as_str()).unwrap_or("probe");

    match cmd {
        "probe" => {
            let probe = probe_capabilities();
            print_probe_json(&probe);
            ExitCode::SUCCESS
        }
        "host" => {
            let probe = probe_capabilities();
            if !probe.ffmpeg_found {
                eprintln!("{{\"event\":\"error\",\"message\":\"ffmpeg not found in PATH\"}}");
                return ExitCode::FAILURE;
            }
            let raw_target = match parse_flag(&args, "--target") {
                Some(t) if !t.is_empty() => t,
                _ => {
                    eprintln!("{{\"event\":\"error\",\"message\":\"missing --target <ip:port>\"}}");
                    return ExitCode::FAILURE;
                }
            };
            let target_addr = match raw_target.parse::<std::net::SocketAddr>() {
                Ok(addr) if !addr.ip().is_unspecified() && addr.port() > 0 => addr,
                _ => {
                    eprintln!("{{\"event\":\"error\",\"message\":\"invalid --target SocketAddr\"}}");
                    return ExitCode::FAILURE;
                }
            };
            let target = target_addr.to_string();
            let codec = parse_flag(&args, "--codec").unwrap_or_else(|| "hevc".into());
            let bitrate_mbps = parse_flag(&args, "--bitrate-mbps")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(25);
            let fps = parse_flag(&args, "--fps")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(60);
            let monitor = parse_flag(&args, "--monitor")
                .and_then(|v| v.parse::<u32>().ok())
                .unwrap_or(0);

            let (encoder, ff_args) = build_host_ffmpeg_args(&probe, &target, &codec, bitrate_mbps, fps, monitor);
            println!(
                "{{\"event\":\"started\",\"role\":\"host\",\"encoder\":\"{}\",\"capture\":\"{}\",\"target\":\"{}\",\"bitrateMbps\":{},\"fps\":{}}}",
                encoder, probe.capture_backend, target, bitrate_mbps, fps
            );

            match Command::new("ffmpeg").args(&ff_args).status() {
                Ok(status) if status.success() => ExitCode::SUCCESS,
                Ok(status) => {
                    eprintln!("{{\"event\":\"stopped\",\"code\":{}}}", status.code().unwrap_or(-1));
                    ExitCode::FAILURE
                }
                Err(err) => {
                    eprintln!("{{\"event\":\"error\",\"message\":\"{}\"}}", err);
                    ExitCode::FAILURE
                }
            }
        }
        "viewer" => {
            let port = parse_flag(&args, "--listen-port")
                .and_then(|v| v.parse::<u16>().ok())
                .unwrap_or(47998);
            let title = parse_flag(&args, "--title").unwrap_or_else(|| "Balacopapo Native GPU Stream".into());

            println!(
                "{{\"event\":\"started\",\"role\":\"viewer\",\"listenPort\":{},\"title\":\"{}\"}}",
                port,
                title.replace('"', "\\\"")
            );

            let ffplay_args = [
                "-hide_banner",
                "-loglevel",
                "warning",
                "-window_title",
                &title,
                "-fflags",
                "nobuffer",
                "-flags",
                "low_delay",
                "-framedrop",
                "-strict",
                "experimental",
                "-vf",
                "setpts=0",
                "-i",
                &format!("udp://0.0.0.0:{}?fifo_size=5000000&overrun_nonfatal=1", port),
            ];

            match Command::new("ffplay").args(ffplay_args).status() {
                Ok(status) if status.success() => ExitCode::SUCCESS,
                Ok(status) => {
                    eprintln!("{{\"event\":\"stopped\",\"code\":{}}}", status.code().unwrap_or(-1));
                    ExitCode::FAILURE
                }
                Err(err) => {
                    eprintln!("{{\"event\":\"error\",\"message\":\"{}\"}}", err);
                    ExitCode::FAILURE
                }
            }
        }
        _ => {
            eprintln!("Usage: balacopapo-stream-engine <probe|host|viewer> [options]");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_dxgi_nvenc_zero_bframe_cbr_args() {
        let probe = ProbeResult {
            available: true,
            ffmpeg_found: true,
            ffplay_found: true,
            capture_backend: "dxgi".into(),
            gpu_encoder_hevc: Some("hevc_nvenc".into()),
            gpu_encoder_h264: Some("h264_nvenc".into()),
            local_ip: Some("192.168.1.50".into()),
        };
        let (enc, args) = build_host_ffmpeg_args(&probe, "192.168.1.99:47998", "hevc", 35, 60, 0);
        assert_eq!(enc, "hevc_nvenc");
        assert!(args.contains(&"cbr".to_string()));
        assert!(args.contains(&"ull".to_string()));
        assert!(args.contains(&"0".to_string())); // -bf 0
        assert!(args.contains(&"35M".to_string()));
        assert!(args.iter().any(|a| a.starts_with("udp://192.168.1.99:47998")));
    }
}

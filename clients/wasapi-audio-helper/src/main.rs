//! Balacopapo Windows WASAPI Process Loopback Helper
//!
//! Captures audio from a specific application's process tree (by HWND or PID)
//! or full system audio excluding Balacopapo's own PID, supporting Stereo (2.0),
//! 5.1 Surround (6ch), and 7.1 Surround (8ch) at 48 kHz 32-bit float PCM.
//!
//! Streams raw interleaved `f32le` PCM over a local ephemeral HTTP endpoint
//! (`http://127.0.0.1:<port>/pcm`) and prints a single JSON ready line on stdout.

#[cfg(not(target_os = "windows"))]
fn main() {
    eprintln!("balacopapo-wasapi-audio only supports Windows 10 20348+ / Windows 11.");
    std::process::exit(1);
}

#[cfg(target_os = "windows")]
mod win_capture {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Condvar, Mutex};
    use std::thread;
    use std::time::Duration;

    use windows::core::{implement, IUnknown, Interface, HRESULT, PCWSTR, PROPVARIANT};
    use windows::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
    use windows::Win32::Media::Audio::{
        ActivateAudioInterfaceAsync, IActivateAudioInterfaceAsyncOperation,
        IActivateAudioInterfaceCompletionHandler, IActivateAudioInterfaceCompletionHandler_Impl,
        IAudioCaptureClient, IAudioClient, AUDCLNT_BUFFERFLAGS_SILENT,
        AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK,
        AUDCLNT_STREAMFLAGS_LOOPBACK, AUDIOCLIENT_ACTIVATION_PARAMS,
        AUDIOCLIENT_ACTIVATION_PARAMS_0, AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
        AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS, PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE,
        PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE,
        VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK, WAVEFORMATEX, WAVEFORMATEXTENSIBLE,
        WAVEFORMATEXTENSIBLE_0,
    };
    use windows::Win32::Media::KernelStreaming::{
        SPEAKER_BACK_LEFT, SPEAKER_BACK_RIGHT, SPEAKER_FRONT_CENTER, SPEAKER_FRONT_LEFT,
        SPEAKER_FRONT_RIGHT, SPEAKER_LOW_FREQUENCY, SPEAKER_SIDE_LEFT, SPEAKER_SIDE_RIGHT,
        WAVE_FORMAT_EXTENSIBLE,
    };
    use windows::Win32::Media::Multimedia::KSDATAFORMAT_SUBTYPE_IEEE_FLOAT;
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, BLOB, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};
    use windows::Win32::System::Variant::VT_BLOB;
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, GetWindowThreadProcessId,
    };

    /// Resolves the audio-owning PID for a window handle. For UWP / Store apps
    /// hosted inside `ApplicationFrameHost.exe`, the top-level HWND belongs to
    /// the frame host while the actual app process owns the child
    /// `Windows.UI.Core.CoreWindow`. Walking child windows finds that real PID.
    fn resolve_window_audio_pid(hwnd: HWND) -> u32 {
        let mut root_pid: u32 = 0;
        unsafe {
            GetWindowThreadProcessId(hwnd, Some(&mut root_pid));
        }
        if root_pid == 0 {
            return 0;
        }
        let mut class_buf = [0u16; 128];
        let class_len = unsafe { GetClassNameW(hwnd, &mut class_buf) };
        if class_len <= 0 {
            return root_pid;
        }
        let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
        if class_name != "ApplicationFrameWindow" {
            return root_pid;
        }

        struct ChildSearch {
            host_pid: u32,
            found_pid: u32,
        }
        unsafe extern "system" fn enum_proc(child: HWND, lparam: LPARAM) -> BOOL {
            let state = &mut *(lparam.0 as *mut ChildSearch);
            let mut child_pid: u32 = 0;
            GetWindowThreadProcessId(child, Some(&mut child_pid));
            if child_pid != 0 && child_pid != state.host_pid {
                state.found_pid = child_pid;
                return BOOL(0);
            }
            BOOL(1)
        }

        let mut search = ChildSearch {
            host_pid: root_pid,
            found_pid: 0,
        };
        unsafe {
            let _ = EnumChildWindows(
                hwnd,
                Some(enum_proc),
                LPARAM((&mut search as *mut ChildSearch) as isize),
            );
        }
        if search.found_pid != 0 {
            search.found_pid
        } else {
            root_pid
        }
    }

    const SAMPLE_RATE: u32 = 48_000;

    #[derive(Debug, Clone, Copy)]
    pub struct CaptureConfig {
        pub target_pid: u32,
        pub include_target: bool,
        pub channels: u16,
    }

    pub fn parse_args() -> Result<CaptureConfig, String> {
        let mut args = std::env::args().skip(1);
        let mut hwnd: Option<usize> = None;
        let mut pid: Option<u32> = None;
        let mut exclude_pid: Option<u32> = None;
        let mut channels: u16 = 2;

        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--hwnd" => {
                    let val = args.next().ok_or("missing value for --hwnd")?;
                    hwnd = Some(val.parse::<usize>().map_err(|_| "invalid --hwnd")?);
                }
                "--pid" => {
                    let val = args.next().ok_or("missing value for --pid")?;
                    pid = Some(val.parse::<u32>().map_err(|_| "invalid --pid")?);
                }
                "--exclude-pid" => {
                    let val = args.next().ok_or("missing value for --exclude-pid")?;
                    exclude_pid = Some(val.parse::<u32>().map_err(|_| "invalid --exclude-pid")?);
                }
                "--channels" => {
                    let val = args.next().ok_or("missing value for --channels")?;
                    let parsed = val.parse::<u16>().map_err(|_| "invalid --channels")?;
                    channels = match parsed {
                        2 | 6 | 8 => parsed,
                        _ => 2,
                    };
                }
                _ => {}
            }
        }

        if let Some(h) = hwnd {
            let resolved_pid = resolve_window_audio_pid(HWND(h as *mut core::ffi::c_void));
            if resolved_pid == 0 {
                return Err("could not resolve PID from HWND".to_string());
            }
            return Ok(CaptureConfig {
                target_pid: resolved_pid,
                include_target: true,
                channels,
            });
        }

        if let Some(p) = pid {
            if p == 0 {
                return Err("invalid --pid 0".to_string());
            }
            return Ok(CaptureConfig {
                target_pid: p,
                include_target: true,
                channels,
            });
        }

        if let Some(ep) = exclude_pid {
            if ep == 0 {
                return Err("invalid --exclude-pid 0".to_string());
            }
            return Ok(CaptureConfig {
                target_pid: ep,
                include_target: false,
                channels,
            });
        }

        Err("must provide --hwnd, --pid, or --exclude-pid".to_string())
    }

    fn channel_mask_for(channels: u16) -> u32 {
        match channels {
            8 => {
                SPEAKER_FRONT_LEFT
                    | SPEAKER_FRONT_RIGHT
                    | SPEAKER_FRONT_CENTER
                    | SPEAKER_LOW_FREQUENCY
                    | SPEAKER_BACK_LEFT
                    | SPEAKER_BACK_RIGHT
                    | SPEAKER_SIDE_LEFT
                    | SPEAKER_SIDE_RIGHT
            }
            6 => {
                SPEAKER_FRONT_LEFT
                    | SPEAKER_FRONT_RIGHT
                    | SPEAKER_FRONT_CENTER
                    | SPEAKER_LOW_FREQUENCY
                    | SPEAKER_BACK_LEFT
                    | SPEAKER_BACK_RIGHT
            }
            _ => SPEAKER_FRONT_LEFT | SPEAKER_FRONT_RIGHT,
        }
    }

    fn build_wave_format(channels: u16) -> WAVEFORMATEXTENSIBLE {
        let bits_per_sample: u16 = 32;
        let block_align: u16 = channels * (bits_per_sample / 8);
        let avg_bytes_per_sec: u32 = SAMPLE_RATE * u32::from(block_align);

        WAVEFORMATEXTENSIBLE {
            Format: WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_EXTENSIBLE as u16,
                nChannels: channels,
                nSamplesPerSec: SAMPLE_RATE,
                nAvgBytesPerSec: avg_bytes_per_sec,
                nBlockAlign: block_align,
                wBitsPerSample: bits_per_sample,
                cbSize: (std::mem::size_of::<WAVEFORMATEXTENSIBLE>()
                    - std::mem::size_of::<WAVEFORMATEX>()) as u16,
            },
            Samples: WAVEFORMATEXTENSIBLE_0 {
                wValidBitsPerSample: bits_per_sample,
            },
            dwChannelMask: channel_mask_for(channels),
            SubFormat: KSDATAFORMAT_SUBTYPE_IEEE_FLOAT,
        }
    }

    /// Wrapper for `IAudioClient` created in a COM MTA (`COINIT_MULTITHREADED`),
    /// which is safe to transfer across threads.
    struct MtaAudioClient(IAudioClient);
    unsafe impl Send for MtaAudioClient {}

    type ActivationSlot = Option<Result<MtaAudioClient, HRESULT>>;
    type ActivationState = Arc<(Mutex<ActivationSlot>, Condvar)>;

    #[implement(IActivateAudioInterfaceCompletionHandler)]
    struct ActivationHandler {
        state: ActivationState,
    }

    impl IActivateAudioInterfaceCompletionHandler_Impl for ActivationHandler_Impl {
        fn ActivateCompleted(
            &self,
            activateoperation: Option<&IActivateAudioInterfaceAsyncOperation>,
        ) -> windows::core::Result<()> {
            let result = (|| {
                let op = activateoperation.ok_or(HRESULT(-1))?;
                let mut activate_hr = HRESULT(0);
                let mut activated: Option<IUnknown> = None;
                unsafe {
                    op.GetActivateResult(&mut activate_hr, &mut activated)
                        .map_err(|e| e.code())?;
                }
                if activate_hr.is_err() {
                    return Err(activate_hr);
                }
                let unknown = activated.ok_or(HRESULT(-1))?;
                unknown
                    .cast::<IAudioClient>()
                    .map(MtaAudioClient)
                    .map_err(|e| e.code())
            })();

            let (lock, cvar) = &*self.state;
            let mut guard = lock.lock().unwrap();
            *guard = Some(result);
            cvar.notify_all();
            Ok(())
        }
    }

    fn activate_process_loopback(cfg: CaptureConfig) -> Result<IAudioClient, String> {
        let mut params = Box::new(AUDIOCLIENT_ACTIVATION_PARAMS {
            ActivationType: AUDIOCLIENT_ACTIVATION_TYPE_PROCESS_LOOPBACK,
            Anonymous: AUDIOCLIENT_ACTIVATION_PARAMS_0 {
                ProcessLoopbackParams: AUDIOCLIENT_PROCESS_LOOPBACK_PARAMS {
                    TargetProcessId: cfg.target_pid,
                    ProcessLoopbackMode: if cfg.include_target {
                        PROCESS_LOOPBACK_MODE_INCLUDE_TARGET_PROCESS_TREE
                    } else {
                        PROCESS_LOOPBACK_MODE_EXCLUDE_TARGET_PROCESS_TREE
                    },
                },
            },
        });

        #[repr(C)]
        struct PropVariantBlob {
            vt: u16,
            w_reserved1: u16,
            w_reserved2: u16,
            w_reserved3: u16,
            blob: BLOB,
        }

        let prop = Box::new(PropVariantBlob {
            vt: VT_BLOB.0,
            w_reserved1: 0,
            w_reserved2: 0,
            w_reserved3: 0,
            blob: BLOB {
                cbSize: std::mem::size_of::<AUDIOCLIENT_ACTIVATION_PARAMS>() as u32,
                pBlobData: (&mut *params as *mut AUDIOCLIENT_ACTIVATION_PARAMS) as *mut u8,
            },
        });

        let state: ActivationState = Arc::new((Mutex::new(None), Condvar::new()));
        let handler: IActivateAudioInterfaceCompletionHandler = ActivationHandler {
            state: Arc::clone(&state),
        }
        .into();

        let _op = unsafe {
            ActivateAudioInterfaceAsync(
                PCWSTR(VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK.as_ptr()),
                &IAudioClient::IID,
                Some((&*prop as *const PropVariantBlob).cast::<PROPVARIANT>()),
                &handler,
            )
            .map_err(|e| format!("ActivateAudioInterfaceAsync failed: {e:?}"))?
        };

        let (lock, cvar) = &*state;
        let mut guard = lock.lock().unwrap();
        let (res, timeout) = cvar
            .wait_timeout_while(guard, Duration::from_secs(5), |slot| slot.is_none())
            .unwrap();
        guard = res;
        if timeout.timed_out() {
            // Leak heap params on timeout so late COM completion never UAFs stack memory.
            let _ = Box::into_raw(prop);
            let _ = Box::into_raw(params);
            return Err("WASAPI process loopback activation timed out".to_string());
        }
        match guard.take().unwrap() {
            Ok(client) => Ok(client.0),
            Err(hr) => Err(format!("WASAPI activation returned HRESULT {hr:?}")),
        }
    }

    pub fn run() -> Result<(), String> {
        let cfg = parse_args()?;

        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED)
                .ok()
                .map_err(|e| format!("CoInitializeEx failed: {e:?}"))?;
        }

        let audio_client = activate_process_loopback(cfg)?;
        let wfx = build_wave_format(cfg.channels);
        let bytes_per_frame = usize::from(cfg.channels) * 4;

        let event_handle = unsafe {
            CreateEventW(None, false, false, None)
                .map_err(|e| format!("CreateEventW failed: {e:?}"))?
        };

        // 40 ms buffer duration in 100-ns units.
        // Note: VIRTUAL_AUDIO_DEVICE_PROCESS_LOOPBACK performs internal format
        // conversion automatically and rejects AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM.
        let buffer_duration_hns: i64 = 400_000;
        let stream_flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_EVENTCALLBACK;

        let init_res = unsafe {
            audio_client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                stream_flags,
                buffer_duration_hns,
                0,
                (&wfx.Format) as *const WAVEFORMATEX,
                None,
            )
        };
        if let Err(err) = init_res {
            return Err(format!("IAudioClient::Initialize failed: {err:?}"));
        }

        unsafe {
            audio_client
                .SetEventHandle(event_handle)
                .map_err(|e| format!("IAudioClient::SetEventHandle failed: {e:?}"))?;
        }

        let capture_client: IAudioCaptureClient = unsafe {
            audio_client
                .GetService()
                .map_err(|e| format!("GetService(IAudioCaptureClient) failed: {e:?}"))?
        };

        let listener = TcpListener::bind("127.0.0.1:0")
            .map_err(|e| format!("TcpListener::bind failed: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("local_addr failed: {e}"))?
            .port();

        let running = Arc::new(AtomicBool::new(true));
        let running_stdin = Arc::clone(&running);

        // Exit cleanly if the parent Electron process closes stdin or dies.
        thread::spawn(move || {
            let mut buf = [0u8; 64];
            let mut stdin = std::io::stdin();
            loop {
                match stdin.read(&mut buf) {
                    Ok(0) | Err(_) => {
                        running_stdin.store(false, Ordering::SeqCst);
                        break;
                    }
                    Ok(_) => {}
                }
            }
        });

        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(
                halgorithm: *mut core::ffi::c_void,
                pb_buffer: *mut u8,
                cb_buffer: u32,
                dw_flags: u32,
            ) -> i32;
        }
        let mut token_bytes = [0u8; 16];
        let rng_status = unsafe {
            BCryptGenRandom(
                std::ptr::null_mut(),
                token_bytes.as_mut_ptr(),
                token_bytes.len() as u32,
                0x0000_0002,
            )
        };
        if rng_status != 0 {
            return Err("BCryptGenRandom failed".to_string());
        }
        let auth_token = format!("{:032x}", u128::from_be_bytes(token_bytes));
        let expected_query = format!("token={auth_token}");

        println!(
            "{{\"ok\":true,\"url\":\"http://127.0.0.1:{port}/pcm?token={auth_token}\",\"channels\":{},\"sampleRate\":{SAMPLE_RATE}}}",
            cfg.channels
        );
        let _ = std::io::stdout().flush();

        // Wait for the single authenticated loopback client (with timeout so orphans don't linger).
        listener
            .set_nonblocking(true)
            .map_err(|e| format!("set_nonblocking failed: {e}"))?;
        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        let mut stream = loop {
            if !running.load(Ordering::SeqCst) {
                unsafe {
                    let _ = CloseHandle(event_handle);
                    CoUninitialize();
                }
                return Ok(());
            }
            match listener.accept() {
                Ok((mut s, addr)) => {
                    if !addr.ip().is_loopback() {
                        continue;
                    }
                    let _ = s.set_nonblocking(false);
                    let _ = s.set_nodelay(true);
                    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
                    let mut req_buf = [0u8; 1024];
                    let Ok(read_n) = s.read(&mut req_buf) else {
                        continue;
                    };
                    let first_line = String::from_utf8_lossy(&req_buf[..read_n])
                        .lines()
                        .next()
                        .unwrap_or_default()
                        .to_string();
                    if !first_line.contains(&expected_query) {
                        let _ = s.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                        continue;
                    }
                    break s;
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    if std::time::Instant::now() >= deadline {
                        unsafe {
                            let _ = CloseHandle(event_handle);
                            CoUninitialize();
                        }
                        return Err("timed out waiting for PCM HTTP client".to_string());
                    }
                    thread::sleep(Duration::from_millis(10));
                }
                Err(e) => return Err(format!("accept failed: {e}")),
            }
        };

        let headers = "HTTP/1.1 200 OK\r\n\
            Content-Type: application/octet-stream\r\n\
            Cache-Control: no-store\r\n\
            Connection: close\r\n\r\n";
        stream
            .write_all(headers.as_bytes())
            .map_err(|e| format!("write headers failed: {e}"))?;

        unsafe {
            audio_client
                .Start()
                .map_err(|e| format!("IAudioClient::Start failed: {e:?}"))?;
        }

        let mut silence_buf = Vec::<u8>::new();

        while running.load(Ordering::SeqCst) {
            unsafe {
                WaitForSingleObject(event_handle, 50);
            }

            loop {
                let packet_frames = unsafe {
                    capture_client
                        .GetNextPacketSize()
                        .unwrap_or(0)
                };
                if packet_frames == 0 {
                    break;
                }

                let mut data_ptr: *mut u8 = std::ptr::null_mut();
                let mut frames_available: u32 = 0;
                let mut flags: u32 = 0;

                let hr = unsafe {
                    capture_client.GetBuffer(
                        &mut data_ptr,
                        &mut frames_available,
                        &mut flags,
                        None,
                        None,
                    )
                };
                if hr.is_err() {
                    break;
                }

                let byte_len = frames_available as usize * bytes_per_frame;
                let write_res = if byte_len > 0 {
                    if (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0 || data_ptr.is_null() {
                        if silence_buf.len() < byte_len {
                            silence_buf.resize(byte_len, 0);
                        }
                        stream.write_all(&silence_buf[..byte_len])
                    } else {
                        let slice = unsafe { std::slice::from_raw_parts(data_ptr, byte_len) };
                        stream.write_all(slice)
                    }
                } else {
                    Ok(())
                };

                unsafe {
                    let _ = capture_client.ReleaseBuffer(frames_available);
                }

                if write_res.is_err() {
                    running.store(false, Ordering::SeqCst);
                    break;
                }
            }
        }

        unsafe {
            let _ = audio_client.Stop();
            let _ = CloseHandle(event_handle);
            CoUninitialize();
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
fn main() {
    if let Err(err) = win_capture::run() {
        let escaped = err.replace('\\', "\\\\").replace('"', "\\\"");
        println!("{{\"ok\":false,\"reason\":\"{escaped}\"}}");
        std::process::exit(1);
    }
}

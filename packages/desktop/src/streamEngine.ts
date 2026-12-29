import { spawn, execFile, type ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';
import os from 'os';

export interface NativeStreamEngineProbe {
  available: boolean;
  sidecarFound: boolean;
  ffmpegFound: boolean;
  ffplayFound: boolean;
  captureBackend: 'dxgi' | 'gdigrab' | 'x11grab' | 'avfoundation' | 'unknown';
  gpuEncoderHevc: string | null;
  gpuEncoderH264: string | null;
  localIp: string | null;
}

export interface NativeStreamHostOptions {
  target: string;
  codec: 'hevc' | 'h264';
  bitrateMbps: number;
  fps: number;
  monitor?: number;
}

export interface NativeStreamViewerOptions {
  listenPort: number;
  title?: string;
}

const TARGET_IPV4_PORT_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})$/;

/**
 * Security (CRIT-5): Native UDP stream host is strictly for direct LAN / private
 * overlay streaming (RFC1918, loopback, link-local, or Tailscale/CGNAT 100.64.0.0/10).
 * Reject arbitrary public internet IPs and hostnames to prevent silent exfiltration.
 */
export function isAllowedLanUdpTarget(target: string): boolean {
  const m = TARGET_IPV4_PORT_PATTERN.exec(target.trim());
  if (!m) return false;
  const o1 = Number(m[1]);
  const o2 = Number(m[2]);
  const o3 = Number(m[3]);
  const o4 = Number(m[4]);
  const port = Number(m[5]);
  if (o1 > 255 || o2 > 255 || o3 > 255 || o4 > 255) return false;
  if (port < 1024 || port > 65535) return false;
  // Security (CRIT-5): allow only loopback and RFC1918 private LAN addresses
  // (exclude shared ISP CGNAT 100.64.0.0/10 for unencrypted UDP MPEG-TS).
  if (o1 === 127) return true; // loopback
  if (o1 === 10) return true; // 10.0.0.0/8
  if (o1 === 172 && o2 >= 16 && o2 <= 31) return true; // 172.16.0.0/12
  if (o1 === 192 && o2 === 168) return true; // 192.168.0.0/16
  return false;
}

/**
 * Security (MED-16): Resolve an absolute executable path from trusted system
 * directories instead of invoking bare binary names through PATH/CWD.
 */
function resolveSystemBinary(name: 'ffmpeg' | 'ffplay'): string | null {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const searchDirs: string[] = [];
  if (process.resourcesPath) {
    searchDirs.push(join(process.resourcesPath, 'bin'));
  }
  if (process.platform === 'win32') {
    const programFiles = process.env.ProgramFiles;
    const localAppData = process.env.LOCALAPPDATA;
    if (programFiles) searchDirs.push(join(programFiles, 'ffmpeg', 'bin'));
    if (localAppData) searchDirs.push(join(localAppData, 'Microsoft', 'WinGet', 'Links'));
    const pathEntries = (process.env.PATH ?? '').split(';').filter((p) => p && !p.startsWith('.') && p !== '.');
    searchDirs.push(...pathEntries);
  } else {
    searchDirs.push('/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', '/snap/bin');
  }
  for (const dir of searchDirs) {
    if (!dir) continue;
    const candidate = join(dir, exe);
    try {
      if (existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return null;
}

let activeHostProc: ChildProcess | null = null;
let activeViewerProc: ChildProcess | null = null;

function findSidecarBinary(): string | null {
  const exeName = process.platform === 'win32'
    ? 'balacopapo-stream-engine.exe'
    : 'balacopapo-stream-engine';
  const isElectron = Boolean((process.versions as Record<string, string | undefined>).electron);
  const packaged = isElectron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp;
  const candidates = packaged
    ? [join(process.resourcesPath ?? '', 'bin', exeName)]
    : [
        join(process.resourcesPath ?? '', 'bin', exeName),
        join(__dirname, '..', 'native', 'stream-engine', 'target', 'release', exeName),
        join(__dirname, '..', 'native', 'stream-engine', 'target', 'debug', exeName),
      ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  return null;
}

function detectLanIp(): string | null {
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family === 'IPv4' && !info.internal) {
        return info.address;
      }
    }
  }
  return null;
}

function execStdout(cmd: string, args: string[], timeoutMs = 4000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      resolve(String(stdout ?? ''));
    });
  });
}

export async function probeNativeStreamEngine(): Promise<NativeStreamEngineProbe> {
  const sidecar = findSidecarBinary();
  if (sidecar) {
    const out = await execStdout(sidecar, ['probe'], 5000);
    if (out) {
      try {
        const parsed = JSON.parse(out.trim()) as Partial<NativeStreamEngineProbe>;
        return {
          available: Boolean(parsed.available),
          sidecarFound: true,
          ffmpegFound: Boolean(parsed.ffmpegFound),
          ffplayFound: Boolean(parsed.ffplayFound),
          captureBackend: parsed.captureBackend ?? 'unknown',
          gpuEncoderHevc: parsed.gpuEncoderHevc ?? null,
          gpuEncoderH264: parsed.gpuEncoderH264 ?? null,
          localIp: parsed.localIp ?? detectLanIp(),
        };
      } catch {
        // Fall through to direct ffmpeg probe
      }
    }
  }

  const ffmpegBin = resolveSystemBinary('ffmpeg');
  const ffplayBin = resolveSystemBinary('ffplay');
  const [encodersOut, filtersOut, ffplayOut] = await Promise.all([
    ffmpegBin ? execStdout(ffmpegBin, ['-hide_banner', '-encoders']) : Promise.resolve(null),
    ffmpegBin ? execStdout(ffmpegBin, ['-hide_banner', '-filters']) : Promise.resolve(null),
    ffplayBin ? execStdout(ffplayBin, ['-version']) : Promise.resolve(null),
  ]);

  const ffmpegFound = encodersOut !== null;
  const encoders = encodersOut ?? '';
  const filters = filtersOut ?? '';

  const captureBackend: NativeStreamEngineProbe['captureBackend'] =
    process.platform === 'win32'
      ? (filters.includes('ddagrab') ? 'dxgi' : 'gdigrab')
      : process.platform === 'linux'
        ? 'x11grab'
        : 'avfoundation';

  const gpuEncoderHevc = ['hevc_nvenc', 'hevc_amf', 'hevc_qsv', 'hevc_vaapi'].find((e) => encoders.includes(e)) ?? null;
  const gpuEncoderH264 = ['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_vaapi'].find((e) => encoders.includes(e)) ?? null;

  return {
    available: ffmpegFound,
    sidecarFound: false,
    ffmpegFound,
    ffplayFound: ffplayOut !== null,
    captureBackend,
    gpuEncoderHevc,
    gpuEncoderH264,
    localIp: detectLanIp(),
  };
}

export async function startNativeStreamHost(
  opts: NativeStreamHostOptions,
): Promise<{ ok: boolean; encoder?: string; error?: string }> {
  if (!opts.target || !isAllowedLanUdpTarget(opts.target)) {
    return { ok: false, error: 'Invalid UDP target (only private/LAN IPv4:port in 1024-65535 is allowed)' };
  }

  stopNativeStreamHost();

  const bitrateMbps = Math.max(5, Math.min(100, Math.round(opts.bitrateMbps || 25)));
  const fps = Math.max(30, Math.min(240, Math.round(opts.fps || 60)));
  const monitor = Math.max(0, Math.min(8, Math.round(opts.monitor ?? 0)));
  const codec = opts.codec === 'h264' ? 'h264' : 'hevc';

  const sidecar = findSidecarBinary();
  if (sidecar) {
    try {
      activeHostProc = spawn(
        sidecar,
        [
          'host',
          '--target', opts.target,
          '--codec', codec,
          '--bitrate-mbps', String(bitrateMbps),
          '--fps', String(fps),
          '--monitor', String(monitor),
        ],
        { stdio: 'ignore', windowsHide: true },
      );
      activeHostProc.on('exit', () => { activeHostProc = null; });
      return { ok: true, encoder: `sidecar:${codec}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const probe = await probeNativeStreamEngine();
  if (!probe.ffmpegFound) {
    return { ok: false, error: 'ffmpeg not found in PATH' };
  }

  const encoder = codec === 'hevc'
    ? (probe.gpuEncoderHevc ?? probe.gpuEncoderH264 ?? 'libx264')
    : (probe.gpuEncoderH264 ?? 'libx264');

  const bitrateStr = `${bitrateMbps}M`;
  const gop = String(fps * 2);
  const args: string[] = ['-hide_banner', '-loglevel', 'warning'];

  if (process.platform === 'win32' && probe.captureBackend === 'dxgi') {
    args.push(
      '-init_hw_device', 'd3d11va',
      '-filter_complex', `ddagrab=output_idx=${monitor}:framerate=${fps}:draw_mouse=1,hwdownload,format=bgra,format=yuv420p`,
    );
  } else if (process.platform === 'win32') {
    args.push('-f', 'gdigrab', '-framerate', String(fps), '-draw_mouse', '1', '-i', 'desktop', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-f', 'x11grab', '-framerate', String(fps), '-i', process.env.DISPLAY || ':0.0', '-pix_fmt', 'yuv420p');
  }

  args.push('-c:v', encoder);
  if (encoder.endsWith('_nvenc')) {
    args.push('-preset', 'p1', '-tune', 'ull', '-rc', 'cbr', '-zerolatency', '1', '-bf', '0', '-g', gop, '-b:v', bitrateStr, '-maxrate', bitrateStr, '-bufsize', bitrateStr);
  } else if (encoder.endsWith('_amf')) {
    args.push('-usage', 'ultralowlatency', '-rc', 'cbr', '-bf', '0', '-g', gop, '-b:v', bitrateStr, '-maxrate', bitrateStr, '-bufsize', bitrateStr);
  } else if (encoder.endsWith('_qsv')) {
    args.push('-preset', 'veryfast', '-low_power', '1', '-bf', '0', '-g', gop, '-b:v', bitrateStr, '-maxrate', bitrateStr, '-bufsize', bitrateStr);
  } else {
    args.push('-preset', 'ultrafast', '-tune', 'zerolatency', '-bf', '0', '-g', gop, '-b:v', bitrateStr, '-maxrate', bitrateStr, '-bufsize', bitrateStr);
  }

  args.push('-f', 'mpegts', `udp://${opts.target}?pkt_size=1316&buffer_size=4194304`);

  const ffmpegBin = resolveSystemBinary('ffmpeg');
  if (!ffmpegBin) {
    return { ok: false, error: 'ffmpeg not found' };
  }

  try {
    activeHostProc = spawn(ffmpegBin, args, { stdio: 'ignore', windowsHide: true });
    activeHostProc.on('exit', () => { activeHostProc = null; });
    return { ok: true, encoder };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function startNativeStreamViewer(
  opts: NativeStreamViewerOptions,
): Promise<{ ok: boolean; error?: string }> {
  const port = Math.max(1024, Math.min(65535, Math.round(opts.listenPort || 47998)));
  const title = (opts.title || 'Balacopapo Native GPU Stream').slice(0, 80);

  stopNativeStreamViewer();

  const sidecar = findSidecarBinary();
  if (sidecar) {
    try {
      activeViewerProc = spawn(
        sidecar,
        ['viewer', '--listen-port', String(port), '--title', title],
        { stdio: 'ignore', windowsHide: false },
      );
      activeViewerProc.on('exit', () => { activeViewerProc = null; });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  const ffplayBin = resolveSystemBinary('ffplay');
  const ffplayOk = ffplayBin !== null && (await execStdout(ffplayBin, ['-version'])) !== null;
  if (!ffplayOk || !ffplayBin) {
    return { ok: false, error: 'ffplay not found' };
  }

  try {
    activeViewerProc = spawn(
      ffplayBin,
      [
        '-hide_banner',
        '-loglevel', 'warning',
        '-window_title', title,
        '-fflags', 'nobuffer',
        '-flags', 'low_delay',
        '-framedrop',
        '-strict', 'experimental',
        '-vf', 'setpts=0',
        '-i', `udp://0.0.0.0:${port}?fifo_size=5000000&overrun_nonfatal=1`,
      ],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: false },
    );
    activeViewerProc.on('exit', () => { activeViewerProc = null; });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function stopNativeStreamHost(): void {
  if (activeHostProc) {
    try { activeHostProc.kill(); } catch { /* ignore */ }
    activeHostProc = null;
  }
}

export function stopNativeStreamViewer(): void {
  if (activeViewerProc) {
    try { activeViewerProc.kill(); } catch { /* ignore */ }
    activeViewerProc = null;
  }
}

export function stopAllNativeStreamEngine(): void {
  stopNativeStreamHost();
  stopNativeStreamViewer();
}

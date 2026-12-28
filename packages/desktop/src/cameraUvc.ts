import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';

export type CameraUvcFlicker = 'auto' | '50hz' | '60hz' | 'off';

export interface CameraUvcDeviceInfo {
  index: number;
  name: string;
  vidPid: string | null;
  supportsPowerLine: boolean;
  powerLineValue: number | null;
  supportsLowLightComp: boolean;
  lowLightComp: boolean | null;
  supportsAutoFocus: boolean;
  autoFocus: boolean | null;
}

export interface CameraUvcProbeResult {
  available: boolean;
  supported: boolean;
  platform: string;
  devices: CameraUvcDeviceInfo[];
}

export interface CameraUvcApplyOptions {
  deviceLabel?: string | null;
  flicker?: CameraUvcFlicker;
  lowLightCompensation?: boolean;
  autoFocus?: boolean;
}

export interface CameraUvcApplyResult {
  ok: boolean;
  available: boolean;
  supported: boolean;
  matched: number;
  appliedPowerLine: boolean;
  appliedLowLightComp: boolean;
  appliedAutoFocus: boolean;
  devices: string[];
}

export interface ResolveCameraUvcBinaryOptions {
  platform?: NodeJS.Platform;
  envPath?: string;
  resourcesPath?: string;
  cwd?: string;
  moduleDir?: string;
  existsSync?: (candidate: string) => boolean;
}

export function resolveCameraUvcBinary(opts: ResolveCameraUvcBinaryOptions = {}): string | null {
  const platform = opts.platform ?? process.platform;
  if (platform !== 'win32' && platform !== 'linux') {
    return null;
  }
  const exeName = platform === 'win32' ? 'balacopapo-camera-uvc.exe' : 'balacopapo-camera-uvc';
  const check = opts.existsSync ?? fs.existsSync;

  const isElectron = Boolean((process.versions as Record<string, string | undefined>).electron);
  const packaged = isElectron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp;
  const envOverride = (opts.envPath ?? (packaged ? '' : (process.env.BALACOPAPO_CAMERA_UVC_BIN ?? ''))).trim();
  if (envOverride && check(envOverride)) {
    return envOverride;
  }

  const candidates: string[] = [];
  const resPath = opts.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resPath) {
    candidates.push(path.join(resPath, 'bin', exeName));
  }

  if (!packaged) {
    const modDir = opts.moduleDir ?? __dirname;
    candidates.push(path.resolve(modDir, '..', '..', '..', 'clients', 'camera-uvc-helper', 'target', 'release', exeName));
    candidates.push(path.resolve(modDir, '..', '..', '..', 'clients', 'camera-uvc-helper', 'target', 'debug', exeName));

    const cwd = opts.cwd ?? process.cwd();
    candidates.push(path.resolve(cwd, 'clients', 'camera-uvc-helper', 'target', 'release', exeName));
    candidates.push(path.resolve(cwd, 'clients', 'camera-uvc-helper', 'target', 'debug', exeName));
    candidates.push(path.resolve(cwd, '..', '..', 'clients', 'camera-uvc-helper', 'target', 'release', exeName));
    candidates.push(path.resolve(cwd, '..', '..', 'clients', 'camera-uvc-helper', 'target', 'debug', exeName));
  }

  for (const candidate of candidates) {
    try {
      if (check(candidate)) return candidate;
    } catch {
      // ignore fs errors on restricted paths
    }
  }
  return null;
}

const VALID_FLICKER: ReadonlySet<string> = new Set(['auto', '50hz', '60hz', 'off']);

export function buildCameraUvcApplyArgs(opts: CameraUvcApplyOptions): string[] | null {
  const args: string[] = ['--apply'];
  let hasAction = false;

  if (typeof opts.deviceLabel === 'string') {
    const cleanLabel = opts.deviceLabel.replace(/[\r\n\0]/g, '').trim().slice(0, 180);
    if (cleanLabel.length > 0) {
      args.push('--device', cleanLabel);
    }
  }

  if (opts.flicker && VALID_FLICKER.has(opts.flicker)) {
    args.push('--flicker', opts.flicker);
    hasAction = true;
  }

  if (typeof opts.lowLightCompensation === 'boolean') {
    args.push('--low-light-comp', opts.lowLightCompensation ? 'on' : 'off');
    hasAction = true;
  }

  if (typeof opts.autoFocus === 'boolean') {
    args.push('--auto-focus', opts.autoFocus ? 'on' : 'off');
    hasAction = true;
  }

  return hasAction ? args : null;
}

let _helperQueue: Promise<unknown> = Promise.resolve();

function enqueueHelper<T>(fn: () => Promise<T>): Promise<T> {
  const next = _helperQueue.then(fn, fn);
  _helperQueue = next.catch(() => {});
  return next;
}

function runHelperJson(binPath: string, args: string[], timeoutMs = 3500): Promise<Record<string, unknown> | null> {
  return enqueueHelper(() => new Promise((resolve) => {
    execFile(
      binPath,
      args,
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 256 * 1024 },
      (err, stdout) => {
        if (err && !stdout) {
          resolve(null);
          return;
        }
        const line = String(stdout ?? '').trim().split(/\r?\n/).pop() ?? '';
        if (!line) {
          resolve(null);
          return;
        }
        try {
          const parsed: unknown = JSON.parse(line);
          resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null);
        } catch {
          resolve(null);
        }
      },
    );
  }));
}

export async function probeCameraUvc(binOverride?: string | null): Promise<CameraUvcProbeResult> {
  const bin = binOverride !== undefined ? binOverride : resolveCameraUvcBinary();
  if (!bin) {
    return {
      available: false,
      supported: false,
      platform: process.platform,
      devices: [],
    };
  }

  const raw = await runHelperJson(bin, ['--probe']);
  if (!raw || raw.ok !== true) {
    return {
      available: false,
      supported: false,
      platform: process.platform,
      devices: [],
    };
  }

  const rawDevices = Array.isArray(raw.devices) ? raw.devices : [];
  const devices: CameraUvcDeviceInfo[] = rawDevices
    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
    .map((d, idx) => ({
      index: typeof d.index === 'number' ? d.index : idx,
      name: typeof d.name === 'string' ? d.name : `Camera ${idx + 1}`,
      vidPid: typeof d.vidPid === 'string' ? d.vidPid : null,
      supportsPowerLine: d.supportsPowerLine === true,
      powerLineValue: typeof d.powerLineValue === 'number' ? d.powerLineValue : null,
      supportsLowLightComp: d.supportsLowLightComp === true,
      lowLightComp: typeof d.lowLightComp === 'boolean' ? d.lowLightComp : null,
      supportsAutoFocus: d.supportsAutoFocus === true,
      autoFocus: typeof d.autoFocus === 'boolean' ? d.autoFocus : null,
    }));

  return {
    available: true,
    supported: raw.supported === true,
    platform: typeof raw.platform === 'string' ? raw.platform : process.platform,
    devices,
  };
}

export async function applyCameraUvc(
  opts: CameraUvcApplyOptions,
  binOverride?: string | null,
): Promise<CameraUvcApplyResult> {
  const args = buildCameraUvcApplyArgs(opts);
  const bin = binOverride !== undefined ? binOverride : resolveCameraUvcBinary();
  if (!bin || !args) {
    return {
      ok: false,
      available: Boolean(bin),
      supported: false,
      matched: 0,
      appliedPowerLine: false,
      appliedLowLightComp: false,
      appliedAutoFocus: false,
      devices: [],
    };
  }

  const raw = await runHelperJson(bin, args);
  if (!raw || raw.ok !== true) {
    return {
      ok: false,
      available: true,
      supported: false,
      matched: 0,
      appliedPowerLine: false,
      appliedLowLightComp: false,
      appliedAutoFocus: false,
      devices: [],
    };
  }

  return {
    ok: true,
    available: true,
    supported: raw.supported === true,
    matched: typeof raw.matched === 'number' ? raw.matched : 0,
    appliedPowerLine: raw.appliedPowerLine === true,
    appliedLowLightComp: raw.appliedLowLightComp === true,
    appliedAutoFocus: raw.appliedAutoFocus === true,
    devices: Array.isArray(raw.devices)
      ? raw.devices.filter((n): n is string => typeof n === 'string')
      : [],
  };
}

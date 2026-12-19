import { describe, it, expect } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  GPU_CRASH_WINDOW_MS,
  buildRenderingInfo,
  defaultRenderingState,
  isGpuCrashReason,
  loadRenderingState,
  normalizeRenderingState,
  recordGpuCrash,
  resolveRenderingMode,
  saveRenderingState,
  withPreference,
} from './renderingMode';

describe('resolveRenderingMode', () => {
  it('defaults to hardware', () => {
    expect(resolveRenderingMode(defaultRenderingState(), {}, [])).toEqual({ software: false, reason: 'default' });
  });

  it('honours the user preference', () => {
    expect(resolveRenderingMode(withPreference('software'), {}, [])).toEqual({ software: true, reason: 'user' });
    expect(resolveRenderingMode(withPreference('hardware'), {}, [])).toEqual({ software: false, reason: 'user' });
  });

  it('lets CLI and env force software, and env=0 force hardware', () => {
    expect(resolveRenderingMode(withPreference('hardware'), {}, ['--software-rendering'])).toEqual({ software: true, reason: 'cli' });
    expect(resolveRenderingMode(withPreference('hardware'), { BALACOPAPO_SOFTWARE_RENDERING: '1' }, [])).toEqual({ software: true, reason: 'env' });
    expect(resolveRenderingMode(withPreference('software'), { BALACOPAPO_SOFTWARE_RENDERING: '0' }, [])).toEqual({ software: false, reason: 'env' });
  });

  it('uses the automatic fallback only in auto mode', () => {
    const auto = { ...defaultRenderingState(), autoSoftware: true };
    expect(resolveRenderingMode(auto, {}, [])).toEqual({ software: true, reason: 'gpu-crashes' });
    expect(resolveRenderingMode({ ...auto, preference: 'hardware' }, {}, []).software).toBe(false);
  });
});

describe('recordGpuCrash', () => {
  it('falls back to software after two crashes inside the window', () => {
    const first = recordGpuCrash(defaultRenderingState(), 1_000);
    expect(first.triggeredFallback).toBe(false);
    const second = recordGpuCrash(first.state, 2_000);
    expect(second.triggeredFallback).toBe(true);
    expect(second.state.autoSoftware).toBe(true);
    // Already switched: no repeated trigger.
    expect(recordGpuCrash(second.state, 3_000).triggeredFallback).toBe(false);
  });

  it('forgets crashes older than the window', () => {
    const first = recordGpuCrash(defaultRenderingState(), 1_000);
    const later = recordGpuCrash(first.state, 1_000 + GPU_CRASH_WINDOW_MS + 1);
    expect(later.triggeredFallback).toBe(false);
    expect(later.state.gpuCrashes).toHaveLength(1);
  });

  it('never overrides an explicit hardware choice', () => {
    let state = withPreference('hardware');
    for (let i = 0; i < 5; i++) state = recordGpuCrash(state, 1_000 + i).state;
    expect(state.autoSoftware).toBe(false);
  });

  it('counts only real faults', () => {
    expect(isGpuCrashReason('crashed')).toBe(true);
    expect(isGpuCrashReason('abnormal-exit')).toBe(true);
    expect(isGpuCrashReason('clean-exit')).toBe(false);
    expect(isGpuCrashReason('killed')).toBe(false);
    expect(isGpuCrashReason(undefined)).toBe(false);
  });
});

describe('buildRenderingInfo', () => {
  it('flags a pending restart when the next launch differs from the running one', () => {
    const state = withPreference('software');
    const info = buildRenderingInfo(state, { software: false, reason: 'default' }, {}, []);
    expect(info).toMatchObject({ active: 'hardware', next: 'software', restartRequired: true, preference: 'software' });
    const same = buildRenderingInfo(state, { software: true, reason: 'user' }, {}, []);
    expect(same.restartRequired).toBe(false);
  });

  it('reports automatic fallback', () => {
    const state = { ...defaultRenderingState(), autoSoftware: true };
    const info = buildRenderingInfo(state, { software: false, reason: 'default' }, {}, []);
    expect(info).toMatchObject({ autoFallback: true, next: 'software', restartRequired: true });
  });
});

describe('persistence', () => {
  it('round-trips and tolerates garbage', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rendering-'));
    const file = path.join(dir, 'nested', 'rendering-mode.json');
    expect(loadRenderingState(file)).toEqual(defaultRenderingState());
    saveRenderingState(file, withPreference('software'));
    expect(loadRenderingState(file).preference).toBe('software');
    fs.writeFileSync(file, '{not json');
    expect(loadRenderingState(file)).toEqual(defaultRenderingState());
    expect(normalizeRenderingState({ preference: 'nope', gpuCrashes: ['x', 5] })).toEqual({
      preference: 'auto',
      autoSoftware: false,
      gpuCrashes: [5],
    });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

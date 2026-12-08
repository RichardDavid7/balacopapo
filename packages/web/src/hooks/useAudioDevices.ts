import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { isAppSystemAudioSource } from '../utils/systemAudioSource';

/**
 * Permission state machine for audio device enumeration.
 *
 * - `unknown`: initial mount, before `permissions.query` resolves.
 * - `granted`: permission granted; both input + output lists populated.
 * - `prompt`:  permission not yet decided; lists empty until requestPermission().
 * - `denied`:  permission denied; lists empty.
 *
 * `permissions.query({ name: 'microphone' })` is the ONLY mount-time API call.
 * It is passive — does NOT light the mic indicator on any platform. We never
 * auto-fire `getUserMedia` to "unlock labels"; that requires an explicit user
 * gesture via `requestPermission()`.
 *
 * Note on output devices: there is no separate "speaker" permission. Browsers
 * gate output-device labels behind the same microphone permission. So a single
 * permission state covers both lists.
 */
export type AudioDevicesPermState = 'unknown' | 'granted' | 'prompt' | 'denied';

export interface UseAudioDevicesResult {
  permState: AudioDevicesPermState;
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
  inputLabels: Map<string, string>;
  outputLabels: Map<string, string>;
  /** Re-enumerate immediately. Safe to call any time after permission is granted. */
  refresh: () => void;
  /**
   * Explicit user gesture: fires `getUserMedia({audio:true})` to grant permission
   * and unlock device labels. Stops the stream immediately. Only call from a
   * click/keydown handler — calling this from an effect would defeat the privacy
   * model and flash the mic indicator.
   */
  requestPermission: () => Promise<void>;
}

function buildLabels(devices: MediaDeviceInfo[], kindLabel: string): Map<string, string> {
  const counts = new Map<string, number>();
  for (const d of devices) {
    if (d.label) counts.set(d.label, (counts.get(d.label) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  const labels = new Map<string, string>();
  devices.forEach((d, i) => {
    if (!d.label) {
      labels.set(d.deviceId, `${kindLabel} ${i + 1}`);
      return;
    }
    const total = counts.get(d.label) ?? 1;
    if (total <= 1) {
      labels.set(d.deviceId, d.label);
      return;
    }
    const used = (seen.get(d.label) ?? 0) + 1;
    seen.set(d.label, used);
    labels.set(d.deviceId, `${d.label} (${used})`);
  });
  return labels;
}

interface AudioDevicesCacheEntry {
  permState: AudioDevicesPermState;
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
}

// WeakMap keyed by `navigator.mediaDevices` so repeated visits to Voice Settings
// in the same session render cached devices synchronously without a "Checking
// access..." flash, while fresh test mocks always start cleanly in `'unknown'`.
const audioDevicesCache = new WeakMap<MediaDevices, AudioDevicesCacheEntry>();

function readDevicesCache(): AudioDevicesCacheEntry | undefined {
  return typeof navigator !== 'undefined' && navigator.mediaDevices
    ? audioDevicesCache.get(navigator.mediaDevices)
    : undefined;
}

function writeDevicesCache(patch: Partial<AudioDevicesCacheEntry>): void {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
  const prev = audioDevicesCache.get(navigator.mediaDevices) ?? {
    permState: 'unknown' as AudioDevicesPermState,
    inputs: [],
    outputs: [],
  };
  audioDevicesCache.set(navigator.mediaDevices, { ...prev, ...patch });
}

export function useAudioDevices(): UseAudioDevicesResult {
  const [permState, setPermState] = useState<AudioDevicesPermState>(() => readDevicesCache()?.permState ?? 'unknown');
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>(() => readDevicesCache()?.inputs ?? []);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>(() => readDevicesCache()?.outputs ?? []);
  const mountedRef = useRef(true);
  const enumerateGenRef = useRef(0);

  const enumerate = useCallback(async () => {
    const gen = ++enumerateGenRef.current;
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      if (gen !== enumerateGenRef.current || !mountedRef.current) return;
      const seenIn = new Set<string>();
      const seenOut = new Set<string>();
      const ins: MediaDeviceInfo[] = [];
      const outs: MediaDeviceInfo[] = [];
      for (const d of all) {
        // The share's own capture device is not a microphone to pick.
        if (isAppSystemAudioSource(d)) continue;
        if (d.kind === 'audioinput' && !seenIn.has(d.deviceId)) {
          seenIn.add(d.deviceId);
          ins.push(d);
        } else if (d.kind === 'audiooutput' && !seenOut.has(d.deviceId)) {
          seenOut.add(d.deviceId);
          outs.push(d);
        }
      }
      writeDevicesCache({ inputs: ins, outputs: outs });
      setInputs(ins);
      setOutputs(outs);
    } catch {
      if (gen === enumerateGenRef.current && mountedRef.current) {
        writeDevicesCache({ inputs: [], outputs: [] });
        setInputs([]);
        setOutputs([]);
      }
    }
  }, []);

  // Mount-time permission probe. Mirrors VideoSection.tsx:158-210.
  useEffect(() => {
    mountedRef.current = true;
    let cancelled = false;
    let status: PermissionStatus | null = null;
    let onChange: (() => void) | null = null;

    const apply = (state: PermissionState) => {
      if (cancelled || !mountedRef.current) return;
      const next: AudioDevicesPermState = state === 'granted' ? 'granted' : state === 'prompt' ? 'prompt' : 'denied';
      writeDevicesCache({ permState: next });
      setPermState(next);
    };

    const run = async () => {
      if (!navigator.permissions || typeof navigator.permissions.query !== 'function') {
        if (!cancelled && mountedRef.current) {
          writeDevicesCache({ permState: 'prompt' });
          setPermState('prompt');
        }
        return;
      }
      try {
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        const s = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        status = s;
        apply(s.state);
        onChange = () => apply(s.state);
        s.addEventListener('change', onChange);
      } catch {
        if (!cancelled && mountedRef.current) {
          writeDevicesCache({ permState: 'prompt' });
          setPermState('prompt');
        }
      }
    };

    run();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (status && onChange) {
        try { status.removeEventListener('change', onChange); } catch { /* best-effort */ }
      }
    };
  }, []);

  // Enumerate when permission grants; refresh on devicechange.
  useEffect(() => {
    if (permState !== 'granted') {
      setInputs([]);
      setOutputs([]);
      return;
    }
    enumerate();
    const onChange = () => { enumerate(); };
    navigator.mediaDevices.addEventListener('devicechange', onChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', onChange);
    };
  }, [permState, enumerate]);

  const inputLabels = useMemo(() => buildLabels(inputs, 'Microphone'), [inputs]);
  const outputLabels = useMemo(() => buildLabels(outputs, 'Speakers'), [outputs]);

  const requestPermission = useCallback(async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop());
      if (mountedRef.current) {
        writeDevicesCache({ permState: 'granted' });
        setPermState('granted');
        await enumerate();
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'NotAllowedError' && mountedRef.current) {
        writeDevicesCache({ permState: 'denied' });
        setPermState('denied');
      }
      throw err;
    }
  }, [enumerate]);

  return { permState, inputs, outputs, inputLabels, outputLabels, refresh: enumerate, requestPermission };
}

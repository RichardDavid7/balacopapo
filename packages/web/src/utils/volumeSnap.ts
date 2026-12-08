import { useCallback, useRef } from 'react';
import type React from 'react';

export const UNITY_VOLUME_SNAP_RADIUS = 4;

export interface SnapVolumeOptions {
  bypassSnap?: boolean;
  target?: number;
  radius?: number;
  min?: number;
  max?: number;
}

export function snapVolumeToUnity(
  rawValue: number,
  opts?: SnapVolumeOptions,
): number {
  const target = opts?.target ?? 100;
  const radius = opts?.radius ?? UNITY_VOLUME_SNAP_RADIUS;
  const min = opts?.min ?? 0;
  const max = opts?.max ?? Math.max(200, target + radius);

  if (!Number.isFinite(rawValue)) return target;

  const rounded = Math.max(min, Math.min(max, Math.round(rawValue)));
  if (!opts?.bypassSnap && Math.abs(rounded - target) <= radius) {
    return target;
  }
  return rounded;
}

export interface UseUnityVolumeSnapOptions {
  target?: number;
  radius?: number;
}

export function useUnityVolumeSnap(opts?: UseUnityVolumeSnapOptions) {
  const target = opts?.target ?? 100;
  const radius = opts?.radius ?? UNITY_VOLUME_SNAP_RADIUS;
  const keyboardStepRef = useRef(false);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (
      e.key === 'ArrowLeft'
      || e.key === 'ArrowRight'
      || e.key === 'ArrowUp'
      || e.key === 'ArrowDown'
    ) {
      keyboardStepRef.current = true;
    }
  }, []);

  const onPointerDown = useCallback(() => {
    keyboardStepRef.current = false;
  }, []);

  const snapChange = useCallback(
    (raw: number) => {
      const bypassSnap = keyboardStepRef.current;
      keyboardStepRef.current = false;
      return snapVolumeToUnity(raw, { bypassSnap, target, radius });
    },
    [target, radius],
  );

  return { snapChange, onKeyDown, onPointerDown };
}

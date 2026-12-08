import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  UNITY_VOLUME_SNAP_RADIUS,
  snapVolumeToUnity,
} from './volumeSnap';
import { VolumeSliderItem } from '../components/voice/voiceMenuItems';
import { useVoiceStore } from '../stores/voiceStore';

vi.mock('../audio/AudioManager', () => ({
  AudioManager: { getInstance: () => ({}) },
}));

vi.mock('../hooks/useWebSocket', () => ({
  wsSend: vi.fn(),
}));

describe('snapVolumeToUnity', () => {
  it('snaps values within 96..104 to 100 using default unity radius (4)', () => {
    expect(UNITY_VOLUME_SNAP_RADIUS).toBe(4);
    for (let v = 96; v <= 104; v += 1) {
      expect(snapVolumeToUnity(v)).toBe(100);
    }
  });

  it('passes values outside the snap zone freely (0, 95, 105, 200)', () => {
    expect(snapVolumeToUnity(0)).toBe(0);
    expect(snapVolumeToUnity(95)).toBe(95);
    expect(snapVolumeToUnity(105)).toBe(105);
    expect(snapVolumeToUnity(200)).toBe(200);
  });

  it('allows exact values inside the snap zone when bypassSnap is true', () => {
    expect(snapVolumeToUnity(99, { bypassSnap: true })).toBe(99);
    expect(snapVolumeToUnity(101, { bypassSnap: true })).toBe(101);
    expect(snapVolumeToUnity(96, { bypassSnap: true })).toBe(96);
    expect(snapVolumeToUnity(104, { bypassSnap: true })).toBe(104);
  });
});

describe('VolumeSliderItem unity snap and double-click reset', () => {
  beforeEach(() => {
    useVoiceStore.setState({
      participantVolumes: new Map(),
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('snaps pointer drags near 100%, allows arrow-key fine stepping, and resets on double-click', () => {
    render(React.createElement(VolumeSliderItem, { userId: 'user-1' }));

    const slider = screen.getByRole('slider') as HTMLInputElement;

    // Dragging to 98 or 103 snaps to 100
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '98' } });
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(100);

    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '103' } });
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(100);

    // Dragging outside the snap radius writes the exact value
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '110' } });
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(110);

    // Reset to 100, then press ArrowLeft + change to 99 -> bypasses snap
    fireEvent.doubleClick(slider);
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(100);

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    fireEvent.change(slider, { target: { value: '99' } });
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(99);

    // Move to 135, then double-click slider to reset to 100
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '135' } });
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(135);

    fireEvent.doubleClick(slider);
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(100);

    // Move to 135 again, then double-click the percentage label to reset to 100
    fireEvent.change(slider, { target: { value: '135' } });
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(135);

    fireEvent.doubleClick(screen.getByText('135%'));
    expect(useVoiceStore.getState().participantVolumes.get('user-1')).toBe(100);
  });
});

import { create } from 'zustand';
import { AudioManager } from '../audio/AudioManager';
import { useVoiceStore, isInVoiceRoom, type AudioMode } from './voiceStore';

export type BuiltInPresetKey = 'balanced' | 'gaming' | 'studio' | 'noisy';

export interface AudioPreset {
  id: string;
  name: string;
  builtIn?: boolean;
  builtInKey?: BuiltInPresetKey;
  // Input
  inputDeviceId?: string;
  inputDeviceLabel?: string | null;
  inputVolume: number;
  rnnoiseEnabled: boolean;
  echoCancellation: boolean;
  autoGainControl: boolean;
  voiceActivationEnabled: boolean;
  voiceActivationThreshold: number;
  audioMode: AudioMode;
  audioStereo: boolean;
  audioBitrateAuto: boolean;
  audioBitrate: number;
  // Output
  outputDeviceId?: string;
  outputDeviceLabel?: string | null;
  outputVolume: number;
  soundEffectVolume: number;
}

export const BUILTIN_AUDIO_PRESETS: readonly AudioPreset[] = [
  {
    id: 'builtin:balanced',
    name: 'Balanced',
    builtIn: true,
    builtInKey: 'balanced',
    inputVolume: 100,
    rnnoiseEnabled: true,
    echoCancellation: true,
    autoGainControl: true,
    voiceActivationEnabled: false,
    voiceActivationThreshold: 12,
    audioMode: 'voice',
    audioStereo: false,
    audioBitrateAuto: true,
    audioBitrate: 64,
    outputVolume: 100,
    soundEffectVolume: 100,
  },
  {
    id: 'builtin:gaming',
    name: 'Gaming',
    builtIn: true,
    builtInKey: 'gaming',
    inputVolume: 115,
    rnnoiseEnabled: true,
    echoCancellation: true,
    autoGainControl: true,
    voiceActivationEnabled: true,
    voiceActivationThreshold: 16,
    audioMode: 'voice',
    audioStereo: false,
    audioBitrateAuto: false,
    audioBitrate: 96,
    outputVolume: 110,
    soundEffectVolume: 80,
  },
  {
    id: 'builtin:studio',
    name: 'Studio & Music',
    builtIn: true,
    builtInKey: 'studio',
    inputVolume: 100,
    rnnoiseEnabled: false,
    echoCancellation: false,
    autoGainControl: false,
    voiceActivationEnabled: false,
    voiceActivationThreshold: 8,
    audioMode: 'music',
    audioStereo: true,
    audioBitrateAuto: false,
    audioBitrate: 256,
    outputVolume: 100,
    soundEffectVolume: 90,
  },
  {
    id: 'builtin:noisy',
    name: 'Noisy Room',
    builtIn: true,
    builtInKey: 'noisy',
    inputVolume: 95,
    rnnoiseEnabled: true,
    echoCancellation: true,
    autoGainControl: true,
    voiceActivationEnabled: true,
    voiceActivationThreshold: 28,
    audioMode: 'voice',
    audioStereo: false,
    audioBitrateAuto: true,
    audioBitrate: 64,
    outputVolume: 115,
    soundEffectVolume: 75,
  },
] as const;

const STORAGE_KEY = 'backspace_audio_presets_v1';
const ACTIVE_KEY = 'backspace_audio_preset_active_v1';
const HIDE_BUILTIN_KEY = 'backspace_audio_preset_hide_builtin_v1';

function loadCustomPresets(): AudioPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AudioPreset =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as AudioPreset).id === 'string' &&
        typeof (item as AudioPreset).name === 'string' &&
        typeof (item as AudioPreset).inputVolume === 'number' &&
        typeof (item as AudioPreset).outputVolume === 'number',
    );
  } catch {
    return [];
  }
}

function saveCustomPresets(presets: AudioPreset[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // ignore storage quota errors
  }
}

function loadActivePresetId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

function saveActivePresetId(id: string | null) {
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id);
    else localStorage.removeItem(ACTIVE_KEY);
  } catch {
    // ignore
  }
}

function loadHideBuiltIn(): boolean {
  try {
    return localStorage.getItem(HIDE_BUILTIN_KEY) === '1';
  } catch {
    return false;
  }
}

function saveHideBuiltIn(hide: boolean) {
  try {
    localStorage.setItem(HIDE_BUILTIN_KEY, hide ? '1' : '0');
  } catch {
    // ignore
  }
}

interface AudioPresetState {
  customPresets: AudioPreset[];
  activePresetId: string | null;
  hideBuiltInPresets: boolean;
  setHideBuiltInPresets: (hide: boolean) => void;
  applyPreset: (preset: AudioPreset) => void;
  saveCurrentAsPreset: (name: string) => AudioPreset | null;
  overwriteCustomPreset: (id: string) => AudioPreset | null;
  deleteCustomPreset: (id: string) => void;
}

export const useAudioPresetStore = create<AudioPresetState>((set, get) => ({
  customPresets: loadCustomPresets(),
  activePresetId: loadActivePresetId(),
  hideBuiltInPresets: loadHideBuiltIn(),

  setHideBuiltInPresets: (hide) => {
    saveHideBuiltIn(hide);
    set({ hideBuiltInPresets: hide });
  },

  applyPreset: (preset) => {
    const vs = useVoiceStore.getState();
    const am = AudioManager.getInstance();

    if (preset.inputDeviceId) {
      vs.setInputDevice(preset.inputDeviceId, preset.inputDeviceLabel ?? null);
      if (am.hasActiveStream?.() || am.isMicLoopbackActive?.() || isInVoiceRoom(vs)) {
        am.setInputDevice(preset.inputDeviceId).catch(() => {});
      }
    }
    if (preset.outputDeviceId) {
      vs.setOutputDevice(preset.outputDeviceId, preset.outputDeviceLabel ?? null);
      am.setOutputDevice(preset.outputDeviceId).catch(() => {});
    }

    vs.setInputVolume(preset.inputVolume);
    vs.setOutputVolume(preset.outputVolume);
    vs.setSoundEffectVolume(preset.soundEffectVolume);
    vs.setRnnoiseEnabled(preset.rnnoiseEnabled);
    vs.setEchoCancellation(preset.echoCancellation);
    vs.setAutoGainControl(preset.autoGainControl);
    vs.setVoiceActivationEnabled(preset.voiceActivationEnabled);
    vs.setVoiceActivationThreshold(preset.voiceActivationThreshold);
    vs.setAudioMode(preset.audioMode);
    vs.setAudioStereo(preset.audioStereo);
    vs.setAudioBitrateAuto(preset.audioBitrateAuto);
    vs.setAudioBitrate(preset.audioBitrate);

    saveActivePresetId(preset.id);
    set({ activePresetId: preset.id });
  },

  saveCurrentAsPreset: (rawName) => {
    const name = rawName.trim().slice(0, 32);
    if (!name) return null;
    const vs = useVoiceStore.getState();
    const preset: AudioPreset = {
      id: `custom:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`,
      name,
      builtIn: false,
      inputDeviceId: vs.inputDeviceId,
      inputDeviceLabel: vs.inputDeviceLabel,
      inputVolume: vs.inputVolume,
      rnnoiseEnabled: vs.rnnoiseEnabled,
      echoCancellation: vs.echoCancellation,
      autoGainControl: vs.autoGainControl,
      voiceActivationEnabled: vs.voiceActivationEnabled,
      voiceActivationThreshold: vs.voiceActivationThreshold,
      audioMode: vs.audioMode,
      audioStereo: vs.audioStereo,
      audioBitrateAuto: vs.audioBitrateAuto,
      audioBitrate: vs.audioBitrate,
      outputDeviceId: vs.outputDeviceId,
      outputDeviceLabel: vs.outputDeviceLabel,
      outputVolume: vs.outputVolume,
      soundEffectVolume: vs.soundEffectVolume,
    };
    const next = [...get().customPresets, preset];
    saveCustomPresets(next);
    saveActivePresetId(preset.id);
    set({ customPresets: next, activePresetId: preset.id });
    return preset;
  },

  overwriteCustomPreset: (id) => {
    const existing = get().customPresets.find((p) => p.id === id);
    if (!existing) return null;
    const vs = useVoiceStore.getState();
    const updated: AudioPreset = {
      ...existing,
      inputDeviceId: vs.inputDeviceId,
      inputDeviceLabel: vs.inputDeviceLabel,
      inputVolume: vs.inputVolume,
      rnnoiseEnabled: vs.rnnoiseEnabled,
      echoCancellation: vs.echoCancellation,
      autoGainControl: vs.autoGainControl,
      voiceActivationEnabled: vs.voiceActivationEnabled,
      voiceActivationThreshold: vs.voiceActivationThreshold,
      audioMode: vs.audioMode,
      audioStereo: vs.audioStereo,
      audioBitrateAuto: vs.audioBitrateAuto,
      audioBitrate: vs.audioBitrate,
      outputDeviceId: vs.outputDeviceId,
      outputDeviceLabel: vs.outputDeviceLabel,
      outputVolume: vs.outputVolume,
      soundEffectVolume: vs.soundEffectVolume,
    };
    const next = get().customPresets.map((p) => (p.id === id ? updated : p));
    saveCustomPresets(next);
    saveActivePresetId(updated.id);
    set({ customPresets: next, activePresetId: updated.id });
    return updated;
  },

  deleteCustomPreset: (id) => {
    const next = get().customPresets.filter((p) => p.id !== id);
    const active = get().activePresetId === id ? null : get().activePresetId;
    saveCustomPresets(next);
    saveActivePresetId(active);
    set({ customPresets: next, activePresetId: active });
  },
}));

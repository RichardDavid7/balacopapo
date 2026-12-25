import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVoiceStore, isInVoiceRoom } from '../../../stores/voiceStore';
import { AudioManager } from '../../../audio/AudioManager';
import { useAudioDevices } from '../../../hooks/useAudioDevices';
import { Toggle } from '../../ui/Toggle';
import { SectionShell, DropdownItem } from './_shared/SettingsPickerPrimitives';

const VOLUME_SNAP_MIN = 96;
const VOLUME_SNAP_MAX = 104;
const ARROW_STEP_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

function snapVolumeTo100(value: number, bypass: boolean): number {
  return !bypass && value >= VOLUME_SNAP_MIN && value <= VOLUME_SNAP_MAX ? 100 : value;
}

function filterSelectableDevices(devices: MediaDeviceInfo[]): MediaDeviceInfo[] {
  return devices.filter((d) => {
    if (d.deviceId === 'default') return false;
    if (d.deviceId === 'communications' && d.groupId) {
      const hasConcreteSibling = devices.some(
        (other) =>
          other.deviceId !== 'default'
          && other.deviceId !== 'communications'
          && other.groupId === d.groupId,
      );
      if (hasConcreteSibling) return false;
    }
    return true;
  });
}

export function AudioInputSection() {
  const { t } = useTranslation(['settings', 'common']);
  const inputDeviceId = useVoiceStore((s) => s.inputDeviceId);
  const setInputDevice = useVoiceStore((s) => s.setInputDevice);
  const inputVolume = useVoiceStore((s) => s.inputVolume);
  const setInputVolume = useVoiceStore((s) => s.setInputVolume);
  const voiceActivationEnabled = useVoiceStore((s) => s.voiceActivationEnabled);
  const setVoiceActivationEnabled = useVoiceStore((s) => s.setVoiceActivationEnabled);
  const voiceActivationThreshold = useVoiceStore((s) => s.voiceActivationThreshold);
  const setVoiceActivationThreshold = useVoiceStore((s) => s.setVoiceActivationThreshold);
  const rnnoiseEnabled = useVoiceStore((s) => s.rnnoiseEnabled);
  const setRnnoiseEnabled = useVoiceStore((s) => s.setRnnoiseEnabled);
  const echoCancellation = useVoiceStore((s) => s.echoCancellation);
  const setEchoCancellation = useVoiceStore((s) => s.setEchoCancellation);
  const autoGainControl = useVoiceStore((s) => s.autoGainControl);
  const setAutoGainControl = useVoiceStore((s) => s.setAutoGainControl);
  const audioMode = useVoiceStore((s) => s.audioMode);
  const audioStereo = useVoiceStore((s) => s.audioStereo);
  const { permState, inputs, inputLabels, requestPermission } = useAudioDevices();

  const [listOpen, setListOpen] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [activeUpstreamId, setActiveUpstreamId] = useState<string | null>(null);
  const [isTestingMic, setIsTestingMic] = useState(() => AudioManager.getInstance().isMicLoopbackActive());
  const [micTestBusy, setMicTestBusy] = useState(false);
  // Bumped whenever AudioManager's AudioContext transitions to 'running'.
  // Used as a dep on effects that need to re-run once the context exists —
  // the user may open Settings before joining voice (no AudioContext yet),
  // then join voice and expect the meter / resolved-default hint to come
  // alive without reopening the panel.
  const [audioCtxGen, setAudioCtxGen] = useState(0);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const animFrameRef = useRef<number>(0);
  const volumeSnapBypassRef = useRef(false);

  // Click-outside-to-close. iOS Safari does not synthesize `mousedown` from
  // touch reliably, so we listen for `touchstart` alongside `mousedown` to
  // make the popover dismissable with a single tap on touch devices.
  useEffect(() => {
    if (!listOpen) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setListOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [listOpen]);

  // Listen for AudioContext resume events so dependent effects re-trigger
  // when the context first becomes available (e.g. user joins voice after
  // opening Settings). onResumed fires on every 'running' state transition;
  // we only need an opaque generation bump to re-run downstream effects.
  useEffect(() => {
    if (permState !== 'granted') return;
    const am = AudioManager.getInstance();
    const unsubscribeResumed = am.onResumed(() => setAudioCtxGen((g) => g + 1));
    const unsubscribeInput = am.onInputStreamChanged?.(() => setAudioCtxGen((g) => g + 1));
    return () => {
      unsubscribeResumed();
      unsubscribeInput?.();
    };
  }, [permState]);

  // Live mic-level meter. Reuses AudioManager's analyser node, which is part
  // of the canonical pipeline — no extra getUserMedia required once the user
  // is in voice. Re-runs on `audioCtxGen` bumps so the meter activates after
  // the AudioContext appears mid-session.
  useEffect(() => {
    if (permState !== 'granted') return;
    let stopped = false;
    const am = AudioManager.getInstance();
    const ctx = am.getContext();
    if (!ctx) return; // nothing to measure until the user joins voice or hits Test
    const analyser = am.getAnalyserNode();
    analyser.fftSize = 256;
    const data = new Uint8Array(analyser.frequencyBinCount);
    let lastSampleAt = 0;
    let lastQuantized = -1;
    const tick = (now: number) => {
      if (stopped) return;
      if (now - lastSampleAt >= 50) {
        lastSampleAt = now;
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i]!;
        const avg = sum / data.length;
        const quantized = avg < 1.5 ? 0 : Math.round(Math.min(avg / 128, 1) * 40) / 40;
        if (quantized !== lastQuantized) {
          lastQuantized = quantized;
          setMicLevel(quantized);
        }
      }
      animFrameRef.current = requestAnimationFrame(tick);
    };
    animFrameRef.current = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [permState, audioCtxGen]);

  // Track the resolved upstream deviceId for the "Currently using: X" hint.
  // Re-runs on `audioCtxGen` because the resolved-default ID is only known
  // after AudioManager has actually opened a stream.
  useEffect(() => {
    if (permState !== 'granted') return;
    const am = AudioManager.getInstance();
    const id = am.getCurrentInputDeviceId();
    setActiveUpstreamId(id === 'default' ? null : id);
  }, [permState, inputDeviceId, audioCtxGen]);

  // Ensure local mic loopback always stops when leaving Voice settings.
  useEffect(() => {
    return () => {
      AudioManager.getInstance().stopMicLoopback();
    };
  }, []);

  if (permState === 'unknown') {
    return (
      <SectionShell title={t('voice.input.title')}>
        <div className="text-sm text-txt-tertiary">{t('voice.input.checkingAccess')}</div>
      </SectionShell>
    );
  }

  if (permState === 'denied') {
    return (
      <SectionShell title={t('voice.input.title')}>
        <div className="space-y-2">
          <div className="text-sm text-txt-primary">⚠ {t('voice.input.accessDenied.title')}</div>
          <div className="text-xs text-txt-tertiary">
            {t('voice.input.accessDenied.description')}
          </div>
          <button
            onClick={() => { requestPermission().catch(() => {}); }}
            className="text-xs px-3 py-1.5 rounded-md bg-surface-base hover:bg-interactive-hover text-txt-secondary transition-colors"
          >
            {t('voice.input.accessDenied.retry')}
          </button>
        </div>
      </SectionShell>
    );
  }

  if (permState === 'prompt') {
    return (
      <SectionShell title={t('voice.input.title')}>
        <div className="space-y-3">
          <div className="text-xs text-txt-tertiary">
            {t('voice.input.permissionPrompt.description')}
          </div>
          <button
            onClick={() => { requestPermission().catch(() => {}); }}
            className="text-[13px] px-3 py-2 rounded-md bg-accent-primary hover:bg-accent-primary-hover text-white font-medium transition-colors"
          >
            {t('voice.input.permissionPrompt.enable')}
          </button>
        </div>
      </SectionShell>
    );
  }

  // permState === 'granted'
  const systemDefaultLabel = t('voice.input.device.systemDefault');
  const selectedLabel = inputDeviceId === 'default'
    ? systemDefaultLabel
    : inputLabels.get(inputDeviceId) ?? systemDefaultLabel;
  const resolvedHint = inputDeviceId === 'default' && activeUpstreamId
    ? inputLabels.get(activeUpstreamId)
    : null;

  const handleSelect = (id: string) => {
    const rawLabel = id === 'default' ? null : (inputs.find((d) => d.deviceId === id)?.label ?? null);
    setInputDevice(id, rawLabel);
    const am = AudioManager.getInstance();
    if (am.hasActiveStream?.() || am.isMicLoopbackActive?.() || isInVoiceRoom(useVoiceStore.getState())) {
      am.setInputDevice(id).catch(() => {});
    }
    setListOpen(false);
  };

  const selectableInputs = filterSelectableDevices(inputs);

  const micBars = 20;
  const activeBars = Math.round(micLevel * micBars * (inputVolume / 100));

  return (
    <SectionShell title={t('voice.input.title')}>
      <div className="space-y-3">
        <div ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setListOpen((v) => !v)}
            className="w-full px-3 py-2 flex items-center justify-between rounded-md bg-surface-base hover:bg-interactive-hover transition-colors"
          >
            <span className="text-[13px] text-txt-primary truncate text-left">{selectedLabel}</span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"
              className={`text-txt-tertiary flex-shrink-0 ml-2 transition-transform ${listOpen ? 'rotate-90' : ''}`}>
              <path d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z" />
            </svg>
          </button>
          {listOpen && (
            <div className="mt-1 rounded-md bg-surface-base border border-border-hard py-1 max-h-64 overflow-y-auto">
              <DropdownItem label={systemDefaultLabel} active={inputDeviceId === 'default'} onClick={() => handleSelect('default')} />
              {selectableInputs.map((d) => (
                <DropdownItem
                  key={d.deviceId}
                  label={inputLabels.get(d.deviceId) ?? d.deviceId}
                  active={inputDeviceId === d.deviceId}
                  onClick={() => handleSelect(d.deviceId)}
                />
              ))}
            </div>
          )}
        </div>
        {resolvedHint && (
          <div className="text-xs text-txt-tertiary -mt-1">{t('voice.input.device.currentlyUsing', { label: resolvedHint })}</div>
        )}
        {inputs.length === 0 && (
          <div className="text-xs text-txt-tertiary">{t('voice.input.device.none')}</div>
        )}

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <div className="text-[13px] font-medium text-txt-primary">{t('voice.input.volume.label')}</div>
            <div className="text-xs text-txt-tertiary tabular-nums">{t('common:units.percent', { value: inputVolume })}</div>
          </div>
          <div className="relative flex items-center">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute left-1/2 -translate-x-1/2 w-[2px] h-2.5 rounded-full bg-txt-tertiary/40"
            />
            <input
              type="range"
              min={0}
              max={200}
              value={inputVolume}
              onPointerDown={() => { volumeSnapBypassRef.current = false; }}
              onKeyDown={(e) => {
                if (ARROW_STEP_KEYS.has(e.key)) {
                  volumeSnapBypassRef.current = true;
                }
              }}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const bypass = volumeSnapBypassRef.current;
                volumeSnapBypassRef.current = false;
                setInputVolume(snapVolumeTo100(raw, bypass));
              }}
              onDoubleClick={() => setInputVolume(100)}
              className="relative z-10 w-full h-1.5 rounded-full appearance-none cursor-pointer bg-surface-base [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md"
              style={{
                background: `linear-gradient(to right, rgb(var(--accent-primary)) 0%, rgb(var(--accent-primary)) ${inputVolume / 2}%, rgb(var(--interactive-muted)) ${inputVolume / 2}%, rgb(var(--interactive-muted)) 100%)`,
              }}
            />
          </div>
          <div className="relative flex items-center gap-[3px] mt-2">
            {Array.from({ length: micBars }).map((_, i) => (
              <div
                key={i}
                className={`flex-1 h-[6px] rounded-[1px] transition-colors duration-75 ${
                  i < activeBars
                    ? (voiceActivationEnabled && ((i + 1) / micBars) * 100 < voiceActivationThreshold
                        ? 'bg-accent-amber/70'
                        : 'bg-status-online')
                    : 'bg-interactive-muted'
                }`}
              />
            ))}
            {voiceActivationEnabled && (
              <span
                aria-hidden="true"
                style={{ left: `${voiceActivationThreshold}%` }}
                className="pointer-events-none absolute -top-1 -bottom-1 w-[2px] -translate-x-1/2 rounded-full bg-accent-primary shadow"
              />
            )}
          </div>
          <div className="mt-3 pt-2.5 border-t border-white/[0.04] space-y-2.5">
            {audioMode === 'music' ? (
              <p className="text-xs text-accent-amber">{t('voice.opus.bypassNoticeMusic')}</p>
            ) : audioStereo ? (
              <p className="text-xs text-accent-amber">{t('voice.opus.bypassNoticeStereo')}</p>
            ) : null}
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-txt-primary">{t('voice.processing.noiseSuppression.label')}</div>
                <div className="text-xs text-txt-tertiary">{t('voice.processing.noiseSuppression.description')}</div>
              </div>
              <Toggle
                enabled={rnnoiseEnabled}
                onChange={setRnnoiseEnabled}
                ariaLabel={t('voice.processing.noiseSuppression.label')}
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.04]">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-txt-primary">{t('voice.processing.echoCancellation.label')}</div>
                <div className="text-xs text-txt-tertiary">{t('voice.processing.echoCancellation.description')}</div>
              </div>
              <Toggle
                enabled={echoCancellation}
                onChange={setEchoCancellation}
                ariaLabel={t('voice.processing.echoCancellation.label')}
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.04]">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-txt-primary">{t('voice.processing.autoGain.label')}</div>
                <div className="text-xs text-txt-tertiary">{t('voice.processing.autoGain.description')}</div>
              </div>
              <Toggle
                enabled={autoGainControl}
                onChange={setAutoGainControl}
                ariaLabel={t('voice.processing.autoGain.label')}
              />
            </div>
            <div className="flex items-center justify-between gap-3 pt-2 border-t border-white/[0.04]">
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-txt-primary">{t('voice.input.gate.label')}</div>
                <div className="text-xs text-txt-tertiary">{t('voice.input.gate.description')}</div>
              </div>
              <Toggle
                enabled={voiceActivationEnabled}
                onChange={setVoiceActivationEnabled}
                ariaLabel={t('voice.input.gate.label')}
              />
            </div>
            {voiceActivationEnabled && (
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={voiceActivationThreshold}
                  onChange={(e) => setVoiceActivationThreshold(Number(e.target.value))}
                  aria-label={t('voice.input.gate.threshold')}
                  className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer bg-surface-base [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md"
                  style={{
                    background: `linear-gradient(to right, rgb(var(--accent-primary)) 0%, rgb(var(--accent-primary)) ${voiceActivationThreshold}%, rgb(var(--interactive-muted)) ${voiceActivationThreshold}%, rgb(var(--interactive-muted)) 100%)`,
                  }}
                />
                <span className="text-xs text-txt-tertiary tabular-nums w-9 text-right">
                  {t('common:units.percent', { value: voiceActivationThreshold })}
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 mt-2">
            <div className="text-xs text-txt-tertiary">
              {isTestingMic ? t('voice.input.test.activeHint') : t('voice.input.meter.hint')}
            </div>
            <button
              type="button"
              disabled={micTestBusy}
              onClick={async () => {
                const am = AudioManager.getInstance();
                if (isTestingMic) {
                  am.stopMicLoopback();
                  setIsTestingMic(false);
                  return;
                }
                setMicTestBusy(true);
                try {
                  await am.startMicLoopback(inputDeviceId);
                  setIsTestingMic(true);
                  setAudioCtxGen((g) => g + 1);
                } catch {
                  setIsTestingMic(false);
                } finally {
                  setMicTestBusy(false);
                }
              }}
              className={`flex-shrink-0 text-xs px-3 py-1.5 rounded-md font-medium transition-colors disabled:opacity-50 ${
                isTestingMic
                  ? 'bg-accent-rose/20 text-accent-rose hover:bg-accent-rose/30'
                  : 'bg-surface-base hover:bg-interactive-hover text-txt-primary'
              }`}
            >
              {isTestingMic ? t('voice.input.test.stop') : t('voice.input.test.start')}
            </button>
          </div>
        </div>
      </div>
    </SectionShell>
  );
}

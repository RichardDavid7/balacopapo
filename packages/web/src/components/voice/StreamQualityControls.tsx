import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useVoiceStore } from '../../stores/voiceStore';
import type { ScreenShareConfig, ScreenShareAudioState } from '../../stores/voiceStore';
import { useP2PStore } from '../../stores/p2pStore';
import { useP2PScreenShareStore, type StreamEngineMode } from '../../stores/p2pScreenShareStore';
import { useUIStore } from '../../stores/uiStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';
import { buildScreenShareOptions, effectiveScreenShareConfig } from '../../utils/screenShare';
import { DEFAULT_STREAMING_LIMITS } from '../../stores/settingsStore';
import { useStreamHostLimits } from '../../utils/streamHostLimits';
import { hostOf } from '../../utils/identity';
import { Toggle } from '../ui/Toggle';
import { isElectron } from '../../platform/platform';
import { RESOLUTION_LABELS } from '@backspace/shared/src/constants';
import i18n from '../../i18n';
import { formatters } from '../../i18n/formatters';
import { SYSTEM_AUDIO_NOTE_I18N_KEYS, systemAudioNote, useOwnAudioInSystemAudio } from '../../utils/systemAudioNote';
import { formatCodecLabel } from '../../utils/streamCodecNegotiation';

/**
 * The stream quality controls (resolution, frame rate, content mode, codec,
 * bitrate, system audio) bound to voiceStore.screenShareConfig.
 *
 * Shared by the two places a user tunes a stream: ScreenShareSetup before it
 * starts, and ScreenShareSettingsPopover while it is live. Presentation-only:
 * the pills show the effective config (`effectiveScreenShareConfig`, the saved
 * choice fitted to the limits of the instance hosting the call, see
 * `utils/streamHostLimits.ts`), and only a click saves. The limits never write
 * into the saved config, so a strict host does not lower it for later streams.
 */

const MODES: { value: ScreenShareConfig['mode']; labelKey: 'voice:streamSettings.mode.gaming' | 'voice:streamSettings.mode.text' }[] = [
  { value: 'gaming', labelKey: 'voice:streamSettings.mode.gaming' },
  { value: 'text', labelKey: 'voice:streamSettings.mode.text' },
];

const CODEC_OPTIONS = [
  { value: 'auto' as const, labelKey: 'voice:streamSettings.codecOption.auto' as const },
  { value: 'h265' as const, labelKey: 'voice:streamSettings.codecOption.h265' as const },
  { value: 'h264' as const, labelKey: 'voice:streamSettings.codecOption.h264' as const },
  { value: 'vp9' as const, labelKey: 'voice:streamSettings.codecOption.vp9' as const },
  { value: 'av1' as const, labelKey: 'voice:streamSettings.codecOption.av1' as const },
];

/** Whole Mbps when the value is round, otherwise one decimal; the number goes through the locale. */
export function formatBitrate(bps: number): string {
  const mbps = bps % 1_000_000 === 0 ? bps / 1_000_000 : Math.round(bps / 100_000) / 10;
  return i18n.t('common:units.mbps', { value: formatters.formatNumber(mbps) });
}

export function formatDegradation(pref: RTCDegradationPreference): string {
  switch (pref) {
    case 'maintain-resolution': return i18n.t('voice:streamSettings.degradation.maintainResolution');
    case 'maintain-framerate': return i18n.t('voice:streamSettings.degradation.maintainFramerate');
    case 'balanced': return i18n.t('voice:streamSettings.degradation.balanced');
    default: return pref;
  }
}

export function formatKbps(kbps: number): string {
  if (kbps >= 1000) {
    const mbps = kbps % 1000 === 0 ? kbps / 1000 : Math.round(kbps / 100) / 10;
    return i18n.t('common:units.mbps', { value: formatters.formatNumber(mbps) });
  }
  return i18n.t('common:units.kbps', { value: formatters.formatNumber(kbps) });
}

/**
 * "Limits set by <host>" under the Stream Settings title, when the call is
 * hosted by an instance other than home. Nothing at home, and nothing when
 * the host is unknown (a relayed DM token), where the defaults apply.
 */
export function StreamHostSubtitle({ className = '' }: { className?: string }) {
  const { t } = useTranslation(['voice']);
  const { origin } = useStreamHostLimits();
  if (!origin) return null;
  return (
    <div className={`text-[11px] text-txt-tertiary break-all ${className}`}>
      {t('voice:streamSettings.hostLimits', { host: hostOf(origin) })}
    </div>
  );
}

/** "4 Mbps · balanced" — the computed outcome of the current config. */
export function StreamSummary({ className = '' }: { className?: string }) {
  const { t } = useTranslation(['voice', 'common']);
  const config = useVoiceStore((s) => s.screenShareConfig);
  const result = buildScreenShareOptions(config);
  return (
    <span className={`text-[12px] text-txt-tertiary ${className}`}>
      {t('voice:streamSettings.summary', {
        bitrate: formatBitrate(result.publish.videoEncoding.maxBitrate),
        degradation: formatDegradation(result.overdrive.degradationPreference),
      })}
    </span>
  );
}

/**
 * What the System Audio switch shows and allows.
 *
 * Before a share it is the preference, read when the capture is taken. While
 * a share is live it is what the share sends (`screenShareAudio`): the
 * preference can be on while nothing goes out (a browser capture without
 * audio), and a switch reading "on" there would be claiming audio viewers do
 * not get. Turning it off always works; turning it on is offered only where
 * `syncScreenShareAudio` can act on it.
 */
export function systemAudioSwitch(
  isScreenSharing: boolean,
  liveAudio: ScreenShareAudioState | null,
  preference: boolean,
): { checked: boolean; disabled: boolean; cannotAddLive: boolean; adding: boolean } {
  const idle = { cannotAddLive: false, adding: false };
  if (!isScreenSharing || liveAudio === null) return { checked: preference, disabled: false, ...idle };
  switch (liveAudio) {
    case 'published': return { checked: true, disabled: false, ...idle };
    case 'acquiring': return { checked: true, disabled: true, cannotAddLive: false, adding: true };
    case 'held':
    case 'acquirable': return { checked: false, disabled: false, ...idle };
    case 'unavailable': return { checked: false, disabled: true, cannotAddLive: true, adding: false };
  }
}

const pillBase = 'px-2.5 py-1.5 rounded-full text-[13px] font-medium transition-colors cursor-pointer select-none text-center';
const pillSelected = 'bg-accent-primary text-white';
const pillUnselected = 'bg-surface-elevated text-txt-secondary hover:bg-interactive-hover';

export function StreamQualityControls(props: { showAudioScope?: boolean } = {}) {
  void props.showAudioScope;
  const { t } = useTranslation(['voice', 'common']);
  const config = useVoiceStore((s) => s.screenShareConfig);
  const setConfig = useVoiceStore((s) => s.setScreenShareConfig);
  const autoResolvedCodec = useVoiceStore((s) => s.autoResolvedCodec);
  const autoCodecHwAccelerated = useVoiceStore((s) => s.autoCodecHwAccelerated);
  const { origin: hostOrigin, limits } = useStreamHostLimits();
  const electronPlatform = isElectron() ? window.backspace?.platform : null;
  const isScreenSharing = useVoiceStore((s) => s.isScreenSharing);
  const liveAudio = useVoiceStore((s) => s.screenShareAudio);
  const streamPointerOverlayEnabled = useVoiceStore((s) => s.streamPointerOverlayEnabled);
  const setStreamPointerOverlayEnabled = useVoiceStore((s) => s.setStreamPointerOverlayEnabled);
  const p2pGlobalEnabled = useP2PStore((s) => s.enabled);
  const streamEngineMode = useP2PScreenShareStore((s) => s.streamEngineMode);
  const setStreamEngineMode = useP2PScreenShareStore((s) => s.setStreamEngineMode);
  const nativeCodec = useP2PScreenShareStore((s) => s.nativeCodec);
  const setNativeCodec = useP2PScreenShareStore((s) => s.setNativeCodec);
  const nativeBitrateMbps = useP2PScreenShareStore((s) => s.nativeBitrateMbps);
  const setNativeBitrateMbps = useP2PScreenShareStore((s) => s.setNativeBitrateMbps);
  const nativeTargetAddress = useP2PScreenShareStore((s) => s.nativeTargetAddress);
  const setNativeTargetAddress = useP2PScreenShareStore((s) => s.setNativeTargetAddress);
  const nativeListenPort = useP2PScreenShareStore((s) => s.nativeListenPort);
  const setNativeListenPort = useP2PScreenShareStore((s) => s.setNativeListenPort);
  const nativeHostRunning = useP2PScreenShareStore((s) => s.nativeHostRunning);
  const setNativeHostRunning = useP2PScreenShareStore((s) => s.setNativeHostRunning);
  const nativeViewerRunning = useP2PScreenShareStore((s) => s.nativeViewerRunning);
  const setNativeViewerRunning = useP2PScreenShareStore((s) => s.setNativeViewerRunning);
  const nativeProbe = useP2PScreenShareStore((s) => s.nativeProbe);
  const setNativeProbe = useP2PScreenShareStore((s) => s.setNativeProbe);
  const addToast = useUIStore((s) => s.addToast);
  const [nativeBusy, setNativeBusy] = useState(false);

  useEffect(() => {
    if (streamEngineMode !== 'native_gpu') return;
    if (!window.backspace?.probeNativeStreamEngine) return;
    let cancelled = false;
    void window.backspace.probeNativeStreamEngine().then((res) => {
      if (!cancelled && res) setNativeProbe(res);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [streamEngineMode, setNativeProbe]);
  const audioSwitch = systemAudioSwitch(isScreenSharing, liveAudio, config.shareAudio);
  const ownAudio = useOwnAudioInSystemAudio();
  const audioNote = systemAudioNote(electronPlatform ?? null, ownAudio, audioSwitch.checked);

  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const channelPerms = useSpaceStore((s) => (currentVoiceChannelId ? s.channelPermissions.get(currentVoiceChannelId) : undefined));
  const canCustomBitrateAndNative =
    !currentVoiceChannelId
    || channelPerms === undefined
    || hasPermissionBit(channelPerms, PermissionBits.CUSTOM_STREAM_BITRATE);

  // Unknown limits (not yet fetched, or a host that cannot be asked) show the
  // same defaults the stream itself falls back to.
  const baseHostLimits = limits ?? DEFAULT_STREAMING_LIMITS;
  const hostLimits = canCustomBitrateAndNative
    ? baseHostLimits
    : {
        ...baseHostLimits,
        allowCustomBitrate: false,
        allowedResolutions: baseHostLimits.allowedResolutions.filter((r) => r !== 'native'),
      };
  const effective = effectiveScreenShareConfig(config, hostLimits);

  const RESOLUTIONS = hostLimits.allowedResolutions.map((r) => ({
    value: r as ScreenShareConfig['height'],
    label: RESOLUTION_LABELS[r as keyof typeof RESOLUTION_LABELS] ?? `${r}p`,
  }));
  const FRAME_RATES = hostLimits.allowedFramerates.map((f) => ({
    value: f as ScreenShareConfig['fps'],
    label: `${f}`,
  }));

  const result = buildScreenShareOptions(config);
  // What Auto resolves to right now, in kbps; also the slider's starting point when switching to Custom
  const autoKbps = Math.round(result.publish.videoEncoding.maxBitrate / 1000);

  return (
    <div className="flex flex-col gap-3">
      {/* Resolution */}
      <div>
        <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider mb-1.5">
          {t('voice:streamSettings.resolution')}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {RESOLUTIONS.map((r) => (
            <button
              key={String(r.value)}
              onClick={() => setConfig({ height: r.value })}
              aria-pressed={effective.height === r.value}
              className={`${pillBase} ${effective.height === r.value ? pillSelected : pillUnselected}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* Frame Rate */}
      <div>
        <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider mb-1.5">
          {t('voice:streamSettings.frameRate')}
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {FRAME_RATES.map((f) => (
            <button
              key={f.value}
              onClick={() => setConfig({ fps: f.value })}
              aria-pressed={effective.fps === f.value}
              className={`${pillBase} ${effective.fps === f.value ? pillSelected : pillUnselected}`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Content Mode */}
      <div>
        <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider mb-1.5">
          {t('voice:streamSettings.contentMode')}
        </div>
        <div className="flex gap-1.5">
          {MODES.map((m) => (
            <button
              key={m.value}
              onClick={() => setConfig({ mode: m.value })}
              aria-pressed={config.mode === m.value}
              className={`${pillBase} ${config.mode === m.value ? pillSelected : pillUnselected}`}
            >
              {t(m.labelKey)}
            </button>
          ))}
        </div>
      </div>

      {/* Codec */}
      <div>
        <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider mb-1.5">
          {t('voice:streamSettings.codec')}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {CODEC_OPTIONS.map((c) => {
            const isSelected = config.codec === c.value;
            return (
              <button
                key={c.value}
                onClick={() => setConfig({ codec: c.value })}
                aria-pressed={isSelected}
                className={`${pillBase} ${isSelected ? pillSelected : pillUnselected}`}
              >
                {t(c.labelKey)}
              </button>
            );
          })}
        </div>
        {config.codec === 'auto' && (
          <div className="text-[10px] text-txt-tertiary mt-1.5 leading-snug">
            {t(
              autoCodecHwAccelerated
                ? 'voice:streamSettings.codecAutoActiveHw'
                : 'voice:streamSettings.codecAutoActiveSw',
              { codec: formatCodecLabel(autoResolvedCodec) },
            )}
          </div>
        )}
      </div>

      {/* Bitrate — Auto | Custom pills like every other row; the slider only exists in Custom */}
      <div>
        <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider mb-1.5">
          {t('voice:streamSettings.bitrate')}
        </div>
        {hostLimits.allowCustomBitrate ? (
          <>
            <div className="flex gap-1.5">
              <button
                onClick={() => setConfig({ customBitrateKbps: null })}
                aria-pressed={effective.customBitrateKbps == null}
                className={`${pillBase} ${effective.customBitrateKbps == null ? pillSelected : pillUnselected}`}
              >
                {t('voice:streamSettings.auto')}
              </button>
              <button
                onClick={() => {
                  // Start the slider where Auto currently sits so switching changes nothing yet
                  if (effective.customBitrateKbps == null) setConfig({ customBitrateKbps: autoKbps });
                }}
                aria-pressed={effective.customBitrateKbps != null}
                className={`${pillBase} ${effective.customBitrateKbps != null ? pillSelected : pillUnselected}`}
              >
                {t('voice:streamSettings.custom')}
              </button>
            </div>
            {effective.customBitrateKbps != null && (
              <div className="flex items-center gap-2 mt-2">
                <input
                  type="range"
                  min={hostLimits.minBitrateKbps}
                  max={hostLimits.maxBitrateKbps}
                  step={hostLimits.bitrateStepKbps}
                  value={effective.customBitrateKbps}
                  onChange={(e) => setConfig({ customBitrateKbps: Number(e.target.value) })}
                  className="flex-1 min-w-0 h-1.5 accent-accent-primary cursor-pointer appearance-none bg-interactive-muted rounded-full
                    [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:h-3.5
                    [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md
                    [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:border-0
                    [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:rounded-full
                    [&::-moz-range-thumb]:bg-white [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:cursor-pointer"
                />
                <span className="text-[12px] font-medium text-txt-primary min-w-[64px] flex-shrink-0 text-right">
                  {formatKbps(effective.customBitrateKbps)}
                </span>
              </div>
            )}
          </>
        ) : (
          <div>
            <div className="text-[12px] text-txt-secondary font-medium">
              {formatKbps(autoKbps)}
            </div>
            <div className="text-[10px] text-txt-tertiary mt-0.5">
              {hostOrigin
                ? t('voice:streamSettings.customBitrateDisabledByHost', { host: hostOf(hostOrigin) })
                : t('voice:streamSettings.customBitrateDisabled')}
            </div>
          </div>
        )}
      </div>

      {/* System Audio */}
      <div>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1 pt-1">
            <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider">
              {t('voice:streamSettings.systemAudio')}
            </div>
            {audioSwitch.cannotAddLive && (
              <div className="text-[10px] text-txt-tertiary mt-0.5">
                {t('voice:streamSettings.systemAudioLiveUnavailable')}
              </div>
            )}
            {audioSwitch.adding && (
              <div className="text-[10px] text-txt-tertiary mt-0.5" role="status">
                {t('voice:streamSettings.systemAudioAdding')}
              </div>
            )}
            {audioNote && !audioSwitch.adding && (
              <div
                className={`text-[10px] mt-0.5 ${audioNote.tone === 'warning' ? 'text-accent-amber/80' : 'text-txt-tertiary'}`}
              >
                {t(SYSTEM_AUDIO_NOTE_I18N_KEYS[audioNote.key])}
              </div>
            )}
          </div>
          <Toggle
            enabled={audioSwitch.checked}
            disabled={audioSwitch.disabled}
            onChange={(enabled) => setConfig({ shareAudio: enabled })}
            ariaLabel={t('voice:streamSettings.systemAudio')}
          />
        </div>

        {/* Stream audio bitrate & channels (stereo default, 5.1 / 7.1 surround) */}
        {audioSwitch.checked && (
          <div className="mt-2.5 pt-2.5 border-t border-white/[0.04] space-y-2.5">
            <div>
              <div className="text-[10px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">
                {t('voice:streamSettings.streamAudioBitrate.label')}
              </div>
              <div className="flex flex-wrap gap-1">
                {([null, 96, 128, 192, 256, 320, 384, 512] as const).map((kbps) => {
                  const active = (config.streamAudioBitrateKbps ?? null) === kbps;
                  return (
                    <button
                      key={String(kbps)}
                      type="button"
                      onClick={() => setConfig({ streamAudioBitrateKbps: kbps })}
                      aria-pressed={active}
                      className={`px-2 py-1 rounded text-[11px] font-medium tabular-nums transition-colors ${
                        active
                          ? 'bg-accent-primary text-white'
                          : 'bg-surface-base text-txt-secondary hover:text-txt-primary'
                      }`}
                    >
                      {kbps === null
                        ? t('voice:streamSettings.streamAudioBitrate.auto')
                        : formatKbps(kbps)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-[10px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">
                {t('voice:streamSettings.streamAudioChannels.label')}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['stereo', '5.1', '7.1'] as const).map((ch) => {
                  const normalizedCurrent =
                    config.streamAudioChannels === 'multichannel'
                      ? '5.1'
                      : (config.streamAudioChannels ?? 'stereo');
                  const active = normalizedCurrent === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setConfig({ streamAudioChannels: ch })}
                      aria-pressed={active}
                      className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                        active
                          ? 'bg-accent-primary text-white'
                          : 'bg-surface-base text-txt-secondary hover:text-txt-primary'
                      }`}
                    >
                      {ch === 'stereo'
                        ? t('voice:streamSettings.streamAudioChannels.stereo')
                        : ch === '5.1'
                          ? t('voice:streamSettings.streamAudioChannels.surround51')
                          : t('voice:streamSettings.streamAudioChannels.surround71')}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Point-on-screen overlay toggle (so players of games like CS2 can disable overlays) */}
      <div className="pt-2 border-t border-white/[0.04] flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider">
            {t('voice:streamSettings.pointerOverlay.label')}
          </div>
          <div className="text-[10px] text-txt-tertiary mt-0.5">
            {t('voice:streamSettings.pointerOverlay.hint')}
          </div>
        </div>
        <Toggle
          enabled={streamPointerOverlayEnabled}
          onChange={setStreamPointerOverlayEnabled}
          ariaLabel={t('voice:streamSettings.pointerOverlay.label')}
        />
      </div>

      {/* Streaming Engine Selector: Standard (LiveKit) | WebRTC P2P | Native GPU Engine (outside Electron) */}
      <div className="pt-2 border-t border-white/[0.04] space-y-2">
        <div>
          <div className="text-[11px] text-txt-tertiary font-semibold uppercase tracking-wider">
            {t('voice:streamSettings.engine.label')}
          </div>
          <div className="text-[10px] text-txt-tertiary mt-0.5">
            {t('voice:streamSettings.engine.hint')}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1">
          {([
            { id: 'standard' as StreamEngineMode, labelKey: 'voice:streamSettings.engine.standard' as const, disabled: false },
            { id: 'p2p_webrtc' as StreamEngineMode, labelKey: 'voice:streamSettings.engine.p2pWebrtc' as const, disabled: !p2pGlobalEnabled },
            { id: 'native_gpu' as StreamEngineMode, labelKey: 'voice:streamSettings.engine.nativeGpu' as const, disabled: false },
          ]).map((opt) => {
            const active = streamEngineMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={opt.disabled}
                onClick={() => setStreamEngineMode(opt.id)}
                className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors text-center disabled:opacity-40 ${
                  active
                    ? 'bg-accent-primary/20 border-accent-primary text-accent-primary'
                    : 'bg-surface-elevated/60 border-white/[0.06] text-txt-secondary hover:text-txt-primary hover:bg-interactive-hover'
                }`}
              >
                {t(opt.labelKey)}
              </button>
            );
          })}
        </div>

        {streamEngineMode === 'native_gpu' && (
          <div className="p-2.5 rounded-lg bg-surface-elevated/60 border border-white/[0.06] space-y-2.5">
            {!window.backspace?.probeNativeStreamEngine ? (
              <div className="text-[11px] text-txt-tertiary leading-snug">
                {t('voice:streamSettings.engine.desktopRequired')}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className={`px-1.5 py-0.5 rounded font-semibold ${
                    nativeProbe?.available
                      ? 'bg-accent-mint/15 text-accent-mint border border-accent-mint/30'
                      : 'bg-accent-amber/15 text-accent-amber border border-accent-amber/30'
                  }`}>
                    {nativeProbe?.available
                      ? `${nativeProbe.captureBackend.toUpperCase()} • ${(nativeCodec === 'hevc' ? nativeProbe.gpuEncoderHevc : nativeProbe.gpuEncoderH264) ?? nativeProbe.gpuEncoderH264 ?? 'CPU'}`
                      : t('voice:streamSettings.engine.ffmpegMissing')}
                  </span>
                  {nativeProbe?.localIp && (
                    <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-txt-secondary font-mono">
                      {`${nativeProbe.localIp}:${nativeListenPort}`}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-txt-tertiary mb-1">{t('voice:streamSettings.engine.codecLabel')}</div>
                    <div className="grid grid-cols-2 gap-1">
                      {(['hevc', 'h264'] as const).map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setNativeCodec(c)}
                          className={`py-1 rounded text-[11px] font-semibold border transition-colors ${
                            nativeCodec === c
                              ? 'bg-accent-primary/20 border-accent-primary text-accent-primary'
                              : 'bg-surface-base/60 border-white/[0.06] text-txt-secondary hover:text-txt-primary'
                          }`}
                        >
                          {/* i18n-check: allow-literal codec acronym */}
                          {c === 'hevc' ? 'H.265' : 'H.264'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-txt-tertiary mb-1">{t('voice:streamSettings.engine.bitrateLabel')}</div>
                    <div className="grid grid-cols-4 gap-1">
                      {[15, 25, 35, 50].map((mbps) => (
                        <button
                          key={mbps}
                          type="button"
                          onClick={() => setNativeBitrateMbps(mbps)}
                          className={`py-1 rounded text-[10px] font-semibold border transition-colors ${
                            nativeBitrateMbps === mbps
                              ? 'bg-accent-primary/20 border-accent-primary text-accent-primary'
                              : 'bg-surface-base/60 border-white/[0.06] text-txt-secondary hover:text-txt-primary'
                          }`}
                        >
                          {/* i18n-check: allow-literal Mbps unit shorthand */}
                          {`${mbps}M`}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Host UDP target + Start/Stop */}
                <div className="space-y-1">
                  <div className="text-[10px] text-txt-tertiary">{t('voice:streamSettings.engine.hostTargetLabel')}</div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={nativeTargetAddress}
                      onChange={(e) => setNativeTargetAddress(e.target.value)}
                      placeholder={t('voice:streamSettings.engine.hostTargetPlaceholder')}
                      className="flex-1 min-w-0 px-2 py-1 rounded bg-surface-base border border-white/[0.08] text-xs text-txt-primary font-mono focus:outline-none focus:border-accent-primary"
                    />
                    <button
                      type="button"
                      disabled={nativeBusy || (!nativeHostRunning && !nativeTargetAddress.trim())}
                      onClick={async () => {
                        setNativeBusy(true);
                        try {
                          if (nativeHostRunning) {
                            await window.backspace?.stopNativeStreamEngine?.('host');
                            setNativeHostRunning(false);
                          } else {
                            const res = await window.backspace?.startNativeStreamHost?.({
                              target: nativeTargetAddress.trim(),
                              codec: nativeCodec,
                              bitrateMbps: nativeBitrateMbps,
                              fps: config.fps,
                            });
                            if (res?.ok) {
                              setNativeHostRunning(true);
                              addToast(t('voice:streamSettings.engine.hostStarted', { encoder: res.encoder ?? nativeCodec }), 'info', 3000);
                            } else {
                              addToast(res?.error || t('voice:streamSettings.engine.startFailed'), 'warning', 4000);
                            }
                          }
                        } finally {
                          setNativeBusy(false);
                        }
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-semibold shrink-0 transition-colors disabled:opacity-40 ${
                        nativeHostRunning
                          ? 'bg-accent-rose text-white hover:bg-accent-rose/85'
                          : 'bg-accent-primary text-white hover:bg-accent-primary/85'
                      }`}
                    >
                      {t(nativeHostRunning ? 'voice:streamSettings.engine.stopHost' : 'voice:streamSettings.engine.startHost')}
                    </button>
                  </div>
                </div>

                {/* Viewer UDP listen port + Open Native Player */}
                <div className="space-y-1">
                  <div className="text-[10px] text-txt-tertiary">{t('voice:streamSettings.engine.viewerPortLabel')}</div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1024}
                      max={65535}
                      value={nativeListenPort}
                      onChange={(e) => setNativeListenPort(Number(e.target.value) || 47998)}
                      className="w-24 px-2 py-1 rounded bg-surface-base border border-white/[0.08] text-xs text-txt-primary font-mono focus:outline-none focus:border-accent-primary"
                    />
                    <button
                      type="button"
                      disabled={nativeBusy}
                      onClick={async () => {
                        setNativeBusy(true);
                        try {
                          if (nativeViewerRunning) {
                            await window.backspace?.stopNativeStreamEngine?.('viewer');
                            setNativeViewerRunning(false);
                          } else {
                            const res = await window.backspace?.startNativeStreamViewer?.({
                              listenPort: nativeListenPort,
                            });
                            if (res?.ok) {
                              setNativeViewerRunning(true);
                              addToast(t('voice:streamSettings.engine.viewerStarted', { port: nativeListenPort }), 'info', 3000);
                            } else {
                              addToast(res?.error || t('voice:streamSettings.engine.startFailed'), 'warning', 4000);
                            }
                          }
                        } finally {
                          setNativeBusy(false);
                        }
                      }}
                      className={`flex-1 px-2.5 py-1 rounded text-[11px] font-semibold transition-colors disabled:opacity-40 ${
                        nativeViewerRunning
                          ? 'bg-accent-rose text-white hover:bg-accent-rose/85'
                          : 'bg-accent-mint/20 border border-accent-mint/40 text-accent-mint hover:bg-accent-mint/30'
                      }`}
                    >
                      {t(nativeViewerRunning ? 'voice:streamSettings.engine.stopViewer' : 'voice:streamSettings.engine.startViewer')}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

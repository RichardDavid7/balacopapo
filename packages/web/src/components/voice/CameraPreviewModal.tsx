import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useVoiceStore } from '../../stores/voiceStore';
import {
  getCameraCaptureSpec,
  scheduleCameraFlickerReapply,
  type CameraFlickerFrequency,
  type CameraQualityPreset,
} from '../../utils/screenShare';
import { handleCameraAction } from '../../utils/voiceActions';
import { Toggle } from '../ui/Toggle';

interface CameraPreviewModalProps {
  open?: boolean;
  onClose?: () => void;
}

const QUALITY_OPTIONS: readonly CameraQualityPreset[] = ['720p30', '1080p30', '720p60', '1080p60'];
const FLICKER_OPTIONS: readonly CameraFlickerFrequency[] = ['auto', '50hz', '60hz', 'off'];

export function CameraPreviewModal({ open: openProp, onClose: onCloseProp }: CameraPreviewModalProps = {}) {
  const { t } = useTranslation(['voice', 'common']);
  const storeOpen = useVoiceStore((s) => s.cameraPreviewOpen);
  const setStoreOpen = useVoiceStore((s) => s.setCameraPreviewOpen);
  const open = openProp ?? storeOpen;
  const onClose = onCloseProp ?? (() => setStoreOpen(false));
  const cameraDeviceId = useVoiceStore((s) => s.cameraDeviceId);
  const setCameraDeviceId = useVoiceStore((s) => s.setCameraDeviceId);
  const mirrorLocalCamera = useVoiceStore((s) => s.mirrorLocalCamera);
  const setMirrorLocalCamera = useVoiceStore((s) => s.setMirrorLocalCamera);
  const cameraQuality = useVoiceStore((s) => s.cameraQuality);
  const setCameraQuality = useVoiceStore((s) => s.setCameraQuality);
  const cameraFlickerFrequency = useVoiceStore((s) => s.cameraFlickerFrequency);
  const setCameraFlickerFrequency = useVoiceStore((s) => s.setCameraFlickerFrequency);
  const cameraLowLightCompensation = useVoiceStore((s) => s.cameraLowLightCompensation);
  const setCameraLowLightCompensation = useVoiceStore((s) => s.setCameraLowLightCompensation);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const flickerCleanupRef = useRef<(() => void) | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [nativeUvcActive, setNativeUvcActive] = useState(false);
  const [actualCaps, setActualCaps] = useState<{ maxHeight: number | null; maxFps: number | null; width: number | null; height: number | null; fps: number | null }>({
    maxHeight: null,
    maxFps: null,
    width: null,
    height: null,
    fps: null,
  });

  const stopPreviewStream = () => {
    flickerCleanupRef.current?.();
    flickerCleanupRef.current = null;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopPreviewStream();
      return;
    }

    let cancelled = false;
    setError('');

    const startPreview = async () => {
      stopPreviewStream();
      const spec = getCameraCaptureSpec(cameraQuality, cameraFlickerFrequency);
      const videoConstraint: MediaTrackConstraints = {
        width: { ideal: spec.resolution.width },
        height: { ideal: spec.resolution.height },
        frameRate: { ideal: spec.encoding.maxFramerate },
        ...(cameraDeviceId ? { deviceId: { ideal: cameraDeviceId } } : {}),
      };

      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: cameraDeviceId ? { deviceId: { ideal: cameraDeviceId } } : true,
            audio: false,
          });
        } catch (fallbackErr) {
          if (!cancelled) {
            setError(fallbackErr instanceof Error ? fallbackErr.message : t('voice:cameraPreview.unavailable'));
          }
          return;
        }
      }

      if (cancelled) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }

      streamRef.current = stream;
      const vTrack = stream.getVideoTracks()[0];
      const uvcState = useVoiceStore.getState();
      flickerCleanupRef.current?.();
      flickerCleanupRef.current = scheduleCameraFlickerReapply(vTrack, uvcState.cameraFlickerFrequency, {
        lowLightCompensation: uvcState.cameraLowLightCompensation,
        deviceLabel: vTrack?.label ?? null,
        onResult: (res) => {
          if (!cancelled) {
            setNativeUvcActive(res.nativeAvailable && (res.appliedPowerLine || res.appliedLowLightComp));
          }
        },
      });
      if (vTrack && !cancelled) {
        const caps = typeof vTrack.getCapabilities === 'function' ? vTrack.getCapabilities() : null;
        const st = typeof vTrack.getSettings === 'function' ? vTrack.getSettings() : null;
        setActualCaps({
          maxHeight: typeof caps?.height?.max === 'number' ? caps.height.max : null,
          maxFps: typeof caps?.frameRate?.max === 'number' ? caps.frameRate.max : null,
          width: typeof st?.width === 'number' ? Math.round(st.width) : null,
          height: typeof st?.height === 'number' ? Math.round(st.height) : null,
          fps: typeof st?.frameRate === 'number' ? Math.round(st.frameRate) : null,
        });
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      try {
        const list = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled) {
          setDevices(list.filter((d) => d.kind === 'videoinput'));
        }
      } catch {
        /* ignore */
      }
    };

    void startPreview();
    return () => {
      cancelled = true;
      stopPreviewStream();
    };
    // Hardware UVC flicker & low-light lock are applied live in the effect below
    // without tearing down and reopening getUserMedia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, cameraDeviceId, cameraQuality, t]);

  useEffect(() => {
    if (!open) return;
    const vTrack = streamRef.current?.getVideoTracks()[0];
    if (!vTrack || vTrack.readyState !== 'live') return;
    let cancelled = false;
    flickerCleanupRef.current?.();
    const stopReapply = scheduleCameraFlickerReapply(vTrack, cameraFlickerFrequency, {
      lowLightCompensation: cameraLowLightCompensation,
      deviceLabel: vTrack.label || null,
      onResult: (res) => {
        if (!cancelled) {
          setNativeUvcActive(res.nativeAvailable && (res.appliedPowerLine || res.appliedLowLightComp));
        }
      },
    });
    flickerCleanupRef.current = stopReapply;
    return () => {
      cancelled = true;
      stopReapply();
      if (flickerCleanupRef.current === stopReapply) {
        flickerCleanupRef.current = null;
      }
    };
  }, [open, cameraFlickerFrequency, cameraLowLightCompensation]);

  if (!open) return null;

  const handleConfirm = async () => {
    setStarting(true);
    // Release preview camera BEFORE LiveKit acquires it (prevents exclusive lock on Windows)
    stopPreviewStream();
    try {
      await handleCameraAction();
      onClose();
    } finally {
      setStarting(false);
    }
  };

  const handleCancel = () => {
    stopPreviewStream();
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[9995] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60" onClick={handleCancel} />
      <div className="relative w-full max-w-md glass-modal rounded-xl p-4 space-y-4 border border-white/[0.08]">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-txt-primary">{t('voice:cameraPreview.title')}</h3>
          <button
            type="button"
            onClick={handleCancel}
            aria-label={t('common:actions.close')}
            className="text-txt-tertiary hover:text-txt-primary px-1.5 py-0.5 rounded"
          >
            ×
          </button>
        </div>

        {/* Live local webcam preview */}
        <div className="relative aspect-video w-full rounded-lg overflow-hidden bg-black border border-white/[0.06] flex items-center justify-center">
          {error ? (
            <div className="px-4 text-center text-xs text-accent-rose">{error}</div>
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${mirrorLocalCamera ? 'scale-x-[-1]' : ''}`}
            />
          )}
        </div>

        {/* Device selector */}
        {devices.length > 0 && (
          <div className="space-y-1">
            <label htmlFor="camera-preview-device" className="block text-[11px] font-medium text-txt-secondary">
              {t('voice:cameraPreview.deviceLabel')}
            </label>
            <select
              id="camera-preview-device"
              value={cameraDeviceId ?? ''}
              onChange={(e) => setCameraDeviceId(e.target.value || null)}
              className="input-standard w-full appearance-none text-xs"
            >
              <option value="">{t('voice:cameraPreview.defaultDevice')}</option>
              {devices.map((dev, idx) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.label || t('voice:cameraPreview.cameraFallback', { index: idx + 1 })}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Quality preset (respects real camera capabilities) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-medium text-txt-secondary">{t('voice:cameraPreview.qualityLabel')}</div>
            {actualCaps.width && actualCaps.height && (
              <span className="text-[10px] font-mono text-txt-tertiary">
                {/* i18n-check: allow-literal resolution/fps readout */}
                {`${actualCaps.width}×${actualCaps.height}${actualCaps.fps ? ` • ${actualCaps.fps}fps` : ''}`}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {QUALITY_OPTIONS.map((q) => {
              const qSpec = getCameraCaptureSpec(q, cameraFlickerFrequency);
              const reqHeight = qSpec.resolution.height;
              const reqFps = qSpec.encoding.maxFramerate;
              const unsupported =
                (actualCaps.maxHeight !== null && reqHeight > actualCaps.maxHeight + 16)
                || (actualCaps.maxFps !== null && reqFps > actualCaps.maxFps + 2);
              return (
                <button
                  key={q}
                  type="button"
                  disabled={unsupported}
                  onClick={() => setCameraQuality(q)}
                  className={`py-1.5 rounded-md text-xs font-medium border transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
                    cameraQuality === q
                      ? 'bg-accent-primary text-white border-accent-primary'
                      : 'bg-surface-base text-txt-secondary border-border-soft hover:text-txt-primary'
                  }`}
                >
                  {t(`voice:cameraPreview.qualities.${q}`)}
                </button>
              );
            })}
          </div>
        </div>

        {/* Anti-flicker (power-line frequency) */}
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-medium text-txt-secondary">{t('voice:cameraPreview.flickerLabel')}</div>
            {nativeUvcActive && (
              <span className="px-1.5 py-0.5 rounded bg-accent-mint/15 text-accent-mint text-[10px] font-semibold">
                {t('voice:cameraPreview.uvcActiveBadge')}
              </span>
            )}
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {FLICKER_OPTIONS.map((freq) => (
              <button
                key={freq}
                type="button"
                onClick={() => setCameraFlickerFrequency(freq)}
                className={`py-1.5 rounded-md text-xs font-medium border transition-colors ${
                  cameraFlickerFrequency === freq
                    ? 'bg-accent-primary text-white border-accent-primary'
                    : 'bg-surface-base text-txt-secondary border-border-soft hover:text-txt-primary'
                }`}
              >
                {t(`voice:cameraPreview.flicker.${freq}`)}
              </button>
            ))}
          </div>
        </div>

        {/* Constant FPS in low light (UVC AutoExposurePriority lock) */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-txt-primary">{t('voice:cameraPreview.constantFpsLabel')}</div>
            <div className="text-[11px] text-txt-tertiary">{t('voice:cameraPreview.constantFpsHint')}</div>
          </div>
          <Toggle
            enabled={!cameraLowLightCompensation}
            onChange={(keepConstantFps) => setCameraLowLightCompensation(!keepConstantFps)}
            ariaLabel={t('voice:cameraPreview.constantFpsLabel')}
          />
        </div>

        {/* Local mirror toggle */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs font-medium text-txt-primary">{t('voice:cameraPreview.mirrorLabel')}</div>
            <div className="text-[11px] text-txt-tertiary">{t('voice:cameraPreview.mirrorHint')}</div>
          </div>
          <Toggle
            enabled={mirrorLocalCamera}
            onChange={setMirrorLocalCamera}
            ariaLabel={t('voice:cameraPreview.mirrorLabel')}
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleCancel}
            className="px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.10] text-txt-secondary text-xs font-medium transition-colors"
          >
            {t('common:actions.cancel')}
          </button>
          <button
            type="button"
            disabled={starting || Boolean(error)}
            onClick={() => { void handleConfirm(); }}
            className="px-4 py-1.5 rounded-md bg-accent-primary hover:bg-accent-primary-hover text-white text-xs font-semibold transition-colors disabled:opacity-40"
          >
            {starting ? t('common:states.loading') : t('voice:cameraPreview.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

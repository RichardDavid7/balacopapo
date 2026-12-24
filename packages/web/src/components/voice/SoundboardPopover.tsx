import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { SoundboardScopeType, SoundboardSound } from '@backspace/shared';
import { api, HttpError } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { useSettingsStore } from '../../stores/settingsStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useFavoritesStore } from '../../stores/favoritesStore';
import { getApiForOrigin, getMyUserIdForOrigin, useSpaceStore } from '../../stores/spaceStore';
import { useUIStore } from '../../stores/uiStore';
import { AudioManager } from '../../audio/AudioManager';
import { getActiveRoom } from '../../hooks/useLiveKit';
import { describeCodedError } from '../../i18n/errors';
import { voiceSessionOrigin } from '../../utils/dmCall';
import { encodeSoundboardPlay } from '../../utils/soundboardProtocol';
import { cacheSoundboardCatalog } from '../../utils/soundboardPlay';
import { DEFAULT_MAX_WAV_BYTES, trimAndNormalizeToWav } from '../../utils/audioClipEditor';
import { uploadSoundboardClip } from '../../utils/soundboardUpload';

const MAX_SOUNDBOARD_BYTES = 5 * 1024 * 1024;
const MAX_SOUNDBOARD_NAME = 40;
const SUPPORTED_SOUND_EXTS = new Set(['wav', 'mp3', 'ogg', 'webm', 'm4a', 'aac', 'flac', 'opus']);
const BLOB_MIME_TO_EXT: Record<string, string> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mpeg3': 'mp3',
  'audio/x-mpeg-3': 'mp3',
  'audio/x-mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'application/ogg': 'ogg',
  'audio/vorbis': 'ogg',
  'audio/opus': 'opus',
  'audio/webm': 'webm',
  'video/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/mp4a-latm': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/m4a': 'm4a',
  'video/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/x-aac': 'aac',
  'audio/aacp': 'aac',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
};

function hasSupportedSoundExtension(fileUrl: string): boolean {
  const urlPath = fileUrl.split(/[?#]/)[0] ?? '';
  const rawSegment = urlPath.split('/').pop() ?? '';
  const urlExtMatch = rawSegment.match(/\.([a-zA-Z0-9]+)$/);
  const urlExt = urlExtMatch?.[1]?.toLowerCase() ?? '';
  return Boolean(urlExt && SUPPORTED_SOUND_EXTS.has(urlExt));
}

export function sniffAudioMime(bytes: ArrayBuffer): string | null {
  const b = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 16));
  if (
    b.length >= 12
    && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
    && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45
  ) {
    return 'audio/wav';
  }
  if (b.length >= 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    return 'audio/mpeg';
  }
  if (b.length >= 4 && b[0] === 0x4F && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) {
    return 'audio/ogg';
  }
  if (b.length >= 4 && b[0] === 0x66 && b[1] === 0x4C && b[2] === 0x61 && b[3] === 0x43) {
    return 'audio/flac';
  }
  if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    return 'audio/mp4';
  }
  if (b.length >= 4 && b[0] === 0x1A && b[1] === 0x45 && b[2] === 0xDF && b[3] === 0xA3) {
    return 'audio/webm';
  }
  if (b.length >= 2 && b[0] === 0xFF && (b[1]! & 0xF6) === 0xF0) {
    return 'audio/aac';
  }
  if (b.length >= 2 && b[0] === 0xFF && (b[1]! & 0xE0) === 0xE0 && (b[1]! & 0x06) !== 0) {
    return 'audio/mpeg';
  }
  return null;
}

function resolveImportFileName(fileUrl: string, blobType: string): string {
  const urlPath = fileUrl.split(/[?#]/)[0] ?? '';
  const rawSegment = urlPath.split('/').pop() ?? '';
  const urlExtMatch = rawSegment.match(/\.([a-zA-Z0-9]+)$/);
  const urlExt = urlExtMatch?.[1]?.toLowerCase() ?? '';
  const normalizedMime = blobType.toLowerCase().split(';')[0]?.trim() ?? '';
  const mimeExt = BLOB_MIME_TO_EXT[normalizedMime] ?? '';
  const ext = (urlExt && SUPPORTED_SOUND_EXTS.has(urlExt) ? urlExt : '') || mimeExt;
  const stem = rawSegment.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_');
  return ext ? `${stem || 'import'}.${ext}` : (rawSegment || 'import');
}

export function isLocalSoundboardOrigin(origin: string): boolean {
  return !origin || (typeof window !== 'undefined' && origin === window.location.origin);
}

function shouldFallbackFromServerPromote(err: unknown): boolean {
  return err instanceof HttpError && (err.status >= 500 || err.status === 405);
}

export async function importSoundToInstance(
  sound: SoundboardSound,
  origin: string,
): Promise<SoundboardSound> {
  if (isLocalSoundboardOrigin(origin)) {
    try {
      return await api.soundboard.promote(sound.id);
    } catch (promoteErr) {
      if (!shouldFallbackFromServerPromote(promoteErr)) {
        throw promoteErr;
      }
      // Fallback 1: server-side clone via the primary JSON POST /api/soundboard route.
      try {
        return await api.soundboard.create({
          sourceSoundId: sound.id,
          scopeType: 'instance',
          name: sound.name.trim().slice(0, MAX_SOUNDBOARD_NAME) || 'Sound',
          emoji: sound.emoji || '🔊',
        });
      } catch (cloneErr) {
        if (
          cloneErr instanceof HttpError
          && (cloneErr.status === 401 || cloneErr.status === 403 || cloneErr.status === 404 || cloneErr.status === 413)
        ) {
          throw cloneErr;
        }
        // Fallback 2: fetch the playable audio bytes directly and upload as a fresh
        // instance sound via TUS + JSON / base64 / multipart.
      }
    }
  }

  const resolvedUrl = sound.fileUrl.startsWith('/') && origin
    ? `${origin}${sound.fileUrl}`
    : sound.fileUrl;
  const res = await fetch(resolvedUrl);
  if (!res.ok) {
    if (res.status === 403) {
      throw new HttpError(403, 'Forbidden', null, 'forbidden');
    }
    if (res.status === 404) {
      throw new HttpError(404, 'Not found', null, 'not_found');
    }
    throw new HttpError(res.status, `HTTP ${res.status}`);
  }

  const headerMime = res.headers?.get?.('content-type') ?? '';
  const cleanHeaderMime = headerMime.split(';')[0]?.trim().toLowerCase() ?? '';
  let bytes: ArrayBuffer;
  let blobMime = '';
  if (
    (!cleanHeaderMime || cleanHeaderMime === 'text/plain' || cleanHeaderMime === 'application/octet-stream')
    && typeof res.blob === 'function'
  ) {
    const rawBlob = await res.blob();
    blobMime = typeof rawBlob.type === 'string' ? rawBlob.type : '';
    bytes = typeof rawBlob.arrayBuffer === 'function'
      ? await rawBlob.arrayBuffer()
      : await res.arrayBuffer();
  } else if (typeof res.arrayBuffer === 'function') {
    bytes = await res.arrayBuffer();
  } else {
    const rawBlob = await res.blob();
    blobMime = typeof rawBlob.type === 'string' ? rawBlob.type : '';
    bytes = await rawBlob.arrayBuffer();
  }

  if (bytes.byteLength <= 0) {
    throw new HttpError(400, 'Empty sound file', null, 'validation_failed', {
      field: 'file',
      reason: 'Empty audio file',
    });
  }
  if (bytes.byteLength > MAX_SOUNDBOARD_BYTES) {
    throw new HttpError(413, 'Sound file too large', null, 'validation_failed', {
      field: 'file',
      reason: 'Exceeds 5 MB limit',
    });
  }

  const cleanBlobMime = blobMime.split(';')[0]?.trim().toLowerCase() ?? '';
  const knownHeaderMime = cleanHeaderMime && cleanHeaderMime !== 'text/plain' && cleanHeaderMime !== 'application/octet-stream'
    ? cleanHeaderMime
    : '';
  const knownBlobMime = cleanBlobMime && cleanBlobMime !== 'text/plain' && cleanBlobMime !== 'application/octet-stream'
    ? cleanBlobMime
    : '';
  const identifiedMime = knownHeaderMime || knownBlobMime;
  const sniffedMime = (!hasSupportedSoundExtension(sound.fileUrl) && !BLOB_MIME_TO_EXT[identifiedMime])
    ? sniffAudioMime(bytes)
    : null;
  const effectiveMime = (
    (BLOB_MIME_TO_EXT[identifiedMime] ? identifiedMime : '')
    || sniffedMime
    || identifiedMime
    || cleanBlobMime
    || cleanHeaderMime
    || 'application/octet-stream'
  );
  let uploadBytes: ArrayBuffer = bytes;
  let uploadMime = effectiveMime;
  let uploadFileName = resolveImportFileName(sound.fileUrl, effectiveMime);
  let uploadDurationMs = Math.max(0, Math.round(sound.durationMs ?? 0));

  if (bytes.byteLength > DEFAULT_MAX_WAV_BYTES && typeof OfflineAudioContext !== 'undefined') {
    try {
      const offline = new OfflineAudioContext(1, 1, 48000);
      const decoded = await offline.decodeAudioData(bytes.slice(0));
      const { blob, durationMs } = trimAndNormalizeToWav(
        decoded,
        0,
        Math.min(decoded.duration, 10),
        false,
        { maxBytes: DEFAULT_MAX_WAV_BYTES },
      );
      if (blob.size > 0 && blob.size < bytes.byteLength) {
        uploadBytes = await blob.arrayBuffer();
        uploadMime = 'audio/wav';
        const stem = uploadFileName.replace(/\.[^.]+$/, '') || 'import';
        uploadFileName = `${stem}.wav`;
        uploadDurationMs = durationMs;
      }
    } catch {
      // Fall back to original bytes if client decode is unavailable or fails
    }
  }

  const uploadBlob = typeof File !== 'undefined'
    ? new File([uploadBytes], uploadFileName, { type: uploadMime })
    : new Blob([uploadBytes], { type: uploadMime });

  return uploadSoundboardClip({
    origin: '',
    client: api,
    file: uploadBlob,
    fileName: uploadFileName,
    mimeType: uploadMime,
    durationMs: uploadDurationMs,
    name: sound.name.trim().slice(0, MAX_SOUNDBOARD_NAME) || 'Sound',
    emoji: sound.emoji || '🔊',
    folder: null,
    scopeType: 'instance',
  });
}

export function formatSoundboardImportError(err: unknown, t: TFunction<'voice'>): string {
  if (err instanceof HttpError) {
    if (err.status === 403 || err.code === 'forbidden') {
      return t('soundboard.importFailedForbidden');
    }
    if (err.status === 404 || err.code === 'not_found' || err.code === 'file_not_found') {
      return t('soundboard.importFailedNotFound');
    }
    if (err.status === 413) {
      return t('soundboard.importFailedTooLarge');
    }
    if (err.status === 400 || err.code === 'validation_failed') {
      return t('soundboard.importFailedInvalid');
    }
    const coded = describeCodedError(err, '');
    const reason = coded || err.message.trim();
    if (reason) {
      return t('soundboard.importFailedReason', { reason });
    }
  } else if (err instanceof Error && err.message.trim()) {
    return t('soundboard.importFailedReason', { reason: err.message.trim() });
  }
  return t('soundboard.importFailed');
}

interface SoundboardPopoverProps {
  isOpen: boolean;
  onClose: () => void;
  className?: string;
}

export function SoundboardPopover({ isOpen, onClose, className = '' }: SoundboardPopoverProps) {
  const { t } = useTranslation('voice');
  const addToast = useUIStore((s) => s.addToast);

  const currentVoiceChannelId = useVoiceStore((s) => s.currentVoiceChannelId);
  const activeDmCall = useVoiceStore((s) => s.activeDmCall);
  const isDeafened = useVoiceStore((s) => s.isDeafened);
  const soundboardVolume = useVoiceStore((s) => s.soundboardVolume);
  const soundboardMuted = useVoiceStore((s) => s.soundboardMuted);
  const setSoundboardVolume = useVoiceStore((s) => s.setSoundboardVolume);
  const setSoundboardMuted = useVoiceStore((s) => s.setSoundboardMuted);
  const soundboardMutedSoundIds = useVoiceStore((s) => s.soundboardMutedSoundIds);
  const setSoundboardSoundMuted = useVoiceStore((s) => s.setSoundboardSoundMuted);
  const setSoundboardSoundsMuted = useVoiceStore((s) => s.setSoundboardSoundsMuted);
  const markUserPlayingSoundboard = useVoiceStore((s) => s.markUserPlayingSoundboard);
  const activeSoundboardClips = useVoiceStore((s) => s.activeSoundboardClips);
  const tryStartSoundboardClip = useVoiceStore((s) => s.tryStartSoundboardClip);
  const finishSoundboardClip = useVoiceStore((s) => s.finishSoundboardClip);
  const channelToSpaceMap = useSpaceStore((s) => s.channelToSpaceMap);

  const origin = voiceSessionOrigin({ currentVoiceChannelId, activeDmCall });
  const spaceId = !activeDmCall && currentVoiceChannelId
    ? (channelToSpaceMap.get(currentVoiceChannelId) ?? null)
    : null;

  const [instanceSounds, setInstanceSounds] = useState<SoundboardSound[]>([]);
  const [scopeSounds, setScopeSounds] = useState<SoundboardSound[]>([]);
  const [maxConcurrentSounds, setMaxConcurrentSounds] = useState(3);
  const [soundboardEnabledInSpace, setSoundboardEnabledInSpace] = useState(true);
  const [allowInstanceSounds, setAllowInstanceSounds] = useState(true);
  const [canManageInstance, setCanManageInstance] = useState(false);
  const [loading, setLoading] = useState(false);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [blockMode, setBlockMode] = useState(false);
  const [favoriteMode, setFavoriteMode] = useState(false);
  const favoriteSoundIds = useFavoritesStore((s) => s.favoriteSoundIds);
  const toggleFavoriteSound = useFavoritesStore((s) => s.toggleFavoriteSound);
  const favoriteSoundSet = new Set(favoriteSoundIds);
  const [downloadMode, setDownloadMode] = useState(false);
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(() => new Set());
  const [importMode, setImportMode] = useState(false);
  const [importingIds, setImportingIds] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());

  const lastFetchedRef = useRef<{ key: string; at: number } | null>(null);

  const fetchSounds = useCallback(async (force = false) => {
    const cacheKey = `${origin}::${spaceId ?? ''}`;
    if (!force && lastFetchedRef.current && lastFetchedRef.current.key === cacheKey && Date.now() - lastFetchedRef.current.at < 15_000) {
      return;
    }
    setLoading(true);
    try {
      const client = getApiForOrigin(origin);
      const data = await client.soundboard.list({
        spaceId: spaceId ?? undefined,
      });
      lastFetchedRef.current = { key: cacheKey, at: Date.now() };
      setInstanceSounds(data.instanceSounds);
      setScopeSounds(data.scopedSounds);
      setMaxConcurrentSounds(data.maxConcurrentSounds ?? 3);
      setSoundboardEnabledInSpace(data.soundboardEnabled ?? true);
      setAllowInstanceSounds(data.spaceSettings?.allowInstanceSounds ?? true);
      setCanManageInstance(data.canManageInstance ?? false);
      cacheSoundboardCatalog(
        origin,
        spaceId,
        [...data.instanceSounds, ...data.scopedSounds],
        data.maxConcurrentSounds ?? 3,
        data.soundboardEnabled ?? true,
      );
    } catch {
      addToast(t('soundboard.loadFailed'), 'warning');
    } finally {
      setLoading(false);
    }
  }, [origin, spaceId, addToast, t]);

  const authIsAdmin = useAuthStore((s) => Boolean(s.user?.isAdmin));
  const settingsIsAdmin = useSettingsStore((s) => s.isAdmin);
  const isHomeAdmin = authIsAdmin || settingsIsAdmin;
  const canImportToInstance = Boolean(spaceId)
    && scopeSounds.length > 0
    && (isLocalSoundboardOrigin(origin) ? (canManageInstance || isHomeAdmin) : isHomeAdmin);

  useEffect(() => {
    if (!isOpen) {
      setBlockMode(false);
      setDownloadMode(false);
      setImportMode(false);
      return;
    }
    void fetchSounds();
  }, [isOpen, fetchSounds]);

  useEffect(() => {
    if (!canImportToInstance) {
      setImportMode(false);
    }
  }, [canImportToInstance]);

  if (!isOpen) return null;

  const totalSoundCount = instanceSounds.length + scopeSounds.length;
  const normalizedQuery = searchQuery.trim().toLowerCase();

  const toggleFolder = (folderKey: string) => {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderKey)) next.delete(folderKey);
      else next.add(folderKey);
      return next;
    });
  };

  const handlePlay = async (sound: SoundboardSound) => {
    if (!tryStartSoundboardClip(sound.id, sound.durationMs, maxConcurrentSounds)) {
      return;
    }

    const resolvedUrl = sound.fileUrl.startsWith('/') && origin
      ? `${origin}${sound.fileUrl}`
      : sound.fileUrl;

    const myUserId = getMyUserIdForOrigin(origin);
    const clipInstanceId = `${sound.id}:${Date.now()}:${Math.random().toString(36).slice(2, 7)}`;
    const fallbackDurationMs = Math.max(1200, (sound.durationMs > 0 ? sound.durationMs : 4000) + 1500);
    if (myUserId && !soundboardMuted) {
      markUserPlayingSoundboard(myUserId, sound.emoji, sound.name, fallbackDurationMs, clipInstanceId);
    }

    const clipScale = Math.max(0, Math.min(1, (sound.volumeOverride ?? 100) / 100));

    const isSoundLocallyMuted = soundboardMutedSoundIds.has(sound.id);
    if (!isDeafened && !soundboardMuted && !isSoundLocallyMuted && soundboardVolume > 0) {
      AudioManager.getInstance().setSoundboardVolume(soundboardVolume, soundboardMuted);
      void AudioManager.getInstance()
        .playSoundUrl(resolvedUrl, { volume: clipScale })
        .then((res) => {
          if (!res) {
            finishSoundboardClip(sound.id);
            if (myUserId) useVoiceStore.getState().unmarkUserPlayingSoundboard(myUserId, clipInstanceId);
            return;
          }
          const realDurationMs = res.source.buffer ? Math.ceil(res.source.buffer.duration * 1000) : sound.durationMs;
          if (myUserId && realDurationMs > 0) {
            useVoiceStore.getState().extendUserPlayingSoundboard(myUserId, clipInstanceId, realDurationMs + 350);
          }
          res.source.addEventListener('ended', () => {
            finishSoundboardClip(sound.id);
            if (myUserId) useVoiceStore.getState().unmarkUserPlayingSoundboard(myUserId, clipInstanceId);
          });
        })
        .catch(() => {
          finishSoundboardClip(sound.id);
          if (myUserId) useVoiceStore.getState().unmarkUserPlayingSoundboard(myUserId, clipInstanceId);
        });
    } else {
      // Local audio is muted/deafened so playSoundUrl won't fire `ended`; release
      // the slot after a short cooldown instead of blocking for up to 15s.
      const releaseMs = Math.max(400, Math.min(sound.durationMs > 0 ? sound.durationMs : 1500, 3000));
      setTimeout(() => {
        finishSoundboardClip(sound.id);
        if (myUserId) useVoiceStore.getState().unmarkUserPlayingSoundboard(myUserId, clipInstanceId);
      }, releaseMs);
    }

    const room = getActiveRoom();
    if (room) {
      const payload = encodeSoundboardPlay({
        soundId: sound.id,
        fileUrl: sound.fileUrl,
        emoji: sound.emoji,
        name: sound.name,
        senderUserId: myUserId ?? room.localParticipant.identity.split(':')[0] ?? '',
        durationMs: sound.durationMs,
        ...(clipScale < 1 ? { volumeScale: clipScale } : {}),
      });
      room.localParticipant.publishData(new Uint8Array(payload), { reliable: true }).catch(() => {});
    }
  };

  const handlePreviewOnly = (e: React.MouseEvent, sound: SoundboardSound) => {
    e.preventDefault();
    e.stopPropagation();
    if (previewingId === sound.id) return;

    const resolvedUrl = sound.fileUrl.startsWith('/') && origin
      ? `${origin}${sound.fileUrl}`
      : sound.fileUrl;
    const clipScale = Math.max(0, Math.min(1, (sound.volumeOverride ?? 100) / 100));

    setPreviewingId(sound.id);
    AudioManager.getInstance().setSoundboardVolume(soundboardVolume, soundboardMuted);
    void AudioManager.getInstance()
      .playSoundUrl(resolvedUrl, { volume: clipScale })
      .then((res) => {
        if (!res) {
          setPreviewingId((curr) => (curr === sound.id ? null : curr));
          return;
        }
        res.source.addEventListener('ended', () => {
          setPreviewingId((curr) => (curr === sound.id ? null : curr));
        });
      })
      .catch(() => {
        setPreviewingId((curr) => (curr === sound.id ? null : curr));
      });
  };

  const handleDownload = async (sound: SoundboardSound) => {
    if (downloadingIds.has(sound.id)) return;
    setDownloadingIds((prev) => new Set(prev).add(sound.id));
    try {
      const resolvedUrl = sound.fileUrl.startsWith('/') && origin
        ? `${origin}${sound.fileUrl}`
        : sound.fileUrl;
      const res = await fetch(resolvedUrl);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const extMatch = sound.fileUrl.match(/\.([a-zA-Z0-9]+)(?:$|\?)/);
      const ext = extMatch?.[1]?.toLowerCase() ?? 'wav';
      const sanitized = Array.from(sound.name)
        .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
        .join('')
        .replace(/[<>:"/\\|?*]/g, '_')
        .replace(/\s+/g, ' ')
        .trim();
      const safeName = sanitized || 'sound';
      const fileName = `${safeName}.${ext}`;

      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
    } catch {
      addToast(t('soundboard.downloadFailed'), 'warning');
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev);
        next.delete(sound.id);
        return next;
      });
    }
  };

  const handleImportToInstance = async (sound: SoundboardSound) => {
    if (importingIds.has(sound.id)) return;
    setImportingIds((prev) => new Set(prev).add(sound.id));
    try {
      const promoted = await importSoundToInstance(sound, origin);
      if (isLocalSoundboardOrigin(origin)) {
        setInstanceSounds((prev) => (prev.some((s) => s.id === promoted.id) ? prev : [...prev, promoted]));
        await fetchSounds(true);
      }
      addToast(t('soundboard.importedToInstance', { name: promoted.name }), 'success');
    } catch (err) {
      addToast(formatSoundboardImportError(err, t), 'warning');
    } finally {
      setImportingIds((prev) => {
        const next = new Set(prev);
        next.delete(sound.id);
        return next;
      });
    }
  };

  const atConcurrencyLimit = activeSoundboardClips.size >= maxConcurrentSounds;

  const renderSoundGrid = (items: SoundboardSound[], scopeType: SoundboardScopeType) => (
    <div className="grid grid-cols-2 gap-1.5">
      {items.map((sound) => {
        const isPlaying = activeSoundboardClips.has(sound.id);
        const isPreviewing = previewingId === sound.id;
        const isDownloading = downloadingIds.has(sound.id);
        const isImporting = importingIds.has(sound.id);
        const isInstanceInImportMode = importMode && scopeType === 'instance';
        const isNormalMode = !blockMode && !downloadMode && !importMode;
        const isBlocked = isNormalMode && !isPlaying && atConcurrencyLimit;
        const isMutedLocally = soundboardMutedSoundIds.has(sound.id);
        const isDisabled = blockMode
          ? false
          : downloadMode
            ? isDownloading
            : importMode
              ? isInstanceInImportMode || isImporting
              : isPlaying || isBlocked;
        return (
          <button
            key={sound.id}
            type="button"
            disabled={isDisabled}
            onClick={() => {
              if (favoriteMode) {
                toggleFavoriteSound(sound.id);
              } else if (blockMode) {
                setSoundboardSoundMuted(sound.id, !isMutedLocally);
              } else if (downloadMode) {
                void handleDownload(sound);
              } else if (importMode) {
                if (scopeType === 'space') {
                  void handleImportToInstance(sound);
                }
              } else {
                void handlePlay(sound);
              }
            }}
            // On touch devices, ContextMenuRenderer's useGlobalLongPress synthesizes
            // `contextmenu` after 500ms with a 10px movement tolerance, so delegating
            // to onContextMenu avoids double-firing and 1px touch-move cancellations.
            onContextMenu={(e) => handlePreviewOnly(e, sound)}
            className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
              favoriteMode
                ? favoriteSoundSet.has(sound.id)
                  ? 'bg-accent-amber/15 border-accent-amber/50 text-accent-amber hover:bg-accent-amber/20 cursor-pointer'
                  : 'bg-surface-channel border-white/[0.08] hover:border-accent-amber/40 hover:bg-accent-amber/10 text-txt-primary cursor-pointer'
                : blockMode
                ? isMutedLocally
                  ? 'bg-accent-rose/15 border-accent-rose/50 text-txt-danger hover:bg-accent-rose/20 cursor-pointer'
                  : 'bg-surface-channel border-white/[0.08] hover:border-accent-rose/40 hover:bg-accent-rose/10 text-txt-primary cursor-pointer'
                : downloadMode
                  ? isDownloading
                    ? 'bg-accent-sky/20 border-accent-sky/50 text-txt-primary opacity-70 cursor-wait'
                    : 'bg-surface-channel border-white/[0.08] hover:border-accent-sky/40 hover:bg-accent-sky/10 text-txt-primary cursor-pointer'
                  : importMode
                    ? isInstanceInImportMode
                      ? 'bg-surface-channel border-white/[0.04] text-txt-tertiary opacity-45 cursor-default'
                      : isImporting
                        ? 'bg-accent-mint/20 border-accent-mint/50 text-txt-primary opacity-70 cursor-wait'
                        : 'bg-surface-channel border-white/[0.08] hover:border-accent-mint/40 hover:bg-accent-mint/10 text-txt-primary cursor-pointer'
                    : isPlaying
                      ? 'bg-accent-primary/20 border-accent-primary/60 text-txt-primary cursor-default'
                      : isPreviewing
                        ? 'bg-surface-elevated border-white/25 text-txt-primary cursor-pointer'
                        : isBlocked
                          ? 'bg-surface-channel border-white/[0.04] text-txt-primary opacity-45 cursor-not-allowed'
                          : isMutedLocally
                            ? 'bg-surface-channel/60 border-accent-rose/30 text-txt-tertiary hover:bg-interactive-hover cursor-pointer'
                            : 'bg-surface-channel border-white/[0.06] hover:bg-interactive-hover hover:border-white/10 text-txt-primary cursor-pointer'
            }`}
            title={
              blockMode
                ? (isMutedLocally ? t('soundboard.unmuteSound') : t('soundboard.muteSound'))
                : sound.name
            }
          >
            <span className={`text-base shrink-0 leading-none ${isMutedLocally ? 'opacity-50' : ''}`}>{sound.emoji}</span>
            <span className={`text-xs font-medium truncate flex-1 ${isMutedLocally ? 'line-through text-txt-tertiary' : 'text-txt-primary'}`}>
              {sound.name}
            </span>
            {favoriteMode && (
              <svg
                className={`w-3.5 h-3.5 shrink-0 ${favoriteSoundSet.has(sound.id) ? 'text-accent-amber' : 'text-txt-tertiary/60'}`}
                viewBox="0 0 24 24"
                fill={favoriteSoundSet.has(sound.id) ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
              </svg>
            )}
            {blockMode && isMutedLocally && (
              <svg className="w-3.5 h-3.5 shrink-0 text-txt-danger" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <line x1="5.64" y1="5.64" x2="18.36" y2="18.36" strokeLinecap="round" />
              </svg>
            )}
          </button>
        );
      })}
    </div>
  );

  const renderSection = (
    title: string,
    sounds: SoundboardSound[],
    scopeType: SoundboardScopeType,
    scopeIdVal: string | null,
  ) => {
    const filtered = normalizedQuery
      ? sounds.filter((s) =>
          s.name.toLowerCase().includes(normalizedQuery)
          || (s.folder?.toLowerCase().includes(normalizedQuery) ?? false),
        )
      : sounds;

    const ungrouped = filtered.filter((s) => !s.folder?.trim());
    const folderMap = new Map<string, SoundboardSound[]>();
    for (const s of filtered) {
      const f = s.folder?.trim();
      if (!f) continue;
      folderMap.set(f, [...(folderMap.get(f) ?? []), s]);
    }

    return (
      <div className="space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-txt-tertiary">
          {title}
        </div>

        {filtered.length === 0 ? (
          <div className="text-xs text-txt-tertiary py-3 px-2 text-center rounded-lg bg-white/[0.02] border border-white/[0.05]">
            {t('soundboard.emptyScope')}
          </div>
        ) : (
          <div className="space-y-2">
            {ungrouped.length > 0 && renderSoundGrid(ungrouped, scopeType)}

            {Array.from(folderMap.entries()).map(([folderName, folderSounds]) => {
              const folderKey = `${scopeType}:${scopeIdVal ?? 'instance'}:${folderName}`;
              const isCollapsed = !normalizedQuery && collapsedFolders.has(folderKey);
              const mutedCount = folderSounds.reduce(
                (acc, s) => acc + (soundboardMutedSoundIds.has(s.id) ? 1 : 0),
                0,
              );
              const allMuted = folderSounds.length > 0 && mutedCount === folderSounds.length;
              const someMuted = mutedCount > 0 && !allMuted;
              return (
                <div
                  key={folderKey}
                  className="rounded-lg bg-white/[0.02] border border-white/[0.06] p-2 space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleFolder(folderKey)}
                      aria-expanded={!isCollapsed}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-left text-xs font-medium text-txt-secondary hover:text-txt-primary transition-colors cursor-pointer"
                    >
                      <svg
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.5"
                        aria-hidden="true"
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                      </svg>
                      <svg
                        className={`w-3.5 h-3.5 shrink-0 text-accent-primary/80 ${allMuted ? 'opacity-50' : ''}`}
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
                      </svg>
                      <span className={`truncate flex-1 ${allMuted ? 'line-through text-txt-tertiary' : ''}`}>
                        {folderName}
                      </span>
                      <span className={`text-[10px] shrink-0 ${allMuted || someMuted ? 'text-txt-danger' : 'text-txt-tertiary'}`}>
                        {allMuted || someMuted ? `${mutedCount}/${folderSounds.length}` : folderSounds.length}
                      </span>
                    </button>
                    {blockMode && (
                      <button
                        type="button"
                        onClick={() => setSoundboardSoundsMuted(folderSounds.map((s) => s.id), !allMuted)}
                        aria-pressed={allMuted}
                        aria-label={allMuted ? t('soundboard.unmuteFolder', { folder: folderName }) : t('soundboard.muteFolder', { folder: folderName })}
                        title={allMuted ? t('soundboard.unmuteFolder', { folder: folderName }) : t('soundboard.muteFolder', { folder: folderName })}
                        className={`p-1 rounded-md border transition-colors cursor-pointer shrink-0 ${
                          allMuted
                            ? 'text-txt-danger bg-accent-rose/15 border-accent-rose/35'
                            : someMuted
                              ? 'text-txt-danger bg-accent-rose/10 border-accent-rose/25'
                              : 'text-txt-tertiary hover:text-txt-danger hover:bg-accent-rose/10 border-transparent'
                        }`}
                      >
                        <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                          <circle cx="12" cy="12" r="9" />
                          <line x1="5.64" y1="5.64" x2="18.36" y2="18.36" strokeLinecap="round" />
                        </svg>
                      </button>
                    )}
                  </div>

                  {!isCollapsed && renderSoundGrid(folderSounds, scopeType)}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`glass-bubble w-80 max-w-[calc(var(--vw)*100-2rem)] rounded-xl p-3.5 text-txt-primary shadow-2xl border border-border-soft space-y-3 ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <svg className="w-4 h-4 text-accent-primary" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
          </svg>
          <span className="text-sm font-semibold text-txt-primary">{t('soundboard.title')}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFavoriteMode((v) => {
              const next = !v;
              if (next) {
                setBlockMode(false);
                setDownloadMode(false);
                setImportMode(false);
              }
              return next;
            })}
            aria-pressed={favoriteMode}
            aria-label={favoriteMode ? t('soundboard.exitFavoriteMode') : t('soundboard.enterFavoriteMode')}
            title={favoriteMode ? t('soundboard.exitFavoriteMode') : t('soundboard.enterFavoriteMode')}
            className={`p-1 rounded-md border transition-colors cursor-pointer ${
              favoriteMode
                ? 'text-accent-amber bg-accent-amber/15 border-accent-amber/35'
                : 'text-txt-tertiary hover:text-accent-amber hover:bg-interactive-hover border-transparent'
            }`}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill={favoriteMode ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
              <path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setBlockMode((v) => {
              const next = !v;
              if (next) {
                setFavoriteMode(false);
                setDownloadMode(false);
                setImportMode(false);
              }
              return next;
            })}
            aria-pressed={blockMode}
            aria-label={blockMode ? t('soundboard.exitBlockMode') : t('soundboard.enterBlockMode')}
            title={blockMode ? t('soundboard.exitBlockMode') : t('soundboard.enterBlockMode')}
            className={`p-1 rounded-md border transition-colors cursor-pointer ${
              blockMode
                ? 'text-txt-danger bg-accent-rose/15 border-accent-rose/35'
                : 'text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover border-transparent'
            }`}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <line x1="5.64" y1="5.64" x2="18.36" y2="18.36" strokeLinecap="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setDownloadMode((v) => {
              const next = !v;
              if (next) {
                setFavoriteMode(false);
                setBlockMode(false);
                setImportMode(false);
              }
              return next;
            })}
            aria-pressed={downloadMode}
            aria-label={downloadMode ? t('soundboard.exitDownloadMode') : t('soundboard.enterDownloadMode')}
            title={downloadMode ? t('soundboard.exitDownloadMode') : t('soundboard.enterDownloadMode')}
            className={`p-1 rounded-md border transition-colors cursor-pointer ${
              downloadMode
                ? 'text-accent-sky bg-accent-sky/15 border-accent-sky/35'
                : 'text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover border-transparent'
            }`}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
            </svg>
          </button>
          {canImportToInstance && (
            <button
              type="button"
              onClick={() => setImportMode((v) => {
                const next = !v;
                if (next) {
                  setFavoriteMode(false);
                  setBlockMode(false);
                  setDownloadMode(false);
                }
                return next;
              })}
              aria-pressed={importMode}
              aria-label={importMode ? t('soundboard.exitImportMode') : t('soundboard.enterImportMode')}
              title={importMode ? t('soundboard.exitImportMode') : t('soundboard.enterImportMode')}
              className={`p-1 rounded-md border transition-colors cursor-pointer ${
                importMode
                  ? 'text-accent-mint bg-accent-mint/15 border-accent-mint/35'
                  : 'text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover border-transparent'
              }`}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0l-4 4m4-4l4 4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-txt-tertiary hover:text-txt-primary hover:bg-interactive-hover transition-colors cursor-pointer"
            aria-label={t('soundboard.close')}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Volume & Global Mute Bar */}
      <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/[0.06]">
        <button
          type="button"
          onClick={() => {
            const nextMuted = !soundboardMuted;
            setSoundboardMuted(nextMuted);
            AudioManager.getInstance().setSoundboardVolume(soundboardVolume, nextMuted);
          }}
          className={`p-1 rounded-md transition-colors cursor-pointer ${
            soundboardMuted
              ? 'text-txt-danger bg-accent-rose/15'
              : 'text-txt-secondary hover:text-txt-primary hover:bg-interactive-hover'
          }`}
          aria-label={soundboardMuted ? t('soundboard.unmuteAll') : t('soundboard.muteAll')}
          title={soundboardMuted ? t('soundboard.unmuteAll') : t('soundboard.muteAll')}
        >
          {soundboardMuted ? (
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM23 9l-6 6M17 9l6 6" />
            </svg>
          ) : (
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 5L6 9H2v6h4l5 4V5zM15.54 8.46a5 5 0 0 1 0 7.07M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          )}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={soundboardMuted ? 0 : Math.min(100, soundboardVolume)}
          onChange={(e) => {
            const val = Number(e.target.value);
            const nextMuted = soundboardMuted && val > 0 ? false : soundboardMuted;
            if (soundboardMuted && val > 0) setSoundboardMuted(false);
            setSoundboardVolume(val);
            AudioManager.getInstance().setSoundboardVolume(val, nextMuted);
          }}
          aria-label={t('soundboard.volumeLabel')}
          className="flex-1 h-1.5 rounded-full appearance-none cursor-pointer bg-surface-base
            [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3
            [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white [&::-webkit-slider-thumb]:shadow-md
            [&::-webkit-slider-thumb]:cursor-pointer [&::-webkit-slider-thumb]:border-0"
          style={{
            background: (() => {
              const pct = soundboardMuted ? 0 : Math.max(0, Math.min(100, soundboardVolume));
              return `linear-gradient(to right, rgb(var(--accent-primary)) 0%, rgb(var(--accent-primary)) ${pct}%, rgb(var(--interactive-muted)) ${pct}%, rgb(var(--interactive-muted)) 100%)`;
            })(),
          }}
        />
        <span className="text-[11px] font-mono tabular-nums text-txt-tertiary w-9 text-right">
          {t('soundboard.volumePercent', { value: soundboardMuted ? 0 : Math.min(100, soundboardVolume) })}
        </span>
      </div>

      {/* Favorite Mode Banner */}
      {favoriteMode && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-accent-amber/10 border border-accent-amber/25 text-[11px] text-accent-amber">
          <span>{t('soundboard.favoriteModeHint')}</span>
          <button
            type="button"
            onClick={() => setFavoriteMode(false)}
            className="shrink-0 font-semibold underline hover:opacity-80 cursor-pointer"
          >
            {t('soundboard.blockModeDone')}
          </button>
        </div>
      )}

      {/* Block Mode Banner */}
      {blockMode && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-accent-rose/10 border border-accent-rose/25 text-[11px] text-txt-danger">
          <span>{t('soundboard.blockModeHint')}</span>
          <button
            type="button"
            onClick={() => setBlockMode(false)}
            className="shrink-0 font-semibold underline hover:opacity-80 cursor-pointer"
          >
            {t('soundboard.blockModeDone')}
          </button>
        </div>
      )}

      {/* Download Mode Banner */}
      {downloadMode && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-accent-sky/10 border border-accent-sky/25 text-[11px] text-accent-sky">
          <span>{t('soundboard.downloadModeHint')}</span>
          <button
            type="button"
            onClick={() => setDownloadMode(false)}
            className="shrink-0 font-semibold underline hover:opacity-80 cursor-pointer"
          >
            {t('soundboard.downloadModeDone')}
          </button>
        </div>
      )}

      {/* Import-to-Instance Mode Banner */}
      {importMode && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-accent-mint/10 border border-accent-mint/25 text-[11px] text-accent-mint">
          <span>{t('soundboard.importModeHint')}</span>
          <button
            type="button"
            onClick={() => setImportMode(false)}
            className="shrink-0 font-semibold underline hover:opacity-80 cursor-pointer"
          >
            {t('soundboard.importModeDone')}
          </button>
        </div>
      )}

      {/* Quick Search (shown when 5+ sounds exist) */}
      {totalSoundCount >= 5 && (
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('soundboard.searchPlaceholder')}
          className="input-standard w-full h-8 px-2.5 text-xs"
        />
      )}

      {/* Sound Sections */}
      <div className="max-h-80 overflow-y-auto scrollbar-thin pr-0.5 space-y-4">
        {loading && instanceSounds.length === 0 && scopeSounds.length === 0 ? (
          <div className="py-6 text-center text-xs text-txt-tertiary">
            {t('soundboard.loading')}
          </div>
        ) : !soundboardEnabledInSpace ? (
          <div className="py-6 px-3 text-center text-xs text-txt-tertiary rounded-lg bg-white/[0.02] border border-white/[0.05]">
            {t('soundboard.disabledInSpace')}
          </div>
        ) : (
          <>
            {(() => {
              const allVisible = [
                ...(spaceId ? scopeSounds : []),
                ...(allowInstanceSounds ? instanceSounds : []),
              ];
              const favSounds = allVisible.filter((s) => favoriteSoundSet.has(s.id));
              if (favSounds.length === 0) return null;
              return renderSection(
                t('soundboard.favoritesSection'),
                favSounds.map((s) => ({ ...s, folder: null })),
                'instance',
                'favorites',
              );
            })()}
            {spaceId && renderSection(
              t('soundboard.spaceSection'),
              scopeSounds,
              'space',
              spaceId,
            )}

            {allowInstanceSounds && renderSection(
              t('soundboard.instanceSection'),
              instanceSounds,
              'instance',
              null,
            )}
          </>
        )}
      </div>

      {/* Subtle footer hint for local right-click preview */}
      {totalSoundCount > 0 && (
        <div className="pt-1.5 border-t border-white/[0.05] text-[10px] text-txt-tertiary/80 text-center select-none">
          {t('soundboard.previewHint')}
        </div>
      )}
    </div>
  );
}

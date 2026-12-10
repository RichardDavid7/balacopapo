import type { SoundboardScopeType, SoundboardSound } from '@backspace/shared';
import {
  HttpError,
  type BackspaceApiClient,
  type SoundboardJsonCreateInput,
  type SoundboardJsonUpdateInput,
} from '../api/client';
import { useTransferStore } from '../stores/transferStore';
import { getTokenForOrigin } from './crossStoreResolvers';
import { waitForTransferAttachment } from './waitForTransfer';

const SOUNDBOARD_TUS_CHUNK_BYTES = 512 * 1024;
const MAX_JSON_BASE64_FALLBACK_BYTES = 2 * 1024 * 1024;

export interface UploadSoundboardClipOptions {
  origin: string;
  client: BackspaceApiClient;
  file: Blob;
  fileName: string;
  mimeType?: string;
  durationMs: number;
  name: string;
  emoji: string;
  folder: string | null;
  scopeType?: SoundboardScopeType;
  scopeId?: string | null;
  soundId?: string;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function buildSameRealmFile(blob: Blob, fileName: string, mimeType: string): File {
  return new File([blob], fileName, { type: mimeType });
}

function buildSoundboardFormData(opts: UploadSoundboardClipOptions, mimeType: string): FormData {
  const formData = new FormData();
  formData.append('name', opts.name);
  formData.append('emoji', opts.emoji);
  if (opts.soundId || opts.folder !== null) {
    formData.append('folder', opts.folder ?? '');
  }
  formData.append('durationMs', String(opts.durationMs));
  if (!opts.soundId) {
    if (opts.scopeType) formData.append('scopeType', opts.scopeType);
    if (opts.scopeId) formData.append('scopeId', opts.scopeId);
  }
  if (typeof File !== 'undefined') {
    formData.append('file', buildSameRealmFile(opts.file, opts.fileName, mimeType));
  } else {
    formData.append('file', opts.file, opts.fileName);
  }
  return formData;
}

function isTerminalServerValidationOrAuthError(err: unknown): boolean {
  if (!(err instanceof HttpError)) return false;
  return err.status === 400 || err.status === 401 || err.status === 403 || err.status === 404 || err.status === 413 || err.status === 429;
}

/**
 * Uploads a soundboard audio clip reliably behind reverse proxies / WAFs:
 * 1. When authenticated, uploads bytes via chunked TUS (`/api/files`, 512 KB chunks,
 *    `application/offset+octet-stream`) and commits metadata via JSON `{ attachmentId }`.
 * 2. If TUS fails (e.g. legacy server without `/api/files` support), tries JSON base64
 *    for clips <= 700 KB, then falls back to multipart `FormData`.
 * 3. When unauthenticated (e.g. unit tests mocking `client.soundboard.create`), submits
 *    directly via `FormData` without invoking TUS.
 */
export async function uploadSoundboardClip(opts: UploadSoundboardClipOptions): Promise<SoundboardSound> {
  const effectiveMime = opts.mimeType || opts.file.type || 'audio/wav';
  const token = getTokenForOrigin(opts.origin);

  const sendJson = (payload: SoundboardJsonCreateInput | SoundboardJsonUpdateInput): Promise<SoundboardSound> => {
    if (opts.soundId) {
      return opts.client.soundboard.update(opts.soundId, payload as SoundboardJsonUpdateInput);
    }
    return opts.client.soundboard.create(payload as SoundboardJsonCreateInput);
  };

  const sendFormData = (): Promise<SoundboardSound> => {
    const formData = buildSoundboardFormData(opts, effectiveMime);
    if (opts.soundId) {
      return opts.client.soundboard.update(opts.soundId, formData);
    }
    return opts.client.soundboard.create(formData);
  };

  if (!token) {
    return sendFormData();
  }

  // Primary path: TUS chunked upload (/api/files) + lightweight JSON commit
  let transferId: string | null = null;
  try {
    const namedFile = typeof File !== 'undefined'
      ? buildSameRealmFile(opts.file, opts.fileName, effectiveMime)
      : opts.file;
    transferId = await useTransferStore.getState().startUpload(namedFile, {
      tray: false,
      origin: opts.origin || undefined,
      chunkSize: SOUNDBOARD_TUS_CHUNK_BYTES,
    });
    const { attachmentId } = await waitForTransferAttachment(transferId);
    const jsonPayload: SoundboardJsonCreateInput = {
      attachmentId,
      name: opts.name,
      emoji: opts.emoji,
      folder: opts.folder,
      durationMs: opts.durationMs,
      fileMime: effectiveMime,
      originalName: opts.fileName,
      ...(!opts.soundId && opts.scopeType ? { scopeType: opts.scopeType } : {}),
      ...(!opts.soundId && opts.scopeId ? { scopeId: opts.scopeId } : {}),
    };
    return await sendJson(jsonPayload);
  } catch (tusOrCommitErr) {
    if (isTerminalServerValidationOrAuthError(tusOrCommitErr)) {
      throw tusOrCommitErr;
    }
    // Fall through to JSON base64 / multipart fallback if TUS or JSON commit is unsupported.
  } finally {
    if (transferId) {
      useTransferStore.getState().remove(transferId);
    }
  }

  // Fallback 1: pure JSON base64 (avoids multipart/form-data WAF inspection)
  if (opts.file.size > 0 && opts.file.size <= MAX_JSON_BASE64_FALLBACK_BYTES) {
    try {
      const ab = await opts.file.arrayBuffer();
      const audioBase64 = arrayBufferToBase64(ab);
      const jsonPayload: SoundboardJsonCreateInput = {
        audioBase64,
        fileMime: effectiveMime,
        originalName: opts.fileName,
        name: opts.name,
        emoji: opts.emoji,
        folder: opts.folder,
        durationMs: opts.durationMs,
        ...(!opts.soundId && opts.scopeType ? { scopeType: opts.scopeType } : {}),
        ...(!opts.soundId && opts.scopeId ? { scopeId: opts.scopeId } : {}),
      };
      return await sendJson(jsonPayload);
    } catch (jsonErr) {
      if (isTerminalServerValidationOrAuthError(jsonErr)) {
        throw jsonErr;
      }
    }
  }

  // Fallback 2: legacy multipart/form-data
  return sendFormData();
}

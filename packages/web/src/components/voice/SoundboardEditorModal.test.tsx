import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SoundboardSound } from '@backspace/shared';
import { HttpError, type SoundboardJsonCreateInput } from '../../api/client';

const MAX_SOUNDBOARD_BYTES = 5 * 1024 * 1024;

const mocks = vi.hoisted(() => ({
  create: vi.fn<(data: FormData | SoundboardJsonCreateInput) => Promise<SoundboardSound>>(),
  update: vi.fn<(id: string, data: unknown) => Promise<SoundboardSound>>(),
  trimOverride: null as null | ((...args: unknown[]) => { blob: Blob; durationMs: number }),
}));

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      soundboard: {
        ...actual.api.soundboard,
        create: (...args: Parameters<typeof actual.api.soundboard.create>) => mocks.create(...args),
        update: (...args: Parameters<typeof actual.api.soundboard.update>) => mocks.update(...args),
      },
    },
  };
});

vi.mock('../../utils/audioClipEditor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/audioClipEditor')>();
  return {
    ...actual,
    trimAndNormalizeToWav: (...args: Parameters<typeof actual.trimAndNormalizeToWav>) => {
      if (mocks.trimOverride) {
        return mocks.trimOverride(...args);
      }
      return actual.trimAndNormalizeToWav(...args);
    },
  };
});

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: {
    getInstance: () => ({
      acquireAudioSession: () => () => {},
      resumeContext: () => Promise.resolve(),
      ensureContext: () => ({}),
      getMasterOutput: () => ({}),
    }),
  },
}));

import { SoundboardEditorModal } from './SoundboardEditorModal';
import { useUIStore } from '../../stores/uiStore';
import { useTransferStore } from '../../stores/transferStore';

function makeAudioBuffer(durationSec = 1, sampleRate = 48000, channels = 1): AudioBuffer {
  const length = Math.max(1, Math.round(durationSec * sampleRate));
  const data = new Float32Array(length);
  data[0] = 0.25;
  return {
    duration: durationSec,
    length,
    numberOfChannels: channels,
    sampleRate,
    getChannelData: () => data,
    copyFromChannel: vi.fn(),
    copyToChannel: vi.fn(),
  } as unknown as AudioBuffer;
}

function makeSound(overrides: Partial<SoundboardSound> = {}): SoundboardSound {
  return {
    id: 'snd-edit-1',
    scopeType: 'instance',
    scopeId: 'instance',
    name: 'Existing Horn',
    emoji: '📯',
    folder: null,
    fileUrl: '/api/soundboard/files/existing.wav',
    durationMs: 1000,
    position: 0,
    uploadedBy: 'admin-1',
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

function stubOfflineAudioDecoder(buffer: AudioBuffer): void {
  class StubOfflineAudioContext {
    decodeAudioData = vi.fn().mockResolvedValue(buffer);
  }
  vi.stubGlobal('OfflineAudioContext', StubOfflineAudioContext);
}

describe('SoundboardEditorModal (R2 upload & error handling)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.trimOverride = null;
    useUIStore.setState({ toasts: [], isMobile: false });
    stubOfflineAudioDecoder(makeAudioBuffer(1));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows soundboard.importFailedTooLarge and skips create when trimAndNormalizeToWav produces a blob > 5 MB', async () => {
    const user = userEvent.setup({ delay: null });
    const oversizedBlob = new Blob([new Uint8Array(MAX_SOUNDBOARD_BYTES + 1)], { type: 'audio/wav' });
    mocks.trimOverride = () => ({ blob: oversizedBlob, durationMs: 10_000 });

    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <SoundboardEditorModal
        isOpen
        scopeType="instance"
        scopeId={null}
        origin=""
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const clipFile = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'huge-clip.wav', {
      type: 'audio/wav',
    });
    await user.upload(fileInput, clipFile);

    await screen.findByText('Trim clip (max 10s)');

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Sound file exceeds the maximum allowed size.')).toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows soundboard.importFailedTooLarge and skips update when editing audio produces a blob > 5 MB', async () => {
    const user = userEvent.setup({ delay: null });
    const oversizedBlob = new Blob([new Uint8Array(MAX_SOUNDBOARD_BYTES + 64)], { type: 'audio/wav' });
    mocks.trimOverride = () => ({ blob: oversizedBlob, durationMs: 10_000 });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), {
          status: 200,
          headers: { 'content-type': 'audio/wav' },
        }),
      ),
    );

    const onSaved = vi.fn();
    const onClose = vi.fn();

    render(
      <SoundboardEditorModal
        isOpen
        scopeType="instance"
        scopeId={null}
        origin=""
        initialSound={makeSound()}
        onClose={onClose}
        onSaved={onSaved}
      />,
    );

    await screen.findByText('Trim clip (max 10s)');

    // Replace audio to mark audioDirty=true and trigger WAV re-encoding on save.
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const replacement = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'replacement.wav', {
      type: 'audio/wav',
    });
    await user.upload(fileInput, replacement);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Sound file exceeds the maximum allowed size.')).toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders localized coded HttpError messages and falls back to soundboard.saveFailed instead of leaking raw Internal Server Error', async () => {
    const user = userEvent.setup({ delay: null });

    render(
      <SoundboardEditorModal
        isOpen
        scopeType="instance"
        scopeId={null}
        origin=""
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    const clipFile = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'airhorn.wav', {
      type: 'audio/wav',
    });
    await user.upload(fileInput, clipFile);
    await screen.findByText('Trim clip (max 10s)');

    // 1. Coded 400 validation_failed -> localized error from errors:validation_failed
    mocks.create.mockRejectedValueOnce(new HttpError(400, 'Validation failed', null, 'validation_failed'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Some of the information is not valid.')).toBeInTheDocument();

    // 2. Coded 500 internal_error -> localized error from errors:internal_error (not raw "Internal Server Error")
    mocks.create.mockRejectedValueOnce(new HttpError(500, 'Internal Server Error', null, 'internal_error'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Something went wrong on the server. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(/Internal Server Error/i)).not.toBeInTheDocument();

    // 3. Uncoded Error('Internal Server Error') -> localized fallback soundboard.saveFailed
    mocks.create.mockRejectedValueOnce(new Error('Internal Server Error'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Could not save sound.')).toBeInTheDocument();
    expect(screen.queryByText(/Internal Server Error/i)).not.toBeInTheDocument();

    // 4. Uncoded HttpError(500, 'Internal Server Error') without code -> localized fallback soundboard.saveFailed
    mocks.create.mockRejectedValueOnce(new HttpError(500, 'Internal Server Error'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(mocks.create).toHaveBeenCalledTimes(4);
    });
    expect(screen.getByText('Could not save sound.')).toBeInTheDocument();
    expect(screen.queryByText(/Internal Server Error/i)).not.toBeInTheDocument();
  });

  it('uploads audio via chunked TUS and commits lightweight JSON attachmentId when authenticated', async () => {
    const user = userEvent.setup({ delay: null });
    localStorage.setItem('backspace_token', 'tok-soundboard-test');
    const savedSound = makeSound({ id: 'snd-tus-1', name: 'airhorn' });
    mocks.create.mockResolvedValueOnce(savedSound);

    const startUploadSpy = vi.spyOn(useTransferStore.getState(), 'startUpload').mockImplementation(async () => {
      const nextMap = new Map(useTransferStore.getState().transfers);
      nextMap.set('tr-sb-1', {
        id: 'tr-sb-1',
        type: 'upload',
        state: 'completed',
        file: { name: 'airhorn.wav', size: 64, mimetype: 'audio/wav' },
        progress: { loaded: 64, total: 64 },
        tray: false,
        attachmentId: 'att-sb-123',
        attachmentFilename: 'airhorn.wav',
      });
      useTransferStore.setState({ transfers: nextMap });
      return 'tr-sb-1';
    });

    const onSaved = vi.fn();
    const onClose = vi.fn();

    try {
      render(
        <SoundboardEditorModal
          isOpen
          scopeType="instance"
          scopeId={null}
          origin=""
          onClose={onClose}
          onSaved={onSaved}
        />,
      );

      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      const clipFile = new File([new Uint8Array([0x52, 0x49, 0x46, 0x46])], 'airhorn.wav', {
        type: 'audio/wav',
      });
      await user.upload(fileInput, clipFile);
      await screen.findByText('Trim clip (max 10s)');

      await user.click(screen.getByRole('button', { name: 'Save' }));

      await waitFor(() => {
        expect(mocks.create).toHaveBeenCalledTimes(1);
      });
      expect(startUploadSpy).toHaveBeenCalledWith(
        expect.any(File),
        expect.objectContaining({ tray: false, chunkSize: 512 * 1024 }),
      );
      const createArg = mocks.create.mock.calls[0]![0];
      expect(createArg).not.toBeInstanceOf(FormData);
      expect(createArg).toMatchObject({
        attachmentId: 'att-sb-123',
        scopeType: 'instance',
      });
      expect(onSaved).toHaveBeenCalledWith(savedSound);
      expect(onClose).toHaveBeenCalled();
    } finally {
      localStorage.removeItem('backspace_token');
      useTransferStore.setState({ transfers: new Map() });
    }
  });
});

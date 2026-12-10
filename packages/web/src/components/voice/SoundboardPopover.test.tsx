import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { SoundboardListResponse, SoundboardSound, User } from '@backspace/shared';
import { HttpError, type SoundboardJsonCreateInput } from '../../api/client';

const mocks = vi.hoisted(() => ({
  list: vi.fn<(params?: { spaceId?: string; includeHidden?: boolean }) => Promise<SoundboardListResponse>>(),
  create: vi.fn<(data: FormData | SoundboardJsonCreateInput) => Promise<SoundboardSound>>(),
  promote: vi.fn<(id: string) => Promise<SoundboardSound>>(),
  playSoundUrl: vi.fn(),
  setSoundboardVolume: vi.fn(),
  publishData: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      soundboard: {
        ...actual.api.soundboard,
        list: (...args: Parameters<typeof actual.api.soundboard.list>) => mocks.list(...args),
        create: (...args: Parameters<typeof actual.api.soundboard.create>) => mocks.create(...args),
        promote: (...args: Parameters<typeof actual.api.soundboard.promote>) => mocks.promote(...args),
      },
    },
  };
});

vi.mock('../../audio/AudioManager', () => ({
  AudioManager: {
    getInstance: () => ({
      playSoundUrl: mocks.playSoundUrl,
      setSoundboardVolume: mocks.setSoundboardVolume,
    }),
  },
}));

vi.mock('../../hooks/useLiveKit', () => ({
  getActiveRoom: () => ({
    localParticipant: {
      identity: 'user-1:session',
      publishData: mocks.publishData,
    },
  }),
}));

import {
  importSoundToInstance,
  isLocalSoundboardOrigin,
  sniffAudioMime,
  SoundboardPopover,
} from './SoundboardPopover';
import { SoundboardManagerPanel } from './SoundboardManagerPanel';
import { useAuthStore } from '../../stores/authStore';
import { useVoiceStore } from '../../stores/voiceStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { useUIStore } from '../../stores/uiStore';

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 'user-1',
    username: 'admin',
    displayName: 'Admin',
    avatar: null,
    banner: null,
    accentColor: null,
    avatarColor: null,
    bio: null,
    status: 'online',
    customStatus: null,
    isAdmin: false,
    createdAt: 1_700_000_000_000,
    homeInstance: null,
    homeUserId: null,
    replicatedInstances: [],
    ...overrides,
  };
}

function makeSound(overrides: Partial<SoundboardSound> = {}): SoundboardSound {
  return {
    id: 'snd-1',
    scopeType: 'instance',
    scopeId: 'instance',
    name: 'Bell',
    emoji: '🔔',
    folder: null,
    fileUrl: '/api/soundboard/files/bell.wav',
    durationMs: 1000,
    position: 0,
    uploadedBy: 'admin-1',
    createdAt: 1_700_000_000_000,
    ...overrides,
  };
}

const INSTANCE_SOUND = makeSound({
  id: 'inst-1',
  scopeType: 'instance',
  scopeId: 'instance',
  name: 'Instance Bell',
  emoji: '🔔',
  folder: null,
  fileUrl: '/api/soundboard/files/bell.wav',
});

const SPACE_MEME_1 = makeSound({
  id: 'space-m1',
  scopeType: 'space',
  scopeId: 'space-1',
  name: 'Air:Horn / Test?',
  emoji: '📯',
  folder: 'Memes',
  fileUrl: '/api/soundboard/files/horn.mp3',
  position: 0,
});

const SPACE_MEME_2 = makeSound({
  id: 'space-m2',
  scopeType: 'space',
  scopeId: 'space-1',
  name: 'Rimshot',
  emoji: '🥁',
  folder: 'Memes',
  fileUrl: '/api/soundboard/files/rimshot.ogg',
  position: 1,
});

const SPACE_UNGROUPED = makeSound({
  id: 'space-u1',
  scopeType: 'space',
  scopeId: 'space-1',
  name: 'Applause',
  emoji: '👏',
  folder: null,
  fileUrl: '/api/soundboard/files/applause.wav',
  position: 2,
});

function buildListResponse(overrides: Partial<SoundboardListResponse> = {}): SoundboardListResponse {
  return {
    instanceSounds: [INSTANCE_SOUND],
    scopedSounds: [SPACE_MEME_1, SPACE_MEME_2, SPACE_UNGROUPED],
    canManageInstance: false,
    canManageScope: false,
    soundboardEnabled: true,
    maxSoundsPerScope: 32,
    maxConcurrentSounds: 3,
    ...overrides,
  };
}

let origCreateObjectURL: typeof URL.createObjectURL | undefined;
let origRevokeObjectURL: typeof URL.revokeObjectURL | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  origCreateObjectURL = URL.createObjectURL;
  origRevokeObjectURL = URL.revokeObjectURL;

  mocks.playSoundUrl.mockResolvedValue({
    source: { addEventListener: vi.fn() },
  });
  mocks.publishData.mockResolvedValue(undefined);
  mocks.list.mockResolvedValue(buildListResponse());

  useAuthStore.setState({ user: null });
  useUIStore.setState({ toasts: [] });
  useSpaceStore.setState({
    channelToSpaceMap: new Map([['vc-1', 'space-1']]),
    channelOriginMap: new Map([['vc-1', '']]),
  });
  useVoiceStore.setState({
    currentVoiceChannelId: 'vc-1',
    activeDmCall: null,
    isDeafened: false,
    soundboardVolume: 100,
    soundboardMuted: false,
    soundboardMutedSoundIds: new Set(),
    activeSoundboardClips: new Map(),
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (origCreateObjectURL) {
    URL.createObjectURL = origCreateObjectURL;
  }
  if (origRevokeObjectURL) {
    URL.revokeObjectURL = origRevokeObjectURL;
  }
});

describe('SoundboardPopover', () => {
  it('keeps individual sound effect play buttons clean and uncluttered in normal mode', async () => {
    mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: true }));

    render(<SoundboardPopover isOpen onClose={vi.fn()} />);

    const bellBtn = await screen.findByRole('button', { name: /Instance Bell/i });
    const hornBtn = screen.getByRole('button', { name: /Air:Horn \/ Test\?/i });

    // Only emoji + name spans inside the play button, no extra icons or nested buttons.
    expect(bellBtn.querySelectorAll('svg')).toHaveLength(0);
    expect(bellBtn.querySelectorAll('span')).toHaveLength(2);
    expect(bellBtn.textContent).toBe('🔔Instance Bell');

    expect(hornBtn.querySelectorAll('svg')).toHaveLength(0);
    expect(hornBtn.querySelectorAll('span')).toHaveLength(2);
    expect(hornBtn.textContent).toBe('📯Air:Horn / Test?');

    // Normal click plays audio and broadcasts via DataChannel.
    fireEvent.click(bellBtn);
    await waitFor(() => {
      expect(mocks.playSoundUrl).toHaveBeenCalledWith('/api/soundboard/files/bell.wav', { volume: 1 });
      expect(mocks.publishData).toHaveBeenCalledTimes(1);
    });
  });

  describe('R2: Download mode', () => {
    it('places download toggle alongside block mode, enforces mutual exclusivity, and downloads audio as a Blob without playing', async () => {
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: true }));

      const audioBytes = new Uint8Array([1, 2, 3, 4]);
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(audioBytes, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const createObjectUrlMock = vi.fn(() => 'blob:mock-audio-url');
      URL.createObjectURL = createObjectUrlMock;
      URL.revokeObjectURL = vi.fn();

      const clickedDownloads: Array<{ href: string; download: string }> = [];
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
        clickedDownloads.push({ href: this.href, download: this.download });
      });

      render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Air:Horn \/ Test\?/i });

      const blockToggle = screen.getByRole('button', { name: 'Block mode (mute individual sounds)' });
      const downloadToggle = screen.getByRole('button', { name: 'Download mode (save sound files)' });
      const importToggle = screen.getByRole('button', { name: 'Import mode (copy space sounds to instance)' });

      // Top-bar buttons sit in the same header action group.
      expect(blockToggle.parentElement).toBe(downloadToggle.parentElement);
      expect(downloadToggle).toHaveAttribute('aria-pressed', 'false');

      // Activate block mode first, then toggle download mode to verify mutual exclusivity.
      fireEvent.click(blockToggle);
      expect(blockToggle).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(downloadToggle);
      expect(downloadToggle).toHaveAttribute('aria-pressed', 'true');
      expect(blockToggle).toHaveAttribute('aria-pressed', 'false');
      expect(importToggle).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByText('Download mode: click a sound to save its audio')).toBeInTheDocument();

      // Clicking a sound fetches fileUrl as Blob and triggers <a download="<sanitized>.<ext>"> without playing.
      fireEvent.click(screen.getByRole('button', { name: /Air:Horn \/ Test\?/i }));

      await waitFor(() => {
        expect(clickedDownloads).toEqual([
          { href: 'blob:mock-audio-url', download: 'Air_Horn _ Test_.mp3' },
        ]);
      });
      expect(fetchMock).toHaveBeenCalledWith('/api/soundboard/files/horn.mp3');
      expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
      expect(mocks.playSoundUrl).not.toHaveBeenCalled();
      expect(mocks.publishData).not.toHaveBeenCalled();

      // Toggling import mode clears download mode.
      fireEvent.click(importToggle);
      expect(importToggle).toHaveAttribute('aria-pressed', 'true');
      expect(downloadToggle).toHaveAttribute('aria-pressed', 'false');
      expect(screen.queryByText('Download mode: click a sound to save its audio')).not.toBeInTheDocument();
    });
  });

  describe('R3: Import-to-instance mode', () => {
    it('hides the import button when user lacks canManageInstance, in DM calls, or when there are no space sounds', async () => {
      // Case 1: non-admin in a space with space sounds
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: false }));
      const { unmount } = render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Instance Bell/i });
      expect(screen.queryByRole('button', { name: /Import mode/i })).not.toBeInTheDocument();
      unmount();

      // Case 2: admin in a DM call (spaceId === null)
      useVoiceStore.setState({
        currentVoiceChannelId: null,
        activeDmCall: { dmChannelId: 'dm-1' },
      });
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: true, scopedSounds: [] }));
      const { unmount: unmountDm } = render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Instance Bell/i });
      expect(screen.queryByRole('button', { name: /Import mode/i })).not.toBeInTheDocument();
      unmountDm();

      // Case 3: admin in a space with no custom space sounds
      useVoiceStore.setState({
        currentVoiceChannelId: 'vc-1',
        activeDmCall: null,
      });
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: true, scopedSounds: [] }));
      render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByText('No sounds added yet.');
      expect(screen.queryByRole('button', { name: /Import mode/i })).not.toBeInTheDocument();
    });

    it('promotes a space sound without folder, disables instance sounds, refreshes catalog, and auto-resets if eligibility becomes false', async () => {
      const promotedSound = makeSound({
        id: 'inst-promoted',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Applause',
        emoji: '👏',
        folder: null,
        fileUrl: '/api/soundboard/files/promoted.wav',
      });

      mocks.list
        .mockResolvedValueOnce(buildListResponse({ canManageInstance: true }))
        .mockResolvedValueOnce(buildListResponse({
          canManageInstance: true,
          instanceSounds: [INSTANCE_SOUND, promotedSound],
        }));
      mocks.promote.mockResolvedValue(promotedSound);

      render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Applause/i });

      const importToggle = screen.getByRole('button', { name: 'Import mode (copy space sounds to instance)' });
      fireEvent.click(importToggle);

      expect(importToggle).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Import mode: click a space sound to copy it to the instance')).toBeInTheDocument();

      // Instance sounds are disabled in import mode; space sounds remain enabled.
      const instanceBtn = screen.getByRole('button', { name: /Instance Bell/i });
      const applauseBtn = screen.getByRole('button', { name: /Applause/i });
      expect(instanceBtn).toBeDisabled();
      expect(applauseBtn).toBeEnabled();

      // Clicking a space sound calls promote(id) and refreshes fetchSounds(true).
      fireEvent.click(applauseBtn);
      await waitFor(() => {
        expect(mocks.promote).toHaveBeenCalledWith('space-u1');
        expect(mocks.list).toHaveBeenCalledTimes(2);
      });
      expect(mocks.playSoundUrl).not.toHaveBeenCalled();
      expect(useUIStore.getState().toasts.some((t) => t.message === 'Copied "Applause" to instance sounds.' && t.type === 'success')).toBe(true);

      // Auto-reset: switching to a DM call while open disables eligibility and resets importMode.
      mocks.list.mockResolvedValueOnce(buildListResponse({ canManageInstance: true, scopedSounds: [] }));
      act(() => {
        useVoiceStore.setState({
          currentVoiceChannelId: null,
          activeDmCall: { dmChannelId: 'dm-1' },
        });
      });

      await waitFor(() => {
        expect(screen.queryByText('Import mode: click a space sound to copy it to the instance')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Import mode/i })).not.toBeInTheDocument();
      });

      // Returning to the space call must keep importMode reset (not stale-active).
      mocks.list.mockResolvedValueOnce(buildListResponse({ canManageInstance: true }));
      act(() => {
        useVoiceStore.setState({
          currentVoiceChannelId: 'vc-1',
          activeDmCall: null,
        });
      });

      const restoredToggle = await screen.findByRole('button', { name: 'Import mode (copy space sounds to instance)' });
      expect(restoredToggle).toHaveAttribute('aria-pressed', 'false');
    });

    it('supports federated space import for home admins using FormData with extensioned filename and hides it when user is not home admin', async () => {
      useSpaceStore.setState({
        channelToSpaceMap: new Map([['vc-1', 'space-1']]),
        channelOriginMap: new Map([['vc-1', 'https://remote.example']]),
      });

      // Remote host reports canManageInstance=true, but home user is NOT admin -> hidden.
      useAuthStore.setState({ user: makeUser({ isAdmin: false }) });
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: true }));
      const { unmount } = render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Applause/i });
      expect(screen.queryByRole('button', { name: /Import mode/i })).not.toBeInTheDocument();
      unmount();

      // Home user IS admin, even when remote host reports canManageInstance=false -> visible and imports via home api.soundboard.create.
      useAuthStore.setState({ user: makeUser({ isAdmin: true }) });
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: false }));

      const importedSound = makeSound({
        id: 'home-inst-1',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Rimshot',
        emoji: '🥁',
        folder: null,
        fileUrl: '/api/soundboard/files/imported.mp3',
      });
      mocks.create.mockResolvedValue(importedSound);

      // URL without extension to also verify MIME fallback extension (audio/mp3 -> .mp3).
      const noExtRemoteSound = makeSound({
        id: 'space-no-ext',
        scopeType: 'space',
        scopeId: 'space-1',
        name: 'Rimshot',
        emoji: '🥁',
        folder: null,
        fileUrl: '/api/soundboard/files/raw-clip',
        durationMs: 1450,
      });
      mocks.list.mockResolvedValue(buildListResponse({
        canManageInstance: false,
        scopedSounds: [SPACE_MEME_1, noExtRemoteSound],
      }));

      const audioBytes = new Uint8Array([10, 20, 30, 40]);
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(audioBytes, { status: 200, headers: { 'content-type': 'audio/mp3' } }),
      );
      vi.stubGlobal('fetch', fetchMock);

      render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Rimshot/i });

      const importToggle = screen.getByRole('button', { name: 'Import mode (copy space sounds to instance)' });
      fireEvent.click(importToggle);
      fireEvent.click(screen.getByRole('button', { name: /Rimshot/i }));

      await waitFor(() => {
        expect(mocks.create).toHaveBeenCalledTimes(1);
      });
      expect(mocks.promote).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledWith('https://remote.example/api/soundboard/files/raw-clip');

      const sentFormData = mocks.create.mock.calls[0]![0];
      expect(sentFormData.get('name')).toBe('Rimshot');
      expect(sentFormData.get('emoji')).toBe('🥁');
      expect(sentFormData.get('durationMs')).toBe('1450');
      expect(sentFormData.get('scopeType')).toBe('instance');
      const uploadedFile = sentFormData.get('file') as File;
      expect(uploadedFile).toBeInstanceOf(File);
      expect(uploadedFile.name).toBe('raw-clip.mp3');

      expect(useUIStore.getState().toasts.some((t) => t.message === 'Copied "Rimshot" to instance sounds.' && t.type === 'success')).toBe(true);
    });

    it('handles cross-realm foreign Blob responses without failing jsdom FormData.append (Node 22 regression)', async () => {
      const audioBytes = new Uint8Array([1, 2, 3, 4]);
      const imported = makeSound({
        id: 'home-inst-cross-realm',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Rimshot',
        emoji: '🥁',
        folder: null,
        fileUrl: '/api/soundboard/files/raw-clip.mp3',
      });
      mocks.create.mockResolvedValue(imported);
      // Simulate a foreign-realm Blob (e.g. Node 22 Undici Blob inside jsdom) that is NOT `instanceof window.Blob`.
      const foreignBlob = {
        size: audioBytes.byteLength,
        type: 'audio/mp3',
        arrayBuffer: async () => audioBytes.buffer.slice(0),
      };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => null },
        blob: async () => foreignBlob,
      }));

      const noExtSound = makeSound({
        id: 'space-cross',
        scopeType: 'space',
        scopeId: 'space-1',
        name: 'Rimshot',
        emoji: '🥁',
        fileUrl: '/api/soundboard/files/raw-clip',
        durationMs: 900,
      });

      const res = await importSoundToInstance(noExtSound, 'https://remote.example');
      expect(res.id).toBe('home-inst-cross-realm');
      expect(mocks.create).toHaveBeenCalledTimes(1);
      const sentFormData = mocks.create.mock.calls[0]![0] as FormData;
      const uploadedFile = sentFormData.get('file') as File;
      expect(uploadedFile).toBeInstanceOf(File);
      expect(uploadedFile.name).toBe('raw-clip.mp3');
      expect(uploadedFile.type).toBe('audio/mp3');
    });

    it('sniffs audio magic bytes in importSoundToInstance when URL has no extension and Content-Type is generic', async () => {
      const cases: Array<{ label: string; bytes: Uint8Array; headerMime: string; expectedExt: string; expectedMime: string }> = [
        {
          label: 'WAV (RIFF..WAVE)',
          bytes: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45, 0x66, 0x6d, 0x74, 0x20]),
          headerMime: 'application/octet-stream',
          expectedExt: 'wav',
          expectedMime: 'audio/wav',
        },
        {
          label: 'MP3 (ID3)',
          bytes: new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
          headerMime: 'text/plain',
          expectedExt: 'mp3',
          expectedMime: 'audio/mpeg',
        },
        {
          label: 'MP3 (MPEG frame sync)',
          bytes: new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00]),
          headerMime: 'application/octet-stream',
          expectedExt: 'mp3',
          expectedMime: 'audio/mpeg',
        },
        {
          label: 'AAC (ADTS)',
          bytes: new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0x00, 0x1f]),
          headerMime: 'application/octet-stream',
          expectedExt: 'aac',
          expectedMime: 'audio/aac',
        },
        {
          label: 'OGG (OggS)',
          bytes: new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]),
          headerMime: 'application/octet-stream',
          expectedExt: 'ogg',
          expectedMime: 'audio/ogg',
        },
        {
          label: 'FLAC (fLaC)',
          bytes: new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0x00, 0x00]),
          headerMime: 'text/plain',
          expectedExt: 'flac',
          expectedMime: 'audio/flac',
        },
        {
          label: 'MP4/M4A (ftyp)',
          bytes: new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20]),
          headerMime: 'application/octet-stream',
          expectedExt: 'm4a',
          expectedMime: 'audio/mp4',
        },
        {
          label: 'WebM (EBML)',
          bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]),
          headerMime: 'application/octet-stream',
          expectedExt: 'webm',
          expectedMime: 'audio/webm',
        },
      ];

      for (const testCase of cases) {
        mocks.create.mockClear();
        mocks.create.mockResolvedValueOnce(makeSound({
          id: `sniffed-${testCase.expectedExt}`,
          scopeType: 'instance',
          scopeId: 'instance',
          fileUrl: `/api/soundboard/files/sniffed.${testCase.expectedExt}`,
        }));

        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
          new Response(new Uint8Array(testCase.bytes), {
            status: 200,
            headers: { 'content-type': testCase.headerMime },
          }),
        ));

        const noExtSound = makeSound({
          id: `space-${testCase.expectedExt}`,
          scopeType: 'space',
          scopeId: 'space-1',
          name: testCase.label,
          emoji: '🎵',
          fileUrl: '/api/soundboard/files/raw-clip',
          durationMs: 750,
        });

        await importSoundToInstance(noExtSound, 'https://remote.example');
        expect(mocks.create).toHaveBeenCalledTimes(1);
        const sentFormData = mocks.create.mock.calls[0]![0] as FormData;
        const uploadedFile = sentFormData.get('file') as File;
        expect(uploadedFile).toBeInstanceOf(File);
        expect(uploadedFile.name).toBe(`raw-clip.${testCase.expectedExt}`);
        expect(uploadedFile.type).toBe(testCase.expectedMime);
      }

      expect(sniffAudioMime(new Uint8Array([1, 2, 3, 4]).buffer)).toBeNull();
    });

    it('surfaces localized error toasts for 403, 404, 413, 400, and generic failures', async () => {
      useAuthStore.setState({ user: makeUser({ isAdmin: true }) });
      mocks.list.mockResolvedValue(buildListResponse({ canManageInstance: true }));

      render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Applause/i });
      fireEvent.click(screen.getByRole('button', { name: 'Import mode (copy space sounds to instance)' }));

      const cases: Array<{ err: unknown; expectedMsg: string }> = [
        {
          err: new HttpError(403, 'Forbidden', null, 'forbidden'),
          expectedMsg: "You don't have permission to import sounds to this instance.",
        },
        {
          err: new HttpError(404, 'Not found', null, 'not_found'),
          expectedMsg: 'Source sound file could not be found.',
        },
        {
          err: new HttpError(413, 'Payload too large', null, 'validation_failed'),
          expectedMsg: 'Sound file exceeds the maximum allowed size.',
        },
        {
          err: new HttpError(400, 'Validation failed', null, 'validation_failed'),
          expectedMsg: 'Invalid sound file or metadata for import.',
        },
        {
          err: new Error('Network down'),
          expectedMsg: 'Could not import sound to instance: Network down',
        },
      ];

      for (const { err, expectedMsg } of cases) {
        useUIStore.setState({ toasts: [] });
        mocks.promote.mockRejectedValueOnce(err);
        fireEvent.click(screen.getByRole('button', { name: /Applause/i }));
        await waitFor(() => {
          expect(useUIStore.getState().toasts.some((t) => t.message === expectedMsg && t.type === 'warning')).toBe(true);
        });
      }
    });

    it('renders inline import-to-instance action on space rows in SoundboardManagerPanel for home admins', async () => {
      useAuthStore.setState({ user: makeUser({ isAdmin: true }) });
      mocks.list.mockResolvedValue(buildListResponse({ canManageScope: true, canManageInstance: false }));
      mocks.promote.mockResolvedValue(makeSound({
        id: 'inst-from-mgr',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Applause',
        emoji: '👏',
        folder: null,
      }));

      render(<SoundboardManagerPanel scopeType="space" scopeId="space-1" origin="" />);
      await screen.findByText('Applause');

      const importButtons = screen.getAllByRole('button', { name: 'Import to instance' });
      // Only space sound rows get the inline import action, not the instance override row.
      expect(importButtons).toHaveLength(3);

      fireEvent.click(importButtons[0]!);
      await waitFor(() => {
        expect(mocks.promote).toHaveBeenCalledTimes(1);
      });
      expect(useUIStore.getState().toasts.some((t) => t.message === 'Copied "Applause" to instance sounds.' && t.type === 'success')).toBe(true);
    });

    it('treats window.location.origin as local origin and routes import through promote()', async () => {
      expect(isLocalSoundboardOrigin('')).toBe(true);
      expect(isLocalSoundboardOrigin(window.location.origin)).toBe(true);
      expect(isLocalSoundboardOrigin('https://remote.example')).toBe(false);

      const promoted = makeSound({
        id: 'inst-local-origin',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Applause',
        emoji: '👏',
        folder: null,
      });
      mocks.promote.mockResolvedValueOnce(promoted);

      const result = await importSoundToInstance(SPACE_UNGROUPED, window.location.origin);
      expect(result.id).toBe('inst-local-origin');
      expect(mocks.promote).toHaveBeenCalledWith(SPACE_UNGROUPED.id);
      expect(mocks.create).not.toHaveBeenCalled();
    });

    it('falls back to JSON { sourceSoundId } and then fetch+upload when local promote() returns 500 internal_error', async () => {
      // Fallback 1: promote 500 -> create({ sourceSoundId }) succeeds
      mocks.promote.mockRejectedValueOnce(new HttpError(500, 'Something went wrong on the server', null, 'internal_error'));
      const cloned = makeSound({
        id: 'inst-cloned-json',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Applause',
        emoji: '👏',
        folder: null,
      });
      mocks.create.mockResolvedValueOnce(cloned);

      const firstRes = await importSoundToInstance(SPACE_UNGROUPED, '');
      expect(firstRes.id).toBe('inst-cloned-json');
      expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
        sourceSoundId: SPACE_UNGROUPED.id,
        scopeType: 'instance',
      }));

      // Fallback 2: both promote 500 and create({ sourceSoundId }) 500 -> fetch audio bytes & re-upload
      mocks.promote.mockRejectedValueOnce(new HttpError(500, 'Something went wrong on the server', null, 'internal_error'));
      mocks.create
        .mockRejectedValueOnce(new HttpError(500, 'Something went wrong on the server', null, 'internal_error'))
        .mockResolvedValueOnce(makeSound({
          id: 'inst-reupload-fallback',
          scopeType: 'instance',
          scopeId: 'instance',
          name: 'Applause',
          emoji: '👏',
          folder: null,
        }));

      const wavBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
        new Response(wavBytes, { status: 200, headers: { 'content-type': 'audio/wav' } }),
      ));

      const secondRes = await importSoundToInstance(SPACE_UNGROUPED, '');
      expect(secondRes.id).toBe('inst-reupload-fallback');
      expect(mocks.create).toHaveBeenCalledTimes(3);
      const thirdArg = mocks.create.mock.calls[2]![0];
      expect(thirdArg).toBeInstanceOf(FormData);
    });

    it('shrinks oversized (>900 KB) remote audio imports via OfflineAudioContext before uploading', async () => {
      const oversizedBytes = new Uint8Array(1_200_000).fill(0x11);
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
        new Response(oversizedBytes, { status: 200, headers: { 'content-type': 'audio/wav' } }),
      ));

      const sampleRate = 48_000;
      const length = sampleRate * 10;
      const fakeDecoded = {
        sampleRate,
        length,
        duration: 10,
        numberOfChannels: 2,
        getChannelData: () => new Float32Array(length).fill(0.2),
      } as unknown as AudioBuffer;

      vi.stubGlobal('OfflineAudioContext', class {
        decodeAudioData = vi.fn().mockResolvedValue(fakeDecoded);
      });

      mocks.create.mockResolvedValueOnce(makeSound({
        id: 'inst-shrunk',
        scopeType: 'instance',
        scopeId: 'instance',
        name: 'Big Clip',
        fileUrl: '/api/soundboard/files/shrunk.wav',
      }));

      const bigSound = makeSound({
        id: 'remote-big',
        scopeType: 'space',
        scopeId: 'space-1',
        name: 'Big Clip',
        fileUrl: '/api/soundboard/files/big.wav',
        durationMs: 10_000,
      });

      await importSoundToInstance(bigSound, 'https://remote.example');
      expect(mocks.create).toHaveBeenCalledTimes(1);
      const sentFormData = mocks.create.mock.calls[0]![0] as FormData;
      const uploadedFile = sentFormData.get('file') as File;
      expect(uploadedFile).toBeInstanceOf(File);
      expect(uploadedFile.size).toBeLessThanOrEqual(900 * 1024);
      expect(uploadedFile.name).toBe('big.wav');
    });
  });

  describe('R6: Folder sensitivity in block mode', () => {
    it('renders sibling folder mute toggle in block mode, mutes/unmutes entire folder, preserves collapse/expand, and keeps normal mode clean', async () => {
      mocks.list.mockResolvedValue(buildListResponse());

      render(<SoundboardPopover isOpen onClose={vi.fn()} />);
      await screen.findByRole('button', { name: /Air:Horn \/ Test\?/i });

      // Normal mode: no folder mute button, sound play buttons have no extra SVG.
      expect(screen.queryByRole('button', { name: /Mute all sounds in Memes/i })).not.toBeInTheDocument();
      const collapseBtn = screen.getByRole('button', { name: /Memes/i });
      expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');

      // Enter block mode.
      fireEvent.click(screen.getByRole('button', { name: 'Block mode (mute individual sounds)' }));

      const folderMuteBtn = screen.getByRole('button', { name: 'Mute all sounds in Memes' });
      expect(folderMuteBtn).toHaveAttribute('aria-pressed', 'false');
      // Dedicated sibling button (not nested inside the collapse/expand button).
      expect(collapseBtn.contains(folderMuteBtn)).toBe(false);
      expect(folderMuteBtn.contains(collapseBtn)).toBe(false);
      expect(folderMuteBtn.parentElement).toBe(collapseBtn.parentElement);

      // Click folder mute button -> mutes all sounds in Memes.
      fireEvent.click(folderMuteBtn);
      expect(useVoiceStore.getState().soundboardMutedSoundIds).toEqual(new Set(['space-m1', 'space-m2']));

      const folderUnmuteBtn = screen.getByRole('button', { name: 'Unmute all sounds in Memes' });
      expect(folderUnmuteBtn).toHaveAttribute('aria-pressed', 'true');
      expect(within(collapseBtn).getByText('2/2')).toBeInTheDocument();

      // Folder collapse/expand still works in block mode.
      fireEvent.click(collapseBtn);
      expect(collapseBtn).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('button', { name: /Rimshot/i })).not.toBeInTheDocument();

      fireEvent.click(collapseBtn);
      expect(collapseBtn).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByRole('button', { name: /Rimshot/i })).toBeInTheDocument();

      // Exit block mode -> normal mode reflects mute state cleanly without cluttering play buttons.
      fireEvent.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByRole('button', { name: /Unmute all sounds in Memes/i })).not.toBeInTheDocument();
      expect(within(collapseBtn).getByText('2/2')).toBeInTheDocument();
      const hornNormalBtn = screen.getByRole('button', { name: /Air:Horn \/ Test\?/i });
      expect(hornNormalBtn.querySelectorAll('svg')).toHaveLength(0);

      // Re-enter block mode, unmute one sound via individual click, verify partial state (1/2) then re-mute all.
      fireEvent.click(screen.getByRole('button', { name: 'Block mode (mute individual sounds)' }));
      fireEvent.click(screen.getByRole('button', { name: /Rimshot/i }));
      expect(useVoiceStore.getState().soundboardMutedSoundIds).toEqual(new Set(['space-m1']));
      expect(within(collapseBtn).getByText('1/2')).toBeInTheDocument();

      const partialFolderBtn = screen.getByRole('button', { name: 'Mute all sounds in Memes' });
      expect(partialFolderBtn).toHaveAttribute('aria-pressed', 'false');

      // Clicking partial folder button mutes all folder sounds; clicking again unmutes all folder sounds.
      fireEvent.click(partialFolderBtn);
      expect(useVoiceStore.getState().soundboardMutedSoundIds).toEqual(new Set(['space-m1', 'space-m2']));
      fireEvent.click(screen.getByRole('button', { name: 'Unmute all sounds in Memes' }));
      expect(useVoiceStore.getState().soundboardMutedSoundIds).toEqual(new Set());
      expect(within(collapseBtn).getByText('2')).toBeInTheDocument();
    });
  });
});

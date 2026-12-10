import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { writeFile } from 'node:fs/promises';

const mocks = vi.hoisted(() => ({
  checkFfmpeg: vi.fn<() => Promise<boolean>>(),
  execFile: vi.fn(),
  dbSelectGet: vi.fn(),
  dbSelectAll: vi.fn(),
  dbInsertRun: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  mkdir: vi.fn(),
}));

vi.mock('../utils/thumbnail.js', () => ({
  checkFfmpeg: () => mocks.checkFfmpeg(),
}));

vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => mocks.execFile(...args),
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = 'admin-1';
  },
}));

vi.mock('drizzle-orm', () => ({
  and: (...args: unknown[]) => args,
  asc: (col: unknown) => col,
  eq: (a: unknown, b: unknown) => [a, b],
}));

vi.mock('../db/index.js', () => ({
  schema: {
    users: { id: 'users.id', isAdmin: 'users.isAdmin' },
    soundboardSounds: {
      id: 'sb.id',
      scopeType: 'sb.scopeType',
      scopeId: 'sb.scopeId',
      position: 'sb.position',
    },
  },
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          get: () => mocks.dbSelectGet(),
          all: () => mocks.dbSelectAll(),
        }),
      }),
    }),
    insert: () => ({
      values: () => ({
        run: () => mocks.dbInsertRun(),
      }),
    }),
  }),
}));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: (...args: Parameters<typeof actual.readFile>) =>
      mocks.readFile.getMockImplementation()
        ? mocks.readFile(...args)
        : actual.readFile(...args),
    writeFile: (...args: Parameters<typeof actual.writeFile>) =>
      mocks.writeFile.getMockImplementation()
        ? mocks.writeFile(...args)
        : actual.writeFile(...args),
    mkdir: (...args: Parameters<typeof actual.mkdir>) => mocks.mkdir(...args),
  };
});

import {
  isRealUncompressedAudio,
  soundboardRoutes,
  tryTranscodeSoundboardToOpus,
} from './soundboard.js';
import { setWorkerId } from '../utils/snowflake.js';

function makeWavHeaderBuffer(size = 64): Buffer {
  const buf = Buffer.alloc(size);
  buf.write('RIFF', 0, 'ascii');
  buf.write('WAVE', 8, 'ascii');
  return buf;
}

describe('soundboard route helpers & promote body handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readFile.mockReset();
    mocks.writeFile.mockReset();
    setWorkerId(0);
    mocks.checkFfmpeg.mockResolvedValue(true);
    mocks.mkdir.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects real uncompressed WAV and FLAC headers', () => {
    expect(isRealUncompressedAudio(makeWavHeaderBuffer(64), 'wav')).toBe(true);
    expect(isRealUncompressedAudio(Buffer.from('not-a-wav'), 'wav')).toBe(false);

    const flac = Buffer.alloc(48);
    flac.write('fLaC', 0, 'ascii');
    expect(isRealUncompressedAudio(flac, 'flac')).toBe(true);
    expect(isRealUncompressedAudio(Buffer.from('fLaC'), 'flac')).toBe(false);
    expect(isRealUncompressedAudio(makeWavHeaderBuffer(64), 'mp3')).toBe(false);
  });

  it('transcodes WAV, large compressed files, and durationMs<=0/>10500 to 96k Opus with -t 10', async () => {
    const fakeOpus = Buffer.from('OggS-transcoded-opus');
    mocks.execFile.mockImplementation((_cmd: string, args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
      const outPath = args[args.length - 1]!;
      void writeFile(outPath, fakeOpus).then(() => cb(null), (err) => cb(err as Error));
    });

    // 1) Real WAV
    const wavRes = await tryTranscodeSoundboardToOpus(makeWavHeaderBuffer(128), 'wav', 2000);
    expect(wavRes.ext).toBe('ogg');
    expect(wavRes.buffer.equals(fakeOpus)).toBe(true);
    const wavArgs = mocks.execFile.mock.calls[0]![1] as string[];
    expect(wavArgs).toContain('-t');
    expect(wavArgs).toContain('10');
    expect(wavArgs).toContain('libopus');

    // 2) Large MP3 (> 256 KB)
    mocks.execFile.mockClear();
    const bigMp3 = Buffer.alloc(300 * 1024, 0xaa);
    const mp3Res = await tryTranscodeSoundboardToOpus(bigMp3, 'mp3', 4000);
    expect(mp3Res.ext).toBe('ogg');
    expect(mocks.execFile).toHaveBeenCalledTimes(1);

    // 3) Raw fallback upload with durationMs = 0 (e.g. m4a)
    mocks.execFile.mockClear();
    const rawM4a = Buffer.alloc(1024, 0xbb);
    const m4aRes = await tryTranscodeSoundboardToOpus(rawM4a, 'm4a', 0);
    expect(m4aRes.ext).toBe('ogg');
    expect(mocks.execFile).toHaveBeenCalledTimes(1);

    // 4) Over-10s clip (durationMs = 15000)
    mocks.execFile.mockClear();
    const longMp3 = Buffer.alloc(2048, 0xcc);
    const longRes = await tryTranscodeSoundboardToOpus(longMp3, 'mp3', 15_000);
    expect(longRes.ext).toBe('ogg');
    expect(mocks.execFile).toHaveBeenCalledTimes(1);

    // 5) Small compressed MP3 with valid duration (<= 256 KB, 3000 ms) skips ffmpeg
    mocks.execFile.mockClear();
    const smallMp3 = Buffer.alloc(16 * 1024, 0xdd);
    const smallRes = await tryTranscodeSoundboardToOpus(smallMp3, 'mp3', 3000);
    expect(smallRes.ext).toBe('mp3');
    expect(smallRes.buffer).toBe(smallMp3);
    expect(mocks.execFile).not.toHaveBeenCalled();
  });

  it('falls back gracefully to original buffer if ffmpeg fails on synthetic input', async () => {
    mocks.execFile.mockImplementation((_cmd: string, _args: string[], _opts: unknown, cb: (err: Error | null) => void) => {
      cb(new Error('ffmpeg invalid data'));
    });

    const tinyWav = makeWavHeaderBuffer(64);
    const res = await tryTranscodeSoundboardToOpus(tinyWav, 'wav', 0);
    expect(res.ext).toBe('wav');
    expect(res.buffer).toBe(tinyWav);
  });

  it('POST /api/soundboard/:id/promote accepts both {} JSON body and empty body', async () => {
    mocks.readFile.mockResolvedValue(Buffer.from('OggS-applause'));
    mocks.writeFile.mockResolvedValue(undefined);

    const app = Fastify();
    await app.register(soundboardRoutes);

    const sourceRow = {
      id: 'space-snd-1',
      scopeType: 'space',
      scopeId: 'space-1',
      name: 'Applause',
      emoji: '👏',
      folder: 'Memes',
      fileName: 'applause.ogg',
      mimeType: 'audio/ogg',
      durationMs: 1200,
      position: 0,
      uploadedBy: 'admin-1',
      createdAt: 1_700_000_000_000,
    };

    const createdRow = {
      ...sourceRow,
      id: 'inst-snd-1',
      scopeType: 'instance',
      scopeId: 'instance',
      folder: null,
      fileName: 'promoted.ogg',
    };

    const setupDbForPromote = () => {
      mocks.dbSelectGet
        .mockReturnValueOnce({ isAdmin: 1 }) // isInstanceAdmin
        .mockReturnValueOnce(sourceRow)      // source lookup
        .mockReturnValueOnce(createdRow);    // created lookup
      mocks.dbSelectAll.mockReturnValueOnce([]);
    };

    // Case 1: JSON `{}` body
    setupDbForPromote();
    const resJson = await app.inject({
      method: 'POST',
      url: '/api/soundboard/space-snd-1/promote',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(resJson.statusCode).toBe(201);
    expect(resJson.json().scopeType).toBe('instance');

    // Case 2: Empty body with application/json header + content-length: 0
    setupDbForPromote();
    const resEmpty = await app.inject({
      method: 'POST',
      url: '/api/soundboard/space-snd-1/promote',
      headers: { 'content-type': 'application/json', 'content-length': '0' },
    });
    expect(resEmpty.statusCode).toBe(201);
    expect(resEmpty.json().scopeType).toBe('instance');

    // Case 3: Falls back to shared file reference when writeFile fails with EPERM
    mocks.writeFile.mockRejectedValueOnce(Object.assign(new Error('operation not permitted'), { code: 'EPERM' }));
    setupDbForPromote();
    const resFallback = await app.inject({
      method: 'POST',
      url: '/api/soundboard/space-snd-1/promote',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });
    expect(resFallback.statusCode).toBe(201);
    expect(resFallback.json().scopeType).toBe('instance');

    await app.close();
  });
});

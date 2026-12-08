import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  candidateIpcEndpoints,
  encodeFrame,
  getRichPresenceIpcStatus,
  normalizeActivity,
  resolveAssetUrl,
  startRichPresenceIpcServer,
  stopRichPresenceIpcServer,
  sweepDeadPidConnections,
  tryDecodeFrame,
  type IpcActivityPush,
} from './richPresenceIpc';

const originalFetch = globalThis.fetch;
const originalXdg = process.env['XDG_RUNTIME_DIR'];
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPipeFree(pipePath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect(pipePath);
    sock.once('connect', () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('error', () => {
      sock.destroy();
      resolve(true);
    });
  });
}

function readNextFrame(socket: net.Socket): Promise<{ op: number; payload: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      buf = Buffer.concat([buf, chunk]);
      const decoded = tryDecodeFrame(buf);
      if (decoded) {
        cleanup();
        resolve({ op: decoded.op, payload: (decoded.payload ?? {}) as Record<string, unknown> });
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Timed out waiting for IPC frame'));
    }, 3000);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
    };
    socket.on('data', onData);
    socket.on('error', onError);
  });
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 15));
  }
}

beforeEach(() => {
  if (process.platform !== 'win32') {
    process.env['XDG_RUNTIME_DIR'] = makeTempDir('bs-rpc-ipc-');
  }
});

afterEach(() => {
  stopRichPresenceIpcServer();
  globalThis.fetch = originalFetch;
  if (originalXdg === undefined) {
    delete process.env['XDG_RUNTIME_DIR'];
  } else {
    process.env['XDG_RUNTIME_DIR'] = originalXdg;
  }
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('candidateIpcEndpoints', () => {
  it('produces Windows named pipes \\\\.\\pipe\\discord-ipc-0..9 on win32', () => {
    const winEndpoints = candidateIpcEndpoints('win32');
    expect(winEndpoints).toHaveLength(10);
    expect(winEndpoints[0]).toEqual({ path: '\\\\.\\pipe\\discord-ipc-0', isPipe: true });
    expect(winEndpoints[9]).toEqual({ path: '\\\\.\\pipe\\discord-ipc-9', isPipe: true });
  });

  it('produces Unix socket paths on POSIX platforms', () => {
    const prevXdg = process.env['XDG_RUNTIME_DIR'];
    process.env['XDG_RUNTIME_DIR'] = '/run/user/1000';
    try {
      const posixEndpoints = candidateIpcEndpoints('linux');
      expect(posixEndpoints.length).toBeGreaterThanOrEqual(10);
      expect(posixEndpoints[0]?.isPipe).toBe(false);
      expect(posixEndpoints[0]?.path).toContain('discord-ipc-0');
    } finally {
      if (prevXdg === undefined) delete process.env['XDG_RUNTIME_DIR'];
      else process.env['XDG_RUNTIME_DIR'] = prevXdg;
    }
  });
});

describe('resolveAssetUrl', () => {
  it('accepts safe http/https URLs and decodes mp:external/.../https/...', () => {
    expect(resolveAssetUrl('https://cdn.example.com/icon.png')).toBe('https://cdn.example.com/icon.png');
    expect(resolveAssetUrl('mp:external/abc123/https/media.example.com/cover.jpg')).toBe(
      'https://media.example.com/cover.jpg',
    );
  });

  it('rejects embedded credentials, unsafe schemes, overlong URLs, and bare asset keys', () => {
    expect(resolveAssetUrl('https://user:pass@cdn.example.com/icon.png')).toBeUndefined();
    expect(resolveAssetUrl('mp:external/abc/https/user:pass@cdn.example.com/icon.png')).toBeUndefined();
    expect(resolveAssetUrl('mp:external/abc/javascript/alert(1)')).toBeUndefined();
    expect(resolveAssetUrl('javascript:alert(1)')).toBeUndefined();
    expect(resolveAssetUrl(`https://cdn.example.com/${'a'.repeat(520)}.png`)).toBeUndefined();
    expect(resolveAssetUrl('osu_logo')).toBeUndefined();
  });
});

describe('normalizeActivity', () => {
  it('normalizes details, state, party, timestamps (s -> ms), and assets while dropping secrets and buttons', () => {
    const normalized = normalizeActivity({
      type: 0,
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { id: 'lobby-123', size: [2, 5] },
      timestamps: { start: 1_700_000_000, end: 1_700_003_600 },
      assets: {
        large_image: 'mp:external/hash/https/cdn.example.com/mirage.png',
        large_text: 'de_mirage',
        small_image: 'https://cdn.example.com/rank.png',
        small_text: 'Global Elite',
      },
      secrets: { join: 'secret-join-token', match: 'secret-match' },
      buttons: [{ label: 'Join', url: 'https://evil.example' }],
    });

    expect(normalized).toMatchObject({
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { id: 'lobby-123', size: [2, 5] },
      timestamps: { start: 1_700_000_000_000, end: 1_700_003_600_000 },
      assets: {
        largeImage: 'https://cdn.example.com/mirage.png',
        largeText: 'de_mirage',
        smallImage: 'https://cdn.example.com/rank.png',
        smallText: 'Global Elite',
      },
    });
    expect('secrets' in normalized).toBe(false);
    expect('buttons' in normalized).toBe(false);
  });

  it('rejects invalid party sizes such as current > max or current < 1', () => {
    const badMax = normalizeActivity({ name: 'Game', party: { size: [6, 5] } });
    expect(badMax.party).toBeUndefined();

    const zeroSize = normalizeActivity({ name: 'Game', party: { size: [0, 5] } });
    expect(zeroSize.party).toBeUndefined();
  });
});

describe('RichPresenceIpcServer end-to-end framed IPC & async Discord metadata', () => {
  async function findFreeEndpoint(): Promise<string> {
    const candidates = candidateIpcEndpoints(process.platform);
    for (const ep of candidates) {
      if (!ep.isPipe) return ep.path;
      if (await isPipeFree(ep.path)) return ep.path;
    }
    throw new Error('No free IPC endpoint available');
  }

  it('receives framed SET_ACTIVITY over loopback IPC and resolves Discord asset keys via mocked fetch', async () => {
    const targetEndpoint = await findFreeEndpoint();
    const pushes: Array<IpcActivityPush | null> = [];

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/assets')) {
        return new Response(
          JSON.stringify([
            { id: '9001', name: 'mirage_map' },
            { id: '9002', name: 'rank_badge' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/rpc')) {
        return new Response(
          JSON.stringify({ id: '777888999', name: 'Counter-Strike 2', icon: 'appiconhash' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    await startRichPresenceIpcServer({ onActivity: (p) => pushes.push(p) });
    expect(getRichPresenceIpcStatus().running).toBe(true);

    const client = net.connect(targetEndpoint);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('error', reject);
    });

    const readyPromise = readNextFrame(client);
    client.write(encodeFrame(0, { v: 1, client_id: '777888999' }));
    const ready = await readyPromise;
    expect(ready.payload.evt).toBe('READY');

    const ackPromise = readNextFrame(client);
    client.write(
      encodeFrame(1, {
        cmd: 'SET_ACTIVITY',
        nonce: 'n1',
        args: {
          pid: 4242,
          activity: {
            details: 'Competitive Mirage',
            state: '9 : 7',
            party: { id: 'p-1', size: [2, 5] },
            timestamps: { start: 1_700_000_000 },
            assets: {
              large_image: 'mirage_map',
              large_text: 'Mirage',
              small_image: 'rank_badge',
              small_text: 'Premier',
            },
          },
        },
      }),
    );
    await ackPromise;

    await waitForCondition(() =>
      pushes.some(
        (p) =>
          p?.activity.name === 'Counter-Strike 2' &&
          p?.activity.assets?.largeImage === 'https://cdn.discordapp.com/app-assets/777888999/9001.png',
      ),
    );

    const resolved = pushes.at(-1);
    expect(resolved).toMatchObject({
      clientId: '777888999',
      pid: 4242,
      activity: {
        type: 'playing',
        name: 'Counter-Strike 2',
        details: 'Competitive Mirage',
        state: '9 : 7',
        party: { id: 'p-1', size: [2, 5] },
        assets: {
          largeImage: 'https://cdn.discordapp.com/app-assets/777888999/9001.png',
          largeText: 'Mirage',
          smallImage: 'https://cdn.discordapp.com/app-assets/777888999/9002.png',
          smallText: 'Premier',
        },
      },
    });

    client.destroy();
  });

  it('guards against stale async metadata fetch resolving after a newer SET_ACTIVITY clear', async () => {
    const targetEndpoint = await findFreeEndpoint();
    const pushes: Array<IpcActivityPush | null> = [];

    const slowFetchHolder: { release?: () => void } = {};
    const slowFetchGate = new Promise<void>((resolve) => {
      slowFetchHolder.release = resolve;
    });

    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/assets')) {
        await slowFetchGate;
        return new Response(JSON.stringify([{ id: '9001', name: 'slow_asset' }]), { status: 200 });
      }
      if (url.endsWith('/rpc')) {
        await slowFetchGate;
        return new Response(JSON.stringify({ id: '888999000', name: 'Slow Game', icon: 'icon1' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    await startRichPresenceIpcServer({ onActivity: (p) => pushes.push(p) });

    const client = net.connect(targetEndpoint);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('error', reject);
    });

    const readyPromise = readNextFrame(client);
    client.write(encodeFrame(0, { v: 1, client_id: '888999000' }));
    await readyPromise;

    const ack1 = readNextFrame(client);
    client.write(
      encodeFrame(1, {
        cmd: 'SET_ACTIVITY',
        nonce: '1',
        args: {
          pid: 1001,
          activity: {
            name: 'Slow Game',
            details: 'Old Match',
            assets: { large_image: 'slow_asset' },
          },
        },
      }),
    );
    await ack1;

    // Immediately clear activity before slow metadata fetch resolves
    const ack2 = readNextFrame(client);
    client.write(
      encodeFrame(1, {
        cmd: 'SET_ACTIVITY',
        nonce: '2',
        args: { pid: 1001, activity: null },
      }),
    );
    await ack2;

    expect(pushes.at(-1)).toBeNull();

    // Release slow fetch and wait a tick — must NOT resurrect cleared activity
    slowFetchHolder.release?.();
    await new Promise((r) => setTimeout(r, 40));

    expect(pushes.at(-1)).toBeNull();
    client.destroy();
  });

  it('accepts a binary SET_ACTIVITY frame split across two socket chunks without closing as malformed payload', async () => {
    const targetEndpoint = await findFreeEndpoint();
    const pushes: Array<IpcActivityPush | null> = [];
    let closeObserved = false;

    await startRichPresenceIpcServer({ onActivity: (p) => pushes.push(p) });

    const client = net.connect(targetEndpoint);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('error', reject);
    });
    client.on('close', () => {
      closeObserved = true;
    });

    const readyPromise = readNextFrame(client);
    client.write(encodeFrame(0, { v: 1, client_id: '777888999' }));
    const ready = await readyPromise;
    expect(ready.payload.evt).toBe('READY');

    const fullFrame = encodeFrame(1, {
      cmd: 'SET_ACTIVITY',
      nonce: 'split-1',
      args: {
        pid: 5555,
        activity: {
          name: 'Split Frame Game',
          details: 'Chunked Map',
          state: '1 : 0',
        },
      },
    });
    const splitAt = 12; // 8-byte binary frame header + partial JSON payload
    const ackPromise = readNextFrame(client);
    client.write(fullFrame.subarray(0, splitAt));
    await new Promise((r) => setTimeout(r, 20));
    client.write(fullFrame.subarray(splitAt));

    const ack = await ackPromise;
    expect(ack.payload.cmd).toBe('SET_ACTIVITY');
    expect(closeObserved).toBe(false);

    await waitForCondition(() => pushes.some((p) => p?.activity.name === 'Split Frame Game'));
    expect(pushes.at(-1)).toMatchObject({
      clientId: '777888999',
      pid: 5555,
      activity: {
        type: 'playing',
        name: 'Split Frame Game',
        details: 'Chunked Map',
        state: '1 : 0',
      },
    });

    client.destroy();
  });

  it('clears a zombie activity when the verified owner PID exits while the IPC pipe stays open', async () => {
    const targetEndpoint = await findFreeEndpoint();
    const pushes: Array<IpcActivityPush | null> = [];

    await startRichPresenceIpcServer({ onActivity: (p) => pushes.push(p) });

    const dummyProcess = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    const ownerPid = dummyProcess.pid;
    expect(ownerPid).toBeTypeOf('number');

    const client = net.connect(targetEndpoint);
    try {
      await new Promise<void>((resolve, reject) => {
        client.once('connect', () => resolve());
        client.once('error', reject);
      });

      const readyPromise = readNextFrame(client);
      client.write(encodeFrame(0, { v: 1, client_id: '777888999' }));
      await readyPromise;

      const ackPromise = readNextFrame(client);
      client.write(
        encodeFrame(1, {
          cmd: 'SET_ACTIVITY',
          nonce: 'zombie-1',
          args: {
            pid: ownerPid,
            activity: {
              name: 'Zombie Game',
              details: 'In Lobby',
            },
          },
        }),
      );
      await ackPromise;

      await waitForCondition(() => pushes.some((p) => p?.activity.name === 'Zombie Game'));
      expect(pushes.at(-1)?.activity.name).toBe('Zombie Game');

      // Kill the owner process while intentionally keeping the IPC socket open
      // (simulates Windows inherited named-pipe handles or a persistent RPC bridge).
      const exitPromise = new Promise<void>((resolve) => {
        dummyProcess.once('exit', () => resolve());
      });
      dummyProcess.kill();
      await exitPromise;

      sweepDeadPidConnections();
      expect(pushes.at(-1)).toBeNull();
    } finally {
      try {
        dummyProcess.kill();
      } catch {
        // already exited
      }
      client.destroy();
    }
  });
});

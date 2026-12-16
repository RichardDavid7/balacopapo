import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  screen: {},
}));

import {
  LocalGamepadWatcher,
  parseLocalGamepadStateLine,
  parseLocalPadsJson,
} from './localGamepadWatcher';

describe('localGamepadWatcher', () => {
  it('parses PADS JSON payloads and rejects malformed entries', () => {
    expect(
      parseLocalPadsJson('{"pads":[{"index":0,"name":"Xbox Controller (XInput #1)","backend":"xinput"}]}'),
    ).toEqual([
      { index: 0, name: 'Xbox Controller (XInput #1)', backend: 'xinput' },
    ]);

    expect(
      parseLocalPadsJson('[{"index":1,"name":"DualSense Wireless Controller","backend":"winmm"},{"index":-1,"name":"Bad"}]'),
    ).toEqual([
      { index: 1, name: 'DualSense Wireless Controller', backend: 'winmm' },
    ]);

    expect(parseLocalPadsJson('not-json')).toEqual([]);
  });

  it('parses and clamps GP_STATE lines', () => {
    expect(parseLocalGamepadStateLine('GP_STATE 0 4096 128 255 -12000 32767 0 -32768')).toEqual({
      index: 0,
      buttons: 4096,
      lt: 128,
      rt: 255,
      lx: -12000,
      ly: 32767,
      rx: 0,
      ry: -32768,
    });
    expect(parseLocalGamepadStateLine('GP_STATE 0 1 2')).toBeNull();
    expect(parseLocalGamepadStateLine('OTHER 0 0')).toBeNull();
  });

  it('streams PADS and GP_STATE events from helper stdout and sends SELECT/Q on stdin', () => {
    const fakeChild = new EventEmitter() as EventEmitter & {
      stdin: PassThrough;
      stdout: PassThrough;
      killed: boolean;
      kill: () => void;
    };
    fakeChild.stdin = new PassThrough();
    fakeChild.stdout = new PassThrough();
    fakeChild.killed = false;
    fakeChild.kill = vi.fn(() => { fakeChild.killed = true; });

    const written: string[] = [];
    fakeChild.stdin.setEncoding('utf8');
    fakeChild.stdin.on('data', (d: string) => written.push(d));

    const spawnFn = vi.fn(() => fakeChild) as unknown as typeof import('node:child_process').spawn;
    const watcher = new LocalGamepadWatcher({
      platform: 'win32',
      spawnFn,
      findBinary: () => 'C:\\bin\\balacopapo-remote-input.exe',
    });

    const onPads = vi.fn();
    const onState = vi.fn();

    expect(watcher.start({ onPads, onState }, 0)).toBe(true);
    expect(spawnFn).toHaveBeenCalledWith(
      'C:\\bin\\balacopapo-remote-input.exe',
      ['--gamepad-watch'],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );

    fakeChild.stdout.write('PADS [{"index":0,"name":"Xbox Controller (XInput #1)","backend":"xinput"}]\n');
    fakeChild.stdout.write('GP_STATE 0 4096 0 255 10000 -5000 0 0\n');

    expect(onPads).toHaveBeenCalledWith([
      { index: 0, name: 'Xbox Controller (XInput #1)', backend: 'xinput' },
    ]);
    expect(onState).toHaveBeenCalledWith({
      index: 0,
      buttons: 4096,
      lt: 0,
      rt: 255,
      lx: 10000,
      ly: -5000,
      rx: 0,
      ry: 0,
    });

    watcher.stop();
    expect(written.join('')).toContain('SELECT 0\n');
    expect(written.join('')).toContain('Q\n');
  });
});

import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcess, spawn } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { djb2, KeybindManager, isPanicKillSwitchPressed } from './keybindManager';
import type { PortalKeybindStatus } from './portalShortcut';
import { DOM_CODE_TO_WIN32_VK } from './remoteInputInjector';

const mocks = vi.hoisted(() => ({
  userData: '',
  clients: [] as Array<{
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    refresh: ReturnType<typeof vi.fn>;
    status: (status: PortalKeybindStatus) => void;
  }>,
  uiohook: {
    start: vi.fn(),
    stop: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
  },
}));

vi.mock('electron', () => ({ app: { getPath: () => mocks.userData }, systemPreferences: {} }));
vi.mock('./portalShortcut', async (original) => ({
  ...await original<typeof import('./portalShortcut')>(),
  isWayland: () => true,
}));
vi.mock('./globalShortcutsPortal', () => ({
  GlobalShortcutsPortal: class {
    start = vi.fn(async () => {});
    stop = vi.fn();
    refresh = vi.fn(async () => {});
    constructor(_action: unknown, public status: (status: PortalKeybindStatus) => void) {
      mocks.clients.push(this);
    }
  },
}));
vi.mock('uiohook-napi', () => ({
  uIOhook: mocks.uiohook,
}));

function setup(registered = true) {
  if (registered) writeFileSync(join(mocks.userData, 'global-shortcuts.json'), JSON.stringify({ registered: true }));
  const manager = new KeybindManager();
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, webContents: { send: vi.fn() } });
  manager.setWindow(window as unknown as BrowserWindow);
  return { manager, window };
}

beforeEach(() => {
  mocks.clients.length = 0;
  mocks.uiohook.start.mockClear();
  mocks.userData = mkdtempSync(join(tmpdir(), 'backspace-keybinds-'));
});

afterEach(() => {
  rmSync(mocks.userData, { recursive: true, force: true });
});

describe('Wayland keybind manager', () => {
  it('waits for settings on first launch, then automatically registers on relaunch', () => {
    const first = setup(false);
    expect(mocks.clients).toHaveLength(0);
    expect(first.manager.getPortalStatus()).toEqual({ state: 'idle', shortcuts: {} });
    first.window.emit('focus');
    first.manager.updateKeybinds([]);
    expect(mocks.clients).toHaveLength(0);
    first.manager.retryPortal();
    expect(mocks.clients[0]!.start).toHaveBeenCalledOnce();
    mocks.clients[0]!.status({ state: 'ready', shortcuts: { pushToTalk: 'Ctrl+V' } });
    first.manager.updateKeybinds([]);
    first.manager.stop();
    expect(JSON.parse(readFileSync(join(mocks.userData, 'global-shortcuts.json'), 'utf8')))
      .toEqual({ registered: true });
    const second = setup(false);
    expect(mocks.clients).toHaveLength(2);
    expect(mocks.clients[1]!.start).toHaveBeenCalledOnce();
    second.manager.stop();
  });

  it('does not prompt on relaunch after initial registration was cancelled', () => {
    const first = setup(false);
    first.manager.retryPortal();
    mocks.clients[0]!.status({ state: 'unavailable', shortcuts: {} });
    first.manager.stop();
    const second = setup(false);
    expect(mocks.clients).toHaveLength(1);
    expect(second.manager.getPortalStatus()?.state).toBe('idle');
    second.manager.stop();
  });

  it.each(['{', 'null', '{"registered":"true"}'])('ignores invalid registration state: %s', (value) => {
    writeFileSync(join(mocks.userData, 'global-shortcuts.json'), value);
    const { manager } = setup(false);
    expect(mocks.clients).toHaveLength(0);
    expect(manager.getPortalStatus()?.state).toBe('idle');
    manager.stop();
  });

  it('restores the system session at startup independently of local configuration', () => {
    const { manager } = setup();
    expect(mocks.clients).toHaveLength(1);
    expect(mocks.clients[0]!.start).toHaveBeenCalledWith();
    manager.updateKeybinds([{ actionId: 'pushToTalk', keys: [123] }]);
    manager.updateKeybinds([]);
    expect(mocks.clients).toHaveLength(1);
    expect(mocks.clients[0]!.stop).not.toHaveBeenCalled();
    manager.stop();
  });

  it('refreshes assignments on window focus without recreating the session', () => {
    const { manager, window } = setup();
    window.emit('focus');
    expect(mocks.clients[0]!.refresh).toHaveBeenCalledOnce();
    expect(mocks.clients).toHaveLength(1);
    manager.stop();
  });

  it('allows initial registration and retries only when no session is active', () => {
    const { manager } = setup();
    manager.retryPortal(); // already pending
    expect(mocks.clients).toHaveLength(1);
    mocks.clients[0]!.status({ state: 'idle', shortcuts: {} });
    manager.retryPortal();
    expect(mocks.clients[0]!.stop).toHaveBeenCalledOnce();
    expect(mocks.clients[1]!.start).toHaveBeenCalledWith();
    mocks.clients[1]!.status({ state: 'ready', shortcuts: {} });
    manager.retryPortal();
    expect(mocks.clients).toHaveLength(2);
    mocks.clients[1]!.status({ state: 'unavailable', shortcuts: {} });
    manager.retryPortal();
    expect(mocks.clients).toHaveLength(3);
    manager.stop();
    expect(mocks.clients[2]!.stop).toHaveBeenCalledOnce();
  });

  it('detects built-in Ctrl+Alt+Escape panic kill-switch combo across left and right modifiers', () => {
    expect(isPanicKillSwitchPressed(new Set([djb2('ControlLeft'), djb2('AltLeft'), djb2('Escape')]))).toBe(true);
    expect(isPanicKillSwitchPressed(new Set([djb2('ControlRight'), djb2('AltRight'), djb2('Escape')]))).toBe(true);
    expect(isPanicKillSwitchPressed(new Set([djb2('ControlLeft'), djb2('Escape')]))).toBe(false);
  });
});

function makeFakeWindow() {
  const actions: Array<{ actionId: string; pressed: boolean }> = [];
  const errors: Array<{ message: string }> = [];
  const send = vi.fn((channel: string, payload: unknown) => {
    if (channel === 'keybind-action') {
      actions.push(payload as { actionId: string; pressed: boolean });
    } else if (channel === 'keybind-hook-error') {
      errors.push(payload as { message: string });
    }
  });
  const win = {
    isDestroyed: () => false,
    on: vi.fn(),
    webContents: { send },
  } as unknown as BrowserWindow;
  return { win, send, actions, errors };
}

function makeFakeKeywatchChild(opts?: {
  shouldEpipe?: (text: string) => boolean;
}) {
  const written: string[] = [];
  const stdin = new Writable({
    write(chunk, _encoding, callback) {
      const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      written.push(text);
      if (opts?.shouldEpipe?.(text)) {
        const err = Object.assign(new Error('write EPIPE'), {
          code: 'EPIPE',
          errno: -4047,
          syscall: 'write',
        });
        process.nextTick(() => callback(err));
        return;
      }
      callback();
    },
  });
  const stdout = new PassThrough();
  const emitter = new EventEmitter();
  const kill = vi.fn(() => {
    fake.killed = true;
    return true;
  });
  const fake = Object.assign(emitter, {
    killed: false,
    stdin,
    stdout,
    kill,
  });
  return {
    child: fake as unknown as ChildProcess,
    stdin,
    stdout,
    written,
    kill,
    lines: () => written.join('').split('\n').filter((line) => line.length > 0),
  };
}

describe('KeybindManager Windows hook-free keywatch', () => {
  it('spawns balacopapo-remote-input.exe --keywatch on win32 (never uiohook-napi), sends WATCH VKs + panic VKs, and emits PTT press/release', () => {
    const fake = makeFakeKeywatchChild();
    const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
    const { win, actions } = makeFakeWindow();

    const mgr = new KeybindManager({
      platform: 'win32',
      spawnFn,
      findHelperBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
    });
    mgr.setWindow(win);

    mgr.updateKeybinds([{ actionId: 'pushToTalk', keys: [djb2('KeyV')] }]);

    expect(mocks.uiohook.start).not.toHaveBeenCalled();
    expect(mgr.isHookRunning()).toBe(true);
    expect(spawnFn).toHaveBeenCalledTimes(1);
    expect(spawnFn).toHaveBeenCalledWith(
      'C:\\fake\\balacopapo-remote-input.exe',
      ['--keywatch'],
      expect.objectContaining({ windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }),
    );

    const watchLines = fake.lines();
    expect(watchLines).toHaveLength(1);
    const watchTokens = watchLines[0]!.split(' ');
    expect(watchTokens[0]).toBe('WATCH');
    const watchedVks = watchTokens.slice(1).map(Number);
    // KeyV (0x56 = 86) + panic VKs (Escape=27, LCtrl=162, RCtrl=163, LAlt=164, RAlt=165)
    expect(watchedVks).toEqual([27, DOM_CODE_TO_WIN32_VK.KeyV, 162, 163, 164, 165]);

    // Hold and release Push-to-Talk via chunked stdout
    fake.stdout.write(`KD ${DOM_CODE_TO_WIN32_VK.KeyV}\r\n`);
    expect(actions).toEqual([{ actionId: 'pushToTalk', pressed: true }]);

    fake.stdout.write(`KU ${DOM_CODE_TO_WIN32_VK.KeyV}\n`);
    expect(actions).toEqual([
      { actionId: 'pushToTalk', pressed: true },
      { actionId: 'pushToTalk', pressed: false },
    ]);

    mgr.stop();
  });

  it('falls back to hidden PowerShell GetAsyncKeyState watcher when Rust helper binary is absent (still never uiohook-napi)', () => {
    const fake = makeFakeKeywatchChild();
    const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
    const { win, actions } = makeFakeWindow();

    const mgr = new KeybindManager({
      platform: 'win32',
      spawnFn,
      findHelperBinary: () => null,
    });
    mgr.setWindow(win);

    mgr.updateKeybinds([{ actionId: 'toggleMute', keys: [djb2('F13')] }]);

    expect(mocks.uiohook.start).not.toHaveBeenCalled();
    expect(spawnFn).toHaveBeenCalledWith(
      expect.stringMatching(/System32[\\/]WindowsPowerShell[\\/]v1\.0[\\/]powershell\.exe$/i),
      expect.arrayContaining(['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand']),
      expect.objectContaining({ windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }),
    );

    fake.stdout.write(`KD ${DOM_CODE_TO_WIN32_VK.F13}\nKU ${DOM_CODE_TO_WIN32_VK.F13}\n`);
    expect(actions).toEqual([
      { actionId: 'toggleMute', pressed: true },
      { actionId: 'toggleMute', pressed: false },
    ]);

    mgr.stop();
  });

  it('handles side mouse buttons (VK_XBUTTON1=5, VK_XBUTTON2=6) with and without modifiers', () => {
    const fake = makeFakeKeywatchChild();
    const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
    const { win, actions } = makeFakeWindow();

    const mgr = new KeybindManager({
      platform: 'win32',
      spawnFn,
      findHelperBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
    });
    mgr.setWindow(win);

    mgr.updateKeybinds([
      { actionId: 'pushToTalk', keys: [], mouseButton: 4 }, // VK_XBUTTON1 = 5
      { actionId: 'toggleDeafen', keys: [djb2('ShiftLeft')], mouseButton: 5 }, // Shift + VK_XBUTTON2 = 6
    ]);

    const watchedVks = fake.lines()[0]!.split(' ').slice(1).map(Number);
    expect(watchedVks).toContain(5);
    expect(watchedVks).toContain(6);
    expect(watchedVks).toContain(DOM_CODE_TO_WIN32_VK.ShiftLeft);

    // CRIT-6: bare digits, Enter, Backspace, and bare letters on non-PTT actions are blocked
    mgr.updateKeybinds([
      { actionId: 'pushToTalk', keys: [djb2('Digit1')] },
      { actionId: 'toggleMute', keys: [djb2('KeyM')] },
      { actionId: 'toggleDeafen', keys: [djb2('Enter')] },
      { actionId: 'toggleCamera', keys: [djb2('Backspace')] },
    ]);
    expect(mgr.isHookRunning()).toBe(false);

    // Restore mouse button binds for the assertions below
    mgr.updateKeybinds([
      { actionId: 'pushToTalk', keys: [], mouseButton: 4 }, // VK_XBUTTON1 = 5
      { actionId: 'toggleDeafen', keys: [djb2('ShiftLeft')], mouseButton: 5 }, // Shift + VK_XBUTTON2 = 6
    ]);

    // Side button 1 (mouseButton 4 -> VK 5) press & release
    fake.stdout.write('KD 5\n');
    expect(actions).toEqual([{ actionId: 'pushToTalk', pressed: true }]);
    fake.stdout.write('KU 5\n');
    expect(actions).toEqual([
      { actionId: 'pushToTalk', pressed: true },
      { actionId: 'pushToTalk', pressed: false },
    ]);

    // Side button 2 (mouseButton 5 -> VK 6) without ShiftLeft does NOT fire toggleDeafen
    fake.stdout.write('KD 6\nKU 6\n');
    expect(actions).toHaveLength(2);

    // With ShiftLeft held, side button 2 fires press and release
    fake.stdout.write(`KD ${DOM_CODE_TO_WIN32_VK.ShiftLeft}\nKD 6\n`);
    expect(actions).toHaveLength(3);
    expect(actions[2]).toEqual({ actionId: 'toggleDeafen', pressed: true });
    fake.stdout.write(`KU 6\nKU ${DOM_CODE_TO_WIN32_VK.ShiftLeft}\n`);
    expect(actions).toHaveLength(4);
    expect(actions[3]).toEqual({ actionId: 'toggleDeafen', pressed: false });

    mgr.stop();
  });

  it('triggers built-in Ctrl+Alt+Escape panic kill-switch (KD 162, KD 164, KD 27) and releases on KU', () => {
    const fake = makeFakeKeywatchChild();
    const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
    const { win, actions } = makeFakeWindow();

    const mgr = new KeybindManager({
      platform: 'win32',
      spawnFn,
      findHelperBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
    });
    mgr.setWindow(win);

    mgr.updateKeybinds([{ actionId: 'pushToTalk', keys: [djb2('KeyV')] }]);

    fake.stdout.write('KD 162\nKD 164\nKD 27\n');
    expect(actions).toEqual([{ actionId: 'remoteControlKillSwitch', pressed: true }]);

    fake.stdout.write('KU 27\n');
    expect(actions).toEqual([
      { actionId: 'remoteControlKillSwitch', pressed: true },
      { actionId: 'remoteControlKillSwitch', pressed: false },
    ]);

    mgr.stop();
  });

  it('updates watched VKs live via new WATCH line without respawning helper process', () => {
    const fake = makeFakeKeywatchChild();
    const spawnFn = vi.fn(() => fake.child) as unknown as typeof spawn;
    const { win, actions } = makeFakeWindow();

    const mgr = new KeybindManager({
      platform: 'win32',
      spawnFn,
      findHelperBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
    });
    mgr.setWindow(win);

    mgr.updateKeybinds([{ actionId: 'pushToTalk', keys: [djb2('KeyV')] }]);
    expect(spawnFn).toHaveBeenCalledTimes(1);

    mgr.updateKeybinds([{ actionId: 'pushToTalk', keys: [djb2('KeyB')] }]);
    expect(spawnFn).toHaveBeenCalledTimes(1);

    const lines = fake.lines();
    expect(lines).toHaveLength(2);
    expect(lines[0]!.split(' ').slice(1).map(Number)).toContain(DOM_CODE_TO_WIN32_VK.KeyV);
    const secondVks = lines[1]!.split(' ').slice(1).map(Number);
    expect(secondVks).toContain(DOM_CODE_TO_WIN32_VK.KeyB);
    expect(secondVks).not.toContain(DOM_CODE_TO_WIN32_VK.KeyV);

    fake.stdout.write(`KD ${DOM_CODE_TO_WIN32_VK.KeyB}\nKU ${DOM_CODE_TO_WIN32_VK.KeyB}\n`);
    expect(actions).toEqual([
      { actionId: 'pushToTalk', pressed: true },
      { actionId: 'pushToTalk', pressed: false },
    ]);

    mgr.stop();
  });

  it('sends Q, releases active actions, cancels grace kill on clean exit, and never throws uncaught write EPIPE', async () => {
    const uncaught: Error[] = [];
    const onUncaught = (err: Error) => {
      uncaught.push(err);
    };
    process.on('uncaughtException', onUncaught);

    try {
      const children: ReturnType<typeof makeFakeKeywatchChild>[] = [];
      const spawnFn = vi.fn(() => {
        const fake = makeFakeKeywatchChild({
          shouldEpipe: (text) => text.includes('Q'),
        });
        children.push(fake);
        return fake.child;
      }) as unknown as typeof spawn;
      const { win, actions } = makeFakeWindow();

      const mgr = new KeybindManager({
        platform: 'win32',
        spawnFn,
        findHelperBinary: () => 'C:\\fake\\balacopapo-remote-input.exe',
      });
      mgr.setWindow(win);

      // Scenario 1: updateKeybinds([]) while PTT is held releases action and sends Q without uncaught EPIPE
      mgr.updateKeybinds([{ actionId: 'pushToTalk', keys: [djb2('KeyV')] }]);
      children[0]!.stdout.write(`KD ${DOM_CODE_TO_WIN32_VK.KeyV}\n`);
      expect(actions).toEqual([{ actionId: 'pushToTalk', pressed: true }]);

      expect(() => mgr.updateKeybinds([])).not.toThrow();
      expect(mgr.isHookRunning()).toBe(false);
      expect(actions).toEqual([
        { actionId: 'pushToTalk', pressed: true },
        { actionId: 'pushToTalk', pressed: false },
      ]);
      expect(children[0]!.lines().at(-1)).toBe('Q');
      expect(children[0]!.stdin.writableEnded).toBe(true);

      // Out-of-band libuv EPIPE emitted on stdin must be swallowed safely
      children[0]!.stdin.emit(
        'error',
        Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }),
      );

      // Scenario 2: clean exit before 80ms grace timer cancels kill()
      mgr.updateKeybinds([{ actionId: 'pushToTalk', keys: [djb2('KeyV')] }]);
      expect(children).toHaveLength(2);
      mgr.stop();
      children[1]!.child.emit('exit', 0, null);

      await new Promise((resolve) => setTimeout(resolve, 110));

      expect(uncaught).toEqual([]);
      expect(children[0]!.kill).toHaveBeenCalledTimes(1);
      expect(children[1]!.kill).not.toHaveBeenCalled();
    } finally {
      process.off('uncaughtException', onUncaught);
    }
  });
});

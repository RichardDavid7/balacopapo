import {
  app,
  BrowserWindow,
  dialog,
  Tray,
  Menu,
  Notification,
  nativeImage,
  ipcMain,
  globalShortcut,
  shell,
  screen,
  session,
  desktopCapturer,
  powerSaveBlocker,
  powerMonitor,
} from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFile, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'url';
import {
  startActivityDetection,
  stopActivityDetection,
  getCurrentActivity,
  getCurrentActivities,
  applyIpcActivity,
  listRunningProgramsAsync,
  getUnknownWinePrograms,
  setManualBindings,
} from './activityDetector';
import {
  startRichPresenceIpcServer,
  stopRichPresenceIpcServer,
} from './richPresenceIpc';
import { resolveGameIcon } from './gameIcons';
import { KeybindManager } from './keybindManager';
import {
  RemoteInputInjector,
  type RemoteGamepadInputEvent,
  type RemoteKeyInputEvent,
  type RemoteMouseInputEvent,
} from './remoteInputInjector';
import {
  LocalGamepadWatcher,
  type LocalGamepadDevice,
  type LocalGamepadStateEvent,
} from './localGamepadWatcher';
import {
  downloadAndLaunchViGEmBusInstaller,
  VIGEMBUS_RELEASE_PAGE_URL,
} from './gamepadDriverSetup';
import {
  buildTaskbarOverlayPng,
  compositeBgraStatusDots,
  formatTrayTooltip,
  type TrayIndicatorState,
  type TrayVoiceIndicator,
} from './trayBadge';
import { OverlayManager } from './overlay/OverlayManager';
import type { OverlayConfig, OverlayDisplayInfo, OverlayEvent } from './overlay/types';
import { deriveStartMinimizedFromArgs, parseExecPathFromDesktopFile, shouldReapplyAppImage } from './autoLaunch';
import {
  loadInstanceUrl,
  saveInstanceUrl,
  clearInstanceUrl,
  getPickerPath,
} from './instanceUrl';
import { getLinuxInstallKind, getUpdateCapability, isSandboxed } from './updateCapability';
import { LinuxPackageUpdater } from './linuxPackageUpdater';
import { shouldGrantDesktopPermission } from './permissionPolicy';
import {
  buildRenderingInfo,
  isGpuCrashReason,
  loadRenderingState,
  recordGpuCrash,
  resolveRenderingMode,
  saveRenderingState,
  withPreference,
  type RenderingPreference,
} from './renderingMode';
import { installProcessErrorHandlers } from './errorLog';
import { ownAudioInSystemAudio } from './systemAudioCapability';
import { createSystemAudioController, withSystemAudioSource, type PatchBayModule } from './systemAudio';
import { createWinProcessAudioController } from './winProcessAudio';
import {
  isAllowedLanUdpTarget,
  probeNativeStreamEngine,
  startNativeStreamHost,
  startNativeStreamViewer,
  stopNativeStreamHost,
  stopNativeStreamViewer,
  stopAllNativeStreamEngine,
} from './streamEngine';
import {
  applyCameraUvc,
  probeCameraUvc,
  type CameraUvcApplyOptions,
} from './cameraUvc';
import { loadDismissedVersion, setDismissedVersion } from './updateDismissal';
import {
  applyUpdaterChannel,
  isUpdateChannel,
  loadUpdateChannel,
  saveUpdateChannel,
} from './updateChannel';
import { purgeUpdaterCache } from './updaterCache';
import {
  UpdateStatusStore,
  releasesUrlForChannel,
  shouldPromptForUpdate,
  statusVersion,
  type UpdateSnapshot,
} from './updateStatus';
import {
  createUpdateCheckScheduler,
  type UpdateCheckScheduler,
} from './updateScheduler';
import {
  recoveryStore,
  attachRecoveryHandlers,
  notifyGpuProcessRecoveryGrace,
  extractErrorCode,
  setAutoUpdater,
  setMainWindow,
  setOnQuitRequested,
  setOnInstallUpdateRequested,
  handleRendererReady,
  handleRecoveryAction,
  isValidRecoveryAction,
  buildTrayMenuTemplate,
  buildAppMenuTemplate,
  type RecoveryState,
} from './recovery';
import { migrateUserData } from './userDataMigration';
import { isNavigationAllowed } from './navigationPolicy';
import { NotificationRetainer } from './notificationRetention';
import {
  screenSharePickerMode,
  isPendingSelectionFresh,
  screenEnumerationDecision,
  type PendingScreenSelection,
  type ScreenSharePickerMode,
} from './screenSharePolicy';
import { getDesktopLanguage, isDesktopLanguage, saveStoredLanguage, translateDesktop } from './l10n';
import {
  createBackgroundUnloadController,
  loadBackgroundUnloadEnabled,
  saveBackgroundUnloadEnabled,
} from './backgroundUnload';

// Override Electron's package.json-derived app name so userData lives at
// "<appData>/Backspace" instead of leaking the monorepo's "@backspace/desktop"
// package name. Must run before any app.getPath('userData') consumer.
app.setName('Balacopapo');

// One-time migration from historical Backspace userData paths so existing
// sessions and saved instance URLs carry over seamlessly after the rebrand.
{
  const appDataDir = app.getPath('appData');
  const targetDir = path.join(appDataDir, 'Balacopapo');
  const legacyBackspaceDir = path.join(appDataDir, 'Backspace');
  const legacyScopedParent = path.join(appDataDir, '@backspace');
  const legacyScopedDir = path.join(legacyScopedParent, 'desktop');

  const fromBackspace = migrateUserData({
    oldDir: legacyBackspaceDir,
    newDir: targetDir,
    oldParent: legacyBackspaceDir,
  });
  if (fromBackspace.kind === 'migrated') {
    console.log(`[userData] migrated ${fromBackspace.from} → ${fromBackspace.to}`);
  } else if (fromBackspace.kind === 'failed') {
    console.error('[userData] migration failed:', fromBackspace.error);
  }

  const fromScoped = migrateUserData({
    oldDir: legacyScopedDir,
    newDir: targetDir,
    oldParent: legacyScopedParent,
  });
  if (fromScoped.kind === 'migrated') {
    console.log(`[userData] migrated ${fromScoped.from} → ${fromScoped.to}`);
  } else if (fromScoped.kind === 'failed') {
    console.error('[userData] migration failed:', fromScoped.error);
  }
}

let mainWindow: BrowserWindow | null = null;
const keybindManager = new KeybindManager();
const overlayManager = new OverlayManager();
const remoteInputInjector = new RemoteInputInjector();
const localGamepadWatcher = new LocalGamepadWatcher();
let updateScheduler: UpdateCheckScheduler | null = null;
let tray: Tray | null = null;
let baseTrayIcon: Electron.NativeImage | null = null;
let baseTrayBitmapCache: { width: number; height: number; scaleFactor: number; bitmap: Buffer } | null = null;
const trayIndicatorState: TrayIndicatorState = { unreadCount: 0, voiceState: 'none' };
let refreshTrayMenus: (() => void) | null = null;
let isQuitting = false;
let pendingDeepLink: string | null = null;
let voicePowerSaveBlockerId: number | null = null;

function setVoicePowerSaveBlocker(active: boolean): void {
  if (active) {
    if (voicePowerSaveBlockerId === null || !powerSaveBlocker.isStarted(voicePowerSaveBlockerId)) {
      voicePowerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
  } else if (voicePowerSaveBlockerId !== null) {
    if (powerSaveBlocker.isStarted(voicePowerSaveBlockerId)) {
      powerSaveBlocker.stop(voicePowerSaveBlockerId);
    }
    voicePowerSaveBlockerId = null;
  }
}

const backgroundUnload = createBackgroundUnloadController({
  initialEnabled: loadBackgroundUnloadEnabled(app.getPath('userData')),
  onUnload: () => {
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return;
    console.log('[BackgroundUnload] Destroying hidden BrowserWindow to free Renderer/GPU memory');
    saveWindowState(mainWindow);
    mainWindow.destroy();
    mainWindow = null;
  },
});

function ensureMainWindowVisible(): void {
  backgroundUnload.markShown();
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow(true);
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const knownInstanceOrigins = new Set<string>();

// ─── AGPL-3.0 § 13 source offer ─────────────────────────────────────────────
// Upstream fallback for the "Source code" menu items and the About panel.
// Used when the connected instance can't be reached or advertises no source URL.
const UPSTREAM_SOURCE_URL = 'https://github.com/RichardDavid7/balacopapo';

/**
 * Resolve the Corresponding Source URL for the instance the desktop app is
 * pointed at, honouring an operator's modified fork via GET /api/instance/info.
 * Falls back to the upstream repo when no instance is loaded or the probe fails.
 */
async function resolveSourceUrl(): Promise<string> {
  let base: string | null = process.env.BACKSPACE_URL ?? loadInstanceUrl();
  if (!base && mainWindow && !mainWindow.isDestroyed()) {
    const current = mainWindow.webContents.getURL();
    try {
      const parsed = new URL(current);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') base = parsed.origin;
    } catch { /* ignore */ }
  }
  if (!base) return UPSTREAM_SOURCE_URL;

  try {
    const origin = new URL(base).origin;
    const res = await fetch(`${origin}/api/instance/info`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return UPSTREAM_SOURCE_URL;
    const info = (await res.json()) as { sourceCodeUrl?: unknown };
    if (typeof info.sourceCodeUrl === 'string') {
      const parsedSource = new URL(info.sourceCodeUrl);
      if ((parsedSource.protocol === 'https:' || parsedSource.protocol === 'http:') && !parsedSource.username && !parsedSource.password) {
        return parsedSource.toString();
      }
    }
  } catch {
    // Unreachable / malformed — fall back to upstream.
  }
  return UPSTREAM_SOURCE_URL;
}

/** Open the resolved source URL externally; upstream fallback on any failure. */
function openSourceCode(): void {
  resolveSourceUrl()
    .then((url) => shell.openExternal(url))
    .catch(() => { void shell.openExternal(UPSTREAM_SOURCE_URL); });
}

// ─── Window State Persistence ───────────────────────────────────────────────

interface WindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized: boolean;
}

const DEFAULT_WINDOW_STATE: WindowState = {
  width: 1280,
  height: 800,
  isMaximized: false,
};

function getWindowStatePath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowState(): WindowState {
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<WindowState>;
    return {
      width: typeof parsed.width === 'number' ? parsed.width : DEFAULT_WINDOW_STATE.width,
      height: typeof parsed.height === 'number' ? parsed.height : DEFAULT_WINDOW_STATE.height,
      x: typeof parsed.x === 'number' ? parsed.x : undefined,
      y: typeof parsed.y === 'number' ? parsed.y : undefined,
      isMaximized: typeof parsed.isMaximized === 'boolean' ? parsed.isMaximized : false,
    };
  } catch {
    return { ...DEFAULT_WINDOW_STATE };
  }
}

function validateWindowBounds(state: WindowState): WindowState {
  if (state.x === undefined || state.y === undefined) return state;

  const bounds = { x: state.x, y: state.y, width: state.width, height: state.height };
  const display = screen.getDisplayMatching(bounds);
  const { x, y, width, height } = display.workArea;

  // Check if window is at least partially visible on the display
  const visible =
    bounds.x + bounds.width > x &&
    bounds.x < x + width &&
    bounds.y + bounds.height > y &&
    bounds.y < y + height;

  if (!visible) {
    // Strip position — let Electron auto-center
    return { width: state.width, height: state.height, isMaximized: state.isMaximized };
  }

  return state;
}

function saveWindowState(win: BrowserWindow): void {
  try {
    const isMaximized = win.isMaximized();
    // Use the bounds from before maximize, to restore the un-maximized size
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    const state: WindowState = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized,
    };
    fs.writeFileSync(getWindowStatePath(), JSON.stringify(state));
  } catch {
    // Non-critical — silently ignore write failures
  }
}

// ─── Auto-Launch Settings ────────────────────────────────────────────────────

interface AutoLaunchSettings {
  openAtLogin: boolean;
  startMinimized: boolean;
}

const DEFAULT_AUTO_LAUNCH: AutoLaunchSettings = {
  openAtLogin: false,
  startMinimized: true,
};

function getAutoLaunchSettingsPath(): string {
  return path.join(app.getPath('userData'), 'auto-launch.json');
}

function loadAutoLaunchSettings(): AutoLaunchSettings {
  try {
    const raw = fs.readFileSync(getAutoLaunchSettingsPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<AutoLaunchSettings>;
    return {
      openAtLogin: typeof parsed.openAtLogin === 'boolean' ? parsed.openAtLogin : DEFAULT_AUTO_LAUNCH.openAtLogin,
      startMinimized: typeof parsed.startMinimized === 'boolean' ? parsed.startMinimized : DEFAULT_AUTO_LAUNCH.startMinimized,
    };
  } catch {
    return { ...DEFAULT_AUTO_LAUNCH };
  }
}

function saveAutoLaunchSettings(settings: AutoLaunchSettings): void {
  fs.writeFileSync(getAutoLaunchSettingsPath(), JSON.stringify(settings));
}

function applyLoginItemSettings(openAtLogin: boolean, startMinimized: boolean): void {
  if (process.platform === 'darwin') {
    // macOS: pass `args` in addition to `openAsHidden` so the renderer/main can
    // detect a hidden launch via `process.argv.includes('--hidden')` on macOS 13+
    // where the new ServiceManagement-backed implementation may not honour
    // `wasOpenedAsHidden`. Both detection paths now work (defence in depth).
    app.setLoginItemSettings({
      openAtLogin,
      openAsHidden: startMinimized,
      args: startMinimized ? ['--hidden'] : [],
    });
  } else if (process.platform === 'win32') {
    // Windows: `enabled` is REQUIRED to undo a Task-Manager-side disable.
    // Without it, re-enabling our toggle leaves the StartupApproved\Run
    // "disabled" marker in place and the user's Run entry still won't fire.
    // We pass `enabled: openAtLogin` so toggling ON re-enables, toggling OFF
    // removes the entry entirely (deletion supersedes the disable marker).
    // `path` and `args` are passed explicitly so subsequent get() calls can
    // match the right launchItems[] entry.
    app.setLoginItemSettings({
      openAtLogin,
      enabled: openAtLogin,
      path: process.execPath,
      args: startMinimized ? ['--hidden'] : [],
      name: 'Backspace',
    });
  } else {
    // Linux: setLoginItemSettings creates ~/.config/autostart/<name>.desktop.
    // - Use deterministic `name: 'balacopapo'` across deb/rpm/AppImage installs.
    // - For AppImage, prefer the installed `launch.sh` wrapper (which preserves
    //   $APPIMAGE and handles missing libfuse2 cleanly) or $APPIMAGE directly.
    const opts: Record<string, unknown> = {
      openAtLogin,
      name: 'balacopapo',
    };
    if (process.env.APPIMAGE) {
      const siblingLauncher = path.join(path.dirname(process.env.APPIMAGE), 'launch.sh');
      opts.path = fs.existsSync(siblingLauncher) ? siblingLauncher : process.env.APPIMAGE;
    }
    if (startMinimized) {
      opts.args = ['--hidden'];
    }
    app.setLoginItemSettings(opts as Electron.Settings);
  }
}

// ─── Tray Icon ──────────────────────────────────────────────────────────────

function generateFallbackTrayIcon(): Electron.NativeImage {
  const size = 16;
  const canvas = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
      if (dist <= r) {
        // NativeImage raw buffer uses BGRA on most platforms
        canvas[idx] = 0xf6;     // B (#7c6cf6)
        canvas[idx + 1] = 0x6c; // G
        canvas[idx + 2] = 0x7c; // R
        canvas[idx + 3] = 0xff; // A
      } else {
        canvas[idx] = 0;
        canvas[idx + 1] = 0;
        canvas[idx + 2] = 0;
        canvas[idx + 3] = 0;
      }
    }
  }
  return nativeImage.createFromBuffer(canvas, { width: size, height: size });
}

function loadTrayIcon(): Electron.NativeImage {
  const resourcesDir = path.join(__dirname, '..', 'resources');
  try {
    if (process.platform === 'darwin') {
      // macOS template image: Electron auto-resolves @2x from the base path.
      // Template images adapt to light/dark menu bar automatically.
      const templatePath = path.join(resourcesDir, 'tray-iconTemplate.png');
      const icon = nativeImage.createFromPath(templatePath);
      if (!icon.isEmpty()) {
        icon.setTemplateImage(true);
        return icon;
      }
    } else if (process.platform === 'win32') {
      // Windows: multi-size .ico — Windows + Electron auto-pick best size for current DPI.
      const icoPath = path.join(resourcesDir, 'tray-icon.ico');
      const icon = nativeImage.createFromPath(icoPath);
      if (!icon.isEmpty()) {
        return icon;
      }
    } else {
      // Linux: single 22x22 PNG (AppIndicator / StatusNotifier convention).
      // No runtime resize — the source is already at correct tray size.
      const iconPath = path.join(resourcesDir, 'tray-icon.png');
      const icon = nativeImage.createFromPath(iconPath);
      if (!icon.isEmpty()) {
        return icon;
      }
    }
  } catch {
    // Fall through to generated icon
  }
  return generateFallbackTrayIcon();
}

// ─── Window & Tray Creation ─────────────────────────────────────────────────

function createWindow(forceShow = false): void {
  const savedState = validateWindowBounds(loadWindowState());

  mainWindow = new BrowserWindow({
    width: savedState.width,
    height: savedState.height,
    ...(savedState.x !== undefined && savedState.y !== undefined
      ? { x: savedState.x, y: savedState.y }
      : {}),
    minWidth: 940,
    minHeight: 500,
    title: 'Balacopapo',
    icon: path.join(__dirname, '..', 'resources', process.platform === 'win32' ? 'tray-icon.ico' : 'tray-icon.png'),
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    ...(process.platform !== 'darwin' ? {
      titleBarOverlay: {
        color: '#0b0b10',
        symbolColor: '#d8d8de',
        height: 32,
      },
    } : {}),
    backgroundColor: '#313338',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Never throttle renderer timers in background: WebSocket heartbeats and
      // LiveKit WebRTC signal keepalives must stay responsive behind fullscreen games.
      backgroundThrottling: false,
    },
  });

  setMainWindow(mainWindow);
  attachRecoveryHandlers(mainWindow);
  keybindManager.setWindow(mainWindow);

  if (savedState.isMaximized) {
    mainWindow.maximize();
  }

  // URL resolution priority:
  // 1. BACKSPACE_URL env var (managed deployments)
  // 2. Saved instance URL from picker
  // 3. No URL → show instance picker
  const envUrl = process.env.BACKSPACE_URL;
  if (envUrl) {
    mainWindow.loadURL(envUrl);
  } else {
    const savedUrl = loadInstanceUrl();
    if (savedUrl) {
      mainWindow.loadURL(savedUrl);
    } else {
      mainWindow.loadFile(getPickerPath(), { query: { lang: getDesktopLanguage() } });
    }
  }

  mainWindow.once('ready-to-show', () => {
    // Hidden-launch detection. We pass `args: ['--hidden']` on all three platforms
    // (see applyLoginItemSettings), so the argv check is the primary signal. On
    // macOS we also honour `wasOpenedAsHidden` as a fallback for the legacy
    // openAsHidden path on macOS < 13.
    const launchedHidden =
      process.argv.includes('--hidden') ||
      (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAsHidden);

    if (forceShow || !launchedHidden) {
      backgroundUnload.markShown();
      mainWindow?.show();
      if (forceShow) mainWindow?.focus();
    } else {
      backgroundUnload.markHidden();
    }

    // Send any pending deep link that launched the app
    if (pendingDeepLink && mainWindow) {
      mainWindow.webContents.send('deep-link', pendingDeepLink);
      pendingDeepLink = null;
    }
  });

  // Window state persistence — debounced save on resize/move
  let saveTimeout: ReturnType<typeof setTimeout> | null = null;
  const debouncedSave = () => {
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        saveWindowState(mainWindow);
      }
    }, 300);
  };

  mainWindow.on('resize', debouncedSave);
  mainWindow.on('move', debouncedSave);

  mainWindow.on('close', (event) => {
    // Save state before close
    if (mainWindow && !mainWindow.isDestroyed()) {
      saveWindowState(mainWindow);
    }

    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  // The renderer owns the system-audio link and cannot release it when it is reloaded, navigated
  // away or killed, so the main process does. Only once the page is really replaced: a
  // navigation that only starts may still be refused by will-navigate below or turn into a
  // download, and the page that keeps running may be sharing. `did-navigate` fires for a
  // committed cross-document main-frame load; `did-fail-load` for the main frame is the error
  // page that replaced it (-3, ERR_ABORTED, is a cancelled navigation that replaced nothing).
  const resetPrivilegedSession = () => {
    remoteInputApproved = { mouse: false, keyboard: false, gamepad: false };
    screenShareAudioArmed = false;
    activeDisplayMediaSession = null;
    systemAudio.stop();
    winProcessAudio.stop();
    stopAllNativeStreamEngine();
    remoteInputInjector.destroy();
    localGamepadWatcher.stop();
    trayIndicatorState.unreadCount = 0;
    trayIndicatorState.voiceState = 'none';
    refreshAppIconIndicators();
    try { globalShortcut.unregister('CommandOrControl+Alt+Escape'); } catch { /* ignore */ }
  };
  mainWindow.webContents.on('render-process-gone', resetPrivilegedSession);
  mainWindow.webContents.on('did-navigate', resetPrivilegedSession);
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, _description, _url, isMainFrame) => {
    if (isMainFrame && errorCode !== -3) {
      resetPrivilegedSession();
      systemAudio.stop();
      winProcessAudio.stop();
    stopAllNativeStreamEngine();
      remoteInputInjector.destroy();
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    const loadedUrl = mainWindow?.webContents.getURL() ?? '';
    if (loadedUrl.startsWith('http://') || loadedUrl.startsWith('https://')) {
      // Reaching the instance over HTTP(S) confirms network/DNS are up — trigger
      // an automatic update check if the early startup check failed or hasn't run.
      updateScheduler?.onWindowLoaded();
    }
  });

  mainWindow.on('closed', () => {
    systemAudio.stop();
    winProcessAudio.stop();
    stopAllNativeStreamEngine();
    remoteInputInjector.destroy();
    localGamepadWatcher.stop();
    setMainWindow(null);
    mainWindow = null;
    // Clear recovery state so macOS dock-activate (which calls createWindow again)
    // gets a clean slate. Without this, the new window inherits inRecoveryMode=true
    // and the recovery surface is silently lost.
    recoveryStore.markRecoveryExited();
    recoveryStore.update({ mode: 'normal', reason: null });
  });

  // Window focus IPC for notification suppression & background power saving
  mainWindow.on('focus', () => {
    mainWindow?.webContents.send('window-focus-changed', true);
  });
  mainWindow.on('blur', () => {
    mainWindow?.webContents.send('window-focus-changed', false);
  });
  mainWindow.on('hide', () => {
    backgroundUnload.markHidden();
  });
  mainWindow.on('show', () => {
    backgroundUnload.markShown();
  });

  // Intercept own-instance /join/* URLs so they open in-app instead of the
  // system browser. Allow Balacopapo voice call popout and pinned stream/camera
  // floating popup windows ONLY for blank windows (MED-12). Other URLs continue
  // to open externally.
  mainWindow.webContents.setWindowOpenHandler(({ url, frameName }) => {
    const isBlankPopup = url === '' || url === 'about:blank';
    if (frameName === 'balacopapo-call-popout' && isBlankPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1120,
          height: 680,
          minWidth: 520,
          minHeight: 360,
          autoHideMenuBar: true,
          backgroundColor: '#0b0b10',
          icon: path.join(__dirname, '..', 'resources', process.platform === 'win32' ? 'tray-icon.ico' : 'tray-icon.png'),
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    if (frameName && frameName.startsWith('balacopapo-pin-') && isBlankPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 480,
          height: 290,
          minWidth: 260,
          minHeight: 165,
          alwaysOnTop: true,
          autoHideMenuBar: true,
          backgroundColor: '#0b0b10',
          icon: path.join(__dirname, '..', 'resources', process.platform === 'win32' ? 'tray-icon.ico' : 'tray-icon.png'),
          webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
          },
        },
      };
    }
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        if (knownInstanceOrigins.has(u.origin) && u.pathname.startsWith('/join/')) {
          mainWindow?.webContents.send('open-internal-route', u.pathname + u.search);
          return { action: 'deny' };
        }
        shell.openExternal(u.toString());
      }
    } catch { /* malformed URL — deny */ }
    return { action: 'deny' };
  });

  // Lock down any allowed blank popout/pin child windows so they cannot navigate
  // to arbitrary external URLs or spawn further windows (MED-12).
  mainWindow.webContents.on('did-create-window', (childWin) => {
    childWin.webContents.on('will-navigate', (event) => {
      event.preventDefault();
    });
    childWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  });

  // Deny foreign top-level navigations. See navigationPolicy.ts for the
  // mechanism note on why this is safe for the initial instance load, the
  // file:// picker, and cross-instance switching (none of them are
  // `will-navigate` events). setWindowOpenHandler above is unaffected — this
  // only covers same-window top-level navigation, not new-window/tab opens.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isNavigationAllowed({
      targetUrl: url,
      currentUrl: mainWindow?.webContents.getURL() ?? null,
      pickerFileUrl: pathToFileURL(getPickerPath()).href,
      knownInstanceOrigins,
    });
    if (!allowed) {
      console.warn(`[main] Blocked will-navigate to disallowed target: ${url}`);
      event.preventDefault();
    }
  });
}

function getBaseTrayBitmap(): { width: number; height: number; scaleFactor: number; bitmap: Buffer } | null {
  if (baseTrayBitmapCache) return baseTrayBitmapCache;
  if (!baseTrayIcon || baseTrayIcon.isEmpty()) return null;
  const px = process.platform === 'win32' ? 32 : process.platform === 'darwin' ? 44 : 22;
  const scaleFactor = process.platform === 'darwin' ? 2 : 1;
  try {
    const resized = baseTrayIcon.resize({ width: px, height: px, quality: 'best' });
    const size = resized.getSize();
    const bitmap = resized.toBitmap();
    if (size.width > 0 && size.height > 0 && bitmap.length >= size.width * size.height * 4) {
      baseTrayBitmapCache = { width: size.width, height: size.height, scaleFactor, bitmap };
      return baseTrayBitmapCache;
    }
  } catch {
    // ignore resize/bitmap errors
  }
  return null;
}

function refreshAppIconIndicators(): void {
  const language = getDesktopLanguage();
  const tooltip = formatTrayTooltip('Balacopapo', trayIndicatorState, {
    unread: translateDesktop(language, 'tray.statusUnread', {
      count: String(Math.max(0, trayIndicatorState.unreadCount)),
    }),
    muted: translateDesktop(language, 'tray.statusMuted'),
    deafened: translateDesktop(language, 'tray.statusDeafened'),
  });

  if (tray && !tray.isDestroyed() && baseTrayIcon) {
    try {
      tray.setToolTip(tooltip);
      const isIdle = trayIndicatorState.unreadCount <= 0 && trayIndicatorState.voiceState === 'none';
      if (isIdle) {
        tray.setImage(baseTrayIcon);
      } else {
        const cached = getBaseTrayBitmap();
        if (cached) {
          const composited = compositeBgraStatusDots(
            cached.bitmap,
            cached.width,
            cached.height,
            trayIndicatorState,
          );
          const badged = nativeImage.createFromBitmap(composited, {
            width: cached.width,
            height: cached.height,
            scaleFactor: cached.scaleFactor,
          });
          if (!badged.isEmpty()) {
            tray.setImage(badged);
          }
        }
      }
    } catch {
      // ignore tray icon update errors during shutdown
    }
  }

  if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
    try {
      const overlayPng = buildTaskbarOverlayPng(trayIndicatorState, 32);
      if (overlayPng) {
        const overlayImg = nativeImage.createFromBuffer(overlayPng);
        mainWindow.setOverlayIcon(overlayImg, tooltip);
      } else {
        mainWindow.setOverlayIcon(null, '');
      }
    } catch {
      // ignore taskbar overlay errors
    }
  }
}

function createTray(): void {
  const icon = loadTrayIcon();
  baseTrayIcon = icon;
  baseTrayBitmapCache = null;
  tray = new Tray(icon);

  tray.setToolTip('Balacopapo');
  // Context menu is set by the recoveryStore subscriber in app.whenReady,
  // which keeps the menu in sync with update/recovery state.
  refreshAppIconIndicators();

  tray.on('click', () => {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.hide();
    } else {
      ensureMainWindowVisible();
    }
  });
}

// ─── Notifications ──────────────────────────────────────────────────────────

/**
 * Every shown notification stays referenced until it is clicked, closed or
 * fails. Without it the object can be garbage-collected while the toast is
 * still up, and on Windows the click is then dropped (#394).
 */
const shownNotifications = new NotificationRetainer<Notification>();

function showNotification(title: string, body: string, onClick?: () => void): void {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body, silent: false });
  notification.on('click', onClick ?? (() => {
    mainWindow?.show();
    mainWindow?.focus();
  }));
  notification.on('failed', (_event, error) => {
    console.warn('[notifications] a notification could not be shown:', error);
  });
  shownNotifications.retain(notification);
  notification.show();
}

// ─── IPC Handlers ───────────────────────────────────────────────────────────

// ---------------------------------------------------------------------------
// Screen share sources
// ---------------------------------------------------------------------------

interface SerializedScreenSource {
  id: string;
  name: string;
  thumbnailDataUrl: string;
  appIconDataUrl: string | null;
  isScreen: boolean;
}

let pendingScreenSelection: PendingScreenSelection | null = null;
/** Loopback preference for system-picker captures (no preselection carries it there). */
let lastSystemPickerShareAudio: boolean | null = null;

// Linux: a system-audio capture built from PipeWire without Backspace's own
// streams (systemAudio.ts). The module is optional and Linux-only, so it is
// loaded on first use; where it is unavailable the Chromium loopback stays.
const systemAudio = createSystemAudioController({
  platform: process.platform,
  // Optional, Linux-only native module: a static import would fail to load elsewhere.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  loadModule: () => require('@vencord/venmic') as PatchBayModule,
  getPids: () => app.getAppMetrics().map((metric) => metric.pid),
  executablePath: process.execPath,
  isSandboxed,
  log: (message, ...args) => console.warn('[Main:SystemAudio]', message, ...args),
});
// Windows: optional native WASAPI Process Loopback addon (per-window / app-excluded audio).
const winProcessAudio = createWinProcessAudioController();
/** Last enumeration, so a preselected id resolves to its DesktopCapturerSource without a second scan. */
let lastScreenSources: Electron.DesktopCapturerSource[] = [];
/** Last list handed to the renderer, and when: what a throttled or unfocused caller gets back. */
let lastServedScreenSources: SerializedScreenSource[] = [];
let lastScreenEnumerationAt: number | null = null;

async function enumerateScreenSources(): Promise<Electron.DesktopCapturerSource[]> {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 320, height: 180 },
    fetchWindowIcons: true,
  });
  lastScreenSources = sources;
  return sources;
}

function serializeScreenSources(sources: Electron.DesktopCapturerSource[]): SerializedScreenSource[] {
  return sources.map((source) => ({
    id: source.id,
    name: source.name,
    thumbnailDataUrl: source.thumbnail.toDataURL(),
    appIconDataUrl: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : null,
    isScreen: source.id.startsWith('screen:'),
  }));
}

function currentPickerMode(): ScreenSharePickerMode {
  return screenSharePickerMode(process.platform, process.env);
}

/** One-shot: returns and clears the pending preselection, or null when absent or stale. */
function takePendingScreenSelection(): PendingScreenSelection | null {
  const pending = pendingScreenSelection;
  pendingScreenSelection = null;
  return isPendingSelectionFresh(pending, Date.now()) ? pending : null;
}

let remoteInputApproved = { mouse: false, keyboard: false, gamepad: false };
let remoteInputPromptInFlight = false;
let screenShareAudioArmed = false;
let activeDisplayMediaSession: {
  sourceId: string;
  isFullScreen: boolean;
  shareAudio: boolean;
  startedAt: number;
} | null = null;

function isTrustedMainFrame(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (event.sender !== mainWindow.webContents) return false;
  if (event.senderFrame && event.senderFrame !== mainWindow.webContents.mainFrame) return false;
  return true;
}

function currentRenderingInfo() {
  return buildRenderingInfo(renderingState, activeRendering);
}

function registerIpcHandlers(): void {
  ipcMain.on('show-notification', (event, data: { title: string; body: string; options?: { channelId?: string; spaceId?: string; userId?: string } }) => {
    if (!isTrustedMainFrame(event)) return;
    const sender = event.sender;
    const origin = new URL(sender.getURL()).origin;
    showNotification(data.title, data.body, () => {
      if (!mainWindow || mainWindow.isDestroyed() || sender.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      // A toast from a previous home instance must not open IDs on the new one.
      if (sender === mainWindow.webContents && new URL(sender.getURL()).origin === origin && data.options) {
        sender.send('notification-click', data.options);
      }
    });
  });

  ipcMain.on('set-badge-count', (event, count: number) => {
    if (!isTrustedMainFrame(event)) return;
    if (typeof count === 'number' && Number.isFinite(count)) {
      const normalized = Math.max(0, Math.floor(count));
      if (app.setBadgeCount) {
        app.setBadgeCount(normalized);
      }
      if (trayIndicatorState.unreadCount !== normalized) {
        trayIndicatorState.unreadCount = normalized;
        refreshAppIconIndicators();
      }
    }
  });

  ipcMain.on('set-tray-voice-state', (event, rawState: unknown) => {
    if (!isTrustedMainFrame(event)) return;
    const nextState: TrayVoiceIndicator =
      rawState === 'deafened' ? 'deafened' : rawState === 'muted' ? 'muted' : 'none';
    if (trayIndicatorState.voiceState !== nextState) {
      trayIndicatorState.voiceState = nextState;
      refreshAppIconIndicators();
    }
  });

  ipcMain.on('minimize-window', (event) => {
    if (!isTrustedMainFrame(event)) return;
    mainWindow?.minimize();
  });

  ipcMain.on('maximize-window', (event) => {
    if (!isTrustedMainFrame(event)) return;
    if (mainWindow?.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow?.maximize();
    }
  });

  ipcMain.on('close-window', (event) => {
    if (!isTrustedMainFrame(event)) return;
    mainWindow?.close();
  });

  // Connected-origins sync — renderer pushes the current set of instance origins
  // so setWindowOpenHandler can route /join/* URLs in-app synchronously.
  ipcMain.on('set-connected-origins', (evt, origins: unknown) => {
    if (!isTrustedMainFrame(evt)) return;
    if (!Array.isArray(origins)) return;
    knownInstanceOrigins.clear();
    for (const o of origins) {
      if (typeof o !== 'string' || o.length === 0) continue;
      try {
        const parsed = new URL(o);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          knownInstanceOrigins.add(parsed.origin);
        }
      } catch {
        // Ignore malformed origins
      }
    }
  });

  // Instance URL management
  ipcMain.handle('get-instance-url', (event) => {
    if (!isTrustedMainFrame(event)) return null;
    return loadInstanceUrl();
  });

  ipcMain.handle('set-instance-url', async (event, url: string) => {
    if (!isTrustedMainFrame(event)) return;
    if (typeof url !== 'string') return;
    let parsed: URL;
    let normalizedUrl: string;
    try {
      parsed = new URL(url.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
      normalizedUrl = parsed.toString().replace(/\/+$/, '');
    } catch {
      return;
    }

    const currentUrl = event.sender.getURL() || '';
    const isLocalPage = currentUrl.startsWith('file:');
    const savedUrl = loadInstanceUrl();
    if (!isLocalPage && normalizedUrl !== savedUrl && mainWindow && !mainWindow.isDestroyed()) {
      const choice = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['Trocar Instância', 'Cancelar'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: 'Alterar Instância',
        message: `Conectar o aplicativo à instância ${parsed.origin}?`,
        detail: normalizedUrl,
      });
      if (choice.response !== 0) return;
    }

    saveInstanceUrl(normalizedUrl);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.loadURL(normalizedUrl);
      // Force Electron to re-evaluate drag regions after navigation
      mainWindow.webContents.once('did-finish-load', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          const bounds = mainWindow.getBounds();
          mainWindow.setSize(bounds.width + 1, bounds.height);
          mainWindow.setSize(bounds.width, bounds.height);
        }
      });
    }
  });

  ipcMain.handle('clear-instance-url', (event) => {
    if (!isTrustedMainFrame(event)) return;
    clearInstanceUrl();
    if (mainWindow) {
      mainWindow.loadFile(getPickerPath(), { query: { lang: getDesktopLanguage() } });
      // Force Electron to re-evaluate drag regions after navigation
      mainWindow.webContents.once('did-finish-load', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          const bounds = mainWindow.getBounds();
          mainWindow.setSize(bounds.width + 1, bounds.height);
          mainWindow.setSize(bounds.width, bounds.height);
        }
      });
    }
  });

  // Auto-update IPC (MED-13: trusted main frame only)
  ipcMain.on('install-update', (event) => {
    if (!isTrustedMainFrame(event)) return;
    runUpdaterQuitAndInstall();
  });

  ipcMain.on('check-for-updates', (event) => {
    if (!isTrustedMainFrame(event)) return;
    if (getUpdateCapability() === 'external') return;
    const store = getUpdateStore();
    if (!app.isPackaged) {
      store.setStatus({
        phase: 'failed',
        version: null,
        message: 'Auto-update checks require a packaged release build.',
      });
      return;
    }
    try {
      const autoUpdater = loadElectronUpdater();
      updateScheduler?.onManualCheck();
      autoUpdater.checkForUpdates().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        if (store.get().status.phase !== 'failed') {
          store.setStatus({ phase: 'failed', version: null, message });
        }
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'The updater is not available in this build.';
      store.setStatus({ phase: 'failed', version: null, message });
    }
  });

  ipcMain.handle('get-update-status', (event) => {
    if (!isTrustedMainFrame(event)) return null;
    return getUpdateStore().get();
  });

  // Sandbox restrictions are independent of update capability. A package may
  // delegate updates while still supporting host login-item registration.
  ipcMain.handle('is-sandboxed', (event) => {
    if (!isTrustedMainFrame(event)) return true;
    return isSandboxed();
  });

  ipcMain.on('dismiss-update', (event, payload: { version?: unknown }) => {
    if (!isTrustedMainFrame(event)) return;
    const version = typeof payload?.version === 'string' ? payload.version.trim() : '';
    if (version === '') return;
    setDismissedVersion(version);
    // Read back rather than assume. If the write failed, the store keeps the old
    // value and the prompt honestly reappears next launch instead of silently
    // vanishing from a user who would then never see the update again.
    getUpdateStore().setDismissedVersion(loadDismissedVersion());
  });

  ipcMain.on('open-release-page', (event) => {
    if (!isTrustedMainFrame(event)) return;
    void shell.openExternal(releasesUrlForChannel(getUpdateStore().get().channel));
  });

  ipcMain.on('set-update-channel', (event, payload: { channel?: unknown }) => {
    if (!isTrustedMainFrame(event)) return;
    if (!isUpdateChannel(payload?.channel)) return;
    const channel = payload.channel;
    saveUpdateChannel(channel);
    const persisted = loadUpdateChannel();
    const store = getUpdateStore();
    store.setChannel(persisted);
    if (store.get().capability === 'external') return;
    try {
      const autoUpdater = loadElectronUpdater();
      applyUpdaterChannel(autoUpdater, persisted, app.getVersion());
      store.setStatus({ phase: 'idle' });
      autoUpdater.checkForUpdates().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        if (store.get().status.phase !== 'failed') {
          store.setStatus({ phase: 'failed', version: null, message });
        }
      });
    } catch {
      // Auto-updater not available in dev builds
    }
  });

  ipcMain.handle('get-app-version', (event) => {
    if (!isTrustedMainFrame(event)) return '';
    return app.getVersion();
  });

  ipcMain.handle('get-system-idle-seconds', (event) => {
    if (!isTrustedMainFrame(event)) return 0;
    try {
      return powerMonitor.getSystemIdleTime();
    } catch {
      return 0;
    }
  });

  ipcMain.handle('get-background-unload', (event) => {
    if (!isTrustedMainFrame(event)) return false;
    return backgroundUnload.isEnabled();
  });
  ipcMain.handle('set-background-unload', (event, enabled: boolean) => {
    if (!isTrustedMainFrame(event)) return;
    const next = Boolean(enabled);
    saveBackgroundUnloadEnabled(app.getPath('userData'), next);
    backgroundUnload.setEnabled(next);
  });
  ipcMain.on('voice-call-active-changed', (event, active: boolean) => {
    if (!isTrustedMainFrame(event)) return;
    const isActive = Boolean(active);
    backgroundUnload.setInVoiceCall(isActive);
    setVoicePowerSaveBlocker(isActive);
  });

  // Screen share picker coordination (used by setDisplayMediaRequestHandler)
  ipcMain.on('screen-share-selected', (event) => {
    if (!isTrustedMainFrame(event)) return;
    // Handled via ipcMain.once in the display media handler — this is just
    // a safety net to prevent unhandled-message warnings
  });
  // Setup-screen flow: the renderer lists sources up front, and preselects one
  // right before it calls getDisplayMedia(); the handler answers from that.
  // Thumbnails of every open window are pixel data, and the renderer runs the
  // instance's web client — remote code. `screenEnumerationDecision` states the
  // policy: the app's own window only, focused only, and no faster than the
  // cache window, so a page polling on a timer cannot quietly photograph
  // whatever the user switched to.
  ipcMain.handle('get-screen-sources', async (event): Promise<SerializedScreenSource[]> => {
    if (!isTrustedMainFrame(event)) return [];
    const decision = screenEnumerationDecision({
      fromMainWindow: event.sender === mainWindow?.webContents,
      windowFocused: mainWindow?.isFocused() ?? false,
      lastEnumeratedAt: lastScreenEnumerationAt,
      now: Date.now(),
    });
    if (decision === 'deny') return [];
    if (decision === 'serve-cache') return lastServedScreenSources;
    lastServedScreenSources = serializeScreenSources(await enumerateScreenSources());
    lastScreenEnumerationAt = Date.now();
    return lastServedScreenSources;
  });

  ipcMain.handle('get-screen-share-picker-mode', (event) => {
    if (!isTrustedMainFrame(event)) return 'app';
    return currentPickerMode();
  });
  // Whether System Audio on this OS build carries Backspace's own playback
  // (the call) to viewers; the stream settings say so before it is turned on.
  ipcMain.handle('get-system-audio-capability', (event, clientUsesSource: unknown) => {
    if (!isTrustedMainFrame(event)) return 'unknown';
    return withSystemAudioSource(
      ownAudioInSystemAudio(process.platform, process.getSystemVersion()),
      clientUsesSource,
      () => systemAudio.isAvailable(),
    );
  });
  // The virtual source that carries every other app's playback (Linux). The
  // renderer opens it like a microphone and calls stop when the share, or its
  // audio, ends.
  ipcMain.handle('system-audio-start', (event, opts?: { targetAppName?: string }) => {
    if (!isTrustedMainFrame(event) || !screenShareAudioArmed) return { ok: false, reason: 'unauthorized' };
    const targetAppName = typeof opts?.targetAppName === 'string' ? opts.targetAppName.slice(0, 200) : undefined;
    return systemAudio.start(targetAppName ? { targetAppName } : undefined);
  });
  ipcMain.handle('system-audio-stop', (event) => {
    if (!isTrustedMainFrame(event)) return;
    screenShareAudioArmed = false;
    activeDisplayMediaSession = null;
    systemAudio.stop();
  });
  ipcMain.handle('win-process-audio-available', (event) => {
    if (!isTrustedMainFrame(event)) return false;
    return winProcessAudio.isAvailable();
  });
  ipcMain.handle('win-process-audio-start', async (event, opts?: { sourceId?: string | null; excludeSelf?: boolean; channels?: 2 | 6 | 8 }) => {
    // Security (HIGH-W1): require an active display-media session armed by
    // setDisplayMediaRequestHandler and bind capture to the approved sourceId.
    if (!isTrustedMainFrame(event) || !screenShareAudioArmed || !activeDisplayMediaSession) {
      return { ok: false, reason: 'unauthorized' };
    }
    const requestedSourceId = typeof opts?.sourceId === 'string' && opts.sourceId.trim()
      ? opts.sourceId.trim().slice(0, 128)
      : null;
    if (requestedSourceId && requestedSourceId !== activeDisplayMediaSession.sourceId) {
      return { ok: false, reason: 'source_mismatch' };
    }
    if (!requestedSourceId && !activeDisplayMediaSession.isFullScreen) {
      return { ok: false, reason: 'source_mismatch' };
    }
    const sourceId = activeDisplayMediaSession.isFullScreen ? null : activeDisplayMediaSession.sourceId;
    const excludeSelf = opts?.excludeSelf !== false;
    const channels = opts?.channels === 8 ? 8 : opts?.channels === 6 ? 6 : 2;
    return winProcessAudio.startAsync({ sourceId, excludeSelf, channels }, (chunk) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('win-process-audio-pcm', chunk);
      }
    });
  });
  ipcMain.handle('win-process-audio-stop', (event) => {
    if (!isTrustedMainFrame(event)) return;
    screenShareAudioArmed = false;
    activeDisplayMediaSession = null;
    winProcessAudio.stop();
    stopAllNativeStreamEngine();
  });

  // Native GPU Stream Engine sidecar (DXGI + NVENC/AMF/QSV + direct UDP, outside Electron)
  ipcMain.handle('stream-engine:probe', (event) => {
    if (!isTrustedMainFrame(event)) return null;
    return probeNativeStreamEngine();
  });
  ipcMain.handle('stream-engine:start-host', async (event, opts: { target: string; codec: 'hevc' | 'h264'; bitrateMbps: number; fps: number; monitor?: number }) => {
    if (!isTrustedMainFrame(event) || !mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Unauthorized' };
    }
    // Security (CRIT-5): validate target strictly BEFORE displaying it in the OS dialog,
    // and require an active full-screen share approved by setDisplayMediaRequestHandler
    // so a window-only share never leaks the entire physical monitor.
    const targetStr = typeof opts?.target === 'string' ? opts.target.trim() : '';
    if (!isAllowedLanUdpTarget(targetStr)) {
      return { ok: false, error: 'Invalid UDP target (only private RFC1918/loopback IPv4:port in 1024-65535 is allowed)' };
    }
    if (!activeDisplayMediaSession || !activeDisplayMediaSession.isFullScreen) {
      return { ok: false, error: 'Native GPU host requires an active full-screen share session' };
    }
    const confirm = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Permitir Transmissão LAN', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Confirmar Transmissão GPU Direta (UDP)',
      message: `Permitir captura direta da tela via GPU para ${targetStr}?`,
      detail: 'Isso captura toda a tela do monitor selecionado e envia por UDP sem criptografia apenas na rede local.',
    });
    if (confirm.response !== 0) {
      return { ok: false, error: 'User cancelled native stream host' };
    }
    return startNativeStreamHost({ ...opts, target: targetStr });
  });
  ipcMain.handle('stream-engine:start-viewer', async (event, opts: { listenPort: number; title?: string }) => {
    if (!isTrustedMainFrame(event) || !mainWindow || mainWindow.isDestroyed()) {
      return { ok: false, error: 'Unauthorized' };
    }
    const port = Math.max(1024, Math.min(65535, Math.round(Number(opts?.listenPort) || 47998)));
    const confirm = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Abrir Receptor LAN', 'Cancelar'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'Confirmar Receptor de Transmissão GPU (UDP)',
      message: `Abrir porta UDP ${port} para receber transmissão GPU direta na rede local?`,
      detail: 'O vídeo será recebido sem criptografia pela porta UDP local especificada.',
    });
    if (confirm.response !== 0) {
      return { ok: false, error: 'User cancelled native stream viewer' };
    }
    return startNativeStreamViewer({ ...opts, listenPort: port });
  });
  ipcMain.handle('stream-engine:stop', (event, role?: 'host' | 'viewer' | 'all') => {
    if (!isTrustedMainFrame(event)) return;
    if (role === 'host') stopNativeStreamHost();
    else if (role === 'viewer') stopNativeStreamViewer();
    else stopAllNativeStreamEngine();
  });

  // Phase 8C: Native Remote Input Injection (strictly gated by armed flag + mainWindow mainFrame + OS confirmation)
  let cachedWinElevated: boolean | null = null;
  const checkIsWindowsElevated = (): boolean => {
    if (process.platform !== 'win32') return false;
    if (cachedWinElevated !== null) return cachedWinElevated;
    try {
      const res = spawnSync('net', ['session'], { windowsHide: true, timeout: 1500 });
      cachedWinElevated = res.status === 0;
    } catch {
      cachedWinElevated = false;
    }
    return cachedWinElevated;
  };

  let gamepadDriverInstallInFlight = false;
  ipcMain.handle('remote-input:capability', async (event, opts?: { forceRefresh?: boolean }) => {
    if (!isTrustedMainFrame(event)) {
      return { available: false, backend: 'none', gamepadAvailable: false, gamepadBackend: 'none' };
    }
    const cap = await remoteInputInjector.probeCapabilityAsync(Boolean(opts?.forceRefresh));
    return {
      ...cap,
      ...(process.platform === 'win32' ? { isElevated: checkIsWindowsElevated() } : {}),
    };
  });
  ipcMain.handle('remote-input:relaunch-as-admin', async (event) => {
    if (!isTrustedMainFrame(event)) {
      return { ok: false, error: 'Untrusted frame' };
    }
    if (process.platform !== 'win32') {
      return { ok: false, error: 'Unsupported platform' };
    }
    if (checkIsWindowsElevated()) {
      return { ok: true, alreadyElevated: true };
    }
    return new Promise<{ ok: boolean; alreadyElevated?: boolean; error?: string }>((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:BP_RELAUNCH_EXE -Verb RunAs'],
        {
          windowsHide: true,
          timeout: 30_000,
          env: { ...process.env, BP_RELAUNCH_EXE: process.execPath },
        },
        (err) => {
          if (err) {
            resolve({ ok: false, error: 'cancelled' });
            return;
          }
          resolve({ ok: true });
          setTimeout(() => {
            app.quit();
          }, 250);
        },
      );
    });
  });
  ipcMain.handle('remote-input:install-gamepad-driver', async (event) => {
    if (!isTrustedMainFrame(event)) {
      return { ok: false, errorCode: 'launch_failed', message: 'Untrusted frame' };
    }
    if (gamepadDriverInstallInFlight) {
      return { ok: false, errorCode: 'already_in_progress', message: 'Installer download already in progress' };
    }
    gamepadDriverInstallInFlight = true;
    try {
      const result = await downloadAndLaunchViGEmBusInstaller({
        tempDir: app.getPath('temp'),
        openPathFn: (filePath) => shell.openPath(filePath),
      });
      if (result.ok) {
        remoteInputInjector.invalidateGamepadProbeCache();
      }
      return result;
    } finally {
      gamepadDriverInstallInFlight = false;
    }
  });
  ipcMain.handle('remote-input:open-gamepad-driver-page', async (event) => {
    if (!isTrustedMainFrame(event)) return;
    await shell.openExternal(VIGEMBUS_RELEASE_PAGE_URL);
  });
  ipcMain.on(
    'remote-input:arm',
    (
      event,
      armed: boolean,
      displayId?: string | null,
      sourceId?: string | null,
      caps?: { mouse?: boolean; keyboard?: boolean; gamepad?: boolean } | null,
    ) => {
      if (!isTrustedMainFrame(event)) return;
      const enable = armed === true;
      if (!enable) {
        remoteInputApproved = { mouse: false, keyboard: false, gamepad: false };
        remoteInputInjector.setArmed(false);
        try { globalShortcut.unregister('CommandOrControl+Alt+Escape'); } catch { /* ignore */ }
        return;
      }

      // Security (HIGH-W2): split consent per capability (mouse / keyboard / gamepad)
      // so approving gamepad input never silently unlocks OS mouse/keyboard injection.
      const requested = {
        mouse: caps ? caps.mouse === true : true,
        keyboard: caps ? caps.keyboard === true : true,
        gamepad: caps ? caps.gamepad === true : true,
      };
      if (!requested.mouse && !requested.keyboard && !requested.gamepad) return;

      const activateArmedState = () => {
        remoteInputInjector.setArmed(true, displayId, sourceId);
        try {
          globalShortcut.register('CommandOrControl+Alt+Escape', () => {
            remoteInputApproved = { mouse: false, keyboard: false, gamepad: false };
            remoteInputInjector.setArmed(false);
            try { globalShortcut.unregister('CommandOrControl+Alt+Escape'); } catch { /* ignore */ }
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('keybind-action', { actionId: 'remoteControlKillSwitch', pressed: true });
            }
          });
        } catch {
          // Shortcut may already be registered by OS
        }
      };

      const needsMouse = requested.mouse && !remoteInputApproved.mouse;
      const needsKeyboard = requested.keyboard && !remoteInputApproved.keyboard;
      const needsGamepad = requested.gamepad && !remoteInputApproved.gamepad;

      if (!needsMouse && !needsKeyboard && !needsGamepad) {
        activateArmedState();
        return;
      }
      if (remoteInputPromptInFlight || !mainWindow || mainWindow.isDestroyed()) return;
      remoteInputPromptInFlight = true;
      const labels: string[] = [];
      if (needsMouse) labels.push('Mouse');
      if (needsKeyboard) labels.push('Teclado');
      if (needsGamepad) labels.push('Controles virtuais 1–4');
      void dialog.showMessageBox(mainWindow, {
        type: 'warning',
        buttons: ['Permitir', 'Recusar'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: 'Controle Remoto do Sistema',
        message: `Permitir controle remoto (${labels.join(', ')}) nesta sessão de transmissão?`,
        detail: 'Pressione Ctrl+Alt+Esc a qualquer momento para desativar imediatamente o controle remoto.',
      }).then((res) => {
        remoteInputPromptInFlight = false;
        if (res.response === 0 && mainWindow && !mainWindow.isDestroyed()) {
          if (needsMouse) remoteInputApproved.mouse = true;
          if (needsKeyboard) remoteInputApproved.keyboard = true;
          if (needsGamepad) remoteInputApproved.gamepad = true;
          activateArmedState();
        } else if (!remoteInputApproved.mouse && !remoteInputApproved.keyboard && !remoteInputApproved.gamepad) {
          remoteInputInjector.setArmed(false);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('keybind-action', { actionId: 'remoteControlKillSwitch', pressed: true });
          }
        }
      }).catch(() => {
        remoteInputPromptInFlight = false;
        if (!remoteInputApproved.mouse && !remoteInputApproved.keyboard && !remoteInputApproved.gamepad) {
          remoteInputInjector.setArmed(false);
        }
      });
    },
  );
  ipcMain.on('remote-input:mouse', (event, payload: RemoteMouseInputEvent) => {
    if (!isTrustedMainFrame(event) || !remoteInputApproved.mouse) return;
    if (!payload || typeof payload !== 'object') return;
    remoteInputInjector.injectMouse(payload);
  });
  ipcMain.on('remote-input:key', (event, payload: RemoteKeyInputEvent) => {
    if (!isTrustedMainFrame(event) || !remoteInputApproved.keyboard) return;
    if (!payload || typeof payload !== 'object') return;
    remoteInputInjector.injectKey(payload);
  });
  ipcMain.on('remote-input:gamepad', (event, payload: RemoteGamepadInputEvent) => {
    if (!isTrustedMainFrame(event) || !remoteInputApproved.gamepad) return;
    if (!payload || typeof payload !== 'object') return;
    remoteInputInjector.injectGamepad(payload);
  });
  ipcMain.on('remote-input:unplug-gamepad', (event, slot?: number) => {
    if (!isTrustedMainFrame(event)) return;
    remoteInputInjector.unplugGamepad(typeof slot === 'number' ? slot : undefined);
  });
  ipcMain.on('remote-input:release-keys', (event, codes?: string[]) => {
    if (!isTrustedMainFrame(event)) return;
    remoteInputInjector.releaseAllKeys(Array.isArray(codes) ? codes : undefined);
  });
  ipcMain.on('remote-input:heartbeat', (event) => {
    if (
      !isTrustedMainFrame(event)
      || (!remoteInputApproved.mouse && !remoteInputApproved.keyboard && !remoteInputApproved.gamepad)
    ) {
      return;
    }
    remoteInputInjector.heartbeat();
  });
  ipcMain.handle('remote-input:list-local-gamepads', (event): Promise<LocalGamepadDevice[]> => {
    if (!isTrustedMainFrame(event)) return Promise.resolve([]);
    return localGamepadWatcher.probeLocalGamepadsAsync();
  });
  ipcMain.on('remote-input:start-local-gamepad-watch', (event, selectedIndex?: number | null) => {
    if (!isTrustedMainFrame(event)) return;
    const safeIdx = typeof selectedIndex === 'number' && Number.isInteger(selectedIndex) && selectedIndex >= 0
      ? selectedIndex
      : null;
    localGamepadWatcher.start(
      {
        onPads: (pads: LocalGamepadDevice[]) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('local-gamepad-pads', pads);
          }
        },
        onState: (state: LocalGamepadStateEvent) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('local-gamepad-state', state);
          }
        },
      },
      safeIdx,
    );
  });
  ipcMain.on('remote-input:stop-local-gamepad-watch', (event) => {
    if (!isTrustedMainFrame(event)) return;
    localGamepadWatcher.stop();
  });
  // handle, not on: the renderer awaits this before calling getDisplayMedia(),
  // so the selection is guaranteed to be armed when the display-media handler
  // runs. Fire-and-forget left the two unordered — the handler could win, fall
  // back to the prompted flow, and leave this armed to hijack the next share.
  ipcMain.handle('screen-share-preselect', (event, sourceId: string, shareAudio?: boolean) => {
    if (!isTrustedMainFrame(event)) return;
    if (typeof sourceId !== 'string' || !sourceId) return;
    // Security (HIGH-W1): do NOT arm screenShareAudioArmed here; it is armed
    // exclusively by setDisplayMediaRequestHandler when getDisplayMedia() runs.
    pendingScreenSelection = { sourceId, shareAudio: shareAudio === true, at: Date.now() };
  });
  // System-picker sessions have no tile to preselect; the renderer only tells
  // us whether loopback audio should ride along with whatever the portal returns.
  ipcMain.on('screen-share-audio-preference', (event, shareAudio?: boolean) => {
    if (!isTrustedMainFrame(event)) return;
    lastSystemPickerShareAudio = shareAudio === true;
  });

  // Auto-launch settings
  ipcMain.handle('get-auto-launch-settings', (event): { openAtLogin: boolean; startMinimized: boolean } => {
    if (!isTrustedMainFrame(event)) {
      return { openAtLogin: false, startMinimized: false };
    }
    if (isSandboxed()) {
      return { openAtLogin: false, startMinimized: false };
    }

    if (process.platform === 'win32') {
      // Pass path/args so getLoginItemSettings can find the matching launchItems[] entry.
      // We can't know in advance whether the user's saved choice was minimized or not,
      // so we query without args and inspect launchItems[] directly. Use
      // executableWillLaunchAtLogin to honour Task Manager's StartupApproved state.
      const osState = app.getLoginItemSettings({ path: process.execPath });
      const ownEntry = osState.launchItems?.find(
        (item) => item.name === 'Backspace' || item.path?.toLowerCase() === process.execPath.toLowerCase(),
      );
      // When the Run entry exists, its args are the source of truth for startMinimized.
      // When the entry is absent (autostart is off), there is no OS state to read, so we
      // fall back to the disk cache — this preserves the user's preference across an
      // off/on cycle so re-enabling restores their previous startMinimized choice.
      const startMinimized = ownEntry
        ? deriveStartMinimizedFromArgs(ownEntry.args)
        : loadAutoLaunchSettings().startMinimized;
      return {
        openAtLogin: osState.executableWillLaunchAtLogin ?? false,
        startMinimized,
      };
    }
    // macOS and Linux: getLoginItemSettings doesn't expose args, so startMinimized
    // is disk-cached. Rationale: parsing freedesktop Exec= lines on Linux is fragile
    // (quoting, escaping, third-party flags) and the out-of-band edit case is rare;
    // macOS has no introspection. openAtLogin is OS-authoritative on both platforms.
    const saved = loadAutoLaunchSettings();
    const osState = app.getLoginItemSettings();
    return {
      openAtLogin: osState.openAtLogin,
      startMinimized: saved.startMinimized,
    };
  });

  ipcMain.handle('set-auto-launch-settings', async (event, settings: { openAtLogin?: boolean; startMinimized?: boolean }) => {
    if (!isTrustedMainFrame(event)) {
      return { openAtLogin: false, startMinimized: false };
    }
    if (isSandboxed()) {
      return { openAtLogin: false, startMinimized: false };
    }

    // Read current truth from the OS (not from disk) so a partial update preserves
    // whatever the user (or Task Manager / System Settings) most recently set.
    let currentOpenAtLogin: boolean;
    let currentStartMinimized: boolean;

    if (process.platform === 'win32') {
      const osState = app.getLoginItemSettings({ path: process.execPath });
      const ownEntry = osState.launchItems?.find(
        (item) => item.name === 'Backspace' || item.path?.toLowerCase() === process.execPath.toLowerCase(),
      );
      currentOpenAtLogin = osState.executableWillLaunchAtLogin ?? false;
      // See `get-auto-launch-settings`: when the entry is absent, fall back to disk
      // cache so a partial update that re-enables openAtLogin restores the user's
      // previously-saved startMinimized choice rather than resetting to false.
      currentStartMinimized = ownEntry
        ? deriveStartMinimizedFromArgs(ownEntry.args)
        : loadAutoLaunchSettings().startMinimized;
    } else {
      const osState = app.getLoginItemSettings();
      const saved = loadAutoLaunchSettings();
      currentOpenAtLogin = osState.openAtLogin;
      currentStartMinimized = saved.startMinimized;
    }

    const newOpenAtLogin = settings.openAtLogin ?? currentOpenAtLogin;
    const newStartMinimized = settings.startMinimized ?? currentStartMinimized;

    // Security (MED-13): require explicit user confirmation before enabling OS
    // startup persistence so a compromised renderer cannot silently install a login item.
    if (newOpenAtLogin && !currentOpenAtLogin && mainWindow && !mainWindow.isDestroyed()) {
      const confirm = await dialog.showMessageBox(mainWindow, {
        type: 'question',
        buttons: ['Permitir', 'Cancelar'],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
        title: 'Iniciar com o Sistema',
        message: 'Permitir que o Balacopapo inicie automaticamente ao entrar no sistema?',
      });
      if (confirm.response !== 0) {
        return { openAtLogin: currentOpenAtLogin, startMinimized: currentStartMinimized };
      }
    }

    applyLoginItemSettings(newOpenAtLogin, newStartMinimized);

    // Persist startMinimized as a disk cache for the macOS / Linux read path.
    // We also save openAtLogin for forward compatibility / debugging, but it is
    // never the source of truth on read.
    saveAutoLaunchSettings({
      openAtLogin: newOpenAtLogin,
      startMinimized: newStartMinimized,
    });

    return { openAtLogin: newOpenAtLogin, startMinimized: newStartMinimized };
  });

  // Keybinds (CRIT-6 / MED-13: trusted main frame only)
  ipcMain.handle('keybinds-sync', (event, keybinds) => {
    if (!isTrustedMainFrame(event)) return false;
    keybindManager.updateKeybinds(keybinds);
    return keybindManager.isHookRunning();
  });
  ipcMain.handle('keybind-portal-status', (event) => {
    if (!isTrustedMainFrame(event)) return null;
    keybindManager.refreshPortal();
    return keybindManager.getPortalStatus();
  });
  ipcMain.on('keybind-portal-retry', (event) => {
    if (!isTrustedMainFrame(event)) return;
    keybindManager.retryPortal();
  });

  ipcMain.handle('check-accessibility', (event) => {
    if (!isTrustedMainFrame(event)) return false;
    return keybindManager.checkAccessibility();
  });

  // Recovery / boot-stall protocol (MED-13: trusted main frame only)
  ipcMain.on('renderer-ready', (event) => {
    if (!isTrustedMainFrame(event)) return;
    handleRendererReady();
  });

  ipcMain.on('recovery-action', (event, action: unknown) => {
    if (!isTrustedMainFrame(event)) return;
    if (!isValidRecoveryAction(action)) {
      console.warn('[recovery] ignored unknown action:', action);
      return;
    }
    handleRecoveryAction(action);
  });

  ipcMain.handle('get-recovery-state', (event) => {
    if (!isTrustedMainFrame(event)) return null;
    return recoveryStore.get();
  });
}

// ─── Auto-Update ────────────────────────────────────────────────────────────

/**
 * How long to wait for `quitAndInstall()` to actually take the app down before
 * concluding it silently did nothing.
 *
 * electron-updater's `quitAndInstall()` can return normally without starting an
 * install. On macOS this is the documented shape of MacUpdater.quitAndInstall():
 * when Squirrel never staged the update it registers a listener for an event
 * that will never fire and returns. No error, no exception, no restart. That is
 * exactly the dead button this watchdog exists to catch on any platform where
 * the same thing can happen.
 */
const INSTALL_WATCHDOG_MS = 5_000;
const DOWNLOAD_STALL_MS = 60_000;

function runUpdaterQuitAndInstall(): void {
  const store = getUpdateStore();
  const snapshot = store.get();

  if (snapshot.capability === 'external') return;
  if (snapshot.capability === 'manual') {
    void shell.openExternal(releasesUrlForChannel(snapshot.channel));
    return;
  }

  const isLinuxNativePkg =
    process.platform === 'linux' && (getLinuxInstallKind() === 'deb' || getLinuxInstallKind() === 'rpm');

  try {
    const autoUpdater = loadElectronUpdater();
    if (isLinuxNativePkg) {
      // Native .deb/.rpm installs authenticate via pkexec (which can take >5s while
      // the user enters their password). Keep the window alive until pkexec finishes;
      // LinuxPackageUpdater relaunches and calls app.quit() on success, or emits 'error'.
      autoUpdater.quitAndInstall(false, true);
      return;
    }
    // Mark quitting BEFORE calling quitAndInstall so mainWindow's close handler
    // does not call event.preventDefault() + hide() and abort electron-updater's exit.
    isQuitting = true;
    overlayManager.destroy();
    backgroundUnload.dispose();
    setVoicePowerSaveBlocker(false);
    // Silent NSIS install on Windows; AppImage uses non-silent flag + relaunch.
    autoUpdater.quitAndInstall(process.platform === 'win32', true);
  } catch (err: unknown) {
    isQuitting = false;
    const message = err instanceof Error ? err.message : 'The updater is not available in this build.';
    recoveryStore.update({
      updateState: 'error',
      lastUpdateError: { message, code: extractErrorCode(err), at: Date.now() },
      lastCheckResult: 'failed',
    });
    store.setStatus({
      phase: 'failed',
      version: statusVersion(snapshot.status),
      message,
    });
    return;
  }

  setTimeout(() => {
    const current = getUpdateStore().get();
    if (current.status.phase !== 'ready') return;
    isQuitting = false;
    const msg = 'Restarting to install the update did not start. Please download and run the installer manually.';
    recoveryStore.update({
      updateState: 'error',
      lastUpdateError: { message: msg, code: 'INSTALL_TIMEOUT', at: Date.now() },
      lastCheckResult: 'failed',
    });
    getUpdateStore().setStatus({
      phase: 'failed',
      version: statusVersion(current.status),
      message: msg,
    });
  }, INSTALL_WATCHDOG_MS);
}

let updateStore: UpdateStatusStore | null = null;

/**
 * The update status store, built on first use.
 *
 * Construction needs `app.getPath('userData')` and the signature probe, so it
 * cannot run at module load. Every caller is post-`whenReady`, and the lazy
 * getter means the IPC handlers (registered before the updater starts) and the
 * updater itself share one instance without ordering constraints.
 */
let linuxPackageUpdaterSingleton: LinuxPackageUpdater | null = null;

function loadElectronUpdater(): import('electron-updater').AppUpdater {
  if (process.platform === 'linux') {
    const kind = getLinuxInstallKind();
    if (kind === 'deb' || kind === 'rpm') {
      if (!linuxPackageUpdaterSingleton) {
        linuxPackageUpdaterSingleton = new LinuxPackageUpdater({
          format: kind,
          relaunchAndQuit: () => {
            isQuitting = true;
            overlayManager.destroy();
            backgroundUnload.dispose();
            setVoicePowerSaveBlocker(false);
            try {
              // eslint-disable-next-line @typescript-eslint/no-require-imports
              const { spawn } = require('node:child_process') as typeof import('node:child_process');
              const child = spawn(process.execPath, [], { detached: true, stdio: 'ignore' });
              child.unref?.();
            } catch {
              // Best effort relaunch
            }
            app.quit();
          },
        });
      }
      return linuxPackageUpdaterSingleton as unknown as import('electron-updater').AppUpdater;
    }
  }
  // Optional lazy load so dev/unpackaged tests do not pull electron-updater at module import.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { autoUpdater } = require('electron-updater') as typeof import('electron-updater');
  return autoUpdater;
}

function getUpdateStore(): UpdateStatusStore {
  if (updateStore === null) {
    updateStore = new UpdateStatusStore(getUpdateCapability(), loadDismissedVersion(), loadUpdateChannel());
    updateStore.subscribe((snapshot) => {
      mainWindow?.webContents.send('update-status-changed', snapshot);
    });
  }
  return updateStore;
}

/**
 * Fires the native update notification, if this snapshot warrants one.
 *
 * Asks `shouldPromptForUpdate` rather than deciding for itself, so the toast and
 * the notification cannot disagree about whether the user already said "later".
 *
 * The body branches on capability. Telling a macOS user to "click to restart and
 * install" when the build physically cannot install is the same lie as the dead
 * Restart button, just delivered by the OS instead of the app.
 */
function notifyAboutUpdate(snapshot: UpdateSnapshot): void {
  if (!shouldPromptForUpdate(snapshot)) return;
  // A focused user can see the in-app toast. Notifying as well is noise.
  if (mainWindow?.isFocused()) return;

  const version = statusVersion(snapshot.status);
  if (version === null) return;

  if (snapshot.status.phase === 'ready' && snapshot.capability === 'auto') {
    showNotification(
      'Balacopapo update ready',
      `Click to restart and install version ${version}.`,
      () => runUpdaterQuitAndInstall(),
    );
    return;
  }

  showNotification(
    `Balacopapo ${version} is available`,
    'Click to open the download page.',
    () => { void shell.openExternal(releasesUrlForChannel(snapshot.channel)); },
  );
}

function initAutoUpdater(): void {
  const capability = getUpdateCapability();
  const store = getUpdateStore();

  if (capability === 'external') {
    recoveryStore.update({ updateState: 'external' });
    console.log('[update] capability=external (updates are managed by Flatpak)');
    return;
  }

  try {
    const autoUpdater = loadElectronUpdater();

    // A build that cannot install its own updates must not download them.
    //
    // With autoDownload on, an ad-hoc signed macOS build pulls the full release
    // archive, hands it to Squirrel.Mac, and Squirrel rejects it because the
    // running app's designated requirement is a literal cdhash that no other
    // build can satisfy. The archive then sits on disk forever (228 MB measured
    // on a real machine, since it is stored twice) and the whole cycle repeats
    // on the next check. Turning the download off removes the wasted transfer,
    // the wasted disk, and the spurious install error all at once.
    applyUpdaterChannel(autoUpdater, store.get().channel ?? loadUpdateChannel(), app.getVersion());
    autoUpdater.autoDownload = capability === 'auto';
    autoUpdater.autoInstallOnAppQuit = capability === 'auto';
    autoUpdater.autoRunAppAfterInstall = capability === 'auto';

    if (capability === 'manual') {
      // Reclaim whatever earlier versions of this app already stranded.
      purgeUpdaterCache(process.resourcesPath);
    }

    setAutoUpdater(autoUpdater);

    let updateConfirmed = false;
    // The version the current check cycle is about. `download-progress` and the
    // `error` event carry no version of their own, so it is tracked here.
    let pendingVersion: string | null = null;
    // Last percent pushed to the renderer. download-progress fires per chunk;
    // only whole-percent changes are worth an IPC message.
    let lastPercent = -1;
    let downloadStallTimer: ReturnType<typeof setTimeout> | null = null;

    const clearDownloadStallTimer = () => {
      if (downloadStallTimer) {
        clearTimeout(downloadStallTimer);
        downloadStallTimer = null;
      }
    };

    const armDownloadStallTimer = (version: string) => {
      clearDownloadStallTimer();
      downloadStallTimer = setTimeout(() => {
        downloadStallTimer = null;
        if (store.get().status.phase !== 'downloading') return;
        const message = 'Update download timed out with no progress.';
        console.warn('[updater] download stalled for version:', version);
        recoveryStore.update({
          updateState: 'error',
          lastUpdateError: { message, code: 'DOWNLOAD_STALL', at: Date.now() },
          lastCheckResult: 'failed',
        });
        store.setStatus({ phase: 'failed', version, message });
        mainWindow?.webContents.send('update-error', {
          message,
          releaseUrl: releasesUrlForChannel(store.get().channel),
        });
        updateScheduler?.onCheckFailed();
      }, DOWNLOAD_STALL_MS);
    };

    autoUpdater.on('checking-for-update', () => {
      clearDownloadStallTimer();
      recoveryStore.update({ updateState: 'checking', lastCheckResult: null });
      store.setStatus({ phase: 'checking' });
      updateConfirmed = false;
      lastPercent = -1;
    });

    autoUpdater.on('update-available', (info: { version: string }) => {
      const version = info.version.slice(0, 32);
      pendingVersion = version;
      // Only an auto-capable build is about to attempt anything, so only there
      // can a later error be an install failure worth reporting.
      updateConfirmed = capability === 'auto';

      if (capability === 'auto') {
        recoveryStore.update({ updateState: 'downloading', updateVersion: version });
        store.setStatus({ phase: 'downloading', version, percent: 0, bytesPerSecond: 0 });
        armDownloadStallTimer(version);
      } else {
        recoveryStore.update({ updateState: 'available-manual', updateVersion: version });
        store.setStatus({ phase: 'available', version });
      }

      mainWindow?.webContents.send('update-available', { version });

      // In manual mode this is the end of the line, so this is the moment to
      // tell the user. In auto mode the notification waits for the download.
      if (capability === 'manual') {
        updateScheduler?.onCheckSucceeded();
        notifyAboutUpdate(store.get());
      }
    });

    autoUpdater.on('update-not-available', () => {
      clearDownloadStallTimer();
      updateConfirmed = false;
      pendingVersion = null;
      updateScheduler?.onCheckSucceeded();
      recoveryStore.update({ updateState: 'idle', lastCheckResult: 'up-to-date' });
      store.setStatus({ phase: 'up-to-date', checkedAt: Date.now() });
      setTimeout(() => {
        if (recoveryStore.get().lastCheckResult === 'up-to-date') {
          recoveryStore.update({ lastCheckResult: null });
        }
        if (store.get().status.phase === 'up-to-date') {
          store.setStatus({ phase: 'idle' });
        }
      }, 5_000);
    });

    autoUpdater.on('download-progress', (progress: { percent?: number; bytesPerSecond?: number }) => {
      if (pendingVersion === null) return;
      armDownloadStallTimer(pendingVersion);
      const percent = Math.max(0, Math.min(100, Math.round(progress.percent ?? 0)));
      if (percent === lastPercent) return;
      lastPercent = percent;
      store.setStatus({
        phase: 'downloading',
        version: pendingVersion,
        percent,
        bytesPerSecond: Math.max(0, Math.round(progress.bytesPerSecond ?? 0)),
      });
    });

    autoUpdater.on('update-downloaded', (info: { version: string }) => {
      clearDownloadStallTimer();
      const version = info.version.slice(0, 32);
      pendingVersion = version;
      updateScheduler?.onCheckSucceeded();
      recoveryStore.update({ updateState: 'downloaded', updateVersion: version });
      store.setStatus({ phase: 'ready', version });
      mainWindow?.webContents.send('update-downloaded', { version });
      notifyAboutUpdate(store.get());
    });

    autoUpdater.on('error', (err: unknown) => {
      clearDownloadStallTimer();
      const message = err instanceof Error ? err.message : String(err);
      const code = extractErrorCode(err);
      console.warn('[updater] error:', code ?? 'unknown', message);
      recoveryStore.update({
        updateState: 'error',
        lastUpdateError: { message, code, at: Date.now() },
        lastCheckResult: 'failed',
      });
      setTimeout(() => {
        if (recoveryStore.get().lastCheckResult === 'failed') {
          recoveryStore.update({ lastCheckResult: null });
        }
      }, 5_000);

      if (updateConfirmed) {
        // An update was actually being applied. This is news.
        store.setStatus({ phase: 'failed', version: pendingVersion, message });
        mainWindow?.webContents.send('update-error', {
          message,
          releaseUrl: releasesUrlForChannel(store.get().channel),
        });
        notifyAboutUpdate(store.get());
        updateScheduler?.onCheckFailed();
        return;
      }

      // A check-phase failure: nothing was attempted, so there is nothing for
      // the user to act on. Recorded with no version, which keeps it out of the
      // toast (see shouldPromptForUpdate) while the settings panel and titlebar
      // pill still surface the failure reason clearly.
      store.setStatus({ phase: 'failed', version: null, message });
      updateScheduler?.onCheckFailed();
    });

    updateScheduler?.dispose();
    updateScheduler = createUpdateCheckScheduler({
      getPhase: () => store.get().status.phase,
      runCheck: () => {
        updateConfirmed = false;
        autoUpdater.autoDownload = capability === 'auto';
        autoUpdater.checkForUpdates().catch(() => {});
      },
    });
    updateScheduler.start();
  } catch {
    // Auto-updater unavailable — recovery surface still functions, just
    // without update affordances. autoUpdaterRef stays null; recovery action
    // handlers no-op on update-related actions.
  }
}

// ─── Deep Linking ───────────────────────────────────────────────────────────

function isAppDeepLink(url: string): boolean {
  return url.startsWith('balacopapo://') || url.startsWith('backspace://');
}

function handleDeepLink(url: string): void {
  if (!isAppDeepLink(url)) return;

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('deep-link', url);
    ensureMainWindowVisible();
  } else {
    // App not ready yet or unloaded in background — store and restore if ready
    pendingDeepLink = url;
    if (backgroundUnload.isUnloaded() && app.isReady()) {
      ensureMainWindowVisible();
    }
  }
}


// Software rendering ("no GPU") mode. Must be decided before `app.whenReady()`: it moves
// compositing, raster and video textures from VRAM to CPU/RAM. Chosen by the user in
// Settings → Desktop, forced by `--software-rendering` / BALACOPAPO_SOFTWARE_RENDERING=1,
// or enabled automatically after repeated GPU process crashes (see child-process-gone).
const userDataDir = (() => {
  try {
    return app.getPath('userData');
  } catch {
    return path.join(os.homedir(), '.config', 'Balacopapo');
  }
})();
const renderingStatePath = path.join(userDataDir, 'rendering-mode.json');
const mainErrorLogPath = path.join(userDataDir, 'logs', 'main-errors.log');
let renderingState = loadRenderingState(renderingStatePath);
const activeRendering = resolveRenderingMode(renderingState);
const softwareRendering = activeRendering.software;

// A stray exception in the main process otherwise opens Electron's native error dialog.
installProcessErrorHandlers({ proc: process, logFile: mainErrorLogPath });

if (softwareRendering) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu-compositing');
  // Keep canvas/WebGL working through SwiftShader once the GPU is off.
  app.commandLine.appendSwitch('enable-unsafe-swiftshader');
  console.warn(`[main] Software rendering active (${activeRendering.reason})`);
}

// Enable hardware H.265 / HEVC WebRTC receive (NVDEC, AMF, QuickSync, VideoToolbox)
// only when hardware rendering is enabled. On Windows, experimental MediaFoundation
// HEVC *send* (`WebRtcAllowH265Send` + `PlatformHEVCEncoderSupport`) is known to
// trigger DXGI_ERROR_DEVICE_HUNG / GPU TDR black screens during WGC/DXGI screen
// capture on NVIDIA/AMD drivers, so keep HEVC send off by default on win32
// (opt-in via BALACOPAPO_ENABLE_WIN_H265_ENCODE=1).
const chromiumEnabledFeatures: string[] = [];
if (!softwareRendering) {
  chromiumEnabledFeatures.push('WebRtcAllowH265Receive', 'PlatformHEVCDecoderSupport');
  if (process.platform !== 'win32' || process.env.BALACOPAPO_ENABLE_WIN_H265_ENCODE === '1') {
    chromiumEnabledFeatures.push('WebRtcAllowH265Send', 'PlatformHEVCEncoderSupport');
  }
}

// Electron 36+ defaults to GTK 4 on GNOME, which crashes if GTK 2/3
// libraries are loaded in the same process. Force GTK 3 for compatibility.
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('gtk-version', '3');
  // Chromium ships PulseAudio loopback for screen-share behind a feature flag.
  // Without it, returning `audio: 'loopback'` from setDisplayMediaRequestHandler
  // fails the whole getDisplayMedia request — screen share never starts when the
  // user has "Share system audio" enabled.
  chromiumEnabledFeatures.push('PulseaudioLoopbackForScreenShare');

  // Keep PipeWire screen capture enabled on all Linux sessions (works via
  // xdg-desktop-portal under both XWayland and native Wayland).
  chromiumEnabledFeatures.push('WebRTCPipeWireCapturer');

  // Use Chromium's automatic Ozone platform selection (`auto`: native Wayland
  // on Wayland sessions, X11 on X11 sessions). Forcing `--ozone-platform=x11`
  // alongside `--gtk-version=3` under Wayland can crash Electron 43 at startup
  // due to GTK/Wayland vs Ozone/X11 backend mismatch. Users who explicitly want
  // XWayland can still opt in via `BALACOPAPO_DISABLE_WAYLAND=1` or CLI flags.
  const hasExplicitOzoneFlag = process.argv.some(
    (arg) => arg === '--ozone-platform' || arg.startsWith('--ozone-platform='),
  );
  if (!hasExplicitOzoneFlag) {
    if (process.env.BALACOPAPO_DISABLE_WAYLAND === '1') {
      // Align GTK3 with X11/XWayland so GTK never opens a Wayland connection
      // while Chromium Ozone runs on X11 (prevents startup SIGSEGV on KDE/Wayland).
      process.env.GDK_BACKEND = 'x11';
      app.commandLine.appendSwitch('ozone-platform-hint', 'x11');
    } else {
      app.commandLine.appendSwitch('ozone-platform-hint', 'auto');
      chromiumEnabledFeatures.push('WaylandWindowDecorations');
    }
  }

  // Hardware video decode/encode via VA-API (AMD Radeon/Mesa, Intel iGPU/Arc,
  // NVIDIA via nvidia-vaapi-driver) instead of falling back to CPU software video.
  if (process.env.BALACOPAPO_DISABLE_VAAPI !== '1' && !softwareRendering) {
    chromiumEnabledFeatures.push('VaapiVideoDecodeLinuxGL', 'VaapiVideoEncoder');
  }
}

if (chromiumEnabledFeatures.length > 0) {
  app.commandLine.appendSwitch('enable-features', chromiumEnabledFeatures.join(','));
}
// Allow Web Audio / muted WebRTC keep-alive <audio> elements to start immediately
// in the packaged desktop shell without getting stuck suspended on Linux/PipeWire.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Prevent Chromium from throttling timers or suspending the renderer behind fullscreen games
// (avoids random WebSocket & LiveKit voice call disconnects while gaming or minimized).
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
// Prevent Windows DWM occlusion from discarding GPU compositor textures when
// minimized or behind fullscreen games (keeps restoring the window snappy).
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Cap Chromium's in-memory GPU shader/program cache to 16 MB so VRAM stays lean on 4 GB GPUs.
app.commandLine.appendSwitch('gpu-program-cache-size-kb', '16384');
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
}

// Windows: AppUserModelId must match electron-builder's appId (com.balacopapo.desktop)
// so taskbar/Start Menu icons & toast notifications never collide with Backspace
// when both apps are installed side by side.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.balacopapo.desktop');
}

/**
 * Request a clean app quit. Sets the isQuitting flag so the window 'close'
 * handler doesn't intercept (which would just hide the window) and then
 * triggers app.quit(). Exported so the recovery module can request a quit
 * via setOnQuitRequested without reaching into private state.
 */
export function requestQuit(): void {
  isQuitting = true;
  app.quit();
}

// Set as default protocol handler (Balacopapo + legacy Backspace)
app.setAsDefaultProtocolClient('balacopapo');
app.setAsDefaultProtocolClient('backspace');

// macOS: open-url event
app.on('open-url', (event, url) => {
  event.preventDefault();
  handleDeepLink(url);
});

// Windows/Linux: single instance lock — deep links come as second-instance args
const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    // Find the deep link URL in the command line args
    const deepLinkArg = commandLine.find((arg) => isAppDeepLink(arg));
    if (deepLinkArg) {
      handleDeepLink(deepLinkArg);
    }

    // Focus the existing window (or recreate it if unloaded in background)
    ensureMainWindowVisible();
  });

  // ─── App Lifecycle ──────────────────────────────────────────────────────────

  app.whenReady().then(async () => {
    // Development runs inside the stock Electron.app bundle, whose Dock icon
    // macOS caches per bundle, so the copied icns in the dev script does not
    // show. Set it at runtime; packaged builds carry the icon in their own
    // bundle and skip this.
    if (process.platform === 'darwin' && !app.isPackaged && app.dock) {
      app.dock.setIcon(path.join(__dirname, '..', 'build', 'icon.png'));
    }

    // Win/Linux: frameless window has no menu bar, but we still need an
    // application menu so keyboard accelerators (Ctrl+C/V/X/Z/A) work.
    // The macOS app menu is owned by the recoveryStore subscriber below
    // (so it can re-render with current update/recovery state). Rebuilt on a
    // language change, hence a function rather than a one-off.
    const applyEditOnlyMenu = (): void => {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        {
          label: translateDesktop(getDesktopLanguage(), 'menu.edit'),
          submenu: [
            { role: 'undo' },
            { role: 'redo' },
            { type: 'separator' },
            { role: 'cut' },
            { role: 'copy' },
            { role: 'paste' },
            { role: 'selectAll' },
          ],
        },
      ]));
    };
    if (process.platform !== 'darwin') {
      applyEditOnlyMenu();
    }

    // Purge ALL stale caches so Electron always loads fresh code on launch
    await session.defaultSession.clearStorageData({ storages: ['serviceworkers'] });
    await session.defaultSession.clearCache();

    // Explicitly allow media, speaker-selection, display-capture, notifications
    // and clipboard permissions for trusted instance origins while denying
    // sensitive hardware/location APIs (geolocation, usb, serial, hid, midi).
    // Handles Electron 43's `speaker-selection` and `unknown` permission enums,
    // `details.securityOrigin`, and empty/`'null'` origins emitted during
    // `navigator.mediaDevices.enumerateDevices()` / `permissions.query()`.
    // Permission checks fire constantly (every `enumerateDevices()` / `permissions.query()`),
    // so the persisted instance URL is memoised instead of re-read from disk each time, and
    // the handlers can never throw into the main process: on an unexpected error the main
    // window keeps its permissions and everything else is denied.
    let savedInstanceUrlCache: { at: number; url: string | null } | null = null;
    const getSavedInstanceUrl = (): string | null => {
      const now = Date.now();
      if (!savedInstanceUrlCache || now - savedInstanceUrlCache.at > 5_000) {
        savedInstanceUrlCache = { at: now, url: process.env.BACKSPACE_URL ?? loadInstanceUrl() };
      }
      return savedInstanceUrlCache.url;
    };
    const decidePermission = (
      webContents: Electron.WebContents | null,
      permission: string,
      origins: { requestingOrigin?: string; securityOrigin?: string; requestingUrl?: string },
    ): boolean => {
      const alive = webContents && !webContents.isDestroyed() ? webContents : null;
      const mainAlive = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      const isMainWindow = Boolean(alive && mainAlive && alive === mainAlive.webContents);
      try {
        const granted = shouldGrantDesktopPermission({
          permission,
          ...origins,
          webContentsUrl: alive ? alive.getURL() : null,
          isMainWindow,
          isBrowserProcessCheck: webContents === null,
          knownInstanceOrigins,
          savedInstanceUrl: getSavedInstanceUrl(),
          mainWindowUrl: mainAlive ? mainAlive.webContents.getURL() : null,
        });
        if (!granted) console.warn('[Main:Permissions] Denied:', { permission, ...origins });
        return granted;
      } catch (err) {
        console.error('[Main:Permissions] Policy evaluation failed:', err);
        return isMainWindow;
      }
    };
    // Security (MED-12): Block webview attachment globally across all WebContents.
    app.on('web-contents-created', (_event, contents) => {
      contents.on('will-attach-webview', (ev) => {
        ev.preventDefault();
      });
    });

    session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) =>
      decidePermission(webContents, permission, {
        requestingOrigin,
        securityOrigin: details?.securityOrigin,
        requestingUrl: details?.requestingUrl,
      }));
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      callback(decidePermission(webContents, permission, {
        securityOrigin: details && 'securityOrigin' in details ? details.securityOrigin : undefined,
        requestingUrl: details?.requestingUrl,
      }));
    });

    // Intercept getDisplayMedia(). Two ways to answer it:
    //   1. Preselected (current web client): ScreenShareSetup listed the
    //      sources via get-screen-sources, the user picked a tile, and the
    //      renderer awaited screen-share-preselect before calling
    //      getDisplayMedia(). Answer immediately, no prompt.
    //   2. Prompted (older web clients, or nothing preselected): push the
    //      sources to the renderer and wait for screen-share-selected.
    // Audio loopback controlled by user's shareAudio toggle.
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      console.log('[Main:ScreenShare] Handler invoked');
      try {
        const pending = takePendingScreenSelection();
        if (pending) {
          let selected = lastScreenSources.find((s) => s.id === pending.sourceId);
          if (!selected) selected = (await enumerateScreenSources()).find((s) => s.id === pending.sourceId);
          if (!selected) {
            console.warn('[Main:ScreenShare] Preselected source vanished:', pending.sourceId);
            // @ts-ignore — deny the request without crashing
            callback();
            return;
          }
          const includeLoopbackAudio = pending.shareAudio && request.audioRequested !== false;
          console.log('[Main:ScreenShare] Using preselected source:', pending.sourceId, 'audio:', pending.shareAudio, 'loopback:', includeLoopbackAudio);
          activeDisplayMediaSession = {
            sourceId: selected.id,
            isFullScreen: selected.id.startsWith('screen:'),
            shareAudio: pending.shareAudio,
            startedAt: Date.now(),
          };
          screenShareAudioArmed = pending.shareAudio;
          overlayManager.setTargetDisplayId(selected.display_id || null);
          remoteInputInjector.setTargetCaptureSource(selected.display_id || null, selected.id);
          callback({ video: selected, ...(includeLoopbackAudio ? { audio: 'loopback' } : {}) });
          return;
        }

        const sources = await enumerateScreenSources();
        console.log('[Main:ScreenShare] Got', sources.length, 'sources');

        if (sources.length === 0) {
          console.warn('[Main:ScreenShare] No sources — Screen Recording permission may not be granted, or the system picker was cancelled');
          // @ts-ignore — Electron throws if we pass {} when video was requested; pass nothing to deny
          callback();
          return;
        }

        // System picker (Wayland portal): the user already chose in the
        // portal dialog and this is the only source it returned. Answer
        // directly instead of showing a one-tile grid.
        if (currentPickerMode() === 'system' && sources.length === 1) {
          // Default off: this branch answers without consulting the renderer, so
          // a web client too old to send a preference must not have its audio
          // captured against the setting it thinks is in force.
          const shareAudio = lastSystemPickerShareAudio ?? false;
          console.log('[Main:ScreenShare] System picker returned one source:', sources[0]!.id, 'audio:', shareAudio);
          activeDisplayMediaSession = {
            sourceId: sources[0]!.id,
            isFullScreen: sources[0]!.id.startsWith('screen:'),
            shareAudio,
            startedAt: Date.now(),
          };
          screenShareAudioArmed = shareAudio;
          overlayManager.setTargetDisplayId(sources[0]!.display_id || null);
          remoteInputInjector.setTargetCaptureSource(sources[0]!.display_id || null, sources[0]!.id);
          callback({ video: sources[0]!, ...(shareAudio ? { audio: 'loopback' } : {}) });
          return;
        }

        // Send sources to renderer, wait for user selection
        mainWindow?.webContents.send('screen-share-sources', serializeScreenSources(sources));

        const { sourceId, shareAudio } = await new Promise<{ sourceId: string | null; shareAudio: boolean }>((resolve) => {
          const onSelect = (ev: Electron.IpcMainEvent, id: string | null, wantAudio?: boolean) => {
            if (!isTrustedMainFrame(ev)) return;
            ipcMain.removeListener('screen-share-selected', onSelect);
            resolve({ sourceId: id, shareAudio: wantAudio ?? true });
          };
          ipcMain.on('screen-share-selected', onSelect);
        });
        console.log('[Main:ScreenShare] User selected:', sourceId, 'audio:', shareAudio);

        if (!sourceId) {
          // @ts-ignore — deny the request without crashing
          callback();
          return;
        }

        const selected = sources.find((s) => s.id === sourceId);
        if (!selected) {
          // @ts-ignore — deny the request without crashing
          callback();
          return;
        }

        activeDisplayMediaSession = {
          sourceId: selected.id,
          isFullScreen: selected.id.startsWith('screen:'),
          shareAudio,
          startedAt: Date.now(),
        };
        screenShareAudioArmed = shareAudio;
        overlayManager.setTargetDisplayId(selected.display_id || null);
        remoteInputInjector.setTargetCaptureSource(selected.display_id || null, selected.id);
        callback({ video: selected, ...(shareAudio ? { audio: 'loopback' } : {}) });
      } catch (err) {
        console.error('[Main:ScreenShare] Handler error:', err);
        // @ts-ignore — deny the request without crashing
        callback();
      } finally {
        // The caches exist only to serve one setup flow: the NativeImage list to
        // resolve a preselected id within this request, the serialized one to
        // answer a repeat call without a second scan. Both pin a thumbnail per
        // open window, so drop them as soon as the request is answered.
        lastScreenSources = [];
        lastServedScreenSources = [];
        lastScreenEnumerationAt = null;
      }
    });

    registerIpcHandlers();
    // Wire the recovery module's quit callback to the local requestQuit BEFORE
    // createWindow so a synchronous did-fail-load on first load finds a wired
    // Quit handler. requestQuit is a function declaration and is hoisted.
    setOnQuitRequested(() => requestQuit());
    setOnInstallUpdateRequested(() => runUpdaterQuitAndInstall());
    createWindow();
    createTray();

    // AGPL-3.0 § 13: native About panel advertises the version + source repo.
    app.setAboutPanelOptions({
      applicationName: 'Balacopapo',
      applicationVersion: app.getVersion(),
      copyright: `AGPL-3.0-only · Source: ${UPSTREAM_SOURCE_URL}`,
      website: UPSTREAM_SOURCE_URL,
    });

    // Tray + macOS app-menu actions. Defined once so the subscriber and the
    // initial-fire share one implementation (no drift on future menu changes).
    const trayActions = {
      onShow: () => ensureMainWindowVisible(),
      onHide: () => mainWindow?.hide(),
      // Delegate to handleRecoveryAction so both the tray and the recovery
      // surface share one implementation path (avoids drift and ensures
      // recovery state is always cleared on a Change Instance action).
      onChangeInstance: () => {
        ensureMainWindowVisible();
        handleRecoveryAction('change-instance');
      },
      onCheckForUpdates: () => handleRecoveryAction('check-update'),
      onRestartToInstall: () => handleRecoveryAction('install-update'),
      onOpenReleases: () => handleRecoveryAction('open-releases'),
      onOpenSource: () => openSourceCode(),
      onQuit: () => requestQuit(),
    };

    const applyMenusForState = (state: RecoveryState): void => {
      const language = getDesktopLanguage();
      if (tray) {
        const baseTemplate = buildTrayMenuTemplate(state, trayActions, language);
        const overlayItems: Electron.MenuItemConstructorOptions[] = [
          { type: 'separator' },
          {
            label: translateDesktop(language, 'tray.toggleOverlay'),
            type: 'checkbox',
            checked: overlayManager.isEnabled(),
            click: () => {
              overlayManager.toggleEnabled();
              applyMenusForState(recoveryStore.get());
            },
          },
          {
            label: 'Testar Overlay de Apontar',
            click: () => {
              overlayManager.dispatch({
                kind: 'pointer_ping',
                x: 0.5,
                y: 0.5,
                senderName: 'Teste Local',
                color: '#86EFAC',
              });
            },
          },
          {
            label: 'Limpar Marcadores (Ctrl+Shift+Alt+X)',
            click: () => {
              overlayManager.dispatch({ kind: 'pointer_clear' });
            },
          },
        ];
        const insertAt = Math.max(0, baseTemplate.length - 1);
        baseTemplate.splice(insertAt, 0, ...overlayItems);
        tray.setContextMenu(Menu.buildFromTemplate(baseTemplate));
      }
      if (process.platform === 'darwin') {
        Menu.setApplicationMenu(Menu.buildFromTemplate(buildAppMenuTemplate(app.name, state, trayActions, language)));
      }
      // Mode-gated push to renderer (recovery.html subscribes to this).
      if (state.mode === 'recovery' && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('recovery-state-changed', state);
      }
    };

    refreshTrayMenus = () => applyMenusForState(recoveryStore.get());
    recoveryStore.subscribe(applyMenusForState);
    applyMenusForState(recoveryStore.get());  // initial fire — subscribers don't auto-fire on subscribe

    try {
      globalShortcut.register('CommandOrControl+Shift+Alt+O', () => {
        overlayManager.toggleEnabled();
        applyMenusForState(recoveryStore.get());
      });
    } catch {
      // ignore if shortcut is already taken by another app
    }

    try {
      globalShortcut.register('CommandOrControl+Shift+Alt+X', () => {
        overlayManager.dispatch({ kind: 'pointer_clear' });
      });
    } catch {
      // ignore if shortcut is already taken by another app
    }

    // The renderer owns the language choice (settings → Language). Remember
    // it so the tray is right from the first paint next launch, and relabel
    // everything main draws right now.
    ipcMain.on('set-language', (event, language: unknown) => {
      if (!isTrustedMainFrame(event)) return;
      if (!isDesktopLanguage(language)) return;
      try {
        saveStoredLanguage(language);
      } catch (err) {
        console.warn('[main] Failed to persist language:', err);
      }
      if (process.platform !== 'darwin') applyEditOnlyMenu();
      applyMenusForState(recoveryStore.get());
      refreshAppIconIndicators();
    });

    initAutoUpdater();

    // Keep cached display bounds fresh without polling Win32 EnumDisplayMonitors on hot paths.
    const invalidateDisplays = () => {
      remoteInputInjector.invalidateDisplayCache();
      overlayManager.invalidateDisplayCache();
    };
    screen.on('display-added', invalidateDisplays);
    screen.on('display-removed', invalidateDisplays);
    screen.on('display-metrics-changed', invalidateDisplays);

    // Re-check for updates after sleep/hibernation, and release any remote-held keys/pads
    // on lock/suspend so UAC/lock-screen transitions never leave keys stuck.
    powerMonitor.on('resume', () => {
      invalidateDisplays();
      updateScheduler?.onSystemResume();
    });
    powerMonitor.on('lock-screen', () => {
      remoteInputInjector.releaseAllKeys();
      remoteInputInjector.unplugGamepad();
    });
    powerMonitor.on('suspend', () => {
      remoteInputInjector.releaseAllKeys();
      remoteInputInjector.unplugGamepad();
    });

    // Recover gracefully from Windows GPU driver resets (TDR) during screen sharing /
    // fullscreen games / elevated installers (e.g. Epic Games UAC): tear down the
    // transparent overlay window so stale DWM surfaces don't cascade GPU crashes,
    // release remote inputs, extend recovery grace, and repaint mainWindow cleanly
    // without dropping active voice calls.
    app.on('child-process-gone', (_event, details) => {
      if (details.type !== 'GPU') {
        if (isGpuCrashReason(details.reason)) {
          console.warn(`[main] ${details.type} process gone:`, details.reason, 'exitCode=', details.exitCode);
        }
        return;
      }
      console.warn('[main] GPU process gone:', details.reason, 'exitCode=', details.exitCode);
      if (!softwareRendering && isGpuCrashReason(details.reason)) {
        const outcome = recordGpuCrash(renderingState, Date.now());
        renderingState = outcome.state;
        saveRenderingState(renderingStatePath, renderingState);
        if (outcome.triggeredFallback) {
          console.warn('[main] Repeated GPU crashes: software rendering will be used on the next launch');
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('rendering-mode-changed', currentRenderingInfo());
          }
        }
      }
      notifyGpuProcessRecoveryGrace();
      invalidateDisplays();
      overlayManager.suspendAfterGpuCrash(10_000);
      remoteInputInjector.releaseAllKeys();
      remoteInputInjector.unplugGamepad();
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          try {
            mainWindow.webContents.invalidate();
          } catch {
            // ignore if window is closing
          }
        }
      }, 500);
    });

    // Activity detection (Steam/GOG/Flatpak/Wine/Launchers/games.json + Discord IPC + Manual bindings)
    // Intentionally excludes OS media players (browser videos/music) so videos never appear as games/apps.
    const emitGameActivities = () => {
      const list = getCurrentActivities();
      mainWindow?.webContents.send('activities-detected', list);
      mainWindow?.webContents.send('activity-detected', list[0] ?? null);
    };
    startActivityDetection(
      () => { emitGameActivities(); },
      () => { emitGameActivities(); },
    );
    void startRichPresenceIpcServer({
      onActivity: (push) => {
        applyIpcActivity(push);
      },
    }).catch((err) => {
      console.warn('[RichPresenceIPC] Failed to start IPC server:', err);
    });
    ipcMain.handle('get-current-activity', (event) => (isTrustedMainFrame(event) ? getCurrentActivity() : null));
    ipcMain.handle('get-current-activities', (event) => (isTrustedMainFrame(event) ? getCurrentActivities() : []));
    ipcMain.handle('list-running-programs', (event) => (isTrustedMainFrame(event) ? listRunningProgramsAsync() : []));
    ipcMain.handle('get-unknown-wine-programs', (event) => (isTrustedMainFrame(event) ? getUnknownWinePrograms() : []));
    ipcMain.handle('set-manual-bindings', (event, bindings: unknown) => {
      if (!isTrustedMainFrame(event)) return false;
      setManualBindings(bindings);
      emitGameActivities();
      return true;
    });
    ipcMain.handle('get-game-icon', async (event, name: string) => {
      if (!isTrustedMainFrame(event)) return null;
      if (typeof name !== 'string' || !name.trim()) return null;
      const icon = await resolveGameIcon(name);
      if (!icon) return null;
      return { mime: icon.mime, base64: icon.bytes.toString('base64') };
    });

    // Linux/AppImage path-refresh ONLY. On Windows and macOS the OS is the source
    // of truth for openAtLogin (Task 4) and we must not override user changes made
    // via Task Manager / System Settings by re-applying disk state here.
    //
    // For an AppImage install whose path changed (e.g. the user replaced the file
    // after an update), the autostart .desktop file's Exec= line points at the old
    // path. Re-apply only when $APPIMAGE differs from the recorded Exec= path.
    if (process.platform === 'linux' && process.env.APPIMAGE) {
      try {
        const autostartDir = path.join(os.homedir(), '.config', 'autostart');
        const desktopFilePath = fs.existsSync(path.join(autostartDir, 'balacopapo.desktop'))
          ? path.join(autostartDir, 'balacopapo.desktop')
          : path.join(autostartDir, 'backspace.desktop');
        let recordedExecPath: string | null = null;
        try {
          const content = fs.readFileSync(desktopFilePath, 'utf-8');
          recordedExecPath = parseExecPathFromDesktopFile(content);
        } catch {
          // No autostart entry exists. recordedExecPath stays null and shouldReapplyAppImage
          // will return false — a missing file is treated as user-disabled (out-of-band edit),
          // not a stale-path-needs-refresh signal.
        }
        const saved = loadAutoLaunchSettings();
        const siblingLauncher = path.join(path.dirname(process.env.APPIMAGE), 'launch.sh');
        const expectedExecPath = fs.existsSync(siblingLauncher) ? siblingLauncher : process.env.APPIMAGE;
        if (saved.openAtLogin && shouldReapplyAppImage(expectedExecPath, recordedExecPath)) {
          applyLoginItemSettings(saved.openAtLogin, saved.startMinimized);
        }
      } catch (err) {
        console.error('[autoLaunch] AppImage path-refresh check failed:', err);
      }
    }

    // Check if the app was launched with a deep link (Windows/Linux)
    const launchArg = process.argv.find((arg) => isAppDeepLink(arg));
    if (launchArg) {
      pendingDeepLink = launchArg;
    }
  });

  app.on('window-all-closed', () => {
    if (backgroundUnload.isUnloaded() && !isQuitting) {
      return;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (mainWindow === null) {
      ensureMainWindowVisible();
    } else {
      ensureMainWindowVisible();
    }
  });

  ipcMain.on('overlay:dispatch', (event, payload: OverlayEvent) => {
    if (!isTrustedMainFrame(event)) return;
    if (!payload || typeof payload !== 'object') return;
    overlayManager.dispatch(payload);
  });

  ipcMain.on('overlay:set-config', (event, partial: Partial<OverlayConfig>) => {
    if (!isTrustedMainFrame(event)) return;
    if (!partial || typeof partial !== 'object') return;
    overlayManager.setConfig(partial);
    if (partial.enabled !== undefined) {
      refreshTrayMenus?.();
    }
  });

  ipcMain.handle('overlay:get-displays', (event): OverlayDisplayInfo[] => {
    if (!isTrustedMainFrame(event)) return [];
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((display, index) => ({
      id: String(display.id),
      label: display.label && display.label.trim() ? display.label.trim() : `Display ${index + 1}`,
      isPrimary: display.id === primaryId,
    }));
  });

  ipcMain.handle('rendering:get', (event) => (isTrustedMainFrame(event) ? currentRenderingInfo() : null));
  ipcMain.handle('rendering:set', (event, preference: unknown) => {
    if (!isTrustedMainFrame(event)) return null;
    if (preference !== 'auto' && preference !== 'hardware' && preference !== 'software') {
      return currentRenderingInfo();
    }
    renderingState = withPreference(preference as RenderingPreference);
    saveRenderingState(renderingStatePath, renderingState);
    return currentRenderingInfo();
  });
  ipcMain.handle('rendering:restart', (event) => {
    if (!isTrustedMainFrame(event)) return false;
    // Relaunch only fires after this instance exits, so the single-instance lock is free by then.
    app.relaunch();
    requestQuit();
    return true;
  });

  ipcMain.on('app:set-low-power', (event, enabled: boolean) => {
    if (!isTrustedMainFrame(event)) return;
    const lowPower = Boolean(enabled);
    try {
      event.sender.setBackgroundThrottling(lowPower);
    } catch {
      // ignore if window is being destroyed
    }
  });

  // Legacy alias kept for backwards compatibility with older web clients
  ipcMain.on('stream-pointer-overlay', (event, payload: { x: number; y: number; senderName: string; color: string }) => {
    if (!isTrustedMainFrame(event)) return;
    if (!payload || typeof payload !== 'object') return;
    overlayManager.dispatch({ kind: 'pointer_ping', ...payload });
  });

  ipcMain.handle('camera-uvc:probe', async (event) => {
    if (!isTrustedMainFrame(event)) {
      return { available: false, supported: false, platform: process.platform, devices: [] };
    }
    return probeCameraUvc();
  });

  ipcMain.handle('camera-uvc:apply', async (event, opts: CameraUvcApplyOptions) => {
    if (!isTrustedMainFrame(event) || !opts || typeof opts !== 'object') {
      return {
        ok: false,
        available: false,
        supported: false,
        matched: 0,
        appliedPowerLine: false,
        appliedLowLightComp: false,
        appliedAutoFocus: false,
        devices: [],
      };
    }
    return applyCameraUvc(opts);
  });

  app.on('before-quit', () => {
    globalShortcut.unregisterAll();
    systemAudio.stop();
    winProcessAudio.stop();
    stopAllNativeStreamEngine();
    remoteInputInjector.destroy();
    localGamepadWatcher.stop();
    overlayManager.destroy();
    isQuitting = true;
    updateScheduler?.dispose();
    updateScheduler = null;
    setVoicePowerSaveBlocker(false);
    backgroundUnload.dispose();
    stopRichPresenceIpcServer();
    stopActivityDetection();
    keybindManager.stop();
  });
}

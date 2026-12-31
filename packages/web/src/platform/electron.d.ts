/** Type augmentation for the Electron IPC bridge exposed by preload.ts */

// Recovery mode types (Task 11)
type RecoveryReasonCode = 'load-failed' | 'render-gone' | 'unresponsive' | 'renderer-stalled';
// 'available-manual': an update exists but this build cannot install it in
// place, so the recovery surface offers a download rather than a Restart button
// that would do nothing. See packages/desktop/src/updateCapability.ts.
type UpdateState =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'available-manual'
  | 'external'
  | 'downloaded'
  | 'error';
interface RecoveryState {
  mode: 'normal' | 'recovery';
  reason: { code: RecoveryReasonCode; detail: string } | null;
  updateState: UpdateState;
  updateVersion: string | null;
  lastUpdateError: { message: string; code: string | null; at: number } | null;
  lastCheckResult: 'up-to-date' | 'failed' | null;
}
type RecoveryAction =
  | 'reload'
  | 'check-update'
  | 'install-update'
  | 'change-instance'
  | 'open-releases'
  | 'quit';

/**
 * Whether a System Audio share on this OS build carries Backspace's own
 * playback to viewers. See packages/desktop/src/systemAudioCapability.ts.
 */
type OwnAudioInSystemAudio = 'excluded' | 'included' | 'unavailable' | 'unknown';

interface ElectronScreenSource {
  id: string;                      // "screen:0:0" or "window:12345:0"
  name: string;                    // "Entire Screen" or "Firefox"
  thumbnailDataUrl: string;        // PNG data URL at 320×180
  appIconDataUrl: string | null;   // App icon (windows only)
  isScreen: boolean;               // true = display, false = window
}

/**
 * Where the desktop updater currently is.
 *
 * Declared without `export` on purpose: this file is a global ambient
 * declaration that augments `interface Window`. A single `export` would turn it
 * into a module and drop that augmentation across the whole package.
 *
 * Mirrors `UpdateStatus` in `packages/desktop/src/updateStatus.ts`. The two are
 * separate declarations on purpose: this is a wire contract across a process
 * boundary between two packages that ship and version independently, and the
 * web client must not take a build dependency on the Electron package. The
 * runtime guard in `updateStore.ts` is what keeps them honest.
 */
type DesktopUpdateStatus =
  | { phase: 'idle' }
  | { phase: 'checking' }
  | { phase: 'available'; version: string }
  | { phase: 'downloading'; version: string; percent: number; bytesPerSecond: number }
  | { phase: 'ready'; version: string }
  | { phase: 'failed'; version: string | null; message: string }
  | { phase: 'up-to-date'; checkedAt: number };

/**
 * `auto` means this build can install its own updates. `manual` means it cannot
 * and the user has to download a new build, which is the case for ad-hoc signed
 * macOS builds. The renderer never reasons about code signing; it reads this.
 */
type DesktopUpdateCapability = 'auto' | 'manual' | 'external';
type DesktopUpdateChannel = 'stable' | 'alpha';

type RenderingPreference = 'auto' | 'hardware' | 'software';

interface RenderingModeInfo {
  preference: RenderingPreference;
  /** What the running process uses right now. */
  active: 'hardware' | 'software';
  /** What the next launch will use. */
  next: 'hardware' | 'software';
  restartRequired: boolean;
  /** Software mode was chosen automatically after repeated GPU crashes. */
  autoFallback: boolean;
}

interface DesktopUpdateSnapshot {
  capability: DesktopUpdateCapability;
  dismissedVersion: string | null;
  channel?: DesktopUpdateChannel;
  status: DesktopUpdateStatus;
}

interface BackspaceElectronAPI {
  // Platform info
  platform: NodeJS.Platform;
  // Window controls
  minimize: () => void;
  maximize: () => void;
  close: () => void;

  // Notifications & badge
  showNotification: (title: string, body: string, options?: import('./notifications').NotificationOptions) => void;
  onNotificationClick?: (callback: (options: import('./notifications').NotificationOptions) => void) => () => void;
  setBadgeCount: (count: number) => void;
  setTrayVoiceState?: (state: 'none' | 'muted' | 'deafened') => void;

  // Auto-update, legacy per-event channels.
  //
  // Kept because the desktop app and the instance it connects to version
  // independently. Unused by this client; the snapshot API below replaces them.
  onUpdateAvailable: (callback: (info: { version: string }) => void) => void;
  onUpdateDownloaded: (callback: (info: { version: string }) => void) => void;
  onUpdateError: (callback: (error: { message: string; releaseUrl: string }) => void) => void;
  installUpdate: () => void;
  checkForUpdates: () => void;
  getVersion: () => Promise<string>;

  // Auto-update, current surface.
  //
  // Optional because an older desktop app does not expose them. A client served
  // by a newer instance can find itself running inside an older app, so every
  // call site must feature-detect. See updateStore.ts.
  getUpdateStatus?: () => Promise<unknown>;
  isSandboxed?: () => Promise<boolean>;
  onUpdateStatusChanged?: (callback: (snapshot: unknown) => void) => (() => void);
  dismissUpdate?: (version: string) => void;
  openReleasePage?: () => void;
  setUpdateChannel?: (channel: DesktopUpdateChannel) => void;

  // Window focus (Task 2.2)
  onWindowFocusChange: (callback: (focused: boolean) => void) => (() => void) | void;

  // Deep linking (Task 2.3)
  onDeepLink: (callback: (url: string) => void) => void;

  // Instance-origin-aware URL routing
  setConnectedOrigins: (origins: string[]) => void;
  onOpenInternalRoute: (callback: (path: string) => void) => (() => void);

  // Screen share picker coordination
  onScreenShareSources: (callback: (sources: ElectronScreenSource[]) => void) => void;
  selectScreenSource: (sourceId: string | null, shareAudio?: boolean) => void;

  // Background UI unload (frees Chromium Renderer + GPU memory when hidden to tray)
  getBackgroundUnload?: () => Promise<boolean>;
  setBackgroundUnload?: (enabled: boolean) => Promise<void>;
  setVoiceCallActive?: (active: boolean) => void;
  /**
   * Optional: desktop builds before the setup-screen flow lack these two. The
   * web client feature-detects them and falls back to the prompted flow
   * (getDisplayMedia → onScreenShareSources → selectScreenSource).
   */
  getScreenSources?: () => Promise<ElectronScreenSource[]>;
  preselectScreenSource?: (sourceId: string, shareAudio?: boolean) => Promise<void>;
  /**
   * 'system' when the OS picks the source (Wayland screencast portal): the
   * renderer shows a "choose" card that triggers the portal on click instead
   * of listing sources, which would prompt on every open. 'app' elsewhere.
   */
  getScreenSharePickerMode?: () => Promise<'app' | 'system'>;
  /** System-picker captures carry no preselection; this tells main whether to add loopback audio. */
  setScreenShareAudioPreference?: (shareAudio: boolean) => void;
  /**
   * Optional: older desktop builds lack it, and the stream settings
   * then keep their generic per-platform System Audio note.
   */
  getSystemAudioCapability?: (usesAppSource?: boolean) => Promise<OwnAudioInSystemAudio>;
  /**
   * Linux: route every other app's playback into a virtual source that the
   * renderer opens as a microphone (`label` names the device). Optional: only
   * desktop builds that ship it have it.
   */
  startSystemAudio?: (opts?: { targetAppName?: string }) => Promise<
    | { ok: true; label: string }
    | { ok: false; reason: 'unsupported-platform' | 'sandboxed' | 'module-missing' | 'no-pipewire' | 'link-failed' }
  >;
  stopSystemAudio?: () => Promise<void>;
  /**
   * Windows 10 20348+ / 11: WASAPI Process Loopback native addon for per-window
   * or app-excluded audio capture exposed as a localhost PCM stream.
   */
  startWindowsProcessAudio?: (opts?: { sourceId?: string | null; excludeSelf?: boolean; channels?: 2 | 6 | 8 }) => Promise<
    | { ok: true; url: string; channels?: number; sampleRate?: number; transport?: 'ipc' | 'http' }
    | { ok: false; reason: string }
  >;
  stopWindowsProcessAudio?: () => Promise<void>;
  isWindowsProcessAudioAvailable?: () => Promise<boolean>;
  onWindowsProcessAudioPcm?: (callback: (chunk: Uint8Array) => void) => () => void;

  // Instance URL management
  getInstanceUrl: () => Promise<string | null>;
  setInstanceUrl: (url: string) => Promise<void>;
  clearInstanceUrl: () => Promise<void>;

  // Language: the renderer owns the choice; main relabels its tray and menus.
  // Optional because an older desktop app does not expose it.
  setLanguage?: (language: string) => void;

  // Auto-launch settings
  getAutoLaunchSettings: () => Promise<{ openAtLogin: boolean; startMinimized: boolean }>;
  setAutoLaunchSettings: (settings: { openAtLogin?: boolean; startMinimized?: boolean }) =>
    Promise<{ openAtLogin: boolean; startMinimized: boolean }>;
  getSystemIdleSeconds?: () => Promise<number>;

  // Activity detection (game/app process scanning + Discord IPC + manual bindings)
  onActivityDetected: (callback: (activity: unknown) => void) => (() => void);
  onActivitiesDetected?: (callback: (activities: unknown[]) => void) => (() => void);
  getCurrentActivity: () => Promise<unknown>;
  getCurrentActivities?: () => Promise<unknown[]>;
  listRunningPrograms?: () => Promise<Array<{ process: string; label?: string }>>;
  getUnknownWinePrograms?: () => Promise<Array<{ process: string; label?: string }>>;
  setManualBindings?: (bindings: Array<{ name: string; process: string }>) => Promise<boolean>;
  getGameIcon?: (name: string) => Promise<{ mime: string; base64: string } | null>;

  // Keybind support
  getKeybindPortalStatus?: () => Promise<KeybindPortalStatus | null>;
  onKeybindPortalStatus?: (callback: (status: KeybindPortalStatus) => void) => () => void;
  retryKeybindPortal?: () => void;
  // Older installed shells use send-based IPC and return void.
  syncKeybinds: (keybinds: Array<{ actionId: string; keys: number[]; mouseButton?: number }>) => Promise<boolean> | void;
  onKeybindAction: (callback: (action: { actionId: string; pressed: boolean }) => void) => (() => void);
  onAccessibilityStatus: (callback: (status: { trusted: boolean }) => void) => (() => void);
  onKeybindHookError: (callback: (error: { message: string }) => void) => (() => void);
  checkAccessibility: () => Promise<boolean>;

  // Recovery mode bridge (Task 11)
  rendererReady: () => void;
  getRecoveryState: () => Promise<RecoveryState>;
  onRecoveryStateChanged: (cb: (state: RecoveryState) => void) => () => void;
  recoveryAction: (action: RecoveryAction) => void;

  // Isolated OS click-through overlay (stream pointer pings, speaking badges, soundboard clips, toasts)
  dispatchOverlayEvent?: (event:
    | { kind: 'pointer_ping'; x: number; y: number; senderName: string; color: string }
    | { kind: 'pointer_clear' }
    | { kind: 'speaking_update'; speakers: Array<{ id: string; name: string; avatarColor?: string; muted?: boolean; deafened?: boolean }> }
    | { kind: 'soundboard_update'; clips: Array<{ id: string; soundId: string; name: string; emoji: string; senderName: string }> }
    | { kind: 'remote_control_status'; label: string | null }
    | { kind: 'toast'; title: string; subtitle?: string; icon?: string; tone?: 'info' | 'join' | 'leave'; category?: 'join_leave' | 'stream_join_leave' | 'moved' | 'general' }
  ) => void;
  setOverlayConfig?: (config: {
    enabled?: boolean;
    compactMode?: boolean;
    showSpeakers?: boolean;
    showSoundboard?: boolean;
    showJoinLeave?: boolean;
    showStreamJoinLeave?: boolean;
    showMoved?: boolean;
    displayId?: string | null;
    corner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
    opacity?: number;
    styleVariant?: 'pill' | 'solid' | 'minimal';
    scale?: number;
    alertDurationMs?: number;
  }) => void;
  getOverlayDisplays?: () => Promise<Array<{ id: string; label: string; isPrimary: boolean }>>;
  setLowPowerMode?: (enabled: boolean) => void;
  // Software rendering ("no GPU") mode — frees VRAM by compositing/rasterising on the CPU.
  getRenderingMode?: () => Promise<RenderingModeInfo | null>;
  setRenderingMode?: (preference: RenderingPreference) => Promise<RenderingModeInfo | null>;
  restartApp?: () => Promise<boolean>;
  onRenderingModeChanged?: (cb: (info: RenderingModeInfo) => void) => () => void;
  showStreamPointerOverlay?: (payload: { x: number; y: number; senderName: string; color: string }) => void;

  // Native GPU Stream Engine sidecar (DXGI + NVENC/AMF/QSV + direct UDP, outside Electron)
  probeNativeStreamEngine?: () => Promise<{
    available: boolean;
    sidecarFound: boolean;
    ffmpegFound: boolean;
    ffplayFound: boolean;
    captureBackend: 'dxgi' | 'gdigrab' | 'x11grab' | 'avfoundation' | 'unknown';
    gpuEncoderHevc: string | null;
    gpuEncoderH264: string | null;
    localIp: string | null;
  }>;
  startNativeStreamHost?: (opts: { target: string; codec: 'hevc' | 'h264'; bitrateMbps: number; fps: number; monitor?: number }) => Promise<{ ok: boolean; encoder?: string; error?: string }>;
  startNativeStreamViewer?: (opts: { listenPort: number; title?: string }) => Promise<{ ok: boolean; error?: string }>;
  stopNativeStreamEngine?: (role?: 'host' | 'viewer' | 'all') => Promise<void>;

  // Phase 8C: Native Remote Input Injection (strictly opt-in & gated by armed state)
  getRemoteInputCapability?: (opts?: { forceRefresh?: boolean }) => Promise<{
    available: boolean;
    backend: 'win32_sendinput' | 'linux_xdotool' | 'linux_ydotool' | 'none';
    gamepadAvailable?: boolean;
    gamepadBackend?: 'win32_winuhid' | 'win32_vigem' | 'win32_winrt_injector' | 'none';
    helperBinaryFound?: boolean;
    platform?: string;
    isElevated?: boolean;
  }>;
  relaunchAsAdmin?: () => Promise<{ ok: boolean; alreadyElevated?: boolean; error?: string }>;
  installVirtualGamepadDriver?: () => Promise<{
    ok: boolean;
    launched?: boolean;
    version?: string;
    filePath?: string;
    errorCode?: 'unsupported_platform' | 'already_in_progress' | 'download_failed' | 'integrity_mismatch' | 'launch_failed';
    message?: string;
  }>;
  openVirtualGamepadDriverPage?: () => Promise<void>;
  setRemoteInputArmed?: (armed: boolean, displayId?: string | null, sourceId?: string | null) => void;
  injectRemoteMouse?: (payload: {
    x: number;
    y: number;
    action: 'move' | 'move_rel' | 'down' | 'up' | 'wheel';
    button?: number;
    deltaY?: number;
    dx?: number;
    dy?: number;
    relative?: boolean;
  }) => void;
  injectRemoteKey?: (payload: { code: string; action: 'down' | 'up' }) => void;
  injectRemoteGamepad?: (payload: {
    slot: 1 | 2 | 3 | 4;
    buttons: number;
    lt: number;
    rt: number;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
  }) => void;
  unplugRemoteGamepad?: (slot?: 1 | 2 | 3 | 4) => void;
  releaseRemoteKeys?: (codes?: string[]) => void;
  heartbeatRemoteInput?: () => void;
  listLocalGamepads?: () => Promise<Array<{
    index: number;
    name: string;
    backend: 'xinput' | 'winmm';
  }>>;
  startLocalGamepadWatch?: (selectedIndex?: number | null) => void;
  stopLocalGamepadWatch?: () => void;
  onLocalGamepadPads?: (cb: (pads: Array<{
    index: number;
    name: string;
    backend: 'xinput' | 'winmm';
  }>) => void) => () => void;
  onLocalGamepadState?: (cb: (state: {
    index: number;
    buttons: number;
    lt: number;
    rt: number;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
  }) => void) => () => void;

  // Native UVC hardware camera controller (DirectShow Kernel Streaming / V4L2)
  probeCameraUvc?: () => Promise<{
    available: boolean;
    supported: boolean;
    platform: string;
    devices: Array<{
      index: number;
      name: string;
      vidPid: string | null;
      supportsPowerLine: boolean;
      powerLineValue: number | null;
      supportsLowLightComp: boolean;
      lowLightComp: boolean | null;
      supportsAutoFocus: boolean;
      autoFocus: boolean | null;
    }>;
  }>;
  applyCameraUvc?: (opts: {
    deviceLabel?: string | null;
    flicker?: 'auto' | '50hz' | '60hz' | 'off';
    lowLightCompensation?: boolean;
    autoFocus?: boolean;
  }) => Promise<{
    ok: boolean;
    available: boolean;
    supported: boolean;
    matched: number;
    appliedPowerLine: boolean;
    appliedLowLightComp: boolean;
    appliedAutoFocus: boolean;
    devices: string[];
  }>;
}

interface Window {
  backspace?: BackspaceElectronAPI;
}

interface KeybindPortalStatus {
  state: 'idle' | 'pending' | 'ready' | 'unavailable';
  shortcuts: Record<string, string>;
}

import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('backspace', {
  // Platform info
  platform: process.platform,
  // Window controls
  minimize: () => {
    ipcRenderer.send('minimize-window');
  },
  maximize: () => {
    ipcRenderer.send('maximize-window');
  },
  close: () => {
    ipcRenderer.send('close-window');
  },

  // Notifications & badge
  showNotification: (title: string, body: string, options?: { channelId?: string; spaceId?: string; userId?: string }) => {
    ipcRenderer.send('show-notification', { title, body, options });
  },
  onNotificationClick: (callback: (options: { channelId?: string; spaceId?: string; userId?: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, options: { channelId?: string; spaceId?: string; userId?: string }) => callback(options);
    ipcRenderer.on('notification-click', handler);
    return () => { ipcRenderer.removeListener('notification-click', handler); };
  },
  setBadgeCount: (count: number) => {
    ipcRenderer.send('set-badge-count', count);
  },
  setTrayVoiceState: (state: 'none' | 'muted' | 'deafened') => {
    ipcRenderer.send('set-tray-voice-state', state);
  },

  // Auto-update, legacy per-event channels.
  //
  // Superseded by getUpdateStatus/onUpdateStatusChanged below and unused by the
  // current web client, but deliberately kept. The desktop app and the instance
  // it connects to version independently: a newer app can be pointed at an older
  // instance that still serves a client calling these. Removing them would make
  // that client throw inside a useEffect and take the whole renderer down.
  onUpdateAvailable: (callback: (info: { version: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { version: string }) => callback(info);
    ipcRenderer.on('update-available', handler);
    return () => { ipcRenderer.removeListener('update-available', handler); };
  },
  onUpdateDownloaded: (callback: (info: { version: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, info: { version: string }) => callback(info);
    ipcRenderer.on('update-downloaded', handler);
    return () => { ipcRenderer.removeListener('update-downloaded', handler); };
  },
  onUpdateError: (callback: (error: { message: string; releaseUrl: string }) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: { message: string; releaseUrl: string }) => callback(error);
    ipcRenderer.on('update-error', handler);
    return () => { ipcRenderer.removeListener('update-error', handler); };
  },
  installUpdate: () => {
    ipcRenderer.send('install-update');
  },
  checkForUpdates: () => {
    ipcRenderer.send('check-for-updates');
  },
  getVersion: () => ipcRenderer.invoke('get-app-version'),

  // Auto-update, current surface. One snapshot carrying the capability of this
  // build, the version the user has already waved away, and the current status.
  getUpdateStatus: (): Promise<unknown> => ipcRenderer.invoke('get-update-status'),
  isSandboxed: (): Promise<boolean> => ipcRenderer.invoke('is-sandboxed'),

  onUpdateStatusChanged: (callback: (snapshot: unknown) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: unknown) => callback(snapshot);
    ipcRenderer.on('update-status-changed', handler);
    return () => { ipcRenderer.removeListener('update-status-changed', handler); };
  },

  dismissUpdate: (version: string): void => {
    ipcRenderer.send('dismiss-update', { version });
  },

  openReleasePage: (): void => {
    ipcRenderer.send('open-release-page');
  },

  setUpdateChannel: (channel: 'stable' | 'alpha'): void => {
    ipcRenderer.send('set-update-channel', { channel });
  },

  // Window focus
  onWindowFocusChange: (callback: (focused: boolean) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, focused: boolean) => callback(focused);
    ipcRenderer.on('window-focus-changed', handler);
    return () => { ipcRenderer.removeListener('window-focus-changed', handler); };
  },

  // Deep linking
  onDeepLink: (callback: (url: string) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, url: string) => callback(url);
    ipcRenderer.on('deep-link', handler);
    return () => { ipcRenderer.removeListener('deep-link', handler); };
  },

  // Instance-origin-aware URL routing
  setConnectedOrigins: (origins: string[]) => {
    ipcRenderer.send('set-connected-origins', origins);
  },

  // Background UI unload (frees Chromium Renderer + GPU memory when hidden to tray)
  getBackgroundUnload: () => ipcRenderer.invoke('get-background-unload'),
  setBackgroundUnload: (enabled: boolean) => ipcRenderer.invoke('set-background-unload', enabled),
  getSystemIdleSeconds: (): Promise<number> => ipcRenderer.invoke('get-system-idle-seconds'),
  setVoiceCallActive: (active: boolean) => ipcRenderer.send('voice-call-active-changed', active),
  onOpenInternalRoute: (callback: (path: string) => void) => {
    const handler = (_evt: Electron.IpcRendererEvent, path: string) => callback(path);
    ipcRenderer.on('open-internal-route', handler);
    return () => { ipcRenderer.removeListener('open-internal-route', handler); };
  },

  // Screen share picker coordination
  onScreenShareSources: (callback: (sources: unknown[]) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, sources: unknown[]) => callback(sources);
    ipcRenderer.on('screen-share-sources', handler);
    return () => { ipcRenderer.removeListener('screen-share-sources', handler); };
  },
  selectScreenSource: (sourceId: string | null, shareAudio?: boolean) => {
    ipcRenderer.send('screen-share-selected', sourceId, shareAudio ?? true);
  },
  getScreenSources: () => ipcRenderer.invoke('get-screen-sources'),
  // invoke, not send: the renderer must know the preselection has landed in the
  // main process before it calls getDisplayMedia(), or the two race.
  preselectScreenSource: (sourceId: string, shareAudio?: boolean) =>
    ipcRenderer.invoke('screen-share-preselect', sourceId, shareAudio ?? true),
  getScreenSharePickerMode: () => ipcRenderer.invoke('get-screen-share-picker-mode'),
  // `true` from a web client that opens the system-audio source (startSystemAudio)
  // itself; an older client passes nothing and gets the loopback's answer.
  getSystemAudioCapability: (usesAppSource?: boolean) =>
    ipcRenderer.invoke('get-system-audio-capability', usesAppSource === true),
  startSystemAudio: (opts?: { targetAppName?: string }) => ipcRenderer.invoke('system-audio-start', opts),
  stopSystemAudio: () => ipcRenderer.invoke('system-audio-stop'),
  startWindowsProcessAudio: (opts?: { sourceId?: string | null; excludeSelf?: boolean; channels?: 2 | 6 | 8 }) =>
    ipcRenderer.invoke('win-process-audio-start', opts),
  stopWindowsProcessAudio: () => ipcRenderer.invoke('win-process-audio-stop'),
  isWindowsProcessAudioAvailable: () => ipcRenderer.invoke('win-process-audio-available'),
  onWindowsProcessAudioPcm: (callback: (chunk: Uint8Array) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, chunk: Uint8Array) => callback(chunk);
    ipcRenderer.on('win-process-audio-pcm', handler);
    return () => { ipcRenderer.removeListener('win-process-audio-pcm', handler); };
  },
  setScreenShareAudioPreference: (shareAudio: boolean) => {
    ipcRenderer.send('screen-share-audio-preference', shareAudio);
  },

  // Instance URL management
  getInstanceUrl: () => ipcRenderer.invoke('get-instance-url'),
  setInstanceUrl: (url: string) => ipcRenderer.invoke('set-instance-url', url),
  clearInstanceUrl: () => ipcRenderer.invoke('clear-instance-url'),

  // Language: the renderer owns the choice; main relabels its tray and menus.
  setLanguage: (language: string) => ipcRenderer.send('set-language', language),

  // Auto-launch settings
  getAutoLaunchSettings: () => ipcRenderer.invoke('get-auto-launch-settings'),
  setAutoLaunchSettings: (settings: { openAtLogin?: boolean; startMinimized?: boolean }) =>
    ipcRenderer.invoke('set-auto-launch-settings', settings),

  // Activity detection (game/app process scanning + Discord IPC + manual bindings)
  onActivityDetected: (callback: (activity: unknown) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, activity: unknown) => callback(activity);
    ipcRenderer.on('activity-detected', handler);
    return () => { ipcRenderer.removeListener('activity-detected', handler); };
  },
  onActivitiesDetected: (callback: (activities: unknown[]) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, activities: unknown[]) => callback(Array.isArray(activities) ? activities : []);
    ipcRenderer.on('activities-detected', handler);
    return () => { ipcRenderer.removeListener('activities-detected', handler); };
  },
  getCurrentActivity: () => ipcRenderer.invoke('get-current-activity'),
  getCurrentActivities: () => ipcRenderer.invoke('get-current-activities'),
  listRunningPrograms: () => ipcRenderer.invoke('list-running-programs'),
  getUnknownWinePrograms: () => ipcRenderer.invoke('get-unknown-wine-programs'),
  setManualBindings: (bindings: unknown) => ipcRenderer.invoke('set-manual-bindings', bindings),
  getGameIcon: (name: string) => ipcRenderer.invoke('get-game-icon', name),

  // Keybind support
  getKeybindPortalStatus: () => ipcRenderer.invoke('keybind-portal-status'),
  retryKeybindPortal: () => ipcRenderer.send('keybind-portal-retry'),
  onKeybindPortalStatus: (callback: (status: import('./portalShortcut').PortalKeybindStatus) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: import('./portalShortcut').PortalKeybindStatus) => callback(status);
    ipcRenderer.on('keybind-portal-status', handler);
    return () => { ipcRenderer.removeListener('keybind-portal-status', handler); };
  },
  syncKeybinds: (keybinds: Array<{ actionId: string; keys: number[]; mouseButton?: number }>) => {
    return ipcRenderer.invoke('keybinds-sync', keybinds);
  },
  onKeybindAction: (callback: (action: { actionId: string; pressed: boolean }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, action: { actionId: string; pressed: boolean }) => callback(action);
    ipcRenderer.on('keybind-action', handler);
    return () => { ipcRenderer.removeListener('keybind-action', handler); };
  },
  onAccessibilityStatus: (callback: (status: { trusted: boolean }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: { trusted: boolean }) => callback(status);
    ipcRenderer.on('accessibility-status', handler);
    return () => { ipcRenderer.removeListener('accessibility-status', handler); };
  },
  onKeybindHookError: (callback: (error: { message: string }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, error: { message: string }) => callback(error);
    ipcRenderer.on('keybind-hook-error', handler);
    return () => { ipcRenderer.removeListener('keybind-hook-error', handler); };
  },
  checkAccessibility: () => ipcRenderer.invoke('check-accessibility'),

  // Recovery mode bridge (Task 11)
  rendererReady: (): void => {
    ipcRenderer.send('renderer-ready');
  },

  getRecoveryState: (): Promise<unknown> => {
    return ipcRenderer.invoke('get-recovery-state');
  },

  onRecoveryStateChanged: (cb: (state: unknown) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: unknown) => cb(state);
    ipcRenderer.on('recovery-state-changed', handler);
    return () => { ipcRenderer.removeListener('recovery-state-changed', handler); };
  },

  recoveryAction: (action: string): void => {
    ipcRenderer.send('recovery-action', action);
  },

  // Isolated OS click-through overlay (stream pointer pings, future speaking badges & toasts)
  dispatchOverlayEvent: (event: unknown): void => {
    ipcRenderer.send('overlay:dispatch', event);
  },
  setOverlayConfig: (config: unknown): void => {
    ipcRenderer.send('overlay:set-config', config);
  },
  getOverlayDisplays: (): Promise<import('./overlay/types').OverlayDisplayInfo[]> => {
    return ipcRenderer.invoke('overlay:get-displays');
  },
  setLowPowerMode: (enabled: boolean): void => {
    ipcRenderer.send('app:set-low-power', Boolean(enabled));
  },

  // Software rendering ("no GPU") mode: moves compositing/raster off the GPU to free VRAM.
  getRenderingMode: (): Promise<unknown> => {
    return ipcRenderer.invoke('rendering:get');
  },
  setRenderingMode: (preference: 'auto' | 'hardware' | 'software'): Promise<unknown> => {
    return ipcRenderer.invoke('rendering:set', preference);
  },
  restartApp: (): Promise<boolean> => {
    return ipcRenderer.invoke('rendering:restart');
  },
  onRenderingModeChanged: (cb: (info: unknown) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, info: unknown) => cb(info);
    ipcRenderer.on('rendering-mode-changed', handler);
    return () => { ipcRenderer.removeListener('rendering-mode-changed', handler); };
  },
  showStreamPointerOverlay: (payload: { x: number; y: number; senderName: string; color: string }): void => {
    ipcRenderer.send('overlay:dispatch', { kind: 'pointer_ping', ...payload });
  },

  // Native GPU Stream Engine sidecar (DXGI + NVENC/AMF/QSV + direct UDP, outside Electron)
  probeNativeStreamEngine: (): Promise<unknown> => {
    return ipcRenderer.invoke('stream-engine:probe');
  },
  startNativeStreamHost: (opts: { target: string; codec: 'hevc' | 'h264'; bitrateMbps: number; fps: number; monitor?: number }): Promise<{ ok: boolean; encoder?: string; error?: string }> => {
    return ipcRenderer.invoke('stream-engine:start-host', opts);
  },
  startNativeStreamViewer: (opts: { listenPort: number; title?: string }): Promise<{ ok: boolean; error?: string }> => {
    return ipcRenderer.invoke('stream-engine:start-viewer', opts);
  },
  stopNativeStreamEngine: (role?: 'host' | 'viewer' | 'all'): Promise<void> => {
    return ipcRenderer.invoke('stream-engine:stop', role ?? 'all');
  },

  // Phase 8C: Native Remote Input Injection (strictly opt-in & gated by main-process armed state)
  getRemoteInputCapability: (opts?: { forceRefresh?: boolean }): Promise<{
    available: boolean;
    backend: 'win32_sendinput' | 'linux_xdotool' | 'linux_ydotool' | 'none';
    gamepadAvailable?: boolean;
    gamepadBackend?: 'win32_winuhid' | 'win32_vigem' | 'win32_winrt_injector' | 'none';
    helperBinaryFound?: boolean;
    platform?: string;
    isElevated?: boolean;
  }> => {
    return ipcRenderer.invoke('remote-input:capability', opts);
  },
  relaunchAsAdmin: (): Promise<{ ok: boolean; alreadyElevated?: boolean; error?: string }> => {
    return ipcRenderer.invoke('remote-input:relaunch-as-admin');
  },
  installVirtualGamepadDriver: (): Promise<import('./gamepadDriverSetup').GamepadDriverInstallResult> => {
    return ipcRenderer.invoke('remote-input:install-gamepad-driver');
  },
  openVirtualGamepadDriverPage: (): Promise<void> => {
    return ipcRenderer.invoke('remote-input:open-gamepad-driver-page');
  },
  setRemoteInputArmed: (armed: boolean, displayId?: string | null, sourceId?: string | null): void => {
    ipcRenderer.send('remote-input:arm', armed === true, displayId, sourceId);
  },
  injectRemoteMouse: (payload: {
    x: number;
    y: number;
    action: 'move' | 'move_rel' | 'down' | 'up' | 'wheel';
    button?: number;
    deltaY?: number;
    dx?: number;
    dy?: number;
    relative?: boolean;
  }): void => {
    ipcRenderer.send('remote-input:mouse', payload);
  },
  injectRemoteKey: (payload: { code: string; action: 'down' | 'up' }): void => {
    ipcRenderer.send('remote-input:key', payload);
  },
  injectRemoteGamepad: (payload: {
    slot: 1 | 2 | 3 | 4;
    buttons: number;
    lt: number;
    rt: number;
    lx: number;
    ly: number;
    rx: number;
    ry: number;
  }): void => {
    ipcRenderer.send('remote-input:gamepad', payload);
  },
  unplugRemoteGamepad: (slot?: 1 | 2 | 3 | 4): void => {
    ipcRenderer.send('remote-input:unplug-gamepad', slot);
  },
  releaseRemoteKeys: (codes?: string[]): void => {
    ipcRenderer.send('remote-input:release-keys', codes);
  },
  heartbeatRemoteInput: (): void => {
    ipcRenderer.send('remote-input:heartbeat');
  },
  listLocalGamepads: (): Promise<import('./localGamepadWatcher').LocalGamepadDevice[]> => {
    return ipcRenderer.invoke('remote-input:list-local-gamepads');
  },
  startLocalGamepadWatch: (selectedIndex?: number | null): void => {
    ipcRenderer.send('remote-input:start-local-gamepad-watch', selectedIndex ?? null);
  },
  stopLocalGamepadWatch: (): void => {
    ipcRenderer.send('remote-input:stop-local-gamepad-watch');
  },
  onLocalGamepadPads: (cb: (pads: import('./localGamepadWatcher').LocalGamepadDevice[]) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, pads: import('./localGamepadWatcher').LocalGamepadDevice[]) => {
      cb(pads);
    };
    ipcRenderer.on('local-gamepad-pads', listener);
    return () => ipcRenderer.removeListener('local-gamepad-pads', listener);
  },
  onLocalGamepadState: (cb: (state: import('./localGamepadWatcher').LocalGamepadStateEvent) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: import('./localGamepadWatcher').LocalGamepadStateEvent) => {
      cb(state);
    };
    ipcRenderer.on('local-gamepad-state', listener);
    return () => ipcRenderer.removeListener('local-gamepad-state', listener);
  },

  // Native UVC hardware camera controller (DirectShow Kernel Streaming / V4L2)
  probeCameraUvc: (): Promise<import('./cameraUvc').CameraUvcProbeResult> => {
    return ipcRenderer.invoke('camera-uvc:probe');
  },
  applyCameraUvc: (opts: import('./cameraUvc').CameraUvcApplyOptions): Promise<import('./cameraUvc').CameraUvcApplyResult> => {
    return ipcRenderer.invoke('camera-uvc:apply', opts);
  },
});

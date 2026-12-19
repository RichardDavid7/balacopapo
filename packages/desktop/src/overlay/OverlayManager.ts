import { BrowserWindow, screen } from 'electron';
import { OVERLAY_SHELL_HTML } from './overlayHtml';
import { NativePointerOverlay, toPhysicalDisplayBounds } from './NativePointerOverlay';
import { isWayland } from '../portalShortcut';
import type { OverlayConfig, OverlayCorner, OverlayEvent, OverlayStyleVariant } from './types';

/**
 * Under native Ozone Wayland (`xdg-shell`), Chromium maps every `BrowserWindow`
 * as an `xdg_toplevel`. Compositors such as KDE KWin (Plasma 6) and GNOME
 * Mutter ignore `type: 'toolbar'`, `skipTaskbar: true`, `focusable: false`, and
 * corner coordinates on `xdg_toplevel` windows — causing the overlay to appear
 * in the taskbar, steal keyboard focus, and open centered on screen.
 *
 * Suppress the Chromium overlay `BrowserWindow` on native Wayland until a
 * `zwlr_layer_shell_v1` native overlay backend is active; X11 and XWayland
 * (`BALACOPAPO_DISABLE_WAYLAND=1` or `--ozone-platform=x11`) keep the
 * non-focusing `toolbar` overlay.
 */
export function isNativeWaylandOverlayUnsupported(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  argv: readonly string[] = process.argv,
): boolean {
  if (platform !== 'linux') return false;
  if (env.BALACOPAPO_FORCE_WAYLAND_OVERLAY === '1') return false;
  if (env.BALACOPAPO_DISABLE_WAYLAND === '1') return false;
  if (argv.includes('--ozone-platform=x11')) return false;
  const ozoneIdx = argv.indexOf('--ozone-platform');
  if (ozoneIdx !== -1 && argv[ozoneIdx + 1] === 'x11') return false;
  return isWayland(platform, env);
}

export interface OverlayManagerOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  argv?: readonly string[];
}

const VALID_CORNERS: ReadonlySet<OverlayCorner> = new Set([
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
]);

const VALID_STYLE_VARIANTS: ReadonlySet<OverlayStyleVariant> = new Set([
  'pill',
  'solid',
  'minimal',
]);

const DEFAULT_CONFIG: OverlayConfig = {
  enabled: true,
  compactMode: false,
  showSpeakers: true,
  showSoundboard: true,
  showJoinLeave: true,
  showStreamJoinLeave: true,
  showMoved: true,
  displayId: null,
  corner: 'top-left',
  opacity: 0.95,
  styleVariant: 'pill',
  scale: 1,
  alertDurationMs: 3300,
};

/**
 * Standalone, isolated OS Overlay manager for Balacopapo Desktop.
 *
 * Uses the ultra-lightweight native Rust external overlay (`balacopapo-pointer-overlay`)
 * for stream pointer pings whenever available (zero extra BrowserWindow, <5 MB RAM,
 * 0% CPU when idle, anti-cheat safe). Falls back cleanly to the transparent BrowserWindow
 * overlay for non-pointer widgets or dev builds without the Rust binary.
 */
const OVERLAY_IDLE_HIBERNATE_MS = 90_000;

export class OverlayManager {
  private win: BrowserWindow | null = null;
  private ready = false;
  private config: OverlayConfig = { ...DEFAULT_CONFIG };
  private pendingEvents: OverlayEvent[] = [];
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private speakerHideTimer: ReturnType<typeof setTimeout> | null = null;
  private idleDestroyTimer: ReturnType<typeof setTimeout> | null = null;
  private toastHideDeadline = 0;
  private hasPersistentSpeakers = false;
  private hasActiveSoundboard = false;
  private hasRemoteController = false;
  private hasActiveToast = false;
  private hasActivePointerPing = false;
  private userDisplayId: string | null = null;
  private shareDisplayId: string | null = null;
  private lastBounds: Electron.Rectangle | null = null;
  private displayCache: { at: number; displays: Electron.Display[]; primary: Electron.Display } | null = null;
  private gpuCrashSuspendedUntil = 0;
  private readonly nativePointer = new NativePointerOverlay();
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly argv: readonly string[];

  constructor(opts?: OverlayManagerOptions) {
    this.platform = opts?.platform ?? process.platform;
    this.env = opts?.env ?? process.env;
    this.argv = opts?.argv ?? process.argv;
  }

  invalidateDisplayCache(): void {
    this.displayCache = null;
  }

  /**
   * Tears down the transparent Chromium overlay window and prevents immediate
   * recreation while the GPU process finishes recovering from a driver TDR reset.
   */
  suspendAfterGpuCrash(durationMs = 10_000): void {
    this.gpuCrashSuspendedUntil = Date.now() + Math.max(0, durationMs);
    this.destroy();
  }

  isEnabled(): boolean {
    return this.config.enabled;
  }

  toggleEnabled(): boolean {
    const next = !this.config.enabled;
    this.setConfig({ enabled: next });
    return next;
  }

  setConfig(partial: Partial<OverlayConfig>): void {
    const next: OverlayConfig = { ...this.config };
    if (typeof partial.enabled === 'boolean') next.enabled = partial.enabled;
    if (typeof partial.compactMode === 'boolean') next.compactMode = partial.compactMode;
    if (typeof partial.showSpeakers === 'boolean') next.showSpeakers = partial.showSpeakers;
    if (typeof partial.showSoundboard === 'boolean') next.showSoundboard = partial.showSoundboard;
    if (typeof partial.showJoinLeave === 'boolean') next.showJoinLeave = partial.showJoinLeave;
    if (typeof partial.showStreamJoinLeave === 'boolean') next.showStreamJoinLeave = partial.showStreamJoinLeave;
    if (typeof partial.showMoved === 'boolean') next.showMoved = partial.showMoved;
    if (partial.displayId !== undefined && (partial.displayId === null || typeof partial.displayId === 'string')) {
      const normalized = partial.displayId && partial.displayId.trim() ? partial.displayId.trim() : null;
      this.userDisplayId = normalized;
      next.displayId = normalized;
    }
    if (partial.corner && VALID_CORNERS.has(partial.corner)) {
      next.corner = partial.corner;
    }
    if (typeof partial.opacity === 'number' && Number.isFinite(partial.opacity)) {
      next.opacity = Math.max(0.2, Math.min(1, partial.opacity));
    }
    if (partial.styleVariant && VALID_STYLE_VARIANTS.has(partial.styleVariant)) {
      next.styleVariant = partial.styleVariant;
    }
    if (typeof partial.scale === 'number' && Number.isFinite(partial.scale)) {
      next.scale = Math.max(0.75, Math.min(1.5, partial.scale));
    }
    if (typeof partial.alertDurationMs === 'number' && Number.isFinite(partial.alertDurationMs)) {
      next.alertDurationMs = Math.round(Math.max(2000, Math.min(8000, partial.alertDurationMs)));
    }
    if (next.showSoundboard === false) {
      this.hasActiveSoundboard = false;
      this.pendingEvents = this.pendingEvents.filter((ev) => ev.kind !== 'soundboard_update');
    }
    if (next.showSpeakers === false) {
      this.hasPersistentSpeakers = false;
      this.pendingEvents = this.pendingEvents.filter((ev) => ev.kind !== 'speaking_update');
    }
    this.config = next;
    this.syncNativePointerState();
    if (this.win && !this.win.isDestroyed()) {
      const nextBounds = this.resolveTargetBounds();
      if (
        !this.lastBounds
        || this.lastBounds.x !== nextBounds.x
        || this.lastBounds.y !== nextBounds.y
        || this.lastBounds.width !== nextBounds.width
        || this.lastBounds.height !== nextBounds.height
      ) {
        this.lastBounds = nextBounds;
        this.win.setBounds(nextBounds);
      }
    }
    if (!this.config.enabled) {
      if (this.win && !this.win.isDestroyed()) {
        this.hideAndScheduleIdleHibernate();
      }
      return;
    }
    if (this.win && !this.win.isDestroyed() && this.ready) {
      this.applyConfigToWindow();
      const shouldBeVisible =
        this.hasPersistentSpeakers
        || this.hasActiveSoundboard
        || this.hasRemoteController
        || this.hasActiveToast;
      if (shouldBeVisible && !this.win.isVisible()) {
        this.cancelIdleHibernate();
        this.showOverlayWindow();
      } else if (!shouldBeVisible && this.win.isVisible() && !this.speakerHideTimer) {
        this.hideAndScheduleIdleHibernate();
      }
    }
  }

  setTargetDisplayId(displayId: string | null): void {
    this.shareDisplayId = displayId && displayId.trim() ? displayId.trim() : null;
    this.syncNativePointerState();
    if (this.win && !this.win.isDestroyed()) {
      const nextBounds = this.resolveTargetBounds();
      if (
        !this.lastBounds
        || this.lastBounds.x !== nextBounds.x
        || this.lastBounds.y !== nextBounds.y
        || this.lastBounds.width !== nextBounds.width
        || this.lastBounds.height !== nextBounds.height
      ) {
        this.lastBounds = nextBounds;
        this.win.setBounds(nextBounds);
      }
    }
  }

  dispatch(event: OverlayEvent): void {
    if (!this.config.enabled) return;

    const sanitized = this.sanitizeEvent(event);
    if (!sanitized) return;

    if (sanitized.kind === 'pointer_ping' && this.nativePointer.isAvailable()) {
      this.syncNativePointerState();
      if (this.nativePointer.sendPing(sanitized)) {
        return;
      }
    }

    if (sanitized.kind === 'pointer_clear') {
      this.nativePointer.clear();
      if (this.hasActivePointerPing) {
        this.hasActivePointerPing = false;
        this.syncOverlayBoundsIfOpen();
      }
      return;
    }

    if (sanitized.kind === 'remote_control_status') {
      this.hasRemoteController = Boolean(sanitized.label);
      if (
        !this.hasRemoteController
        && !this.hasPersistentSpeakers
        && !this.hasActiveSoundboard
        && !this.hasActiveToast
        && (!this.win || this.win.isDestroyed())
      ) {
        return;
      }
    }

    if (sanitized.kind === 'speaking_update') {
      if (this.config.showSpeakers === false) {
        this.hasPersistentSpeakers = false;
        if (
          !this.hasActiveToast
          && !this.hasRemoteController
          && !this.hasActiveSoundboard
          && this.win
          && !this.win.isDestroyed()
        ) {
          this.win.hide();
        }
        return;
      }
      this.hasPersistentSpeakers = sanitized.speakers.length > 0;
      if (
        !this.hasPersistentSpeakers
        && !this.hasActiveSoundboard
        && !this.hasActiveToast
        && !this.hasRemoteController
        && (!this.win || this.win.isDestroyed())
      ) {
        return;
      }
    }

    if (sanitized.kind === 'soundboard_update') {
      if (this.config.showSoundboard === false) {
        this.hasActiveSoundboard = false;
        if (
          !this.hasActiveToast
          && !this.hasRemoteController
          && !this.hasPersistentSpeakers
          && !this.speakerHideTimer
          && this.win
          && !this.win.isDestroyed()
        ) {
          this.win.hide();
        }
        return;
      }
      this.hasActiveSoundboard = sanitized.clips.length > 0;
      if (
        !this.hasActiveSoundboard
        && !this.hasPersistentSpeakers
        && !this.hasActiveToast
        && !this.hasRemoteController
        && (!this.win || this.win.isDestroyed())
      ) {
        return;
      }
    }

    if (sanitized.kind === 'toast') {
      if (this.config.compactMode) {
        return;
      }
      if (sanitized.category === 'join_leave' && this.config.showJoinLeave === false) {
        return;
      }
      if (sanitized.category === 'stream_join_leave' && this.config.showStreamJoinLeave === false) {
        return;
      }
      if (sanitized.category === 'moved' && this.config.showMoved === false) {
        return;
      }
    }

    if (Date.now() < this.gpuCrashSuspendedUntil) {
      return;
    }

    if (isNativeWaylandOverlayUnsupported(this.platform, this.env, this.argv)) {
      return;
    }

    if (sanitized.kind === 'pointer_ping') {
      this.hasActivePointerPing = true;
    }

    this.ensureWindow();
    if (!this.ready) {
      this.pendingEvents.push(sanitized);
      return;
    }

    this.sendEventToWindow(sanitized);
  }

  destroy(): void {
    this.nativePointer.destroy();
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.speakerHideTimer) {
      clearTimeout(this.speakerHideTimer);
      this.speakerHideTimer = null;
    }
    this.cancelIdleHibernate();
    if (this.win && !this.win.isDestroyed()) {
      this.win.destroy();
    }
    this.win = null;
    this.ready = false;
    this.pendingEvents = [];
    this.toastHideDeadline = 0;
    this.hasPersistentSpeakers = false;
    this.hasActiveSoundboard = false;
    this.hasRemoteController = false;
    this.hasActiveToast = false;
    this.hasActivePointerPing = false;
    this.lastBounds = null;
  }

  private findDisplayById(displayId: string | null): Electron.Display {
    const now = Date.now();
    if (!this.displayCache || now - this.displayCache.at >= 5_000) {
      this.displayCache = {
        at: now,
        displays: screen.getAllDisplays(),
        primary: screen.getPrimaryDisplay(),
      };
    }
    if (displayId) {
      const match = this.displayCache.displays.find((d) => String(d.id) === displayId);
      if (match) return match;
    }
    return this.displayCache.primary;
  }

  private resolveTargetDisplay(): Electron.Display {
    return this.findDisplayById(this.userDisplayId ?? this.shareDisplayId);
  }

  private resolveTargetBounds(): Electron.Rectangle {
    const b = this.resolveTargetDisplay().bounds;
    const maxHeight = Math.max(1, b.height - 1);
    // When the native Rust pointer overlay handles full-screen pointer pings
    // (Windows), or on Linux when no full-screen pointer ping is active, size
    // the overlay BrowserWindow to a compact corner box instead of a
    // full-monitor transparent swapchain. On Windows this preserves MPO and
    // cuts DWM overdraw; on Linux X11/XWayland it prevents WMs (KWin, Mutter,
    // Hyprland) from treating the HUD as a fullscreen window that triggers
    // focus activation or swallows clicks.
    if (this.nativePointer.isAvailable() || (this.platform === 'linux' && !this.hasActivePointerPing)) {
      const width = Math.min(480, Math.max(1, b.width));
      const height = Math.min(440, maxHeight);
      const isRight = this.config.corner === 'top-right' || this.config.corner === 'bottom-right';
      const isBottom = this.config.corner === 'bottom-left' || this.config.corner === 'bottom-right';
      return {
        x: isRight ? b.x + (b.width - width) : b.x,
        y: isBottom ? b.y + (maxHeight - height) : b.y,
        width,
        height,
      };
    }
    // Keeping height 1px shy of the exact full monitor prevents Windows 11 Focus Assist
    // ("Do Not Disturb when using a full-screen app") from activating whenever the overlay shows.
    return {
      x: b.x,
      y: b.y,
      width: b.width,
      height: maxHeight,
    };
  }

  private syncNativePointerState(): void {
    if (!this.nativePointer.isAvailable()) return;
    const display = this.findDisplayById(this.shareDisplayId ?? this.userDisplayId);
    const physical = toPhysicalDisplayBounds(display.bounds, display.scaleFactor ?? 1);
    this.nativePointer.updateState(this.config.enabled, physical);
  }

  private syncOverlayBoundsIfOpen(): void {
    if (!this.win || this.win.isDestroyed()) return;
    const nextBounds = this.resolveTargetBounds();
    if (
      !this.lastBounds
      || this.lastBounds.x !== nextBounds.x
      || this.lastBounds.y !== nextBounds.y
      || this.lastBounds.width !== nextBounds.width
      || this.lastBounds.height !== nextBounds.height
    ) {
      this.lastBounds = nextBounds;
      this.win.setBounds(nextBounds);
    }
  }

  private ensureWindow(): void {
    const bounds = this.resolveTargetBounds();
    if (this.win && !this.win.isDestroyed()) {
      // Only touch DWM bounds when the display geometry actually changed —
      // calling setBounds on every speaking/toast event stalls Windows DWM.
      if (
        !this.lastBounds
        || this.lastBounds.x !== bounds.x
        || this.lastBounds.y !== bounds.y
        || this.lastBounds.width !== bounds.width
        || this.lastBounds.height !== bounds.height
      ) {
        this.lastBounds = bounds;
        this.win.setBounds(bounds);
      }
      return;
    }

    this.lastBounds = bounds;
    this.ready = false;
    const isLinux = this.platform === 'linux';
    this.win = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      // On Linux X11/XWayland, Electron officially maps `type: 'toolbar'` to
      // `_NET_WM_WINDOW_TYPE_TOOLBAR` (note: `'notification'` is NOT a valid
      // Electron Linux BrowserWindow type and falls back to a normal taskbar
      // window that KWin centers on screen). Combined with `skipTaskbar: true`
      // and `focusable: false`, KWin/Mutter/Muffin keep it off the taskbar,
      // out of Alt+Tab, non-focusable, and at its exact corner coordinates.
      ...(isLinux ? { type: 'toolbar' as const } : {}),
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      focusable: false,
      acceptFirstMouse: false,
      skipTaskbar: true,
      hasShadow: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });
    if (isLinux) {
      this.win.setAlwaysOnTop(true, 'screen-saver');
      this.win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true });
      this.win.setSkipTaskbar?.(true);
      this.win.setFocusable?.(false);
      // Defensive fallback for WMs that still focus newly-mapped windows
      this.win.on('focus', () => {
        if (this.win && !this.win.isDestroyed()) {
          this.win.blur?.();
        }
      });
    } else {
      this.win.setAlwaysOnTop(true, 'pop-up-menu');
    }
    // Omit `{ forward: true }`: on Windows it runs a continuous 60Hz global cursor
    // poll (`GetCursorPos` + hit-test + `WM_MOUSEMOVE`) for this fullscreen transparent
    // window even though `overlayHtml.ts` applies `pointer-events: none` everywhere.
    this.win.setIgnoreMouseEvents(true);
    this.win.on('closed', () => {
      this.win = null;
      this.ready = false;
    });
    this.win.webContents.once('did-finish-load', () => {
      this.ready = true;
      this.applyConfigToWindow();
      const queued = this.pendingEvents.splice(0);
      for (const item of queued) {
        this.sendEventToWindow(item);
      }
    });
    void this.win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(OVERLAY_SHELL_HTML)}`);
  }

  private showOverlayWindow(): void {
    if (!this.win || this.win.isDestroyed()) return;
    if (this.platform === 'linux') {
      const targetBounds = this.resolveTargetBounds();
      this.lastBounds = targetBounds;
      this.win.setSkipTaskbar?.(true);
      this.win.setFocusable?.(false);
      this.win.showInactive();
      // Re-apply exact corner bounds, taskbar skip, and XShape input-region
      // pass-through AFTER mapping so KWin/Mutter smart-placement cannot leave
      // the overlay centered on screen or visible in the taskbar.
      this.win.setBounds(targetBounds);
      this.win.setSkipTaskbar?.(true);
      this.win.setIgnoreMouseEvents(true);
    } else {
      this.win.showInactive();
      this.win.setAlwaysOnTop(true, 'pop-up-menu');
    }
  }

  private applyConfigToWindow(): void {
    if (!this.win || this.win.isDestroyed()) return;
    const js = `window.__overlaySetConfig && window.__overlaySetConfig(${JSON.stringify({
      corner: this.config.corner,
      opacity: this.config.opacity,
      compactMode: Boolean(this.config.compactMode),
      showSoundboard: this.config.showSoundboard !== false,
      styleVariant: this.config.styleVariant ?? 'pill',
      scale: this.config.scale ?? 1,
      alertDurationMs: this.config.alertDurationMs ?? 3300,
    })});`;
    void this.win.webContents.executeJavaScript(js).catch(() => {});
  }

  private cancelIdleHibernate(): void {
    if (this.idleDestroyTimer) {
      clearTimeout(this.idleDestroyTimer);
      this.idleDestroyTimer = null;
    }
  }

  private hideAndScheduleIdleHibernate(): void {
    if (this.win && !this.win.isDestroyed()) {
      this.win.hide();
    }
    this.cancelIdleHibernate();
    this.idleDestroyTimer = setTimeout(() => {
      this.idleDestroyTimer = null;
      if (
        this.hasPersistentSpeakers
        || this.hasActiveSoundboard
        || this.hasRemoteController
        || this.hasActiveToast
        || this.speakerHideTimer
        || this.hideTimer
      ) {
        return;
      }
      if (this.win && !this.win.isDestroyed() && !this.win.isVisible()) {
        this.win.destroy();
        this.win = null;
        this.ready = false;
        this.lastBounds = null;
      }
    }, OVERLAY_IDLE_HIBERNATE_MS);
  }

  private sendEventToWindow(event: OverlayEvent): void {
    if (!this.win || this.win.isDestroyed()) return;
    if (event.kind === 'soundboard_update' && this.config.showSoundboard === false) {
      return;
    }

    if (event.kind === 'toast' || event.kind === 'pointer_ping') {
      this.hasActiveToast = true;
    }

    const shouldBeVisible =
      event.kind === 'pointer_ping'
      || event.kind === 'toast'
      || this.hasPersistentSpeakers
      || this.hasActiveSoundboard
      || this.hasRemoteController
      || this.hasActiveToast;

    if (shouldBeVisible) {
      this.cancelIdleHibernate();
      if (!this.win.isVisible()) {
        this.showOverlayWindow();
      }
    }

    const js = `window.__overlayDispatch && window.__overlayDispatch(${JSON.stringify(event)});`;
    void this.win.webContents.executeJavaScript(js).catch(() => {});

    if (event.kind === 'speaking_update' && this.hasPersistentSpeakers && this.speakerHideTimer) {
      clearTimeout(this.speakerHideTimer);
      this.speakerHideTimer = null;
    }

    if (event.kind === 'remote_control_status' && !this.hasRemoteController) {
      if (
        this.win
        && !this.win.isDestroyed()
        && !this.hasPersistentSpeakers
        && !this.hasActiveSoundboard
        && !this.hasActiveToast
        && !this.speakerHideTimer
      ) {
        this.hideAndScheduleIdleHibernate();
      }
    }

    if (event.kind === 'soundboard_update' && !this.hasActiveSoundboard) {
      if (
        this.win
        && !this.win.isDestroyed()
        && !this.hasPersistentSpeakers
        && !this.hasRemoteController
        && !this.hasActiveToast
        && !this.speakerHideTimer
      ) {
        this.hideAndScheduleIdleHibernate();
      }
    }

    if (event.kind === 'toast' || event.kind === 'pointer_ping') {
      const durationMs = event.kind === 'pointer_ping' ? 3600 : (this.config.alertDurationMs ?? 3300) + 300;
      const nextDeadline = Date.now() + durationMs;
      this.toastHideDeadline = Math.max(this.toastHideDeadline, nextDeadline);
      if (this.hideTimer) {
        clearTimeout(this.hideTimer);
      }
      this.hideTimer = setTimeout(() => {
        this.hasActiveToast = false;
        const hadPointerPing = this.hasActivePointerPing;
        this.hasActivePointerPing = false;
        this.toastHideDeadline = 0;
        this.hideTimer = null;
        if (
          this.win
          && !this.win.isDestroyed()
          && !this.hasPersistentSpeakers
          && !this.hasActiveSoundboard
          && !this.hasRemoteController
          && !this.speakerHideTimer
        ) {
          this.hideAndScheduleIdleHibernate();
        } else if (hadPointerPing) {
          this.syncOverlayBoundsIfOpen();
        }
      }, Math.max(0, this.toastHideDeadline - Date.now()));
    } else if (event.kind === 'speaking_update' && !this.hasPersistentSpeakers) {
      // Keep the overlay window visible long enough for the hold + fade-out
      // animation to finish cleanly (compact mode skips the lingering hold).
      if (this.speakerHideTimer) {
        clearTimeout(this.speakerHideTimer);
      }
      const hideDelayMs = this.config.compactMode ? 350 : 2100;
      this.speakerHideTimer = setTimeout(() => {
        this.speakerHideTimer = null;
        if (
          this.win
          && !this.win.isDestroyed()
          && !this.hasPersistentSpeakers
          && !this.hasActiveSoundboard
          && !this.hasRemoteController
          && !this.hasActiveToast
        ) {
          this.hideAndScheduleIdleHibernate();
        }
      }, hideDelayMs);
    }
  }

  private sanitizeEvent(event: OverlayEvent): OverlayEvent | null {
    if (event.kind === 'pointer_clear') {
      return { kind: 'pointer_clear' };
    }
    if (event.kind === 'pointer_ping') {
      const x = Number(event.x);
      const y = Number(event.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(event.color) ? event.color : '#7c3aed';
      return {
        kind: 'pointer_ping',
        x: Math.max(0, Math.min(1, x)),
        y: Math.max(0, Math.min(1, y)),
        senderName: String(event.senderName || '').slice(0, 48),
        color: safeColor,
      };
    }
    if (event.kind === 'speaking_update') {
      const speakers = (Array.isArray(event.speakers) ? event.speakers : []).slice(0, 12).map((s) => ({
        id: String(s.id || '').slice(0, 64),
        name: String(s.name || '').slice(0, 48),
        avatarColor: s.avatarColor && /^#[0-9a-fA-F]{3,8}$/.test(s.avatarColor) ? s.avatarColor : '#34d399',
        muted: Boolean(s.muted),
        deafened: Boolean(s.deafened),
      }));
      return { kind: 'speaking_update', speakers };
    }
    if (event.kind === 'soundboard_update') {
      const clips = (Array.isArray(event.clips) ? event.clips : []).slice(0, 10).map((c) => ({
        id: String(c?.id || '').slice(0, 64),
        soundId: String(c?.soundId || '').slice(0, 64),
        name: String(c?.name || '').slice(0, 48),
        emoji: String(c?.emoji || '').slice(0, 16),
        senderName: String(c?.senderName || '').slice(0, 48),
      }));
      return { kind: 'soundboard_update', clips };
    }
    if (event.kind === 'remote_control_status') {
      const label = event.label ? String(event.label).slice(0, 96) : null;
      return { kind: 'remote_control_status', label };
    }
    if (event.kind === 'toast') {
      return {
        kind: 'toast',
        title: String(event.title || '').slice(0, 80),
        subtitle: event.subtitle ? String(event.subtitle).slice(0, 120) : undefined,
        icon: event.icon ? String(event.icon).slice(0, 16) : undefined,
        tone: event.tone ?? 'info',
        category: event.category ?? 'general',
      };
    }
    return null;
  }
}

import i18n from '../i18n';
import { useRemoteControlStore } from '../stores/remoteControlStore';
import { useP2PScreenShareStore } from '../stores/p2pScreenShareStore';
import { useVoiceStore } from '../stores/voiceStore';
import { useUIStore } from '../stores/uiStore';
import { getMyUserIdForOrigin } from '../stores/spaceStore';
import { voiceSessionOrigin } from '../utils/dmCall';
import { getActiveRoom } from '../hooks/useLiveKit';
import { P2PScreenShareManager } from './P2PScreenShareManager';
import {
  encodeLiveKitRemoteControl,
  isRemoteControlInputAllowed,
  type P2PScreenControlMessage,
  type RemoteControlRevokeReason,
} from './p2pControlProtocol';

export const REQUEST_TTL_MS = 45_000;

export type ControlTransportSender = (targetUserId: string | null, msg: P2PScreenControlMessage) => void;
export type KeyReleaseHandler = (codes: string[]) => void;

function createSessionToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `rc-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function defaultTransportSender(targetUserId: string | null, msg: P2PScreenControlMessage): void {
  if (targetUserId) {
    const sentOverP2P = P2PScreenShareManager.getInstance().sendControlMessage(targetUserId, msg);
    if (sentOverP2P) return;
  }
  const room = getActiveRoom();
  if (!room) return;
  const payload = encodeLiveKitRemoteControl(msg, targetUserId ?? undefined);
  void room.localParticipant.publishData(payload, { reliable: true }).catch(() => {});
}

function getLocalUserId(): string | null {
  const voice = useVoiceStore.getState();
  const origin = voiceSessionOrigin(voice);
  return getMyUserIdForOrigin(origin) ?? getActiveRoom()?.localParticipant.identity.split(':')[0] ?? null;
}

function notifyToast(
  message: string,
  tone: 'info' | 'warning' | 'success',
  overlayTitle?: string,
  overlaySubtitle?: string,
): void {
  useUIStore.getState().addToast(message, tone);
  if (overlayTitle) {
    window.backspace?.dispatchOverlayEvent?.({
      kind: 'toast',
      title: overlayTitle,
      subtitle: overlaySubtitle,
      icon: '🛡',
      tone: 'info',
      category: 'general',
    });
  }
}

/**
 * Phase 8B/8C — Remote Control Security Gate & Native Input Dispatch Manager.
 *
 * Responsibilities:
 *  - Enforces opt-in default OFF (`allowRequests === false`) on startup and after stream stop.
 *  - Coordinates explicit per-session request -> approve/deny -> grant -> revoke lifecycle.
 *  - Guarantees atomic panic kill-switch (`triggerKillSwitch()`) that revokes active access,
 *    forces `allowRequests = false`, clears pending prompts, releases held keys, and disarms
 *    the native Electron OS input injector.
 *  - Phase 8C: dispatches validated mouse/keyboard frames to `window.backspace.injectRemoteMouse`
 *    / `injectRemoteKey` on the host, and sends normalized viewer frames with sessionToken.
 */
class RemoteControlManager {
  /** Phase 8C enables native OS input dispatch when Electron IPC is present and session is granted. */
  readonly inputInjectionEnabled = true;

  private transport: ControlTransportSender = defaultTransportSender;
  private keyReleaseHandlers = new Set<KeyReleaseHandler>();
  private expiryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private viewerHeldKeys = new Set<string>();
  private viewerKeepaliveTimer: ReturnType<typeof setInterval> | null = null;

  setTransportForTest(sender: ControlTransportSender | null): void {
    this.transport = sender ?? defaultTransportSender;
  }

  registerKeyReleaseHandler(handler: KeyReleaseHandler): () => void {
    this.keyReleaseHandlers.add(handler);
    return () => {
      this.keyReleaseHandlers.delete(handler);
    };
  }

  /**
   * Flushes any keys currently tracked as held down by a remote controller and
   * invokes registered cleanup callbacks so no modifier/key can stay stuck.
   */
  releaseAllHeldKeys(): string[] {
    const released = useRemoteControlStore.getState().clearHeldKeys();
    if (released.length > 0) {
      window.backspace?.releaseRemoteKeys?.(released);
      for (const handler of this.keyReleaseHandlers) {
        try {
          handler(released);
        } catch {
          // ignore handler cleanup errors
        }
      }
    }
    return released;
  }

  private disarmNativeInjector(): void {
    window.backspace?.setRemoteInputArmed?.(false);
    window.backspace?.dispatchOverlayEvent?.({ kind: 'remote_control_status', label: null });
  }

  private syncViewerKeepalive(): void {
    if (this.viewerHeldKeys.size === 0) {
      if (this.viewerKeepaliveTimer !== null) {
        clearInterval(this.viewerKeepaliveTimer);
        this.viewerKeepaliveTimer = null;
      }
      return;
    }
    if (this.viewerKeepaliveTimer !== null) return;
    this.viewerKeepaliveTimer = setInterval(() => {
      const controlling = useRemoteControlStore.getState().controllingHost;
      if (!controlling || this.viewerHeldKeys.size === 0) {
        this.syncViewerKeepalive();
        return;
      }
      this.send(controlling.hostUserId, {
        type: 'input:keepalive',
        sessionToken: controlling.sessionToken,
      });
    }, 1000);
  }

  private clearExpiryTimer(requesterUserId: string): void {
    const timer = this.expiryTimers.get(requesterUserId);
    if (timer) {
      clearTimeout(timer);
      this.expiryTimers.delete(requesterUserId);
    }
  }

  private clearAllExpiryTimers(): void {
    for (const timer of this.expiryTimers.values()) {
      clearTimeout(timer);
    }
    this.expiryTimers.clear();
  }

  private send(targetUserId: string | null, msg: P2PScreenControlMessage): void {
    this.transport(targetUserId, msg);
  }

  setAllowRequests(enabled: boolean): void {
    const store = useRemoteControlStore.getState();
    store.setAllowRequests(enabled);
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(enabled);

    if (!enabled) {
      const active = store.activeController;
      if (active) {
        this.releaseAllHeldKeys();
        this.disarmNativeInjector();
        store.setActiveController(null);
        store.recordRevoke('disabled');
        this.send(active.userId, { type: 'input:revoke', reason: 'disabled' });
      }
      for (const req of store.pendingRequests) {
        this.clearExpiryTimer(req.requesterUserId);
        store.removePendingRequest(req.requesterUserId);
        this.send(req.requesterUserId, { type: 'input:revoke', reason: 'disabled' });
      }
    }

    this.announceHostStatus();
  }

  announceHostStatus(targetUserId?: string): void {
    const voice = useVoiceStore.getState();
    const store = useRemoteControlStore.getState();
    if (!voice.isScreenSharing && !store.allowRequests && !store.activeController) return;
    this.send(targetUserId ?? null, {
      type: 'input:status',
      allowRequests: voice.isScreenSharing ? store.allowRequests : false,
      activeControllerId: store.activeController?.userId ?? null,
    });
  }

  requestControl(hostUserId: string, hostName: string): boolean {
    const myUserId = getLocalUserId();
    if (!myUserId || hostUserId === myUserId) return false;
    const store = useRemoteControlStore.getState();
    if (store.controllingHost?.hostUserId === hostUserId) return false;

    const avail = store.hostAvailability[hostUserId];
    if (avail && !avail.allowRequests) return false;

    store.setOutgoingRequest({
      hostUserId,
      hostName,
      requestedAt: Date.now(),
    });
    this.send(hostUserId, {
      type: 'input:request',
      requesterId: myUserId,
    });
    return true;
  }

  cancelOutgoingRequest(): void {
    const store = useRemoteControlStore.getState();
    const outgoing = store.outgoingRequest;
    if (!outgoing) return;
    store.setOutgoingRequest(null);
    this.send(outgoing.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
  }

  releaseMyControl(): void {
    const store = useRemoteControlStore.getState();
    const controlling = store.controllingHost;
    if (!controlling) return;
    this.releaseViewerHeldKeys();
    store.setControllingHost(null);
    store.recordRevoke('disconnect');
    this.send(controlling.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
  }

  sendMouseInput(
    hostUserId: string,
    event: {
      x: number;
      y: number;
      action: 'move' | 'move_rel' | 'down' | 'up' | 'wheel';
      button?: number;
      deltaY?: number;
      dx?: number;
      dy?: number;
      relative?: boolean;
    },
  ): boolean {
    const controlling = useRemoteControlStore.getState().controllingHost;
    if (!controlling || controlling.hostUserId !== hostUserId) return false;
    this.send(hostUserId, {
      type: 'input:mouse',
      x: event.x,
      y: event.y,
      action: event.action,
      button: event.button,
      deltaY: event.deltaY,
      dx: event.dx,
      dy: event.dy,
      relative: event.relative,
      sessionToken: controlling.sessionToken,
    });
    return true;
  }

  sendKeyInput(hostUserId: string, event: { code: string; action: 'down' | 'up' }): boolean {
    const controlling = useRemoteControlStore.getState().controllingHost;
    if (!controlling || controlling.hostUserId !== hostUserId) return false;
    if (event.action === 'down') this.viewerHeldKeys.add(event.code);
    else this.viewerHeldKeys.delete(event.code);
    this.syncViewerKeepalive();
    this.send(hostUserId, {
      type: 'input:key',
      code: event.code,
      action: event.action,
      sessionToken: controlling.sessionToken,
    });
    return true;
  }

  releaseViewerHeldKeys(): void {
    if (this.viewerHeldKeys.size === 0) {
      this.syncViewerKeepalive();
      return;
    }
    const controlling = useRemoteControlStore.getState().controllingHost;
    const codes = Array.from(this.viewerHeldKeys);
    this.viewerHeldKeys.clear();
    this.syncViewerKeepalive();
    this.syncViewerKeepalive();
    if (!controlling) return;
    for (const code of codes) {
      this.send(controlling.hostUserId, {
        type: 'input:key',
        code,
        action: 'up',
        sessionToken: controlling.sessionToken,
      });
    }
  }

  approveRequest(requesterUserId: string): boolean {
    const store = useRemoteControlStore.getState();
    if (!store.allowRequests) return false;

    const req = store.pendingRequests.find((r) => r.requesterUserId === requesterUserId);
    if (!req) return false;

    this.clearExpiryTimer(requesterUserId);
    store.removePendingRequest(requesterUserId);

    const prevController = store.activeController;
    if (prevController && prevController.userId !== requesterUserId) {
      this.releaseAllHeldKeys();
      this.send(prevController.userId, { type: 'input:revoke', reason: 'host_revoked' });
    }

    const sessionToken = createSessionToken();
    store.setActiveController({
      userId: req.requesterUserId,
      displayName: req.requesterName,
      sessionToken,
      grantedAt: Date.now(),
      pressedKeys: [],
    });
    window.backspace?.setRemoteInputArmed?.(true);
    window.backspace?.dispatchOverlayEvent?.({
      kind: 'remote_control_status',
      label: `${i18n.t('voice:remoteControl.hostControlBadge', { name: req.requesterName })} · Ctrl+Alt+Esc`,
    });

    this.send(req.requesterUserId, {
      type: 'input:grant',
      controllerId: req.requesterUserId,
      sessionToken,
    });
    this.announceHostStatus();

    const toastText = i18n.t('voice:remoteControl.toast.grantedHost', { name: req.requesterName });
    notifyToast(toastText, 'info', toastText);
    return true;
  }

  denyRequest(requesterUserId: string): void {
    const store = useRemoteControlStore.getState();
    this.clearExpiryTimer(requesterUserId);
    const exists = store.pendingRequests.some((r) => r.requesterUserId === requesterUserId);
    store.removePendingRequest(requesterUserId);
    if (exists) {
      store.recordRevoke('denied');
      this.send(requesterUserId, { type: 'input:revoke', reason: 'denied' });
    }
  }

  revokeActiveController(reason: RemoteControlRevokeReason = 'host_revoked'): void {
    const store = useRemoteControlStore.getState();
    const active = store.activeController;
    if (!active) return;
    this.releaseAllHeldKeys();
    this.disarmNativeInjector();
    store.setActiveController(null);
    store.recordRevoke(reason);
    this.send(active.userId, { type: 'input:revoke', reason });
    this.announceHostStatus();
  }

  /**
   * Emergency Panic Kill-Switch (e.g. `Ctrl+Alt+Esc` or UI Panic Button).
   * Atomically revokes any active host controller, disables further requests,
   * clears pending prompts, releases held keys, and also aborts viewer sessions.
   */
  triggerKillSwitch(): void {
    const store = useRemoteControlStore.getState();
    const hadHostSide = store.activeController !== null || store.allowRequests || store.pendingRequests.length > 0;
    const active = store.activeController;
    const pending = [...store.pendingRequests];
    const controlling = store.controllingHost;
    const outgoing = store.outgoingRequest;

    if (hadHostSide) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      store.setActiveController(null);
      store.setAllowRequests(false);
      useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
      store.recordRevoke('kill_switch', true);

      if (active) {
        this.send(active.userId, { type: 'input:revoke', reason: 'kill_switch' });
      }
      for (const req of pending) {
        this.clearExpiryTimer(req.requesterUserId);
        store.removePendingRequest(req.requesterUserId);
        if (!active || req.requesterUserId !== active.userId) {
          this.send(req.requesterUserId, { type: 'input:revoke', reason: 'kill_switch' });
        }
      }

      this.announceHostStatus();
      const title = i18n.t('voice:remoteControl.toast.killSwitch');
      notifyToast(title, 'warning', title);
    }

    if (controlling) {
      this.releaseViewerHeldKeys();
      store.setControllingHost(null);
      store.recordRevoke('kill_switch', true);
      this.send(controlling.hostUserId, { type: 'input:revoke', reason: 'kill_switch' });
      if (!hadHostSide) {
        notifyToast(i18n.t('voice:remoteControl.toast.killSwitch'), 'warning');
      }
    }

    if (outgoing) {
      store.setOutgoingRequest(null);
      this.send(outgoing.hostUserId, { type: 'input:revoke', reason: 'kill_switch' });
    }
  }

  handleIncomingControlMessage(
    senderUserId: string,
    senderName: string,
    msg: P2PScreenControlMessage,
  ): void {
    const store = useRemoteControlStore.getState();

    switch (msg.type) {
      case 'input:status': {
        store.setHostAvailability(senderUserId, {
          allowRequests: msg.allowRequests,
          activeControllerId: msg.activeControllerId,
        });
        if (!msg.allowRequests && store.outgoingRequest?.hostUserId === senderUserId) {
          store.setOutgoingRequest(null);
          notifyToast(i18n.t('voice:remoteControl.toast.disabled', { name: senderName }), 'info');
        }
        return;
      }

      case 'input:request': {
        const isSharing = useVoiceStore.getState().isScreenSharing;
        if (!isSharing || !store.allowRequests) {
          this.send(senderUserId, { type: 'input:revoke', reason: 'disabled' });
          return;
        }
        if (store.activeController?.userId === senderUserId) {
          return;
        }

        const now = Date.now();
        this.clearExpiryTimer(senderUserId);
        store.addPendingRequest({
          requesterUserId: senderUserId,
          requesterName: senderName || senderUserId,
          requestedAt: now,
          expiresAt: now + REQUEST_TTL_MS,
        });

        const timer = setTimeout(() => {
          this.expiryTimers.delete(senderUserId);
          const stillPending = useRemoteControlStore
            .getState()
            .pendingRequests.some((r) => r.requesterUserId === senderUserId);
          if (stillPending) {
            useRemoteControlStore.getState().removePendingRequest(senderUserId);
            useRemoteControlStore.getState().recordRevoke('expired');
            this.send(senderUserId, { type: 'input:revoke', reason: 'expired' });
          }
        }, REQUEST_TTL_MS);
        this.expiryTimers.set(senderUserId, timer);

        const overlayTitle = i18n.t('voice:remoteControl.pendingTitle', { name: senderName || senderUserId });
        notifyToast(overlayTitle, 'info', overlayTitle);
        return;
      }

      case 'input:grant': {
        const myUserId = getLocalUserId();
        if (myUserId && msg.controllerId !== myUserId) return;
        const outgoing = store.outgoingRequest;
        if (!outgoing || outgoing.hostUserId !== senderUserId) return;

        store.setOutgoingRequest(null);
        store.setControllingHost({
          hostUserId: senderUserId,
          hostName: outgoing.hostName || senderName,
          sessionToken: msg.sessionToken,
          grantedAt: Date.now(),
        });
        notifyToast(
          i18n.t('voice:remoteControl.toast.grantedViewer', { name: outgoing.hostName || senderName }),
          'success',
        );
        return;
      }

      case 'input:revoke': {
        if (store.activeController?.userId === senderUserId) {
          this.releaseAllHeldKeys();
          this.disarmNativeInjector();
          store.setActiveController(null);
          store.recordRevoke(msg.reason, msg.reason === 'kill_switch');
          this.announceHostStatus();
          notifyToast(i18n.t('voice:remoteControl.toast.disconnected', { name: senderName }), 'info');
          return;
        }

        const wasPending = store.pendingRequests.some((r) => r.requesterUserId === senderUserId);
        if (wasPending) {
          this.clearExpiryTimer(senderUserId);
          store.removePendingRequest(senderUserId);
        }

        const wasViewer =
          store.controllingHost?.hostUserId === senderUserId
          || store.outgoingRequest?.hostUserId === senderUserId;
        if (wasViewer) {
          const hostName = store.controllingHost?.hostName || store.outgoingRequest?.hostName || senderName;
          store.setControllingHost(null);
          store.setOutgoingRequest(null);
          store.recordRevoke(msg.reason, msg.reason === 'kill_switch');

          const toastMessage =
            msg.reason === 'denied'
              ? i18n.t('voice:remoteControl.toast.denied', { name: hostName })
              : msg.reason === 'expired'
                ? i18n.t('voice:remoteControl.toast.expired')
                : msg.reason === 'disabled'
                  ? i18n.t('voice:remoteControl.toast.disabled', { name: hostName })
                  : msg.reason === 'kill_switch'
                    ? i18n.t('voice:remoteControl.toast.killSwitch')
                    : i18n.t('voice:remoteControl.toast.revoked', { name: hostName });
          notifyToast(toastMessage, msg.reason === 'kill_switch' ? 'warning' : 'info');
        }
        return;
      }

      case 'input:mouse':
      case 'input:key':
      case 'input:keepalive': {
        const allowed = isRemoteControlInputAllowed(senderUserId, msg, {
          allowRemoteControlRequests: store.allowRequests,
          activeControllerUserId: store.activeController?.userId ?? null,
          activeSessionToken: store.activeController?.sessionToken ?? null,
        });
        if (!allowed) return;

        if (msg.type === 'input:keepalive') {
          if (this.inputInjectionEnabled) {
            window.backspace?.heartbeatRemoteInput?.();
          }
          return;
        }

        // Track held keys so any revoke/disconnect/kill-switch guarantees zero stuck keys.
        if (msg.type === 'input:key') {
          store.trackHeldKey(msg.code, msg.action === 'down');
          if (this.inputInjectionEnabled) {
            window.backspace?.injectRemoteKey?.({ code: msg.code, action: msg.action });
          }
        } else if (msg.type === 'input:mouse') {
          if (this.inputInjectionEnabled) {
            window.backspace?.injectRemoteMouse?.({
              x: msg.x,
              y: msg.y,
              action: msg.action,
              button: msg.button,
              deltaY: msg.deltaY,
              dx: msg.dx,
              dy: msg.dy,
              relative: msg.relative,
            });
          }
        }
      }
    }
  }

  handlePeerDisconnected(peerUserId: string): void {
    const store = useRemoteControlStore.getState();
    this.clearExpiryTimer(peerUserId);
    store.removePendingRequest(peerUserId);
    store.clearHostAvailability(peerUserId);

    if (store.activeController?.userId === peerUserId) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      store.setActiveController(null);
      store.recordRevoke('disconnect');
      this.announceHostStatus();
    }

    if (store.outgoingRequest?.hostUserId === peerUserId) {
      store.setOutgoingRequest(null);
    }

    if (store.controllingHost?.hostUserId === peerUserId) {
      const hostName = store.controllingHost.hostName;
      store.setControllingHost(null);
      store.recordRevoke('disconnect');
      notifyToast(i18n.t('voice:remoteControl.toast.disconnected', { name: hostName }), 'info');
    }
  }

  handleHostStreamStopped(): void {
    const store = useRemoteControlStore.getState();
    const active = store.activeController;
    const pending = [...store.pendingRequests];

    if (active) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      store.setActiveController(null);
      store.recordRevoke('disconnect');
      this.send(active.userId, { type: 'input:revoke', reason: 'disconnect' });
    }

    for (const req of pending) {
      this.clearExpiryTimer(req.requesterUserId);
      store.removePendingRequest(req.requesterUserId);
      this.send(req.requesterUserId, { type: 'input:revoke', reason: 'disabled' });
    }

    if (store.allowRequests) {
      store.setAllowRequests(false);
    }
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
  }

  handleVoiceDisconnect(): void {
    const store = useRemoteControlStore.getState();
    if (store.activeController) {
      this.releaseAllHeldKeys();
      this.disarmNativeInjector();
      this.send(store.activeController.userId, { type: 'input:revoke', reason: 'disconnect' });
    }
    this.viewerHeldKeys.clear();
    this.syncViewerKeepalive();
    if (store.controllingHost) {
      this.send(store.controllingHost.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
    }
    if (store.outgoingRequest) {
      this.send(store.outgoingRequest.hostUserId, { type: 'input:revoke', reason: 'disconnect' });
    }
    this.clearAllExpiryTimers();
    store.resetAll();
    useP2PScreenShareStore.getState().setAllowRemoteControlRequests(false);
  }
}

export const remoteControlManager = new RemoteControlManager();

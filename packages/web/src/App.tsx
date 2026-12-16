import React, { useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LoginPage } from './components/auth/LoginPage';
import { RegisterPage } from './components/auth/RegisterPage';
import { AppLayout } from './components/layout/AppLayout';
import { JoinPage } from './components/JoinPage';
import { SwAutoUpdate } from './components/ui/SwUpdatePrompt';
import { TitleBarUpdateButton } from './components/ui/TitleBarUpdateButton';
import { TelemetryAsk } from './components/telemetry/TelemetryAsk';
import { ScreenShareSetup } from './components/voice/ScreenShareSetup';
import { useAuthStore } from './stores/authStore';
import { useSpaceStore } from './stores/spaceStore';
import { useVoiceStore } from './stores/voiceStore';
import { useP2PScreenShareStore } from './stores/p2pScreenShareStore';
import i18n from './i18n';
import { api } from './api/client';
import { isElectron } from './platform/platform';
import { parseDeepLinkUrl } from './platform/deepLink';

function DeepLinkOpenRedirect() {
  const [searchParams] = useSearchParams();
  const rawUrl = searchParams.get('url');
  const target = rawUrl ? parseDeepLinkUrl(rawUrl) : null;
  return <Navigate to={target ?? '/channels/@me'} replace />;
}

function OidcCallbackRedirect() {
  const { t } = useTranslation(['auth']);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const initSession = useAuthStore((s) => s.initSession);
  const [failed, setFailed] = useState(false);

  const ticket = searchParams.get('oidc_ticket');
  const redirect = searchParams.get('redirect');
  const oidcError = searchParams.get('oidc_error');

  useEffect(() => {
    if (oidcError) {
      navigate(`/login?oidc_error=${encodeURIComponent(oidcError)}`, { replace: true });
      return;
    }
    if (!ticket) {
      navigate('/login', { replace: true });
      return;
    }

    let cancelled = false;
    api.auth.exchangeOidcTicket(ticket)
      .then((res) => {
        if (cancelled) return;
        initSession(res.token, res.user);
        const safeTarget = redirect && redirect.startsWith('/') && !redirect.startsWith('//')
          ? redirect
          : '/channels/@me';
        navigate(safeTarget, { replace: true });
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        navigate('/login?oidc_error=ticket_invalid', { replace: true });
      });

    return () => { cancelled = true; };
  }, [ticket, redirect, oidcError, initSession, navigate]);

  if (failed) return <Navigate to="/login?oidc_error=ticket_invalid" replace />;

  return (
    <div className="h-full flex items-center justify-center bg-surface-base text-txt-secondary text-sm">
      {t('auth:oidc.completing')}
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.token);
  // i18n-check: allow-literal — the `; return` between the two elements is code, not text.
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AuthRedirect({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.token);
  const [searchParams] = useSearchParams();
  const redirect = searchParams.get('redirect');
  if (token) {
    if (redirect && redirect.startsWith('/') && !redirect.startsWith('//')) {
      return <Navigate to={redirect} replace />;
    }
    return <Navigate to="/channels/@me" replace />;
  }
  return <>{children}</>;
}

export function App() {
  const navigate = useNavigate();

  // Global deep-link listener (works even on /login for OIDC browser handoff)
  useEffect(() => {
    const onDeepLink = window.backspace?.onDeepLink;
    if (typeof onDeepLink !== 'function') return;
    return onDeepLink((rawUrl: string) => {
      const target = parseDeepLinkUrl(rawUrl);
      if (target) {
        navigate(target, { replace: true });
      }
    });
  }, [navigate]);

  // Boot-completion ping — disarms the main-process boot timer.
  // MUST be first hook on the unconditional render path. Single fire on
  // first commit; main owns "armed once" gating so duplicate calls (e.g.
  // ErrorBoundary path) are idempotent. Semantic: "renderer survived
  // render," NOT "data loaded." A spinner on screen counts as boot success.
  //
  // Gated on VITE_FORCE_BOOT_STALL so the smoke-test harness can build a
  // variant that intentionally never pings, exercising the renderer-stalled
  // recovery path without hand-editing source. Set 'true' / '1' to force stall.
  useEffect(() => {
    if (import.meta.env.VITE_FORCE_BOOT_STALL) return;
    if (typeof window.backspace?.rendererReady === 'function') {
      window.backspace.rendererReady();
    }
    try {
      const raw = localStorage.getItem('balacopapo_overlay_config');
      if (raw && typeof window.backspace?.setOverlayConfig === 'function') {
        window.backspace.setOverlayConfig(JSON.parse(raw));
      }
    } catch {
      // ignore invalid stored overlay config
    }
  }, []);

  const inVoiceCall = useVoiceStore((s) => s.currentVoiceChannelId !== null || s.activeDmCall !== null);
  const lastOverlaySpeakersSigRef = useRef<string>('');
  const lastOverlaySoundboardSigRef = useRef<string>('');

  // Inform Electron main process whether a voice call is active so background UI
  // unloading never interrupts live WebRTC audio or screen sharing.
  useEffect(() => {
    window.backspace?.setVoiceCallActive?.(inVoiceCall);
  }, [inVoiceCall]);

  // Invisible VRAM optimization: while the window is hidden/minimized (e.g. gaming
  // during a voice call), drop offscreen backdrop-filter blur surfaces and pause CSS
  // animations without touching WebRTC, audio, or live state.
  useEffect(() => {
    const syncHidden = () => {
      document.documentElement.classList.toggle('bp-window-hidden', document.hidden);
    };
    syncHidden();
    document.addEventListener('visibilitychange', syncHidden);
    return () => {
      document.removeEventListener('visibilitychange', syncHidden);
      document.documentElement.classList.remove('bp-window-hidden');
    };
  }, []);

  // Sync active speakers to the isolated OS overlay via direct store subscription
  // so speaking transitions never re-render the root <App /> tree.
  useEffect(() => {
    const dispatch = window.backspace?.dispatchOverlayEvent;
    if (typeof dispatch !== 'function') return;

    const pushSpeakers = () => {
      const voice = useVoiceStore.getState();
      const activeCall = voice.currentVoiceChannelId !== null || voice.activeDmCall !== null;
      const spaceMembers = useSpaceStore.getState().members;
      const speakers = activeCall
        ? voice.participants
            .filter(
              (p) =>
                !p.identity.startsWith('bot-music-')
                && (voice.speakingParticipantIds.has(p.identity) || voice.speakingUserIds.has(p.userId)),
            )
            .map((p) => {
              const member = spaceMembers.find((m) => m.userId === p.userId);
              return {
                id: p.userId,
                name:
                  member?.nickname
                  || member?.user.displayName
                  || member?.user.username
                  || p.cachedUser?.displayName
                  || p.cachedUser?.username
                  || p.username,
                avatarColor: '#34d399',
                muted: p.isMuted,
                deafened: p.isDeafened,
              };
            })
        : [];

      const sig = speakers.map((s) => `${s.id}:${s.name}:${s.muted ? 1 : 0}`).join('|');
      if (sig === lastOverlaySpeakersSigRef.current) return;
      lastOverlaySpeakersSigRef.current = sig;

      dispatch({ kind: 'speaking_update', speakers });
    };

    pushSpeakers();
    return useVoiceStore.subscribe(pushSpeakers);
  }, []);

  // Sync actively playing soundboard clips to the isolated OS overlay so each
  // sound stays visible for its real playback duration instead of a short toast.
  useEffect(() => {
    const dispatch = window.backspace?.dispatchOverlayEvent;
    if (typeof dispatch !== 'function') return;

    const pushSoundboardClips = () => {
      const voice = useVoiceStore.getState();
      const activeCall = voice.currentVoiceChannelId !== null || voice.activeDmCall !== null;
      const spaceMembers = useSpaceStore.getState().members;
      const clips = activeCall
        ? Array.from(voice.activeOverlaySoundboardClips.values()).map((clip) => {
            const member = clip.senderUserId
              ? spaceMembers.find((m) => m.userId === clip.senderUserId)
              : undefined;
            return {
              id: clip.id,
              soundId: clip.soundId,
              name: clip.name,
              emoji: clip.emoji || '🔊',
              senderName:
                member?.nickname
                || member?.user.displayName
                || member?.user.username
                || clip.senderName,
            };
          })
        : [];

      const sig = clips.map((c) => `${c.id}:${c.name}:${c.senderName}`).join('|');
      if (sig === lastOverlaySoundboardSigRef.current) return;
      lastOverlaySoundboardSigRef.current = sig;

      dispatch({ kind: 'soundboard_update', clips });
    };

    pushSoundboardClips();
    return useVoiceStore.subscribe(pushSoundboardClips);
  }, []);

  // Notify on the in-game overlay when viewers join or leave our active screen share
  // (deduplicated across LiveKit stream_watch and P2P outbound sessions).
  useEffect(() => {
    const dispatch = window.backspace?.dispatchOverlayEvent;
    if (typeof dispatch !== 'function') return;

    const knownViewers = new Map<string, string>();
    const pendingLeaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

    const clearAllSilent = () => {
      for (const timer of pendingLeaveTimers.values()) clearTimeout(timer);
      pendingLeaveTimers.clear();
      knownViewers.clear();
    };

    const resolveViewerName = (userId: string): string => {
      const spaceState = useSpaceStore.getState();
      const member = spaceState.members.find((m) => m.userId === userId);
      if (member) {
        return member.nickname || member.user.displayName || member.user.username;
      }
      const voiceParticipant = useVoiceStore.getState().participants.find((p) => p.userId === userId);
      if (voiceParticipant) {
        return (
          voiceParticipant.cachedUser?.displayName
          || voiceParticipant.cachedUser?.username
          || voiceParticipant.username
        );
      }
      for (const dm of spaceState.dmChannels) {
        const u = dm.members?.find((m) => m.id === userId);
        if (u) return u.displayName || u.username;
      }
      return userId;
    };

    const syncStreamViewers = () => {
      const voice = useVoiceStore.getState();
      const localParticipant = voice.participants.find((p) => p.isLocal);
      if (!voice.isScreenSharing || !localParticipant) {
        if (knownViewers.size > 0 || pendingLeaveTimers.size > 0) {
          clearAllSilent();
        }
        return;
      }

      const currentViewerIds = new Set<string>();
      const lkWatchers = voice.streamWatchers.get(localParticipant.identity);
      if (lkWatchers) {
        for (const wid of lkWatchers) {
          if (wid.startsWith('bot-music-')) continue;
          const colonIdx = wid.indexOf(':');
          const uid = colonIdx >= 0 ? wid.slice(0, colonIdx) : wid;
          if (uid && uid !== localParticipant.userId) {
            currentViewerIds.add(uid);
          }
        }
      }

      const p2pState = useP2PScreenShareStore.getState();
      for (const [uid, peer] of Object.entries(p2pState.outboundPeers)) {
        if (peer.state === 'connected' && uid !== localParticipant.userId) {
          currentViewerIds.add(uid);
        }
      }

      for (const uid of currentViewerIds) {
        const pendingTimer = pendingLeaveTimers.get(uid);
        if (pendingTimer) {
          clearTimeout(pendingTimer);
          pendingLeaveTimers.delete(uid);
          continue;
        }
        if (!knownViewers.has(uid)) {
          const name = resolveViewerName(uid);
          knownViewers.set(uid, name);
          dispatch({
            kind: 'toast',
            icon: '🖥️',
            title: i18n.t('voice:overlay.viewerJoinedStream', { name }),
            tone: 'join',
            category: 'stream_join_leave',
          });
        }
      }

      for (const [uid, cachedName] of knownViewers.entries()) {
        if (!currentViewerIds.has(uid) && !pendingLeaveTimers.has(uid)) {
          const timer = setTimeout(() => {
            pendingLeaveTimers.delete(uid);
            const stillSharing = useVoiceStore.getState().isScreenSharing;
            if (!stillSharing) {
              knownViewers.delete(uid);
              return;
            }
            knownViewers.delete(uid);
            dispatch({
              kind: 'toast',
              icon: '🖥️',
              title: i18n.t('voice:overlay.viewerLeftStream', { name: cachedName }),
              tone: 'leave',
              category: 'stream_join_leave',
            });
          }, 450);
          pendingLeaveTimers.set(uid, timer);
        }
      }
    };

    const unsubVoice = useVoiceStore.subscribe(syncStreamViewers);
    const unsubP2p = useP2PScreenShareStore.subscribe(syncStreamViewers);
    return () => {
      unsubVoice();
      unsubP2p();
      clearAllSilent();
    };
  }, []);

  const showTitleBar = isElectron();

  return (
    <div className={`flex flex-col ${showTitleBar ? 'h-screen' : 'contents'}`}>
      {showTitleBar && (
        <div
          className="relative flex-shrink-0 bg-surface-base border-b border-border-hard titlebar-drag"
          style={{ height: 'var(--titlebar-inset)', borderBottomWidth: 'calc(1px / var(--interface-scale))' }}
        >
          <TitleBarUpdateButton />
        </div>
      )}
      <div className={showTitleBar ? 'flex-1 min-h-0' : 'contents'}>
        <SwAutoUpdate />
        <TelemetryAsk />
        <ScreenShareSetup />
        <Routes>
          <Route
            path="/login"
            element={
              <AuthRedirect>
                <LoginPage />
              </AuthRedirect>
            }
          />
          <Route
            path="/register"
            element={
              <AuthRedirect>
                <RegisterPage />
              </AuthRedirect>
            }
          />
          <Route
            path="/channels/:spaceId/:channelId?"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          />
          <Route
            path="/join/:inviteCode"
            element={<JoinPage />}
          />
          <Route
            path="/open"
            element={<DeepLinkOpenRedirect />}
          />
          <Route
            path="/auth/callback"
            element={<OidcCallbackRedirect />}
          />
          <Route
            path="/explore"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          />
          <Route
            path="/backspace"
            element={
              <ProtectedRoute>
                <AppLayout />
              </ProtectedRoute>
            }
          />
          <Route path="/" element={<Navigate to="/channels/@me" replace />} />
          <Route path="*" element={<Navigate to="/channels/@me" replace />} />
        </Routes>
      </div>
    </div>
  );
}

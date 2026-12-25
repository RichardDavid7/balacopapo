import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useChatStore, addedRealtimeMessageEvents } from '../stores/chatStore';
import { useVoiceStore } from '../stores/voiceStore';
import { useAuthStore } from '../stores/authStore';
import { isElectron } from '../platform/platform';
import {
  onNotificationClick,
  updateBadgeCount,
  updateVoiceIndicator,
  type AppVoiceIndicator,
} from '../platform/notifications';
import { messageAlertsUser, showAlertNotification } from '../utils/alerts';
import i18n from '../i18n';
import { getChannelOrigin, getMyUserIdForOrigin, useSpaceStore } from '../stores/spaceStore';
import { voiceSessionOrigin } from '../utils/dmCall';
import { useUIStore } from '../stores/uiStore';
import { replaceEmojiShortcodesInMarkdownSource } from '../utils/emojiShortcodes';
import { resolveMentionsToPlainText } from '../utils/mentionTokens';
import { isStickerMessage } from '../utils/stickerMessages';
import { getNotificationDelayForOrigin } from '../stores/notificationPriorityStore';
import {
  cancelDeferredAlertsForChannel,
  isMessageIdAtLeast,
  scheduleDeferredAlert,
} from '../utils/notificationPriorityQueue';

/**
 * Headless component that bridges store events to native OS notifications and badge counts.
 * Renders nothing — lives alongside SoundController in AppLayout.
 *
 * A message raises a notification only when `messageAlertsUser` says it alerts
 * the user, the same rule as `message.ogg`. Notifications go through
 * `showAlertNotification`, which applies the Do Not Disturb rule; the badge
 * does not, because it is silent (sounds.md).
 */
export function resolveAppVoiceIndicator(): AppVoiceIndicator {
  const voice = useVoiceStore.getState();
  const inCall = Boolean(voice.currentVoiceChannelId || voice.activeDmCall);
  const spaceId = !voice.activeDmCall && voice.currentVoiceChannelId
    ? (useSpaceStore.getState().channelToSpaceMap.get(voice.currentVoiceChannelId) ?? null)
    : null;
  const myUserId =
    getMyUserIdForOrigin(voiceSessionOrigin(voice))
    ?? useAuthStore.getState().user?.id
    ?? null;
  const key = spaceId && myUserId ? `${spaceId}:${myUserId}` : null;

  if (voice.isDeafened || (inCall && key !== null && voice.spaceDeafenedUserIds.has(key))) {
    return 'deafened';
  }
  if (
    voice.isMuted
    || (inCall && key !== null && (voice.spaceMutedUserIds.has(key) || voice.permissionMutedUserIds.has(key)))
  ) {
    return 'muted';
  }
  return 'none';
}

export function NotificationController() {
  const navigate = useNavigate();
  const currentUser = useAuthStore((s) => s.user);
  const isInitialMount = useRef(true);
  const windowFocused = useRef(true);

  useEffect(() => onNotificationClick(({ channelId, spaceId, userId }) => {
    if (!channelId || !userId || userId !== useAuthStore.getState().user?.id) return;
    const spaces = useSpaceStore.getState();
    const targetSpace = spaces.channelToSpaceMap.get(channelId);
    if (targetSpace !== spaceId || (!targetSpace && !spaces.dmChannels.some(dm => dm.id === channelId))) return;
    const resolvedSpace = targetSpace || '@me';
    const ui = useUIStore.getState();
    if (ui.isMobile) {
      const top = ui.mobileStack.at(-1);
      if (top?.screen !== 'channel-chat' || top.params?.channelId !== channelId) {
        ui.pushMobileScreen('channel-chat', { channelId, spaceId: resolvedSpace });
      }
    }
    navigate(`/channels/${targetSpace ? encodeURIComponent(targetSpace) : '@me'}/${encodeURIComponent(channelId)}`);
  }), [navigate]);

  // Track window focus state
  useEffect(() => {
    const unsubscribeFocus = isElectron() && window.backspace
      ? window.backspace.onWindowFocusChange((focused) => {
          windowFocused.current = focused;
        })
      : undefined;

    // Browser fallback focus tracking
    const onFocus = () => { windowFocused.current = true; };
    const onBlur = () => { windowFocused.current = false; };
    const onVisibility = () => {
      windowFocused.current = document.visibilityState === 'visible' && document.hasFocus();
    };

    window.addEventListener('focus', onFocus);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);

    // Sync initial state
    windowFocused.current = document.hasFocus();

    return () => {
      if (typeof unsubscribeFocus === 'function') unsubscribeFocus();
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Message notifications
  useEffect(() => {
    const timer = setTimeout(() => {
      isInitialMount.current = false;
    }, 1000);

    const unsubscribeChat = useChatStore.subscribe((state, prevState) => {
      if (isInitialMount.current) return;
      if (windowFocused.current) return;

      if (state.realtimeMessageEvents !== prevState.realtimeMessageEvents) {
        const newEvents = addedRealtimeMessageEvents(prevState.realtimeMessageEvents, state.realtimeMessageEvents);
        // One notification per batch: the first message that alerts the user.
        const alert = newEvents.find((event) => messageAlertsUser(event));
        if (alert) {
          const { message } = alert;
          const origin = getChannelOrigin(alert.channelId);
          const delayMs = getNotificationDelayForOrigin(origin);

          const fireNotification = () => {
            if (windowFocused.current) return;
            const lastReadId = useChatStore.getState().readStates.get(alert.channelId);
            if (isMessageIdAtLeast(lastReadId, message.id)) return;
            if (!messageAlertsUser(alert)) return;
            // i18n.t, not a hook: read at notification time, in the language
            // selected now rather than when this subscription was made.
            const displayName = message.user?.displayName || message.user?.username || i18n.t('chat:notification.unknownSender');
            const body = isStickerMessage(message.content)
              ? i18n.t('chat:stickers.sticker')
              : message.content
                ? replaceEmojiShortcodesInMarkdownSource(
                    resolveMentionsToPlainText(message.content, alert.channelId),
                  ).replace(/[*_~`>#\-\[\]]/g, '').slice(0, 100)
                : i18n.t('chat:notification.attachmentOnly');
            // The event's channel id is the one the message was filed under; a
            // DM message has no `channelId` of its own (it has `dmChannelId`).
            showAlertNotification('message', displayName, body, {
              channelId: alert.channelId,
              spaceId: useSpaceStore.getState().channelToSpaceMap.get(alert.channelId),
              userId: useAuthStore.getState().user?.id,
            });
          };

          if (delayMs > 0) {
            scheduleDeferredAlert({
              kind: 'os',
              origin,
              channelId: alert.channelId,
              messageId: message.id,
              delayMs,
              onFire: fireNotification,
            });
          } else {
            cancelDeferredAlertsForChannel(alert.channelId, message.id);
            fireNotification();
          }
        }
      }
    });

    return () => {
      clearTimeout(timer);
      unsubscribeChat();
    };
  }, [currentUser?.id]);

  // Badge count + tray/taskbar/favicon notification dot
  useEffect(() => {
    let lastCount: number | null = null;
    const sync = () => {
      const next = useChatStore.getState().unreadChannels.size;
      if (lastCount === null && next === 0) {
        lastCount = 0;
        return;
      }
      if (next !== lastCount) {
        lastCount = next;
        updateBadgeCount(next);
      }
    };
    sync();
    const unsubscribe = useChatStore.subscribe(sync);
    return unsubscribe;
  }, []);

  // Tray/taskbar/favicon voice mute/deafen indicator dot
  useEffect(() => {
    let lastVoice: AppVoiceIndicator = 'none';
    const syncVoice = () => {
      const next = resolveAppVoiceIndicator();
      if (next !== lastVoice) {
        lastVoice = next;
        updateVoiceIndicator(next);
      }
    };
    syncVoice();
    const unsubVoice = useVoiceStore.subscribe(syncVoice);
    const unsubSpace = useSpaceStore.subscribe(syncVoice);
    const unsubAuth = useAuthStore.subscribe(syncVoice);
    return () => {
      unsubVoice();
      unsubSpace();
      unsubAuth();
      if (lastVoice !== 'none') {
        updateVoiceIndicator('none');
      }
    };
  }, []);

  // DM call notification
  useEffect(() => {
    let prevIncoming: { dmChannelId: string | null; callerId: string; callerName: string } | null = null;

    const unsubscribe = useVoiceStore.subscribe((state) => {
      if (state.incomingCall && !prevIncoming && !windowFocused.current) {
        showAlertNotification(
          'incoming_call',
          i18n.t('voice:incomingCall.notificationTitle'),
          i18n.t('voice:incomingCall.notificationBody', { name: state.incomingCall.callerName }),
          {
            channelId: state.incomingCall.dmChannelId ?? undefined,
            userId: useAuthStore.getState().user?.id,
          },
        );
      }
      prevIncoming = state.incomingCall;
    });
    return unsubscribe;
  }, []);

  return null;
}

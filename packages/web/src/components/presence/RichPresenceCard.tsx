import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { Activity, ActivityType, User } from '@backspace/shared';
import { stripActivitiesDetails, stripActivityDetails } from '@backspace/shared/src/activities.js';
import { useAuthStore, useSelfIdentity } from '../../stores/authStore';
import { activitiesFor, useActivityStore } from '../../stores/activityStore';
import { useManualPresenceStore } from '../../stores/manualPresenceStore';
import { resolveAssetUrl } from '../../utils/assetUrls';
import { isMine } from '../../utils/identity';
import { fetchLastFmNowPlayingCached } from '../../utils/lastfmClientCache';

const LASTFM_POLL_MS = 30_000;

function formatDuration(diffMs: number, t: TFunction<readonly ['social', 'common']>): string {
  const clamped = Math.max(0, diffMs);
  const minutes = Math.floor(clamped / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours > 0
    ? t('common:time.hoursMinutesShort', { hours, minutes: minutes % 60 })
    : t('common:time.minutesShort', { minutes });
}

function formatElapsedTime(startMs: number, nowMs: number, t: TFunction<readonly ['social', 'common']>): string {
  return t('common:time.elapsed', { duration: formatDuration(nowMs - startMs, t) });
}

function formatRemainingTime(endMs: number, nowMs: number, t: TFunction<readonly ['social', 'common']>): string {
  return t('social:presence.remaining', { duration: formatDuration(endMs - nowMs, t) });
}

function resolveActivityImageUrl(raw: string | undefined, origin: string): string | null {
  if (!raw) return null;
  if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
    return raw;
  }
  const resolved = resolveAssetUrl(raw, origin);
  if (!resolved) return null;
  if (origin && resolved.startsWith('/')) {
    return `${origin.replace(/\/+$/, '')}${resolved}`;
  }
  return resolved;
}

/**
 * Keeps the user's Rich Presence activities synchronized by merging:
 * 1. Automatic Desktop game detection + Discord IPC + manual process bindings (`detectedActivities`)
 *    ordered by `gameOrder`, filtered by `hiddenGameNames`, with `gameAliases` applied.
 * 2. Optional manual activity chosen in the Status Picker (Looking to play / Watching / etc.)
 * 3. Automatic Last.fm "Now Playing" scrobble pushed as a `listening` activity
 */
export function useRichPresenceSync(): void {
  const user = useAuthStore((s) => s.user);
  const detectedActivities = useManualPresenceStore((s) => s.detectedActivities);
  const gameOrder = useManualPresenceStore((s) => s.gameOrder);
  const hiddenGameNames = useManualPresenceStore((s) => s.hiddenGameNames);
  const gameAliases = useManualPresenceStore((s) => s.gameAliases);
  const manual = useManualPresenceStore((s) => s.manual);
  const lastfmActivity = useManualPresenceStore((s) => s.lastfmActivity);
  const setLastfmActivity = useManualPresenceStore((s) => s.setLastfmActivity);
  const pushActivities = useActivityStore((s) => s.pushActivities);
  const showActivity = useActivityStore((s) => s.showActivity);
  const showActivityDetails = useActivityStore((s) => s.showActivityDetails);

  // Poll Last.fm now-playing for the signed-in user when linked
  useEffect(() => {
    if (!user?.id || !user.lastfmUsername || user.lastfmShowNowPlaying === false) {
      setLastfmActivity(null);
      return;
    }

    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetchLastFmNowPlayingCached('', user.id);
        if (cancelled) return;
        if (res.isPlaying && res.track) {
          setLastfmActivity({
            type: 'listening',
            name: res.track.name,
            details: res.track.artist,
            state: res.track.album ?? undefined,
            url: res.track.trackUrl ?? res.profileUrl ?? undefined,
            assets: res.track.coverUrl
              ? { largeImage: res.track.coverUrl, largeText: res.track.album ?? res.track.name }
              : undefined,
          });
        } else {
          setLastfmActivity(null);
        }
      } catch {
        /* ignore transient poll error */
      }
    };

    void poll();
    const timer = setInterval(() => {
      if (
        typeof document !== 'undefined'
        && document.hidden
        && useManualPresenceStore.getState().lastfmActivity === null
      ) {
        return;
      }
      void poll();
    }, LASTFM_POLL_MS);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void poll();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [user?.id, user?.lastfmUsername, user?.lastfmShowNowPlaying, setLastfmActivity]);

  // Merge automatic desktop games (ordered + aliased + filtered) + manual status + Last.fm
  useEffect(() => {
    if (!user?.id) return;
    if (!showActivity) {
      pushActivities([]);
      return;
    }

    const orderMap = new Map<string, number>();
    gameOrder.forEach((name, idx) => orderMap.set(name.trim().toLowerCase(), idx));
    const hiddenSet = new Set(hiddenGameNames.map((g) => g.trim().toLowerCase()));

    const visibleGames = detectedActivities
      .filter((act) => !hiddenSet.has(act.name.trim().toLowerCase()))
      .slice()
      .sort((a, b) => {
        const ai = orderMap.get(a.name.trim().toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        const bi = orderMap.get(b.name.trim().toLowerCase()) ?? Number.MAX_SAFE_INTEGER;
        return ai - bi;
      })
      .map((act) => {
        const alias = gameAliases[act.name.trim().toLowerCase()];
        return alias ? { ...act, name: alias } : act;
      });

    const list: Activity[] = [...visibleGames];

    if (manual && manual.name.trim()) {
      list.push({
        type: manual.type,
        name: manual.name.trim(),
        details: manual.details?.trim() || undefined,
      });
    }
    if (lastfmActivity) {
      list.push(lastfmActivity);
    }

    const sliced = list.slice(0, 5);
    pushActivities(showActivityDetails ? sliced : stripActivitiesDetails(sliced));
  }, [user?.id, showActivity, showActivityDetails, detectedActivities, gameOrder, hiddenGameNames, gameAliases, manual, lastfmActivity, pushActivities]);

  // Flush a clear before the tab/window closes or is background-unloaded so the
  // server drops this session's Rich Presence immediately.
  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    const handleUnload = () => {
      useActivityStore.getState().flushClearOnUnload();
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [user?.id]);
}

function ActivityHeaderEmoji({ type }: { type: ActivityType }) {
  switch (type) {
    case 'playing':
    case 'looking_to_play':
      return <span aria-hidden="true">🎮</span>;
    case 'listening':
      return <span aria-hidden="true">🎵</span>;
    case 'watching':
      return <span aria-hidden="true">📺</span>;
    case 'streaming':
      return <span aria-hidden="true">🔴</span>;
    default:
      return <span aria-hidden="true">✨</span>;
  }
}

function FallbackIcon({ type }: { type: ActivityType }) {
  if (type === 'listening') {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
      </svg>
    );
  }
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21 6H3c-1.1 0-2 .9-2 2v8c0 1.1.9 2 2 2h18c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm-10 7H8v3H6v-3H3v-2h3V8h2v3h3v2zm4.5 2c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5zm4-3c-.83 0-1.5-.67-1.5-1.5S18.67 9 19.5 9s1.5.67 1.5 1.5-.67 1.5-1.5 1.5z" />
    </svg>
  );
}

function cardTheme(type: ActivityType): { box: string; header: string; sub: string; muted: string } {
  if (type === 'listening') {
    return {
      box: 'bg-accent-sky/[0.08] border-accent-sky/20',
      header: 'text-accent-sky',
      sub: 'text-txt-secondary',
      muted: 'text-accent-sky/80',
    };
  }
  if (type === 'looking_to_play') {
    return {
      box: 'bg-accent-amber/[0.08] border-accent-amber/20',
      header: 'text-accent-amber',
      sub: 'text-txt-secondary',
      muted: 'text-accent-amber/80',
    };
  }
  if (type === 'watching') {
    return {
      box: 'bg-accent-lavender/[0.08] border-accent-lavender/20',
      header: 'text-accent-lavender',
      sub: 'text-txt-secondary',
      muted: 'text-accent-lavender/80',
    };
  }
  return {
    box: 'bg-accent-mint/[0.08] border-accent-mint/20',
    header: 'text-accent-mint',
    sub: 'text-accent-mint/90',
    muted: 'text-accent-mint/75',
  };
}

function ActivityArtwork({ act, origin }: { act: Activity; origin: string }) {
  const largeSrc = resolveActivityImageUrl(act.assets?.largeImage, origin);
  const smallSrc = resolveActivityImageUrl(act.assets?.smallImage, origin);
  const [largeError, setLargeError] = useState(false);
  const [smallError, setSmallError] = useState(false);

  useEffect(() => {
    setLargeError(false);
  }, [largeSrc]);

  useEffect(() => {
    setSmallError(false);
  }, [smallSrc]);

  return (
    <div
      className="relative w-12 h-12 shrink-0"
      title={act.assets?.largeText || undefined}
    >
      {largeSrc && !largeError ? (
        <img
          src={largeSrc}
          alt={act.assets?.largeText || act.name}
          onError={() => setLargeError(true)}
          className="w-12 h-12 rounded-lg object-cover bg-black/25 border border-white/[0.08]"
          loading="lazy"
        />
      ) : (
        <div className="w-12 h-12 rounded-lg bg-black/25 border border-white/[0.08] flex items-center justify-center text-txt-secondary">
          <FallbackIcon type={act.type} />
        </div>
      )}
      {smallSrc && !smallError && (
        <img
          src={smallSrc}
          alt={act.assets?.smallText || act.name}
          title={act.assets?.smallText || undefined}
          onError={() => setSmallError(true)}
          className="absolute -bottom-1 -right-1 w-[18px] h-[18px] rounded-full object-cover bg-surface-base border border-border-soft"
          loading="lazy"
        />
      )}
    </div>
  );
}

export function RichPresenceCard({ user, origin = '' }: { user: User; origin?: string }) {
  const { t } = useTranslation(['social', 'common']);
  const userActivities = useActivityStore((s) => s.userActivities);
  const showActivityDetails = useActivityStore((s) => s.showActivityDetails);
  const self = useSelfIdentity();
  const isSelf = isMine(user, origin, self);
  const shouldStrip = isSelf && (user.showActivityDetails === false || !showActivityDetails);
  const activities = activitiesFor(userActivities, user, origin)
    .filter((a) => a.type !== 'custom')
    .map((a) => (shouldStrip ? stripActivityDetails(a) : a));
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasTimestamps = activities.some(
    (a) => typeof a.timestamps?.start === 'number' || typeof a.timestamps?.end === 'number',
  );
  useEffect(() => {
    if (!hasTimestamps) return;
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [hasTimestamps]);

  if (activities.length === 0) return null;

  return (
    <div className="space-y-2.5">
      {activities.map((act, idx) => {
        const theme = cardTheme(act.type);
        const isLastFmListening = act.type === 'listening' && Boolean(user.lastfmUsername);
        const headerText = isLastFmListening
          ? `${t('social:presence.activityTypes.listening')} · Last.fm`
          : t(`social:presence.activityTypes.${act.type}`);
        const partyText = act.party?.size
          ? t('social:presence.partySize', { current: act.party.size[0], max: act.party.size[1] })
          : null;
        const stateLine = [act.state, partyText].filter(Boolean).join(' · ');
        const hasStart = typeof act.timestamps?.start === 'number';
        const hasRemaining = !hasStart && typeof act.timestamps?.end === 'number' && act.timestamps.end > nowMs;

        return (
          <div
            key={`${act.type}-${act.name}-${idx}`}
            className={`rounded-xl border p-3 space-y-2.5 ${theme.box}`}
          >
            {/* Header: 🎮 PLAYING A GAME / 🎵 LISTENING */}
            <div className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider ${theme.header}`}>
              <ActivityHeaderEmoji type={act.type} />
              <span className="truncate">{headerText}</span>
            </div>

            {/* Body: 48x48 program/game icon + title, details, state & live elapsed/remaining time */}
            <div className="flex items-center gap-3 min-w-0">
              <ActivityArtwork act={act} origin={origin} />

              <div className="min-w-0 flex-1 space-y-0.5">
                {act.url ? (
                  <a
                    href={act.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block text-sm font-bold text-txt-primary hover:underline truncate leading-tight"
                  >
                    {act.name}
                  </a>
                ) : (
                  <div className="text-sm font-bold text-txt-primary truncate leading-tight">
                    {act.name}
                  </div>
                )}
                {act.details && (
                  <div className={`text-xs truncate leading-snug ${theme.sub}`}>
                    {act.details}
                  </div>
                )}
                {stateLine && (
                  <div className={`text-xs truncate leading-snug ${theme.muted}`}>
                    {stateLine}
                  </div>
                )}
                {hasStart && (
                  <div className={`text-[11px] tabular-nums leading-snug ${theme.muted}`}>
                    {formatElapsedTime(act.timestamps!.start!, nowMs, t)}
                  </div>
                )}
                {hasRemaining && (
                  <div className={`text-[11px] tabular-nums leading-snug ${theme.muted}`}>
                    {formatRemainingTime(act.timestamps!.end!, nowMs, t)}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

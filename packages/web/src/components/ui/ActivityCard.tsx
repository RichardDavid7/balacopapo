import { useEffect, useState } from 'react';
import type { Activity } from '@backspace/shared';
import { getPrimaryActivity } from '@backspace/shared/src/activities.js';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { replaceEmojiShortcodes, useEmojiShortcodeNames } from '../../utils/emojiShortcodes';
import { resolveAssetUrl } from '../../utils/assetUrls';

interface ActivityCardProps {
  activities: Activity[];
  fallbackCustomStatus?: string | null;
  origin?: string;
}

function formatElapsed(startMs: number, nowMs: number, t: TFunction<readonly ['common', 'social']>): string {
  const elapsed = Math.max(0, nowMs - startMs);
  const minutes = Math.floor(elapsed / 60000);
  const hours = Math.floor(minutes / 60);
  const duration = hours > 0
    ? t('common:time.hoursMinutesShort', { hours, minutes: minutes % 60 })
    : t('common:time.minutesShort', { minutes });
  return t('common:time.elapsed', { duration });
}

function resolveActivityIcon(raw: string | undefined, origin: string): string | null {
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

function activityPrefixEmoji(type: Activity['type']): string {
  switch (type) {
    case 'playing':
    case 'looking_to_play': return '🎮';
    case 'listening': return '🎵';
    case 'watching': return '📺';
    case 'streaming': return '🔴';
    default: return '';
  }
}

/** Returns the accent border color class for an activity type */
export function getActivityAccentClass(type: Activity['type']): string {
  switch (type) {
    case 'playing': return 'border-l-accent-mint';
    case 'listening': return 'border-l-accent-sky';
    case 'watching': return 'border-l-accent-lavender';
    case 'streaming': return 'border-l-accent-rose';
    default: return '';
  }
}

/** Returns whether an activity should get the glass card row treatment */
export function hasRichActivity(activities: Activity[]): boolean {
  const primary = getPrimaryActivity(activities);
  return !!primary && primary.type !== 'custom';
}

/**
 * Renders activity details (app name + extra count badge + live elapsed time).
 * The glass card wrapper is applied by the parent row container.
 */
export function ActivityCard({ activities, fallbackCustomStatus, origin = '' }: ActivityCardProps) {
  useEmojiShortcodeNames();
  const { t } = useTranslation(['common', 'social']);
  const primary = getPrimaryActivity(activities);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [imgError, setImgError] = useState(false);

  const imageSrc = primary ? resolveActivityIcon(primary.assets?.largeImage, origin) : null;
  useEffect(() => {
    setImgError(false);
  }, [imageSrc]);

  const hasStart = typeof primary?.timestamps?.start === 'number';
  useEffect(() => {
    if (!hasStart) return;
    const id = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [hasStart]);

  if (!primary) {
    if (fallbackCustomStatus) {
      return <div className="text-[11px] leading-[1.3] text-txt-tertiary truncate">{replaceEmojiShortcodes(fallbackCustomStatus)}</div>;
    }
    return null;
  }

  // Custom status — plain text, no card treatment
  if (primary.type === 'custom') {
    return <div className="text-[11px] leading-[1.3] text-txt-tertiary truncate">{replaceEmojiShortcodes(primary.name)}</div>;
  }

  const richCount = activities.filter((a) => a.type !== 'custom').length;
  const extraCount = Math.max(0, richCount - 1);
  const emoji = activityPrefixEmoji(primary.type);
  const partyCompact = primary.party?.size
    ? t('social:presence.partyCompact', { current: primary.party.size[0], max: primary.party.size[1] })
    : null;
  const compactDetails = [primary.details, primary.state, partyCompact].filter(Boolean).join(' · ');

  // Rich activity — game icon (or emoji fallback) + app name + "+N" badge + compact details + live elapsed
  return (
    <>
      <div className="flex items-center gap-1.5 text-[11px] leading-[1.3] text-txt-secondary min-w-0">
        {imageSrc && !imgError ? (
          <img
            src={imageSrc}
            alt={primary.assets?.largeText || primary.name}
            onError={() => setImgError(true)}
            className="w-5 h-5 rounded-[4px] object-cover shrink-0"
            loading="lazy"
          />
        ) : (
          emoji && <span className="shrink-0 text-[10px]" aria-hidden="true">{emoji}</span>
        )}
        <span className="truncate">{primary.name}</span>
        {extraCount > 0 && (
          <span className="shrink-0 text-[10px] text-txt-tertiary font-medium">+{extraCount}</span>
        )}
      </div>
      {compactDetails && (
        <div className="text-[10.5px] leading-[1.3] text-txt-tertiary truncate">
          {compactDetails}
        </div>
      )}
      {primary.timestamps?.start !== undefined && (
        <div className="text-[10px] leading-[1.3] text-txt-tertiary tabular-nums">
          {formatElapsed(primary.timestamps.start, nowMs, t)}
        </div>
      )}
    </>
  );
}

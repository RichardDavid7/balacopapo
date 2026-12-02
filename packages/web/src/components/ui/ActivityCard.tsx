import { useEffect, useState } from 'react';
import type { Activity } from '@backspace/shared';
import { getPrimaryActivity } from '@backspace/shared/src/activities.js';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { replaceEmojiShortcodes, useEmojiShortcodeNames } from '../../utils/emojiShortcodes';

interface ActivityCardProps {
  activities: Activity[];
  fallbackCustomStatus?: string | null;
}

function formatElapsed(startMs: number, nowMs: number, t: TFunction<'common'>): string {
  const elapsed = Math.max(0, nowMs - startMs);
  const minutes = Math.floor(elapsed / 60000);
  const hours = Math.floor(minutes / 60);
  const duration = hours > 0
    ? t('time.hoursMinutesShort', { hours, minutes: minutes % 60 })
    : t('time.minutesShort', { minutes });
  return t('time.elapsed', { duration });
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
export function ActivityCard({ activities, fallbackCustomStatus }: ActivityCardProps) {
  useEmojiShortcodeNames();
  const { t } = useTranslation('common');
  const primary = getPrimaryActivity(activities);
  const [nowMs, setNowMs] = useState(() => Date.now());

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

  // Rich activity — emoji + app name + "+N" badge + live elapsed
  return (
    <>
      <div className="flex items-center gap-1 text-[11px] leading-[1.3] text-txt-secondary min-w-0">
        {emoji && <span className="shrink-0 text-[10px]" aria-hidden="true">{emoji}</span>}
        <span className="truncate">{primary.name}</span>
        {extraCount > 0 && (
          <span className="shrink-0 text-[10px] text-txt-tertiary font-medium">+{extraCount}</span>
        )}
      </div>
      {primary.timestamps?.start !== undefined && (
        <div className="text-[10px] leading-[1.3] text-txt-tertiary tabular-nums">
          {formatElapsed(primary.timestamps.start, nowMs, t)}
        </div>
      )}
    </>
  );
}

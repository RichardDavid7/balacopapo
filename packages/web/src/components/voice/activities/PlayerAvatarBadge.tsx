import type { ReactNode } from 'react';
import { Avatar } from '../../ui/Avatar';
import { useAuthStore } from '../../../stores/authStore';
import { useSpaceStore } from '../../../stores/spaceStore';

/**
 * Look up a user's avatar URL from authStore or spaceStore (members & DMs).
 */
export function useUserAvatar(userId: string | null | undefined): string | null {
  const me = useAuthStore((s) => s.user);
  const members = useSpaceStore((s) => s.members);
  const dmChannels = useSpaceStore((s) => s.dmChannels);

  if (!userId || userId === 'bot' || userId === 'local') {
    if (userId === 'local' && me) return me.avatar ?? null;
    return null;
  }
  if (me && me.id === userId) return me.avatar ?? null;

  for (const m of members) {
    if (m.userId === userId || m.user?.id === userId) {
      return m.user?.avatar ?? null;
    }
  }
  for (const dm of dmChannels) {
    if (!Array.isArray(dm?.members)) continue;
    for (const u of dm.members) {
      if (u.id === userId) return u.avatar ?? null;
    }
  }
  return null;
}

interface PlayerAvatarCardProps {
  userId?: string | null;
  name: string;
  isBot?: boolean;
  active?: boolean;
  /** Optional left/right badge showing what role/piece/color the player is */
  roleBadge?: ReactNode;
  /** Optional subtitle (e.g. "5 cartas", "12 peças", "Desenhista") */
  subtitle?: ReactNode;
  /** Optional right-side stat (e.g. score) */
  trailing?: ReactNode;
  /** Visual accent when active */
  accentClass?: string;
  className?: string;
}

export function PlayerAvatarCard({
  userId,
  name,
  isBot = false,
  active = false,
  roleBadge,
  subtitle,
  trailing,
  accentClass = 'border-accent-primary/60 bg-accent-primary/15 shadow-[0_0_12px_rgba(99,102,241,0.18)]',
  className = '',
}: PlayerAvatarCardProps) {
  const avatarSrc = useUserAvatar(isBot ? null : userId);

  return (
    <div
      className={`flex items-center gap-2.5 px-3 py-2 rounded-xl border transition-all min-w-0 ${
        active
          ? accentClass
          : 'border-white/[0.08] bg-surface-base/60 opacity-85'
      } ${className}`}
    >
      <div className="relative shrink-0">
        {isBot ? (
          <div className="w-8 h-8 rounded-full bg-surface-elevated border border-white/[0.1] flex items-center justify-center text-base">
            {/* i18n-check: allow-literal bot icon */}
            🤖
          </div>
        ) : (
          <Avatar src={avatarSrc} name={name} size={32} />
        )}
        {roleBadge && (
          <div className="absolute -bottom-1 -right-1 flex items-center justify-center">
            {roleBadge}
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-txt-primary truncate">{name}</div>
        {subtitle && (
          <div className="text-[10px] text-txt-tertiary truncate">{subtitle}</div>
        )}
      </div>
      {trailing && <div className="shrink-0">{trailing}</div>}
    </div>
  );
}

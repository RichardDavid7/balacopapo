import type { Channel, MemberWithUser } from '@backspace/shared';

/**
 * Filter a space's member list to members who can view the active channel
 * (`VIEW_CHANNEL`, Discord-style).
 *
 * Returns the full roster when `channel` is undefined or when
 * `channel.visibleMemberIds == null` (public channel where every member has
 * access, or a server response that predates channel-sensitive member lists).
 */
export function filterMembersForActiveChannel(
  members: readonly MemberWithUser[],
  channel: Channel | undefined,
  ownerId?: string,
): MemberWithUser[] {
  if (!channel || channel.visibleMemberIds == null) {
    return members as MemberWithUser[];
  }
  const allowed = new Set(channel.visibleMemberIds);
  return members.filter(
    (m) =>
      m.userId === ownerId
      || allowed.has(m.userId)
      || (channel.everyoneCanView === true && (!m.roles || m.roles.length === 0)),
  );
}

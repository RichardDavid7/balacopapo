import { splitMentions } from '@backspace/shared/src/mentions';
import { useSpaceStore } from '../stores/spaceStore';
import { useAuthStore } from '../stores/authStore';

/**
 * The client's readers of mention tokens in message content.
 *
 * The scan itself is `splitMentions` in `@backspace/shared/src/mentions`, the
 * one the server also uses to gate and stamp mass mentions: user tokens
 * (`<@id>`), role tokens (`<@&id>`) and `@everyone` / `@here`, each a mention
 * only outside code (fenced blocks and inline code spans stay text). Every
 * client reader goes through it, so the rendered message
 * (`MarkdownRenderer`), the reply preview (`InlineMessageText`), the mention
 * highlight (`Message`), the composer's labels (`composerMentions`) and the
 * alert rule (`notificationFilters`) agree on which tokens are mentions. The
 * server's relay rewrite of user tokens
 * (`server/src/utils/federationMentions.ts`) uses the same user-token
 * expression.
 */
export { splitMentions, type MentionPart } from '@backspace/shared/src/mentions';

/** Whether `content` mentions any of `userIds` with a `<@id>` token outside code. */
export function contentMentionsAny(content: string, userIds: ReadonlySet<string>): boolean {
  return splitMentions(content).some((part) => part.kind === 'user' && userIds.has(part.userId));
}

/**
 * Resolve wire mention tokens (`<@userId>` and `<@&roleId>`) into human-readable
 * `@Name` labels for plain-text surfaces such as OS notifications and sidebar previews.
 */
export function resolveMentionsToPlainText(content: string, channelId?: string): string {
  if (!content || !content.includes('<@')) return content;
  const spaceState = useSpaceStore.getState();
  const me = useAuthStore.getState().user;
  const spaceId = channelId ? spaceState.channelToSpaceMap.get(channelId) : undefined;

  const findUserName = (userId: string): string | null => {
    if (me && me.id === userId) return me.displayName || me.username;
    for (const m of spaceState.members ?? []) {
      if (m.userId === userId || m.user?.id === userId) {
        return m.user?.displayName || m.user?.username || null;
      }
    }
    for (const dm of spaceState.dmChannels ?? []) {
      if (!Array.isArray(dm?.members)) continue;
      for (const u of dm.members) {
        if (u.id === userId) return u.displayName || u.username;
      }
    }
    return null;
  };

  const findRoleName = (roleId: string): string | null => {
    const roles = spaceState.roles ?? [];
    const exact = roles.find((r) => r.id === roleId && (!spaceId || r.spaceId === spaceId));
    if (exact) return exact.name;
    const anyRole = roles.find((r) => r.id === roleId);
    return anyRole?.name ?? null;
  };

  return splitMentions(content)
    .map((part) => {
      if (part.kind === 'text') return part.text;
      if (part.kind === 'everyone') return part.token;
      if (part.kind === 'user') {
        const name = findUserName(part.userId);
        return name ? `@${name}` : '@user';
      }
      if (part.kind === 'role') {
        const name = findRoleName(part.roleId);
        return name ? `@${name}` : '@role';
      }
      return '';
    })
    .join('');
}

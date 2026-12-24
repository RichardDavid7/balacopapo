import { useCallback, useMemo, useState, type RefObject, type ChangeEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useComposerStore } from '../../stores/composerStore';
import { useSpaceStore } from '../../stores/spaceStore';
import { hasPermissionBit, PermissionBits } from '../../utils/permissions';
import {
  filterMentionCandidates,
  useChannelMentionCandidates,
  useChannelUserResolver,
} from '../../utils/channelUser';
import { spaceMemberName } from '../../utils/identity';
import { composerMentions, mentionInsertion, type ComposerMentions } from './composerMentions';
import type { MentionCandidate } from './MentionPopover';

interface MentionState {
  query: string;
  /** Draft offset of the typed `@`. */
  startIndex: number;
  selectedIndex: number;
}

interface Options {
  channelId: string;
  draftText: string;
  textareaRef: RefObject<HTMLTextAreaElement>;
}

/**
 * The composer's mention handling: the picker's state and keys, and the map
 * between the stored draft (wire `<@id>` and `<@&id>` tokens) and the text the
 * textarea shows (`@name`). The draft stays in wire form; every other composer feature
 * works on it and converts textarea offsets with `mentionModel`.
 */
export function useMentionComposer({ channelId, draftText, textareaRef }: Options) {
  const { t } = useTranslation(['chat']);
  const [mentionState, setMentionState] = useState<MentionState | null>(null);
  const setDraft = useComposerStore((s) => s.setDraft);
  const mentionCandidates = useChannelMentionCandidates(channelId);
  const resolveUser = useChannelUserResolver(channelId);
  const spaceId = useSpaceStore((s) => s.channelToSpaceMap.get(channelId));
  const roles = useSpaceStore((s) => s.roles);
  const channelPerms = useSpaceStore((s) => s.channelPermissions.get(channelId));
  const canMentionAnyRole = hasPermissionBit(channelPerms, PermissionBits.MENTION_EVERYONE);

  const modelFor = useCallback(
    (value: string): ComposerMentions =>
      composerMentions(
        value,
        (userId) => {
          const found = resolveUser(userId);
          return found ? spaceMemberName(found.member, found.user) : null;
        },
        (roleId) => {
          const role = spaceId === undefined ? undefined : roles.find((r) => r.id === roleId && r.spaceId === spaceId);
          return role ? role.name.replace(/^@/, '') : null;
        },
      ),
    [resolveUser, spaceId, roles],
  );
  const mentionModel = useMemo(() => modelFor(draftText), [modelFor, draftText]);

  // Flat ordered candidates: Members -> Mentionable Roles -> @everyone / @here
  const mentionMatches = useMemo<MentionCandidate[]>(() => {
    if (!mentionState) return [];
    const q = mentionState.query.trim().toLowerCase();
    const out: MentionCandidate[] = [];

    const matchedUsers = filterMentionCandidates(mentionCandidates, mentionState.query);
    for (const u of matchedUsers) {
      out.push({ kind: 'user', key: `user:${u.userId}`, user: u });
    }

    if (spaceId) {
      const matchedRoles = roles
        .filter((r) => r.spaceId === spaceId && !r.isEveryone && r.id !== spaceId && (r.mentionable || canMentionAnyRole))
        .filter((r) => !q || r.name.toLowerCase().includes(q))
        .sort((a, b) => b.position - a.position)
        .slice(0, 8);
      for (const r of matchedRoles) {
        out.push({
          kind: 'role',
          key: `role:${r.id}`,
          roleId: r.id,
          name: r.name.replace(/^@/, ''),
          color: r.color ?? null,
        });
      }

      if (canMentionAnyRole) {
        if (!q || 'everyone'.includes(q) || 'todos'.includes(q)) {
          out.push({
            kind: 'mass',
            key: 'mass:everyone',
            token: '@everyone',
            label: '@everyone',
            description: t('chat:mentions.everyoneDescription'),
          });
        }
        if (!q || 'here'.includes(q) || 'aqui'.includes(q)) {
          out.push({
            kind: 'mass',
            key: 'mass:here',
            token: '@here',
            label: '@here',
            description: t('chat:mentions.hereDescription'),
          });
        }
      }
    }

    return out;
  }, [mentionState, mentionCandidates, spaceId, roles, canMentionAnyRole, t]);

  const selectMention = useCallback(
    (candidate: MentionCandidate) => {
      if (!mentionState) return;
      const textarea = textareaRef.current;
      const cursorPos = textarea ? mentionModel.toWire(textarea.selectionStart, true) : draftText.length;
      const before = draftText.slice(0, mentionState.startIndex);
      const after = draftText.slice(cursorPos);
      const insertion = candidate.kind === 'user'
        ? mentionInsertion(candidate.user.userId)
        : candidate.kind === 'role'
          ? mentionInsertion(`&${candidate.roleId}`)
          : `${candidate.token} `;
      const newContent = before + insertion + after;
      setDraft(channelId, newContent);
      setMentionState(null);

      // Restore cursor position after React re-renders
      const newCursorPos = modelFor(newContent).toDisplay(before.length + insertion.length);
      requestAnimationFrame(() => {
        if (textarea) {
          textarea.focus();
          textarea.selectionStart = newCursorPos;
          textarea.selectionEnd = newCursorPos;
        }
      });
    },
    [mentionState, draftText, setDraft, channelId, mentionModel, modelFor, textareaRef],
  );

  const handleMentionKey = (e: KeyboardEvent): boolean => {
    // Mention popover keyboard navigation
    if (mentionState && mentionMatches.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionState((prev) =>
          prev ? { ...prev, selectedIndex: Math.min(prev.selectedIndex + 1, mentionMatches.length - 1) } : null,
        );
        return true;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionState((prev) =>
          prev ? { ...prev, selectedIndex: Math.max(prev.selectedIndex - 1, 0) } : null,
        );
        return true;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const selected = mentionMatches[mentionState.selectedIndex];
        if (selected) selectMention(selected);
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMentionState(null);
        return true;
      }
    }

    return false;
  };

  /** The textarea changed: store the draft it now means and open or close the picker. */
  const updateMention = (e: ChangeEvent<HTMLTextAreaElement>): void => {
    const { value, wireCursor } = mentionModel.update(e.target.value, e.target.selectionStart);
    const shown = modelFor(value);
    // When the edit touched a mention, the whole token went and the shown text
    // is not what the textarea holds. React then writes the new text and the
    // browser puts the caret at the end; put it back at the edit. An ordinary
    // edit leaves the caret alone, so the keyboard's own state is not reset,
    // and a running IME composition is never interrupted.
    if (shown.text !== e.target.value && !(e.nativeEvent as InputEvent).isComposing) {
      const caret = shown.toDisplay(wireCursor);
      requestAnimationFrame(() => textareaRef.current?.setSelectionRange(caret, caret));
    }
    setDraft(channelId, value);

    // Detect @mention trigger
    const textBeforeCursor = value.slice(0, wireCursor);
    const mentionMatch = textBeforeCursor.match(/@([^\s<]*)$/);

    if (mentionMatch) {
      const atIndex = wireCursor - mentionMatch[0].length;
      // Only trigger at word boundary: start of input, after space, or after newline
      const charBefore = atIndex > 0 ? value[atIndex - 1] : undefined;
      if (charBefore === undefined || charBefore === ' ' || charBefore === '\n') {
        setMentionState({
          query: mentionMatch[1] ?? '',
          startIndex: atIndex,
          selectedIndex: 0,
        });
      } else {
        setMentionState(null);
      }
    } else {
      setMentionState(null);
    }
  };

  return { mentionState, setMentionState, mentionMatches, mentionModel, modelFor, selectMention, handleMentionKey, updateMention };
}

import { create } from 'zustand';
import type { MemberWithUser } from '@backspace/shared';
import { getApiForOrigin, useSpaceStore } from '../../../stores/spaceStore';
import { applySpaceMemberUpdate } from '../../../stores/spaceMemberUpdates';
import { useVoiceStore } from '../../../stores/voiceStore';
import { useUIStore } from '../../../stores/uiStore';
import { describeError } from '../../../i18n/errors';

export interface MemberTarget {
  origin: string;
  spaceId: string;
  userId: string;
}
const useRoleWrites = create<{ pending: ReadonlySet<string> }>(() => ({ pending: new Set() }));
const targetKey = (target: MemberTarget) => JSON.stringify([target.origin, target.spaceId, target.userId]);

export function getCurrentMember(target: MemberTarget): MemberWithUser | undefined {
  const state = useSpaceStore.getState();
  if (state.currentSpaceId !== target.spaceId) return undefined;
  if (!state.spaces.some(s => s.id === target.spaceId && s._instanceOrigin === target.origin)) return undefined;
  return state.members.find(m => m.userId === target.userId);
}

export function isRoleWritePending(target: MemberTarget): boolean {
  return useRoleWrites.getState().pending.has(targetKey(target));
}

export function subscribeMemberRoles(listener: () => void): () => void {
  const stopMembers = useSpaceStore.subscribe(listener);
  const stopWrites = useRoleWrites.subscribe(listener);
  return () => { stopMembers(); stopWrites(); };
}

export function subscribeMemberVoiceState(listener: () => void): () => void {
  const stopMembers = useSpaceStore.subscribe(listener);
  const stopVoice = useVoiceStore.subscribe(listener);
  const stopWrites = useRoleWrites.subscribe(listener);
  return () => { stopMembers(); stopVoice(); stopWrites(); };
}

function syncMemberExtendedFields(origin: string, updated: MemberWithUser): void {
  applySpaceMemberUpdate(origin, updated);
  const state = useSpaceStore.getState();
  const space = state.spaces.find(s => s.id === updated.spaceId && s._instanceOrigin === origin);
  if (!space || state.currentSpaceId !== updated.spaceId) return;
  useSpaceStore.setState({
    members: state.members.map(existing =>
      existing.spaceId === updated.spaceId && existing.userId === updated.userId
        ? {
            ...existing,
            roleExpirations: updated.roleExpirations,
            spaceMuted: updated.spaceMuted,
            spaceDeafened: updated.spaceDeafened,
          }
        : existing,
    ),
  });
}

export async function changeMemberRole(target: MemberTarget, roleId: string, checked: boolean): Promise<void> {
  if (isRoleWritePending(target)) return; // Same lock as the menu's disabled state.
  const member = getCurrentMember(target);
  if (!member) return; // The menu has been invalidated by leaving this space/member.
  const roleIds = (member.roles ?? []).filter(r => r.id !== target.spaceId && r.id !== roleId).map(r => r.id);
  if (checked) roleIds.push(roleId);
  const key = targetKey(target);
  useRoleWrites.setState({ pending: new Set([...useRoleWrites.getState().pending, key]) });
  try {
    const updated = await getApiForOrigin(target.origin).spaces.updateMember(target.spaceId, target.userId, { roleIds });
    // Checkboxes change only once the server has accepted the assignment.
    syncMemberExtendedFields(target.origin, updated);
  } catch (error) {
    useUIStore.getState().addToast(describeError(error), 'warning');
  } finally {
    const pending = new Set(useRoleWrites.getState().pending);
    pending.delete(key);
    useRoleWrites.setState({ pending });
  }
}

export async function assignTemporaryMemberRole(
  target: MemberTarget,
  roleId: string,
  durationMs: number | null,
): Promise<void> {
  if (isRoleWritePending(target)) return;
  const member = getCurrentMember(target);
  if (!member) return;
  const currentIds = (member.roles ?? []).filter(r => r.id !== target.spaceId).map(r => r.id);
  const roleIds = currentIds.includes(roleId) ? currentIds : [...currentIds, roleId];
  const roleExpirations: Record<string, number | null> = {
    [roleId]: durationMs !== null ? Date.now() + durationMs : null,
  };
  const key = targetKey(target);
  useRoleWrites.setState({ pending: new Set([...useRoleWrites.getState().pending, key]) });
  try {
    const updated = await getApiForOrigin(target.origin).spaces.updateMember(target.spaceId, target.userId, {
      roleIds,
      roleExpirations,
    });
    syncMemberExtendedFields(target.origin, updated);
  } catch (error) {
    useUIStore.getState().addToast(describeError(error), 'warning');
  } finally {
    const pending = new Set(useRoleWrites.getState().pending);
    pending.delete(key);
    useRoleWrites.setState({ pending });
  }
}

export async function toggleMemberSpaceVoiceRestriction(
  target: MemberTarget,
  kind: 'mute' | 'deafen',
  active: boolean,
): Promise<void> {
  if (isRoleWritePending(target)) return;
  const member = getCurrentMember(target);
  if (!member) return;
  const key = targetKey(target);
  useRoleWrites.setState({ pending: new Set([...useRoleWrites.getState().pending, key]) });
  try {
    const payload = kind === 'mute' ? { spaceMuted: active } : { spaceDeafened: active };
    const updated = await getApiForOrigin(target.origin).spaces.updateMember(target.spaceId, target.userId, payload);
    syncMemberExtendedFields(target.origin, updated);
    const voiceState = useVoiceStore.getState();
    if (kind === 'mute') {
      voiceState.setSpaceMutedUser(target.spaceId, target.userId, Boolean(updated.spaceMuted));
    } else {
      voiceState.setSpaceDeafenedUser(target.spaceId, target.userId, Boolean(updated.spaceDeafened));
    }
  } catch (error) {
    useUIStore.getState().addToast(describeError(error), 'warning');
  } finally {
    const pending = new Set(useRoleWrites.getState().pending);
    pending.delete(key);
    useRoleWrites.setState({ pending });
  }
}

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../ui/Avatar';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { useSpaceStore, getApiForOrigin } from '../../../stores/spaceStore';
import { applySpaceMemberUpdate } from '../../../stores/spaceMemberUpdates';
import { useVoiceStore } from '../../../stores/voiceStore';
import { parseFederatedUsername, isFederationGlobeApplicable, userDisplayName } from '../../../utils/identity';
import { useSpaceOrigin } from '../../../hooks/useSpaceOrigin';
import { useCanonicalUserView } from '../../../utils/userViewLookup';
import { hasPermissionBit, PermissionBits, stringToPermissions } from '../../../utils/permissions';
import {
  myUserIdInSpace,
  viewerCanActOn,
  viewerCanEditMemberRoles,
  viewerCanManageRoleAt,
  viewerHoldsEveryBit,
  useViewerHeldPermissions,
} from '../../../utils/roleHierarchy';
import { useFormatters } from '../../../i18n/formatters';
import { LOCK_ICON } from '../../ui/LockNote';
import { describeError } from '../../../i18n/errors';
import type { MemberWithUser, Role } from '@backspace/shared';

/** Why a role checkbox is locked: the role ranks too high, or it carries bits the viewer lacks. */
type RoleLock = 'rank' | 'bits';

const TEMP_DURATION_OPTIONS: ReadonlyArray<{ key: string; ms: number | null; fallback: string }> = [
  { key: 'spaces:settings.members.tempRole.permanent', ms: null, fallback: 'Permanent' },
  { key: 'spaces:settings.members.tempRole.5m', ms: 5 * 60_000, fallback: '5m' },
  { key: 'spaces:settings.members.tempRole.15m', ms: 15 * 60_000, fallback: '15m' },
  { key: 'spaces:settings.members.tempRole.1h', ms: 60 * 60_000, fallback: '1h' },
  { key: 'spaces:settings.members.tempRole.6h', ms: 6 * 60 * 60_000, fallback: '6h' },
  { key: 'spaces:settings.members.tempRole.24h', ms: 24 * 60 * 60_000, fallback: '24h' },
  { key: 'spaces:settings.members.tempRole.3d', ms: 3 * 86_400_000, fallback: '3d' },
  { key: 'spaces:settings.members.tempRole.7d', ms: 7 * 86_400_000, fallback: '7d' },
  { key: 'spaces:settings.members.tempRole.15d', ms: 15 * 86_400_000, fallback: '15d' },
  { key: 'spaces:settings.members.tempRole.30d', ms: 30 * 86_400_000, fallback: '30d' },
];

function formatRemainingDuration(expiresAt: number, now: number): string {
  const diffMs = Math.max(0, expiresAt - now);
  const totalMinutes = Math.max(1, Math.ceil(diffMs / 60_000));
  if (totalMinutes < 60) return `${totalMinutes}m`;
  const totalHours = Math.ceil(diffMs / 3_600_000);
  if (totalHours < 24) return `${totalHours}h`;
  const totalDays = Math.ceil(diffMs / 86_400_000);
  return `${totalDays}d`;
}

function MembersPanelRow({
  member,
  spaceId,
  ownerId,
  isExpanded,
  expandable,
  canAct,
  canMuteMembers,
  canDeafenMembers,
  canKick,
  canBan,
  isSelf,
  isSpaceMuted,
  isSpaceDeafened,
  voiceModBusy,
  assignableRoles,
  manageableRoleIds,
  memberRoleIds,
  savedRoleIds,
  heldPermissions,
  hasPendingChanges,
  onToggleExpand,
  onRoleToggle,
  onAssignRoleWithDuration,
  onSaveRoles,
  onCancelRoleChange,
  onToggleSpaceMute,
  onToggleSpaceDeafen,
  onPendingAction,
}: {
  member: MemberWithUser;
  spaceId: string;
  ownerId: string | undefined;
  isExpanded: boolean;
  expandable: boolean;
  canAct: boolean;
  canMuteMembers: boolean;
  canDeafenMembers: boolean;
  canKick: boolean;
  canBan: boolean;
  isSelf: boolean;
  isSpaceMuted: boolean;
  isSpaceDeafened: boolean;
  voiceModBusy: boolean;
  assignableRoles: Role[];
  /** Roles the viewer may hand out or take back (below their own top role). */
  manageableRoleIds: Set<string>;
  memberRoleIds: Set<string>;
  /** The member's roles as the server has them; a role not among them is being given. */
  savedRoleIds: Set<string>;
  /** The viewer's bits in the space (held-bits rule); null when not loaded. */
  heldPermissions: bigint | null;
  hasPendingChanges: boolean;
  onToggleExpand: (userId: string) => void;
  onRoleToggle: (userId: string, roleId: string, currentRoleIds: Set<string>) => void;
  onAssignRoleWithDuration: (userId: string, roleId: string, durationMs: number | null) => Promise<void>;
  onSaveRoles: (userId: string) => void;
  onCancelRoleChange: (userId: string) => void;
  onToggleSpaceMute: (userId: string, nextMuted: boolean) => Promise<void>;
  onToggleSpaceDeafen: (userId: string, nextDeafened: boolean) => Promise<void>;
  onPendingAction: (action: { type: 'kick' | 'ban'; userId: string; displayName: string }) => void;
}) {
  const { t } = useTranslation(['spaces', 'common']);
  const f = useFormatters();
  const canonical = useCanonicalUserView(member.user, useSpaceOrigin(member.spaceId));
  const isOwner = member.userId === ownerId;
  const displayName = userDisplayName(canonical);

  const [rolePopoverOpen, setRolePopoverOpen] = useState(false);
  const [selectedDurationMs, setSelectedDurationMs] = useState<number | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!rolePopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setRolePopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [rolePopoverOpen]);

  // A role is locked when it ranks at or above the viewer (hierarchy), or when
  // giving it would hand out bits the viewer does not hold (held-bits rule).
  // Taking a role the member already has is governed by the hierarchy alone.
  const roleLocks = new Map<string, RoleLock>();
  for (const role of assignableRoles) {
    if (!manageableRoleIds.has(role.id)) roleLocks.set(role.id, 'rank');
    else if (!savedRoleIds.has(role.id) && !viewerHoldsEveryBit(heldPermissions, stringToPermissions(role.permissions))) {
      roleLocks.set(role.id, 'bits');
    }
  }
  const lockKinds = (['rank', 'bits'] as const).filter((kind) => [...roleLocks.values()].includes(kind));
  const lockReason: Record<RoleLock, string> = {
    rank: t('spaces:settings.members.rolesAboveYou'),
    bits: t('spaces:settings.members.rolesUnheld'),
  };

  const quickAssignableRoles = assignableRoles.filter((role) => !roleLocks.has(role.id));
  const now = Date.now();
  const canManageVoiceRow = !isSelf && !isOwner && canAct;

  return (
    <div>
      <div
        className={`flex items-center justify-between p-2 rounded transition-colors ${
          expandable ? 'cursor-pointer hover:bg-interactive-hover' : ''
        } ${isExpanded ? 'bg-interactive-hover' : ''}`}
        onClick={() => {
          if (expandable) onToggleExpand(member.userId);
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Avatar
            src={canonical.avatar}
            name={displayName}
            size={32}
            status={canonical.status}
            user={canonical}
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-sm font-medium truncate">
                {displayName}
                {isFederationGlobeApplicable(canonical) && (
                  <span className="ml-1 text-[10px] text-txt-tertiary opacity-60">@{parseFederatedUsername(canonical.username).domain}</span>
                )}
              </span>
              {isSpaceMuted && (
                <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-accent-rose/20 text-txt-danger font-medium">
                  {t('spaces:settings.members.voiceMutedBadge', 'Muted')}
                </span>
              )}
              {isSpaceDeafened && (
                <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-accent-rose/20 text-txt-danger font-medium">
                  {t('spaces:settings.members.voiceDeafenedBadge', 'Deafened')}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-wrap mt-0.5">
              {isOwner && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-rose/20 text-txt-danger font-medium">
                  {t('spaces:settings.members.owner')}
                </span>
              )}
              {member.roles?.filter((r) => r.id !== spaceId).map((r) => {
                const exp = member.roleExpirations?.[r.id];
                const hasTempExpiry = typeof exp === 'number' && exp > now;
                return (
                  <span
                    key={r.id}
                    className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-medium"
                    style={{ backgroundColor: `${r.color}20`, color: r.color }}
                    title={
                      hasTempExpiry
                        ? t('spaces:settings.members.tempRole.expiresAtTooltip', 'Expires {{date}}', {
                            date: f.formatDateTime(exp),
                          })
                        : undefined
                    }
                  >
                    <span>{r.name}</span>
                    {hasTempExpiry && (
                      <span className="inline-flex items-center gap-0.5 opacity-80">
                        <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} aria-hidden="true">
                          <circle cx="12" cy="12" r="9" />
                          <path strokeLinecap="round" strokeLinejoin="round" d="M12 7v5l3 2" />
                        </svg>
                        <span>{formatRemainingDuration(exp, now)}</span>
                      </span>
                    )}
                  </span>
                );
              })}
              {!isOwner && (!member.roles || member.roles.filter((r) => r.id !== spaceId).length === 0) && (
                <span className="text-[10px] text-txt-tertiary">{t('spaces:settings.members.noRoles')}</span>
              )}
              {expandable && quickAssignableRoles.length > 0 && (
                <div className="relative" ref={popoverRef} onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setRolePopoverOpen((prev) => !prev)}
                    className="text-[10px] px-1.5 py-0.5 rounded border border-white/10 text-txt-secondary hover:text-txt-primary hover:bg-white/[0.06] transition-colors"
                  >
                    {t('spaces:settings.members.addRoleButton', '+ Role')}
                  </button>
                  {rolePopoverOpen && (
                    <div className="absolute left-0 top-full mt-1 z-30 w-64 rounded-lg glass border border-white/10 p-2 shadow-xl space-y-2">
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-txt-tertiary mb-1">
                          {t('spaces:settings.members.tempRole.durationLabel', 'Duration')}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {TEMP_DURATION_OPTIONS.map((opt) => {
                            const active = selectedDurationMs === opt.ms;
                            return (
                              <button
                                key={opt.key}
                                type="button"
                                onClick={() => setSelectedDurationMs(opt.ms)}
                                className={`px-1.5 py-0.5 text-[10px] rounded transition-colors ${
                                  active
                                    ? 'bg-accent-primary text-white font-medium'
                                    : 'bg-white/[0.05] text-txt-secondary hover:bg-white/[0.1]'
                                }`}
                              >
                                {t(opt.key, opt.fallback)}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="h-px bg-white/[0.06]" />
                      <div className="max-h-40 overflow-y-auto scrollbar-thin space-y-0.5">
                        {quickAssignableRoles.map((role) => {
                          const alreadyAssigned = savedRoleIds.has(role.id);
                          return (
                            <button
                              key={role.id}
                              type="button"
                              onClick={async () => {
                                await onAssignRoleWithDuration(member.userId, role.id, selectedDurationMs);
                                setRolePopoverOpen(false);
                              }}
                              className="w-full text-left px-2 py-1 text-xs rounded flex items-center justify-between gap-2 hover:bg-white/[0.08] transition-colors"
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <span
                                  className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                                  style={{ backgroundColor: role.color || '#b9bbbe' }}
                                />
                                <span className="truncate font-medium" style={{ color: role.color !== '#9ca3af' ? role.color : undefined }}>
                                  {role.name}
                                </span>
                              </span>
                              {alreadyAssigned && (
                                <span className="text-[10px] text-txt-tertiary flex-shrink-0">
                                  {t('spaces:settings.members.tempRole.assigned', 'Assigned')}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          {canManageVoiceRow && canMuteMembers && (
            <button
              type="button"
              disabled={voiceModBusy}
              onClick={(e) => {
                e.stopPropagation();
                void onToggleSpaceMute(member.userId, !isSpaceMuted);
              }}
              title={
                isSpaceMuted
                  ? t('spaces:settings.members.unmuteMember', 'Remove server mute')
                  : t('spaces:settings.members.muteMember', 'Server mute')
              }
              aria-label={
                isSpaceMuted
                  ? t('spaces:settings.members.unmuteMember', 'Remove server mute')
                  : t('spaces:settings.members.muteMember', 'Server mute')
              }
              className={`p-1.5 rounded transition-colors disabled:opacity-50 ${
                isSpaceMuted
                  ? 'bg-accent-rose/20 text-txt-danger hover:bg-accent-rose/30'
                  : 'text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.06]'
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
                <line x1="3" y1="3" x2="21" y2="21" />
              </svg>
            </button>
          )}
          {canManageVoiceRow && canDeafenMembers && (
            <button
              type="button"
              disabled={voiceModBusy}
              onClick={(e) => {
                e.stopPropagation();
                void onToggleSpaceDeafen(member.userId, !isSpaceDeafened);
              }}
              title={
                isSpaceDeafened
                  ? t('spaces:settings.members.undeafenMember', 'Remove server deafen')
                  : t('spaces:settings.members.deafenMember', 'Server deafen')
              }
              aria-label={
                isSpaceDeafened
                  ? t('spaces:settings.members.undeafenMember', 'Remove server deafen')
                  : t('spaces:settings.members.deafenMember', 'Server deafen')
              }
              className={`p-1.5 rounded transition-colors disabled:opacity-50 ${
                isSpaceDeafened
                  ? 'bg-accent-rose/20 text-txt-danger hover:bg-accent-rose/30'
                  : 'text-txt-tertiary hover:text-txt-primary hover:bg-white/[0.06]'
              }`}
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M3 18v-6a9 9 0 0 1 18 0v6" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
                <line x1="3" y1="3" x2="21" y2="21" />
              </svg>
            </button>
          )}
          {canBan && !isSelf && !isOwner && (
            <button
              onClick={(e) => { e.stopPropagation(); onPendingAction({ type: 'ban', userId: member.userId, displayName }); }}
              className="px-2 py-1 text-xs text-txt-danger hover:bg-accent-rose/10 rounded transition-colors"
            >
              {t('spaces:settings.members.ban')}
            </button>
          )}
          {canKick && !isSelf && !isOwner && (
            <button
              onClick={(e) => { e.stopPropagation(); onPendingAction({ type: 'kick', userId: member.userId, displayName }); }}
              className="px-2 py-1 text-xs text-txt-danger hover:bg-accent-rose/10 rounded transition-colors"
            >
              {t('spaces:settings.members.kick')}
            </button>
          )}
          {expandable && (
            <svg
              className={`w-4 h-4 text-txt-tertiary transition-transform ${isExpanded ? 'rotate-90' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          )}
        </div>
      </div>

      {/* Role checkboxes — only shown when expanded */}
      {isExpanded && expandable && (
        <div className="mt-1 mb-1 ml-10 space-y-1">
          {assignableRoles.map((role) => {
            const lock = roleLocks.get(role.id);
            const manageable = lock === undefined;
            return (
              <label
                key={role.id}
                title={lock ? lockReason[lock] : undefined}
                className={`flex items-center gap-2 group/role ${manageable ? 'cursor-pointer' : 'cursor-default opacity-50'}`}
              >
                <input
                  type="checkbox"
                  checked={memberRoleIds.has(role.id)}
                  disabled={!manageable}
                  onChange={() => onRoleToggle(member.userId, role.id, memberRoleIds)}
                  className="w-3.5 h-3.5 rounded border-txt-tertiary accent-accent-primary"
                />
                <span
                  className="text-xs font-medium"
                  style={{ color: role.color !== '#9ca3af' ? role.color : undefined }}
                >
                  {role.name}
                </span>
              </label>
            );
          })}
          {lockKinds.length > 0 && (
            <div className="flex items-start gap-2 pt-1 text-[12px] leading-snug text-txt-tertiary">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="flex-shrink-0 mt-[2px]">
                <path d={LOCK_ICON} />
              </svg>
              <span>
                {lockKinds.map((kind) => <span key={kind} className="block">{lockReason[kind]}</span>)}
              </span>
            </div>
          )}
          {hasPendingChanges && (
            <div className="flex items-center gap-2 mt-1.5">
              <button
                onClick={() => onSaveRoles(member.userId)}
                className="px-2 py-0.5 text-xs bg-accent-primary hover:bg-accent-primary/80 text-white rounded transition-colors"
              >
                {t('common:actions.save')}
              </button>
              <button
                onClick={() => onCancelRoleChange(member.userId)}
                className="px-2 py-0.5 text-xs text-txt-tertiary hover:text-txt-secondary transition-colors"
              >
                {t('common:actions.cancel')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface MembersPanelProps {
  spaceId: string;
}

export function MembersPanel({ spaceId }: MembersPanelProps) {
  const { t } = useTranslation(['spaces', 'common']);
  const f = useFormatters();
  const spaces = useSpaceStore((s) => s.spaces);
  const members = useSpaceStore((s) => s.members);
  const roles = useSpaceStore((s) => s.roles);
  const loadSpaceDetail = useSpaceStore((s) => s.loadSpaceDetail);
  const setMembers = useSpaceStore((s) => s.setMembers);
  const spacePermissions = useSpaceStore((s) => s.spacePermissions);
  const heldPermissions = useViewerHeldPermissions(spaceId);

  const spaceMutedUserIds = useVoiceStore((s) => s.spaceMutedUserIds);
  const spaceDeafenedUserIds = useVoiceStore((s) => s.spaceDeafenedUserIds);
  const setSpaceMutedUser = useVoiceStore((s) => s.setSpaceMutedUser);
  const setSpaceDeafenedUser = useVoiceStore((s) => s.setSpaceDeafenedUser);

  const space = spaces.find((s) => s.id === spaceId);
  const spaceOrigin = space?._instanceOrigin ?? '';
  const spaceApi = getApiForOrigin(spaceOrigin);
  const myPerms = spacePermissions.get(spaceId);
  const canKick = hasPermissionBit(myPerms, PermissionBits.KICK_MEMBERS);
  const canBan = hasPermissionBit(myPerms, PermissionBits.BAN_MEMBERS);
  const canMuteMembers = hasPermissionBit(myPerms, PermissionBits.MUTE_MEMBERS);
  const canDeafenMembers = hasPermissionBit(myPerms, PermissionBits.DEAFEN_MEMBERS);

  const [pendingRoleChanges, setPendingRoleChanges] = useState<Map<string, Set<string>>>(new Map());
  const [expandedMemberId, setExpandedMemberId] = useState<string | null>(null);
  const [voiceModBusyIds, setVoiceModBusyIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [pendingAction, setPendingAction] = useState<{ type: 'kick' | 'ban'; userId: string; displayName: string } | null>(null);

  // Assignable roles: exclude @everyone (where role.id === spaceId)
  const assignableRoles = roles.filter((r) => r.id !== spaceId);

  if (!space) return null;

  // Role hierarchy (permissions.md): the viewer moderates members ranked below
  // them and hands out roles below their own top role. Ids are the viewer's
  // and the members' ids on the space's instance.
  const myUserId = myUserIdInSpace(space);
  const manageableRoleIds = new Set(
    assignableRoles.filter((r) => viewerCanManageRoleAt(space, members, r.position)).map((r) => r.id),
  );

  const getMemberRoleIds = (member: MemberWithUser): Set<string> => {
    const pending = pendingRoleChanges.get(member.userId);
    if (pending) return pending;
    return new Set(member.roles?.map((r) => r.id) ?? []);
  };

  const syncUpdatedMember = (updated: MemberWithUser) => {
    applySpaceMemberUpdate(spaceOrigin, updated);
    setMembers(
      useSpaceStore.getState().members.map((m) =>
        m.userId === updated.userId
          ? {
              ...m,
              roles: updated.roles,
              roleExpirations: updated.roleExpirations,
              spaceMuted: updated.spaceMuted,
              spaceDeafened: updated.spaceDeafened,
            }
          : m,
      ),
    );
  };

  const handleRoleToggle = (userId: string, roleId: string, currentRoleIds: Set<string>) => {
    const updated = new Set(currentRoleIds);
    if (updated.has(roleId)) {
      updated.delete(roleId);
    } else {
      updated.add(roleId);
    }
    setPendingRoleChanges((prev) => new Map(prev).set(userId, updated));
  };

  const handleAssignRoleWithDuration = async (userId: string, roleId: string, durationMs: number | null) => {
    const member = members.find((m) => m.userId === userId);
    if (!member) return;
    const currentIds = (member.roles ?? []).filter((r) => r.id !== spaceId).map((r) => r.id);
    const nextRoleIds = currentIds.includes(roleId) ? currentIds : [...currentIds, roleId];
    const roleExpirations: Record<string, number | null> = {
      [roleId]: durationMs !== null ? Date.now() + durationMs : null,
    };
    try {
      setError('');
      const updated = await spaceApi.spaces.updateMember(spaceId, userId, {
        roleIds: nextRoleIds,
        roleExpirations,
      });
      syncUpdatedMember(updated);
    } catch (err) {
      setError(describeError(err));
    }
  };

  const handleSaveRoles = async (userId: string) => {
    const roleIds = pendingRoleChanges.get(userId);
    if (!roleIds) return;
    try {
      setError('');
      const updated = await spaceApi.spaces.updateMember(spaceId, userId, { roleIds: Array.from(roleIds) });
      // The row shows the saved roles at once; space_access_changed
      // refreshes the rest of the space for every member.
      syncUpdatedMember(updated);
      setPendingRoleChanges((prev) => {
        const next = new Map(prev);
        next.delete(userId);
        return next;
      });
      setExpandedMemberId(null);
    } catch (err) {
      setError(describeError(err));
    }
  };

  const handleCancelRoleChange = (userId: string) => {
    setPendingRoleChanges((prev) => {
      const next = new Map(prev);
      next.delete(userId);
      return next;
    });
  };

  const handleToggleSpaceMute = async (userId: string, nextMuted: boolean) => {
    setVoiceModBusyIds((prev) => new Set(prev).add(userId));
    try {
      setError('');
      const updated = await spaceApi.spaces.updateMember(spaceId, userId, { spaceMuted: nextMuted });
      syncUpdatedMember(updated);
      setSpaceMutedUser(spaceId, userId, Boolean(updated.spaceMuted));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setVoiceModBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  };

  const handleToggleSpaceDeafen = async (userId: string, nextDeafened: boolean) => {
    setVoiceModBusyIds((prev) => new Set(prev).add(userId));
    try {
      setError('');
      const updated = await spaceApi.spaces.updateMember(spaceId, userId, { spaceDeafened: nextDeafened });
      syncUpdatedMember(updated);
      setSpaceDeafenedUser(spaceId, userId, Boolean(updated.spaceDeafened));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setVoiceModBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  };

  const handleKick = async (userId: string) => {
    try {
      await spaceApi.spaces.removeMember(spaceId, userId);
      await loadSpaceDetail(spaceId);
    } catch (err) {
      setError(describeError(err));
    }
  };

  const handleBan = async (userId: string) => {
    try {
      await spaceApi.spaces.ban(spaceId, userId);
      await loadSpaceDetail(spaceId);
    } catch (err) {
      setError(describeError(err));
    }
  };

  return (
    <div className="space-y-4">
      <h2 className="text-lg font-semibold text-txt-primary mb-6">{t('common:labels.members')}</h2>
      {error && (
        <div className="p-2 bg-accent-rose/10 border border-accent-rose/30 rounded text-txt-danger text-sm">{error}</div>
      )}
      <p className="text-xs text-txt-tertiary">{t('spaces:settings.members.description')}</p>

      <div>
        <div className="text-[11px] font-semibold text-txt-tertiary uppercase tracking-wider mb-1.5">
          {t('spaces:settings.members.listHeading', { total: f.formatNumber(members.length) })}
        </div>
        <div className="rounded-lg bg-white/[0.02] p-2">
          <div className="space-y-0.5">
            {members.map((member) => {
              const voiceKey = `${spaceId}:${member.userId}`;
              const isSpaceMuted =
                member.spaceMuted !== undefined
                  ? member.spaceMuted || spaceMutedUserIds.has(voiceKey)
                  : spaceMutedUserIds.has(voiceKey);
              const isSpaceDeafened =
                member.spaceDeafened !== undefined
                  ? member.spaceDeafened || spaceDeafenedUserIds.has(voiceKey)
                  : spaceDeafenedUserIds.has(voiceKey);
              const canAct = viewerCanActOn(space, members, member);
              return (
                <MembersPanelRow
                  key={member.userId}
                  member={member}
                  spaceId={spaceId}
                  ownerId={space.ownerId}
                  isExpanded={expandedMemberId === member.userId}
                  expandable={viewerCanEditMemberRoles(space, members, roles, myPerms, member)}
                  canAct={canAct}
                  canMuteMembers={canMuteMembers}
                  canDeafenMembers={canDeafenMembers}
                  canKick={canKick && canAct}
                  canBan={canBan && canAct}
                  isSelf={member.userId === myUserId}
                  isSpaceMuted={isSpaceMuted}
                  isSpaceDeafened={isSpaceDeafened}
                  voiceModBusy={voiceModBusyIds.has(member.userId)}
                  assignableRoles={assignableRoles}
                  manageableRoleIds={manageableRoleIds}
                  memberRoleIds={getMemberRoleIds(member)}
                  savedRoleIds={new Set(member.roles?.map((r) => r.id) ?? [])}
                  heldPermissions={heldPermissions}
                  hasPendingChanges={pendingRoleChanges.has(member.userId)}
                  onToggleExpand={(uid) => setExpandedMemberId(expandedMemberId === uid ? null : uid)}
                  onRoleToggle={handleRoleToggle}
                  onAssignRoleWithDuration={handleAssignRoleWithDuration}
                  onSaveRoles={handleSaveRoles}
                  onCancelRoleChange={handleCancelRoleChange}
                  onToggleSpaceMute={handleToggleSpaceMute}
                  onToggleSpaceDeafen={handleToggleSpaceDeafen}
                  onPendingAction={setPendingAction}
                />
              );
            })}
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={pendingAction !== null}
        onClose={() => setPendingAction(null)}
        onConfirm={async () => {
          if (!pendingAction) return;
          if (pendingAction.type === 'kick') {
            await handleKick(pendingAction.userId);
          } else {
            await handleBan(pendingAction.userId);
          }
          setPendingAction(null);
        }}
        title={
          pendingAction?.type === 'ban'
            ? t('spaces:settings.members.confirm.banTitle', { name: pendingAction.displayName })
            : t('spaces:settings.members.confirm.kickTitle', { name: pendingAction?.displayName ?? '' })
        }
        description={
          pendingAction?.type === 'ban'
            ? t('spaces:settings.members.confirm.banDescription')
            : t('spaces:settings.members.confirm.kickDescription')
        }
        variant={pendingAction?.type === 'ban' ? 'danger' : 'warning'}
        confirmLabel={pendingAction?.type === 'ban' ? t('spaces:settings.members.ban') : t('spaces:settings.members.kick')}
      />
    </div>
  );
}

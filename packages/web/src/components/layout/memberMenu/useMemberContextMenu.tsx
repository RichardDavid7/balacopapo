import { useEffect, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import type { MemberWithUser, Role, User } from '@backspace/shared';
import { menuPositionFor, useContextMenuStore, type ContextMenuItem, type ContextMenuCheckbox } from '../../../stores/contextMenuStore';
import { getMyUserIdForOrigin, useSpaceStore, type TaggedSpace } from '../../../stores/spaceStore';
import { useVoiceStore } from '../../../stores/voiceStore';
import { useUIStore } from '../../../stores/uiStore';
import { PermissionBits, hasPermissionBit } from '../../../utils/permissions';
import { viewerCanActOn, viewerCanEditMemberRoles, viewerCanManageRoleAt } from '../../../utils/roleHierarchy';
import {
  assignTemporaryMemberRole,
  changeMemberRole,
  getCurrentMember,
  isRoleWritePending,
  subscribeMemberRoles,
  subscribeMemberVoiceState,
  toggleMemberSpaceVoiceRestriction,
  type MemberTarget,
} from './memberRoleActions';
import { friendshipMenuItems, runMemberAction, sendMemberMessage } from './memberSocialActions';
import { MemberNicknameDialog } from './MemberNicknameDialog';
import { MemberRemovalDialog } from './MemberRemovalDialog';
import { spaceMemberName, userDisplayName } from '../../../utils/identity';

type MemberDialog = {
  target: MemberTarget;
  nickname: string | null;
  /** The member's name in this space (nickname or account name). */
  name: string;
  /** The account name, shown when there is no nickname. */
  accountName: string;
  self: boolean;
  action: 'nickname' | 'kick' | 'ban';
};

const TEMP_ROLE_DURATION_PRESETS: ReadonlyArray<{ key: string; ms: number | null; fallback: string }> = [
  { key: 'spaces:members.tempRole.duration15m', ms: 15 * 60_000, fallback: '15 min' },
  { key: 'spaces:members.tempRole.duration1h', ms: 60 * 60_000, fallback: '1 h' },
  { key: 'spaces:members.tempRole.duration6h', ms: 6 * 60 * 60_000, fallback: '6 h' },
  { key: 'spaces:members.tempRole.duration24h', ms: 24 * 60 * 60_000, fallback: '24 h' },
  { key: 'spaces:members.tempRole.duration3d', ms: 3 * 86_400_000, fallback: '3 d' },
  { key: 'spaces:members.tempRole.duration7d', ms: 7 * 86_400_000, fallback: '7 d' },
  { key: 'spaces:members.tempRole.duration15d', ms: 15 * 86_400_000, fallback: '15 d' },
  { key: 'spaces:members.tempRole.duration30d', ms: 30 * 86_400_000, fallback: '30 d' },
  { key: 'spaces:members.tempRole.permanent', ms: null, fallback: 'Permanent' },
];

function getManageableRoles(target: MemberTarget): Role[] {
  const { spaces, members, roles } = useSpaceStore.getState();
  const space = spaces.find((item) => item.id === target.spaceId);
  // Mirror the upstream hierarchy gate; the server still authorizes every write.
  return roles
    .filter(r => r.spaceId === target.spaceId && r.id !== target.spaceId && space && viewerCanManageRoleAt(space, members, r.position))
    .sort((a, b) => b.position - a.position);
}

function roleMenuItems(target: MemberTarget): ContextMenuCheckbox[] {
  return getManageableRoles(target).map(role => ({
    type: 'checkbox', key: role.id, label: role.name,
    subscribe: subscribeMemberRoles,
    getChecked: () => !!getCurrentMember(target)?.roles?.some(r => r.id === role.id),
    getDisabled: () => isRoleWritePending(target) || !getCurrentMember(target),
    onChange: checked => { void changeMemberRole(target, role.id, checked); },
  }));
}

function TempRoleSubmenuContent({
  target,
  roles,
  close,
}: {
  target: MemberTarget;
  roles: Role[];
  close: () => void;
}) {
  const { t } = useTranslation(['spaces', 'common']);
  const [selectedRole, setSelectedRole] = useState<Role | null>(null);

  if (selectedRole) {
    return (
      <div className="px-1.5 py-0.5 min-w-[170px]">
        <button
          type="button"
          className="w-full text-left px-2 py-1 text-xs text-txt-tertiary hover:text-txt-primary flex items-center gap-1 rounded-sm"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedRole(null);
          }}
        >
          <span>{'\u2039'}</span>
          <span className="truncate font-medium" style={{ color: selectedRole.color || undefined }}>
            {selectedRole.name}
          </span>
        </button>
        <div className="h-px bg-white/[0.06] my-1" />
        <div className="space-y-0.5">
          {TEMP_ROLE_DURATION_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              role="menuitem"
              className="w-full text-left px-2 py-1.5 text-sm rounded-sm text-txt-secondary hover:bg-accent-primary hover:text-white outline-none focus-visible:bg-accent-primary focus-visible:text-white"
              onClick={(e) => {
                e.stopPropagation();
                void assignTemporaryMemberRole(target, selectedRole.id, preset.ms);
                close();
              }}
            >
              {t(preset.key, preset.fallback)}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="px-1.5 py-0.5 min-w-[170px] space-y-0.5">
      {roles.map((role) => (
        <button
          key={role.id}
          type="button"
          role="menuitem"
          aria-haspopup="menu"
          className="w-full text-left px-2 py-1.5 text-sm rounded-sm flex items-center gap-2 text-txt-secondary hover:bg-accent-primary hover:text-white outline-none focus-visible:bg-accent-primary focus-visible:text-white"
          onClick={(e) => {
            e.stopPropagation();
            setSelectedRole(role);
          }}
        >
          <span
            className="w-2.5 h-2.5 rounded-full flex-shrink-0"
            style={{ backgroundColor: role.color || '#b9bbbe' }}
          />
          <span className="flex-1 truncate">{role.name}</span>
          <span className="text-txt-tertiary text-xs ml-auto">{'\u203A'}</span>
        </button>
      ))}
    </div>
  );
}

function memberMenuPermissions(space: TaggedSpace, member: MemberWithUser) {
  const self = getMyUserIdForOrigin(space._instanceOrigin) === member.userId;
  const protectedMember = self || member.userId === space.ownerId;
  const { members, roles, spacePermissions } = useSpaceStore.getState();
  const permissions = spacePermissions.get(space.id);
  const canModerate = viewerCanActOn(space, members, member);
  const can = (bit: bigint) => hasPermissionBit(permissions, bit);
  return {
    self,
    // Another member's nickname: MANAGE_SPACE and a higher rank, as the server checks.
    nickname: self || (!protectedMember && canModerate && can(PermissionBits.MANAGE_SPACE)),
    roles: viewerCanEditMemberRoles(space, members, roles, permissions, member),
    spaceMute: !protectedMember && canModerate && can(PermissionBits.MUTE_MEMBERS),
    spaceDeafen: !protectedMember && canModerate && can(PermissionBits.DEAFEN_MEMBERS),
    kick: !protectedMember && canModerate && can(PermissionBits.KICK_MEMBERS),
    ban: !protectedMember && canModerate && can(PermissionBits.BAN_MEMBERS),
  };
}

export function useMemberContextMenu(space: TaggedSpace | undefined) {
  const { t } = useTranslation(['spaces', 'social', 'common']);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<MemberDialog | null>(null);
  const spaceId = space?.id;
  const origin = space?._instanceOrigin;

  useEffect(() => {
    setDialog(null);
    // A context menu cannot keep acting on members of a space we've left.
    return () => { useContextMenuStore.getState().close(); };
  }, [spaceId, origin]);

  const open = (event: MouseEvent | KeyboardEvent, member: MemberWithUser, canonical: User) => {
    event.preventDefault();
    event.stopPropagation();
    if (!space) return;
    useUIStore.getState().closeUserProfile();
    const anchor = event.currentTarget.getBoundingClientRect();
    const pointer = menuPositionFor(event);
    const target = { origin: space._instanceOrigin, spaceId: space.id, userId: member.userId };
    const allowed = memberMenuPermissions(space, member);
    const showDialog = (action: MemberDialog['action']) => setDialog({
      target, action, nickname: member.nickname, self: allowed.self,
      name: spaceMemberName(member, canonical), accountName: userDisplayName(canonical),
    });
    const user = member.user;
    const manageableRoles = getManageableRoles(target);
    const roles = roleMenuItems(target);
    const voiceKey = `${target.spaceId}:${target.userId}`;
    const items: ContextMenuItem[] = [
      {
        type: 'action', key: 'profile', label: t('spaces:members.menu.profile'), onClick: () => {
          useUIStore.getState().openUserProfile(canonical, target.origin, anchor, 'left', { spaceId: member.spaceId, userId: member.userId });
        }
      },
      {
        type: 'action', key: 'message', label: t('social:profile.sendMessage'), hidden: allowed.self,
        onClick: () => { void runMemberAction(() => sendMemberMessage(user, target.origin, navigate)); }
      },
      ...(allowed.self ? [] : friendshipMenuItems(user, target.origin, t)),
      { type: 'separator', key: 'member-separator' },
      {
        type: 'action', key: 'nickname', label: t('spaces:members.menu.nickname'), hidden: !allowed.nickname,
        onClick: () => showDialog('nickname')
      },
      {
        type: 'submenu', key: 'roles', label: t('spaces:members.menu.roles'),
        hidden: !allowed.roles || roles.length === 0,
        children: roles
      },
      {
        type: 'submenu', key: 'temp-roles', label: t('spaces:members.menu.tempRole', 'Temporary role'),
        hidden: !allowed.roles || manageableRoles.length === 0,
        children: [
          {
            type: 'custom',
            key: 'temp-roles-picker',
            render: (close) => (
              <TempRoleSubmenuContent target={target} roles={manageableRoles} close={close} />
            ),
          },
        ],
      },
      { type: 'separator', key: 'moderation-separator' },
      {
        type: 'checkbox', key: 'space-mute', label: t('spaces:members.menu.spaceMute', 'Server mute'),
        hidden: !allowed.spaceMute,
        subscribe: subscribeMemberVoiceState,
        getChecked: () => {
          const m = getCurrentMember(target);
          return useVoiceStore.getState().spaceMutedUserIds.has(voiceKey) || m?.spaceMuted === true;
        },
        getDisabled: () => isRoleWritePending(target) || !getCurrentMember(target),
        onChange: checked => { void toggleMemberSpaceVoiceRestriction(target, 'mute', checked); },
      },
      {
        type: 'checkbox', key: 'space-deafen', label: t('spaces:members.menu.spaceDeafen', 'Server deafen'),
        hidden: !allowed.spaceDeafen,
        subscribe: subscribeMemberVoiceState,
        getChecked: () => {
          const m = getCurrentMember(target);
          return useVoiceStore.getState().spaceDeafenedUserIds.has(voiceKey) || m?.spaceDeafened === true;
        },
        getDisabled: () => isRoleWritePending(target) || !getCurrentMember(target),
        onChange: checked => { void toggleMemberSpaceVoiceRestriction(target, 'deafen', checked); },
      },
      {
        type: 'action', key: 'kick', label: t('spaces:settings.members.kick'), danger: true,
        hidden: !allowed.kick, onClick: () => showDialog('kick')
      },
      {
        type: 'action', key: 'ban', label: t('spaces:settings.members.ban'), danger: true,
        hidden: !allowed.ban, onClick: () => showDialog('ban')
      },
    ];
    useContextMenuStore.getState().open(pointer, items);
  };

  let dialogs = null;
  if (dialog?.action === 'nickname') {
    dialogs = (
      <MemberNicknameDialog target={dialog.target} nickname={dialog.nickname} accountName={dialog.accountName}
        self={dialog.self} onClose={() => setDialog(null)} />
    );
  } else if (dialog) {
    dialogs = <MemberRemovalDialog target={dialog.target} action={dialog.action} name={dialog.name} onClose={() => setDialog(null)} />;
  }
  return { open, dialogs };
}

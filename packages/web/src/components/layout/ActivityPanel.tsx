import React, { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useSocialStore, type TaggedFriend } from '../../stores/socialStore';
import { useUIStore } from '../../stores/uiStore';
import { useContextMenuStore, type ContextMenuItem } from '../../stores/contextMenuStore';
import { useActivityStore, activitiesFor } from '../../stores/activityStore';
import { Avatar } from '../ui/Avatar';
import { ActivityCard, hasRichActivity, getActivityAccentClass } from '../ui/ActivityCard';
import type { Activity, User } from '@backspace/shared';
import { getPrimaryActivity } from '@backspace/shared/src/activities.js';
import { parseFederatedUsername, isFederationGlobeApplicable } from '../../utils/identity';
import { useCanonicalUserView } from '../../utils/userViewLookup';
import { friendshipMenuItems, runMemberAction, sendMemberMessage } from './memberMenu/memberSocialActions';

function ActivityFriendRow({
  friend,
  isOffline,
  activities,
  isRichActivity,
  accentClass,
  onClickFriend,
  onContextMenuFriend,
}: {
  friend: TaggedFriend;
  isOffline: boolean;
  activities: Activity[];
  isRichActivity: boolean;
  accentClass: string;
  onClickFriend: (e: React.MouseEvent, friend: TaggedFriend) => void;
  onContextMenuFriend: (e: React.MouseEvent, friend: TaggedFriend, canonical: User) => void;
}) {
  const canonical = useCanonicalUserView(friend as unknown as User, friend._instanceOrigin);
  const { baseName } = parseFederatedUsername(canonical.username);
  const friendDisplayName = canonical.displayName ?? baseName;

  const rowClass = isRichActivity
    ? `flex items-center gap-2.5 px-2.5 py-2 rounded-[10px] mb-1 cursor-pointer transition-colors glass-pill border-l-2 ${accentClass}`
    : 'flex items-center gap-2.5 px-2 py-1.5 rounded-[4px] hover:bg-interactive-hover cursor-pointer group transition-colors';

  return (
    <div
      data-context-menu
      onClick={(e) => onClickFriend(e, friend)}
      onContextMenu={(e) => onContextMenuFriend(e, friend, canonical)}
      className={rowClass}
    >
      <Avatar
        src={canonical.avatar}
        name={friendDisplayName}
        size={32}
        status={isOffline ? 'offline' : canonical.status}
        className={isOffline ? 'opacity-60' : undefined}
        userId={canonical.homeUserId ?? canonical.id}
        avatarColor={canonical.avatarColor}
      />
      <div className="flex-1 min-w-0">
        <span className={`text-[13.5px] leading-[1.2] font-medium truncate ${isOffline ? 'text-txt-tertiary' : 'text-txt-primary'}`}>{friendDisplayName}</span>
        {!isOffline && isFederationGlobeApplicable(canonical) && (
          <div className="text-[10px] leading-[1.3] text-txt-tertiary truncate opacity-60">@{parseFederatedUsername(canonical.username).domain}</div>
        )}
        {!isOffline && (
          <ActivityCard
            activities={activities}
            fallbackCustomStatus={canonical.customStatus}
            origin={friend._instanceOrigin}
          />
        )}
      </div>
    </div>
  );
}

export function ActivityPanel() {
  const { t } = useTranslation(['spaces', 'social', 'common']);
  const navigate = useNavigate();
  const friends = useSocialStore((s) => s.friends);
  const loadFriends = useSocialStore((s) => s.loadFriends);
  const memberListOpen = useUIStore((s) => s.memberListOpen);
  const openUserProfile = useUIStore((s) => s.openUserProfile);
  const userActivities = useActivityStore((s) => s.userActivities);

  useEffect(() => {
    loadFriends();
  }, [loadFriends]);

  const { activeFriends, onlineFriends, offlineFriends } = useMemo(() => {
    const active: TaggedFriend[] = [];
    const online: TaggedFriend[] = [];
    const offline: TaggedFriend[] = [];

    for (const f of friends) {
      if (f.status === 'offline') {
        offline.push(f);
        continue;
      }
      const activities = activitiesFor(userActivities, f, f._instanceOrigin);
      const primary = getPrimaryActivity(activities);
      // Active = has a non-custom activity (playing, listening, watching, streaming)
      if (primary && primary.type !== 'custom') {
        active.push(f);
      } else {
        online.push(f);
      }
    }

    return { activeFriends: active, onlineFriends: online, offlineFriends: offline };
  }, [friends, userActivities]);

  if (!memberListOpen) return null;

  const handleFriendClick = (e: React.MouseEvent, friend: TaggedFriend) => {
    e.stopPropagation();
    openUserProfile(
      {
        id: friend.id,
        username: friend.username,
        displayName: friend.displayName,
        avatar: friend.avatar,
        banner: friend.banner,
        accentColor: friend.accentColor,
        avatarColor: friend.avatarColor,
        bio: friend.bio,
        status: friend.status,
        customStatus: friend.customStatus,
        createdAt: friend.createdAt,
        homeUserId: friend.homeUserId,
        homeInstance: friend.homeInstance,
        isAdmin: false,
        replicatedInstances: [],
      },
      friend._instanceOrigin,
      e.currentTarget.getBoundingClientRect(),
      'left',
    );
  };

  const handleFriendContextMenu = (e: React.MouseEvent, friend: TaggedFriend, canonical: User) => {
    e.preventDefault();
    e.stopPropagation();
    const anchor = e.currentTarget.getBoundingClientRect();
    const socialItems = friendshipMenuItems(canonical, friend._instanceOrigin, t);
    const items: ContextMenuItem[] = [
      {
        key: 'profile',
        type: 'action',
        label: t('spaces:members.menu.profile'),
        onClick: () => {
          openUserProfile(canonical, friend._instanceOrigin, anchor, 'left');
        },
      },
      {
        key: 'send-message',
        type: 'action',
        label: t('social:profile.sendMessage'),
        onClick: () => {
          void runMemberAction(() => sendMemberMessage(canonical, friend._instanceOrigin, navigate));
        },
      },
      ...(socialItems.length > 0 ? [{ key: 'friend-sep', type: 'separator' as const }, ...socialItems] : []),
    ];
    useContextMenuStore.getState().open({ x: e.clientX, y: e.clientY }, items);
  };

  const renderFriend = (friend: TaggedFriend, isOffline = false) => {
    const activities = activitiesFor(userActivities, friend, friend._instanceOrigin);
    const isRichActivity = !isOffline && hasRichActivity(activities);
    const primary = getPrimaryActivity(activities);
    const accentClass = primary ? getActivityAccentClass(primary.type) : '';
    return (
      <ActivityFriendRow
        key={friend.id}
        friend={friend}
        isOffline={isOffline}
        activities={activities}
        isRichActivity={isRichActivity}
        accentClass={accentClass}
        onClickFriend={handleFriendClick}
        onContextMenuFriend={handleFriendContextMenu}
      />
    );
  };

  return (
    <div className="w-60 bg-surface-channel flex-shrink-0 overflow-y-auto select-none no-scrollbar hidden desktop:block border-l border-border-hard">
      <div className="p-3">
        <h3 className="text-[20px] font-bold text-txt-primary mb-4 px-2">{t('social:activity.title')}</h3>

        {activeFriends.length === 0 && onlineFriends.length === 0 && offlineFriends.length === 0 ? (
          <div className="text-center py-8">
            <div className="text-[16px] font-bold text-txt-primary mb-1">{t('social:activity.quietTitle')}</div>
            <div className="text-[14px] text-txt-tertiary max-w-[200px] mx-auto">
              {t('social:activity.quietDescription')}
            </div>
          </div>
        ) : (
          <>
            {activeFriends.length > 0 && (
              <div className="mb-4">
                {activeFriends.map(f => renderFriend(f))}
              </div>
            )}
            {onlineFriends.length > 0 && (
              <div className="mb-4">
                <h3 className="text-[10.5px] font-bold text-txt-tertiary uppercase tracking-[0.06em] px-2 mb-1">
                  {t('social:activity.online', { n: onlineFriends.length })}
                </h3>
                {onlineFriends.map(f => renderFriend(f))}
              </div>
            )}
            {offlineFriends.length > 0 && (
              <div>
                <h3 className="text-[10.5px] font-bold text-txt-tertiary uppercase tracking-[0.06em] px-2 mb-1">
                  {t('social:activity.offline', { n: offlineFriends.length })}
                </h3>
                {offlineFriends.map(f => renderFriend(f, true))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

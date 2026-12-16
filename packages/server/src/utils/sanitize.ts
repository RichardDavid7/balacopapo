import type { User, ReplicatedInstance, UserSocialConnection } from '@backspace/shared';
import { schema } from '../db/index.js';
import { decryptSecret } from './secretCrypto.js';
import { maskLastFmApiKey } from '../services/lastfm.js';

export function sanitizeUser(row: typeof schema.users.$inferSelect, isSelf = false): User {
  // Tombstoned (deleted) users — return anonymized profile
  if (row.isDeleted === 1) {
    return {
      id: row.id,
      username: 'Deleted User',
      displayName: null,
      avatar: null,
      banner: null,
      accentColor: null,
      avatarColor: null,
      bio: null,
      status: 'offline',
      customStatus: null,
      isAdmin: false,
      isDeleted: true,
      discoverable: false,
      profileUpdatedAt: 0,
      createdAt: row.createdAt,
      homeInstance: null,
      homeUserId: null,
      replicatedInstances: [],
      ...(isSelf ? { showActivity: false, showActivityDetails: false } : {}),
    };
  }

  let replicatedInstances: ReplicatedInstance[] = [];
  if (row.replicatedInstances) {
    try {
      replicatedInstances = JSON.parse(row.replicatedInstances);
    } catch {
      replicatedInstances = [];
    }
  }

  let socialConnections: UserSocialConnection[] = [];
  if (row.socialConnections) {
    try {
      const parsed = JSON.parse(row.socialConnections) as unknown;
      if (Array.isArray(parsed)) socialConnections = parsed as UserSocialConnection[];
    } catch {
      socialConnections = [];
    }
  }

  const decryptedLastfmApiKey = isSelf ? decryptSecret(row.lastfmApiKey) : null;
  const decryptedLastfmApiSecret = isSelf ? decryptSecret(row.lastfmApiSecret) : null;

  return {
    id: row.id,
    username: row.username,
    displayName: row.displayName,
    avatar: row.avatar,
    banner: row.banner ?? null,
    accentColor: row.accentColor ?? null,
    avatarColor: (row.avatarColor as User['avatarColor']) ?? null,
    bio: row.bio ?? null,
    status: (row.status ?? 'offline') as User['status'],
    customStatus: row.customStatus,
    isAdmin: row.isAdmin === 1,
    discoverable: row.discoverable !== 0,
    profileUpdatedAt: row.profileUpdatedAt ?? 0,
    createdAt: row.createdAt,
    homeInstance: row.homeInstance ?? null,
    homeUserId: row.homeUserId ?? null,
    replicatedInstances,
    lastfmUsername: row.lastfmUsername ?? null,
    lastfmShowNowPlaying: row.lastfmShowNowPlaying !== 0,
    socialConnections,
    ...(isSelf
      ? {
          showActivity: row.showActivity !== 0,
          showActivityDetails: row.showActivityDetails !== 0,
          federationHomeOrphaned: row.federationHomeOrphaned === 1,
          detachedHomeInstance: row.detachedHomeInstance ?? null,
          lastfmHasApiKey: Boolean(decryptedLastfmApiKey),
          lastfmApiKeyPreview: maskLastFmApiKey(decryptedLastfmApiKey),
          lastfmHasApiSecret: Boolean(decryptedLastfmApiSecret),
          oidcAvatarSyncEnabled: row.oidcAvatarSyncEnabled !== 0,
          notificationPriorityDelaySeconds: row.notificationPriorityDelaySeconds ?? 60,
        }
      : {}),
  };
}

import type { FastifyInstance } from 'fastify';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { authenticate } from '../utils/auth.js';
import { sendError } from '../utils/httpErrors.js';
import { config } from '../config.js';
import { hasPermission, computePermissions, isDmMember, PermissionBits } from '../utils/permissions.js';
import type { LiveKitTokenRequest, LiveKitTokenResponse } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { and, eq } from 'drizzle-orm';

const VALID_FEDERATED_ROOM_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function assertSafeFederatedRoomId(rawId: string): string {
  const trimmed = rawId.trim();
  if (
    !VALID_FEDERATED_ROOM_ID_RE.test(trimmed)
    || trimmed.startsWith('fed-dm-')
    || trimmed.startsWith('dm-')
    || trimmed.startsWith('space-')
  ) {
    throw new Error('Invalid federated room identifier');
  }
  return `fed-dm-${trimmed}`;
}

/**
 * Generate a LiveKit token for a federated call participant.
 * Uses homeUserId as identity (stable across instances).
 * Short TTL (5 min) — must join quickly.
 */
export async function generateFederatedCallToken(
  roomName: string,
  homeUserId: string,
  displayName: string,
): Promise<string> {
  // Security (HIGH-S8): always namespace federated DM rooms with `fed-dm-` and
  // reject pre-prefixed or malformed IDs so a peer cannot collide with another
  // federated DM or a space voice channel (`space-*`).
  const namespacedRoom = assertSafeFederatedRoomId(roomName);
  const token = new AccessToken(config.livekit.apiKey!, config.livekit.apiSecret!, {
    identity: `${homeUserId}:${displayName}`,
    ttl: '5m',
  });

  token.addGrant({
    room: namespacedRoom,
    roomJoin: true,
    canPublish: true,
    canPublishSources: [
      TrackSource.MICROPHONE,
      TrackSource.CAMERA,
      TrackSource.SCREEN_SHARE,
      TrackSource.SCREEN_SHARE_AUDIO,
    ],
    canSubscribe: true,
    canPublishData: true,
  });

  return token.toJwt();
}

export async function livekitRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Body: LiveKitTokenRequest & { dmChannelId?: string } }>('/api/livekit/token', {
    preHandler: authenticate,
  }, async (request, reply) => {
    if (!config.livekit.apiKey || !config.livekit.apiSecret) {
      return sendError(reply, 503, 'voice_disabled');
    }

    const { channelId, dmChannelId, deviceTag } = request.body as {
      channelId?: string;
      dmChannelId?: string;
      deviceTag?: string;
    };

    // Determine room name based on channel type
    let roomName: string;

    // Default: full publish (DM calls always get full permissions)
    let canSpeak = true;
    let canStream = true;
    let canSoundboard = true;
    let canSubscribe = true;
    let isSpaceMuted = false;

    if (dmChannelId && typeof dmChannelId === 'string') {
      // DM call token
      if (!isDmMember(dmChannelId, request.userId)) {
        return sendError(reply, 403, 'not_dm_member');
      }

      // Federated DMs use federatedId as room name (cross-instance stable).
      // Local-only DMs use dm-{dmChannelId}.
      const db = getDb();
      const channel = db.select({ federatedId: schema.dmChannels.federatedId })
        .from(schema.dmChannels)
        .where(eq(schema.dmChannels.id, dmChannelId))
        .get();

      roomName = channel?.federatedId ? assertSafeFederatedRoomId(channel.federatedId) : `dm-${dmChannelId}`;
    } else if (channelId && typeof channelId === 'string') {
      // Space voice channel token
      const db = getDb();
      const ch = db
        .select({ id: schema.channels.id, spaceId: schema.channels.spaceId, type: schema.channels.type })
        .from(schema.channels)
        .where(eq(schema.channels.id, channelId))
        .get();
      if (!ch || ch.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      const spaceId = ch.spaceId;
      if (
        !hasPermission(request.userId, spaceId, PermissionBits.VIEW_CHANNEL, channelId)
        || !hasPermission(request.userId, spaceId, PermissionBits.CONNECT, channelId)
      ) {
        return sendError(reply, 403, 'voice_connect_forbidden');
      }
      // Check SPEAK and STREAM permissions for granular token grants
      const perms = computePermissions(request.userId, spaceId, channelId);
      canSpeak = (perms & PermissionBits.SPEAK) !== 0n || (perms & PermissionBits.ADMINISTRATOR) !== 0n;
      canStream = (perms & PermissionBits.STREAM) !== 0n || (perms & PermissionBits.ADMINISTRATOR) !== 0n;
      canSoundboard = (perms & PermissionBits.USE_SOUNDBOARD) !== 0n || (perms & PermissionBits.ADMINISTRATOR) !== 0n;

      // Security (MED-4): enforce server-side voice restrictions (space mute/deafen)
      // directly in the LiveKit token grants so a modified client cannot bypass them.
      const restrictions = db
        .select({ restrictionType: schema.voiceRestrictions.restrictionType })
        .from(schema.voiceRestrictions)
        .where(and(
          eq(schema.voiceRestrictions.spaceId, spaceId),
          eq(schema.voiceRestrictions.userId, request.userId),
        ))
        .all();
      for (const r of restrictions) {
        if (r.restrictionType === 'mute') {
          isSpaceMuted = true;
          canSpeak = false;
        } else if (r.restrictionType === 'deafen') {
          isSpaceMuted = true;
          canSpeak = false;
          canSubscribe = false;
        }
      }

      // Space voice rooms use the pure Snowflake `channelId` (backward-compatible
      // with existing clients/sessions); local DMs use `dm-*` and federated DMs
      // enforce `fed-dm-*` via `assertSafeFederatedRoomId`, keeping all three
      // namespaces strictly disjoint (HIGH-S8).
      roomName = channelId;
    } else {
      return sendError(reply, 400, 'validation_failed');
    }

    const cleanDeviceTag =
      typeof deviceTag === 'string' && /^[a-zA-Z0-9_-]{1,24}$/.test(deviceTag.trim())
        ? deviceTag.trim()
        : null;
    const identity = cleanDeviceTag
      ? `${request.userId}:${request.username}:${cleanDeviceTag}`
      : `${request.userId}:${request.username}`;

    const token = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
      identity,
      ttl: '1h',
      // Server-signed, so peers can trust it: receivers drop soundboard clips
      // from participants whose token says `sb=0` (missing USE_SOUNDBOARD).
      attributes: { sb: canSoundboard && !isSpaceMuted ? '1' : '0' },
    });

    // Build canPublishSources based on permissions
    const canPublishSources: TrackSource[] = [];
    if (canSpeak) {
      canPublishSources.push(TrackSource.MICROPHONE);
      canPublishSources.push(TrackSource.CAMERA);
    }
    if (canStream) {
      canPublishSources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
    }

    token.addGrant({
      room: roomName,
      roomJoin: true,
      canPublish: canSpeak || canStream,
      canPublishSources,
      canSubscribe,
      canPublishData: true,
    });

    const jwt = await token.toJwt();

    const livekitUrl = config.livekit.url ?? '';

    const response: LiveKitTokenResponse = {
      token: jwt,
      url: livekitUrl
    };
    return reply.code(200).send(response);
  });
}

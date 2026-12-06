import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import type { MusicControlRequest, MusicQueueAddRequest, MusicSettingsRequest, MusicVoteAction } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';
import { authenticate } from '../utils/auth.js';
import { hasPermission, PermissionBits } from '../utils/permissions.js';
import { sendError } from '../utils/httpErrors.js';
import { connectionManager } from '../ws/handler.js';
import {
  extractApiKeyFromRequest,
  isGlobalMusicBotKey,
  resolveSpaceApiKey,
} from '../utils/spaceApiKeyAuth.js';
import {
  applyBotStateReport,
  applyMusicControl,
  drainBotCommands,
  enqueueMusicTrack,
  getMusicState,
  toggleMusicVote,
  toggleVoteSkip,
  updateMusicSettings,
} from '../utils/musicState.js';

function countVoiceListeners(channelId: string): number {
  const room = connectionManager.getRoom(channelId);
  return Math.max(1, room?.participants.size ?? 0);
}

/**
 * Authorize a companion Music Bot request for a specific voice channel's space.
 * Accepts (in order):
 * 1. A per-space API key (`bp_...`) with the `music` scope belonging to `channelSpaceId`.
 * 2. The optional instance-wide `MUSIC_BOT_API_KEY`.
 * 3. A user JWT with instance admin or `MANAGE_SPACE` permission on `channelSpaceId`.
 * Returns the resolved space key name (if any) on success, or `null` after sending an error reply.
 */
async function authorizeBotForSpace(
  request: FastifyRequest,
  reply: FastifyReply,
  channelSpaceId: string,
): Promise<{ botDefaultName: string } | null> {
  const rawApiKey = extractApiKeyFromRequest(request);
  if (rawApiKey) {
    if (isGlobalMusicBotKey(rawApiKey)) {
      return { botDefaultName: 'Balacopapo Música' };
    }
    const resolved = resolveSpaceApiKey(rawApiKey, 'music');
    if (!resolved) {
      sendError(reply, 401, 'unauthorized');
      return null;
    }
    if (resolved.spaceId !== channelSpaceId) {
      sendError(reply, 403, 'forbidden');
      return null;
    }
    return { botDefaultName: resolved.name || 'Balacopapo Música' };
  }

  await authenticate(request, reply);
  if (reply.sent) return null;
  const db = getDb();
  const user = db.select({ isAdmin: schema.users.isAdmin }).from(schema.users).where(eq(schema.users.id, request.userId)).get();
  if (user?.isAdmin === 1 || hasPermission(request.userId, channelSpaceId, PermissionBits.MANAGE_SPACE)) {
    return { botDefaultName: 'Balacopapo Música' };
  }
  sendError(reply, 403, 'forbidden');
  return null;
}

export async function musicRoutes(app: FastifyInstance): Promise<void> {
  // ─── User-Facing Music Endpoints ─────────────────────────────────────────

  app.get<{ Params: { channelId: string } }>(
    '/api/channels/:channelId/music',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (!hasPermission(request.userId, channel.spaceId, PermissionBits.VIEW_CHANNEL, channel.id)) {
        return sendError(reply, 403, 'missing_permission', { permission: 'VIEW_CHANNEL' });
      }
      return reply.code(200).send(getMusicState(channelId, countVoiceListeners(channelId)));
    },
  );

  app.post<{ Params: { channelId: string }; Body: MusicQueueAddRequest }>(
    '/api/channels/:channelId/music/queue',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const { url, title, artist, source, durationSec, thumbnailUrl } = request.body ?? {};
      if (!url || typeof url !== 'string' || !url.trim() || url.trim().startsWith('-')) {
        return sendError(reply, 400, 'validation_failed');
      }
      const trimmedUrl = url.trim();
      try {
        const parsed = new URL(trimmedUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          return sendError(reply, 400, 'validation_failed');
        }
        const host = parsed.hostname.toLowerCase();
        if (
          host === 'localhost'
          || host === '0.0.0.0'
          || host === '::1'
          || host.startsWith('127.')
          || host.startsWith('10.')
          || host.startsWith('169.254.')
          || host.startsWith('192.168.')
          || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
          || host.endsWith('.local')
        ) {
          return sendError(reply, 400, 'validation_failed');
        }
      } catch {
        return sendError(reply, 400, 'validation_failed');
      }

      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (
        !hasPermission(request.userId, channel.spaceId, PermissionBits.VIEW_CHANNEL, channel.id)
        || !hasPermission(request.userId, channel.spaceId, PermissionBits.CONNECT, channel.id)
      ) {
        return sendError(reply, 403, 'missing_permission', { permission: 'CONNECT' });
      }

      const user = db.select({ displayName: schema.users.displayName, username: schema.users.username })
        .from(schema.users)
        .where(eq(schema.users.id, request.userId))
        .get();

      const state = enqueueMusicTrack(
        channelId,
        {
          url,
          title,
          artist,
          source,
          durationSec,
          thumbnailUrl,
          requestedByUserId: request.userId,
          requestedByName: user?.displayName || user?.username || 'User',
        },
        countVoiceListeners(channelId),
      );

      connectionManager.sendToSpace(channel.spaceId, { type: 'music_state_updated', state });
      return reply.code(200).send(state);
    },
  );

  app.post<{ Params: { channelId: string } }>(
    '/api/channels/:channelId/music/vote-skip',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (
        !hasPermission(request.userId, channel.spaceId, PermissionBits.VIEW_CHANNEL, channel.id)
        || !hasPermission(request.userId, channel.spaceId, PermissionBits.CONNECT, channel.id)
      ) {
        return sendError(reply, 403, 'missing_permission', { permission: 'CONNECT' });
      }

      const result = toggleVoteSkip(channelId, request.userId, countVoiceListeners(channelId));
      connectionManager.sendToSpace(channel.spaceId, { type: 'music_state_updated', state: result.state });
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { channelId: string }; Body: { action?: MusicVoteAction } }>(
    '/api/channels/:channelId/music/vote',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const action = request.body?.action;
      if (action !== 'skip' && action !== 'pause' && action !== 'stop') {
        return sendError(reply, 400, 'validation_failed');
      }
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (
        !hasPermission(request.userId, channel.spaceId, PermissionBits.VIEW_CHANNEL, channel.id)
        || !hasPermission(request.userId, channel.spaceId, PermissionBits.CONNECT, channel.id)
      ) {
        return sendError(reply, 403, 'missing_permission', { permission: 'CONNECT' });
      }

      const result = toggleMusicVote(channelId, request.userId, action, countVoiceListeners(channelId));
      connectionManager.sendToSpace(channel.spaceId, { type: 'music_state_updated', state: result.state });
      return reply.code(200).send(result);
    },
  );

  app.post<{ Params: { channelId: string }; Body: MusicControlRequest }>(
    '/api/channels/:channelId/music/control',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const { action, value } = request.body ?? {};
      if (!action) {
        return sendError(reply, 400, 'validation_failed');
      }

      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (!hasPermission(request.userId, channel.spaceId, PermissionBits.CONNECT, channel.id)) {
        return sendError(reply, 403, 'missing_permission', { permission: 'CONNECT' });
      }

      // Direct playback controls and queue management require MANAGE_MUSIC (or MANAGE_SPACE).
      // Users without MANAGE_MUSIC use /music/vote (skip, pause, stop) and /music/queue (add),
      // and may also remove tracks they personally added to the queue.
      const canManageMusic =
        hasPermission(request.userId, channel.spaceId, PermissionBits.MANAGE_MUSIC, channel.id)
        || hasPermission(request.userId, channel.spaceId, PermissionBits.MANAGE_SPACE);
      const listeners = countVoiceListeners(channelId);
      if (!canManageMusic) {
        const canRemoveOwnTrack =
          action === 'queue_remove'
          && typeof value === 'string'
          && getMusicState(channelId, listeners).queue.some(
            (track) => track.id === value && track.requestedByUserId === request.userId,
          );
        if (!canRemoveOwnTrack) {
          return sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_MUSIC' });
        }
      }

      const state = applyMusicControl(channelId, request.userId, action, value, listeners);
      connectionManager.sendToSpace(channel.spaceId, { type: 'music_state_updated', state });
      return reply.code(200).send(state);
    },
  );

  app.patch<{ Params: { channelId: string }; Body: MusicSettingsRequest }>(
    '/api/channels/:channelId/music/settings',
    { preHandler: authenticate },
    async (request, reply) => {
      const { channelId } = request.params;
      const { voteSkipThresholdPct } = request.body ?? {};
      if (typeof voteSkipThresholdPct !== 'number' || !Number.isFinite(voteSkipThresholdPct)) {
        return sendError(reply, 400, 'validation_failed');
      }

      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      const canManageMusic =
        hasPermission(request.userId, channel.spaceId, PermissionBits.MANAGE_MUSIC, channel.id)
        || hasPermission(request.userId, channel.spaceId, PermissionBits.MANAGE_SPACE);
      if (!canManageMusic) {
        return sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_MUSIC' });
      }

      const result = updateMusicSettings(channelId, voteSkipThresholdPct, request.userId, countVoiceListeners(channelId));
      connectionManager.sendToSpace(channel.spaceId, { type: 'music_state_updated', state: result.state });
      return reply.code(200).send(result.state);
    },
  );

  // ─── Companion Bot API ("Balacopapo Utilidades") ─────────────────────────

  app.post<{ Params: { channelId: string }; Body: Record<string, unknown> }>(
    '/api/music/bot/:channelId/state',
    async (request, reply) => {
      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      const auth = await authorizeBotForSpace(request, reply, channel.spaceId);
      if (!auth) return;

      const state = applyBotStateReport(channelId, request.body ?? {}, countVoiceListeners(channelId));
      connectionManager.sendToSpace(channel.spaceId, { type: 'music_state_updated', state });
      return reply.code(200).send(state);
    },
  );

  app.get<{ Params: { channelId: string } }>(
    '/api/music/bot/:channelId/commands',
    async (request, reply) => {
      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      const auth = await authorizeBotForSpace(request, reply, channel.spaceId);
      if (!auth) return;

      return reply.code(200).send({ commands: drainBotCommands(channelId) });
    },
  );

  app.post<{ Params: { channelId: string }; Body: { botName?: string; botAvatarUrl?: string } }>(
    '/api/music/bot/:channelId/livekit-token',
    async (request, reply) => {
      const { channelId } = request.params;
      if (!config.livekit.apiKey || !config.livekit.apiSecret || !config.livekit.url) {
        return sendError(reply, 503, 'voice_disabled');
      }
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      const auth = await authorizeBotForSpace(request, reply, channel.spaceId);
      if (!auth) return;

      const space = db.select().from(schema.spaces).where(eq(schema.spaces.id, channel.spaceId)).get();
      const category = channel.categoryId
        ? db.select().from(schema.channelCategories).where(eq(schema.channelCategories.id, channel.categoryId)).get()
        : undefined;
      const inst = db.select().from(schema.instanceSettings).get();

      const rawMaxKbps =
        channel.maxAudioBitrateKbps
        ?? category?.maxAudioBitrateKbps
        ?? space?.maxAudioBitrateKbps
        ?? inst?.maxAudioBitrateKbps
        ?? 510;
      const maxBitrateKbps = Math.max(64, Math.min(510, rawMaxKbps));
      const stereo = (channel.allowStereoAudio ?? category?.allowStereoAudio ?? space?.allowStereoAudio ?? 1) !== 0;

      const botName = (request.body?.botName?.trim() || auth.botDefaultName).slice(0, 48);
      const rawAvatar = typeof request.body?.botAvatarUrl === 'string' ? request.body.botAvatarUrl.trim() : '';
      const botAvatarUrl = /^https?:\/\/.{1,500}$/i.test(rawAvatar) ? rawAvatar : null;

      const token = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
        identity: `bot-music-${channelId}:${botName}`,
        name: botName,
        metadata: JSON.stringify({ bot: true, displayName: botName, avatar: botAvatarUrl }),
        ttl: '6h',
      });
      token.addGrant({
        room: channelId,
        roomJoin: true,
        canPublish: true,
        canSubscribe: false,
        canPublishData: true,
        canPublishSources: [TrackSource.MICROPHONE],
      });

      return reply.code(200).send({
        token: await token.toJwt(),
        url: config.livekit.url,
        room: channelId,
        maxBitrateBps: maxBitrateKbps * 1000,
        stereo,
      });
    },
  );
}

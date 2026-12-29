import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import type {
  CreateSpaceApiKeyRequest,
  CreateSpaceApiKeyResponse,
  SpaceApiKeySummary,
  SpaceBotInfoResponse,
} from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { config } from '../config.js';
import { authenticate } from '../utils/auth.js';
import { hasPermission, PermissionBits } from '../utils/permissions.js';
import { sendError } from '../utils/httpErrors.js';
import { connectionManager } from '../ws/handler.js';
import {
  claimOrVerifyBotSlot,
  getChannelActiveBotLock,
  releaseBotLocksForKey,
  releaseBotSlot,
  type BotCallerIdentity,
  type BotLockRole,
} from '../utils/musicState.js';
import {
  extractApiKeyFromRequest,
  generateSpaceApiKey,
  parseSpaceApiKeyScopes,
  resolveSpaceApiKey,
  sanitizeRequestedScopes,
} from '../utils/spaceApiKeyAuth.js';

const MAX_KEYS_PER_SPACE = 25;

function toSummary(row: typeof schema.spaceApiKeys.$inferSelect): SpaceApiKeySummary {
  return {
    id: row.id,
    spaceId: row.spaceId,
    name: row.name,
    keyPrefix: row.keyPrefix,
    scopes: parseSpaceApiKeyScopes(row.scopes),
    createdBy: row.createdBy ?? null,
    lastUsedAt: row.lastUsedAt ?? null,
    createdAt: row.createdAt,
  };
}

export async function spaceApiKeyRoutes(app: FastifyInstance): Promise<void> {
  // ─── Space Management Endpoints (Space Settings → API & Apps) ────────────

  app.get<{ Params: { spaceId: string } }>(
    '/api/spaces/:spaceId/api-keys',
    { preHandler: authenticate },
    async (request, reply) => {
      const { spaceId } = request.params;
      if (!hasPermission(request.userId, spaceId, PermissionBits.MANAGE_SPACE)) {
        return sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_SPACE' });
      }
      const db = getDb();
      const rows = db
        .select()
        .from(schema.spaceApiKeys)
        .where(eq(schema.spaceApiKeys.spaceId, spaceId))
        .orderBy(desc(schema.spaceApiKeys.createdAt))
        .all();

      const voiceChannels = db
        .select({ id: schema.channels.id, name: schema.channels.name })
        .from(schema.channels)
        .where(and(eq(schema.channels.spaceId, spaceId), eq(schema.channels.type, 'voice')))
        .all();

      const activeByKeyId = new Map<string, Array<{ channelId: string; channelName: string; botName: string }>>();
      for (const ch of voiceChannels) {
        const lock = getChannelActiveBotLock(ch.id, {
          onExpired: (state) => {
            connectionManager.sendToChannel(spaceId, ch.id, { type: 'music_state_updated', state });
          },
        });
        if (lock?.keyId) {
          const list = activeByKeyId.get(lock.keyId) ?? [];
          list.push({ channelId: ch.id, channelName: ch.name, botName: lock.botName });
          activeByKeyId.set(lock.keyId, list);
        }
      }

      return reply.code(200).send({
        apiKeys: rows.map((row) => ({
          ...toSummary(row),
          activeChannels: activeByKeyId.get(row.id) ?? [],
        })),
      });
    },
  );

  app.post<{ Params: { spaceId: string }; Body: CreateSpaceApiKeyRequest }>(
    '/api/spaces/:spaceId/api-keys',
    { preHandler: authenticate },
    async (request, reply) => {
      const { spaceId } = request.params;
      if (!hasPermission(request.userId, spaceId, PermissionBits.MANAGE_SPACE)) {
        return sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_SPACE' });
      }

      const name = typeof request.body?.name === 'string' ? request.body.name.trim() : '';
      if (!name || name.length > 64) {
        return sendError(reply, 400, 'validation_failed');
      }

      const db = getDb();
      const space = db.select({ id: schema.spaces.id }).from(schema.spaces).where(eq(schema.spaces.id, spaceId)).get();
      if (!space) {
        return sendError(reply, 404, 'space_not_found');
      }

      const existing = db
        .select({ id: schema.spaceApiKeys.id })
        .from(schema.spaceApiKeys)
        .where(eq(schema.spaceApiKeys.spaceId, spaceId))
        .all();
      if (existing.length >= MAX_KEYS_PER_SPACE) {
        return sendError(reply, 400, 'validation_failed');
      }

      const scopes = sanitizeRequestedScopes(request.body?.scopes);
      // Security (HIGH-S9): both `music` and `voice_bridge` keys can join voice
      // channels and publish audio (or bridge audio); require ADMINISTRATOR or
      // instance admin so a MANAGE_SPACE moderator cannot mint a bot key to
      // enumerate or access private channels outside their own permissions.
      if (scopes.includes('voice_bridge') || scopes.includes('music')) {
        const actor = db.select({ isAdmin: schema.users.isAdmin }).from(schema.users).where(eq(schema.users.id, request.userId)).get();
        const isSpaceAdmin =
          actor?.isAdmin === 1
          || hasPermission(request.userId, spaceId, PermissionBits.ADMINISTRATOR);
        if (!isSpaceAdmin) {
          return sendError(reply, 403, 'missing_permission', { permission: 'ADMINISTRATOR' });
        }
      }
      const { secret, keyPrefix, keyHash } = generateSpaceApiKey();
      const now = Date.now();
      const id = crypto.randomUUID();

      db.insert(schema.spaceApiKeys).values({
        id,
        spaceId,
        name,
        keyPrefix,
        keyHash,
        scopes: JSON.stringify(scopes),
        createdBy: request.userId,
        lastUsedAt: null,
        createdAt: now,
      }).run();

      const response: CreateSpaceApiKeyResponse = {
        apiKey: {
          id,
          spaceId,
          name,
          keyPrefix,
          scopes,
          createdBy: request.userId,
          lastUsedAt: null,
          createdAt: now,
        },
        secret,
      };
      return reply.code(201).send(response);
    },
  );

  app.delete<{ Params: { spaceId: string; keyId: string } }>(
    '/api/spaces/:spaceId/api-keys/:keyId',
    { preHandler: authenticate },
    async (request, reply) => {
      const { spaceId, keyId } = request.params;
      if (!hasPermission(request.userId, spaceId, PermissionBits.MANAGE_SPACE)) {
        return sendError(reply, 403, 'missing_permission', { permission: 'MANAGE_SPACE' });
      }

      const db = getDb();
      const deleted = db
        .delete(schema.spaceApiKeys)
        .where(and(eq(schema.spaceApiKeys.id, keyId), eq(schema.spaceApiKeys.spaceId, spaceId)))
        .returning({ id: schema.spaceApiKeys.id })
        .get();

      if (!deleted) {
        return sendError(reply, 404, 'not_found');
      }

      const released = releaseBotLocksForKey(keyId);
      for (const { channelId: releasedChId, state } of released) {
        connectionManager.sendToChannel(spaceId, releasedChId, { type: 'music_state_updated', state });
      }

      return reply.code(200).send({ success: true });
    },
  );

  // ─── Companion App Discovery Endpoint (Balacopapo Utilidades) ────────────

  app.get('/api/spaces/bot/info', async (request, reply) => {
    const rawApiKey = extractApiKeyFromRequest(request);
    const resolved = rawApiKey ? resolveSpaceApiKey(rawApiKey) : null;
    if (!resolved) {
      return sendError(reply, 401, 'unauthorized');
    }

    const db = getDb();
    const space = db
      .select({ id: schema.spaces.id, name: schema.spaces.name })
      .from(schema.spaces)
      .where(eq(schema.spaces.id, resolved.spaceId))
      .get();
    if (!space) {
      return sendError(reply, 404, 'space_not_found');
    }

    const voiceChannels = db
      .select({ id: schema.channels.id, name: schema.channels.name })
      .from(schema.channels)
      .where(and(eq(schema.channels.spaceId, resolved.spaceId), eq(schema.channels.type, 'voice')))
      .all()
      .filter((ch) =>
        !resolved.createdBy
        || hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.VIEW_CHANNEL, ch.id),
      );

    const mappedChannels = voiceChannels.map((ch) => {
      const lock = getChannelActiveBotLock(ch.id, {
        onExpired: (state) => {
          connectionManager.sendToChannel(resolved.spaceId, ch.id, { type: 'music_state_updated', state });
        },
      });
      return {
        ...ch,
        activeBot: lock ? { keyId: lock.keyId, botName: lock.botName } : null,
      };
    });

    const payload: SpaceBotInfoResponse = {
      space,
      key: {
        id: resolved.id,
        name: resolved.name,
        scopes: resolved.scopes,
      },
      voiceChannels: mappedChannels,
    };
    return reply.code(200).send(payload);
  });

  app.post<{ Params: { channelId: string }; Body: { botName?: string; botAvatarUrl?: string } }>(
    '/api/spaces/bot/:channelId/livekit-token',
    async (request, reply) => {
      const rawApiKey = extractApiKeyFromRequest(request);
      const resolved = rawApiKey ? resolveSpaceApiKey(rawApiKey) : null;
      if (!resolved) {
        return sendError(reply, 401, 'unauthorized');
      }
      if (!resolved.scopes.includes('voice_bridge') && !resolved.scopes.includes('music')) {
        return sendError(reply, 403, 'forbidden');
      }
      if (!config.livekit.apiKey || !config.livekit.apiSecret || !config.livekit.url) {
        return sendError(reply, 503, 'voice_disabled');
      }

      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (channel.spaceId !== resolved.spaceId) {
        return sendError(reply, 403, 'forbidden');
      }
      if (
        resolved.createdBy
        && (
          !hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.VIEW_CHANNEL, channelId)
          || !hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.CONNECT, channelId)
        )
      ) {
        return sendError(reply, 403, 'forbidden');
      }

      const botName = (request.body?.botName?.trim() || resolved.name || 'Balacopapo App').slice(0, 48);
      const rawAvatar = typeof request.body?.botAvatarUrl === 'string' ? request.body.botAvatarUrl.trim() : '';
      const botAvatarUrl = /^https?:\/\/.{1,500}$/i.test(rawAvatar) ? rawAvatar : null;

      const caller: BotCallerIdentity = {
        ownerId: `key:${resolved.id}`,
        keyId: resolved.id,
        defaultName: resolved.name || 'Balacopapo App',
      };
      const slot = claimOrVerifyBotSlot(channelId, caller, {
        mode: 'claim',
        claimRole: 'voice_bridge',
        botName,
        onExpired: (state) => {
          connectionManager.sendToChannel(channel.spaceId, channelId, { type: 'music_state_updated', state });
        },
      });
      if (!slot.ok) {
        return sendError(reply, 409, 'bot_channel_occupied', { botName: slot.occupiedBy.botName });
      }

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
      const stereo =
        (inst?.allowStereoAudio ?? 1) !== 0
        && (space?.allowStereoAudio ?? 1) !== 0
        && (category?.allowStereoAudio ?? 1) !== 0
        && (channel.allowStereoAudio ?? 1) !== 0;

      const canBridge = resolved.scopes.includes('voice_bridge');

      const token = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
        identity: `bot-bridge-${resolved.id}-${channelId}:${botName}`,
        name: botName,
        metadata: JSON.stringify({
          bot: true,
          displayName: botName,
          avatar: botAvatarUrl,
          stereo,
          maxBitrateBps: maxBitrateKbps * 1000,
        }),
        ttl: '6h',
      });
      const lkRoom = `space-${channelId}`;
      token.addGrant({
        room: lkRoom,
        roomJoin: true,
        canPublish: true,
        canSubscribe: canBridge,
        canPublishData: true,
        canPublishSources: [TrackSource.MICROPHONE],
      });

      return reply.code(200).send({
        token: await token.toJwt(),
        url: config.livekit.url,
        room: lkRoom,
        scopes: resolved.scopes,
        maxBitrateBps: maxBitrateKbps * 1000,
        stereo,
      });
    },
  );

  app.post<{ Params: { channelId: string }; Body: { role?: unknown } }>(
    '/api/spaces/bot/:channelId/release',
    async (request, reply) => {
      const rawApiKey = extractApiKeyFromRequest(request);
      const resolved = rawApiKey ? resolveSpaceApiKey(rawApiKey) : null;
      if (!resolved) {
        return sendError(reply, 401, 'unauthorized');
      }
      if (!resolved.scopes.includes('voice_bridge') && !resolved.scopes.includes('music')) {
        return sendError(reply, 403, 'forbidden');
      }

      const rawRole = request.body?.role;
      let role: BotLockRole | undefined;
      if (rawRole !== undefined) {
        if (rawRole !== 'music' && rawRole !== 'voice_bridge') {
          return sendError(reply, 400, 'validation_failed');
        }
        role = rawRole;
      }

      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (channel.spaceId !== resolved.spaceId) {
        return sendError(reply, 403, 'forbidden');
      }
      if (
        resolved.createdBy
        && (
          !hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.VIEW_CHANNEL, channelId)
          || !hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.CONNECT, channelId)
        )
      ) {
        return sendError(reply, 403, 'forbidden');
      }

      const caller: BotCallerIdentity = {
        ownerId: `key:${resolved.id}`,
        keyId: resolved.id,
        defaultName: resolved.name || 'Balacopapo App',
      };
      const result = releaseBotSlot(channelId, caller, role, {
        onExpired: (expiredState) => {
          connectionManager.sendToChannel(channel.spaceId, channelId, { type: 'music_state_updated', state: expiredState });
        },
      });
      if (!result.ok) {
        return sendError(reply, 409, 'bot_channel_occupied', { botName: result.occupiedBy.botName });
      }
      if (result.stateChanged) {
        connectionManager.sendToChannel(channel.spaceId, channelId, { type: 'music_state_updated', state: result.state });
      }

      return reply.code(200).send({ ok: true });
    },
  );

  app.post<{ Params: { channelId: string }; Body: { role?: unknown } | undefined }>(
    '/api/spaces/bot/:channelId/heartbeat',
    async (request, reply) => {
      const rawApiKey = extractApiKeyFromRequest(request);
      const resolved = rawApiKey ? resolveSpaceApiKey(rawApiKey) : null;
      if (!resolved) {
        return sendError(reply, 401, 'unauthorized');
      }
      if (!resolved.scopes.includes('voice_bridge') && !resolved.scopes.includes('music')) {
        return sendError(reply, 403, 'forbidden');
      }

      const rawRole = request.body?.role;
      let role: BotLockRole = 'voice_bridge';
      if (rawRole !== undefined) {
        if (rawRole !== 'music' && rawRole !== 'voice_bridge') {
          return sendError(reply, 400, 'validation_failed');
        }
        role = rawRole;
      }

      const { channelId } = request.params;
      const db = getDb();
      const channel = db.select().from(schema.channels).where(eq(schema.channels.id, channelId)).get();
      if (!channel || channel.type !== 'voice') {
        return sendError(reply, 404, 'channel_not_found');
      }
      if (channel.spaceId !== resolved.spaceId) {
        return sendError(reply, 403, 'forbidden');
      }
      if (
        resolved.createdBy
        && (
          !hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.VIEW_CHANNEL, channelId)
          || !hasPermission(resolved.createdBy, resolved.spaceId, PermissionBits.CONNECT, channelId)
        )
      ) {
        return sendError(reply, 403, 'forbidden');
      }

      const caller: BotCallerIdentity = {
        ownerId: `key:${resolved.id}`,
        keyId: resolved.id,
        defaultName: resolved.name || 'Balacopapo App',
      };
      const slot = claimOrVerifyBotSlot(channelId, caller, {
        mode: 'claim',
        claimRole: role,
        onExpired: (expiredState) => {
          connectionManager.sendToChannel(channel.spaceId, channelId, { type: 'music_state_updated', state: expiredState });
        },
      });
      if (!slot.ok) {
        return sendError(reply, 409, 'bot_channel_occupied', { botName: slot.occupiedBy.botName });
      }

      return reply.code(200).send({ ok: true });
    },
  );
}

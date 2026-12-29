import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { CreatePollRequest, PollSummary, PollVoterSummary } from '@backspace/shared';
import { getDb, schema } from '../db/index.js';
import { authenticate } from '../utils/auth.js';
import { getMember, hasPermission, isDmMember, PermissionBits } from '../utils/permissions.js';
import { sendError } from '../utils/httpErrors.js';
import { connectionManager } from '../ws/handler.js';

function resolveChannelAccess(
  userId: string,
  channelId: string,
  requireSendPermission: boolean,
): { kind: 'space'; spaceId: string } | { kind: 'dm' } | null {
  const db = getDb();

  const ch = db
    .select({ id: schema.channels.id, spaceId: schema.channels.spaceId })
    .from(schema.channels)
    .where(eq(schema.channels.id, channelId))
    .get();

  if (ch) {
    const member = db
      .select({ userId: schema.spaceMembers.userId })
      .from(schema.spaceMembers)
      .where(and(eq(schema.spaceMembers.spaceId, ch.spaceId), eq(schema.spaceMembers.userId, userId)))
      .get();
    if (!member) return null;
    if (!hasPermission(userId, ch.spaceId, PermissionBits.VIEW_CHANNEL, ch.id)) {
      return null;
    }
    if (
      requireSendPermission
      && (
        !hasPermission(userId, ch.spaceId, PermissionBits.SEND_MESSAGES, ch.id)
        || !hasPermission(userId, ch.spaceId, PermissionBits.CREATE_POLLS, ch.id)
      )
    ) {
      return null;
    }
    return { kind: 'space', spaceId: ch.spaceId };
  }

  const dmMember = db
    .select({ userId: schema.dmMembers.userId })
    .from(schema.dmMembers)
    .where(and(eq(schema.dmMembers.dmChannelId, channelId), eq(schema.dmMembers.userId, userId)))
    .get();

  if (dmMember) {
    return { kind: 'dm' };
  }

  return null;
}

let lastPollRevision = 0;

function nextPollRevision(): number {
  lastPollRevision = Math.max(Date.now(), lastPollRevision + 1);
  return lastPollRevision;
}

function buildPollSummary(pollId: string, viewerUserId?: string): PollSummary | null {
  const db = getDb();
  const poll = db.select().from(schema.polls).where(eq(schema.polls.id, pollId)).get();
  if (!poll) return null;

  const options = db
    .select()
    .from(schema.pollOptions)
    .where(eq(schema.pollOptions.pollId, pollId))
    .orderBy(asc(schema.pollOptions.position))
    .all();

  const votes = db
    .select()
    .from(schema.pollVotes)
    .where(eq(schema.pollVotes.pollId, pollId))
    .all();

  const now = Date.now();
  const isAnonymous = poll.isAnonymous === 1;
  const hideResultsUntilClosed = poll.hideResultsUntilClosed === 1;
  const isClosed = poll.closedAt !== null || (poll.closesAt !== null && poll.closesAt <= now);
  const resultsHidden = hideResultsUntilClosed && !isClosed;

  const userIdsToLoad = new Set<string>([poll.creatorId]);
  if (!isAnonymous && !resultsHidden) {
    for (const v of votes) userIdsToLoad.add(v.userId);
  }

  const userMap = new Map<string, PollVoterSummary>();
  if (userIdsToLoad.size > 0) {
    const users = db
      .select({
        id: schema.users.id,
        username: schema.users.username,
        displayName: schema.users.displayName,
        avatar: schema.users.avatar,
        avatarColor: schema.users.avatarColor,
      })
      .from(schema.users)
      .where(inArray(schema.users.id, Array.from(userIdsToLoad)))
      .all();
    for (const u of users) {
      userMap.set(u.id, {
        id: u.id,
        username: u.username,
        displayName: u.displayName ?? null,
        avatar: u.avatar ?? null,
        avatarColor: u.avatarColor ?? null,
      });
    }
  }

  const votesByOption = new Map<string, string[]>();
  const uniqueVoters = new Set<string>();
  const myOptionIds: string[] = [];

  for (const v of votes) {
    uniqueVoters.add(v.userId);
    const list = votesByOption.get(v.optionId) ?? [];
    list.push(v.userId);
    votesByOption.set(v.optionId, list);
    if (viewerUserId && v.userId === viewerUserId) {
      myOptionIds.push(v.optionId);
    }
  }

  const creator = userMap.get(poll.creatorId);

  return {
    id: poll.id,
    channelId: poll.channelId,
    spaceId: poll.spaceId ?? null,
    messageId: poll.messageId ?? null,
    creatorId: poll.creatorId,
    creatorName: creator ? (creator.displayName ?? creator.username) : null,
    question: poll.question,
    isAnonymous,
    hideResultsUntilClosed,
    resultsHidden,
    revision: nextPollRevision(),
    maxSelections: poll.maxSelections,
    closesAt: poll.closesAt ?? null,
    closedAt: poll.closedAt ?? null,
    isClosed,
    createdAt: poll.createdAt,
    totalVotes: resultsHidden ? 0 : votes.length,
    totalVoters: uniqueVoters.size,
    ...(viewerUserId ? { myOptionIds } : {}),
    options: options.map((opt) => {
      const voterIds = votesByOption.get(opt.id) ?? [];
      return {
        id: opt.id,
        label: opt.label,
        position: opt.position,
        voteCount: resultsHidden ? 0 : voterIds.length,
        voters:
          resultsHidden || isAnonymous
            ? []
            : voterIds
                .map((uid) => userMap.get(uid))
                .filter((u): u is PollVoterSummary => Boolean(u)),
      };
    }),
  };
}

function broadcastPollUpdated(summary: PollSummary): void {
  const db = getDb();
  const allVotes = db
    .select({
      userId: schema.pollVotes.userId,
      optionId: schema.pollVotes.optionId,
    })
    .from(schema.pollVotes)
    .where(eq(schema.pollVotes.pollId, summary.id))
    .all();

  const votesByUser = new Map<string, string[]>();
  for (const v of allVotes) {
    const list = votesByUser.get(v.userId) ?? [];
    list.push(v.optionId);
    votesByUser.set(v.userId, list);
  }

  if (summary.spaceId) {
    for (const [uid, spaceIds] of connectionManager.getUserSpaceEntries()) {
      if (!spaceIds.has(summary.spaceId)) continue;
      if (!hasPermission(uid, summary.spaceId, PermissionBits.VIEW_CHANNEL, summary.channelId)) continue;
      connectionManager.sendToUser(uid, {
        type: 'poll_updated',
        poll: {
          ...summary,
          myOptionIds: votesByUser.get(uid) ?? [],
        },
      });
    }
  } else {
    const dmMembers = db
      .select({ userId: schema.dmMembers.userId })
      .from(schema.dmMembers)
      .where(eq(schema.dmMembers.dmChannelId, summary.channelId))
      .all();
    for (const m of dmMembers) {
      connectionManager.sendToUser(m.userId, {
        type: 'poll_updated',
        poll: {
          ...summary,
          myOptionIds: votesByUser.get(m.userId) ?? [],
        },
      });
    }
  }
}

export async function pollRoutes(app: FastifyInstance): Promise<void> {
  // ─── Create a poll ─────────────────────────────────────────────────────────
  app.post<{ Body: CreatePollRequest }>(
    '/api/polls',
    { preHandler: authenticate },
    async (request, reply) => {
      const body = request.body;
      if (!body || typeof body.channelId !== 'string' || typeof body.question !== 'string' || !Array.isArray(body.options)) {
        return sendError(reply, 400, 'validation_failed');
      }

      const channelId = body.channelId.trim();
      const question = body.question.trim();
      const cleanedOptions = body.options
        .map((o) => (typeof o === 'string' ? o.trim() : ''))
        .filter((o) => o.length > 0 && o.length <= 120)
        .slice(0, 10);

      if (!channelId || question.length === 0 || question.length > 300 || cleanedOptions.length < 2) {
        return sendError(reply, 400, 'validation_failed');
      }

      const userId = request.userId!;
      const access = resolveChannelAccess(userId, channelId, true);
      if (!access) {
        return sendError(reply, 403, 'forbidden');
      }

      const db = getDb();

      // Enforce channel slowmode on Space channels (moderators bypass)
      if (access.kind === 'space') {
        const chRow = db
          .select({ slowmodeSeconds: schema.channels.slowmodeSeconds })
          .from(schema.channels)
          .where(eq(schema.channels.id, channelId))
          .get();
        const slowmodeSeconds = chRow?.slowmodeSeconds ?? 0;
        if (slowmodeSeconds > 0) {
          const canBypassSlowmode =
            hasPermission(userId, access.spaceId, PermissionBits.MANAGE_MESSAGES, channelId)
            || hasPermission(userId, access.spaceId, PermissionBits.MANAGE_CHANNELS, channelId);
          if (!canBypassSlowmode) {
            const lastMsg = db
              .select({ createdAt: schema.messages.createdAt })
              .from(schema.messages)
              .where(
                and(
                  eq(schema.messages.channelId, channelId),
                  eq(schema.messages.userId, userId),
                  eq(schema.messages.type, 'user'),
                ),
              )
              .orderBy(sql`CAST(${schema.messages.id} AS INTEGER) DESC`)
              .limit(1)
              .get();
            if (lastMsg) {
              const remainingMs = slowmodeSeconds * 1000 - (Date.now() - lastMsg.createdAt);
              if (remainingMs > 0) {
                const secs = Math.max(1, Math.ceil(remainingMs / 1000));
                reply.header('Retry-After', String(secs));
                return sendError(reply, 429, 'slowmode_active', { seconds: secs });
              }
            }
          }
        }
      }

      const isAnonymous = body.isAnonymous === true;
      const hideResultsUntilClosed = body.hideResultsUntilClosed === true;
      const rawMax = typeof body.maxSelections === 'number' && Number.isFinite(body.maxSelections)
        ? Math.floor(body.maxSelections)
        : 1;
      // 0 = unlimited (up to all options); otherwise clamped to [1, options.length]
      const maxSelections = rawMax <= 0 ? 0 : Math.min(cleanedOptions.length, rawMax);

      let closesAt: number | null = null;
      if (typeof body.durationHours === 'number' && Number.isFinite(body.durationHours) && body.durationHours > 0) {
        const clampedHours = Math.min(8760, Math.max(1, Math.floor(body.durationHours)));
        closesAt = Date.now() + clampedHours * 3600 * 1000;
      }

      const pollId = crypto.randomUUID();
      const now = Date.now();

      db.insert(schema.polls)
        .values({
          id: pollId,
          channelId,
          spaceId: access.kind === 'space' ? access.spaceId : null,
          creatorId: userId,
          question,
          isAnonymous: isAnonymous ? 1 : 0,
          hideResultsUntilClosed: hideResultsUntilClosed ? 1 : 0,
          maxSelections,
          closesAt,
          createdAt: now,
        })
        .run();

      for (let i = 0; i < cleanedOptions.length; i++) {
        db.insert(schema.pollOptions)
          .values({
            id: crypto.randomUUID(),
            pollId,
            label: cleanedOptions[i]!,
            position: i,
          })
          .run();
      }

      const summary = buildPollSummary(pollId, userId);
      if (!summary) {
        return sendError(reply, 500, 'internal_error');
      }
      return reply.code(201).send(summary);
    },
  );

  // ─── Get a poll ────────────────────────────────────────────────────────────
  app.get<{ Params: { id: string } }>(
    '/api/polls/:id',
    { preHandler: authenticate },
    async (request, reply) => {
      const db = getDb();
      const poll = db.select().from(schema.polls).where(eq(schema.polls.id, request.params.id)).get();
      if (!poll) {
        return sendError(reply, 404, 'not_found');
      }

      const userId = request.userId!;
      const access = resolveChannelAccess(userId, poll.channelId, false);
      if (!access) {
        return sendError(reply, 403, 'forbidden');
      }

      const summary = buildPollSummary(poll.id, userId);
      if (!summary) {
        return sendError(reply, 404, 'not_found');
      }
      return reply.code(200).send(summary);
    },
  );

  // ─── Vote / update vote on a poll ──────────────────────────────────────────
  app.post<{ Params: { id: string }; Body: { optionIds: string[] } }>(
    '/api/polls/:id/vote',
    { preHandler: authenticate },
    async (request, reply) => {
      const db = getDb();
      const poll = db.select().from(schema.polls).where(eq(schema.polls.id, request.params.id)).get();
      if (!poll) {
        return sendError(reply, 404, 'not_found');
      }

      const userId = request.userId!;
      const access = resolveChannelAccess(userId, poll.channelId, false);
      if (!access) {
        return sendError(reply, 403, 'forbidden');
      }

      const now = Date.now();
      if (poll.closedAt !== null || (poll.closesAt !== null && poll.closesAt <= now)) {
        return sendError(reply, 400, 'validation_failed');
      }

      const requestedIds = Array.isArray(request.body?.optionIds)
        ? Array.from(new Set(request.body.optionIds.filter((x): x is string => typeof x === 'string')))
        : null;

      if (!requestedIds || (poll.maxSelections > 0 && requestedIds.length > poll.maxSelections)) {
        return sendError(reply, 400, 'validation_failed');
      }

      const validOptionIds = new Set(
        db
          .select({ id: schema.pollOptions.id })
          .from(schema.pollOptions)
          .where(eq(schema.pollOptions.pollId, poll.id))
          .all()
          .map((o) => o.id),
      );

      for (const optId of requestedIds) {
        if (!validOptionIds.has(optId)) {
          return sendError(reply, 400, 'validation_failed');
        }
      }

      // Replace user's votes atomically in a transaction so concurrent requests never collide
      db.transaction((tx) => {
        tx.delete(schema.pollVotes)
          .where(and(eq(schema.pollVotes.pollId, poll.id), eq(schema.pollVotes.userId, userId)))
          .run();

        for (const optId of requestedIds) {
          tx.insert(schema.pollVotes)
            .values({
              pollId: poll.id,
              optionId: optId,
              userId,
              createdAt: now,
            })
            .onConflictDoNothing()
            .run();
        }
      });

      const summary = buildPollSummary(poll.id, userId);
      if (!summary) {
        return sendError(reply, 404, 'not_found');
      }

      broadcastPollUpdated(summary);
      return reply.code(200).send(summary);
    },
  );

  // ─── Close a poll early ────────────────────────────────────────────────────
  app.post<{ Params: { id: string } }>(
    '/api/polls/:id/close',
    { preHandler: authenticate },
    async (request, reply) => {
      const db = getDb();
      const poll = db.select().from(schema.polls).where(eq(schema.polls.id, request.params.id)).get();
      if (!poll) {
        return sendError(reply, 404, 'not_found');
      }

      const userId = request.userId!;
      const isCreator = poll.creatorId === userId;
      const isAdmin = db
        .select({ isAdmin: schema.users.isAdmin })
        .from(schema.users)
        .where(eq(schema.users.id, userId))
        .get()?.isAdmin === 1;
      const canAccessPoll = isAdmin
        || (poll.spaceId
          ? Boolean(getMember(poll.spaceId, userId)) && hasPermission(userId, poll.spaceId, PermissionBits.VIEW_CHANNEL, poll.channelId)
          : isDmMember(poll.channelId, userId));
      const isSpaceMod = poll.spaceId
        ? hasPermission(userId, poll.spaceId, PermissionBits.MANAGE_MESSAGES, poll.channelId)
        : false;

      if (!isAdmin && (!canAccessPoll || (!isCreator && !isSpaceMod))) {
        return sendError(reply, 403, 'forbidden');
      }

      if (poll.closedAt === null) {
        db.update(schema.polls)
          .set({ closedAt: Date.now() })
          .where(eq(schema.polls.id, poll.id))
          .run();
      }

      const summary = buildPollSummary(poll.id, userId);
      if (!summary) {
        return sendError(reply, 404, 'not_found');
      }

      broadcastPollUpdated(summary);
      return reply.code(200).send(summary);
    },
  );
}

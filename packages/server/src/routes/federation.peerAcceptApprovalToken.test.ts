import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq } from 'drizzle-orm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from '../db/schema.js';
import { setWorkerId } from '../utils/snowflake.js';
import { buildFederationHeaders, verifySignature } from '../utils/federationAuth.js';

setWorkerId(1);

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type TestDb = ReturnType<typeof drizzle<typeof schema>>;
let sqlite: Database.Database;
let testDb: TestDb;

vi.mock('dns', () => ({
  default: { promises: { lookup: async () => [{ address: '93.184.216.34', family: 4 }] } },
}));

vi.mock('../db/index.js', () => ({
  getDb: () => testDb,
  getRawDb: () => sqlite,
  schema,
}));

vi.mock('../utils/auth.js', () => ({
  authenticate: async (req: { userId?: string }) => {
    req.userId = 'admin-user';
  },
  requireAdmin: async () => {},
}));

vi.mock('../ws/handler.js', () => ({
  connectionManager: {
    sendToAdmins: vi.fn(),
    getAllOnlineUserIds: () => [],
    sendToUser: vi.fn(),
    sendToDmMembers: vi.fn(),
  },
}));

vi.mock('../utils/federationPeerActivation.js', () => ({
  onPeerActivated: vi.fn(async () => undefined),
  onPeerDeactivated: vi.fn(async () => undefined),
}));

function applyMigrations(db: Database.Database): void {
  const migrationsDir = path.resolve(__dirname, '../../drizzle');
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
  for (const f of files) {
    const sqlText = fs.readFileSync(path.join(migrationsDir, f), 'utf8');
    const statements = sqlText.split(/-->\s*statement-breakpoint/);
    for (const stmt of statements) {
      const clean = stmt.trim();
      if (clean) db.exec(clean);
    }
  }
}

function seedInstanceSettings(autoAccept: 0 | 1): void {
  testDb.insert(schema.instanceSettings).values({
    id: 1,
    instanceName: 'Local Backspace',
    instanceId: 'test-epoch-local',
    autoAcceptPeering: autoAccept,
    registrationOpen: 1,
    updatedAt: Date.now(),
  }).run();
}

async function buildApp(): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const { federationRoutes } = await import('./federation.js');
  await app.register(federationRoutes);
  await app.ready();
  return app;
}

const KNOWN_TEST_SECRETS = [
  'a'.repeat(64),
  'b'.repeat(64),
  'c'.repeat(64),
  'd'.repeat(64),
  '1'.repeat(64),
  '2'.repeat(64),
  '6279706173732d73656372657400000000000000000000000000000000000000',
  '66726573682d7365637265740000000000000000000000000000000000000000',
];

describe('POST /api/federation/peer/accept — approval token verification', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    sqlite = new Database(':memory:');
    testDb = drizzle(sqlite, { schema });
    applyMigrations(sqlite);
    vi.stubGlobal('fetch', (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/api/federation/epoch')) {
        const h = (init?.headers ?? {}) as Record<string, string>;
        const sig = String(h['X-Federation-Signature'] ?? h['x-federation-signature'] ?? '').replace(/^sha256=/, '');
        const ts = Number(h['X-Federation-Timestamp'] ?? h['x-federation-timestamp']);
        const nonce = h['X-Federation-Nonce'] ?? h['x-federation-nonce'] ?? null;
        const bodyStr = String(init?.body ?? '{}');
        const matched = KNOWN_TEST_SECRETS.find((s) => verifySignature(bodyStr, sig, s, ts, nonce));
        if (matched) {
          const respBody = JSON.stringify({ instanceId: 'remote-epoch' });
          return new Response(respBody, {
            status: 200,
            headers: buildFederationHeaders(respBody, matched, new URL(u).origin),
          });
        }
        return new Response(JSON.stringify({ error: 'Invalid signature' }), { status: 401 });
      }
      throw new Error(`unexpected fetch ${u}`);
    }) as typeof globalThis.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function setupAutoAccept(value: 0 | 1): Promise<void> {
    seedInstanceSettings(value);
    app = await buildApp();
  }

  it('queueing path stores token on peer_approval_requests and returns it in the 202 body (autoAccept=0, no existing peer)', async () => {
    await setupAutoAccept(0);

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        instanceName: 'Remote',
      },
    });

    expect(response.statusCode).toBe(202);
    const body = response.json() as { queued: boolean; approvalToken?: string };
    expect(body.queued).toBe(true);
    expect(typeof body.approvalToken).toBe('string');
    expect(body.approvalToken).toMatch(/^[0-9a-f]{64}$/);

    const row = testDb.select().from(schema.peerApprovalRequests)
      .where(eq(schema.peerApprovalRequests.origin, 'https://remote.example')).get();
    expect(row?.approvalToken).toBe(body.approvalToken);
  });

  it('regenerates token on re-handshake (existing approval-request row gets new token)', async () => {
    await setupAutoAccept(0);

    const now = Date.now();
    const oldToken = 'old-token-' + 'a'.repeat(53);
    testDb.insert(schema.peerApprovalRequests).values({
      id: 'approval-old',
      origin: 'https://remote.example',
      instanceName: 'Remote',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      requestedAt: now - 1000,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      approvalToken: oldToken,
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '66726573682d7365637265740000000000000000000000000000000000000000',
        instanceName: 'Remote',
      },
    });

    expect(response.statusCode).toBe(202);
    const body = response.json() as { queued: boolean; approvalToken?: string };
    expect(body.approvalToken).toMatch(/^[0-9a-f]{64}$/);
    expect(body.approvalToken).not.toBe(oldToken);

    const row = testDb.select().from(schema.peerApprovalRequests)
      .where(eq(schema.peerApprovalRequests.origin, 'https://remote.example')).get();
    expect(row?.approvalToken).toBe(body.approvalToken);
    expect(row?.hmacSecret).toBe('66726573682d7365637265740000000000000000000000000000000000000000');
  });

  it('promotes awaiting_approval → active when token matches (autoAccept=0)', async () => {
    await setupAutoAccept(0);

    const token = 'a'.repeat(64);
    testDb.insert(schema.federationPeers).values({
      id: 'peer-pending',
      origin: 'https://remote.example',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      status: 'awaiting_approval',
      // Every row here models the admin-initiated handshake ('/peer/initiate'
      // → 202 → awaiting_approval). Without the admin provenance the accept
      // gate short-circuits before the token check these cases exercise.
      initiatedBy: 'admin',
      approvalToken: token,
      createdAt: Date.now(),
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '66726573682d7365637265740000000000000000000000000000000000000000',
        instanceName: 'Remote',
        approvalToken: token,
      },
    });

    expect(response.statusCode).toBe(200);
    const peer = testDb.select().from(schema.federationPeers)
      .where(eq(schema.federationPeers.origin, 'https://remote.example')).get();
    expect(peer?.status).toBe('active');
    expect(peer?.hmacSecret).toBe('66726573682d7365637265740000000000000000000000000000000000000000');
    expect(peer?.approvalToken).toBeNull();
  });

  it('on successful match, deletes any stale approval-request row for the same origin', async () => {
    await setupAutoAccept(0);
    const token = 'b'.repeat(64);
    const now = Date.now();
    testDb.insert(schema.federationPeers).values({
      id: 'peer-pending',
      origin: 'https://remote.example',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      status: 'awaiting_approval',
      // Every row here models the admin-initiated handshake ('/peer/initiate'
      // → 202 → awaiting_approval). Without the admin provenance the accept
      // gate short-circuits before the token check these cases exercise.
      initiatedBy: 'admin',
      approvalToken: token,
      createdAt: now,
    }).run();
    // Stale approval-request from a prior bypass attempt (e.g., bug-prone code path).
    testDb.insert(schema.peerApprovalRequests).values({
      id: 'stale-request',
      origin: 'https://remote.example',
      instanceName: 'Remote',
      hmacSecret: '6279706173732d73656372657400000000000000000000000000000000000000',
      requestedAt: now,
      expiresAt: now + 30 * 24 * 60 * 60 * 1000,
      approvalToken: 'stale-token',
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '66726573682d7365637265740000000000000000000000000000000000000000',
        approvalToken: token,
      },
    });

    expect(response.statusCode).toBe(200);
    const stale = testDb.select().from(schema.peerApprovalRequests)
      .where(eq(schema.peerApprovalRequests.origin, 'https://remote.example')).get();
    expect(stale).toBeUndefined();
  });

  it('autoAccept=0 + missing token → does NOT promote, queues new approval-request', async () => {
    await setupAutoAccept(0);
    const token = 'c'.repeat(64);
    testDb.insert(schema.federationPeers).values({
      id: 'peer-pending',
      origin: 'https://remote.example',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      status: 'awaiting_approval',
      // Every row here models the admin-initiated handshake ('/peer/initiate'
      // → 202 → awaiting_approval). Without the admin provenance the accept
      // gate short-circuits before the token check these cases exercise.
      initiatedBy: 'admin',
      approvalToken: token,
      createdAt: Date.now(),
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '6279706173732d73656372657400000000000000000000000000000000000000',
        // no approvalToken
      },
    });

    expect(response.statusCode).toBe(202);
    const body = response.json() as { queued: boolean; approvalToken?: string };
    expect(body.queued).toBe(true);
    expect(typeof body.approvalToken).toBe('string');

    // Existing awaiting_approval peer row UNCHANGED.
    const peer = testDb.select().from(schema.federationPeers)
      .where(eq(schema.federationPeers.origin, 'https://remote.example')).get();
    expect(peer?.status).toBe('awaiting_approval');
    expect(peer?.hmacSecret).toBe('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc');
    expect(peer?.approvalToken).toBe(token);

    // New approval-request row exists with a fresh token (different from the existing peer's).
    const req = testDb.select().from(schema.peerApprovalRequests)
      .where(eq(schema.peerApprovalRequests.origin, 'https://remote.example')).get();
    expect(req?.approvalToken).toBe(body.approvalToken);
    expect(req?.approvalToken).not.toBe(token);
  });

  it('autoAccept=0 + mismatched token → behaves the same as missing token (queues)', async () => {
    await setupAutoAccept(0);
    testDb.insert(schema.federationPeers).values({
      id: 'peer-pending',
      origin: 'https://remote.example',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      status: 'awaiting_approval',
      // Every row here models the admin-initiated handshake ('/peer/initiate'
      // → 202 → awaiting_approval). Without the admin provenance the accept
      // gate short-circuits before the token check these cases exercise.
      initiatedBy: 'admin',
      approvalToken: 'd'.repeat(64),
      createdAt: Date.now(),
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '6279706173732d73656372657400000000000000000000000000000000000000',
        approvalToken: 'e'.repeat(64),
      },
    });

    expect(response.statusCode).toBe(202);
    const peer = testDb.select().from(schema.federationPeers)
      .where(eq(schema.federationPeers.origin, 'https://remote.example')).get();
    expect(peer?.status).toBe('awaiting_approval');
  });

  it('autoAccept=0 + null stored token (legacy) + no inbound token → queues (does not promote)', async () => {
    await setupAutoAccept(0);
    testDb.insert(schema.federationPeers).values({
      id: 'peer-legacy',
      origin: 'https://remote.example',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      status: 'awaiting_approval',
      // Every row here models the admin-initiated handshake ('/peer/initiate'
      // → 202 → awaiting_approval). Without the admin provenance the accept
      // gate short-circuits before the token check these cases exercise.
      initiatedBy: 'admin',
      approvalToken: null,
      createdAt: Date.now(),
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '66726573682d7365637265740000000000000000000000000000000000000000',
      },
    });

    expect(response.statusCode).toBe(202);
    const peer = testDb.select().from(schema.federationPeers)
      .where(eq(schema.federationPeers.origin, 'https://remote.example')).get();
    expect(peer?.status).toBe('awaiting_approval');
  });

  it('autoAccept=1 + missing/mismatched token → fallback promotes (no security regression)', async () => {
    await setupAutoAccept(1);
    testDb.insert(schema.federationPeers).values({
      id: 'peer-pending',
      origin: 'https://remote.example',
      hmacSecret: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
      status: 'awaiting_approval',
      // Every row here models the admin-initiated handshake ('/peer/initiate'
      // → 202 → awaiting_approval). Without the admin provenance the accept
      // gate short-circuits before the token check these cases exercise.
      initiatedBy: 'admin',
      approvalToken: 'f'.repeat(64),
      createdAt: Date.now(),
    }).run();

    const response = await app.inject({
      method: 'POST',
      url: '/api/federation/peer/accept',
      payload: {
        sourceOrigin: 'https://remote.example',
        hmacSecret: '66726573682d7365637265740000000000000000000000000000000000000000',
        // no approvalToken
      },
    });

    expect(response.statusCode).toBe(200);
    const peer = testDb.select().from(schema.federationPeers)
      .where(eq(schema.federationPeers.origin, 'https://remote.example')).get();
    expect(peer?.status).toBe('active');
    expect(peer?.hmacSecret).toBe('66726573682d7365637265740000000000000000000000000000000000000000');
    expect(peer?.approvalToken).toBeNull();
  });
});

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { config } from '../config.js';
import { deleteUploadFile } from './fileCleanup.js';
import { validateExternalUrl } from './ssrf.js';

export interface OidcDiscoveryDoc {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
  jwks_uri: string;
}

export interface OidcClaims {
  sub: string;
  iss?: string;
  aud?: string | string[];
  exp?: number;
  nonce?: string;
  email?: string;
  preferred_username?: string;
  nickname?: string;
  name?: string;
  picture?: string;
  groups?: unknown;
  roles?: unknown;
  [key: string]: unknown;
}

interface PendingAuthState {
  codeVerifier: string;
  nonce: string;
  redirect: string;
  client: 'web' | 'desktop' | 'mobile';
  linkUserId: string | null;
  handoffId: string | null;
  expiresAt: number;
}

interface PendingOidcHandoff {
  pollToken: string;
  userCode: string;
  status: 'pending' | 'ready' | 'error';
  ticket?: string;
  redirect?: string;
  error?: string;
  expiresAt: number;
}

interface PendingLinkToken {
  userId: string;
  expiresAt: number;
}

interface PendingLoginTicket {
  userId: string;
  expiresAt: number;
}

interface PendingHandoffConfirmation {
  handoffId: string;
  userId: string;
  username: string;
  redirect: string;
  expectedUserCode: string;
  failedAttempts: number;
  expiresAt: number;
}

const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_HANDOFF_CODE_ATTEMPTS = 5;
const SHARP_AVATAR_LIMIT_INPUT_PIXELS = 50_000_000;

function generateHandoffUserCode(): string {
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i++) {
    raw += USER_CODE_ALPHABET[bytes[i]! % USER_CODE_ALPHABET.length]!;
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function normalizeUserCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

interface CachedDiscovery {
  doc: OidcDiscoveryDoc;
  expiresAt: number;
}

interface CachedJwks {
  keys: crypto.JsonWebKey[];
  expiresAt: number;
}

const DISCOVERY_TTL_MS = 15 * 60 * 1000;
const JWKS_TTL_MS = 15 * 60 * 1000;
const AUTH_STATE_TTL_MS = 5 * 60 * 1000;
const LINK_TOKEN_TTL_MS = 15 * 60 * 1000;
const LOGIN_TICKET_TTL_MS = 60 * 1000;
const HANDOFF_TTL_MS = 5 * 60 * 1000;
const HANDOFF_CONFIRM_TTL_MS = 3 * 60 * 1000;
const MAX_PENDING_HANDOFFS = 500;
const MAX_PENDING_MAP_ENTRIES = 2000;
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

const discoveryCache = new Map<string, CachedDiscovery>();
const jwksCache = new Map<string, CachedJwks>();
const pendingStates = new Map<string, PendingAuthState>();
const pendingLinkTokens = new Map<string, PendingLinkToken>();
const pendingLoginTickets = new Map<string, PendingLoginTicket>();
const pendingHandoffs = new Map<string, PendingOidcHandoff>();
const pendingHandoffConfirmations = new Map<string, PendingHandoffConfirmation>();

function evictOldestIfFull<K, V>(map: Map<K, V>, max: number): void {
  while (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export function normalizeIssuer(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isOidcConfigured(): boolean {
  return Boolean(config.oidc.enabled && config.oidc.issuerUrl && config.oidc.clientId);
}

export function resolvePublicBaseOrigin(requestOrigin?: string): string {
  if (config.publicOrigin) return config.publicOrigin.replace(/\/+$/, '');
  if (config.domain) return `https://${config.domain.replace(/\/+$/, '')}`;
  if (requestOrigin && /^https?:\/\//i.test(requestOrigin)) {
    return requestOrigin.replace(/\/+$/, '');
  }
  return `http://localhost:${config.port}`;
}

export function resolveOidcRedirectUri(requestOrigin?: string): string {
  if (config.oidc.redirectUri) return config.oidc.redirectUri;
  return `${resolvePublicBaseOrigin(requestOrigin)}/api/auth/oidc/callback`;
}

function sweepExpired(): void {
  const now = Date.now();
  for (const [k, v] of pendingStates) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  for (const [k, v] of pendingLinkTokens) {
    if (v.expiresAt <= now) pendingLinkTokens.delete(k);
  }
  for (const [k, v] of pendingLoginTickets) {
    if (v.expiresAt <= now) pendingLoginTickets.delete(k);
  }
  for (const [k, v] of pendingHandoffs) {
    if (v.expiresAt <= now) pendingHandoffs.delete(k);
  }
  for (const [k, v] of pendingHandoffConfirmations) {
    if (v.expiresAt <= now) pendingHandoffConfirmations.delete(k);
  }
}

export function createOidcAuthState(opts: {
  redirect?: string;
  client?: 'web' | 'desktop' | 'mobile';
  linkUserId?: string | null;
  handoffId?: string | null;
}): { state: string; nonce: string; codeChallenge: string } {
  sweepExpired();
  evictOldestIfFull(pendingStates, MAX_PENDING_MAP_ENTRIES);
  const state = crypto.randomBytes(24).toString('base64url');
  const nonce = crypto.randomBytes(24).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const safeRedirect = (() => {
    if (
      !opts.redirect
      || !opts.redirect.startsWith('/')
      || opts.redirect.startsWith('//')
      || opts.redirect.includes('\\')
      || /[\x00-\x1f\x7f]/.test(opts.redirect)
    ) {
      return '/channels/@me';
    }
    try {
      const parsed = new URL(opts.redirect, 'https://example.invalid');
      return parsed.origin === 'https://example.invalid' ? `${parsed.pathname}${parsed.search}${parsed.hash}` : '/channels/@me';
    } catch {
      return '/channels/@me';
    }
  })();

  pendingStates.set(state, {
    codeVerifier,
    nonce,
    redirect: safeRedirect,
    client: opts.client ?? 'web',
    linkUserId: opts.linkUserId ?? null,
    handoffId: opts.handoffId ?? null,
    expiresAt: Date.now() + AUTH_STATE_TTL_MS,
  });

  return { state, nonce, codeChallenge };
}

export function consumeOidcAuthState(state: string): PendingAuthState | null {
  sweepExpired();
  const entry = pendingStates.get(state);
  if (!entry) return null;
  pendingStates.delete(state);
  if (entry.expiresAt <= Date.now()) return null;
  return entry;
}

export function createAdminOidcLinkToken(userId: string): { token: string; expiresAt: number } {
  sweepExpired();
  evictOldestIfFull(pendingLinkTokens, MAX_PENDING_MAP_ENTRIES);
  const token = crypto.randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + LINK_TOKEN_TTL_MS;
  pendingLinkTokens.set(token, { userId, expiresAt });
  return { token, expiresAt };
}

export function consumeAdminOidcLinkToken(token: string): string | null {
  sweepExpired();
  const entry = pendingLinkTokens.get(token);
  if (!entry) return null;
  pendingLinkTokens.delete(token);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.userId;
}

export function createOidcLoginTicket(userId: string): string {
  sweepExpired();
  evictOldestIfFull(pendingLoginTickets, MAX_PENDING_MAP_ENTRIES);
  const ticket = crypto.randomBytes(32).toString('base64url');
  pendingLoginTickets.set(ticket, {
    userId,
    expiresAt: Date.now() + LOGIN_TICKET_TTL_MS,
  });
  return ticket;
}

export function createOidcHandoffConfirmation(opts: {
  handoffId: string;
  userId: string;
  username: string;
  redirect: string;
}): { confirmToken: string } | null {
  sweepExpired();
  const handoff = pendingHandoffs.get(opts.handoffId);
  if (!handoff || handoff.status !== 'pending' || handoff.expiresAt <= Date.now()) {
    return null;
  }
  evictOldestIfFull(pendingHandoffConfirmations, MAX_PENDING_HANDOFFS);
  const confirmToken = crypto.randomBytes(32).toString('base64url');
  pendingHandoffConfirmations.set(confirmToken, {
    handoffId: opts.handoffId,
    userId: opts.userId,
    username: opts.username,
    redirect: opts.redirect,
    expectedUserCode: normalizeUserCode(handoff.userCode),
    failedAttempts: 0,
    expiresAt: Date.now() + HANDOFF_CONFIRM_TTL_MS,
  });
  return { confirmToken };
}

export type ConsumeOidcHandoffConfirmationResult =
  | { ok: true; handoffId: string; userId: string; username: string; redirect: string }
  | { ok: false; reason: 'expired' | 'invalid_code'; remainingAttempts?: number; username?: string };

export function consumeOidcHandoffConfirmation(
  confirmToken: string,
  submittedUserCode: string | null | undefined,
  action: 'approve' | 'cancel' = 'approve',
): ConsumeOidcHandoffConfirmationResult {
  sweepExpired();
  if (!confirmToken) return { ok: false, reason: 'expired' };
  const entry = pendingHandoffConfirmations.get(confirmToken);
  if (!entry || entry.expiresAt <= Date.now()) {
    pendingHandoffConfirmations.delete(confirmToken);
    return { ok: false, reason: 'expired' };
  }
  if (action === 'cancel') {
    pendingHandoffConfirmations.delete(confirmToken);
    return {
      ok: true,
      handoffId: entry.handoffId,
      userId: entry.userId,
      username: entry.username,
      redirect: entry.redirect,
    };
  }
  const normalizedSubmitted = normalizeUserCode(String(submittedUserCode ?? ''));
  const expected = Buffer.from(entry.expectedUserCode, 'utf8');
  const actual = Buffer.from(normalizedSubmitted, 'utf8');
  const matched = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!matched) {
    entry.failedAttempts += 1;
    const remainingAttempts = MAX_HANDOFF_CODE_ATTEMPTS - entry.failedAttempts;
    if (remainingAttempts <= 0) {
      pendingHandoffConfirmations.delete(confirmToken);
      return { ok: false, reason: 'expired' };
    }
    return { ok: false, reason: 'invalid_code', remainingAttempts, username: entry.username };
  }
  pendingHandoffConfirmations.delete(confirmToken);
  return {
    ok: true,
    handoffId: entry.handoffId,
    userId: entry.userId,
    username: entry.username,
    redirect: entry.redirect,
  };
}

export function consumeOidcLoginTicket(ticket: string): string | null {
  sweepExpired();
  const entry = pendingLoginTickets.get(ticket);
  if (!entry) return null;
  pendingLoginTickets.delete(ticket);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.userId;
}

export function createOidcHandoff(): { handoffId: string; pollToken: string; userCode: string; expiresInMs: number } {
  sweepExpired();
  // Cap map size against abuse by evicting the oldest entry if full.
  if (pendingHandoffs.size >= MAX_PENDING_HANDOFFS) {
    const oldest = pendingHandoffs.keys().next().value;
    if (oldest) pendingHandoffs.delete(oldest);
  }
  const handoffId = crypto.randomBytes(24).toString('base64url');
  const pollToken = crypto.randomBytes(24).toString('base64url');
  const userCode = generateHandoffUserCode();
  pendingHandoffs.set(handoffId, {
    pollToken,
    userCode,
    status: 'pending',
    expiresAt: Date.now() + HANDOFF_TTL_MS,
  });
  return { handoffId, pollToken, userCode, expiresInMs: HANDOFF_TTL_MS };
}

export function hasActiveOidcHandoff(handoffId: string): boolean {
  sweepExpired();
  const entry = pendingHandoffs.get(handoffId);
  return Boolean(entry && entry.status === 'pending' && entry.expiresAt > Date.now());
}

export function completeOidcHandoff(handoffId: string, payload: { ticket: string; redirect: string }): boolean {
  sweepExpired();
  const entry = pendingHandoffs.get(handoffId);
  if (!entry || entry.expiresAt <= Date.now() || entry.status !== 'pending') return false;
  entry.status = 'ready';
  entry.ticket = payload.ticket;
  entry.redirect = payload.redirect;
  return true;
}

export function failOidcHandoff(handoffId: string, error: string): boolean {
  sweepExpired();
  const entry = pendingHandoffs.get(handoffId);
  if (!entry || entry.expiresAt <= Date.now() || entry.status !== 'pending') return false;
  entry.status = 'error';
  entry.error = error;
  return true;
}

export type OidcHandoffPollResult =
  | { status: 'pending' }
  | { status: 'ready'; ticket: string; redirect: string }
  | { status: 'error'; error: string };

export function pollOidcHandoff(handoffId: string, pollToken: string): OidcHandoffPollResult | null {
  sweepExpired();
  const entry = pendingHandoffs.get(handoffId);
  if (!entry || entry.expiresAt <= Date.now()) return null;

  const expected = Buffer.from(entry.pollToken, 'utf8');
  const actual = Buffer.from(pollToken, 'utf8');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    return null;
  }

  if (entry.status === 'ready' && entry.ticket) {
    pendingHandoffs.delete(handoffId);
    return { status: 'ready', ticket: entry.ticket, redirect: entry.redirect ?? '/channels/@me' };
  }
  if (entry.status === 'error') {
    pendingHandoffs.delete(handoffId);
    return { status: 'error', error: entry.error ?? 'generic' };
  }
  return { status: 'pending' };
}

export async function fetchOidcDiscovery(issuerUrl: string): Promise<OidcDiscoveryDoc> {
  const normalized = normalizeIssuer(issuerUrl);
  const cached = discoveryCache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.doc;
  }

  const discoveryUrl = `${normalized}/.well-known/openid-configuration`;
  const res = await fetch(discoveryUrl, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`OIDC discovery failed (${res.status}) at ${discoveryUrl}`);
  }
  const doc = (await res.json()) as Partial<OidcDiscoveryDoc>;
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) {
    throw new Error('OIDC discovery document is missing required endpoints');
  }

  const fullDoc: OidcDiscoveryDoc = {
    issuer: doc.issuer ? normalizeIssuer(doc.issuer) : normalized,
    authorization_endpoint: doc.authorization_endpoint,
    token_endpoint: doc.token_endpoint,
    userinfo_endpoint: doc.userinfo_endpoint,
    jwks_uri: doc.jwks_uri,
  };
  discoveryCache.set(normalized, { doc: fullDoc, expiresAt: Date.now() + DISCOVERY_TTL_MS });
  return fullDoc;
}

async function fetchJwks(jwksUri: string, forceRefresh = false): Promise<crypto.JsonWebKey[]> {
  const cached = jwksCache.get(jwksUri);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.keys;
  }
  const res = await fetch(jwksUri, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch OIDC JWKS (${res.status})`);
  }
  const body = (await res.json()) as { keys?: crypto.JsonWebKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(jwksUri, { keys, expiresAt: Date.now() + JWKS_TTL_MS });
  return keys;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const buf = Buffer.from(segment, 'base64url');
  return JSON.parse(buf.toString('utf8')) as T;
}

function verifyJwtSignatureWithJwk(
  signingInput: string,
  signature: Buffer,
  alg: string,
  jwk: crypto.JsonWebKey,
): boolean {
  const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  switch (alg) {
    case 'RS256':
      return crypto.verify('RSA-SHA256', Buffer.from(signingInput), publicKey, signature);
    case 'RS384':
      return crypto.verify('RSA-SHA384', Buffer.from(signingInput), publicKey, signature);
    case 'RS512':
      return crypto.verify('RSA-SHA512', Buffer.from(signingInput), publicKey, signature);
    case 'PS256':
      return crypto.verify('RSA-SHA256', Buffer.from(signingInput), {
        key: publicKey,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 32,
      }, signature);
    case 'PS384':
      return crypto.verify('RSA-SHA384', Buffer.from(signingInput), {
        key: publicKey,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 48,
      }, signature);
    case 'PS512':
      return crypto.verify('RSA-SHA512', Buffer.from(signingInput), {
        key: publicKey,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: 64,
      }, signature);
    case 'ES256':
      return crypto.verify('SHA256', Buffer.from(signingInput), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
    case 'ES384':
      return crypto.verify('SHA384', Buffer.from(signingInput), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
    case 'ES512':
      return crypto.verify('SHA512', Buffer.from(signingInput), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature);
    default:
      return false;
  }
}

export async function verifyIdToken(
  idToken: string,
  opts: { issuer: string; clientId: string; nonce: string; jwksUri: string },
): Promise<OidcClaims> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed OIDC id_token');
  }
  const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  const payload = decodeBase64UrlJson<OidcClaims>(payloadSeg);
  const alg = header.alg ?? '';
  if (!alg || alg === 'none') {
    throw new Error('Unsupported OIDC id_token algorithm');
  }

  const signingInput = `${headerSeg}.${payloadSeg}`;
  const signature = Buffer.from(sigSeg, 'base64url');

  const tryVerify = (keys: crypto.JsonWebKey[]): boolean => {
    const candidates = header.kid
      ? keys.filter((k) => (k as { kid?: string }).kid === header.kid)
      : keys;
    for (const jwk of candidates) {
      try {
        if (verifyJwtSignatureWithJwk(signingInput, signature, alg, jwk)) {
          return true;
        }
      } catch {
        // Try next candidate key
      }
    }
    return false;
  };

  let keys = await fetchJwks(opts.jwksUri, false);
  let verified = tryVerify(keys);
  if (!verified) {
    keys = await fetchJwks(opts.jwksUri, true);
    verified = tryVerify(keys);
  }
  if (!verified) {
    throw new Error('OIDC id_token signature verification failed');
  }

  const expectedIssuer = normalizeIssuer(opts.issuer);
  const tokenIssuer = payload.iss ? normalizeIssuer(payload.iss) : '';
  if (!tokenIssuer || tokenIssuer !== expectedIssuer) {
    throw new Error(`OIDC issuer mismatch: expected ${expectedIssuer}, got ${tokenIssuer}`);
  }

  const audList = Array.isArray(payload.aud) ? payload.aud : (payload.aud ? [payload.aud] : []);
  if (!audList.includes(opts.clientId)) {
    throw new Error('OIDC audience mismatch');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp + 60 < nowSec) {
    throw new Error('OIDC id_token expired');
  }

  if (payload.nonce !== opts.nonce) {
    throw new Error('OIDC nonce mismatch');
  }

  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('OIDC id_token missing sub claim');
  }

  return payload;
}

export function extractOidcGroups(claims: Record<string, unknown>, primaryClaim: string): string[] {
  const candidates = [primaryClaim, 'groups', 'roles'];
  const collected = new Set<string>();

  for (const key of candidates) {
    const raw = claims[key];
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (typeof item === 'string' && item.trim()) {
          collected.add(item.trim());
        }
      }
    } else if (typeof raw === 'string' && raw.trim()) {
      for (const part of raw.split(/[,\s]+/)) {
        if (part.trim()) collected.add(part.trim());
      }
    }
  }

  return Array.from(collected);
}

export function matchesAdminGroups(userGroups: string[], adminGroups: readonly string[]): boolean {
  if (adminGroups.length === 0 || userGroups.length === 0) return false;
  const adminSet = new Set(adminGroups.map((g) => g.trim().toLowerCase()).filter(Boolean));
  return userGroups.some((g) => adminSet.has(g.trim().toLowerCase()));
}

export function sanitizeOidcUsername(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 26);
  if (cleaned.length >= 3) return cleaned;
  return `user_${cleaned || 'oidc'}`.slice(0, 26);
}

export type SyncOidcAvatarReason =
  | 'disabled'
  | 'no_source'
  | 'auth_required'
  | 'fetch_failed'
  | 'unchanged';

function resolveStoredPictureSourceUrl(pictureUrl: string | undefined, issuerUrl?: string): string | null {
  if (!pictureUrl || typeof pictureUrl !== 'string') return null;
  const trimmed = pictureUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return 'data:image/inline';
  try {
    const parsed = issuerUrl ? new URL(trimmed, `${normalizeIssuer(issuerUrl)}/`) : new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // ignore malformed URL
  }
  return null;
}

export async function syncOidcAvatar(opts: {
  userId: string;
  pictureUrl: string | undefined;
  currentAvatar: string | null;
  lastSourceUrl: string | null;
  issuerUrl?: string;
  accessToken?: string;
  userSyncEnabled?: boolean;
  manual?: boolean;
}): Promise<{
  avatar: string | null;
  lastAvatarSourceUrl: string | null;
  updated: boolean;
  reason?: SyncOidcAvatarReason;
}> {
  const {
    userId,
    pictureUrl,
    currentAvatar,
    lastSourceUrl,
    issuerUrl,
    accessToken,
    userSyncEnabled = true,
    manual = false,
  } = opts;

  if (!manual && (!config.oidc.syncAvatar || !userSyncEnabled)) {
    const preservedSource = resolveStoredPictureSourceUrl(pictureUrl, issuerUrl) ?? lastSourceUrl;
    return { avatar: currentAvatar, lastAvatarSourceUrl: preservedSource, updated: false, reason: 'disabled' };
  }

  if (!pictureUrl || typeof pictureUrl !== 'string' || !pictureUrl.trim()) {
    return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'no_source' };
  }

  const trimmedUrl = pictureUrl.trim();

  // Support inline data:image/*;base64,... avatars returned by some IdPs
  let rawBytes: Buffer;
  let storedSourceUrl = trimmedUrl;

  if (trimmedUrl.startsWith('data:image/')) {
    const match = /^data:image\/[a-zA-Z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)$/.exec(trimmedUrl);
    if (!match?.[1]) {
      return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'no_source' };
    }
    rawBytes = Buffer.from(match[1], 'base64');
    if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_AVATAR_BYTES) {
      return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
    }
    storedSourceUrl = 'data:image/inline';
  } else {
    let parsedUrl: URL;
    try {
      parsedUrl = issuerUrl ? new URL(trimmedUrl, `${normalizeIssuer(issuerUrl)}/`) : new URL(trimmedUrl);
    } catch {
      console.warn('[OIDC] Invalid picture URL:', pictureUrl);
      return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'no_source' };
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'no_source' };
    }
    storedSourceUrl = parsedUrl.toString();

    // Note: Providers like Pocket ID / Authentik use a stable URL even after the user
    // changes their profile picture. Always bypass HTTP caches and deduplicate by SHA-256
    // hash of the processed WebP bytes.
    try {
      let issuerOrigin: string | null = null;
      if (issuerUrl) {
        try {
          issuerOrigin = new URL(issuerUrl).origin;
        } catch {
          issuerOrigin = null;
        }
      }

      const isAllowedAvatarTarget = async (target: URL): Promise<boolean> => {
        if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
        if (target.username || target.password) return false;
        if (issuerOrigin && target.origin === issuerOrigin) return true;
        try {
          await validateExternalUrl(target.toString());
          return true;
        } catch {
          return false;
        }
      };

      if (!(await isAllowedAvatarTarget(parsedUrl))) {
        return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false };
      }

      const fetchAvatarWithSafeRedirects = async (
        initialUrl: URL,
        headers: Record<string, string>,
      ): Promise<Response | null> => {
        let current = initialUrl;
        for (let hop = 0; hop < 4; hop++) {
          if (!(await isAllowedAvatarTarget(current))) return null;
          const response = await fetch(current.toString(), {
            headers,
            signal: AbortSignal.timeout(8000),
            redirect: 'manual',
          });
          if (response.status >= 300 && response.status < 400) {
            const loc = response.headers.get('location');
            if (!loc) return null;
            let nextUrl: URL;
            try {
              nextUrl = new URL(loc, current);
            } catch {
              return null;
            }
            // Strip Authorization header on cross-origin redirect
            if (headers.Authorization && nextUrl.origin !== current.origin) {
              const { Authorization: _drop, ...rest } = headers;
              void _drop;
              headers = rest;
            }
            current = nextUrl;
            continue;
          }
          return response;
        }
        return null;
      };

      const baseHeaders: Record<string, string> = {
        Accept: 'image/webp,image/png,image/jpeg,image/gif,image/*;q=0.8',
        'Cache-Control': 'no-cache, no-store',
        Pragma: 'no-cache',
      };
      let res = await fetchAvatarWithSafeRedirects(parsedUrl, baseHeaders);

      // If the provider protects the picture endpoint on the same origin, retry with the OIDC access_token.
      if (res && (res.status === 401 || res.status === 403) && accessToken && issuerOrigin && parsedUrl.origin === issuerOrigin) {
        res = await fetchAvatarWithSafeRedirects(parsedUrl, {
          ...baseHeaders,
          Authorization: `Bearer ${accessToken}`,
        });
      }

      if (!res || !res.ok) {
        if (res) {
          console.warn('[OIDC] Avatar download returned HTTP status:', res.status);
          if (res.status === 401 || res.status === 403) {
            return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'auth_required' };
          }
        }
        return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
      }

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      // Reject obvious HTML/JSON error pages, but allow image/* and application/octet-stream (sharp validates actual image bytes).
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        console.warn(`[OIDC] Avatar endpoint returned non-image content-type "${contentType}"`);
        return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
      }

      const contentLength = Number(res.headers.get('content-length') ?? '0');
      if (contentLength > MAX_AVATAR_BYTES) {
        return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
      }

      // Stream response with a hard byte ceiling (MED-5) instead of unbounded arrayBuffer().
      if (res.body) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value) continue;
            totalBytes += value.byteLength;
            if (totalBytes > MAX_AVATAR_BYTES) {
              await reader.cancel().catch(() => {});
              return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        if (totalBytes === 0) {
          return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
        }
        rawBytes = Buffer.concat(chunks, totalBytes);
      } else {
        const arrayBuf = await res.arrayBuffer();
        if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_AVATAR_BYTES) {
          return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
        }
        rawBytes = Buffer.from(arrayBuf);
      }
    } catch (err) {
      console.warn('[OIDC] Avatar download failed (continuing login):', err);
      return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
    }
  }

  try {
    const webpBuffer = await sharp(rawBytes, { limitInputPixels: SHARP_AVATAR_LIMIT_INPUT_PIXELS })
      .resize(512, 512, { fit: 'cover', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toBuffer();

    if (!fs.existsSync(config.uploadDir)) {
      fs.mkdirSync(config.uploadDir, { recursive: true });
    }

    const hash = crypto.createHash('sha256').update(webpBuffer).digest('hex').slice(0, 12);
    // Store bare filename in users.avatar (matching routes/users.ts & federation conventions)
    const filename = `oidc-avatar-${userId}-${hash}.webp`;
    const filepath = path.join(config.uploadDir, filename);

    const normalizedCurrent = currentAvatar?.startsWith('/api/uploads/')
      ? currentAvatar.slice('/api/uploads/'.length)
      : currentAvatar;

    if (!fs.existsSync(filepath)) {
      fs.writeFileSync(filepath, webpBuffer);
    }

    if (normalizedCurrent && normalizedCurrent !== filename && normalizedCurrent.startsWith('oidc-avatar-')) {
      deleteUploadFile(path.basename(normalizedCurrent));
    }

    const updated = normalizedCurrent !== filename;
    return {
      avatar: filename,
      lastAvatarSourceUrl: storedSourceUrl,
      updated,
      ...(updated ? {} : { reason: 'unchanged' as const }),
    };
  } catch (err) {
    console.warn('[OIDC] Avatar sync failed (continuing login):', err);
    return { avatar: currentAvatar, lastAvatarSourceUrl: lastSourceUrl, updated: false, reason: 'fetch_failed' };
  }
}

import { eq, like, lte, isNotNull } from 'drizzle-orm';
import { isIP } from 'node:net';
import { getDb, schema } from '../db/index.js';
import { generateSnowflake } from './snowflake.js';

const MS_PER_DAY = 86_400_000;
const DEFAULT_EVASION_BAN_DAYS = Math.max(
  1,
  Number.parseInt(process.env.IP_BAN_DEFAULT_DAYS || '7', 10) || 7,
);
const MAX_LAST_KNOWN_USER_IPS = 10_000;
const lastKnownIpByUser = new Map<string, string>();

/**
 * Records the last known non-loopback client IP for a user in memory.
 * Capped at 10,000 entries, evicting the oldest entry when full.
 */
export function recordUserClientIp(userId: string, rawIp: string | undefined | null): void {
  if (!userId) return;
  const ip = normalizeClientIp(rawIp);
  if (!ip || ip === '127.0.0.1' || ip === '::1' || !isValidIpOrCidr(ip)) return;
  if (lastKnownIpByUser.has(userId)) {
    lastKnownIpByUser.delete(userId);
  } else if (lastKnownIpByUser.size >= MAX_LAST_KNOWN_USER_IPS) {
    const oldestKey = lastKnownIpByUser.keys().next().value;
    if (oldestKey !== undefined) lastKnownIpByUser.delete(oldestKey);
  }
  lastKnownIpByUser.set(userId, ip);
}

/**
 * Returns the last recorded client IP for a user, or null if none is known.
 */
export function getLastKnownUserIp(userId: string): string | null {
  return lastKnownIpByUser.get(userId) ?? null;
}

function ipv4ToBigInt(ip: string): bigint | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function ipv6ToBigInt(ip: string): bigint | null {
  let normalized = ip.toLowerCase();
  const zoneIdx = normalized.indexOf('%');
  if (zoneIdx !== -1) normalized = normalized.slice(0, zoneIdx);

  // Convert trailing IPv4 dotted quad if present (e.g. ::ffff:192.0.2.1)
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const v4Val = ipv4ToBigInt(normalized.slice(lastColon + 1));
    if (v4Val === null) return null;
    const hi = Number((v4Val >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4Val & 0xffffn).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = normalized.split('::');
  if (doubleColonParts.length > 2) return null;

  let groups: string[];
  if (doubleColonParts.length === 2) {
    const left = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
    const right = doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<string>(missing).fill('0'), ...right];
  } else {
    groups = normalized.split(':');
    if (groups.length !== 8) return null;
  }

  let value = 0n;
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    value = (value << 16n) | BigInt(Number.parseInt(g, 16));
  }
  return value;
}

export function ipMatchesCidr(rawIp: string, rawCidr: string): boolean {
  const ip = normalizeClientIp(rawIp);
  const cidr = normalizeClientIp(rawCidr);
  if (!ip || !cidr) return false;
  const slashIdx = cidr.indexOf('/');
  if (slashIdx === -1) return ip === cidr;

  const netAddr = cidr.slice(0, slashIdx);
  const prefixStr = cidr.slice(slashIdx + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);

  const ipFamily = isIP(ip);
  const netFamily = isIP(netAddr);
  if (ipFamily === 0 || ipFamily !== netFamily) return false;

  if (ipFamily === 4) {
    if (prefix < 0 || prefix > 32) return false;
    if (prefix === 0) return true;
    const ipVal = ipv4ToBigInt(ip);
    const netVal = ipv4ToBigInt(netAddr);
    if (ipVal === null || netVal === null) return false;
    const shift = BigInt(32 - prefix);
    return (ipVal >> shift) === (netVal >> shift);
  }

  if (prefix < 0 || prefix > 128) return false;
  if (prefix === 0) return true;
  const ipVal = ipv6ToBigInt(ip);
  const netVal = ipv6ToBigInt(netAddr);
  if (ipVal === null || netVal === null) return false;
  const shift = BigInt(128 - prefix);
  return (ipVal >> shift) === (netVal >> shift);
}

export interface ActiveIpBan {
  id: string;
  ip: string;
  reason: string | null;
  bannedBy: string | null;
  sourceUserId: string | null;
  durationDays: number | null;
  expiresAt: number | null;
  createdAt: number;
}

/**
 * Normalizes IPv4-mapped IPv6 addresses (`::ffff:1.2.3.4` → `1.2.3.4`) and trims whitespace.
 */
export function normalizeClientIp(rawIp: string | undefined | null): string {
  if (!rawIp) return '';
  let ip = rawIp.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice('::ffff:'.length);
  }
  return ip;
}

/**
 * Validates a bare IPv4/IPv6 address or CIDR notation (`ip/prefix`).
 */
export function isValidIpOrCidr(value: string): boolean {
  const normalized = normalizeClientIp(value);
  if (!normalized) return false;
  const slashIdx = normalized.indexOf('/');
  if (slashIdx === -1) {
    return isIP(normalized) !== 0;
  }
  const addr = normalized.slice(0, slashIdx);
  const prefixStr = normalized.slice(slashIdx + 1);
  if (!/^\d{1,3}$/.test(prefixStr)) return false;
  const prefix = Number(prefixStr);
  const family = isIP(addr);
  if (family === 4) return prefix >= 0 && prefix <= 32;
  if (family === 6) return prefix >= 0 && prefix <= 128;
  return false;
}

/**
 * Deletes expired IP bans so automatic day-based rotation cleans up cleanly.
 */
export function pruneExpiredIpBans(now = Date.now()): number {
  const db = getDb();
  const res = db
    .delete(schema.ipBans)
    .where(lte(schema.ipBans.expiresAt, now))
    .run();
  return res.changes;
}

export function isIpBanned(rawIp: string): { banned: boolean; reason: string | null; expiresAt: number | null } {
  const ip = normalizeClientIp(rawIp);
  if (!ip) return { banned: false, reason: null, expiresAt: null };
  const db = getDb();
  const now = Date.now();
  const row = db.select().from(schema.ipBans).where(eq(schema.ipBans.ip, ip)).get();
  if (row) {
    if (row.expiresAt !== null && row.expiresAt <= now) {
      db.delete(schema.ipBans).where(eq(schema.ipBans.id, row.id)).run();
    } else {
      return { banned: true, reason: row.reason ?? null, expiresAt: row.expiresAt ?? null };
    }
  }

  // Evaluate CIDR subnet bans (`ip/prefix`) when exact match misses
  const cidrRows = db.select().from(schema.ipBans).where(like(schema.ipBans.ip, '%/%')).all();
  for (const cidrRow of cidrRows) {
    if (cidrRow.expiresAt !== null && cidrRow.expiresAt <= now) {
      db.delete(schema.ipBans).where(eq(schema.ipBans.id, cidrRow.id)).run();
      continue;
    }
    if (ipMatchesCidr(ip, cidrRow.ip)) {
      return { banned: true, reason: cidrRow.reason ?? null, expiresAt: cidrRow.expiresAt ?? null };
    }
  }
  return { banned: false, reason: null, expiresAt: null };
}

export function banIp(params: {
  ip: string;
  reason?: string | null;
  bannedBy?: string | null;
  sourceUserId?: string | null;
  durationDays?: number | null;
}): ActiveIpBan {
  const ip = normalizeClientIp(params.ip);
  const now = Date.now();
  const durationDays =
    params.durationDays !== undefined && params.durationDays !== null && params.durationDays > 0
      ? Math.round(params.durationDays)
      : null;
  const expiresAt = durationDays !== null ? now + durationDays * MS_PER_DAY : null;
  const reason = params.reason?.trim() || null;

  const db = getDb();
  const existing = db.select().from(schema.ipBans).where(eq(schema.ipBans.ip, ip)).get();
  if (existing) {
    db.update(schema.ipBans)
      .set({
        reason,
        bannedBy: params.bannedBy ?? existing.bannedBy,
        sourceUserId: params.sourceUserId ?? existing.sourceUserId,
        durationDays,
        expiresAt,
        createdAt: now,
      })
      .where(eq(schema.ipBans.id, existing.id))
      .run();
    return {
      id: existing.id,
      ip,
      reason,
      bannedBy: params.bannedBy ?? existing.bannedBy ?? null,
      sourceUserId: params.sourceUserId ?? existing.sourceUserId ?? null,
      durationDays,
      expiresAt,
      createdAt: now,
    };
  }

  const id = generateSnowflake();
  db.insert(schema.ipBans)
    .values({
      id,
      ip,
      reason,
      bannedBy: params.bannedBy ?? null,
      sourceUserId: params.sourceUserId ?? null,
      durationDays,
      expiresAt,
      createdAt: now,
    })
    .run();

  return {
    id,
    ip,
    reason,
    bannedBy: params.bannedBy ?? null,
    sourceUserId: params.sourceUserId ?? null,
    durationDays,
    expiresAt,
    createdAt: now,
  };
}

/**
 * Automatically bans a new IP when a previously banned account attempts to log in or connect.
 */
export function autoBanEvadingAccount(rawIp: string, userId: string, durationDays = DEFAULT_EVASION_BAN_DAYS): ActiveIpBan | null {
  const ip = normalizeClientIp(rawIp);
  if (!ip || ip === '127.0.0.1' || ip === '::1') return null;
  return banIp({
    ip,
    reason: 'Auto-ban: banned account login attempt',
    sourceUserId: userId,
    durationDays,
  });
}

export function listActiveIpBans(): ActiveIpBan[] {
  pruneExpiredIpBans();
  const db = getDb();
  return db
    .select()
    .from(schema.ipBans)
    .all()
    .map((r) => ({
      id: r.id,
      ip: r.ip,
      reason: r.reason ?? null,
      bannedBy: r.bannedBy ?? null,
      sourceUserId: r.sourceUserId ?? null,
      durationDays: r.durationDays ?? null,
      expiresAt: r.expiresAt ?? null,
      createdAt: r.createdAt,
    }));
}

export function unbanIpById(id: string): boolean {
  const db = getDb();
  const res = db.delete(schema.ipBans).where(eq(schema.ipBans.id, id)).run();
  return res.changes > 0;
}

/**
 * Deletes all active IP and account-sentinel bans associated with a source user ID.
 */
export function unbanUserBySourceId(userId: string): number {
  const db = getDb();
  const res = db.delete(schema.ipBans).where(eq(schema.ipBans.sourceUserId, userId)).run();
  return res.changes;
}

/**
 * Formats active IP bans for OPNsense Firewall Alias ("URL Table (IPs)") — one IP/CIDR per line.
 */
export function formatIpBansForOpnsense(): string {
  const bans = listActiveIpBans().filter((b) => isValidIpOrCidr(b.ip));
  const lines = [
    '# Balacopapo active IP bans (OPNsense URL Table Alias format)',
    ...bans.map((b) => b.ip),
  ];
  return lines.join('\n') + '\n';
}

/**
 * Formats active IP bans for Nginx (`include` block) — `deny <ip>;` per line.
 */
export function formatIpBansForNginx(): string {
  const bans = listActiveIpBans().filter((b) => isValidIpOrCidr(b.ip));
  const lines = [
    '# Balacopapo active IP bans (Nginx deny rules)',
    ...bans.map((b) => `deny ${b.ip};`),
  ];
  return lines.join('\n') + '\n';
}

/**
 * Returns whether a user has an active IP ban linked to them (used to detect evasion).
 */
export function isUserSourceOfActiveIpBan(userId: string): boolean {
  pruneExpiredIpBans();
  const db = getDb();
  const row = db
    .select({ id: schema.ipBans.id })
    .from(schema.ipBans)
    .where(eq(schema.ipBans.sourceUserId, userId))
    .get();
  return !!row;
}

export { isNotNull };

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isPrivateLanHttpUrl } from './dlna.js';
import { appDataDir, cacheDir, settingsFile } from './paths.js';
import { readBuildInfo, type UpdateChannel } from './updater.js';

export interface BotProfile {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  /** Vazio = todos os canais de voz do Espaço. */
  channelIds: string[];
  botName: string;
  botAvatarUrl: string;
  discordBotToken: string;
  discordGuildId: string;
  discordChannelId: string;
  bridgeBalacopapoChannelId: string;
  discordToBalacopapoVolume: number;
  balacopapoToDiscordVolume: number;
  bridgeBotName: string;
  bridgeBotAvatarUrl: string;
}

export interface PublicBotProfile {
  id: string;
  name: string;
  isActive: boolean;
  baseUrl: string;
  hasApiKey: boolean;
  channelIds: string[];
  botName: string;
  botAvatarUrl: string;
  discordTokenSet: boolean;
  discordGuildId: string;
  discordChannelId: string;
  bridgeBalacopapoChannelId: string;
  discordToBalacopapoVolume: number;
  balacopapoToDiscordVolume: number;
  bridgeBotName: string;
  bridgeBotAvatarUrl: string;
}

export interface GlobalSettings {
  cacheMaxMb: number;
  idleLeaveSec: number;
  navidromeUrl: string;
  navidromeUser: string;
  navidromePassword: string;
  updateChannel: UpdateChannel;
  dlnaManualUrls: string[];
}

export interface SettingsStore extends GlobalSettings {
  version: 2;
  activeProfileId: string;
  profiles: BotProfile[];
}

export interface SettingsBackup {
  format: 'balacopapo-utilidades-config';
  version: 2;
  exportedAt: string;
  settings: SettingsStore;
}

export interface EncryptedSettingsBackup {
  format: 'balacopapo-utilidades-config-encrypted';
  version: 2;
  kdf: 'scrypt';
  kdfParams: { N: number; r: number; p: number };
  cipher: 'aes-256-gcm';
  exportedAt: string;
  salt: string;
  iv: string;
  tag: string;
  ciphertext: string;
}

const BACKUP_AAD = Buffer.from('balacopapo-utilidades-config:v2', 'utf8');
const BACKUP_SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const BACKUP_MIN_PASSWORD_LEN = 4;

export interface Settings extends GlobalSettings {
  baseUrl: string;
  apiKey: string;
  /** Vazio = todos os canais de voz do Espaço. */
  channelIds: string[];
  botName: string;
  botAvatarUrl: string;
  discordBotToken: string;
  discordGuildId: string;
  discordChannelId: string;
  bridgeBalacopapoChannelId: string;
  discordToBalacopapoVolume: number;
  balacopapoToDiscordVolume: number;
  bridgeBotName: string;
  bridgeBotAvatarUrl: string;
}

export const MAX_PROFILES = 50;
const DEFAULT_UPDATE_CHANNEL: UpdateChannel = readBuildInfo().channel;

export const DEFAULT_PROFILE: BotProfile = {
  id: 'default',
  name: 'Perfil Padrão',
  baseUrl: '',
  apiKey: '',
  channelIds: [],
  botName: 'Balacopapo Música',
  botAvatarUrl: '',
  discordBotToken: '',
  discordGuildId: '',
  discordChannelId: '',
  bridgeBalacopapoChannelId: '',
  discordToBalacopapoVolume: 100,
  balacopapoToDiscordVolume: 100,
  bridgeBotName: 'Ponte Discord',
  bridgeBotAvatarUrl: '',
};

export const DEFAULT_GLOBALS: GlobalSettings = {
  cacheMaxMb: 2048,
  idleLeaveSec: 300,
  navidromeUrl: '',
  navidromeUser: '',
  navidromePassword: '',
  updateChannel: DEFAULT_UPDATE_CHANNEL,
  dlnaManualUrls: [],
};

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: DEFAULT_PROFILE.baseUrl,
  apiKey: DEFAULT_PROFILE.apiKey,
  channelIds: DEFAULT_PROFILE.channelIds,
  botName: DEFAULT_PROFILE.botName,
  botAvatarUrl: DEFAULT_PROFILE.botAvatarUrl,
  ...DEFAULT_GLOBALS,
  discordBotToken: DEFAULT_PROFILE.discordBotToken,
  discordGuildId: DEFAULT_PROFILE.discordGuildId,
  discordChannelId: DEFAULT_PROFILE.discordChannelId,
  bridgeBalacopapoChannelId: DEFAULT_PROFILE.bridgeBalacopapoChannelId,
  discordToBalacopapoVolume: DEFAULT_PROFILE.discordToBalacopapoVolume,
  balacopapoToDiscordVolume: DEFAULT_PROFILE.balacopapoToDiscordVolume,
  bridgeBotName: DEFAULT_PROFILE.bridgeBotName,
  bridgeBotAvatarUrl: DEFAULT_PROFILE.bridgeBotAvatarUrl,
};

const MASKED_SECRET_RE = /^[•*\u2022]+$/;

export function isMaskedSecret(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length === 0 || MASKED_SECRET_RE.test(trimmed);
}

function clampBridgeVolume(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.max(0, Math.min(200, value)));
}

function normalizeDlnaManualUrls(raw: unknown, fallback: string[]): string[] {
  if (!Array.isArray(raw)) return fallback;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || !isPrivateLanHttpUrl(trimmed)) continue;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
      if (result.length >= 50) break;
    }
  }
  return result;
}

function normalizeBaseUrl(raw: unknown, fallback: string): string {
  let baseUrl = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : fallback;
  if (baseUrl) {
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('A URL deve começar com http:// ou https://');
    try {
      baseUrl = new URL(baseUrl).origin;
    } catch {
      throw new Error('URL da instância inválida');
    }
  }
  return baseUrl;
}

function normalizeAvatarUrl(raw: unknown, fallback: string, errMessage: string): string {
  const clean = typeof raw === 'string' ? raw.trim() : fallback;
  if (clean && !/^https?:\/\//i.test(clean)) {
    throw new Error(errMessage);
  }
  return clean.slice(0, 500);
}

export function normalizeGlobals(input: Partial<GlobalSettings>, base: GlobalSettings = DEFAULT_GLOBALS): GlobalSettings {
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : def);
  let navidromeUrl =
    typeof input.navidromeUrl === 'string' ? input.navidromeUrl.trim().replace(/\/+$/, '') : base.navidromeUrl;
  if (navidromeUrl) {
    if (!/^https?:\/\//i.test(navidromeUrl)) {
      throw new Error('A URL do Navidrome deve começar com http:// ou https://');
    }
    try {
      const parsed = new URL(navidromeUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('A URL do Navidrome deve começar com http:// ou https://');
      }
      const cleanPath = parsed.pathname.replace(/\/+$/, '');
      navidromeUrl = `${parsed.origin}${cleanPath}`;
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('A URL do Navidrome')) throw err;
      throw new Error('URL do Navidrome inválida');
    }
  }
  const navidromeUser =
    typeof input.navidromeUser === 'string' ? input.navidromeUser.trim().slice(0, 128) : base.navidromeUser;
  const navidromePassword =
    typeof input.navidromePassword === 'string' && !isMaskedSecret(input.navidromePassword)
      ? input.navidromePassword.slice(0, 256)
      : base.navidromePassword;
  const updateChannel: UpdateChannel =
    input.updateChannel === 'alpha'
      ? 'alpha'
      : input.updateChannel === 'stable'
        ? 'stable'
        : base.updateChannel;
  const dlnaManualUrls = normalizeDlnaManualUrls(input.dlnaManualUrls, base.dlnaManualUrls);

  return {
    cacheMaxMb: num(input.cacheMaxMb, base.cacheMaxMb),
    idleLeaveSec: num(input.idleLeaveSec, base.idleLeaveSec),
    navidromeUrl,
    navidromeUser,
    navidromePassword,
    updateChannel,
    dlnaManualUrls,
  };
}

export function normalizeProfile(
  input: Partial<BotProfile>,
  base: BotProfile = DEFAULT_PROFILE,
  options?: { requireNonEmptyName?: boolean },
): BotProfile {
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim().slice(0, 64) : base.id;
  let name = base.name;
  if (input.name !== undefined) {
    const trimmed = typeof input.name === 'string' ? input.name.trim() : '';
    if (!trimmed) {
      if (options?.requireNonEmptyName) {
        throw new Error('Informe um nome para o perfil');
      }
    } else {
      name = trimmed.slice(0, 64);
    }
  }
  const baseUrl = normalizeBaseUrl(input.baseUrl, base.baseUrl);
  const apiKey =
    typeof input.apiKey === 'string' && !isMaskedSecret(input.apiKey)
      ? input.apiKey.trim()
      : base.apiKey;
  const botAvatarUrl = normalizeAvatarUrl(
    input.botAvatarUrl,
    base.botAvatarUrl,
    'A URL da foto do bot deve começar com http:// ou https://',
  );
  const bridgeBotAvatarUrl = normalizeAvatarUrl(
    input.bridgeBotAvatarUrl,
    base.bridgeBotAvatarUrl,
    'A URL da foto da ponte deve começar com http:// ou https://',
  );
  const discordBotToken =
    typeof input.discordBotToken === 'string' && !isMaskedSecret(input.discordBotToken)
      ? input.discordBotToken.trim().slice(0, 256)
      : base.discordBotToken;
  const discordGuildId =
    typeof input.discordGuildId === 'string' ? input.discordGuildId.trim().slice(0, 64) : base.discordGuildId;
  const discordChannelId =
    typeof input.discordChannelId === 'string' ? input.discordChannelId.trim().slice(0, 64) : base.discordChannelId;
  const bridgeBalacopapoChannelId =
    typeof input.bridgeBalacopapoChannelId === 'string'
      ? input.bridgeBalacopapoChannelId.trim().slice(0, 64)
      : base.bridgeBalacopapoChannelId;
  const bridgeBotName = (
    typeof input.bridgeBotName === 'string' && input.bridgeBotName.trim()
      ? input.bridgeBotName.trim()
      : base.bridgeBotName
  ).slice(0, 48);
  const botName = (
    typeof input.botName === 'string' && input.botName.trim() ? input.botName.trim() : base.botName
  ).slice(0, 48);

  return {
    id,
    name,
    baseUrl,
    apiKey,
    channelIds: Array.isArray(input.channelIds)
      ? input.channelIds.filter((c): c is string => typeof c === 'string' && c.length > 0)
      : [...base.channelIds],
    botName,
    botAvatarUrl,
    discordBotToken,
    discordGuildId,
    discordChannelId,
    bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: clampBridgeVolume(input.discordToBalacopapoVolume, base.discordToBalacopapoVolume),
    balacopapoToDiscordVolume: clampBridgeVolume(input.balacopapoToDiscordVolume, base.balacopapoToDiscordVolume),
    bridgeBotName,
    bridgeBotAvatarUrl,
  };
}

export function normalizeSettings(input: Partial<Settings>, base: Settings = DEFAULT_SETTINGS): Settings {
  const globals = normalizeGlobals(input, base);
  const profileBase: BotProfile = {
    id: DEFAULT_PROFILE.id,
    name: DEFAULT_PROFILE.name,
    baseUrl: base.baseUrl,
    apiKey: base.apiKey,
    channelIds: base.channelIds,
    botName: base.botName,
    botAvatarUrl: base.botAvatarUrl,
    discordBotToken: base.discordBotToken,
    discordGuildId: base.discordGuildId,
    discordChannelId: base.discordChannelId,
    bridgeBalacopapoChannelId: base.bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: base.discordToBalacopapoVolume,
    balacopapoToDiscordVolume: base.balacopapoToDiscordVolume,
    bridgeBotName: base.bridgeBotName,
    bridgeBotAvatarUrl: base.bridgeBotAvatarUrl,
  };
  const prof = normalizeProfile(input, profileBase);
  return {
    baseUrl: prof.baseUrl,
    apiKey: prof.apiKey,
    channelIds: prof.channelIds,
    botName: prof.botName,
    botAvatarUrl: prof.botAvatarUrl,
    ...globals,
    discordBotToken: prof.discordBotToken,
    discordGuildId: prof.discordGuildId,
    discordChannelId: prof.discordChannelId,
    bridgeBalacopapoChannelId: prof.bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: prof.discordToBalacopapoVolume,
    balacopapoToDiscordVolume: prof.balacopapoToDiscordVolume,
    bridgeBotName: prof.bridgeBotName,
    bridgeBotAvatarUrl: prof.bridgeBotAvatarUrl,
  };
}

export function toPublicProfile(profile: BotProfile, activeProfileId: string): PublicBotProfile {
  return {
    id: profile.id,
    name: profile.name,
    isActive: profile.id === activeProfileId,
    baseUrl: profile.baseUrl,
    hasApiKey: Boolean(profile.apiKey),
    channelIds: [...profile.channelIds],
    botName: profile.botName,
    botAvatarUrl: profile.botAvatarUrl,
    discordTokenSet: Boolean(profile.discordBotToken),
    discordGuildId: profile.discordGuildId,
    discordChannelId: profile.discordChannelId,
    bridgeBalacopapoChannelId: profile.bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: profile.discordToBalacopapoVolume,
    balacopapoToDiscordVolume: profile.balacopapoToDiscordVolume,
    bridgeBotName: profile.bridgeBotName,
    bridgeBotAvatarUrl: profile.bridgeBotAvatarUrl,
  };
}

export function getActiveProfile(store: SettingsStore): BotProfile {
  return store.profiles.find((p) => p.id === store.activeProfileId) ?? store.profiles[0]!;
}

export function storeToActiveSettings(store: SettingsStore): Settings {
  const active = getActiveProfile(store);
  return {
    baseUrl: active.baseUrl,
    apiKey: active.apiKey,
    channelIds: [...active.channelIds],
    botName: active.botName,
    botAvatarUrl: active.botAvatarUrl,
    cacheMaxMb: store.cacheMaxMb,
    idleLeaveSec: store.idleLeaveSec,
    navidromeUrl: store.navidromeUrl,
    navidromeUser: store.navidromeUser,
    navidromePassword: store.navidromePassword,
    updateChannel: store.updateChannel,
    dlnaManualUrls: [...store.dlnaManualUrls],
    discordBotToken: active.discordBotToken,
    discordGuildId: active.discordGuildId,
    discordChannelId: active.discordChannelId,
    bridgeBalacopapoChannelId: active.bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: active.discordToBalacopapoVolume,
    balacopapoToDiscordVolume: active.balacopapoToDiscordVolume,
    bridgeBotName: active.bridgeBotName,
    bridgeBotAvatarUrl: active.bridgeBotAvatarUrl,
  };
}

export function createProfileInStore(
  store: SettingsStore,
  input: Partial<BotProfile>,
): { store: SettingsStore; profile: BotProfile } {
  if (store.profiles.length >= MAX_PROFILES) {
    throw new Error(`Limite máximo de ${MAX_PROFILES} perfis atingido`);
  }
  const existingIds = new Set(store.profiles.map((p) => p.id));
  let id = crypto.randomBytes(6).toString('hex');
  while (existingIds.has(id)) {
    id = crypto.randomBytes(6).toString('hex');
  }
  const derivedName =
    typeof input.name === 'string'
      ? input.name
      : typeof input.botName === 'string' && input.botName.trim()
        ? input.botName.trim()
        : `Perfil ${store.profiles.length + 1}`;
  const profile = normalizeProfile(
    { ...input, id, name: derivedName },
    { ...DEFAULT_PROFILE, id, name: `Perfil ${store.profiles.length + 1}` },
    { requireNonEmptyName: true },
  );
  return {
    store: {
      ...store,
      profiles: [...store.profiles, profile],
    },
    profile,
  };
}

export function updateProfileInStore(
  store: SettingsStore,
  id: string,
  patch: Partial<BotProfile>,
): { store: SettingsStore; profile: BotProfile } {
  const idx = store.profiles.findIndex((p) => p.id === id);
  if (idx < 0) {
    throw new Error('Perfil não encontrado');
  }
  const current = store.profiles[idx]!;
  const updated = normalizeProfile(
    { ...patch, id: current.id },
    current,
    { requireNonEmptyName: patch.name !== undefined },
  );
  const profiles = [...store.profiles];
  profiles[idx] = updated;
  return {
    store: {
      ...store,
      profiles,
    },
    profile: updated,
  };
}

export function deleteProfileInStore(store: SettingsStore, id: string): SettingsStore {
  const idx = store.profiles.findIndex((p) => p.id === id);
  if (idx < 0) {
    throw new Error('Perfil não encontrado');
  }
  if (store.profiles.length <= 1) {
    throw new Error('Não é possível remover o único perfil existente');
  }
  const remaining = store.profiles.filter((p) => p.id !== id);
  const activeProfileId = store.activeProfileId === id ? remaining[0]!.id : store.activeProfileId;
  return {
    ...store,
    activeProfileId,
    profiles: remaining,
  };
}

export function setActiveProfileInStore(store: SettingsStore, id: string): SettingsStore {
  if (!store.profiles.some((p) => p.id === id)) {
    throw new Error('Perfil não encontrado');
  }
  return {
    ...store,
    activeProfileId: id,
  };
}

function normalizeRawStore(raw: unknown): SettingsStore {
  if (!raw || typeof raw !== 'object') {
    return {
      version: 2,
      activeProfileId: DEFAULT_PROFILE.id,
      profiles: [{ ...DEFAULT_PROFILE, channelIds: [] }],
      ...DEFAULT_GLOBALS,
      dlnaManualUrls: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const globals = normalizeGlobals(obj as Partial<GlobalSettings>, DEFAULT_GLOBALS);

  if (!Array.isArray(obj.profiles)) {
    // Migração v1 -> v2 preservando integralmente todos os campos existentes
    const v1 = obj as Partial<Settings>;
    const migratedName =
      typeof v1.botName === 'string' && v1.botName.trim() ? v1.botName.trim().slice(0, 64) : 'Perfil Principal';
    const migrated = normalizeProfile(
      {
        ...v1,
        id: 'default',
        name: migratedName,
      },
      { ...DEFAULT_PROFILE, id: 'default', name: migratedName },
    );
    return {
      version: 2,
      activeProfileId: migrated.id,
      profiles: [migrated],
      ...globals,
    };
  }

  const profiles: BotProfile[] = [];
  const seenIds = new Set<string>();
  for (const item of obj.profiles) {
    if (!item || typeof item !== 'object') continue;
    try {
      const p = normalizeProfile(item as Partial<BotProfile>, DEFAULT_PROFILE);
      let pid = p.id || `p-${profiles.length + 1}`;
      if (seenIds.has(pid)) {
        pid = crypto.randomBytes(6).toString('hex');
      }
      seenIds.add(pid);
      profiles.push({ ...p, id: pid });
      if (profiles.length >= MAX_PROFILES) break;
    } catch {
      /* ignora perfil malformado */
    }
  }
  if (profiles.length === 0) {
    profiles.push({ ...DEFAULT_PROFILE, channelIds: [] });
  }
  const requestedActive = typeof obj.activeProfileId === 'string' ? obj.activeProfileId : '';
  const activeProfileId = profiles.some((p) => p.id === requestedActive) ? requestedActive : profiles[0]!.id;

  return {
    version: 2,
    activeProfileId,
    profiles,
    ...globals,
  };
}

function applyEnvFallbacksToStore(store: SettingsStore, env: NodeJS.ProcessEnv): SettingsStore {
  const active = getActiveProfile(store);
  let nextActive = active;
  let nextGlobals: GlobalSettings = {
    cacheMaxMb: store.cacheMaxMb,
    idleLeaveSec: store.idleLeaveSec,
    navidromeUrl: store.navidromeUrl,
    navidromeUser: store.navidromeUser,
    navidromePassword: store.navidromePassword,
    updateChannel: store.updateChannel,
    dlnaManualUrls: store.dlnaManualUrls,
  };

  if (!nextActive.baseUrl && env.BALACOPAPO_URL) {
    try {
      nextActive = normalizeProfile({ baseUrl: env.BALACOPAPO_URL }, nextActive);
    } catch {
      nextActive = { ...nextActive, baseUrl: env.BALACOPAPO_URL.trim().replace(/\/+$/, '') };
    }
  }
  if (!nextActive.apiKey && env.BALACOPAPO_API_KEY) {
    nextActive = { ...nextActive, apiKey: env.BALACOPAPO_API_KEY.trim() };
  }
  if (!nextActive.discordBotToken && env.DISCORD_BOT_TOKEN) {
    nextActive = { ...nextActive, discordBotToken: env.DISCORD_BOT_TOKEN.trim().slice(0, 256) };
  }
  if (!nextGlobals.navidromeUrl && env.NAVIDROME_URL) {
    try {
      nextGlobals = normalizeGlobals({ navidromeUrl: env.NAVIDROME_URL }, nextGlobals);
    } catch {
      /* ignora URL de ambiente inválida */
    }
  }
  if (!nextGlobals.navidromeUser && env.NAVIDROME_USER) {
    nextGlobals = { ...nextGlobals, navidromeUser: env.NAVIDROME_USER.trim().slice(0, 128) };
  }
  if (!nextGlobals.navidromePassword && env.NAVIDROME_PASSWORD) {
    nextGlobals = { ...nextGlobals, navidromePassword: env.NAVIDROME_PASSWORD.slice(0, 256) };
  }

  if (nextActive === active) {
    return { ...store, ...nextGlobals };
  }
  return {
    ...store,
    ...nextGlobals,
    profiles: store.profiles.map((p) => (p.id === active.id ? nextActive : p)),
  };
}

export function exportSettingsBackup(store: SettingsStore): SettingsBackup {
  const normalized = normalizeRawStore(store);
  return {
    format: 'balacopapo-utilidades-config',
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: normalized,
  };
}

export function isEncryptedSettingsBackup(raw: unknown): raw is EncryptedSettingsBackup {
  return (
    Boolean(raw) &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    (raw as Record<string, unknown>).format === 'balacopapo-utilidades-config-encrypted'
  );
}

export function encryptSettingsBackup(store: SettingsStore, password: string): EncryptedSettingsBackup {
  if (typeof password !== 'string' || password.length < BACKUP_MIN_PASSWORD_LEN) {
    throw new Error(`Informe uma senha com pelo menos ${BACKUP_MIN_PASSWORD_LEN} caracteres para criptografar o backup.`);
  }
  const plain = exportSettingsBackup(store);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32, BACKUP_SCRYPT_PARAMS);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(BACKUP_AAD);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  key.fill(0);

  return {
    format: 'balacopapo-utilidades-config-encrypted',
    version: 2,
    kdf: 'scrypt',
    kdfParams: { ...BACKUP_SCRYPT_PARAMS },
    cipher: 'aes-256-gcm',
    exportedAt: plain.exportedAt,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptSettingsBackup(raw: EncryptedSettingsBackup, password: string): SettingsStore {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Este arquivo de backup está criptografado. Informe a senha para importar.');
  }
  if (raw.kdf !== 'scrypt' || raw.cipher !== 'aes-256-gcm') {
    throw new Error('Formato de criptografia do backup não suportado.');
  }
  if (
    typeof raw.salt !== 'string' ||
    typeof raw.iv !== 'string' ||
    typeof raw.tag !== 'string' ||
    typeof raw.ciphertext !== 'string'
  ) {
    throw new Error('Arquivo de backup criptografado incompleto ou corrompido.');
  }

  const params = raw.kdfParams ?? BACKUP_SCRYPT_PARAMS;
  const N = typeof params.N === 'number' && params.N >= 1024 && params.N <= 131072 ? params.N : BACKUP_SCRYPT_PARAMS.N;
  const r = typeof params.r === 'number' && params.r >= 1 && params.r <= 16 ? params.r : BACKUP_SCRYPT_PARAMS.r;
  const p = typeof params.p === 'number' && params.p >= 1 && params.p <= 4 ? params.p : BACKUP_SCRYPT_PARAMS.p;

  const salt = Buffer.from(raw.salt, 'base64');
  const iv = Buffer.from(raw.iv, 'base64');
  const tag = Buffer.from(raw.tag, 'base64');
  const ciphertext = Buffer.from(raw.ciphertext, 'base64');
  if (salt.length < 8 || iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
    throw new Error('Arquivo de backup criptografado inválido ou corrompido.');
  }

  const key = crypto.scryptSync(password, salt, 32, { N, r, p });
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(BACKUP_AAD);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed: unknown = JSON.parse(decrypted);
    return parseImportedSettingsBackup(parsed);
  } catch {
    throw new Error('Senha incorreta ou arquivo de backup corrompido.');
  } finally {
    key.fill(0);
  }
}

export function parseImportedSettingsBackup(raw: unknown, password?: string): SettingsStore {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Arquivo de backup inválido: esperado um objeto JSON.');
  }
  if (isEncryptedSettingsBackup(raw)) {
    return decryptSettingsBackup(raw, password ?? '');
  }
  const obj = raw as Record<string, unknown>;
  const payload =
    obj.format === 'balacopapo-utilidades-config' && obj.settings && typeof obj.settings === 'object'
      ? obj.settings
      : obj;

  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Arquivo de backup inválido: seção "settings" ausente ou corrompida.');
  }
  const rec = payload as Record<string, unknown>;
  const hasKnownShape =
    Array.isArray(rec.profiles) ||
    typeof rec.baseUrl === 'string' ||
    typeof rec.apiKey === 'string' ||
    typeof rec.navidromeUrl === 'string' ||
    typeof rec.discordBotToken === 'string' ||
    typeof rec.botName === 'string';
  if (!hasKnownShape) {
    throw new Error('Arquivo de backup inválido: nenhuma configuração reconhecida do Balacopapo Utilidades.');
  }
  if (Array.isArray(rec.profiles) && rec.profiles.length === 0) {
    throw new Error('Arquivo de backup inválido: a lista de perfis está vazia.');
  }
  return normalizeRawStore(rec);
}

const AT_REST_ENC_PREFIX = 'enc:v1:';

function secretKeyFile(home: string): string {
  return path.join(path.dirname(settingsFile(home)), '.secret-key');
}

async function loadOrCreateSecretKey(home: string): Promise<Buffer> {
  const keyPath = secretKeyFile(home);
  try {
    const raw = (await fs.readFile(keyPath, 'utf8')).trim();
    const buf = Buffer.from(raw, 'hex');
    if (buf.length === 32) return buf;
  } catch {
    // Key file not created yet
  }
  const key = crypto.randomBytes(32);
  await fs.mkdir(path.dirname(keyPath), { recursive: true, mode: 0o700 });
  await fs.writeFile(keyPath, key.toString('hex'), { mode: 0o600 });
  return key;
}

function encryptSecretAtRest(plaintext: string, key: Buffer): string {
  if (!plaintext) return '';
  if (plaintext.startsWith(AT_REST_ENC_PREFIX)) return plaintext;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${AT_REST_ENC_PREFIX}${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
}

function decryptSecretAtRest(value: string, key: Buffer | null): string {
  if (!value || !value.startsWith(AT_REST_ENC_PREFIX)) return value;
  if (!key) return '';
  const parts = value.slice(AT_REST_ENC_PREFIX.length).split('.');
  if (parts.length !== 3) return '';
  try {
    const iv = Buffer.from(parts[0]!, 'base64url');
    const tag = Buffer.from(parts[1]!, 'base64url');
    const ct = Buffer.from(parts[2]!, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export async function loadSettingsStore(
  home = appDataDir(),
  env: NodeJS.ProcessEnv = process.env,
): Promise<SettingsStore> {
  let raw: unknown = null;
  try {
    raw = JSON.parse(await fs.readFile(settingsFile(home), 'utf8'));
  } catch {
    /* sem arquivo ainda */
  }
  const store = normalizeRawStore(raw);
  let key: Buffer | null = null;
  try {
    const keyRaw = (await fs.readFile(secretKeyFile(home), 'utf8')).trim();
    const keyBuf = Buffer.from(keyRaw, 'hex');
    if (keyBuf.length === 32) key = keyBuf;
  } catch {
    key = null;
  }
  // Security (MED-19): transparently decrypt secrets encrypted at rest while
  // still reading legacy plaintext settings.json files seamlessly.
  const decrypted: SettingsStore = {
    ...store,
    navidromePassword: decryptSecretAtRest(store.navidromePassword, key),
    profiles: store.profiles.map((p) => ({
      ...p,
      apiKey: decryptSecretAtRest(p.apiKey, key),
      discordBotToken: decryptSecretAtRest(p.discordBotToken, key),
    })),
  };
  return applyEnvFallbacksToStore(decrypted, env);
}

export async function saveSettingsStore(store: SettingsStore, home = appDataDir()): Promise<void> {
  const dir = path.dirname(settingsFile(home));
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const key = await loadOrCreateSecretKey(home);
  // Security (MED-19): never persist apiKey, discordBotToken, or navidromePassword
  // in plaintext on disk — encrypt them with AES-256-GCM using the 0o600 local key.
  const protectedStore: SettingsStore = {
    ...store,
    navidromePassword: encryptSecretAtRest(store.navidromePassword, key),
    profiles: store.profiles.map((p) => ({
      ...p,
      apiKey: encryptSecretAtRest(p.apiKey, key),
      discordBotToken: encryptSecretAtRest(p.discordBotToken, key),
    })),
  };
  await fs.writeFile(settingsFile(home), JSON.stringify(protectedStore, null, 2), { mode: 0o600 });
}

export async function loadSettings(home = appDataDir(), env: NodeJS.ProcessEnv = process.env): Promise<Settings> {
  const store = await loadSettingsStore(home, env);
  return storeToActiveSettings(store);
}

export async function saveSettings(s: Settings, home = appDataDir(), profileName?: string): Promise<void> {
  // Read-modify-write sem env fallbacks para preservar perfis inativos intactos em disco
  const store = await loadSettingsStore(home, {});
  const globals = normalizeGlobals(s, store);
  const active = getActiveProfile(store);
  const updatedActive = normalizeProfile(
    {
      ...s,
      id: active.id,
      name: typeof profileName === 'string' && profileName.trim() ? profileName.trim() : active.name,
    },
    active,
  );
  const nextStore: SettingsStore = {
    version: 2,
    activeProfileId: store.activeProfileId,
    profiles: store.profiles.map((p) => (p.id === active.id ? updatedActive : p)),
    ...globals,
  };
  await saveSettingsStore(nextStore, home);
}

export interface UtilitiesConfig {
  baseUrl: string;
  apiKey: string;
  channelIds: string[];
  botName: string;
  botAvatarUrl: string;
  ytdlpPath: string;
  ffmpegPath: string;
  cacheDir: string;
  cacheMaxBytes: number;
  pollIntervalMs: number;
  idleLeaveSec: number;
  navidromeUrl: string;
  navidromeUser: string;
  navidromePassword: string;
  updateChannel: UpdateChannel;
  dlnaManualUrls: string[];
  discordBotToken: string;
  discordGuildId: string;
  discordChannelId: string;
  bridgeBalacopapoChannelId: string;
  discordToBalacopapoVolume: number;
  balacopapoToDiscordVolume: number;
  bridgeBotName: string;
  bridgeBotAvatarUrl: string;
}

export function buildConfig(
  s: Settings,
  tools: { ytdlpPath: string; ffmpegPath: string },
  home = appDataDir(),
): UtilitiesConfig {
  if (!s.baseUrl) throw new Error('Informe a URL da instância');
  if (!s.apiKey) throw new Error('Informe a chave de API do Espaço');
  return {
    baseUrl: s.baseUrl,
    apiKey: s.apiKey,
    channelIds: s.channelIds,
    botName: s.botName,
    botAvatarUrl: s.botAvatarUrl,
    ytdlpPath: tools.ytdlpPath,
    ffmpegPath: tools.ffmpegPath,
    cacheDir: cacheDir(home),
    cacheMaxBytes: s.cacheMaxMb * 1024 * 1024,
    pollIntervalMs: 1000,
    idleLeaveSec: s.idleLeaveSec,
    navidromeUrl: s.navidromeUrl,
    navidromeUser: s.navidromeUser,
    navidromePassword: s.navidromePassword,
    updateChannel: s.updateChannel,
    dlnaManualUrls: s.dlnaManualUrls,
    discordBotToken: s.discordBotToken,
    discordGuildId: s.discordGuildId,
    discordChannelId: s.discordChannelId,
    bridgeBalacopapoChannelId: s.bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: s.discordToBalacopapoVolume,
    balacopapoToDiscordVolume: s.balacopapoToDiscordVolume,
    bridgeBotName: s.bridgeBotName,
    bridgeBotAvatarUrl: s.bridgeBotAvatarUrl,
  };
}

import fs from 'node:fs/promises';
import path from 'node:path';
import { isPrivateLanHttpUrl } from './dlna.js';
import { appDataDir, cacheDir, settingsFile } from './paths.js';
import { readBuildInfo, type UpdateChannel } from './updater.js';

export interface Settings {
  baseUrl: string;
  apiKey: string;
  /** Vazio = todos os canais de voz do Espaço. */
  channelIds: string[];
  botName: string;
  botAvatarUrl: string;
  cacheMaxMb: number;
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

const DEFAULT_UPDATE_CHANNEL: UpdateChannel = readBuildInfo().channel;

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: '',
  apiKey: '',
  channelIds: [],
  botName: 'Balacopapo Música',
  botAvatarUrl: '',
  cacheMaxMb: 2048,
  idleLeaveSec: 300,
  navidromeUrl: '',
  navidromeUser: '',
  navidromePassword: '',
  updateChannel: DEFAULT_UPDATE_CHANNEL,
  dlnaManualUrls: [],
  discordBotToken: '',
  discordGuildId: '',
  discordChannelId: '',
  bridgeBalacopapoChannelId: '',
  discordToBalacopapoVolume: 100,
  balacopapoToDiscordVolume: 100,
  bridgeBotName: 'Ponte Discord',
  bridgeBotAvatarUrl: '',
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

export function normalizeSettings(input: Partial<Settings>, base: Settings = DEFAULT_SETTINGS): Settings {
  const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : def);
  let baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim().replace(/\/+$/, '') : base.baseUrl;
  if (baseUrl) {
    if (!/^https?:\/\//i.test(baseUrl)) throw new Error('A URL deve começar com http:// ou https://');
    try {
      baseUrl = new URL(baseUrl).origin;
    } catch {
      throw new Error('URL da instância inválida');
    }
  }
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
  const rawAvatar = typeof input.botAvatarUrl === 'string' ? input.botAvatarUrl.trim() : base.botAvatarUrl;
  if (rawAvatar && !/^https?:\/\//i.test(rawAvatar)) {
    throw new Error('A URL da foto do bot deve começar com http:// ou https://');
  }
  const rawBridgeAvatar =
    typeof input.bridgeBotAvatarUrl === 'string' ? input.bridgeBotAvatarUrl.trim() : base.bridgeBotAvatarUrl;
  if (rawBridgeAvatar && !/^https?:\/\//i.test(rawBridgeAvatar)) {
    throw new Error('A URL da foto da ponte deve começar com http:// ou https://');
  }
  const navidromeUser =
    typeof input.navidromeUser === 'string' ? input.navidromeUser.trim().slice(0, 128) : base.navidromeUser;
  const navidromePassword =
    typeof input.navidromePassword === 'string' && !isMaskedSecret(input.navidromePassword)
      ? input.navidromePassword.slice(0, 256)
      : base.navidromePassword;
  const apiKey =
    typeof input.apiKey === 'string' && !isMaskedSecret(input.apiKey)
      ? input.apiKey.trim()
      : base.apiKey;
  const discordBotToken =
    typeof input.discordBotToken === 'string' && !isMaskedSecret(input.discordBotToken)
      ? input.discordBotToken.trim().slice(0, 256)
      : base.discordBotToken;
  const updateChannel: UpdateChannel =
    input.updateChannel === 'alpha'
      ? 'alpha'
      : input.updateChannel === 'stable'
        ? 'stable'
        : base.updateChannel;
  const dlnaManualUrls = normalizeDlnaManualUrls(input.dlnaManualUrls, base.dlnaManualUrls);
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

  return {
    baseUrl,
    apiKey,
    channelIds: Array.isArray(input.channelIds)
      ? input.channelIds.filter((c): c is string => typeof c === 'string' && c.length > 0)
      : base.channelIds,
    botName: (typeof input.botName === 'string' && input.botName.trim() ? input.botName.trim() : base.botName).slice(0, 48),
    botAvatarUrl: rawAvatar.slice(0, 500),
    cacheMaxMb: num(input.cacheMaxMb, base.cacheMaxMb),
    idleLeaveSec: num(input.idleLeaveSec, base.idleLeaveSec),
    navidromeUrl,
    navidromeUser,
    navidromePassword,
    updateChannel,
    dlnaManualUrls,
    discordBotToken,
    discordGuildId,
    discordChannelId,
    bridgeBalacopapoChannelId,
    discordToBalacopapoVolume: clampBridgeVolume(input.discordToBalacopapoVolume, base.discordToBalacopapoVolume),
    balacopapoToDiscordVolume: clampBridgeVolume(input.balacopapoToDiscordVolume, base.balacopapoToDiscordVolume),
    bridgeBotName,
    bridgeBotAvatarUrl: rawBridgeAvatar.slice(0, 500),
  };
}

export async function loadSettings(home = appDataDir(), env: NodeJS.ProcessEnv = process.env): Promise<Settings> {
  let s = DEFAULT_SETTINGS;
  try {
    s = normalizeSettings(JSON.parse(await fs.readFile(settingsFile(home), 'utf8')) as Partial<Settings>);
  } catch {
    /* sem arquivo ainda */
  }
  // Variáveis de ambiente (modo headless) preenchem o que faltar.
  if (!s.baseUrl && env.BALACOPAPO_URL) s = { ...s, baseUrl: env.BALACOPAPO_URL.trim().replace(/\/+$/, '') };
  if (!s.apiKey && env.BALACOPAPO_API_KEY) s = { ...s, apiKey: env.BALACOPAPO_API_KEY.trim() };
  if (!s.navidromeUrl && env.NAVIDROME_URL) {
    try {
      s = normalizeSettings({ navidromeUrl: env.NAVIDROME_URL }, s);
    } catch {
      /* ignora URL de ambiente inválida */
    }
  }
  if (!s.navidromeUser && env.NAVIDROME_USER) s = { ...s, navidromeUser: env.NAVIDROME_USER.trim().slice(0, 128) };
  if (!s.navidromePassword && env.NAVIDROME_PASSWORD) s = { ...s, navidromePassword: env.NAVIDROME_PASSWORD.slice(0, 256) };
  if (!s.discordBotToken && env.DISCORD_BOT_TOKEN) s = { ...s, discordBotToken: env.DISCORD_BOT_TOKEN.trim().slice(0, 256) };
  return s;
}

export async function saveSettings(s: Settings, home = appDataDir()): Promise<void> {
  await fs.mkdir(path.dirname(settingsFile(home)), { recursive: true });
  await fs.writeFile(settingsFile(home), JSON.stringify(s, null, 2), { mode: 0o600 });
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

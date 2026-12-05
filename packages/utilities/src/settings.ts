import fs from 'node:fs/promises';
import path from 'node:path';
import { appDataDir, cacheDir, settingsFile } from './paths.js';

export interface Settings {
  baseUrl: string;
  apiKey: string;
  /** Vazio = todos os canais de voz do Grupo. */
  channelIds: string[];
  botName: string;
  botAvatarUrl: string;
  cacheMaxMb: number;
  idleLeaveSec: number;
  navidromeUrl: string;
  navidromeUser: string;
  navidromePassword: string;
}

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
};

const MASKED_SECRET_RE = /^[•*\u2022]+$/;

export function isMaskedSecret(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length === 0 || MASKED_SECRET_RE.test(trimmed);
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
  if (rawAvatar && !/^https?:\/\//i.test(rawAvatar)) throw new Error('A URL da foto do bot deve começar com http:// ou https://');
  const navidromeUser =
    typeof input.navidromeUser === 'string' ? input.navidromeUser.trim().slice(0, 128) : base.navidromeUser;
  const navidromePassword =
    typeof input.navidromePassword === 'string' && !isMaskedSecret(input.navidromePassword)
      ? input.navidromePassword.slice(0, 256)
      : base.navidromePassword;
  return {
    baseUrl,
    apiKey: typeof input.apiKey === 'string' && input.apiKey.trim() ? input.apiKey.trim() : base.apiKey,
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
}

export function buildConfig(
  s: Settings,
  tools: { ytdlpPath: string; ffmpegPath: string },
  home = appDataDir(),
): UtilitiesConfig {
  if (!s.baseUrl) throw new Error('Informe a URL da instância');
  if (!s.apiKey) throw new Error('Informe a chave de API do Grupo');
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
  };
}

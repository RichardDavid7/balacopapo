import fs from 'node:fs/promises';
import http from 'node:http';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { MusicBotCommandType } from '@backspace/shared';
import { WebSocketServer, type WebSocket } from 'ws';
import { ChannelOccupiedError } from './api.js';
import type { Controller } from './controller.js';
import {
  MAX_OUTBOUND_BACKLOG_BYTES,
  listDiscordGuilds,
  listDiscordVoiceChannels,
  testDiscordBotToken,
} from './discordBridge.js';
import { browseDlna, searchDlna } from './dlna.js';
import {
  getNavidromePlaylistSongs,
  listNavidromePlaylists,
  pingNavidrome,
  searchNavidrome,
} from './navidrome.js';
import {
  createProfileInStore,
  deleteProfileInStore,
  encryptSettingsBackup,
  getActiveProfile,
  isMaskedSecret,
  loadSettings,
  loadSettingsStore,
  normalizeSettings,
  parseImportedSettingsBackup,
  saveSettings,
  saveSettingsStore,
  setActiveProfileInStore,
  storeToActiveSettings,
  toPublicProfile,
  updateProfileInStore,
  type BotProfile,
  type SettingsStore,
} from './settings.js';
import { UI_HTML } from './ui.js';

const require = createRequire(import.meta.url);
let livekitBundleCache: string | null = null;

async function getLivekitBundle(): Promise<string> {
  if (!livekitBundleCache) {
    const p = path.join(path.dirname(require.resolve('livekit-client')), 'livekit-client.umd.js');
    livekitBundleCache = await fs.readFile(p, 'utf8');
  }
  return livekitBundleCache;
}

export function isLocalHost(hostHeader: string | undefined, port: number): boolean {
  return hostHeader === `127.0.0.1:${port}` || hostHeader === `localhost:${port}`;
}

async function readJson(req: http.IncomingMessage, maxBytes = 64 * 1024): Promise<Record<string, unknown>> {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > maxBytes) throw new Error('Corpo muito grande');
  }
  return body ? (JSON.parse(body) as Record<string, unknown>) : {};
}

/** UI local (somente 127.0.0.1). Valida Host/Origin + token aleatório por sessão (HIGH-U2). */
export type UiServer = http.Server & { authToken: string };

export function startUiServer(controller: Controller, home: string | undefined, port: number): Promise<UiServer> {
  const uiAuthToken = crypto.randomBytes(32).toString('hex');
  const expectedTokenBuf = Buffer.from(uiAuthToken, 'utf8');
  const isAuthorizedToken = (candidate: unknown): boolean => {
    if (typeof candidate !== 'string' || candidate.length !== uiAuthToken.length) return false;
    return crypto.timingSafeEqual(Buffer.from(candidate, 'utf8'), expectedTokenBuf);
  };
  const uiHtmlWithToken = UI_HTML.replace(
    '<script src="/livekit-client.js"></script>',
    `<script>window.__BP_UI_TOKEN__=${JSON.stringify(uiAuthToken)};</script>\n<script src="/livekit-client.js"></script>`,
  );

  let storeChain: Promise<void> = Promise.resolve();
  const withStoreLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = storeChain.then(fn, fn);
    storeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const send = (res: http.ServerResponse, code: number, body: unknown, type = 'application/json') => {
    const headers: Record<string, string> = {
      'Content-Type': `${type}; charset=utf-8`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Frame-Options': 'DENY',
    };
    if (type === 'text/html') {
      headers['Content-Security-Policy'] =
        "default-src 'self'; frame-ancestors 'none'; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http:; media-src 'self' blob:; connect-src 'self' https: http: wss: ws:;";
    }
    res.writeHead(code, headers);
    res.end(type === 'application/json' ? JSON.stringify(body) : String(body));
  };

  const server = http.createServer(async (req, res) => {
    try {
      const addr = server.address();
      const activePort = typeof addr === 'object' && addr ? addr.port : port;
      if (!isLocalHost(req.headers.host, activePort)) return send(res, 403, { error: 'host inválido' });
      const parsedUrl = new URL(req.url ?? '/', `http://127.0.0.1:${activePort}`);
      const url = parsedUrl.pathname;

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const origin = req.headers.origin;
        if (origin && !isLocalHost(origin.replace(/^https?:\/\//, ''), activePort)) {
          return send(res, 403, { error: 'origem inválida' });
        }
      }

      if (req.method === 'GET' && url === '/') return send(res, 200, uiHtmlWithToken, 'text/html');
      if (req.method === 'GET' && url === '/livekit-client.js') {
        return send(res, 200, await getLivekitBundle(), 'application/javascript');
      }

      // Security (HIGH-U2): require the per-run random auth token on every /api/* route.
      if (url.startsWith('/api/')) {
        const headerToken = typeof req.headers['x-bp-auth'] === 'string' ? req.headers['x-bp-auth'].trim() : '';
        const queryToken = parsedUrl.searchParams.get('token') ?? '';
        if (!isAuthorizedToken(headerToken) && !isAuthorizedToken(queryToken)) {
          return send(res, 401, { error: 'autenticação local necessária' });
        }
      }
      if (req.method === 'GET' && url === '/api/status') return send(res, 200, controller.status());
      if (req.method === 'GET' && url === '/api/cache') return send(res, 200, await controller.cacheStats());
      if (req.method === 'POST' && url === '/api/cache/clear') {
        return send(res, 200, { removed: await controller.clearCache() });
      }
      if (req.method === 'POST' && url === '/api/tools/update-ytdlp') {
        const result = await controller.updateYtdlpNow(true);
        return send(res, 200, { ok: true, ...result });
      }
      if (req.method === 'POST' && url === '/api/logs/clear') {
        controller.clearLogs();
        return send(res, 200, { ok: true });
      }

      // ─── Perfis Multi-API & Configurações ──────────────────────────────────
      if (req.method === 'GET' && url === '/api/profiles') {
        const store = await loadSettingsStore(home);
        return send(res, 200, {
          activeProfileId: store.activeProfileId,
          profiles: store.profiles.map((p) => toPublicProfile(p, store.activeProfileId)),
        });
      }
      if (req.method === 'POST' && url === '/api/profiles') {
        const body = await readJson(req);
        const activate = body.activate === true;
        if (!activate) {
          const created = await withStoreLock(async () => {
            const diskStore = await loadSettingsStore(home, {});
            const result = createProfileInStore(diskStore, body as Partial<BotProfile>);
            await saveSettingsStore(result.store, home);
            return result;
          });
          return send(res, 200, {
            activeProfileId: created.store.activeProfileId,
            profile: toPublicProfile(created.profile, created.store.activeProfileId),
            profiles: created.store.profiles.map((p) => toPublicProfile(p, created.store.activeProfileId)),
          });
        }

        // Pré-valida antes de parar o bot ativo; a mutação real ocorre dentro do mutex após stopLocked()
        await withStoreLock(async () => {
          const diskStore = await loadSettingsStore(home, {});
          createProfileInStore(diskStore, body as Partial<BotProfile>);
        });
        let committedStore!: SettingsStore;
        let createdProfile!: BotProfile;
        await controller.switchProfile(async () => {
          return withStoreLock(async () => {
            const diskStore = await loadSettingsStore(home, {});
            const created = createProfileInStore(diskStore, body as Partial<BotProfile>);
            const nextStore = setActiveProfileInStore(created.store, created.profile.id);
            await saveSettingsStore(nextStore, home);
            createdProfile = created.profile;
            committedStore = nextStore;
            return loadSettings(home);
          });
        });
        return send(res, 200, {
          activeProfileId: committedStore.activeProfileId,
          profile: toPublicProfile(createdProfile, committedStore.activeProfileId),
          profiles: committedStore.profiles.map((p) => toPublicProfile(p, committedStore.activeProfileId)),
          status: controller.status(),
        });
      }
      const activateProfileMatch = req.method === 'POST' && url.match(/^\/api\/profiles\/([^/]+)\/activate$/);
      if (activateProfileMatch && activateProfileMatch[1]) {
        const profileId = decodeURIComponent(activateProfileMatch[1]);
        await withStoreLock(async () => {
          const diskStore = await loadSettingsStore(home, {});
          setActiveProfileInStore(diskStore, profileId);
        });
        let committedStore!: SettingsStore;
        await controller.switchProfile(async () => {
          return withStoreLock(async () => {
            const diskStore = await loadSettingsStore(home, {});
            const nextStore = setActiveProfileInStore(diskStore, profileId);
            await saveSettingsStore(nextStore, home);
            committedStore = nextStore;
            return loadSettings(home);
          });
        });
        return send(res, 200, {
          ok: true,
          activeProfileId: committedStore.activeProfileId,
          profiles: committedStore.profiles.map((p) => toPublicProfile(p, committedStore.activeProfileId)),
          status: controller.status(),
        });
      }
      const profileIdMatch =
        (req.method === 'PATCH' || req.method === 'POST') && url.match(/^\/api\/profiles\/([^/]+)$/);
      if (profileIdMatch && profileIdMatch[1]) {
        const profileId = decodeURIComponent(profileIdMatch[1]);
        const body = await readJson(req);
        const updated = await withStoreLock(async () => {
          const diskStore = await loadSettingsStore(home, {});
          const resUpdate = updateProfileInStore(diskStore, profileId, body as Partial<BotProfile>);
          await saveSettingsStore(resUpdate.store, home);
          return resUpdate;
        });
        if (updated.profile.id === updated.store.activeProfileId) {
          const activeSettings = await loadSettings(home);
          controller.updateRuntimeSettings(activeSettings);
        }
        return send(res, 200, {
          activeProfileId: updated.store.activeProfileId,
          profile: toPublicProfile(updated.profile, updated.store.activeProfileId),
          profiles: updated.store.profiles.map((p) => toPublicProfile(p, updated.store.activeProfileId)),
        });
      }
      const deleteProfileMatch = req.method === 'DELETE' && url.match(/^\/api\/profiles\/([^/]+)$/);
      if (deleteProfileMatch && deleteProfileMatch[1]) {
        const profileId = decodeURIComponent(deleteProfileMatch[1]);
        const preCheck = await withStoreLock(async () => {
          const diskStore = await loadSettingsStore(home, {});
          const nextStore = deleteProfileInStore(diskStore, profileId);
          if (diskStore.activeProfileId !== profileId) {
            await saveSettingsStore(nextStore, home);
            return { deletedActive: false as const, nextStore };
          }
          return { deletedActive: true as const, nextStore };
        });
        let finalStore = preCheck.nextStore;
        if (preCheck.deletedActive) {
          await controller.switchProfile(async () => {
            return withStoreLock(async () => {
              const diskStore = await loadSettingsStore(home, {});
              if (diskStore.profiles.some((p) => p.id === profileId)) {
                const nextStore = deleteProfileInStore(diskStore, profileId);
                await saveSettingsStore(nextStore, home);
                finalStore = nextStore;
              } else {
                finalStore = diskStore;
              }
              return loadSettings(home);
            });
          });
        }
        return send(res, 200, {
          ok: true,
          activeProfileId: finalStore.activeProfileId,
          profiles: finalStore.profiles.map((p) => toPublicProfile(p, finalStore.activeProfileId)),
          ...(preCheck.deletedActive ? { status: controller.status() } : {}),
        });
      }

      if (req.method === 'GET' && url === '/api/settings') {
        const store = await loadSettingsStore(home);
        const s = storeToActiveSettings(store);
        const active = getActiveProfile(store);
        return send(res, 200, {
          activeProfileId: store.activeProfileId,
          activeProfileName: active.name,
          profiles: store.profiles.map((p) => toPublicProfile(p, store.activeProfileId)),
          baseUrl: s.baseUrl,
          botName: s.botName,
          botAvatarUrl: s.botAvatarUrl,
          channelIds: s.channelIds,
          cacheMaxMb: s.cacheMaxMb,
          idleLeaveSec: s.idleLeaveSec,
          hasApiKey: !!s.apiKey,
          navidromeUrl: s.navidromeUrl,
          navidromeUser: s.navidromeUser,
          navidromePasswordSet: !!s.navidromePassword,
          updateChannel: s.updateChannel,
          dlnaManualUrls: s.dlnaManualUrls,
          discordTokenSet: !!s.discordBotToken,
          discordGuildId: s.discordGuildId,
          discordChannelId: s.discordChannelId,
          bridgeBalacopapoChannelId: s.bridgeBalacopapoChannelId,
          discordToBalacopapoVolume: s.discordToBalacopapoVolume,
          balacopapoToDiscordVolume: s.balacopapoToDiscordVolume,
          bridgeBotName: s.bridgeBotName,
          bridgeBotAvatarUrl: s.bridgeBotAvatarUrl,
        });
      }
      if (req.method === 'POST' && url === '/api/settings') {
        const body = await readJson(req);
        const { next, channelChanged } = await withStoreLock(async () => {
          const current = await loadSettings(home);
          const nextSettings = normalizeSettings(body as never, current);
          const profileName = typeof body.profileName === 'string' ? body.profileName : undefined;
          await saveSettings(nextSettings, home, profileName);
          return {
            next: nextSettings,
            channelChanged: nextSettings.updateChannel !== current.updateChannel,
          };
        });
        controller.updateRuntimeSettings(next);
        if (channelChanged) {
          controller.updater.setChannel(next.updateChannel);
        }
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url === '/api/settings/export') {
        const body = await readJson(req);
        const password = typeof body.password === 'string' ? body.password : '';
        // Security (HIGH-U2 / Low): require at least 8 characters for encrypted backup export.
        if (password.trim().length < 8) {
          return send(res, 400, { error: 'Defina uma senha com pelo menos 8 caracteres para criptografar o backup das configurações' });
        }
        const backup = await withStoreLock(async () => {
          const diskStore = await loadSettingsStore(home, {});
          return encryptSettingsBackup(diskStore, password);
        });
        return send(res, 200, backup);
      }
      if (req.method === 'POST' && url === '/api/settings/import') {
        const body = await readJson(req, 512 * 1024);
        const hasEnvelope =
          body &&
          typeof body === 'object' &&
          'backup' in body &&
          body.backup !== null &&
          typeof body.backup === 'object';
        const rawBackup = hasEnvelope ? body.backup : body;
        const password = typeof body.password === 'string' ? body.password : undefined;
        const importedStore = parseImportedSettingsBackup(rawBackup, password);
        let committedStore!: SettingsStore;
        await controller.switchProfile(async () => {
          return withStoreLock(async () => {
            await saveSettingsStore(importedStore, home);
            committedStore = importedStore;
            return loadSettings(home);
          });
        });
        return send(res, 200, {
          ok: true,
          profileCount: committedStore.profiles.length,
          activeProfileId: committedStore.activeProfileId,
          profiles: committedStore.profiles.map((p) => toPublicProfile(p, committedStore.activeProfileId)),
          status: controller.status(),
        });
      }

      // ─── Auto-Update ───────────────────────────────────────────────────────
      if (req.method === 'GET' && url === '/api/update/status') {
        return send(res, 200, controller.updater.getSnapshot());
      }
      if (req.method === 'POST' && url === '/api/update/check') {
        return send(res, 200, await controller.updater.checkNow());
      }
      if (req.method === 'POST' && url === '/api/update/channel') {
        const body = await readJson(req);
        const rawChannel = body.channel;
        if (rawChannel !== 'stable' && rawChannel !== 'alpha') {
          return send(res, 400, { error: 'Canal de atualização inválido (use "stable" ou "alpha")' });
        }
        const next = await withStoreLock(async () => {
          const current = await loadSettings(home);
          const updated = normalizeSettings({ updateChannel: rawChannel }, current);
          await saveSettings(updated, home);
          return updated;
        });
        controller.updateRuntimeSettings(next);
        controller.updater.setChannel(rawChannel);
        return send(res, 200, controller.updater.getSnapshot());
      }
      if (req.method === 'POST' && url === '/api/update/apply') {
        return send(res, 200, await controller.updater.requestApplyAndRestart());
      }

      // ─── Navidrome (Subsonic / OpenSubsonic) ───────────────────────────────
      if (req.method === 'POST' && url === '/api/navidrome/test') {
        const current = await loadSettings(home);
        const reqBody = await readJson(req);
        const requestedUrl = typeof reqBody.navidromeUrl === 'string' ? reqBody.navidromeUrl.trim() : '';
        // Security (HIGH-U2): Prevent credential exfiltration oracle — do not send
        // the saved Navidrome password to a different origin unless explicitly re-entered.
        let safeBase = current;
        if (requestedUrl && current.navidromeUrl) {
          try {
            if (new URL(requestedUrl).origin !== new URL(current.navidromeUrl).origin) {
              safeBase = { ...current, navidromePassword: '' };
            }
          } catch {
            safeBase = { ...current, navidromePassword: '' };
          }
        }
        const merged = normalizeSettings(reqBody as never, safeBase);
        const info = await pingNavidrome(merged);
        return send(res, 200, info);
      }
      if (req.method === 'GET' && url === '/api/navidrome/search') {
        const s = await loadSettings(home);
        const q = parsedUrl.searchParams.get('q') ?? '';
        const rawLimit = Number(parsedUrl.searchParams.get('limit'));
        const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 20;
        const songs = await searchNavidrome(s, q, limit);
        return send(res, 200, { songs });
      }
      if (req.method === 'GET' && url === '/api/navidrome/playlists') {
        const s = await loadSettings(home);
        const playlists = await listNavidromePlaylists(s);
        return send(res, 200, { playlists });
      }
      const navPlaylistSongsMatch = req.method === 'GET' && url.match(/^\/api\/navidrome\/playlists\/([^/]+)(?:\/songs)?$/);
      if (navPlaylistSongsMatch && navPlaylistSongsMatch[1]) {
        const s = await loadSettings(home);
        const songs = await getNavidromePlaylistSongs(s, decodeURIComponent(navPlaylistSongsMatch[1]));
        return send(res, 200, { songs });
      }
      const navPlaylistEnqueueMatch = req.method === 'POST' && url.match(/^\/api\/navidrome\/playlists\/([^/]+)\/enqueue$/);
      if (navPlaylistEnqueueMatch && navPlaylistEnqueueMatch[1]) {
        const body = await readJson(req);
        const channelId = (typeof body.channelId === 'string' && body.channelId.trim()) || controller.defaultActiveChannelId() || '';
        if (!channelId) return send(res, 400, { error: 'Nenhum canal de voz ativo no bot' });
        const s = await loadSettings(home);
        const songs = await getNavidromePlaylistSongs(s, decodeURIComponent(navPlaylistEnqueueMatch[1]));
        const batch = songs.slice(0, 100);
        for (const song of batch) {
          await controller.enqueue(channelId, song.uri, song.title, {
            artist: song.artist,
            durationSec: song.durationSec,
            source: 'navidrome',
          });
        }
        return send(res, 200, { ok: true, queued: batch.length, truncated: songs.length > batch.length });
      }

      // ─── DLNA / UPnP (Rede Local) ──────────────────────────────────────────
      if (req.method === 'GET' && url === '/api/dlna/servers') {
        return send(res, 200, { servers: controller.dlna.list() });
      }
      if (req.method === 'POST' && url === '/api/dlna/discover') {
        const servers = await controller.dlna.discover();
        return send(res, 200, { servers });
      }
      if (req.method === 'POST' && url === '/api/dlna/servers') {
        const body = await readJson(req);
        const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
        if (!rawUrl) return send(res, 400, { error: 'Informe a URL XML do dispositivo DLNA' });
        const dlnaServer = await controller.dlna.addManual(rawUrl);
        const next = await withStoreLock(async () => {
          const current = await loadSettings(home);
          const updated = normalizeSettings(
            { dlnaManualUrls: [...current.dlnaManualUrls, dlnaServer.locationUrl] },
            current,
          );
          await saveSettings(updated, home);
          return updated;
        });
        controller.updateRuntimeSettings(next);
        return send(res, 200, { server: dlnaServer, servers: controller.dlna.list() });
      }
      const dlnaBrowseMatch = req.method === 'GET' && url.match(/^\/api\/dlna\/servers\/([^/]+)\/browse$/);
      if (dlnaBrowseMatch && dlnaBrowseMatch[1]) {
        const dlnaServer = controller.dlna.get(decodeURIComponent(dlnaBrowseMatch[1]));
        if (!dlnaServer) return send(res, 404, { error: 'Dispositivo DLNA não encontrado' });
        const objectId = parsedUrl.searchParams.get('objectId') ?? '0';
        const result = await browseDlna(dlnaServer, objectId);
        return send(res, 200, result);
      }
      const dlnaSearchMatch = req.method === 'GET' && url.match(/^\/api\/dlna\/servers\/([^/]+)\/search$/);
      if (dlnaSearchMatch && dlnaSearchMatch[1]) {
        const dlnaServer = controller.dlna.get(decodeURIComponent(dlnaSearchMatch[1]));
        if (!dlnaServer) return send(res, 404, { error: 'Dispositivo DLNA não encontrado' });
        const q = parsedUrl.searchParams.get('q') ?? '';
        const tracks = await searchDlna(dlnaServer, q);
        return send(res, 200, { tracks });
      }
      const dlnaEnqueueFolderMatch = req.method === 'POST' && url.match(/^\/api\/dlna\/servers\/([^/]+)\/enqueue-folder$/);
      if (dlnaEnqueueFolderMatch && dlnaEnqueueFolderMatch[1]) {
        const dlnaServer = controller.dlna.get(decodeURIComponent(dlnaEnqueueFolderMatch[1]));
        if (!dlnaServer) return send(res, 404, { error: 'Dispositivo DLNA não encontrado' });
        const body = await readJson(req);
        const channelId = (typeof body.channelId === 'string' && body.channelId.trim()) || controller.defaultActiveChannelId() || '';
        if (!channelId) return send(res, 400, { error: 'Nenhum canal de voz ativo no bot' });
        const objectId = typeof body.objectId === 'string' && body.objectId.trim() ? body.objectId.trim() : '0';
        const result = await browseDlna(dlnaServer, objectId, 0, 200);
        const batch = result.tracks.slice(0, 100);
        for (const track of batch) {
          await controller.enqueue(channelId, track.uri, track.title, {
            artist: track.artist,
            durationSec: track.durationSec,
            source: 'dlna',
            thumbnailUrl: track.thumbnailUrl,
          });
        }
        return send(res, 200, { ok: true, queued: batch.length, truncated: result.tracks.length > batch.length });
      }

      // ─── Discord & Ponte de Voz ────────────────────────────────────────────
      if (req.method === 'POST' && url === '/api/discord/test') {
        const body = await readJson(req);
        const current = await loadSettings(home);
        const token =
          typeof body.token === 'string' && !isMaskedSecret(body.token)
            ? body.token.trim()
            : current.discordBotToken;
        const bot = await testDiscordBotToken(token);
        return send(res, 200, { ok: true, ...bot, bot });
      }
      if (req.method === 'GET' && url === '/api/discord/guilds') {
        const s = await loadSettings(home);
        const guilds = await listDiscordGuilds(s.discordBotToken);
        return send(res, 200, { guilds });
      }
      const discordChannelsMatch = req.method === 'GET' && url.match(/^\/api\/discord\/guilds\/([^/]+)\/channels$/);
      if (discordChannelsMatch && discordChannelsMatch[1]) {
        const s = await loadSettings(home);
        const channels = await listDiscordVoiceChannels(s.discordBotToken, decodeURIComponent(discordChannelsMatch[1]));
        return send(res, 200, { channels });
      }
      if (req.method === 'GET' && url === '/api/bridge/status') {
        return send(res, 200, controller.discordBridge.getStatus());
      }
      if (req.method === 'POST' && url === '/api/bridge/start') {
        const body = await readJson(req);
        const next = await withStoreLock(async () => {
          const current = await loadSettings(home);
          const patch: Partial<typeof current> = {};
          if (typeof body.token === 'string' && !isMaskedSecret(body.token)) patch.discordBotToken = body.token;
          if (typeof body.guildId === 'string' && body.guildId.trim()) patch.discordGuildId = body.guildId.trim();
          if (typeof body.discordChannelId === 'string' && body.discordChannelId.trim()) {
            patch.discordChannelId = body.discordChannelId.trim();
          }
          if (typeof body.balacopapoChannelId === 'string' && body.balacopapoChannelId.trim()) {
            patch.bridgeBalacopapoChannelId = body.balacopapoChannelId.trim();
          }
          if (typeof body.discordToBalacopapoVolume === 'number') {
            patch.discordToBalacopapoVolume = body.discordToBalacopapoVolume;
          }
          if (typeof body.balacopapoToDiscordVolume === 'number') {
            patch.balacopapoToDiscordVolume = body.balacopapoToDiscordVolume;
          }
          if (typeof body.bridgeBotName === 'string') patch.bridgeBotName = body.bridgeBotName;
          if (typeof body.bridgeBotAvatarUrl === 'string') patch.bridgeBotAvatarUrl = body.bridgeBotAvatarUrl;

          const updated = normalizeSettings(patch, current);
          await saveSettings(updated, home);
          return updated;
        });
        controller.updateRuntimeSettings(next);

        const status = await controller.startBridge(
          {
            token: next.discordBotToken,
            balacopapoChannelId: next.bridgeBalacopapoChannelId,
            guildId: next.discordGuildId,
            guildName: typeof body.guildName === 'string' ? body.guildName : undefined,
            discordChannelId: next.discordChannelId,
            discordChannelName: typeof body.discordChannelName === 'string' ? body.discordChannelName : undefined,
            discordToBalacopapoVolume: next.discordToBalacopapoVolume,
            balacopapoToDiscordVolume: next.balacopapoToDiscordVolume,
          },
          next,
        );
        return send(res, 200, status);
      }
      if (req.method === 'POST' && url === '/api/bridge/stop') {
        await controller.stopBridge();
        return send(res, 200, controller.discordBridge.getStatus());
      }
      if (req.method === 'POST' && url === '/api/bridge/volumes') {
        const body = await readJson(req);
        const next = await withStoreLock(async () => {
          const current = await loadSettings(home);
          const updated = normalizeSettings(
            {
              discordToBalacopapoVolume:
                typeof body.discordToBalacopapoVolume === 'number' ? body.discordToBalacopapoVolume : undefined,
              balacopapoToDiscordVolume:
                typeof body.balacopapoToDiscordVolume === 'number' ? body.balacopapoToDiscordVolume : undefined,
            },
            current,
          );
          await saveSettings(updated, home);
          return updated;
        });
        controller.setBridgeVolumes(next.discordToBalacopapoVolume, next.balacopapoToDiscordVolume);
        return send(res, 200, {
          ok: true,
          discordToBalacopapoVolume: next.discordToBalacopapoVolume,
          balacopapoToDiscordVolume: next.balacopapoToDiscordVolume,
        });
      }
      if (req.method === 'POST' && url === '/api/bridge/lk-token') {
        const body = await readJson(req);
        const s = await loadSettings(home);
        const bridgeStatus = controller.discordBridge.getStatus();
        const channelId =
          (typeof body.channelId === 'string' && body.channelId.trim())
          || bridgeStatus.balacopapoChannelId
          || s.bridgeBalacopapoChannelId;
        if (!channelId) {
          return send(res, 400, { error: 'Nenhum canal de voz do Balacopapo configurado para a ponte' });
        }
        const botName = typeof body.botName === 'string' && body.botName.trim() ? body.botName : s.bridgeBotName;
        const botAvatarUrl =
          typeof body.botAvatarUrl === 'string' ? body.botAvatarUrl : s.bridgeBotAvatarUrl;
        const creds = await controller.getBridgeLivekitCredentials(channelId, botName, botAvatarUrl);
        return send(res, 200, creds);
      }
      if (req.method === 'POST' && url === '/api/bridge/lk-state') {
        const body = await readJson(req);
        controller.setBridgeBalacopapoState(
          Boolean(body.connected),
          typeof body.info === 'string' ? body.info : undefined,
        );
        return send(res, 200, { ok: true });
      }

      // ─── Conexão principal ao Espaço ───────────────────────────────────────
      if (req.method === 'POST' && url === '/api/test') {
        const current = await loadSettings(home);
        const reqBody = await readJson(req);
        const requestedBase = typeof reqBody.baseUrl === 'string' ? reqBody.baseUrl.trim() : '';
        // Security (HIGH-U2): Prevent API key exfiltration oracle — if baseUrl points
        // to a different origin than the saved profile, do not reuse the saved apiKey.
        let safeBase = current;
        if (requestedBase && current.baseUrl) {
          try {
            if (new URL(requestedBase).origin !== new URL(current.baseUrl).origin) {
              safeBase = { ...current, apiKey: '' };
            }
          } catch {
            safeBase = { ...current, apiKey: '' };
          }
        }
        const merged = normalizeSettings(reqBody as never, safeBase);
        const info = await controller.test(merged);
        return send(res, 200, info);
      }
      if (req.method === 'POST' && url === '/api/start') {
        const s = await loadSettings(home);
        await controller.stop();
        await controller.start(s);
        return controller.state === 'error' ? send(res, 400, { error: controller.error }) : send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url === '/api/stop') {
        await controller.stop();
        return send(res, 200, { ok: true });
      }

      // ─── Streaming WAV estéreo + bridge WebView ↔ LiveKit ────────────────
      const streamMatch = req.method === 'GET' && url.match(/^\/api\/channels\/([^/]+)\/stream$/);
      if (streamMatch && streamMatch[1]) {
        const gen = Number(parsedUrl.searchParams.get('gen')) || 0;
        controller.streamAudio(decodeURIComponent(streamMatch[1]), gen, res);
        return;
      }

      const lkTokenMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/lk-token$/);
      if (lkTokenMatch && lkTokenMatch[1]) {
        const creds = await controller.getCredentials(decodeURIComponent(lkTokenMatch[1]));
        return send(res, 200, creds);
      }

      const voiceStateMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/voice-state$/);
      if (voiceStateMatch && voiceStateMatch[1]) {
        const body = await readJson(req);
        await controller.setVoiceState(
          decodeURIComponent(voiceStateMatch[1]),
          Boolean(body.connected),
          typeof body.info === 'string' ? body.info : undefined,
        );
        return send(res, 200, { ok: true });
      }

      const endedMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/ended$/);
      if (endedMatch && endedMatch[1]) {
        const body = await readJson(req);
        await controller.onTrackEnded(
          decodeURIComponent(endedMatch[1]),
          Number(body.gen) || 0,
          Boolean(body.failed),
        );
        return send(res, 200, { ok: true });
      }

      const posMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/position$/);
      if (posMatch && posMatch[1]) {
        const body = await readJson(req);
        controller.onPosition(decodeURIComponent(posMatch[1]), Number(body.gen) || 0, Number(body.positionSec) || 0);
        return send(res, 200, { ok: true });
      }

      const uploadMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/upload$/);
      if (uploadMatch && uploadMatch[1]) {
        const rawName = req.headers['x-file-name'];
        const filename = typeof rawName === 'string' && rawName ? decodeURIComponent(rawName) : 'audio.bin';
        const maxBytes = 250 * 1024 * 1024;
        await controller.enqueueLocalStream(decodeURIComponent(uploadMatch[1]), filename, req, maxBytes);
        return send(res, 200, { ok: true });
      }

      const enqueueMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/enqueue$/);
      if (enqueueMatch && enqueueMatch[1]) {
        const body = await readJson(req);
        await controller.enqueue(
          decodeURIComponent(enqueueMatch[1]),
          typeof body.url === 'string' ? body.url : '',
          typeof body.title === 'string' ? body.title : undefined,
          {
            artist: typeof body.artist === 'string' ? body.artist : undefined,
            durationSec: typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) ? body.durationSec : undefined,
            thumbnailUrl: typeof body.thumbnailUrl === 'string' ? body.thumbnailUrl : undefined,
            playNext: body.playNext === true ? true : undefined,
          },
        );
        return send(res, 200, { ok: true });
      }

      const joinMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/join$/);
      if (joinMatch && joinMatch[1]) {
        await controller.joinChannel(decodeURIComponent(joinMatch[1]));
        return send(res, 200, { ok: true });
      }

      const leaveMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/leave$/);
      if (leaveMatch && leaveMatch[1]) {
        await controller.leaveChannel(decodeURIComponent(leaveMatch[1]));
        return send(res, 200, { ok: true });
      }

      const controlMatch = req.method === 'POST' && url.match(/^\/api\/channels\/([^/]+)\/control$/);
      if (controlMatch && controlMatch[1]) {
        const body = await readJson(req);
        const action = body.action as MusicBotCommandType;
        const value = typeof body.value === 'number' || typeof body.value === 'string' ? body.value : undefined;
        await controller.control(decodeURIComponent(controlMatch[1]), action, value);
        return send(res, 200, { ok: true });
      }

      send(res, 404, { error: 'não encontrado' });
    } catch (err) {
      if (err instanceof ChannelOccupiedError) {
        return send(res, 409, { error: err.message, code: err.code, botName: err.botName });
      }
      if (err instanceof Error && err.message === 'Perfil não encontrado') {
        return send(res, 404, { error: err.message });
      }
      send(res, 400, { error: (err as Error).message });
    }
  });

  // ─── WebSocket PCM bidirecional da Ponte de Voz (/ws/bridge) ───────────────
  const wss = new WebSocketServer({ noServer: true });

  wss.on('connection', (ws: WebSocket) => {
    const unsub = controller.discordBridge.onDiscordAudioFrame((pcm) => {
      if (ws.readyState === ws.OPEN && ws.bufferedAmount < MAX_OUTBOUND_BACKLOG_BYTES) {
        ws.send(pcm, { binary: true }, () => undefined);
      }
    });

    ws.on('message', (data, isBinary) => {
      if (!isBinary) return;
      const buf = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data);
      controller.discordBridge.pushBalacopapoPcmFrame(buf);
    });

    const cleanup = () => {
      unsub();
    };
    ws.once('close', cleanup);
    ws.once('error', cleanup);
  });

  server.on('upgrade', (req, socket, head) => {
    const addr = server.address();
    const activePort = typeof addr === 'object' && addr ? addr.port : port;
    const hostOk = isLocalHost(req.headers.host, activePort);
    const origin = req.headers.origin;
    const originOk = Boolean(origin) && isLocalHost(origin!.replace(/^https?:\/\//, ''), activePort);
    let pathname = '';
    let wsToken = '';
    try {
      const u = new URL(req.url ?? '/', `http://127.0.0.1:${activePort}`);
      pathname = u.pathname;
      wsToken = u.searchParams.get('token') ?? '';
    } catch {
      pathname = '';
    }
    const headerToken = typeof req.headers['x-bp-auth'] === 'string' ? req.headers['x-bp-auth'].trim() : '';
    const tokenOk = isAuthorizedToken(wsToken) || isAuthorizedToken(headerToken);
    if (!hostOk || !originOk || !tokenOk || pathname !== '/ws/bridge') {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if ('setNoDelay' in socket && typeof socket.setNoDelay === 'function') {
      socket.setNoDelay(true);
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  server.on('close', () => {
    wss.close();
  });

  const typedServer = server as UiServer;
  typedServer.authToken = uiAuthToken;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(typedServer));
  });
}

import { describe, it, expect, vi } from 'vitest';
import {
  fetchSteamRichPresence,
  isAllowedSteamCdnUrl,
  parseSteamMiniProfileJson,
  parseSteamRichPresenceKv,
  parseSteamRichPresenceString,
} from './steamRichPresence';

describe('isAllowedSteamCdnUrl', () => {
  it('accepts allowlisted HTTPS Steam CDN URLs', () => {
    expect(isAllowedSteamCdnUrl('https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/730/header.jpg')).toBe(true);
    expect(isAllowedSteamCdnUrl('https://cdn.akamai.steamstatic.com/steam/apps/730/capsule_184x69.jpg')).toBe(true);
    expect(isAllowedSteamCdnUrl('https://cdn.cloudflare.steamstatic.com/steam/apps/570/header.jpg')).toBe(true);
    expect(isAllowedSteamCdnUrl('https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/730/logo.jpg')).toBe(true);
    expect(isAllowedSteamCdnUrl('https://avatars.steamstatic.com/abc_full.jpg')).toBe(true);
  });

  it('rejects non-HTTPS schemes, embedded credentials, and non-allowlisted or lookalike hosts', () => {
    expect(isAllowedSteamCdnUrl('http://shared.fastly.steamstatic.com/apps/730/header.jpg')).toBe(false);
    expect(isAllowedSteamCdnUrl('https://user:pass@shared.fastly.steamstatic.com/apps/730/header.jpg')).toBe(false);
    expect(isAllowedSteamCdnUrl('https://shared.fastly.steamstatic.com.evil.example/apps/730/header.jpg')).toBe(false);
    expect(isAllowedSteamCdnUrl('https://evil.example/apps/730/header.jpg')).toBe(false);
    expect(isAllowedSteamCdnUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedSteamCdnUrl('not a url')).toBe(false);
  });
});

describe('parseSteamRichPresenceString', () => {
  it('parses bracketed map & score strings such as "Competitive Mirage [9 : 7]"', () => {
    const parsed = parseSteamRichPresenceString('Competitive Mirage [9 : 7]');
    expect(parsed.details).toBe('Competitive Mirage');
    expect(parsed.state).toBeDefined();
    expect(parsed.state).toContain('9 : 7');
  });

  it('parses multi-line rich presence into details and state', () => {
    const parsed = parseSteamRichPresenceString('de_mirage\nScore: 12 - 10');
    expect(parsed).toEqual({ details: 'de_mirage', state: 'Score: 12 - 10' });
  });

  it('parses pipe/dash separated rich presence strings', () => {
    expect(parseSteamRichPresenceString('Ranked | Dust II')).toEqual({
      details: 'Ranked',
      state: 'Dust II',
    });
  });

  it('handles single-line status without separators', () => {
    expect(parseSteamRichPresenceString('In Main Menu')).toEqual({ details: 'In Main Menu' });
    expect(parseSteamRichPresenceString('   ')).toEqual({});
  });
});

describe('parseSteamRichPresenceKv', () => {
  it('extracts details, state, and party size from structured Steamworks KV', () => {
    const parsed = parseSteamRichPresenceKv({
      mode: 'Competitive',
      map: 'de_mirage',
      score: '9 : 7',
      steam_player_group: 'lobby_42',
      steam_player_group_size: '3',
    });

    expect(parsed.details).toContain('Competitive');
    expect(parsed.details).toContain('de_mirage');
    expect(parsed.state).toBe('9 : 7');
    expect(parsed.party).toEqual({ size: [3, 3] });
  });

  it('ignores unresolved #Token strings in steam_display and falls back to mode/map/score', () => {
    const parsed = parseSteamRichPresenceKv({
      steam_display: '#Status_Match',
      mode: 'Premier',
      map: 'Inferno',
      score: '11 : 8',
      steam_player_group_size: '2/5',
    });

    expect(parsed.details).toContain('Premier');
    expect(parsed.details).toContain('Inferno');
    expect(parsed.state).toBe('11 : 8');
    expect(parsed.party).toEqual({ size: [2, 5] });
  });

  it('clamps overly long values to 128 codepoints', () => {
    const longText = '😀'.repeat(150);
    const parsed = parseSteamRichPresenceKv({
      steam_display: longText,
      status: 'In queue',
    });
    expect(Array.from(parsed.details ?? '').length).toBe(128);
  });
});

describe('parseSteamMiniProfileJson', () => {
  it('extracts game name, map/score details, appId, and allowlisted logoUrl', () => {
    const info = parseSteamMiniProfileJson({
      level: 42,
      in_game: {
        name: 'Counter-Strike 2',
        rich_presence: 'Competitive Mirage [9 : 7]',
        logo: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/730/capsule_184x69.jpg',
      },
    });

    expect(info).not.toBeNull();
    expect(info?.name).toBe('Counter-Strike 2');
    expect(info?.appId).toBe(730);
    expect(info?.details).toBe('Competitive Mirage');
    expect(info?.state).toContain('9 : 7');
    expect(info?.logoUrl).toBe(
      'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/730/capsule_184x69.jpg',
    );
  });

  it('drops non-allowlisted or credentialed logoUrl while preserving activity metadata', () => {
    const info = parseSteamMiniProfileJson({
      in_game: {
        name: 'Counter-Strike 2',
        rich_presence: 'Casual Dust II [4 : 2]',
        logo: 'https://user:secret@evil.example/apps/730/logo.jpg',
      },
    });

    expect(info).not.toBeNull();
    expect(info?.name).toBe('Counter-Strike 2');
    expect(info?.details).toBe('Casual Dust II');
    expect(info?.logoUrl).toBeUndefined();
  });

  it('returns null when in_game is missing or empty (e.g. private profile)', () => {
    expect(parseSteamMiniProfileJson(null)).toBeNull();
    expect(parseSteamMiniProfileJson({})).toBeNull();
    expect(parseSteamMiniProfileJson({ in_game: null })).toBeNull();
    expect(parseSteamMiniProfileJson({ in_game: {} })).toBeNull();
  });
});

describe('fetchSteamRichPresence', () => {
  it('rejects invalid Steam accountIds without making any network request', async () => {
    const fetchFn = vi.fn();
    await expect(fetchSteamRichPresence('../admin', { fetchFn })).resolves.toBeNull();
    await expect(fetchSteamRichPresence('abc', { fetchFn })).resolves.toBeNull();
    await expect(fetchSteamRichPresence('', { fetchFn })).resolves.toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('fetches and caches Steam miniprofile JSON per accountId for 15s', async () => {
    const fetchFn = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        in_game: {
          name: 'Counter-Strike 2',
          rich_presence: 'Competitive Mirage [9 : 7]',
          logo: 'https://shared.fastly.steamstatic.com/steam/apps/730/header.jpg',
        },
      }),
    } as unknown as Response);

    const first = await fetchSteamRichPresence('76543210', { fetchFn, now: 100_000, force: true });
    expect(first?.appId).toBe(730);
    expect(first?.details).toBe('Competitive Mirage');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe('https://steamcommunity.com/miniprofile/76543210/json');

    // Within 15s TTL -> served from cache
    const cached = await fetchSteamRichPresence('76543210', { fetchFn, now: 110_000 });
    expect(cached).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // After 15s TTL -> re-fetches
    const refreshed = await fetchSteamRichPresence('76543210', { fetchFn, now: 120_000 });
    expect(refreshed).toEqual(first);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('returns null silently on HTTP error or network failure', async () => {
    const httpErr = vi.fn().mockResolvedValue({ ok: false, status: 503 } as Response);
    await expect(fetchSteamRichPresence('111222', { fetchFn: httpErr, force: true })).resolves.toBeNull();

    const netErr = vi.fn().mockRejectedValue(new Error('network down'));
    await expect(fetchSteamRichPresence('111223', { fetchFn: netErr, force: true })).resolves.toBeNull();
  });
});

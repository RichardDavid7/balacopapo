import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getFileIcon: vi.fn(),
  },
}));

import {
  createSteamSourceDetector,
  detectActivitiesWithInfo,
  enrichSteamActivity,
  mergeActivities,
  type Activity,
} from './activityDetector';
import { __testResetGameIconCache, warmGameIcon } from './gameIcons';
import type { SteamRichPresenceInfo } from './steamRichPresence';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  __testResetGameIconCache();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe('enrichSteamActivity', () => {
  const baseActivity: Activity = {
    type: 'playing',
    name: 'Counter-Strike 2',
    timestamps: { start: 1_700_000_000_000 },
  };

  it('attaches details, state, party, and fallback logoUrl while preserving timestamps.start', () => {
    const steamInfo: SteamRichPresenceInfo = {
      appId: 730,
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { size: [2, 5] },
      logoUrl: 'https://shared.fastly.steamstatic.com/steam/apps/730/capsule_184x69.jpg',
    };

    const enriched = enrichSteamActivity(baseActivity, steamInfo, 730);
    expect(enriched).toEqual({
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { size: [2, 5] },
      timestamps: { start: 1_700_000_000_000 },
      assets: {
        largeImage: 'https://shared.fastly.steamstatic.com/steam/apps/730/capsule_184x69.jpg',
      },
    });
  });

  it('does not attach Steam CDN logoUrl when a local game icon is already cached', async () => {
    const fakeHome = makeTempDir('bs-detector-icon-');
    const cacheDir = path.join(fakeHome, '.local', 'share', 'Steam', 'appcache', 'librarycache');
    fs.mkdirSync(cacheDir, { recursive: true });
    // Valid PNG magic header
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    fs.writeFileSync(path.join(cacheDir, '730_icon.jpg'), pngBytes);

    await warmGameIcon({ id: 'steam-730', name: 'Counter-Strike 2', exe: null, cmdline: '' }, fakeHome);

    const steamInfo: SteamRichPresenceInfo = {
      appId: 730,
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      logoUrl: 'https://shared.fastly.steamstatic.com/steam/apps/730/capsule_184x69.jpg',
    };

    const enriched = enrichSteamActivity(baseActivity, steamInfo, 730);
    expect(enriched.details).toBe('Competitive Mirage');
    expect(enriched.state).toBe('9 : 7');
    expect(enriched.assets?.largeImage).toBeUndefined();
  });

  it('rejects cross-app mismatches when appId and name do not match', () => {
    const wrongGame: SteamRichPresenceInfo = {
      appId: 570,
      name: 'Dota 2',
      details: 'Playing Ranked',
      state: 'Radiant vs Dire',
      party: { size: [5, 5] },
      logoUrl: 'https://shared.fastly.steamstatic.com/steam/apps/570/header.jpg',
    };

    const enriched = enrichSteamActivity(baseActivity, wrongGame, 730);
    expect(enriched).toEqual(baseActivity);
    expect(enriched.details).toBeUndefined();
    expect(enriched.state).toBeUndefined();
    expect(enriched.party).toBeUndefined();
  });

  it('clears stale details, state, and party when steamInfo clears (return to lobby)', () => {
    const previouslyEnriched: Activity = {
      type: 'playing',
      name: 'Counter-Strike 2',
      details: 'Competitive Mirage',
      state: '9 : 7',
      party: { size: [2, 5] },
      timestamps: { start: 1_700_000_000_000 },
    };

    const cleared = enrichSteamActivity(previouslyEnriched, null, 730);
    expect(cleared).toEqual({
      type: 'playing',
      name: 'Counter-Strike 2',
      timestamps: { start: 1_700_000_000_000 },
    });
  });
});

describe('mergeActivities & Steam source detector', () => {
  it('prioritizes live IPC push over basic scan activity for the same game', () => {
    const scan: Activity[] = [
      { type: 'playing', name: 'osu!lazer', timestamps: { start: 1000 } },
      { type: 'playing', name: 'Counter-Strike 2', timestamps: { start: 2000 } },
    ];
    const ipc: Activity = {
      type: 'playing',
      name: 'osu!lazer',
      details: 'Playing Freedom Dive',
      state: 'In Solo',
      timestamps: { start: 1500 },
      assets: { largeImage: 'https://cdn.example.com/osu.png' },
    };

    const merged = mergeActivities(scan, ipc);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual(ipc);
    expect(merged[1]?.name).toBe('Counter-Strike 2');
  });

  it('prepends live IPC push when not present in process scan', () => {
    const scan: Activity[] = [{ type: 'playing', name: 'Factorio', timestamps: { start: 1000 } }];
    const ipc: Activity = { type: 'playing', name: 'osu!lazer', details: 'In Menu' };
    const merged = mergeActivities(scan, ipc);
    expect(merged.map((a) => a.name)).toEqual(['osu!lazer', 'Factorio']);
  });

  it('matches Steam installed game from executable path in detectActivitiesWithInfo (Windows and POSIX paths)', () => {
    const steamSource = createSteamSourceDetector(() => [
      { appId: 730, name: 'Counter-Strike 2', installDir: 'C:\\Steam\\steamapps\\common\\Counter-Strike Global Offensive' },
      { appId: 570, name: 'Dota 2', installDir: '/home/player/.local/share/Steam/steamapps/common/dota 2 beta' },
    ]);

    const detectedWin = detectActivitiesWithInfo(
      [
        {
          pid: 1234,
          name: 'cs2.exe',
          cmdline: 'C:\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe',
          exe: 'C:\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe',
        },
      ],
      [],
      [steamSource],
    );

    expect(detectedWin).toHaveLength(1);
    expect(detectedWin[0]?.matched).toEqual({
      id: 'steam-730',
      name: 'Counter-Strike 2',
      type: 'playing',
    });

    const detectedPosix = detectActivitiesWithInfo(
      [
        {
          pid: 5678,
          name: 'dota2',
          cmdline: '/home/player/.local/share/Steam/steamapps/common/dota 2 beta/game/bin/linuxsteamrt64/dota2',
          exe: '/home/player/.local/share/Steam/steamapps/common/dota 2 beta/game/bin/linuxsteamrt64/dota2',
        },
      ],
      [],
      [steamSource],
    );

    expect(detectedPosix).toHaveLength(1);
    expect(detectedPosix[0]?.matched).toEqual({
      id: 'steam-570',
      name: 'Dota 2',
      type: 'playing',
    });
  });
});

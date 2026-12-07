import { app } from 'electron';
import type { AppUpdater } from 'electron-updater';
import path from 'path';
import fs from 'fs';

export type UpdateChannel = 'stable' | 'alpha';

export interface UpdaterChannelSettings {
  channel: 'latest' | 'alpha';
  allowPrerelease: boolean;
  allowDowngrade: boolean;
}

export type UpdaterChannelTarget = Pick<
  AppUpdater,
  'channel' | 'allowPrerelease' | 'allowDowngrade' | 'setFeedURL'
>;

export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return value === 'stable' || value === 'alpha';
}

export function defaultUpdateChannelForVersion(version: string): UpdateChannel {
  return /-(alpha|beta|rc|edge)/i.test(version) ? 'alpha' : 'stable';
}

export function getUpdateChannelPath(): string {
  return path.join(app.getPath('userData'), 'update-channel.json');
}

export function parseUpdateChannelFile(raw: string, fallback: UpdateChannel = 'stable'): UpdateChannel {
  try {
    const parsed = JSON.parse(raw) as { channel?: unknown } | null;
    if (parsed && typeof parsed === 'object' && isUpdateChannel(parsed.channel)) {
      return parsed.channel;
    }
  } catch {
    // Ignore malformed file and use fallback
  }
  return fallback;
}

export function loadUpdateChannel(filePath?: string, appVersion?: string): UpdateChannel {
  const fallback = defaultUpdateChannelForVersion(appVersion ?? safeGetAppVersion());
  try {
    return parseUpdateChannelFile(fs.readFileSync(filePath ?? getUpdateChannelPath(), 'utf-8'), fallback);
  } catch {
    return fallback;
  }
}

export function saveUpdateChannel(channel: UpdateChannel, filePath?: string): void {
  if (!isUpdateChannel(channel)) return;
  const target = filePath ?? getUpdateChannelPath();
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ channel }, null, 2), 'utf-8');
    fs.renameSync(tmp, target);
  } catch (err) {
    console.warn('[update] Failed to persist update channel:', err);
  }
}

export function resolveUpdaterSettings(
  channel: UpdateChannel,
  currentVersion: string,
): UpdaterChannelSettings {
  if (channel === 'alpha') {
    return {
      channel: 'alpha',
      allowPrerelease: true,
      allowDowngrade: false,
    };
  }
  return {
    channel: 'latest',
    allowPrerelease: false,
    allowDowngrade: defaultUpdateChannelForVersion(currentVersion) === 'alpha',
  };
}

export function applyUpdaterChannel(
  autoUpdater: UpdaterChannelTarget,
  channel: UpdateChannel,
  currentVersion: string = safeGetAppVersion(),
): UpdaterChannelSettings {
  const settings = resolveUpdaterSettings(channel, currentVersion);
  autoUpdater.channel = settings.channel;
  autoUpdater.allowPrerelease = settings.allowPrerelease;
  try {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: 'RichardDavid7',
      repo: 'balacopapo',
    });
  } catch {
    // Keep packaged app-update.yml feed if custom feed override fails
  }
  // AppUpdater's `channel` setter sets `allowDowngrade = true` as a side effect.
  // Re-apply our explicit policy AFTER setting `.channel` so switching to alpha
  // never unexpectedly downgrades a newer stable install.
  autoUpdater.allowDowngrade = settings.allowDowngrade;
  return settings;
}

function safeGetAppVersion(): string {
  try {
    return app.getVersion();
  } catch {
    return '0.0.0';
  }
}

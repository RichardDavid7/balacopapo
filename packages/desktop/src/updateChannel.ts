import { app } from 'electron';
import path from 'path';
import fs from 'fs';

export type UpdateChannel = 'stable' | 'alpha';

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

function safeGetAppVersion(): string {
  try {
    return app.getVersion();
  } catch {
    return '0.0.0';
  }
}

import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  defaultUpdateChannelForVersion,
  loadUpdateChannel,
  parseUpdateChannelFile,
  saveUpdateChannel,
} from './updateChannel';

vi.mock('electron', () => ({
  app: {
    getPath: () => '/nonexistent-userdata',
    getVersion: () => '1.0.0',
  },
}));

describe('updateChannel', () => {
  it('defaults to alpha when running an alpha/beta/rc build and stable for final releases', () => {
    expect(defaultUpdateChannelForVersion('0.24.1-alpha')).toBe('alpha');
    expect(defaultUpdateChannelForVersion('1.2.0-rc.1')).toBe('alpha');
    expect(defaultUpdateChannelForVersion('1.2.0')).toBe('stable');
  });

  it('persists and reloads the chosen update channel cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bp-upd-ch-'));
    const file = path.join(tmpDir, 'update-channel.json');
    try {
      expect(loadUpdateChannel(file, '1.0.0')).toBe('stable');
      saveUpdateChannel('alpha', file);
      expect(loadUpdateChannel(file, '1.0.0')).toBe('alpha');
      saveUpdateChannel('stable', file);
      expect(loadUpdateChannel(file, '0.24.1-alpha')).toBe('stable');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('falls back safely on corrupted JSON', () => {
    expect(parseUpdateChannelFile('{not-json', 'stable')).toBe('stable');
    expect(parseUpdateChannelFile('{"channel":"nightly"}', 'alpha')).toBe('alpha');
  });
});

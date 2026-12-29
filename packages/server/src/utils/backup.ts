import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { config } from '../config.js';

export type SnapshotReason = 'pre-migration' | 'scheduled' | 'manual';

export interface SnapshotInfo {
  path: string;
  reason: SnapshotReason;
  bytes: number;
  mtimeMs: number;
}

const REASONS: SnapshotReason[] = ['pre-migration', 'scheduled', 'manual'];

function ensureDir(): string {
  fs.mkdirSync(config.backup.dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(config.backup.dir, 0o700);
  } catch {
    // Non-POSIX filesystems (e.g. Windows) may ignore chmod
  }
  return config.backup.dir;
}

function timestamp(): string {
  // 2026-06-20T14:03:09.123Z -> 20260620T140309123 (ms precision keeps names unique
  // and sortable; VACUUM INTO throws if the target file already exists).
  return new Date().toISOString().replace(/[-:.]/g, '').replace(/Z$/, '');
}

/** Synchronous, WAL-safe snapshot via VACUUM INTO. Returns the absolute path. */
export function createSnapshot(db: Database.Database, reason: SnapshotReason): string {
  const dir = ensureDir();
  const ts = timestamp();
  // VACUUM INTO throws if the target already exists. Millisecond precision keeps
  // names unique under normal use, but tight loops can collide within the same
  // millisecond — append a disambiguating counter on collision to guarantee a
  // free, sortable path.
  let file = path.join(dir, `backspace-${ts}-${reason}.db`);
  for (let n = 1; fs.existsSync(file); n++) {
    file = path.join(dir, `backspace-${ts}-${String(n).padStart(3, '0')}-${reason}.db`);
  }
  db.prepare('VACUUM INTO ?').run(file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Non-POSIX filesystems (e.g. Windows) may ignore chmod
  }
  runOffsite(file);
  return file;
}

/**
 * Parses `BACKUP_OFFSITE_CMD` into an executable and argument vector without
 * invoking a shell (`/bin/sh -c`). Respects single/double quotes and backslash
 * escapes; any `$1` token is replaced with `snapshotPath`, otherwise
 * `snapshotPath` is appended as the final argument.
 */
export function parseOffsiteCommand(
  cmd: string,
  snapshotPath: string,
): { executable: string; args: string[] } | null {
  const tokens: string[] = [];
  let current = '';
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cmd.length) {
        current += cmd[++i]!;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < cmd.length) {
      current += cmd[++i]!;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = '';
        inToken = false;
      }
      continue;
    }
    current += ch;
    inToken = true;
  }

  if (inToken) {
    tokens.push(current);
  }
  if (tokens.length === 0) return null;

  const [executable, ...rawArgs] = tokens;
  let injected = false;
  const args = rawArgs.map((arg) => {
    if (arg === '$1') {
      injected = true;
      return snapshotPath;
    }
    return arg;
  });
  if (!injected) {
    args.push(snapshotPath);
  }
  return { executable: executable!, args };
}

function runOffsite(snapshotPath: string): void {
  const cmd = config.backup.offsiteCmd;
  if (!cmd) return;
  const parsed = parseOffsiteCommand(cmd, snapshotPath);
  if (!parsed) return;
  // Best-effort: failures are logged, never fatal. Executed directly without a shell.
  execFile(parsed.executable, parsed.args, (err, _stdout, stderr) => {
    if (err) console.error('[backup] off-box hook failed:', err.message, stderr ?? '');
  });
}

export function listSnapshots(): SnapshotInfo[] {
  if (!fs.existsSync(config.backup.dir)) return [];
  return fs.readdirSync(config.backup.dir)
    .filter(f => f.endsWith('.db'))
    .map((f): SnapshotInfo | null => {
      const reason = REASONS.find(r => f.endsWith(`-${r}.db`));
      if (!reason) return null;
      const full = path.join(config.backup.dir, f);
      const st = fs.statSync(full);
      return { path: full, reason, bytes: st.size, mtimeMs: st.mtimeMs };
    })
    .filter((s): s is SnapshotInfo => s !== null)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
}

export function pruneSnapshots(): void {
  const keep: Record<SnapshotReason, number> = {
    'pre-migration': config.backup.keepPreMigration,
    scheduled: config.backup.keepScheduled,
    manual: config.backup.keepManual,
  };
  for (const reason of REASONS) {
    const ofReason = listSnapshots().filter(s => s.reason === reason); // newest-first
    for (const stale of ofReason.slice(keep[reason])) {
      try { fs.unlinkSync(stale.path); } catch (err) {
        console.error(`[backup] failed to prune ${stale.path}: ${(err as Error).message}`);
      }
    }
  }
}

/**
 * Append-only, size-capped error log for the main process.
 *
 * Without a process-level handler, any stray exception in the main process makes
 * Electron show the native "A JavaScript error occurred in the main process"
 * dialog (the "crash" Windows users see). We log instead and keep running; the
 * file also gives bug reports something to attach.
 */
import fs from 'fs';
import path from 'path';

export const ERROR_LOG_MAX_BYTES = 256 * 1024;

export function formatError(err: unknown): string {
  if (err instanceof Error) return err.stack ?? `${err.name}: ${err.message}`;
  try {
    return typeof err === 'string' ? err : JSON.stringify(err);
  } catch {
    return String(err);
  }
}

export function appendErrorLog(filePath: string, label: string, err: unknown, now = new Date()): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    let existing = '';
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > ERROR_LOG_MAX_BYTES) {
        // Keep the newest half so the log never grows without bound.
        existing = fs.readFileSync(filePath, 'utf-8').slice(-Math.floor(ERROR_LOG_MAX_BYTES / 2));
        fs.writeFileSync(filePath, existing);
      }
    } catch {
      // No log yet.
    }
    fs.appendFileSync(filePath, `[${now.toISOString()}] ${label}\n${formatError(err)}\n\n`);
  } catch {
    // Logging must never throw.
  }
}

export interface ProcessErrorHandlerDeps {
  proc: Pick<NodeJS.Process, 'on'>;
  logFile: string;
  onError?: (label: string, err: unknown) => void;
}

export function installProcessErrorHandlers({ proc, logFile, onError }: ProcessErrorHandlerDeps): void {
  const handle = (label: string) => (err: unknown) => {
    console.error(`[main] ${label}:`, err);
    appendErrorLog(logFile, label, err);
    try {
      onError?.(label, err);
    } catch {
      // ignore
    }
  };
  proc.on('uncaughtException', handle('uncaughtException'));
  proc.on('unhandledRejection', handle('unhandledRejection'));
}

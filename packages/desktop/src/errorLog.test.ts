import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ERROR_LOG_MAX_BYTES, appendErrorLog, formatError, installProcessErrorHandlers } from './errorLog';

describe('errorLog', () => {
  it('formats errors, strings and unserialisable values', () => {
    expect(formatError(new Error('boom'))).toContain('boom');
    expect(formatError('plain')).toBe('plain');
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(typeof formatError(circular)).toBe('string');
  });

  it('appends entries and trims the file once it is too large', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errlog-'));
    const file = path.join(dir, 'logs', 'main-errors.log');
    appendErrorLog(file, 'uncaughtException', new Error('first'), new Date('2026-12-19T00:00:00Z'));
    expect(fs.readFileSync(file, 'utf-8')).toContain('[2026-12-19T00:00:00.000Z] uncaughtException');

    fs.writeFileSync(file, 'x'.repeat(ERROR_LOG_MAX_BYTES + 10));
    appendErrorLog(file, 'unhandledRejection', 'last');
    const content = fs.readFileSync(file, 'utf-8');
    expect(content.length).toBeLessThan(ERROR_LOG_MAX_BYTES);
    expect(content).toContain('unhandledRejection');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('registers both handlers and never lets a failing callback escape', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errlog-'));
    const handlers: Record<string, (err: unknown) => void> = {};
    const proc = { on: vi.fn((event: string, cb: (err: unknown) => void) => { handlers[event] = cb; return proc; }) };
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    installProcessErrorHandlers({
      proc: proc as unknown as NodeJS.Process,
      logFile: path.join(dir, 'e.log'),
      onError: () => { throw new Error('callback failure'); },
    });
    expect(Object.keys(handlers).sort()).toEqual(['uncaughtException', 'unhandledRejection']);
    expect(() => handlers.uncaughtException!(new Error('x'))).not.toThrow();
    expect(fs.readFileSync(path.join(dir, 'e.log'), 'utf-8')).toContain('uncaughtException');
    errSpy.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

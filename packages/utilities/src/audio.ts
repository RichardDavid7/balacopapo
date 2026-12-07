import { spawn } from 'node:child_process';
import type http from 'node:http';

export const SAMPLE_RATE = 48_000;
export const CHANNELS = 2;

export interface StreamWavCompletion {
  exitCode: number;
  pcmBytes: number;
  aborted: boolean;
}

export function redactSensitiveUrlParams(text: string): string {
  return text.replace(/([?&](?:t|s|p|password|token)=)[^&\s'"]+/gi, '$1[redacted]');
}

/**
 * Decodifica qualquer entrada (arquivo local, cache yt-dlp ou URL/rádio) em
 * stream WAV PCM 48 kHz estéreo 16-bit direto para a resposta HTTP da WebView.
 */
export function streamWav(
  ffmpegPath: string,
  input: string,
  startSec: number,
  res: http.ServerResponse,
  onError?: (msg: string) => void,
  onComplete?: (info: StreamWavCompletion) => void,
): () => void {
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  const isRemote = /^https?:\/\//i.test(input);
  if (isRemote) {
    args.push('-protocol_whitelist', 'http,https,tls,tcp');
  }
  if (startSec > 0) args.push('-ss', String(startSec));
  args.push('-i', input, '-vn', '-f', 'wav', '-ar', String(SAMPLE_RATE), '-ac', String(CHANNELS), 'pipe:1');

  const child = spawn(ffmpegPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  let rawBytes = 0;
  let childClosed = false;
  let resDone = false;
  let exitCode = 0;
  let aborted = false;
  let killedByCleanup = false;
  let completed = false;

  const maybeComplete = () => {
    if (completed || killedByCleanup || !childClosed || !resDone) return;
    completed = true;
    const pcmBytes = Math.max(0, rawBytes - 44);
    onComplete?.({ exitCode, pcmBytes, aborted });
  };

  child.stderr.on('data', (d: Buffer) => {
    if (stderr.length < 1000) stderr += d.toString('utf8');
  });
  child.stdout.on('data', (chunk: Buffer) => {
    rawBytes += chunk.length;
  });

  res.writeHead(200, {
    'Content-Type': 'audio/wav',
    'Cache-Control': 'no-store',
  });
  child.stdout.pipe(res);

  const killChild = () => {
    if (!child.killed) child.kill('SIGKILL');
  };

  const cleanup = () => {
    if (!childClosed) {
      aborted = true;
      killedByCleanup = true;
    }
    killChild();
  };

  res.once('finish', () => {
    resDone = true;
    maybeComplete();
  });
  res.once('close', () => {
    resDone = true;
    if (!childClosed && !res.writableFinished) {
      aborted = true;
      killChild();
    }
    maybeComplete();
  });
  child.on('error', (err) => {
    exitCode = 1;
    onError?.(`ffmpeg erro: ${redactSensitiveUrlParams(err.message)}`);
    if (!res.writableEnded) res.end();
    childClosed = true;
    if (res.writableFinished) resDone = true;
    maybeComplete();
  });
  child.on('close', (code) => {
    exitCode = code ?? 0;
    childClosed = true;
    if (code && code !== 0 && !aborted) {
      const detail = redactSensitiveUrlParams(stderr.trim().split('\n').pop() ?? '');
      onError?.(`ffmpeg saiu com código ${code}: ${detail}`);
    }
    if (!res.writableEnded) res.end();
    if (res.writableFinished) resDone = true;
    maybeComplete();
  });
  return cleanup;
}

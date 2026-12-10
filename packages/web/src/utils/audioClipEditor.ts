/**
 * Client-side Web Audio helpers for the Soundboard mini editor:
 * - Waveform peak extraction for visual trim preview
 * - Precision start/end trimming + ReplayGain-style linear loudness normalization
 *   (two-stage gated RMS targeting -14 dBFS with pure linear prevent-clipping cap at -1 dBFS,
 *   preserving 100% of the original dynamic range without compression or waveshaping)
 * - Dependency-free 16-bit PCM WAV encoding
 */

/** Target active RMS loudness (~ -14 dBFS), matching typical voice/soundboard levels. */
export const TARGET_NORMALIZE_RMS = 0.2;
/** Peak ceiling (-1 dBFS) used to cap linear gain (ReplayGain prevent-clipping, leaves Opus headroom). */
export const NORMALIZE_PEAK_CEILING = 0.891;

export function computeWaveformPeaks(buffer: AudioBuffer, barCount: number): number[] {
  const safeBars = Math.max(1, Math.min(200, Math.floor(barCount)));
  const channelData = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channelData.length / safeBars));
  const peaks: number[] = [];

  for (let i = 0; i < safeBars; i++) {
    const start = i * blockSize;
    const end = Math.min(channelData.length, start + blockSize);
    let max = 0;
    for (let j = start; j < end; j++) {
      const v = Math.abs(channelData[j] ?? 0);
      if (v > max) max = v;
    }
    peaks.push(max);
  }
  return peaks;
}

/**
 * Computes the peak amplitude across all channels within [startSample, endSample).
 */
export function findPeakAmplitude(buffer: AudioBuffer, startSample: number, endSample: number): number {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = startSample; i < endSample; i++) {
      const v = Math.abs(data[i] ?? 0);
      if (v > peak) peak = v;
    }
  }
  return peak;
}

/**
 * Computes two-stage gated RMS loudness across all channels in [startSample, endSample),
 * similar to ReplayGain 2.0 / EBU R128 gating:
 * 1. Absolute gate ignores near-silent 20 ms windows (< -46 dBFS).
 * 2. Relative gate ignores windows more than 10 dB below the active mean so quiet
 *    tails / background noise do not inflate the gain of the main sound.
 */
export function computeActiveRms(buffer: AudioBuffer, startSample: number, endSample: number): number {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const totalFrames = Math.max(0, endSample - startSample);
  if (totalFrames === 0) return 0;

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  const windowSize = Math.max(1, Math.round(buffer.sampleRate * 0.02));
  const silenceGateSq = 0.005 * 0.005; // ~ -46 dBFS
  const activeWindows: Array<{ meanSq: number; samples: number }> = [];
  let activeSumSq = 0;
  let activeCount = 0;
  let globalSumSq = 0;
  let globalCount = 0;

  for (let wStart = startSample; wStart < endSample; wStart += windowSize) {
    const wEnd = Math.min(endSample, wStart + windowSize);
    let wSumSq = 0;
    let wSamples = 0;
    for (let i = wStart; i < wEnd; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const s = channels[ch]![i] ?? 0;
        wSumSq += s * s;
        wSamples++;
      }
    }
    if (wSamples === 0) continue;
    globalSumSq += wSumSq;
    globalCount += wSamples;
    const wMeanSq = wSumSq / wSamples;
    if (wMeanSq >= silenceGateSq) {
      activeSumSq += wSumSq;
      activeCount += wSamples;
      activeWindows.push({ meanSq: wMeanSq, samples: wSamples });
    }
  }

  if (activeCount > 0) {
    const absoluteMeanSq = activeSumSq / activeCount;
    const relativeGateSq = absoluteMeanSq * 0.1; // -10 dB relative gate (ReplayGain / EBU R128)
    let gatedSumSq = 0;
    let gatedCount = 0;
    for (const w of activeWindows) {
      if (w.meanSq >= relativeGateSq) {
        gatedSumSq += w.meanSq * w.samples;
        gatedCount += w.samples;
      }
    }
    if (gatedCount > 0) {
      return Math.sqrt(gatedSumSq / gatedCount);
    }
    return Math.sqrt(absoluteMeanSq);
  }
  return globalCount > 0 ? Math.sqrt(globalSumSq / globalCount) : 0;
}

/**
 * Computes a ReplayGain-style uniform linear gain for [startSample, endSample):
 * aims for TARGET_NORMALIZE_RMS (-14 dBFS) and caps gain by peak headroom
 * (NORMALIZE_PEAK_CEILING, -1 dBFS) to prevent clipping without any dynamic
 * compression or nonlinear waveshaping. Clamped to [0.15, 8.0].
 */
export function computeNormalizeGain(
  buffer: AudioBuffer,
  startSample: number,
  endSample: number,
): number {
  const rms = computeActiveRms(buffer, startSample, endSample);
  if (rms <= 1e-4) return 1;
  const targetGain = TARGET_NORMALIZE_RMS / rms;
  const peak = findPeakAmplitude(buffer, startSample, endSample);
  const peakSafeGain = peak > 1e-6 ? NORMALIZE_PEAK_CEILING / peak : 8;
  return Math.max(0.15, Math.min(8, targetGain, peakSafeGain));
}

/** Default WAV size cap (900 KB) to stay safely under 1 MB reverse-proxy limits with multipart framing. */
export const DEFAULT_MAX_WAV_BYTES = 900 * 1024;
const MIN_RESAMPLE_RATE = 16_000;

export interface TrimAndNormalizeOptions {
  maxBytes?: number;
}

/**
 * Trims `buffer` to `[startSec, endSec]`, optionally applying ReplayGain-style linear
 * loudness normalization (two-stage gated RMS targeting -14 dBFS with pure linear
 * prevent-clipping cap at -1 dBFS — no compression), and encodes the result as a 16-bit PCM WAV Blob.
 * Automatically downmixes stereo to mono and resamples cleanly if needed to fit within `options.maxBytes`.
 */
export function trimAndNormalizeToWav(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  normalize: boolean,
  options?: TrimAndNormalizeOptions,
): { blob: Blob; durationMs: number } {
  const sampleRate = buffer.sampleRate;
  const srcChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const totalSamples = buffer.length;
  const startSample = Math.max(0, Math.min(totalSamples - 1, Math.floor(startSec * sampleRate)));
  const endSample = Math.max(startSample + 1, Math.min(totalSamples, Math.ceil(endSec * sampleRate)));
  const frameCount = endSample - startSample;
  const durationSec = frameCount / sampleRate;

  const gain = normalize ? computeNormalizeGain(buffer, startSample, endSample) : 1;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_WAV_BYTES;
  const bytesPerSample = 2;

  let outChannels = srcChannels;
  let outSampleRate = sampleRate;
  let outFrameCount = frameCount;

  if (44 + outFrameCount * outChannels * bytesPerSample > maxBytes) {
    // Step 1: downmix stereo to mono
    outChannels = 1;
    if (44 + outFrameCount * outChannels * bytesPerSample > maxBytes) {
      // Step 2: downsample cleanly with linear interpolation
      const targetSampleRate = Math.min(
        sampleRate,
        Math.max(
          MIN_RESAMPLE_RATE,
          Math.floor((maxBytes - 44) / Math.max(0.1, durationSec * outChannels * bytesPerSample)),
        ),
      );
      outSampleRate = targetSampleRate;
      outFrameCount = Math.max(1, Math.floor(durationSec * outSampleRate));
    }
  }

  const dataByteLength = outFrameCount * outChannels * bytesPerSample;
  const arrayBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(arrayBuffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, outChannels, true);
  view.setUint32(24, outSampleRate, true);
  view.setUint32(28, outSampleRate * outChannels * bytesPerSample, true);
  view.setUint16(32, outChannels * bytesPerSample, true);
  view.setUint16(34, 16, true); // 16-bit
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < srcChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  const readMonoAt = (frameOffset: number): number => {
    const idx = startSample + frameOffset;
    if (srcChannels >= 2) {
      return ((channels[0]![idx] ?? 0) + (channels[1]![idx] ?? 0)) * 0.5;
    }
    return channels[0]![idx] ?? 0;
  };

  let offset = 44;
  if (outSampleRate === sampleRate) {
    for (let i = 0; i < outFrameCount; i++) {
      if (outChannels === 1 && srcChannels >= 2) {
        const scaled = readMonoAt(i) * gain;
        const sample = Math.max(-1, Math.min(1, scaled));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      } else {
        const idx = startSample + i;
        for (let ch = 0; ch < outChannels; ch++) {
          const scaled = (channels[ch]![idx] ?? 0) * gain;
          const sample = Math.max(-1, Math.min(1, scaled));
          view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
          offset += 2;
        }
      }
    }
  } else {
    const rateRatio = sampleRate / outSampleRate;
    const maxSrcOffset = frameCount - 1;
    for (let i = 0; i < outFrameCount; i++) {
      const pos = i * rateRatio;
      const i0 = Math.min(maxSrcOffset, Math.floor(pos));
      const i1 = Math.min(maxSrcOffset, i0 + 1);
      const frac = pos - i0;
      const s0 = readMonoAt(i0);
      const s1 = readMonoAt(i1);
      const interpolated = s0 + (s1 - s0) * frac;
      const scaled = interpolated * gain;
      const sample = Math.max(-1, Math.min(1, scaled));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return {
    blob: new Blob([arrayBuffer], { type: 'audio/wav' }),
    durationMs: Math.round(durationSec * 1000),
  };
}

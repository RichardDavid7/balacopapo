import { describe, it, expect } from 'vitest';
import {
  computeNormalizeGain,
  computeWaveformPeaks,
  DEFAULT_MAX_WAV_BYTES,
  findPeakAmplitude,
  NORMALIZE_PEAK_CEILING,
  trimAndNormalizeToWav,
} from './audioClipEditor';

function makeFakeBuffer(samples: number[], sampleRate = 8000): AudioBuffer {
  const data = new Float32Array(samples);
  return {
    sampleRate,
    length: data.length,
    duration: data.length / sampleRate,
    numberOfChannels: 1,
    getChannelData: () => data,
    copyFromChannel: () => {},
    copyToChannel: () => {},
  } as unknown as AudioBuffer;
}

function makeStereoBuffer(left: Float32Array, right: Float32Array, sampleRate = 48000): AudioBuffer {
  return {
    sampleRate,
    length: left.length,
    duration: left.length / sampleRate,
    numberOfChannels: 2,
    getChannelData: (ch: number) => (ch === 0 ? left : right),
    copyFromChannel: () => {},
    copyToChannel: () => {},
  } as unknown as AudioBuffer;
}

describe('audioClipEditor', () => {
  it('computes waveform peaks across buckets', () => {
    const buf = makeFakeBuffer([0, 0.2, 0.8, 0.1, 0, -0.5, 0.1, 0.05]);
    const peaks = computeWaveformPeaks(buf, 4);
    expect(peaks).toHaveLength(4);
    expect(peaks[0]).toBeCloseTo(0.2, 3);
    expect(peaks[1]).toBeCloseTo(0.8, 3);
    expect(peaks[2]).toBeCloseTo(0.5, 3);
    expect(peaks[3]).toBeCloseTo(0.1, 3);
  });

  it('finds peak amplitude within a sub-range', () => {
    const buf = makeFakeBuffer([0.1, 0.2, 0.9, -0.4, 0.1, 0.1, 0.1, 0.1], 8);
    // Samples 4..8 (peak 0.1)
    expect(findPeakAmplitude(buf, 4, 8)).toBeCloseTo(0.1, 3);
    // Samples 0..4 (peak 0.9)
    expect(findPeakAmplitude(buf, 0, 4)).toBeCloseTo(0.9, 3);
  });

  it('trims and loudness-normalizes quiet audio into a valid 16-bit PCM WAV blob', async () => {
    // 1 second of 8kHz quiet signal (RMS 0.05)
    const samples = new Array(8000).fill(0).map((_, i) => (i % 2 === 0 ? 0.05 : -0.05));
    const buf = makeFakeBuffer(samples, 8000);

    const { blob, durationMs } = trimAndNormalizeToWav(buf, 0.25, 0.75, true);
    expect(durationMs).toBe(500);
    expect(blob.type).toBe('audio/wav');

    const ab = await blob.arrayBuffer();
    const view = new DataView(ab);
    // RIFF header
    expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe('RIFF');
    expect(String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))).toBe('WAVE');
    // 4000 samples * 2 bytes + 44 header bytes
    expect(ab.byteLength).toBe(44 + 4000 * 2);

    // Normalized RMS target is ~0.20 (~6553 in 16-bit PCM), boosted 4x from 0.05
    const firstSample = Math.abs(view.getInt16(44, true));
    expect(firstSample).toBeGreaterThan(6000);
    expect(firstSample).toBeLessThan(7200);
  });

  it('attenuates overly loud audio linearly without dynamic compression', async () => {
    // 1 second of 8kHz brickwalled loud signal (amplitude 0.95)
    const samples = new Array(8000).fill(0).map((_, i) => (i % 2 === 0 ? 0.95 : -0.95));
    const buf = makeFakeBuffer(samples, 8000);

    const gain = computeNormalizeGain(buf, 0, 8000);
    expect(gain).toBeLessThan(0.3);

    const { blob } = trimAndNormalizeToWav(buf, 0, 0.5, true);
    const ab = await blob.arrayBuffer();
    const view = new DataView(ab);
    const firstSample = Math.abs(view.getInt16(44, true));
    // Attenuated down to ~0.20 * 32767 (~6553)
    expect(firstSample).toBeGreaterThan(6000);
    expect(firstSample).toBeLessThan(7200);
  });

  it('caps linear gain by peak headroom (ReplayGain prevent-clipping) and preserves dynamic range without compression', async () => {
    // 1s at 8 kHz: mostly quiet body at 0.05 with a sharp transient peak at 0.50 (10:1 crest ratio).
    // Naive RMS gain would be 0.20 / 0.05 = 4x (pushing the 0.50 peak to 2.0 and compressing it).
    // ReplayGain prevent-clipping caps linear gain to 0.891 / 0.50 = 1.782x so the 10:1 ratio stays exact.
    const samples = new Array(8000).fill(0).map((_, i) => (i % 2 === 0 ? 0.05 : -0.05));
    samples[1000] = 0.5;
    const buf = makeFakeBuffer(samples, 8000);

    const gain = computeNormalizeGain(buf, 0, 8000);
    expect(gain).toBeCloseTo(NORMALIZE_PEAK_CEILING / 0.5, 2);

    const { blob } = trimAndNormalizeToWav(buf, 0, 1, true);
    const ab = await blob.arrayBuffer();
    const view = new DataView(ab);
    const bodyAmp = Math.abs(view.getInt16(44 + 100 * 2, true));
    const peakAmp = Math.abs(view.getInt16(44 + 1000 * 2, true));

    // Peak lands right at -1 dBFS (0.891 * 32767 ≈ 29195) without clipping or waveshaping
    expect(peakAmp).toBeLessThanOrEqual(Math.ceil(NORMALIZE_PEAK_CEILING * 32767) + 1);
    expect(peakAmp).toBeGreaterThan(28500);
    // Exact 10:1 dynamic ratio between transient peak and body is preserved (no compression)
    expect(peakAmp / bodyAmp).toBeCloseTo(10, 1);
  });

  it('uses relative -10 dB gating so quiet background tails do not inflate ReplayGain loudness', () => {
    // First 0.2s loud main body at 0.20, remaining 0.8s quiet tail at 0.01 (above -46 dBFS, >10 dB below body).
    const samples = new Array(8000).fill(0).map((_, i) => {
      const amp = i < 1600 ? 0.2 : 0.01;
      return i % 2 === 0 ? amp : -amp;
    });
    const buf = makeFakeBuffer(samples, 8000);

    // Relative gating measures the 0.20 main body instead of being dragged down by the 0.01 tail -> gain ~1.0
    const gain = computeNormalizeGain(buf, 0, 8000);
    expect(gain).toBeGreaterThan(0.9);
    expect(gain).toBeLessThan(1.1);
  });

  it('downmixes stereo to mono when mono fits within maxBytes without resampling', async () => {
    // 6s at 48 kHz stereo = 1,152,044 bytes (> 900 KB), mono = 576,044 bytes (<= 900 KB)
    const sampleRate = 48_000;
    const length = sampleRate * 6;
    const left = new Float32Array(length).fill(0.4);
    const right = new Float32Array(length).fill(0.2);
    const buf = makeStereoBuffer(left, right, sampleRate);

    const { blob, durationMs } = trimAndNormalizeToWav(buf, 0, 6, false);
    expect(durationMs).toBe(6000);
    expect(blob.size).toBeLessThanOrEqual(DEFAULT_MAX_WAV_BYTES);

    const ab = await blob.arrayBuffer();
    const view = new DataView(ab);
    expect(view.getUint16(22, true)).toBe(1); // downmixed to mono
    expect(view.getUint32(24, true)).toBe(sampleRate); // kept original 48 kHz
    // Average of 0.4 and 0.2 is 0.3 (~9830 in 16-bit PCM)
    expect(view.getInt16(44, true)).toBeGreaterThan(9500);
    expect(view.getInt16(44, true)).toBeLessThan(10200);
  });

  it('downmixes and resamples a 10s 48kHz stereo clip (1.92 MB) to <= 900 KB', async () => {
    const sampleRate = 48_000;
    const length = sampleRate * 10;
    const left = new Float32Array(length);
    const right = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      left[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 0.5;
      right[i] = left[i]!;
    }
    const buf = makeStereoBuffer(left, right, sampleRate);

    const { blob, durationMs } = trimAndNormalizeToWav(buf, 0, 10, false);
    expect(durationMs).toBe(10_000);
    expect(blob.size).toBeLessThanOrEqual(DEFAULT_MAX_WAV_BYTES);

    const ab = await blob.arrayBuffer();
    const view = new DataView(ab);
    expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe('RIFF');
    expect(String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11))).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1); // mono
    const outRate = view.getUint32(24, true);
    expect(outRate).toBeLessThan(sampleRate);
    expect(outRate).toBeGreaterThanOrEqual(16_000);
  });

  it('respects a custom maxBytes option', async () => {
    const sampleRate = 48_000;
    const length = sampleRate * 2; // 2s stereo = 384 KB
    const buf = makeStereoBuffer(new Float32Array(length).fill(0.1), new Float32Array(length).fill(0.1), sampleRate);

    const { blob } = trimAndNormalizeToWav(buf, 0, 2, false, { maxBytes: 100 * 1024 });
    expect(blob.size).toBeLessThanOrEqual(100 * 1024);
  });
});

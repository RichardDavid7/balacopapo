import crypto from 'node:crypto';
import type { MusicBotCommand, MusicTrack } from '@backspace/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BalacopapoApi } from './api.js';
import type { UtilitiesConfig } from './config.js';
import { ChannelPlayer } from './player.js';
import { TrackQueue } from './queue.js';
import { cacheKey, parseYtdlpMeta, type TrackResolver } from './resolver.js';

const t = (id: string): MusicTrack => ({
  id, title: id, source: 'url', url: `http://x/${id}`, requestedByUserId: 'u', requestedByName: 'U', addedAt: 0,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TrackQueue', () => {
  it('starts first track, queues the rest, ignores duplicates', () => {
    const q = new TrackQueue();
    expect(q.add(t('a'))).toBe(true);
    expect(q.add(t('b'))).toBe(false);
    expect(q.add(t('b'))).toBe(false);
    expect(q.queue.map((x) => x.id)).toEqual(['b']);
  });

  it('inserts at index 0 when add(..., true) is called while playing', () => {
    const q = new TrackQueue();
    expect(q.add(t('a'), true)).toBe(true);
    expect(q.current?.id).toBe('a');
    expect(q.queue).toEqual([]);

    expect(q.add(t('b'))).toBe(false);
    expect(q.add(t('c'))).toBe(false);
    expect(q.add(t('d'), true)).toBe(false);
    expect(q.queue.map((x) => x.id)).toEqual(['d', 'b', 'c']);

    // Duplicate tracks are still ignored even with playNext=true
    expect(q.add(t('a'), true)).toBe(false);
    expect(q.add(t('b'), true)).toBe(false);
    expect(q.queue.map((x) => x.id)).toEqual(['d', 'b', 'c']);
  });

  it('moves a queued track to the front only when idx > 0', () => {
    const q = new TrackQueue();
    q.add(t('a')); q.add(t('b')); q.add(t('c')); q.add(t('d'));

    expect(q.moveToFront('d')).toBe(true);
    expect(q.queue.map((x) => x.id)).toEqual(['d', 'b', 'c']);

    // Already at index 0 -> returns false
    expect(q.moveToFront('d')).toBe(false);
    expect(q.queue.map((x) => x.id)).toEqual(['d', 'b', 'c']);

    // Missing or currently playing -> returns false
    expect(q.moveToFront('a')).toBe(false);
    expect(q.moveToFront('missing')).toBe(false);
  });

  it('reorders queue according to orderIds and appends remaining tracks', () => {
    const q = new TrackQueue();
    q.add(t('a')); q.add(t('b')); q.add(t('c')); q.add(t('d')); q.add(t('e'));

    q.reorder(['d', 'unknown', 'b', 'd']);
    expect(q.queue.map((x) => x.id)).toEqual(['d', 'b', 'c', 'e']);

    // Empty orderIds is a no-op
    q.reorder([]);
    expect(q.queue.map((x) => x.id)).toEqual(['d', 'b', 'c', 'e']);
  });

  it('shuffles in place using crypto.randomInt Fisher-Yates without losing tracks', () => {
    const q = new TrackQueue();
    q.add(t('a')); q.add(t('b')); q.add(t('c')); q.add(t('d'));

    const spy = vi.spyOn(crypto, 'randomInt').mockImplementation((() => 0) as typeof crypto.randomInt);
    q.shuffle();

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy).toHaveBeenNthCalledWith(1, 0, 3);
    expect(spy).toHaveBeenNthCalledWith(2, 0, 2);
    // Swapping i=2 with 0 ([d, c, b]), then i=1 with 0 ([c, d, b])
    expect(q.queue.map((x) => x.id)).toEqual(['c', 'd', 'b']);
    expect(q.current?.id).toBe('a');

    // Also verify real CSPRNG shuffle preserves all items
    spy.mockRestore();
    const q2 = new TrackQueue();
    q2.add(t('cur'));
    const ids = Array.from({ length: 12 }, (_, idx) => `t${idx}`);
    for (const id of ids) q2.add(t(id));
    q2.shuffle();
    expect(q2.current?.id).toBe('cur');
    expect(q2.queue.map((x) => x.id).sort()).toEqual([...ids].sort());
  });

  it('advances and honours preferred id including with queue loop', () => {
    const q = new TrackQueue();
    q.add(t('a')); q.add(t('b')); q.add(t('c'));
    expect(q.advance('c')?.id).toBe('c');
    expect(q.queue.map((x) => x.id)).toEqual(['b']);
    expect(q.advance('missing')?.id).toBe('b');
    expect(q.advance()).toBeNull();

    const qLoop = new TrackQueue();
    qLoop.add(t('a')); qLoop.add(t('b')); qLoop.add(t('c'));
    qLoop.loopMode = 'queue';
    expect(qLoop.advance('c')?.id).toBe('c');
    expect(qLoop.queue.map((x) => x.id)).toEqual(['b', 'a']);
  });

  it('loops track and queue', () => {
    const q = new TrackQueue();
    q.add(t('a')); q.add(t('b'));
    q.loopMode = 'track';
    expect(q.onTrackEnded()?.id).toBe('a');
    q.loopMode = 'queue';
    expect(q.onTrackEnded()?.id).toBe('b');
    expect(q.queue.map((x) => x.id)).toEqual(['a']);
  });
});

describe('ChannelPlayer queue commands', () => {
  function makePlayer() {
    const cfg = {
      botName: 'Bot',
      ffmpegPath: 'ffmpeg',
      idleLeaveSec: 300,
    } as unknown as UtilitiesConfig;
    const api = {
      reportState: vi.fn(async () => undefined),
      getLivekitCredentials: vi.fn(),
    } as unknown as BalacopapoApi;
    const resolver = {
      resolve: vi.fn(async (track: MusicTrack) => ({ input: track.url })),
      prefetch: vi.fn(),
    } as unknown as TrackResolver;
    const player = new ChannelPlayer('ch-1', cfg, api, resolver, () => undefined);
    const cmd = (type: MusicBotCommand['type'], payload?: Record<string, unknown>): MusicBotCommand => ({
      id: 'cmd-1',
      channelId: 'ch-1',
      type,
      payload,
      issuedByUserId: 'u-1',
      createdAt: 0,
    });
    return { player, api, resolver, cmd };
  }

  it('handles playNext, queue_move to 0, queue_play_next, queue_jump, and queue_shuffle with prefetch', async () => {
    const { player, resolver, cmd } = makePlayer();
    const prefetchSpy = vi.mocked(resolver.prefetch);

    await player.handleCommand(cmd('play', { track: t('a') }));
    await player.handleCommand(cmd('play', { track: t('b') }));
    await player.handleCommand(cmd('play', { track: t('c'), playNext: true }));

    expect(player.queue.current?.id).toBe('a');
    expect(player.queue.queue.map((x) => x.id)).toEqual(['c', 'b']);
    expect(prefetchSpy).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'c' }));

    // queue_play_next moves 'b' to index 0 and prefetches 'b'
    prefetchSpy.mockClear();
    await player.handleCommand(cmd('queue_play_next', { trackId: 'b' }));
    expect(player.queue.queue.map((x) => x.id)).toEqual(['b', 'c']);
    expect(prefetchSpy).toHaveBeenCalledTimes(1);
    expect(prefetchSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));

    // queue_play_next on track already at index 0 does not re-prefetch
    prefetchSpy.mockClear();
    await player.handleCommand(cmd('queue_play_next', { trackId: 'b' }));
    expect(prefetchSpy).not.toHaveBeenCalled();

    // queue_move to index 0 prefetches new head
    await player.handleCommand(cmd('play', { track: t('d') }));
    prefetchSpy.mockClear();
    await player.handleCommand(cmd('queue_move', { trackId: 'd', toIndex: 0 }));
    expect(player.queue.queue.map((x) => x.id)).toEqual(['d', 'b', 'c']);
    expect(prefetchSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'd' }));

    // queue_shuffle with orderIds reorders deterministically and prefetches new head
    prefetchSpy.mockClear();
    await player.handleCommand(cmd('queue_shuffle', { orderIds: ['c', 42, 'd'] }));
    expect(player.queue.queue.map((x) => x.id)).toEqual(['c', 'd', 'b']);
    expect(prefetchSpy).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }));

    // queue_shuffle without orderIds shuffles locally and prefetches head
    prefetchSpy.mockClear();
    await player.handleCommand(cmd('queue_shuffle', {}));
    expect(player.queue.queue.map((x) => x.id).sort()).toEqual(['b', 'c', 'd']);
    expect(prefetchSpy).toHaveBeenCalledWith(expect.objectContaining({ id: player.queue.queue[0]?.id }));

    // queue_jump jumps directly to requested track
    await player.handleCommand(cmd('queue_jump', { trackId: 'd', nextTrackId: 'd' }));
    expect(player.queue.current?.id).toBe('d');
    expect(player.queue.queue.map((x) => x.id).sort()).toEqual(['b', 'c']);

    await player.leave();
  });
});

describe('resolver helpers', () => {
  it('parses yt-dlp metadata', () => {
    const m = parseYtdlpMeta(JSON.stringify({ title: 'T', uploader: 'U', duration: 61.4, thumbnail: 'http://i' }));
    expect(m).toEqual({ title: 'T', artist: 'U', durationSec: 61, thumbnailUrl: 'http://i' });
    expect(parseYtdlpMeta('nope')).toBeUndefined();
  });
  it('has stable cache keys', () => {
    expect(cacheKey('x')).toBe(cacheKey('x'));
    expect(cacheKey('x')).toHaveLength(16);
  });
});

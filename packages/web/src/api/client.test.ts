import { describe, it, expect, afterEach, vi } from 'vitest';
import { createApiClient, HttpError, RateLimitError } from './client';
import { describeError } from '../i18n/errors';

const originalFetch = globalThis.fetch;

function answer(status: number, body: string | null, headers: Record<string, string> = {}): void {
  (globalThis.fetch as unknown) = vi.fn().mockResolvedValue(new Response(body, { status, headers }));
}

async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  throw new Error('the request did not throw');
}

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('a 429 answer', () => {
  const client = createApiClient('https://home.test', () => null);

  it('is a RateLimitError that is also an HttpError carrying the rate_limited code', async () => {
    answer(429, JSON.stringify({ error: 'Too many requests', code: 'rate_limited', statusCode: 429, retryAfter: 17 }), {
      'content-type': 'application/json',
      'retry-after': '17',
    });
    const err = await thrownBy(() => client.users.me());
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err).toBeInstanceOf(HttpError);
    const limited = err as RateLimitError;
    expect(limited.name).toBe('RateLimitError');
    expect(limited.status).toBe(429);
    expect(limited.code).toBe('rate_limited');
    expect(limited.retryAfter).toBe(17);
    expect(limited.message).toBe('Too many requests');
  });

  it('keeps the server\'s own 429 code so its catalog text is reachable', async () => {
    answer(429, JSON.stringify({ error: 'Too many lookups', code: 'lookup_rate_limited', statusCode: 429, retryAfter: 60 }), {
      'content-type': 'application/json',
    });
    const err = (await thrownBy(() => client.users.me())) as RateLimitError;
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.code).toBe('lookup_rate_limited');
    expect(err.retryAfter).toBe(60);
    expect(describeError(err)).toBe('Too many lookups. Try again in a minute.');
  });

  it('keeps details from the body when there are any', async () => {
    answer(429, JSON.stringify({ error: 'Too many requests', code: 'rate_limited', statusCode: 429, retryAfter: 5, details: { max: 200 } }));
    const err = (await thrownBy(() => client.users.me())) as RateLimitError;
    expect(err.details).toEqual({ max: 200 });
  });

  it('with an empty body still reads retryAfter from the header', async () => {
    answer(429, null, { 'retry-after': '42' });
    const err = (await thrownBy(() => client.users.me())) as RateLimitError;
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.code).toBe('rate_limited');
    expect(err.retryAfter).toBe(42);
  });

  it('with neither body nor header falls back to sixty seconds', async () => {
    answer(429, null);
    const err = (await thrownBy(() => client.users.me())) as RateLimitError;
    expect(err.retryAfter).toBe(60);
  });
});

describe('history after a cursor', () => {
  const client = createApiClient('https://home.test', () => null);

  it('sends the cursor and reports a page the server cut after it', async () => {
    answer(200, JSON.stringify([{ id: '11' }, { id: '12' }]), { 'x-backspace-paging': 'after' });
    const page = await client.channels.messagesAfter('chan-1', '10', 50);
    expect(page).toEqual({ messages: [{ id: '11' }, { id: '12' }], forward: true });
    const url = String((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(url).toBe('https://home.test/api/channels/chan-1/messages?after=10&limit=50');
  });

  it('reports the newest page of a server that ignored the cursor', async () => {
    answer(200, JSON.stringify([{ id: '90' }]));
    const page = await client.dm.messagesAfter('dm-1', '10', 50);
    expect(page).toEqual({ messages: [{ id: '90' }], forward: false });
    const url = String((globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]);
    expect(url).toBe('https://home.test/api/dm/dm-1/messages?after=10&limit=50');
  });
});

describe('GET deduplication and loading priority', () => {
  it('coalesces identical in-flight GET requests into a single fetch', async () => {
    const client = createApiClient('https://home.test', () => 'tok-1');
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const fetchMock = vi.fn().mockImplementation(async () => {
      await gate;
      return new Response(JSON.stringify({ id: 'u1', username: 'alice' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    (globalThis.fetch as unknown) = fetchMock;

    const p1 = client.users.me();
    const p2 = client.users.me();
    release();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r1).toEqual({ id: 'u1', username: 'alice' });
    expect(r2).toEqual({ id: 'u1', username: 'alice' });
  });

  it('dispatches high-priority channel reads ahead of queued low-priority metadata reads', async () => {
    const client = createApiClient('https://home.test', () => 'tok-1');
    const startedUrls: string[] = [];
    const resolvers: Array<() => void> = [];

    const fetchMock = vi.fn().mockImplementation((url: string) => {
      startedUrls.push(url);
      return new Promise<Response>((resolve) => {
        resolvers.push(() => resolve(new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })));
      });
    });
    (globalThis.fetch as unknown) = fetchMock;

    // Fill all 6 concurrent GET slots with distinct channel fetches
    const initial = Array.from({ length: 6 }, (_, i) => client.channels.messages(`slot-${i}`));
    expect(startedUrls).toHaveLength(6);

    // Queue a low-priority fetch first, then a high-priority fetch
    const lowP = client.settings.getStreaming();
    const highP = client.channels.messages('priority-channel');

    // Release one slot — the high-priority channel fetch must start before the low-priority settings fetch
    resolvers.shift()!();
    await new Promise((r) => setTimeout(r, 0));

    expect(startedUrls[6]).toBe('https://home.test/api/channels/priority-channel/messages?limit=50');

    // Release everything remaining so promises settle cleanly
    while (resolvers.length > 0) {
      resolvers.shift()!();
      await new Promise((r) => setTimeout(r, 0));
    }
    await Promise.all([...initial, lowP, highP]);
  });
});

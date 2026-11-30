import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlugsMatch, SlugsRoom } from '../api/slugsApi';

// A connection that died unnoticed answers nothing and refuses nothing. Here
// fetch stands in for the browser's two connections, told apart as the browser
// tells them apart: by whether the request carries credentials.

type Lane = 'same-origin' | 'omit';
type Sent = { lane: Lane; method: string; path: string; body: unknown };
type Reply = { status: number; body?: unknown } | 'silence';

let sent: Sent[];
let reply: (request: Sent) => Reply;
/** A fresh copy of the request code, which remembers the connection that last answered. */
let api: typeof import('../api/slugsApi');

const write = (seq: number) => ({ seq, game: 1, k: 10, n: 0, in: '' });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  sent = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const request: Sent = {
      lane: (init.credentials ?? 'same-origin') as Lane,
      method: init.method!,
      path: url.split('?')[0],
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
    sent.push(request);
    const answer = reply(request);
    if (answer === 'silence') {
      return new Promise((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    return Promise.resolve(new Response(JSON.stringify(answer.body ?? null), { status: answer.status }));
  });
  api = await import('../api/slugsApi');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** How a promise ended and how long it took, on the fake clock. */
async function timed(promise: Promise<unknown>): Promise<{ ms: number; value?: unknown; error?: Error }> {
  const from = Date.now();
  let end: { ms: number; value?: unknown; error?: Error } | null = null;
  promise.then(
    (value) => (end = { ms: Date.now() - from, value }),
    (error) => (end = { ms: Date.now() - from, error })
  );
  for (let i = 0; i < 600 && !end; i++) await vi.advanceTimersByTimeAsync(50);
  return end!;
}

const lanes = () => sent.map((s) => s.lane);

describe('a request on a connection that has died', () => {
  it('goes out once, on the usual connection, when that answers', async () => {
    reply = () => ({ status: 200 });
    const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(end.error).toBeUndefined();
    expect(lanes()).toEqual(['same-origin']);
  });

  it('is sent again on the other connection and lands there within 1.3 seconds', async () => {
    reply = (r) => (r.lane === 'same-origin' ? 'silence' : { status: 200 });
    const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeGreaterThanOrEqual(1200);
    expect(end.ms).toBeLessThanOrEqual(1300);
    expect(lanes()).toEqual(['same-origin', 'omit']);
    expect(sent[1].body).toEqual(sent[0].body);
  });

  it('leaves the dead connection alone from then on, reads and sealed inputs included', async () => {
    reply = (r) => (r.lane === 'same-origin' ? 'silence' : { status: 200 });
    await timed(api.putSeat('QX7Z', 'a', write(1)));
    sent = [];
    expect((await timed(api.putSeat('QX7Z', 'a', write(2)))).ms).toBeLessThanOrEqual(50);
    expect((await timed(api.getRoom('QX7Z'))).ms).toBeLessThanOrEqual(50);
    expect((await timed(api.putChunk('QX7Z', 1, 'a', 0, '1F'))).ms).toBeLessThanOrEqual(50);
    expect((await timed(api.getChunks('QX7Z', 1, 'b'))).ms).toBeLessThanOrEqual(50);
    expect(new Set(lanes())).toEqual(new Set(['omit']));
    expect(sent).toHaveLength(5);
  });

  it('goes back to the first when the second dies', async () => {
    let dead: Lane = 'same-origin';
    reply = (r) => (r.lane === dead ? 'silence' : { status: 200 });
    await timed(api.putSeat('QX7Z', 'a', write(1)));
    dead = 'omit';
    expect((await timed(api.putSeat('QX7Z', 'a', write(2)))).ms).toBeLessThanOrEqual(1300);
    sent = [];
    expect((await timed(api.putSeat('QX7Z', 'a', write(3)))).ms).toBeLessThanOrEqual(50);
    expect(lanes()).toEqual(['same-origin']);
  });

  it('hedges every read and write of a match', async () => {
    reply = (r) => (r.lane === 'same-origin' ? 'silence' : { status: 200, body: { c0: '1F' } });
    const calls = [
      () => api.getRoom('QX7Z'),
      () => api.getChunks('QX7Z', 1, 'b'),
      () => api.putChunk('QX7Z', 1, 'a', 0, '1F'),
    ];
    for (const call of calls) {
      vi.resetModules();
      api = await import('../api/slugsApi');
      sent = [];
      const end = await timed(call());
      expect(end.error).toBeUndefined();
      expect(end.ms).toBeLessThanOrEqual(1300);
      expect(lanes()).toContain('omit');
    }
  });

  it('reports the failure when neither connection answers', async () => {
    reply = () => 'silence';
    const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
    expect(end.error?.message).toContain('timed out');
    expect(lanes().slice(0, 2)).toEqual(['same-origin', 'omit']);
  });
});

describe('a seat write the rules refuse', () => {
  it('is reported at once and not tried on the other connection', async () => {
    reply = () => ({ status: 401 });
    const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(end.error?.message).toContain('401');
    expect(sent.map((s) => s.method)).toEqual(['PUT']);
  });

  it('counts as landed when the refused copy follows one that landed with its answer lost', async () => {
    reply = (r) => {
      if (r.lane === 'same-origin') return 'silence';
      return r.method === 'PUT' ? { status: 401 } : { status: 200, body: { ...write(7), at: 1 } };
    };
    const end = await timed(api.putSeat('QX7Z', 'a', write(7)));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeLessThanOrEqual(1300);
  });

  it('is still a refusal when the room holds some other write', async () => {
    reply = (r) => {
      if (r.lane === 'same-origin') return 'silence';
      return r.method === 'PUT' ? { status: 401 } : { status: 200, body: { ...write(6), at: 1 } };
    };
    expect((await timed(api.putSeat('QX7Z', 'a', write(7)))).error).toBeInstanceOf(Error);
  });
});

describe('what a player is told', () => {
  const match = (set: string): SlugsMatch => ({
    status: 'playing',
    createdAt: 0,
    seed: 12345,
    game: 1,
    set,
    players: { a: { sessionId: 'session-a', name: 'Ann' }, b: { sessionId: 'session-b', name: 'Bob' } },
  });

  /** Ann's client in a room where Bob's writes move on only while `bobWrites`, read off a server that answers while `serverUp`. */
  async function client() {
    const { stamped } = await import('../components/slugs/slugsSync');
    const { onlineDriver } = await import('../components/slugs/onlineDriver');
    const m = match(stamped(''));
    const at = { bobWrites: true, serverUp: true, seq: 1, k: 600 };
    reply = (r) => {
      if (!at.serverUp) return 'silence';
      if (r.method !== 'GET') return { status: 200 };
      if (r.path.endsWith('/m')) return { status: 200, body: m };
      if (r.path.endsWith('/s')) return { status: 200, body: { b: { seq: at.seq, at: 0, game: 1, k: at.k, n: 0, in: '' } } satisfies SlugsRoom['s'] };
      return { status: 200 };
    };
    const driver = onlineDriver('QX7Z', 'session-a', m);
    const run = async (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        if (at.bobWrites && t % 1000 === 0) at.seq++;
        await vi.advanceTimersByTimeAsync(50);
        driver.tick(performance.now(), { keys: 0 });
      }
    };
    return { driver, run, at };
  }

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('names the other player as reconnecting when their writes stop, and not before 4 s', async () => {
    const { driver, run, at } = await client();
    await run(3000);
    expect(driver.status().others[0].state).toBe('here');
    at.bobWrites = false;
    await run(3500);
    expect(driver.status().others[0].state).toBe('here');
    await run(8000);
    expect(driver.status().others[0].state).toBe('reconnecting');
    expect(driver.status().link).toBe('connected');
    driver.dispose();
  });

  it('puts its own dead connection down to itself and not to the other player', async () => {
    const { driver, run, at } = await client();
    await run(3000);
    at.serverUp = false;
    await run(6000);
    expect(driver.status().link).toBe('lost');
    expect(driver.status().others[0].state).toBe('here');
    at.serverUp = true;
    await run(6000);
    expect(driver.status().link).toBe('connected');
    driver.dispose();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlugsMatch, SlugsRoom } from '../api/slugsApi';

// A connection that died unnoticed answers nothing and refuses nothing. Here
// fetch stands in for the browser's two connections to the site, told apart as the
// browser tells them apart: by whether the request carries credentials. A request
// to the database's own address is the third way.

type Lane = 'same-origin' | 'omit' | 'direct';
const DATABASE = 'https://database.test';
type Sent = { lane: Lane; method: string; path: string; body: unknown };
/** 'silence' answers nothing, 'down' fails at once as a blocked address does. */
type Reply = { status: number; body?: unknown } | 'silence' | 'down';

let sent: Sent[];
let reply: (request: Sent) => Reply;
/** A fresh copy of the request code, which remembers the connection that last answered. */
let api: typeof import('../api/slugsApi');

/** The rules' refusal. A web filter sends 401 too, but not these words. */
const DENIED: Reply = { status: 401, body: { error: 'Permission denied' } };

const write = (seq: number) => ({ seq, game: 1, k: 10, n: 0, in: '' });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  sent = [];
  localStorage.clear();
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    const request: Sent = {
      lane: url.startsWith(DATABASE) ? 'direct' : ((init.credentials ?? 'same-origin') as Lane),
      method: init.method!,
      path: url.split('?')[0].replace(DATABASE, '').replace(/\.json$/, ''),
      body: init.body ? JSON.parse(init.body as string) : undefined,
    };
    sent.push(request);
    const answer = reply(request);
    if (answer === 'silence') {
      return new Promise((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    }
    if (answer === 'down') return Promise.reject(new TypeError('Failed to fetch'));
    return Promise.resolve(new Response(JSON.stringify(answer.body ?? null), { status: answer.status, headers: { ETag: `tag-${request.lane}` } }));
  });
  api = await import('../api/slugsApi');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
    reply = () => (DENIED);
    const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(end.error?.message).toContain('401');
    expect(sent.map((s) => s.method)).toEqual(['PUT']);
  });

  it('is not one when a web filter sent the 401: the other ways are tried', async () => {
    reply = (r) => (r.lane === 'direct' ? { status: 200 } : { status: 401, body: 'Sign in to the filter' });
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_FIREBASE_DATABASE_URL', DATABASE);
    vi.resetModules();
    api = await import('../api/slugsApi');
    const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeLessThanOrEqual(1300);
    expect(lanes()).toContain('direct');
  });

  it('counts as landed when the refused copy follows one that landed with its answer lost', async () => {
    reply = (r) => {
      if (r.lane === 'same-origin') return 'silence';
      return r.method === 'PUT' ? DENIED : { status: 200, body: { ...write(7), at: 1 } };
    };
    const end = await timed(api.putSeat('QX7Z', 'a', write(7)));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeLessThanOrEqual(1300);
  });

  it('is still a refusal when the room holds some other write', async () => {
    reply = (r) => {
      if (r.lane === 'same-origin') return 'silence';
      return r.method === 'PUT' ? DENIED : { status: 200, body: { ...write(6), at: 1 } };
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

  it('names the other player as stalled when their writes stop, and not before 4 s', async () => {
    const { driver, run, at } = await client();
    await run(3000);
    expect(driver.status().others[0].state).toBe('here');
    at.bobWrites = false;
    await run(3500);
    expect(driver.status().others[0].state).toBe('here');
    await run(8000);
    expect(driver.status().others[0].state).toBe('stalled');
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

/** The built site, which knows the database's address. */
async function withDirect() {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_FIREBASE_DATABASE_URL', `${DATABASE}/`);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.resetModules();
  api = await import('../api/slugsApi');
}

const stalls = () => JSON.parse(localStorage.getItem('slugs-stalls') ?? '[]') as string[];
const viaSite = (request: Sent) => request.lane !== 'direct';

describe('when nothing gets through to the site', () => {
  beforeEach(withDirect);
  afterEach(() => vi.restoreAllMocks());

  it('sends each read and write of a match straight to the database within 1.3 seconds', async () => {
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200, body: { c0: '1F' } });
    for (const call of [
      () => api.getRoom('QX7Z'),
      () => api.getChunks('QX7Z', 1, 'b'),
      () => api.putChunk('QX7Z', 1, 'a', 0, '1F'),
      () => api.putSeat('QX7Z', 'a', write(1)),
    ]) {
      vi.resetModules();
      api = await import('../api/slugsApi');
      const end = await timed(call());
      expect(end.error).toBeUndefined();
      expect(end.ms).toBeLessThanOrEqual(1300);
      expect(sent.at(-1)!.lane).toBe('direct');
    }
    expect(sent.filter((r) => r.lane === 'direct').map((r) => r.path)).toEqual([
      '/slugs/QX7Z/m',
      '/slugs/QX7Z/s',
      '/slugs/QX7Z/h/g1/b',
      '/slugs/QX7Z/h/g1/a/c0',
      '/slugs/QX7Z/s/a',
    ]);
  });

  it('asks the database as it must be asked: at the .json address, with no cookies', async () => {
    const asked: [string, RequestCredentials | undefined][] = [];
    const usual = fetch;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (url.startsWith(DATABASE)) asked.push([url.split('?')[0], init.credentials]);
      return usual(url, init);
    });
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200, body: { status: 'playing', game: 1 } });
    await timed(api.getRoom('QX7Z'));
    await timed(api.putChunk('QX7Z', 1, 'a', 0, '1F'));
    await timed(api.recordResult('QX7Z', 1, 'a'));
    expect(asked).toEqual([
      [`${DATABASE}/slugs/QX7Z/m.json`, 'omit'],
      [`${DATABASE}/slugs/QX7Z/s.json`, 'omit'],
      [`${DATABASE}/slugs/QX7Z/h/g1/a/c0.json`, 'omit'],
      [`${DATABASE}/slugs/QX7Z/m.json`, 'omit'],
      [`${DATABASE}/slugs/QX7Z/m.json`, 'omit'],
    ]);
  });

  it('stays with the database for the next ones, and leaves it once it is blocked', async () => {
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200 });
    await timed(api.putSeat('QX7Z', 'a', write(1)));
    sent = [];
    expect((await timed(api.putSeat('QX7Z', 'a', write(2)))).ms).toBeLessThanOrEqual(50);
    expect(lanes()).toEqual(['direct']);
    reply = (r) => (viaSite(r) ? { status: 200 } : 'down');
    sent = [];
    const end = await timed(api.putSeat('QX7Z', 'a', write(3)));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeLessThanOrEqual(50);
    await timed(api.putSeat('QX7Z', 'a', write(4)));
    expect(lanes()).toEqual(['direct', 'same-origin', 'omit', 'same-origin']);
  });

  it('does no worse than before where the database is blocked', async () => {
    for (const blocked of ['down', 'silence'] as const) {
      vi.resetModules();
      api = await import('../api/slugsApi');
      reply = (r) => (r.lane === 'omit' ? { status: 200 } : r.lane === 'direct' ? blocked : 'silence');
      const end = await timed(api.putSeat('QX7Z', 'a', write(1)));
      expect(end.error).toBeUndefined();
      expect(end.ms).toBeLessThanOrEqual(1300);
      reply = (r) => (viaSite(r) ? 'silence' : blocked);
      expect((await timed(api.putSeat('QX7Z', 'a', write(2)))).error?.message).toMatch(/timed out|Failed to fetch/);
    }
  });

  it('reports a refusal from the database at once, without waiting for the site', async () => {
    reply = (r) => (viaSite(r) ? 'silence' : r.method === 'PUT' ? DENIED : { status: 200, body: { ...write(6), at: 1 } });
    const end = await timed(api.putSeat('QX7Z', 'a', write(7)));
    expect(end.error?.message).toContain('401');
    expect(end.ms).toBeLessThanOrEqual(1300);
  });

  it('counts a write as landed when the first copy is refused because a later one got there', async () => {
    // The first copy is slow to be refused, the database slower to say that it took the other.
    const usual = fetch;
    const later = (ms: number, status: number, body = 'null') => new Promise<Response>((done) => setTimeout(() => done(new Response(body, { status })), ms));
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (init.method !== 'PUT' || init.credentials === 'omit') return init.method === 'PUT' && url.startsWith(DATABASE) ? later(3000, 200) : usual(url, init);
      return later(2000, 401, JSON.stringify({ error: 'Permission denied' }));
    });
    reply = (r) => (r.method === 'PUT' ? 'silence' : { status: 200, body: { ...write(7), at: 1 } });
    const end = await timed(api.putSeat('QX7Z', 'a', write(7)));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeLessThanOrEqual(2100);
  });

  it('changes the match through the way that answered, and writes it once', async () => {
    const m: SlugsMatch = { status: 'playing', createdAt: 0, seed: 1, game: 1, players: { a: { sessionId: 'session-a', name: 'Ann' } } };
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200, body: m });
    const end = await timed(api.recordResult('QX7Z', 1, 'a'));
    expect(end.error).toBeUndefined();
    expect(end.ms).toBeLessThanOrEqual(1300);
    expect(sent.filter((r) => r.method === 'PUT')).toEqual([
      { lane: 'direct', method: 'PUT', path: '/slugs/QX7Z/m', body: { ...m, status: 'finished', winner: 'a' } },
    ]);
  });

  it('lets a player who reloaded back into the room', async () => {
    const m: SlugsMatch = { status: 'playing', createdAt: 0, seed: 1, game: 1, players: { a: { sessionId: 'session-a', name: 'Ann' } } };
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200, body: m });
    const end = await timed(api.joinRoom('QX7Z', 'session-a', 'Ann'));
    expect(end.value).toBe('a');
    expect(end.ms).toBeLessThanOrEqual(1300);
  });

  it('keeps one line saying what each way did', async () => {
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200 });
    await timed(api.putSeat('QX7Z', 'a', write(1)));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stalls()).toHaveLength(1);
    expect(stalls()[0]).toMatch(
      /No answer on same-origin, timer 0 ms late: direct answered after 1200 ms, same-origin failed \(TimeoutError.*\) after 6000 ms, omit failed \(TimeoutError.*\) after 7200 ms, page visible, online true$/
    );
    await timed(api.putSeat('QX7Z', 'a', write(2)));
    expect(stalls()).toHaveLength(1);
  });

  it('says when the page was frozen and not the network', async () => {
    reply = (r) => (viaSite(r) ? 'silence' : { status: 200 });
    const put = api.putSeat('QX7Z', 'a', write(1));
    vi.setSystemTime(Date.now() + 20_000);
    await timed(put);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stalls()[0]).toContain('timer 20000 ms late');
  });

  it('keeps no more than sixty lines, the newest', async () => {
    const { noteStall } = await import('../api/lanes');
    for (let i = 0; i < 70; i++) noteStall(`line ${i}`);
    expect(stalls()).toHaveLength(60);
    expect(stalls()[0]).toContain('line 10,');
    expect(stalls()[59]).toContain('line 69,');
  });
});

it('never goes to the database in development, where the proxy may serve another one', async () => {
  await withDirect();
  vi.stubEnv('PROD', false);
  reply = () => 'silence';
  await timed(api.putSeat('QX7Z', 'a', write(1)));
  expect(lanes()).toEqual(['same-origin', 'omit']);
  vi.restoreAllMocks();
});

describe('a match in which nothing gets through to the site for 24 seconds', () => {
  class Stream {
    static all: Stream[] = [];
    static open = () => Stream.all.filter((each) => !each.closed);
    closed = false;
    handlers: Record<string, (event: { data: string }) => void> = {};
    openedAt = performance.now();
    readonly direct: boolean;
    readonly url: string;
    constructor(url: string) {
      this.url = url;
      this.direct = url.startsWith(DATABASE);
      Stream.all.push(this);
    }
    addEventListener(kind: string, handler: (event: { data: string }) => void) {
      this.handlers[kind] = handler;
    }
    close() {
      this.closed = true;
    }
  }

  const at = { seq: 1, k: 600, siteUp: true, directUp: true, mute: false };
  /** Every seat write of Ann's that arrived: when, and by which way. */
  let arrived: { ms: number; lane: Lane }[];

  async function play() {
    await withDirect();
    Stream.all = [];
    arrived = [];
    Object.assign(at, { seq: 1, k: 600, siteUp: true, directUp: true, mute: false });
    vi.stubGlobal('EventSource', Stream);
    const { stamped } = await import('../components/slugs/slugsSync');
    const { onlineDriver } = await import('../components/slugs/onlineDriver');
    const m: SlugsMatch = {
      status: 'playing',
      createdAt: 0,
      seed: 12345,
      game: 1,
      set: stamped(''),
      players: { a: { sessionId: 'session-a', name: 'Ann' }, b: { sessionId: 'session-b', name: 'Bob' } },
    };
    const s = () => ({ b: { seq: at.seq, at: 0, game: 1, k: at.k, n: 0, in: '' } }) satisfies SlugsRoom['s'];
    reply = (r) => {
      if (!(viaSite(r) ? at.siteUp : at.directUp)) return 'silence';
      if (r.method === 'PUT') {
        arrived.push({ ms: performance.now(), lane: r.lane });
        return { status: 200 };
      }
      return { status: 200, body: r.path.endsWith('/m') ? m : s() };
    };
    const driver = onlineDriver('QX7Z', 'session-a', m);
    let worst: string = 'connected';
    let bob: string = 'here';
    const run = async (ms: number) => {
      worst = 'connected';
      bob = 'here';
      for (let t = 0; t < ms; t += 50) {
        if (t % 1000 === 0) {
          at.seq++;
          for (const each of Stream.open()) {
            if (!at.mute && (each.direct ? at.directUp : at.siteUp)) each.handlers.put({ data: JSON.stringify({ path: '/', data: { m, s: s() } }) });
          }
        }
        await vi.advanceTimersByTimeAsync(50);
        driver.tick(performance.now(), { keys: 0 });
        const status = driver.status();
        if (status.link !== 'connected') worst = status.link;
        if (status.others[0].state !== 'here') bob = status.others[0].state;
      }
      return { worst, bob };
    };
    return { driver, run };
  }

  afterEach(() => vi.restoreAllMocks());

  it('goes on: no write is more than 3 seconds after the last, and nobody is shown as lost', async () => {
    const { driver, run } = await play();
    await run(5000);
    at.siteUp = false;
    arrived = [];
    const from = performance.now();
    const seen = await run(24_000);
    expect(seen).toEqual({ worst: 'connected', bob: 'here' });
    const times = [from, ...arrived.map((each) => each.ms), performance.now()];
    expect(Math.max(...times.slice(1).map((ms, i) => ms - times[i]))).toBeLessThanOrEqual(3000);
    expect(new Set(arrived.map((each) => each.lane))).toEqual(new Set(['direct']));
    expect(Stream.open().map((each) => each.direct)).toEqual([true]);
    expect(Stream.open()[0].url.split('?')[0]).toBe(`${DATABASE}/slugs/QX7Z.json`);
    expect(stalls().some((line) => /Room stream \(same-origin\) went quiet for \d+ ms/.test(line))).toBe(true);
    const opened = Stream.all.length;
    await run(290_000);
    expect(Stream.all).toHaveLength(opened);
    driver.dispose();
    expect(Stream.open()).toEqual([]);
  });

  it('is lost when the database is out of reach too, and recovers when the site answers', async () => {
    const { driver, run } = await play();
    await run(5000);
    at.siteUp = at.directUp = false;
    expect((await run(24_000)).worst).toBe('lost');
    at.siteUp = true;
    await run(10_000);
    expect(driver.status().link).toBe('connected');
    expect(await run(10_000)).toEqual({ worst: 'connected', bob: 'here' });
    driver.dispose();
  });

  it('opens the next stream before Vercel ends the last, and keeps that until the next has spoken', async () => {
    const { driver, run } = await play();
    await run(279_000);
    expect(Stream.all).toHaveLength(1);
    at.mute = true;
    await run(2000);
    expect(Stream.open()).toHaveLength(2);
    expect(Stream.all[1].direct).toBe(false);
    at.mute = false;
    await run(1000);
    expect(Stream.open()).toEqual([Stream.all[1]]);
    expect(Stream.all[1].openedAt - Stream.all[0].openedAt).toBeLessThan(290_000);
    expect(stalls()).toEqual([]);
    await run(285_000);
    expect(Stream.all).toHaveLength(3);
    expect(Stream.open()).toEqual([Stream.all[2]]);
    // And that one's own breaking is noticed.
    Stream.all[2].handlers.error({ data: '' });
    await run(200);
    expect(stalls()).toHaveLength(1);
    expect(Stream.open()).toEqual([Stream.all[3]]);
    driver.dispose();
  });

  it('keeps the old stream when the new one says nothing, and tries again', async () => {
    const { driver, run } = await play();
    await run(279_000);
    const send = Stream.all[0].handlers.put;
    const beat = setInterval(() => send({ data: JSON.stringify({ path: '/s/b/seq', data: at.seq }) }), 1000);
    at.mute = true;
    await run(4500);
    expect(Stream.open()).toEqual([Stream.all[0]]);
    await run(3000);
    expect(Stream.all).toHaveLength(3);
    clearInterval(beat);
    driver.dispose();
    expect(Stream.open()).toEqual([]);
  });

  it('goes to the new stream when the old one breaks before the new has spoken', async () => {
    const { driver, run } = await play();
    await run(279_000);
    at.mute = true;
    await run(1500);
    expect(Stream.open()).toHaveLength(2);
    Stream.all[0].handlers.error({ data: '' });
    await run(50);
    expect(Stream.open()).toEqual([Stream.all[1]]);
    driver.dispose();
  });

  it('goes back to the site when the direct stream is blocked', async () => {
    const { driver, run } = await play();
    await run(5000);
    Stream.all[0].handlers.error({ data: '' });
    await run(200);
    expect(Stream.open().map((each) => each.direct)).toEqual([true]);
    Stream.open()[0].handlers.error({ data: '' });
    await run(6000);
    expect(Stream.open().map((each) => each.direct)).toEqual([false]);
    expect(stalls()[0]).toContain('Room stream ended (same-origin)');
    driver.dispose();
  });
});

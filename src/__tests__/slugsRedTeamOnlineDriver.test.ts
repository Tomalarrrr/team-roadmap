import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Seat, SlugsMatch } from '../api/slugsApi';
import type { OnlineDriver } from '../components/slugs/onlineDriver';
import { restingReport } from '../components/slugs/slugsSync';
import type { Settings } from '../components/slugs/slugsSync';
import { KEY } from '../slugsGameLogic';
import type { SlugsState } from '../slugsGameLogic';
import { CODE, Db, hash, put, QUICK, roomAt, startedDb, T0 } from './slugsNet';

// Whole matches, played tick by tick.
vi.setConfig({ testTimeout: 180_000 });

// Whole clients, over a room held to the database rules, on a clock the test
// turns. `fate` is the network: a request can go unanswered, or be acted on and
// its answer lost. EventSource is not in jsdom, so the room is read on the timer.

type Fate = 'dead' | 'lost' | null;

let db: Db;
let fate: (method: string, path: string) => Fate;
let warn: ReturnType<typeof vi.spyOn>;
/** One of the two requests a read of the room is. */
const READ = `GET ${roomAt('/s')}`;
/** Everything the drivers asked for, method and path. */
let asked: string[];
let from: number;
let drivers: OnlineDriver[];
let screens: (() => void)[];
let api: typeof import('../api/slugsApi');
let online: typeof import('../components/slugs/onlineDriver');

const at = (path: string) => path.split('/').reduce<unknown>((value, key) => (value as Record<string, unknown> | null)?.[key] ?? null, db.tree);
const tag = (value: unknown) => btoa(JSON.stringify(value));

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  from = performance.now();
  [fate, asked, drivers, screens] = [() => null, [], [], []];
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const path = url.replace(/^.*\/api\/db\//, '').replace(/\?.*$/, '');
    const method = init.method ?? 'GET';
    asked.push(`${method} ${path}`);
    const end = fate(method, path);
    await new Promise((done) => setTimeout(done, 40));
    if (end === 'dead') {
      return new Promise((_, reject) => {
        const gone = () => reject(new DOMException('aborted', 'AbortError'));
        if (init.signal!.aborted) gone();
        else init.signal!.addEventListener('abort', gone);
      });
    }
    db.now = T0 + performance.now() - from;
    const before = at(path);
    let answer = new Response(JSON.stringify(before), { status: 200, headers: { ETag: tag(before) } });
    const match = new Headers(init.headers).get('if-match');
    if (method !== 'GET') {
      const value = method === 'DELETE' ? null : JSON.parse(init.body as string, (_, v: { '.sv'?: unknown } | null) => (v?.['.sv'] ? db.now : v));
      if (match !== null && match !== tag(before)) answer = new Response('{}', { status: 412 });
      else answer = new Response('{}', { status: db.write(path, value) ? 200 : 401 });
    }
    if (end === 'lost') throw new TypeError('network');
    return answer;
  });
  api = await import('../api/slugsApi');
  online = await import('../components/slugs/onlineDriver');
});

afterEach(() => {
  for (const driver of drivers) driver.dispose();
  for (const stop of screens) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const go = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const m = () => db.room().m;

function open(seat: Seat): OnlineDriver {
  const driver = online.onlineDriver(CODE, `session-${seat}`, m());
  drivers.push(driver);
  return driver;
}

interface Screen {
  keys: number;
  state: SlugsState;
  stop: () => void;
  hashes: Map<number, string>;
}

/** Draws `driver` every 16 ms, as a tab in view does. */
function show(driver: OnlineDriver): Screen {
  const screen = { keys: 0, hashes: new Map<number, string>() } as Screen;
  const draw = () => {
    screen.state = driver.tick(performance.now(), { keys: screen.keys });
    if (screen.state.tick % 50 === 0 && !screen.hashes.has(screen.state.tick)) screen.hashes.set(screen.state.tick, hash(screen.state));
  };
  draw();
  const timer = setInterval(draw, 16);
  screen.stop = () => clearInterval(timer);
  screens.push(screen.stop);
  return screen;
}

async function until(done: () => boolean, most = 200_000) {
  for (let ms = 0; ms < most && !done(); ms += 50) await go(50);
  expect(done()).toBe(true);
}

function two(set: Settings = QUICK, cpu?: string) {
  db = startedDb(set, 12345, cpu);
  const [a, b] = [open('a'), open('b')];
  return { a, b, sa: show(a), sb: show(b) };
}

/** Bob's client, as one that beats and gives no inputs. */
function holdingBack(k = 0) {
  let seq = 0;
  const beat = () => {
    db.now = T0 + performance.now() - from;
    db.write(roomAt('/s/b'), { seq: ++seq, at: db.now, game: 1, k, n: 0, in: '', ...(seq > 1 && { base: seq - 1 }) });
  };
  beat();
  const timer = setInterval(beat, 1000);
  const stop = () => clearInterval(timer);
  screens.push(stop);
  return { stop, beats: () => seq };
}

const lobbyBeat = (seat: Seat) => {
  let seq = 5e6;
  const beat = () => {
    db.now = T0 + performance.now() - from;
    const room = db.room();
    db.write(roomAt(`/s/${seat}`), { ...restingReport(room.m, room.s?.[seat], ++seq), at: db.now });
  };
  const timer = setInterval(beat, 5000);
  screens.push(() => clearInterval(timer));
};

describe('leaving a game of two', () => {
  it('is one forfeit when the answer to it is lost', async () => {
    db = startedDb(QUICK);
    let lost = 0;
    fate = (method, path) => (method === 'PUT' && path.endsWith('/m') && !lost++ ? 'lost' : null);
    const done = api.vacateSeat(CODE, 'b', 0);
    await go(5000);
    await done;
    expect(lost).toBeGreaterThan(0);
    expect([m().status, m().winner, m().gone, Object.keys(m().players)]).toEqual(['finished', 'a', 'b', ['a', 'b']]);
  });

  it('still takes the seat out of a lobby, and out of a game already over', async () => {
    db = startedDb(QUICK);
    const done = api.recordResult(CODE, 1, 'a');
    await go(1000);
    await done;
    const left = api.vacateSeat(CODE, 'b', 0);
    await go(1000);
    await left;
    expect(Object.keys(m().players)).toEqual(['a']);
  });

  it('does nothing to a seat given up for silence in a game that has ended since', async () => {
    db = startedDb(QUICK);
    const done = api.recordResult(CODE, 1, 'a');
    await go(1000);
    await done;
    const given = api.vacateSeat(CODE, 'b', 0, 1);
    await go(1000);
    await given;
    expect(Object.keys(m().players)).toEqual(['a', 'b']);
  });

  it('does nothing to a seat given up for silence in an earlier game', async () => {
    db = startedDb(QUICK);
    const given = api.vacateSeat(CODE, 'b', 0, 0);
    await go(1000);
    await given;
    expect(m().status).toBe('playing');
  });

  it('is told to the other for good, though the leaver comes back to the lobby and leaves that', async () => {
    const { a, b, sb } = two();
    await go(6000);
    sb.stop();
    const left = b.leave();
    await go(2000);
    await left;
    const won = { winner: 'a', forfeit: true, ended: false, mine: true };
    expect(a.status().result).toEqual(won);
    expect(a.status().others).toEqual([{ seat: 'b', name: 'Bob', state: 'left', waited: false, mayGo: false }]);
    const back = api.joinRoom(CODE, 'session-b', 'Bob');
    await go(1000);
    await back;
    const gone = api.vacateSeat(CODE, 'b', 0);
    await go(2000);
    await gone;
    expect(Object.keys(m().players)).toEqual(['a']);
    expect(a.status().result).toEqual(won);
    expect(a.status().closed).toBe(false);
    expect(a.status().others).toEqual([{ seat: 'b', name: 'Bob', state: 'left', waited: false, mayGo: false }]);
  });

  it('does not let the other give up the leaver’s seat in the lobby while the end is looked at', async () => {
    const { b, sb } = two();
    await go(6000);
    sb.stop();
    const left = b.leave();
    await go(2000);
    await left;
    await go(100_000);
    expect(Object.keys(m().players)).toEqual(['a', 'b']);
  });

  it('is not undone by a frame drawn after it', async () => {
    const { b, sb } = two();
    await go(3000);
    sb.stop();
    const left = b.leave();
    await go(1000);
    await left;
    asked = [];
    b.tick(performance.now(), { keys: 0 });
    await go(3000);
    expect(asked.filter((each) => each.endsWith('/s/b'))).toEqual([]);
  });
});

describe('the last person leaving a game of more', () => {
  it('removes the room though the answer to the hand-over is lost', async () => {
    db = startedDb(QUICK, 12345, 'c');
    const players = { a: m().players.a! };
    db.tree = put(db.tree, roomAt('/m').split('/'), { ...m(), players, cpu: 'bc' });
    let lost = 0;
    fate = (method, path) => (method === 'PUT' && path.endsWith('/m') && !lost++ ? 'lost' : null);
    const done = api.vacateSeat(CODE, 'a', 0);
    await go(8000);
    await done;
    expect(lost).toBeGreaterThan(0);
    expect(at(roomAt())).toBeNull();
  });
});

describe('a result', () => {
  const surrender = async (seat: Seat, screen: Screen, driver: OnlineDriver) => {
    await until(() => screen.state.phase === 'turn' && screen.state.activeTeam === (seat === 'a' ? 0 : 1));
    driver.tick(performance.now(), { keys: 0, act: { t: 'surrender' } });
  };

  it('is not recorded before the inputs it came from are in the room, and both then have it', async () => {
    const { a, b, sa, sb } = two();
    await until(() => sb.state?.phase === 'turn' && sb.state.activeTeam === 1);
    fate = (method, path) => (method === 'PUT' && path.endsWith('/s/b') ? 'dead' : null);
    await surrender('b', sb, b);
    await until(() => sb.state.phase === 'over', 20_000);
    await go(5000);
    expect(b.status().result).toEqual({ winner: 'a', forfeit: false, ended: false, mine: false });
    expect(m().status).toBe('playing');
    fate = () => null;
    await until(() => m().status === 'finished', 20_000);
    await until(() => sa.state.phase === 'over', 20_000);
    expect(a.status().result).toEqual({ winner: 'a', forfeit: false, ended: false, mine: true });
    expect(m().winner).toBe('a');
  });

  it('is sent again when the room could not be reached', async () => {
    const { b, sb } = two();
    let failed = 0;
    fate = (method, path) => (method === 'PUT' && path.endsWith('/m') && failed++ < 4 ? 'dead' : null);
    await surrender('b', sb, b);
    await until(() => m().status === 'finished', 120_000);
    expect(failed).toBeGreaterThan(4);
  });

  it('is not recorded by a client that missed a hand-over', async () => {
    db = startedDb(QUICK, 12345, 'c');
    db.tree = put(db.tree, roomAt('/m/out').split('/'), { b: 50 });
    const wrong = api.recordResult(CODE, 1, 'a', {});
    await go(1000);
    await wrong;
    expect(m().status).toBe('playing');
    const right = api.recordResult(CODE, 1, 'c', { b: 50 });
    await go(1000);
    await right;
    expect([m().status, m().winner]).toEqual(['finished', 'c']);
  });

  it('is not recorded for one who has left', async () => {
    const { a, b, sa, sb } = two();
    fate = (method, path) => (method === 'PUT' && path.endsWith('/m') ? 'dead' : null);
    await surrender('b', sb, b);
    await until(() => b.status().result !== null, 60_000);
    sa.stop();
    sb.stop();
    const left = b.leave().catch((err: Error) => err);
    await go(60_000);
    expect(await left).toBeInstanceOf(Error);
    a.dispose();
    await go(1000);
    asked = [];
    for (let i = 0; i < 10; i++) {
      b.tick(performance.now(), { keys: 0 });
      await go(1000);
    }
    expect(asked).toEqual([]);
  });

  it('is recorded with the hand-overs it was played on', async () => {
    const { a, b, sa, sb } = two(QUICK, 'c');
    await surrender('b', sb, b);
    await go(2000);
    sb.stop();
    const left = b.leave();
    await go(2000);
    await left;
    expect(m().out).toEqual({ b: expect.any(Number) });
    await surrender('a', sa, a);
    await until(() => m().status === 'finished', 30_000);
    expect(m().winner).toBe('c');
  });

  it('whose inputs never come is believed from the room after ten seconds, and not before', async () => {
    const { a, b, sa, sb } = two();
    await until(() => sa.state?.phase === 'turn' && sa.state.activeTeam === 1 && sb.state.phase === 'turn');
    sb.stop();
    b.dispose();
    await go(3000);
    db.write(roomAt('/m'), { ...m(), status: 'finished', winner: 'b' } satisfies SlugsMatch);
    lobbyBeat('b');
    await go(8000);
    expect(a.status().result).toBeNull();
    await go(6000);
    expect(a.status().result).toEqual({ winner: 'b', forfeit: true, ended: false, mine: false });
  });

  it('that a client is still catching up to is not taken from the room first', async () => {
    const { b, sb, sa } = two();
    await until(() => sa.state?.phase === 'turn' && sa.state.activeTeam === 1 && sb.state.phase === 'turn');
    await surrender('b', sb, b);
    await until(() => m().status === 'finished');
    const late = open('a');
    // Not drawn yet, so a long way behind, for longer than a room is waited on.
    await go(15_000);
    expect(late.status().result).toBeNull();
    const seen: unknown[] = [];
    const screen = show(late);
    await until(() => {
      seen.push(late.status().result);
      return screen.state.phase === 'over';
    });
    expect(seen.filter(Boolean)).toContainEqual({ winner: 'a', forfeit: false, ended: false, mine: true });
    expect(seen).not.toContainEqual({ winner: 'a', forfeit: true, ended: false, mine: true });
  });
});

describe('a room that goes away under a match', () => {
  it('is told as closed once it was missing for three reads', async () => {
    db = startedDb(QUICK);
    const a = open('a');
    show(a);
    await go(3000);
    expect(a.status().closed).toBe(false);
    db.tree = null;
    let reads = -1;
    await until(() => {
      if (reads < 0) [reads, asked] = [0, []];
      return a.status().closed === true;
    }, 10_000);
    expect(asked.filter((each) => each === READ).length).toBeGreaterThanOrEqual(3);
  });

  it('is not told as closed over one read that found nothing', async () => {
    db = startedDb(QUICK);
    const a = open('a');
    show(a);
    await go(3000);
    const tree = db.tree;
    db.tree = null;
    asked = [];
    await until(() => asked.filter((each) => each === READ).length === 1, 5000);
    await go(60);
    db.tree = tree;
    await go(1500);
    expect(a.status().closed).toBe(false);
  });

  it('is told as closed when it went back to its lobby with the match undecided', async () => {
    db = startedDb(QUICK);
    const a = open('a');
    show(a);
    await go(3000);
    db.tree = put(db.tree, roomAt('/m').split('/'), { ...m(), status: 'waiting' });
    await go(2000);
    expect(a.status().closed).toBe(true);
  });
});

describe('a seat that beats and gives no inputs', () => {
  it('is offered to the others once the match has stood still for it for 90 seconds, and never given up unasked', async () => {
    db = startedDb(QUICK);
    const bob = holdingBack();
    const a = open('a');
    const sa = show(a);
    await until(() => sa.state.activeTeam === 1 && sa.state.phase === 'ready', 60_000);
    const stood = performance.now();
    await go(60_000);
    expect(a.status().others).toEqual([{ seat: 'b', name: 'Bob', state: 'stalled', waited: true, mayGo: false }]);
    await until(() => a.status().others[0].mayGo, 45_000);
    expect(performance.now() - stood).toBeGreaterThan(88_000);
    await go(60_000);
    expect(m().status).toBe('playing');
    expect(bob.beats()).toBeGreaterThan(140);
    const going = a.goOnWithout('b');
    await go(2000);
    expect(await going).toBe(true);
    expect([m().status, m().winner]).toEqual(['finished', 'draw']);
  });

  it('is not offered by a client whose own inputs are not landing', async () => {
    db = startedDb(QUICK);
    holdingBack();
    const a = open('a');
    const sa = show(a);
    await until(() => sa.state.activeTeam === 1 && sa.state.phase === 'ready', 60_000);
    db.tree = put(db.tree, roomAt('/s/a/k').split('/'), 5);
    fate = (method, path) => (method === 'PUT' && path.endsWith('/s/a') ? 'dead' : null);
    await go(130_000);
    expect(m().status).toBe('playing');
    expect(a.status().others[0].mayGo).toBe(false);
  });

  it('is not counted against while the room cannot be read', async () => {
    db = startedDb(QUICK);
    holdingBack();
    const a = open('a');
    const sa = show(a);
    await until(() => sa.state.activeTeam === 1 && sa.state.phase === 'ready', 60_000);
    await go(50_000);
    fate = () => 'dead';
    await go(50_000);
    fate = () => null;
    await go(50_000);
    expect(m().status).toBe('playing');
    expect(a.status().others[0].mayGo).toBe(false);
  });

  it('is told from one whose player does nothing at all, placing included', async () => {
    const { sa, sb } = two({ ...QUICK, placing: 1 });
    await go(120_000);
    expect(m().status).toBe('playing');
    expect(sa.state.tick).toBeGreaterThan(1000);
    expect(sb.state.tick).toBeGreaterThan(1000);
  });
});

describe('a seat handed to the computer while its player was cut off', () => {
  it('plays on there to the same states, and its player is told', async () => {
    const { a, b, sa, sb } = two({ ...QUICK, perTeam: 1, roundMinutes: 5, turnSeconds: 45 }, 'c');
    await until(() => sb.state?.phase === 'turn' && sb.state.activeTeam === 1);
    await go(3000);
    fate = (method, path) => (method === 'PUT' && path.endsWith('/s/b') ? 'dead' : null);
    sb.keys = KEY.right;
    await go(2000);
    sb.keys = 0;
    await go(100_000);
    expect(m().out).toBeUndefined();
    const going = a.goOnWithout('b');
    await go(2000);
    expect(await going).toBe(true);
    const k = m().out!.b!;
    expect(k).toBeGreaterThan(0);
    fate = () => null;
    await go(4000);
    expect(b.status().away).toBe(true);
    expect(a.status().away).toBe(false);
    sa.hashes.clear();
    sb.hashes.clear();
    await go(30_000);
    const both = [...sa.hashes.keys()].filter((tick) => sb.hashes.has(tick));
    expect(both.length).toBeGreaterThan(4);
    for (const tick of both) expect(sb.hashes.get(tick)).toBe(sa.hashes.get(tick));
    expect(m().out).toEqual({ b: k });
  });
});

describe('a driver nobody has drawn', () => {
  const hidden = (on: boolean) => vi.spyOn(document, 'hidden', 'get').mockReturnValue(on);

  it('reports its seat from the moment it is made', async () => {
    db = startedDb(QUICK);
    open('b');
    await go(3000);
    expect(db.room().s?.b?.game).toBe(1);
  });

  it('is not given up as silent in a background tab, and runs the match there', async () => {
    db = startedDb(QUICK);
    hidden(true);
    open('b');
    const a = open('a');
    const sa = show(a);
    await go(120_000);
    expect(m().status).toBe('playing');
    expect(sa.state.tick).toBeGreaterThan(2000);
  });

  it('keeps the match for its first frame in a tab in view', async () => {
    db = startedDb(QUICK);
    hidden(false);
    const a = open('a');
    await go(5000);
    expect(a.tick(performance.now(), { keys: 0 }).tick).toBeLessThan(5);
  });

  it('that was thrown away before its first read came back asks for nothing more', async () => {
    db = startedDb(QUICK);
    const a = open('a');
    a.dispose();
    await go(1);
    asked = [];
    await go(5000);
    expect(asked).toEqual([]);
  });

  it('runs once when it is thrown away and then drawn, as StrictMode does', async () => {
    db = startedDb(QUICK);
    const a = open('a');
    a.dispose();
    a.tick(performance.now(), { keys: 0 });
    await go(2000);
    asked = [];
    await go(3000);
    const twice = asked.filter((each) => each === READ).length;
    a.dispose();
    const only = open('a');
    await go(2000);
    asked = [];
    await go(3000);
    only.dispose();
    expect(twice).toBeGreaterThan(0);
    expect(Math.abs(asked.filter((each) => each === READ).length - twice)).toBeLessThanOrEqual(1);
  });

  it('does not keep the one it replaced from being thrown away', async () => {
    db = startedDb(QUICK);
    const one = open('a');
    one.dispose();
    const two = open('a');
    await go(3000);
    two.dispose();
    asked = [];
    await go(3000);
    expect(asked).toEqual([]);
    expect(warn.mock.calls.filter((call: unknown[]) => call[0] === '[Slugs] Report failed:')).toEqual([]);
  });
});

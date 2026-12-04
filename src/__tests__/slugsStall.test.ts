import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Seat, SeatWrite, SlugsMatch, SlugsRoom } from '../api/slugsApi';

// What a connection that stalls may cost a player: nothing. Their turn stands
// still while it cannot reach the others, and nobody is put out of a match
// unless somebody in it asks for that.

vi.mock('../api/slugsApi', async (actual) => ({
  ...(await actual<typeof import('../api/slugsApi')>()),
  followRoom: vi.fn(() => () => {}),
  getRoom: vi.fn(),
  getChunks: vi.fn(async () => ({})),
  putChunk: vi.fn(async () => {}),
  putSeat: vi.fn(),
  recordResult: vi.fn(async () => {}),
  vacateSeat: vi.fn(async () => {}),
}));

const api = await import('../api/slugsApi');
const { onlineDriver } = await import('../components/slugs/onlineDriver');
const { atEnd, frame, newLockstep, stamped, takeRoom, waitsOn } = await import('../components/slugs/slugsSync');
const { netNote, spokenNote } = await import('../components/slugs/netNote');
const { KEY } = await import('../slugsGameLogic');

const PEOPLE = { a: 'Ann', b: 'Bob', c: 'Cat' } as const;
const matchOf = (...seats: (keyof typeof PEOPLE)[]): SlugsMatch => ({
  status: 'playing',
  createdAt: 0,
  seed: 12345,
  game: 1,
  set: stamped(''),
  players: Object.fromEntries(seats.map((s) => [s, { sessionId: `session-${s}`, name: PEOPLE[s] }])),
});
const theirs = (k: number, seq = 1) => ({ seq, at: 0, game: 1, k, n: 0, in: '' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(api.recordResult).mockClear();
  vi.mocked(api.vacateSeat).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** `who`'s client. While `up`, its reads and writes get through; the others write once a second while in `beating`. */
async function client(who: 'a' | 'b', m: SlugsMatch, k = 0) {
  const at = { up: true, reads: true, hang: false, beating: new Set<Seat>(['a', 'b', 'c']), m, k, keys: 0, seq: 1 };
  const writes: SeatWrite[] = [];
  const s: NonNullable<SlugsRoom['s']> = {};
  for (const seat of Object.keys(m.players) as Seat[]) if (seat !== who) s[seat] = theirs(k);
  vi.mocked(api.getRoom).mockImplementation(async () => {
    if (at.hang) return new Promise<never>(() => {});
    if (!at.up || !at.reads) throw new Error('down');
    return structuredClone({ m: at.m, s });
  });
  vi.mocked(api.putSeat).mockImplementation(async (_code, _seat, write) => {
    if (!at.up) throw new Error('down');
    writes.push(write);
    s[who] = { ...write, at: 0 };
  });
  const driver = onlineDriver('QX7Z', `session-${who}`, m);
  const run = async (ms: number) => {
    for (let t = 0; t < ms; t += 50) {
      if (t % 1000 === 0) {
        at.seq++;
        for (const seat of at.beating) if (s[seat] && seat !== who) s[seat] = theirs(at.k, at.seq);
      }
      await vi.advanceTimersByTimeAsync(50);
      driver.tick(performance.now(), { keys: at.keys });
    }
  };
  const tick = () => driver.tick(performance.now(), { keys: at.keys }).tick;
  const other = (seat: Seat) => driver.status().others.find((o) => o.seat === seat)!;
  return { driver, run, at, writes, tick, other };
}

describe('a stall on this player\'s own turn', () => {
  it('stops the turn within 4.3 s, keeps it there however long it lasts, and goes on 3 s after', async () => {
    const { driver, run, at, tick } = await client('a', matchOf('a', 'b'));
    await run(5000);
    const before = tick();
    at.up = false;
    await run(6000);
    const stopped = tick();
    expect(stopped - before).toBeGreaterThan(150);
    expect(stopped - before).toBeLessThanOrEqual(6 * 50);
    expect(driver.status().paused).toEqual({ state: 'stalled', seconds: 0 });
    await run(120_000);
    expect(tick()).toBe(stopped);
    at.up = true;
    await run(2500);
    expect(driver.status().paused).toMatchObject({ state: 'resuming' });
    expect(tick()).toBe(stopped);
    while (driver.status().paused) {
      expect(tick()).toBe(stopped);
      await run(50);
    }
    expect(tick() - stopped).toBeLessThanOrEqual(5);
    await run(3000);
    // The pause is not owed: what has run is no more than the time since it ended.
    expect(tick() - stopped).toBeGreaterThan(50);
    expect(tick() - stopped).toBeLessThanOrEqual(6 * 50);
    driver.dispose();
  });

  it('is not stopped by a blip of 2 s', async () => {
    const { driver, run, at, tick } = await client('a', matchOf('a', 'b'));
    await run(5000);
    const before = tick();
    at.up = false;
    await run(2000);
    at.up = true;
    await run(3000);
    expect(driver.status().paused).toBeNull();
    expect(tick() - before).toBeGreaterThanOrEqual(5 * 50 - 5);
    driver.dispose();
  });

  it('records nothing pressed while stopped, and takes up what is held when it goes on', async () => {
    const { driver, run, at, writes } = await client('a', matchOf('a', 'b'));
    await run(5000);
    at.up = false;
    await run(8000);
    const sentOf = () => writes.at(-1)!.in;
    const had = sentOf();
    for (let i = 0; i < 20; i++) {
      at.keys = i % 2 ? 0 : KEY.left;
      await run(100);
    }
    at.keys = 0;
    at.up = true;
    await run(2000);
    expect(sentOf()).toBe(had);
    at.keys = KEY.right;
    await run(6000);
    expect(sentOf().length).toBeGreaterThan(had.length);
    driver.dispose();
  });

  it('starts the countdown again when it stalls during it', async () => {
    const { driver, run, at, tick } = await client('a', matchOf('a', 'b'));
    await run(5000);
    at.up = false;
    await run(8000);
    const stopped = tick();
    at.up = true;
    await run(2100);
    at.up = false;
    await run(10_000);
    // Less than the hold may have run between the two stalls.
    expect(tick() - stopped).toBeLessThanOrEqual(6 * 50);
    expect(driver.status().paused?.state).toBe('stalled');
    driver.dispose();
  });
});

it('a stall on another player\'s turn pauses nothing of this player\'s, and says whose turn it waits on', async () => {
  const { driver, run, at, other } = await client('b', matchOf('a', 'b'), 30);
  await run(5000);
  expect(other('a')).toMatchObject({ state: 'here', waited: true });
  at.up = false;
  await run(10_000);
  expect(driver.status()).toMatchObject({ link: 'lost', paused: null });
  driver.dispose();
});

describe('a long wait ending', () => {
  it('is caught up to the furthest promise and leaves this player\'s turn whole', () => {
    const m = matchOf('a', 'b');
    const ls = newLockstep(m, 'b');
    frame(ls, 1000, { keys: 0 });
    // Ann's client waits at the first tick of Bob's turn and can promise no further.
    const probe = newLockstep(m, 'b');
    // A step at a time, so it stops on the turn's first tick.
    for (let now = 0; waitsOn(probe) !== 'b'; now += 20) {
      takeRoom(probe, { m, s: { a: theirs(probe.state.tick + 20) } });
      frame(probe, now, { keys: 0 });
    }
    const turnStart = probe.state.tick;
    expect(turnStart).toBeGreaterThan(500);

    // Near the turn already, so most of a catching-up frame is left over when it begins.
    takeRoom(ls, { m, s: { a: theirs(turnStart - 300) } });
    for (let t = 1000; ls.state.tick < turnStart - 300; t += 20) frame(ls, t, { keys: 0 });
    ls.clock = null;
    takeRoom(ls, { m, s: { a: theirs(turnStart) } });
    for (let i = 0; i < 20; i++) frame(ls, 1000 + i, { keys: 0 });
    expect(waitsOn(ls)).toBe('b');
    expect(ls.state.tick - turnStart).toBeLessThanOrEqual(2);
  });
});

describe('a seat given to the computer while its player ran on', () => {
  it('is run again to the same match the others have', () => {
    const m = matchOf('a', 'b', 'c');
    const seats = ['a', 'b', 'c'] as const;
    const first = waitsOn(newLockstep(m, 'a')) as (typeof seats)[number];
    const [next, last] = seats.filter((each) => each !== first);
    const cut = newLockstep(m, first);
    for (let t = 0; t <= 4000; t += 20) frame(cut, t, { keys: KEY.left });
    const ranTo = cut.state.tick;
    expect(ranTo).toBeGreaterThan(150);
    const out = { ...m, out: { [first]: 40 } };
    takeRoom(cut, { m: out, s: { [next]: theirs(0), [last]: theirs(0) } });
    expect(cut.state.tick).toBe(ranTo);

    const there = newLockstep(m, next);
    takeRoom(there, { m: out, s: { [first]: { ...theirs(40), in: cut.logs[first]!.text }, [last]: theirs(0) } });
    for (let t = 0; there.state.tick < ranTo; t += 20) frame(there, t, { keys: 0 });
    expect(there.state.teams.map((team) => team.control)).toEqual(cut.state.teams.map((team) => team.control));
    expect({ ...cut.state, events: [] }).toEqual({ ...there.state, events: [] });
  });
});

describe('a player who goes silent', () => {
  it('is never put out of the match unasked, and can be gone on without only after 90 s', async () => {
    const { driver, run, at, other } = await client('a', matchOf('a', 'b'));
    await run(3000);
    at.beating.clear();
    await run(88_000);
    expect(other('b')).toMatchObject({ state: 'stalled', mayGo: false });
    expect(await driver.goOnWithout('b')).toBe(false);
    await run(5000);
    expect(other('b')).toMatchObject({ state: 'stalled', mayGo: true });
    await run(300_000);
    expect(other('b').mayGo).toBe(true);
    expect(driver.status().result).toBeNull();
    expect(api.vacateSeat).not.toHaveBeenCalled();
    expect(api.recordResult).not.toHaveBeenCalled();
    driver.dispose();
  });

  it('ends a match of two with no winner when asked', async () => {
    const { driver, run, at, other } = await client('a', matchOf('a', 'b'));
    await run(3000);
    at.beating.clear();
    await run(95_000);
    expect(await driver.goOnWithout('b')).toBe(true);
    expect(vi.mocked(api.recordResult).mock.calls).toEqual([['QX7Z', 1, 'draw']]);
    expect(api.vacateSeat).not.toHaveBeenCalled();
    at.m = { ...at.m, status: 'finished', winner: 'draw' };
    await run(1000);
    expect(driver.status().result).toEqual({ winner: 'draw', forfeit: false, ended: true, mine: false });
    expect(other('b').mayGo).toBe(false);
    await run(95_000);
    expect(other('b').mayGo).toBe(false);
    driver.dispose();
  });

  it('is handed to the computer in a match of three when asked', async () => {
    const { driver, run, at, other } = await client('a', matchOf('a', 'b', 'c'), 30);
    await run(3000);
    at.beating.delete('b');
    await run(95_000);
    expect(other('c').mayGo).toBe(false);
    expect(await driver.goOnWithout('c')).toBe(false);
    expect(await driver.goOnWithout('b')).toBe(true);
    expect(vi.mocked(api.vacateSeat).mock.calls).toEqual([['QX7Z', 'b', 30, 1]]);
    expect(api.recordResult).not.toHaveBeenCalled();
    at.m = { ...at.m, out: { b: 30 } };
    await run(1000);
    expect(other('b')).toMatchObject({ state: 'left', mayGo: false });
    driver.dispose();
  });

  it('is not judged while this client\'s reads hang', async () => {
    const { driver, run, at, other } = await client('a', matchOf('a', 'b'));
    await run(3000);
    at.beating.clear();
    await run(95_000);
    expect(other('b').mayGo).toBe(true);
    at.hang = true;
    await run(6000);
    expect(other('b').mayGo).toBe(false);
    driver.dispose();
  });

  it('can no longer be gone on without once heard from', async () => {
    const { driver, run, at, other, tick } = await client('a', matchOf('a', 'b'));
    await run(3000);
    at.beating.clear();
    await run(95_000);
    // Heard from with inputs: writes that bring none still hold the match, and stay on offer.
    at.k = tick() + 200;
    at.beating.add('b');
    await run(1000);
    expect(other('b')).toMatchObject({ state: 'here', mayGo: false });
    expect(await driver.goOnWithout('b')).toBe(false);
    driver.dispose();
  });

  it('is not judged by the time this machine was asleep', async () => {
    const { driver, run, at, other } = await client('a', matchOf('a', 'b'));
    await run(3000);
    at.beating.clear();
    // The clock jumps as it does over a laptop's sleep: no timer runs in between.
    const real = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => real() + 600_000);
    await run(1000);
    expect(other('b')).toMatchObject({ state: 'here', mayGo: false });
    driver.dispose();
  });

  it('does not count the time this machine was asleep against a seat whose writes bring no inputs', async () => {
    const { driver, run, other } = await client('a', matchOf('a', 'b'));
    // Its turn comes after this player's: from then the match stands still for it.
    for (let i = 0; i < 120 && !other('b').waited; i++) await run(1000);
    await run(3000);
    expect(other('b')).toMatchObject({ waited: true, mayGo: false });
    const real = performance.now.bind(performance);
    vi.spyOn(performance, 'now').mockImplementation(() => real() + 600_000);
    await run(1000);
    expect(other('b').mayGo).toBe(false);
    await run(95_000);
    expect(other('b').mayGo).toBe(true);
    driver.dispose();
  });

  it('is not judged by a client that cannot hear', async () => {
    const { driver, run, at, other } = await client('a', matchOf('a', 'b'));
    await run(3000);
    at.beating.clear();
    at.reads = false;
    await run(120_000);
    expect(other('b').mayGo).toBe(false);
    expect(await driver.goOnWithout('b')).toBe(false);
    driver.dispose();
  });

  it('cannot be judged by a player the computer already plays for', async () => {
    const { driver, run, at, other } = await client('a', { ...matchOf('a', 'b', 'c'), out: { a: 0 } });
    await run(3000);
    at.beating.clear();
    await run(95_000);
    expect(other('b').mayGo).toBe(false);
    driver.dispose();
  });
});

it('takes a recorded draw for the end only once every input the room holds has been run', () => {
  const m = matchOf('a', 'b');
  const ls = newLockstep(m, 'b');
  expect(atEnd(ls)).toBe(true);
  takeRoom(ls, { m, s: { a: theirs(100) } });
  expect(atEnd(ls)).toBe(false);
  // Between turns nobody is waited on: the end may be in the ticks still to run.
  const first = newLockstep(m, 'a');
  for (let t = 0; waitsOn(first) !== null; t += 20) frame(first, t, { keys: 0 });
  expect(atEnd(first)).toBe(false);
});

it('stops this player\'s own turn when the others ended the match', async () => {
  const { driver, run, at, tick } = await client('a', matchOf('a', 'b'));
  await run(3000);
  at.m = { ...at.m, status: 'finished', winner: 'draw' };
  await run(500);
  expect(driver.status().result?.ended).toBe(true);
  const ended = tick();
  await run(2000);
  expect(tick()).toBe(ended);
  driver.dispose();
});

it('plays on to a draw the others reached first', async () => {
  const { driver, run, at, tick } = await client('b', matchOf('a', 'b'), 30);
  await run(5000);
  at.k = 270;
  at.m = { ...at.m, status: 'finished', winner: 'draw' };
  await run(1000);
  expect(driver.status().result).toBeNull();
  await run(12_000);
  expect(tick()).toBeGreaterThanOrEqual(270);
  expect(driver.status().result?.ended).toBe(true);
  driver.dispose();
});

describe('what a match says of its connection', () => {
  const here = { seat: 'b' as const, name: 'Bob', state: 'here' as const, waited: false, mayGo: false };
  const net = { link: 'connected' as const, paused: null, others: [here], result: null, next: false };

  it('says whose connection it is and that the clock stands still', () => {
    expect(netNote(net, 2)).toBeNull();
    expect(netNote({ ...net, link: 'lost', result: { winner: 'a', forfeit: false, ended: false, mine: true } }, 2)).toBeNull();
    expect(netNote({ ...net, others: [{ ...here, state: 'stalled', waited: true }] }, 2)).toBe("Bob's connection has stalled. The turn clock is paused");
    expect(netNote({ ...net, others: [{ ...here, state: 'stalled' }] }, 2)).toBe("Bob's connection has stalled. The match waits for their turn");
    expect(netNote({ ...net, others: [{ ...here, state: 'stalled' }] }, 3)).toBe("Bob's connection has stalled. The match goes on until their turn");
    expect(netNote({ ...net, link: 'lost', paused: { state: 'stalled', seconds: 0 } }, 2)).toBe('Your connection has stalled. Your turn is paused and nothing is lost');
    expect(netNote({ ...net, link: 'lost' }, 2)).toBe('Your connection has stalled. Trying again');
    expect(netNote({ ...net, others: [{ ...here, state: 'left' }] }, 3)).toBe('Bob left: the computer plays their team');
  });

  it('names the seat the match waits on before one it does not', () => {
    const cat = { ...here, seat: 'c' as const, name: 'Cat', state: 'stalled' as const, waited: true };
    expect(netNote({ ...net, others: [{ ...here, state: 'stalled' }, cat] }, 3)).toContain("Cat's");
  });

  it('reads the countdown out once, not each second', () => {
    const at = (seconds: number) => spokenNote(netNote({ ...net, paused: { state: 'resuming', seconds } }, 2));
    expect(netNote({ ...net, paused: { state: 'resuming', seconds: 2 } }, 2)).toBe('Reconnected. Your turn resumes in 2');
    expect(at(3)).toBe(at(1));
    expect(at(3)).toContain('Reconnected');
    expect(spokenNote(null)).toBe('');
    // The offer to go on is read straight after it.
    expect(spokenNote('It has stalled')).toBe('It has stalled.');
  });
});

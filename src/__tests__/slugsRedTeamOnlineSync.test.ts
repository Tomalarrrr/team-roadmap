import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Seat, SeatWrite, SlugsRoom } from '../api/slugsApi';
import { KEY, WEAPONS } from '../slugsGameLogic';
import {
  addChunks, canStep, DEFAULT_SETTINGS, decodeSettings, encodeInputs, encodeSettings, frame, inputsHeld, KNOBS, landed, myTurn, newLockstep, parseInputs,
  reportDue, sending, stamped, takeRoom, waitsOn,
} from '../components/slugs/slugsSync';
import type { Lockstep, Settings } from '../components/slugs/slugsSync';
import { allowed, bot, client, Db, hash, mulberry, QUICK, replay, roomAt, run, startedDb, T0 } from './slugsNet';

// Whole matches, played tick by tick.
vi.setConfig({ testTimeout: 180_000 });

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

const write = (db: Db, seat: Seat, w: SeatWrite) => db.write(roomAt(`/s/${seat}`), { ...w, at: db.now });
const seatAt = (k: number, more: Partial<SeatWrite> = {}) => ({ seq: k + 1, at: T0, game: 1, k, n: 0, in: '', ...more });

/** Run `ls` a frame at a time, the others idle and just ahead of it, until `done`. */
function until(ls: Lockstep, done: () => boolean, keys = 0): number {
  let now = ls.clock ?? 0;
  for (let i = 0; i < 20_000 && !done(); i++) {
    for (const seat of ls.seats) if (seat !== ls.seat) ls.k[seat] = Math.max(ls.k[seat] ?? 0, ls.state.tick + 5);
    frame(ls, (now += 20), { keys });
  }
  expect(done()).toBe(true);
  return now;
}

const turnOf = (ls: Lockstep, seat: Seat) => ls.state.phase === 'turn' && waitsOn(ls) === seat;

describe('a player’s own turn', () => {
  /** A client of Ann's stopped at the first tick of her turn. */
  function atTurn() {
    const ls = newLockstep(startedDb(QUICK).room().m, 'a');
    const now = until(ls, () => turnOf(ls, 'a'));
    return { ls, now };
  }

  it('is not run off by how far the other seat has promised', () => {
    const { ls, now } = atTurn();
    const from = ls.state.tick;
    ls.k.b = 1e9;
    for (let i = 1; i <= 10; i++) frame(ls, now + i * 20, { keys: 0 });
    expect(ls.state.tick - from).toBe(10);
  });

  it('is not run off while it is got ready for, nor while its slugs are placed', () => {
    for (const [placing, phase] of [[0, 'ready'], [1, 'place']] as const) {
      const ls = newLockstep(startedDb({ ...QUICK, placing }).room().m, 'a');
      const now = until(ls, () => ls.state.phase === phase && waitsOn(ls) === 'a');
      frame(ls, now, { keys: 0 });
      const from = ls.state.tick;
      ls.k.b = 1e9;
      for (let i = 1; i <= 10; i++) frame(ls, now + i * 20, { keys: 0 });
      expect(ls.state.tick - from).toBe(10);
    }
  });

  it('is come back to after a reload at the tick its own promise reaches, and no further', () => {
    const { ls } = atTurn();
    const k = ls.state.tick + 300;
    const room: SlugsRoom = { m: startedDb(QUICK).room().m, s: { a: seatAt(k), b: seatAt(k + 400) } };
    const back = newLockstep(room.m, 'a');
    takeRoom(back, room);
    let now = 0;
    for (let i = 0; i < 10; i++) frame(back, (now += 16), { keys: 0 });
    expect(back.state.tick).toBeGreaterThanOrEqual(k);
    expect(back.state.tick).toBeLessThanOrEqual(k + 10);
    const at = back.state.tick;
    for (let i = 0; i < 10; i++) frame(back, (now += 20), { keys: 0 });
    expect(back.state.tick - at).toBe(10);
  });

  it('is reached at once, and starts with its clock full, when a backlog of the other’s turn arrives', () => {
    const { ls } = atTurn();
    const now = until(ls, () => turnOf(ls, 'b'));
    const from = ls.state.tick;
    const sim = newLockstep(startedDb(QUICK).room().m, 'a');
    until(sim, () => sim.state.tick > from + 1 && myTurn(sim));
    const next = sim.state.tick;
    expect(next - from).toBeGreaterThan(300);
    ls.k.b = next + 1;
    // A frame a second long: the time it stands for is not played off the turn it reaches.
    frame(ls, now + 1000, { keys: 0 });
    expect(myTurn(ls)).toBe(true);
    expect(ls.state.tick - next).toBeLessThanOrEqual(1);
  });
});

const t36 = (n: number) => n.toString(36);

describe('a seat that takes back what it gave', () => {
  /** Ann's client, with Bob promised through `k` on a turn of his, and run up to there. */
  function watching(given: (key: (after: number, mask: number) => string) => string = () => '') {
    const m = startedDb(QUICK).room().m;
    const ls = newLockstep(m, 'a');
    const now = until(ls, () => turnOf(ls, 'b'));
    const k = ls.state.tick + 100;
    const text = given((after, mask) => `${t36(after + k - 80)}K${mask}`);
    const at = (seat: Partial<SeatWrite> & { k: number }, h?: SlugsRoom['h']): SlugsRoom => ({ m, s: { b: seatAt(seat.k, seat) }, ...(h && { h }) });
    takeRoom(ls, at({ k, in: text }));
    for (let i = 1; i < 400 && canStep(ls); i++) frame(ls, now + i * 20, { keys: 0 });
    expect(ls.state.tick).toBe(k);
    return { ls, k, at, m, text };
  }

  it('is not believed about a tick already promised', () => {
    const { ls, k, at } = watching();
    takeRoom(ls, at({ k: k + 50, in: `${t36(k)}K1` }));
    expect(ls.refused).toEqual({ b: true });
    expect([ls.k.b, ls.logs.b!.text, ls.reruns]).toEqual([k, '', 0]);
  });

  it('is believed about the first tick after its promise', () => {
    const { ls, k, at } = watching();
    takeRoom(ls, at({ k: k + 50, in: `${t36(k + 1)}K1` }));
    expect(ls.refused).toEqual({});
    expect([ls.k.b, ls.logs.b!.text]).toEqual([k + 50, `${t36(k + 1)}K1`]);
  });

  it('is not run again from text that was replaced, and stays refused', () => {
    const { ls, k, at, text } = watching((key) => key(0, 1));
    takeRoom(ls, at({ k: k + 50, in: text.replace('K1', 'K2') }));
    expect([ls.k.b, ls.logs.b!.text, ls.reruns]).toEqual([k, text, 0]);
    takeRoom(ls, at({ k: k + 60, in: text }));
    expect(ls.k.b).toBe(k);
  });

  it('may not promise more with less', () => {
    const { ls, k, at, text } = watching((key) => `${key(0, 1)}4J`);
    takeRoom(ls, at({ k: k + 50, in: text.slice(0, -2) }));
    expect(ls.k.b).toBe(k);
    expect(ls.refused).toEqual({ b: true });
  });

  it('is not listened to when it writes what is not a seat, or not inputs', () => {
    const odd = watching();
    takeRoom(odd.ls, odd.at({ k: odd.k + 50, seq: 1.5 }));
    expect(odd.ls.refused).toEqual({ b: true });
    const text = watching();
    takeRoom(text.ls, text.at({ k: text.k + 50, in: '1Q' }));
    expect(text.ls.refused).toEqual({ b: true });
    expect(text.ls.k.b).toBe(text.k);
  });

  it('is not listened to when it picks a weapon there is none of', () => {
    const { ls, k, at } = watching();
    // The last weapons are put back after: a full list leaves no letter without one.
    const all = WEAPONS as string[];
    const last = all.splice(20);
    takeRoom(ls, at({ k: k + 50, in: `${t36(k + 1)}Wz` }));
    all.push(...last);
    expect(ls.refused).toEqual({ b: true });
    expect(ls.k.b).toBe(k);
  });

  it('is taken at its word about its last chunk, whatever a stranger put there', () => {
    const { ls, k, at, text } = watching((key) => `${key(0, 1)}4J`);
    takeRoom(ls, at({ k: k + 50, n: 1, prev: text, in: '' }, { g1: { b: { c0: text.slice(0, -2) } } }));
    expect(ls.refused).toEqual({});
    expect([ls.k.b, ls.logs.b!.text]).toEqual([k + 50, text]);
  });

  it('cannot leave a chunk to be picked up before it is counted', () => {
    const { ls, k, at, text } = watching((key) => key(0, 1));
    addChunks(ls, 'b', { c0: '9X' });
    expect(takeRoom(ls, at({ k: k + 50, n: 1, prev: text, in: '' }))).toEqual(['b']);
    addChunks(ls, 'b', { c0: text, c1: '9X' });
    expect(ls.chunks.b).toEqual([text]);
  });

  it('does not set the pace for the others', () => {
    const { ls, k, at } = watching();
    takeRoom(ls, at({ k: k + 50, in: `${t36(k)}K1` }));
    ls.k.b = 1e9;
    for (let i = 1; i <= 10; i++) frame(ls, ls.clock! + 20, { keys: 0 });
    expect(ls.state.tick - k).toBeGreaterThan(0);
    expect(ls.state.tick - k).toBeLessThanOrEqual(15);
  });

  it('is played by the computer from where it is given up, on what was taken from it', () => {
    const { ls, k, at, m } = watching();
    takeRoom(ls, at({ k: k + 50, in: `${t36(k)}K1` }));
    takeRoom(ls, { m: { ...m, out: { b: k + 50 } }, s: { b: seatAt(k + 50) } });
    expect([canStep(ls), ls.reruns]).toEqual([true, 0]);
    const now = ls.clock!;
    for (let i = 1; i <= 120; i++) frame(ls, now + i * 20, { keys: 0 });
    expect(ls.state.tick).toBeGreaterThan(k + 60);
    expect(ls.state.teams[1].control).not.toBe('human');
  });
});

describe('a seat given up while its own client could not hear', () => {
  it('runs its match again from the hand-over, to the state the others have', () => {
    const db = startedDb(QUICK, 12345, 'c');
    const m = db.room().m;
    const b = newLockstep(m, 'b');
    const k = (until(b, () => turnOf(b, 'b')), b.state.tick);
    until(b, () => b.state.tick >= k + 200, KEY.right);
    const room: SlugsRoom = { m: { ...m, out: { b: k } }, s: { a: seatAt(k), b: seatAt(k) } };

    takeRoom(b, room);
    expect(b.reruns).toBe(1);
    const a = newLockstep(m, 'a');
    takeRoom(a, room);
    const to = Math.max(k + 150, b.state.tick) + 50;
    let now = 0;
    let nowB = b.clock!;
    for (let i = 0; i < 5000 && (a.state.tick < to || b.state.tick < to); i++) {
      a.k.b = a.state.tick + 5;
      b.k.a = b.state.tick + 5;
      if (a.state.tick < to) frame(a, (now += 20), { keys: 0 });
      if (b.state.tick < to) frame(b, (nowB += 20), { keys: 0 });
    }
    expect([a.state.tick, b.state.tick]).toEqual([to, to]);
    expect(hash(b.state)).toBe(hash(a.state));
  });
});

describe('the first write of a game', () => {
  it('cannot land a second time after the next has', () => {
    const db = startedDb(QUICK);
    const ls = newLockstep(db.room().m, 'a');
    const one = sending(ls, 11).write;
    expect(one.base).toBe(0);
    expect(write(db, 'a', one)).toBe(true);
    landed(ls, one);
    const two = sending(ls, 12).write;
    expect(write(db, 'a', two)).toBe(true);
    landed(ls, two);
    expect(write(db, 'a', one)).toBe(false);
    expect(db.room().s!.a!.seq).toBe(12);
  });

  it('is found again when its answer was lost', () => {
    const db = startedDb(QUICK);
    const ls = newLockstep(db.room().m, 'a');
    until(ls, () => turnOf(ls, 'a'));
    const one = sending(ls, 11).write;
    expect(one.k).toBeGreaterThan(0);
    expect(write(db, 'a', one)).toBe(true);
    takeRoom(ls, db.room());
    expect([ls.ownSeq, ls.roomK]).toEqual([11, one.k]);
    expect(write(db, 'a', sending(ls, 12).write)).toBe(true);
  });
});

describe('the end of a match', () => {
  it('is reported at once until the room holds every input it came from', () => {
    const db = startedDb(QUICK);
    const ls = newLockstep(db.room().m, 'a');
    const at = until(ls, () => turnOf(ls, 'a'));
    frame(ls, at + 20, { keys: KEY.right });
    until(ls, () => ls.state.tick % 50 === 0);
    expect(inputsHeld(ls)).toBe(false);
    ls.state.phase = 'over';
    expect(reportDue(ls, 0)).toBe(true);
    const one = sending(ls, 11).write;
    landed(ls, one);
    expect(inputsHeld(ls)).toBe(true);
    expect(reportDue(ls, 0)).toBe(false);
    ls.roomK = ls.state.tick - 1;
    expect(inputsHeld(ls)).toBe(false);
    ls.out.a = ls.roomK;
    expect(inputsHeld(ls)).toBe(true);
    ls.roomIn = '';
    expect(inputsHeld(ls)).toBe(false);
  });
});

// The sizes here take seconds; the red team's own run was ten times this.
describe('random play', () => {
  const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
  const KEYS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';
  // A weapon's letter runs on into capitals past the 36th. A letter short of the list writes 'Wundefined', which no
  // client reads, and the match below then never reaches its end.
  const WEAPON_LETTERS = DIGITS + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const random = (seed: number) => {
    const rnd = mulberry(seed);
    const n = (k: number) => Math.floor(rnd() * k);
    const body = () =>
      [
        () => `K${KEYS[n(64)]}`,
        () => 'JFRHBS'[n(6)],
        () => `W${WEAPON_LETTERS[n(WEAPONS.length)]}`,
        () => (n(2) ? 'U' : 'G') + DIGITS[n(36)],
        () => `T${Array.from({ length: 6 }, () => DIGITS[n(36)]).join('')}`,
      ][n(5)]();
    return { n, body };
  };

  it('is written and read back the same, and taken by the rules', () => {
    const { n, body } = random(4242);
    const db = startedDb(QUICK);
    let checked = 0;
    for (let i = 0; i < 500; i++) {
      const text = Array.from({ length: n(40) }, () => DIGITS[n(36)] + body()).join('');
      const entries = parseInputs(text);
      expect(entries, text).not.toBeNull();
      const back = encodeInputs(entries!);
      expect(parseInputs(back)).toEqual(entries);
      expect(allowed(db.tree, roomAt('/s/a'), seatAt(1, { in: back }), T0), back).toBe(true);
      checked += entries!.length;
    }
    expect(checked).toBeGreaterThan(5000);
  });

  it('keeps every settings choice through the room', () => {
    const { n } = random(99);
    for (let i = 0; i < 500; i++) {
      const picked = Object.fromEntries(Object.entries(KNOBS).map(([knob, values]) => [knob, values[n(values.length)]])) as unknown as Settings;
      const set = stamped(encodeSettings(picked));
      expect(decodeSettings(set)).toEqual({ ...DEFAULT_SETTINGS, ...picked });
      expect(set.length).toBeLessThanOrEqual(400);
    }
  });

  it('of any inputs at all runs to the same state live as in one go', () => {
    const { n, body } = random(7);
    let ticks = 0;
    for (let i = 0; i < 4; i++) {
      const m = startedDb({ ...QUICK, weapons: 1, placing: i % 2, map: KNOBS.map[n(KNOBS.map.length)] }, n(4e9)).room().m;
      const mk = () => {
        let text = '';
        let k = 0;
        while (text.length < 4000) {
          const gap = n(36);
          k += gap;
          text += DIGITS[gap] + body();
        }
        return seatAt(k, { in: text });
      };
      const room: SlugsRoom = { m, s: { a: mk(), b: mk() } };
      const end = Math.min(room.s!.a!.k, room.s!.b!.k) - 1100;
      const fast = newLockstep(m, 'a');
      takeRoom(fast, room);
      for (let now = 0; fast.state.phase !== 'over' && fast.state.tick < end; now += 1000) frame(fast, now, { keys: 0 });
      const slow = newLockstep(m, 'b');
      takeRoom(slow, room);
      for (let now = 0, f = 0; slow.state.tick < fast.state.tick && f < 100_000; f++) {
        slow.promised = 0;
        slow.k.a = Math.min(fast.state.tick, slow.state.tick + 3);
        frame(slow, (now += 20), { keys: 0 });
      }
      expect(slow.state.tick).toBe(fast.state.tick);
      expect(hash(slow.state)).toBe(hash(fast.state));
      ticks += fast.state.tick;
    }
    expect(ticks).toBeGreaterThan(1000);
  });

  it('on two clients that lose writes and reload agrees to the last tick, with neither refusing the other', () => {
    const { n } = random(5);
    for (let seed = 1; seed <= 3; seed++) {
      const db = startedDb({ ...QUICK, placing: seed % 2 }, seed * 777);
      const m = db.room().m;
      const clients = [client('A', 'a', m, bot(seed), seed * 2 + 1), client('B', 'b', m, bot(seed + 50), seed * 2 + 2)];
      let now = 0;
      for (let part = 0; part < 400 && !clients.every((c) => c.ls.state.phase === 'over'); part++) {
        now = run(db, clients, 2000 + n(5000), now);
        const who = n(4);
        if (who < 2 && clients[who].ls.state.phase !== 'over') {
          const old = clients[who];
          clients[who] = client(old.name, old.ls.seat, m, old.play, 100 + part * 7 + seed);
        }
        expect(clients.map((c) => c.ls.refused)).toEqual([{}, {}]);
      }
      expect(clients.map((c) => c.ls.state.phase)).toEqual(['over', 'over']);
      const end = hash(clients[0].ls.state);
      expect(hash(clients[1].ls.state)).toBe(end);
      expect(hash(replay(db, 'a').state)).toBe(end);
    }
  });
});

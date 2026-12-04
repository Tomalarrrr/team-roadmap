// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  BRIDGE_THICK,
  FIELD_W,
  KEY,
  ONE,
  SLUG_HALF_H,
  WOOD,
  advance,
  bridgeY,
  carve,
  cloneState,
  explode,
  fits,
  hangCords,
  layBridges,
  newGame,
  px,
  type FieldSize,
  type Input,
  type SlugEvent,
  type SlugsState,
} from '../slugsGameLogic';
import { MAP_DESIGN_IDS, buildMap } from '../slugsMaps';
import { DEFAULT_SETTINGS, choicesOf, decodeSettings, encodeSettings, optionsOf, settingsOf } from '../components/slugs/slugsSync';

const W = FIELD_W.regular;
const H = 696;
const WATER = 626;
const FLOOR = 400;
const PEOPLE = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];
const idle: Input = { keys: 0 };
// A match is made in most of these, and on every design at every width in one: seconds each on a busy machine.
const SLOW = { timeout: 120_000 };

/** A land from its top row in each column; a column with a negative top is empty. */
function landOf(top: (x: number) => number): Uint8Array {
  const t = new Uint8Array(W * H);
  for (let x = 0; x < W; x++) {
    const y0 = top(x);
    if (y0 >= 0) for (let y = y0; y < H; y++) t[y * W + x] = 1;
  }
  return t;
}

/** Cliffs topped at FLOOR either side of a gap from `from` to `to`, whose floor is `floor` (none if negative); the right cliff's top is `rightTop`. */
const gorge = (from: number, to: number, floor = 560, rightTop = FLOOR) => landOf((x) => (x < from ? FLOOR : x >= to ? rightTop : floor));

/** High ground left of x = 700, topped at `high`, and low ground from there on, topped at `low`. */
const step = (high = 300, low = 450) => landOf((x) => (x < 700 ? high : low));

/** A match on land `t` with nothing on it, slug 0's turn under way. Slug 1 stands far off at x = 1800 unless moved. */
function world(t: Uint8Array): SlugsState {
  const s = newGame(1, PEOPLE, 1, { windScale: 0, crates: false, weapons: 'all' });
  s.terrain.set(t);
  s.zips = [];
  s.objs = [];
  s.projs = [];
  s.activeTeam = 0;
  s.active = 0;
  s.phase = 'turn';
  s.phaseT = 0;
  s.wind = 0;
  return s;
}

function stand(s: SlugsState, id: number, x: number, floor: number): void {
  Object.assign(s.slugs[id], { x: x * ONE, y: (floor - SLUG_HALF_H) * ONE, vx: 0, vy: 0, facing: 1, mode: 'stand', blown: false });
}

function run(s: SlugsState, n: number, input: Input = idle): SlugEvent[] {
  const events: SlugEvent[] = [];
  for (let i = 0; i < n; i++) {
    advance(s, input);
    events.push(...s.events);
  }
  return events;
}

/** Advance with `input` until `done` holds, at most `most` ticks; the ticks it took, or -1. */
function until(s: SlugsState, done: (s: SlugsState) => boolean, input: Input = idle, most = 2000): number {
  for (let i = 0; i < most; i++) {
    if (done(s)) return i;
    advance(s, input);
  }
  return done(s) ? most : -1;
}

const woodAt = (t: Uint8Array, x: number, y: number) => t[y * W + x] === WOOD;

describe('layBridges', SLOW, () => {
  it('lays one deck across a gorge, lip to lip, hanging 11 px low in the middle of 201', () => {
    const t = gorge(700, 900);
    const bridges = layBridges(t, WATER, 1, 2);
    expect(bridges).toEqual([{ id: 0, kind: 'bridge', x0: 699, y0: FLOOR, x1: 900, y1: FLOOR, sag: 12 }]);
    expect(bridgeY(bridges[0], 800)).toBe(FLOOR + 11);
    for (let dy = 0; dy < BRIDGE_THICK; dy++) expect(woodAt(t, 800, FLOOR + 11 + dy)).toBe(true);
    expect(t[(FLOOR + 10) * W + 800]).toBe(0);
    expect(t[(FLOOR + 11 + BRIDGE_THICK) * W + 800]).toBe(0);
    // The cliffs themselves are still soil.
    expect(t[FLOOR * W + 690]).toBe(1);
    expect(t[FLOOR * W + 910]).toBe(1);
  });

  it('lays nothing on unbroken ground, across a gap too narrow, or under a ceiling a slug could not walk beneath', () => {
    expect(layBridges(landOf(() => FLOOR), WATER, 1, 2)).toEqual([]);
    expect(layBridges(gorge(700, 740), WATER, 1, 2)).toEqual([]);
    const roofed = gorge(700, 900);
    for (let x = 720; x < 880; x++) for (let y = FLOOR - 20; y < FLOOR - 10; y++) roofed[y * W + x] = 1;
    expect(layBridges(roofed, WATER, 1, 2)).toEqual([]);
  });

  it('bridges no trough a slug could walk through, and the same lips once the floor has dropped away', () => {
    expect(layBridges(gorge(700, 900, FLOOR + 34), WATER, 1, 2)).toEqual([]);
    expect(layBridges(gorge(700, 900, FLOOR + 80), WATER, 1, 2).map((b) => b.kind)).toEqual(['bridge']);
  });

  it('joins lips only where the deck is no steeper than one in six', () => {
    expect(layBridges(gorge(700, 900, 560, FLOOR - 30), WATER, 1, 1)).toEqual([{ id: 0, kind: 'bridge', x0: 699, y0: FLOOR, x1: 900, y1: FLOOR - 30, sag: 12 }]);
    expect(layBridges(gorge(700, 900, 560, FLOOR - 100), WATER, 1, 2).filter((b) => b.kind === 'bridge')).toEqual([]);
  });

  it('runs a jetty out from each lip of a gap too wide to bridge, level, ending in the air', () => {
    const t = gorge(700, 1100);
    const jetties = layBridges(t, WATER, 1, 2);
    expect(jetties.map((b) => b.kind)).toEqual(['jetty', 'jetty']);
    for (const b of jetties) {
      const dir = b.x1 > b.x0 ? 1 : -1;
      expect([699, 1100]).toContain(b.x0);
      expect([40, 48, 56, 64]).toContain(Math.abs(b.x1 - b.x0));
      expect([b.y0, b.y1, b.sag]).toEqual([FLOOR, FLOOR, 0]);
      expect(woodAt(t, b.x1, FLOOR)).toBe(true);
      expect(t[FLOOR * W + b.x1 + dir]).toBe(0);
    }
  });

  it('is walked from one cliff to the other and back', () => {
    const s = world(gorge(700, 900));
    s.bridges = layBridges(s.terrain, s.water, 1, 1);
    stand(s, 0, 660, FLOOR);
    let lowest = 0;
    for (let i = 0; i < 2000 && px(s.slugs[0].x) < 940; i++) {
      advance(s, { keys: KEY.right });
      expect(s.slugs[0].mode).toBe('stand');
      lowest = Math.max(lowest, px(s.slugs[0].y));
    }
    expect(px(s.slugs[0].x)).toBeGreaterThanOrEqual(940);
    expect(lowest).toBe(FLOOR + 11 - SLUG_HALF_H);
    expect(until(s, (q) => px(q.slugs[0].x) <= 660 || q.slugs[0].mode !== 'stand', { keys: KEY.left })).toBeGreaterThan(0);
    expect(px(s.slugs[0].x)).toBeLessThanOrEqual(660);
    expect([px(s.slugs[0].y), s.slugs[0].mode]).toEqual([FLOOR - SLUG_HALF_H, 'stand']);
  });

  it('is cut by a blast in its middle, and a slug standing there falls to the gorge floor', () => {
    const s = world(gorge(700, 900));
    s.bridges = layBridges(s.terrain, s.water, 1, 1);
    stand(s, 1, 800, FLOOR + 11);
    run(s, 5);
    expect([s.slugs[1].mode, px(s.slugs[1].y)]).toEqual(['stand', FLOOR + 11 - SLUG_HALF_H]);
    explode(s, 800, FLOOR + 30, 0, 30, 0);
    for (let x = 780; x <= 820; x++) for (let y = FLOOR; y < FLOOR + 30; y++) expect(s.terrain[y * W + x]).toBe(0);
    expect(woodAt(s.terrain, 740, bridgeY(s.bridges[0], 740))).toBe(true);
    expect(woodAt(s.terrain, 860, bridgeY(s.bridges[0], 860))).toBe(true);
    expect(until(s, (q) => q.slugs[1].mode === 'stand' && px(q.slugs[1].y) > FLOOR + 100, idle, 400)).toBeGreaterThan(0);
    expect(px(s.slugs[1].y)).toBe(560 - SLUG_HALF_H);
  });

  it('on every design at every width spans only a real gap, and is walked end to end by a slug', () => {
    const base = Object.fromEntries((['small', 'regular', 'large'] as FieldSize[]).map((field) => [field, newGame(1, PEOPLE, 1, { field, windScale: 0, crates: false })]));
    let bridges = 0;
    for (const map of MAP_DESIGN_IDS) {
      for (const field of ['small', 'regular', 'large'] as FieldSize[]) {
        const width = FIELD_W[field];
        const bare = buildMap(map, 77, width);
        const t = bare.slice();
        for (const b of layBridges(t, WATER, 77, 4)) {
          if (b.kind !== 'bridge') continue;
          bridges++;
          const where = `${map} ${field} ${b.x0},${b.y0} to ${b.x1},${b.y1}`;
          expect(b.x1 - b.x0, where).toBeGreaterThanOrEqual(60);
          expect(b.x1 - b.x0, where).toBeLessThanOrEqual(280);
          // Before the deck was laid, most of the way across had nothing within 40 px under the line between the lips.
          let open = 0;
          for (let x = b.x0 + 1; x < b.x1; x++) {
            const y = b.y0 + Math.trunc(((b.y1 - b.y0) * (x - b.x0)) / (b.x1 - b.x0));
            let empty = true;
            for (let r = y; r <= y + 40 && empty; r++) empty = bare[r * width + x] === 0;
            if (empty) open++;
          }
          expect(open * 100, where).toBeGreaterThanOrEqual(60 * (b.x1 - b.x0 - 1));
          const s = cloneState(base[field]);
          s.terrain.set(t);
          s.zips = [];
          s.objs = [];
          s.activeTeam = 0;
          s.active = 0;
          s.phase = 'turn';
          s.timeLeft = 99999;
          // Set down 10 px back from the lip, a step above it, to land wherever a slug stands there.
          for (const id of [0, 1]) Object.assign(s.slugs[id], { x: (b.x0 - 10) * ONE, y: (b.y0 - 9 - SLUG_HALF_H) * ONE, vx: 0, vy: 0, facing: 1, mode: 'air' });
          expect(until(s, (q) => q.slugs[0].mode === 'stand', idle, 100), where).toBeGreaterThan(0);
          // To 5 px onto the far ledge: some ledges (a gear's tooth) are little wider than that.
          until(s, (q) => px(q.slugs[0].x) >= b.x1 + 5 || q.slugs[0].mode !== 'stand', { keys: KEY.right }, 3000);
          expect([px(s.slugs[0].x) >= b.x1 + 5, s.slugs[0].mode], `${where}, stopped at ${px(s.slugs[0].x)},${px(s.slugs[0].y)}`).toEqual([true, 'stand']);
        }
      }
    }
    // Were there none, the loop above would have proved nothing.
    expect(bridges).toBeGreaterThanOrEqual(10);
  });
});

describe('cords', SLOW, () => {
  /** The step, its one cord hung, slug 0 on the low ground at x = 760. */
  function hung(): SlugsState {
    const s = world(step());
    s.cords = hangCords(s.terrain, s.water, 1, 3, []);
    stand(s, 0, 760, 450);
    return s;
  }
  /** Slug 0 walked onto the cord at its foot. */
  function held(): SlugsState {
    const s = hung();
    expect(until(s, (q) => q.slugs[0].mode === 'climb', { keys: KEY.left }, 400)).toBeGreaterThan(0);
    return s;
  }
  /** And climbed `n` ticks up it, a px a tick. */
  function climbed(n: number): SlugsState {
    const s = held();
    run(s, n, { keys: KEY.up });
    run(s, 1);
    return s;
  }

  it('hangs one from a lip to 4 px above the ground below, and none where the drop is too short or too long', () => {
    expect(hangCords(step(), WATER, 1, 3, [])).toEqual([{ id: 0, x: 705, y: 280, len: 166, side: 1, left: -40 }]);
    expect(hangCords(step(300, 340), WATER, 1, 3, [])).toEqual([]);
    expect(hangCords(step(100, 420), WATER, 1, 3, [])).toEqual([]);
    expect(hangCords(step(100, 390), WATER, 1, 3, [])).toHaveLength(1);
    expect(hangCords(landOf(() => FLOOR), WATER, 1, 3, [])).toEqual([]);
  });

  it('is taken hold of by a slug that walks into it, which then hangs there with the key still held', () => {
    const s = hung();
    const events: SlugEvent[] = [];
    while (s.slugs[0].mode === 'stand' && px(s.slugs[0].x) > 700) events.push(...run(s, 1, { keys: KEY.left }));
    expect(events).toContainEqual({ k: 'cord', id: 0, cord: 0, on: true });
    expect(s.grip).toEqual({ cord: 0, slug: 0, s: 162 * ONE, down: false });
    run(s, 60, { keys: KEY.left });
    expect([s.slugs[0].mode, px(s.slugs[0].x), px(s.slugs[0].y)]).toEqual(['climb', 705, 442]);
  });

  it('is not taken by a slug that starts in its column and walks away', () => {
    const s = hung();
    stand(s, 0, 705, 450);
    run(s, 20, { keys: KEY.right });
    expect(s.grip).toBeNull();
    expect(s.slugs[0].mode).toBe('stand');
    expect(px(s.slugs[0].x)).toBeGreaterThan(705);
  });

  it('is climbed a px a tick to the top, where up puts the slug on the ledge, and walking on leaves it there', () => {
    const s = held();
    run(s, 10, { keys: KEY.up });
    expect(s.grip!.s).toBe(152 * ONE);
    expect(px(s.slugs[0].y)).toBe(432);
    expect(until(s, (q) => q.slugs[0].mode !== 'climb', { keys: KEY.up }, 400)).toBe(143);
    expect([s.slugs[0].mode, px(s.slugs[0].x), px(s.slugs[0].y), s.slugs[0].facing]).toEqual(['stand', 697, 300 - SLUG_HALF_H, -1]);
    expect(s.grip).toBeNull();
    run(s, 1);
    run(s, 40, { keys: KEY.left });
    expect(s.slugs[0].mode).toBe('stand');
    expect(px(s.slugs[0].x)).toBeLessThan(690);
    expect(px(s.slugs[0].y)).toBe(300 - SLUG_HALF_H);
  });

  it('catches a slug that walks back off the lip it was hung from', () => {
    const s = climbed(152);
    run(s, 2, { keys: KEY.up });
    expect(s.slugs[0].mode).toBe('stand');
    run(s, 1);
    expect(until(s, (q) => q.slugs[0].mode === 'climb', { keys: KEY.right }, 200)).toBeGreaterThan(0);
    expect(px(s.slugs[0].x)).toBe(705);
  });

  it('is slid down two px a tick, and down at the bottom sets the slug on the ground', () => {
    const s = climbed(100);
    expect(s.grip!.s).toBe(62 * ONE);
    run(s, 10, { keys: KEY.down });
    expect(s.grip!.s).toBe(82 * ONE);
    expect(until(s, (q) => q.slugs[0].mode !== 'climb', { keys: KEY.down }, 200)).toBe(41);
    expect([s.slugs[0].mode, px(s.slugs[0].x), px(s.slugs[0].y)]).toEqual(['stand', 705, 442]);
  });

  it('is let go of with a hop by a fresh press of left or right, and by a jump', () => {
    const s = climbed(60);
    const events = run(s, 1, { keys: KEY.right });
    expect(events).toContainEqual({ k: 'cord', id: 0, cord: 0, on: false });
    expect(s.grip).toBeNull();
    expect([s.slugs[0].mode, s.slugs[0].facing]).toEqual(['air', 1]);
    expect(until(s, (q) => q.slugs[0].mode === 'stand', idle, 300)).toBeGreaterThan(0);
    expect(px(s.slugs[0].x)).toBeGreaterThan(725);
    expect(px(s.slugs[0].y)).toBe(442);

    const j = climbed(60);
    j.slugs[0].facing = 1;
    run(j, 1, { keys: 0, act: { t: 'jump' } });
    expect([j.slugs[0].mode, j.grip]).toEqual(['air', null]);
    expect(j.slugs[0].vx).toBeGreaterThan(0);
  });

  it('catches the slug that jumps into it, but not one that has only just let go', () => {
    const fly = (s: SlugsState) => Object.assign(s.slugs[0], { x: 730 * ONE, y: 380 * ONE, vx: -2 * ONE, vy: 0, mode: 'air' });
    const s = hung();
    fly(s);
    expect(until(s, (q) => q.slugs[0].mode !== 'air', idle, 200)).toBeGreaterThan(0);
    expect([s.slugs[0].mode, px(s.slugs[0].x)]).toEqual(['climb', 705]);

    const fresh = hung();
    fresh.cords[0].left = fresh.tick;
    fly(fresh);
    expect(until(fresh, (q) => q.slugs[0].mode !== 'air', idle, 200)).toBeGreaterThan(0);
    expect([fresh.slugs[0].mode, fresh.grip]).toEqual(['stand', null]);
  });

  it('is cut where a blast crosses it: the climber below the cut falls, and the cord ends there', () => {
    const s = held();
    const events: SlugEvent[] = [];
    explode(s, 705, 360, 0, 20, 0);
    events.push(...s.events, ...run(s, 1));
    expect(events).toContainEqual({ k: 'cordcut', cord: 0, y: 340, len: 106 });
    expect(s.cords[0].len).toBe(60);
    expect(s.grip).toBeNull();
    expect(until(s, (q) => q.slugs[0].mode === 'stand', idle, 200)).toBeGreaterThanOrEqual(0);
    expect(px(s.slugs[0].y)).toBe(442);
  });

  it('keeps a climber above the cut, who slides off the new end 4 px short of it', () => {
    const s = climbed(140);
    expect(px(s.slugs[0].y)).toBe(302);
    explode(s, 705, 360, 0, 20, 0);
    run(s, 30);
    expect([s.slugs[0].mode, px(s.slugs[0].y), s.cords[0].len]).toEqual(['climb', 302, 60]);
    expect(until(s, (q) => q.slugs[0].mode !== 'climb', { keys: KEY.down }, 100)).toBeGreaterThan(0);
    expect(px(s.slugs[0].y)).toBe(280 + 56);
    expect(until(s, (q) => q.slugs[0].mode === 'stand', idle, 200)).toBeGreaterThan(0);
    expect(px(s.slugs[0].y)).toBe(442);
  });

  it('is left alone by a blast that does not reach it, and goes whole when cut near its tie', () => {
    const s = hung();
    explode(s, 760, 360, 0, 20, 0);
    expect(s.cords[0].len).toBe(166);
    explode(s, 705, 300, 0, 10, 0);
    expect(s.cords[0].len).toBe(0);
    expect(s.events).toContainEqual({ k: 'cordcut', cord: 0, y: 280, len: 166 });
  });

  it('falls whole, climber and all, when the lip it hangs from is dug away', () => {
    const s = climbed(60);
    carve(s.terrain, 699, 300, 14);
    const events = run(s, 2);
    expect(events).toContainEqual({ k: 'cordcut', cord: 0, y: 280, len: 166 });
    expect(s.cords[0].len).toBe(0);
    expect([s.slugs[0].mode, s.grip]).toEqual(['air', null]);
  });

  it('is got off when the turn ends: up onto the ledge from its upper half, down to the ground from its lower', () => {
    const high = climbed(120);
    advance(high, { keys: 0, act: { t: 'skip' } });
    expect(until(high, (q) => q.slugs[0].mode === 'stand', idle, 400)).toBeGreaterThan(0);
    expect([px(high.slugs[0].x), px(high.slugs[0].y)]).toEqual([697, 300 - SLUG_HALF_H]);
    expect(until(high, (q) => q.phase === 'turn' && q.activeTeam === 1, idle, 2000)).toBeGreaterThanOrEqual(0);

    const low = climbed(20);
    advance(low, { keys: 0, act: { t: 'skip' } });
    expect(until(low, (q) => q.slugs[0].mode === 'stand', idle, 400)).toBeGreaterThan(0);
    expect([px(low.slugs[0].x), px(low.slugs[0].y)]).toEqual([705, 442]);
  });

  it('lets a climber aim with fine held and fire a bazooka without letting go, and refuses a teleport', () => {
    const s = climbed(60);
    const aim = s.slugs[0].aim;
    run(s, 10, { keys: KEY.fine | KEY.up });
    expect(s.grip!.s).toBe(102 * ONE);
    expect(s.slugs[0].aim).toBe(aim + 5);
    run(s, 10, { keys: KEY.fine | KEY.right });
    expect([s.slugs[0].mode, s.slugs[0].facing]).toEqual(['climb', 1]);
    run(s, 10, { keys: KEY.fire });
    const fired = run(s, 2).filter((e) => e.k === 'fire');
    expect(fired).toHaveLength(1);
    expect(s.slugs[0].mode).toBe('climb');

    const t = climbed(60);
    advance(t, { keys: 0, act: { t: 'weapon', w: 'teleport' } });
    expect(t.weapon).toBe('teleport');
    advance(t, { keys: 0, act: { t: 'target', x: 1000, y: 430 } });
    expect([t.slugs[0].mode, px(t.slugs[0].x)]).toEqual(['climb', 705]);
    run(t, 1, { keys: KEY.fire });
    expect([t.slugs[0].mode, t.grip]).toEqual(['air', null]);
  });
});

describe('spring pads', SLOW, () => {
  /** Flat ground at FLOOR with one pad at x = 800 as the game lays it, slug 0 at x = 770 facing it. */
  function padded(t = landOf(() => FLOOR)): SlugsState {
    const s = world(t);
    const made = newGame(3, PEOPLE, 1, { map: 'classic', fixtures: 'lots', crates: false }).objs.find((o) => o.kind === 'spring')!;
    s.objs = [{ ...made, id: s.nextId++, x: 800 * ONE, y: (FLOOR - 3) * ONE, rest: true, arm: 0 }];
    stand(s, 0, 770, FLOOR);
    return s;
  }
  const thrown = (events: SlugEvent[]) => events.filter((e) => e.k === 'spring');

  it('throws a slug that walks onto it 114 px up and on the way it faces, unhurt', () => {
    const s = padded();
    const hp = s.slugs[0].hp;
    const events: SlugEvent[] = [];
    while (s.slugs[0].mode === 'stand' && px(s.slugs[0].x) < 830) events.push(...run(s, 1, { keys: KEY.right }));
    expect(thrown(events)).toEqual([{ k: 'spring', id: s.objs[0].id, x: 800, y: FLOOR - 3 }]);
    expect(px(s.slugs[0].x)).toBe(794);
    let top = px(s.slugs[0].y);
    for (let i = 0; i < 400 && s.slugs[0].mode !== 'stand'; i++) {
      events.push(...run(s, 1));
      top = Math.min(top, px(s.slugs[0].y));
    }
    expect(FLOOR - SLUG_HALF_H - top).toBe(114);
    expect(s.slugs[0].mode).toBe('stand');
    expect(px(s.slugs[0].x)).toBeGreaterThan(840);
    expect(s.slugs[0].hp).toBe(hp);
    expect(events.filter((e) => e.k === 'fall' || e.k === 'hurt')).toEqual([]);
    expect(thrown(events)).toHaveLength(1);
  });

  it('throws a slug that falls onto it, which takes none of the damage the same fall does on bare ground', () => {
    const drop = (s: SlugsState) => {
      Object.assign(s.slugs[0], { x: 800 * ONE, y: 150 * ONE, vx: 0, vy: 0, mode: 'air' });
      const events = run(s, 60);
      until(s, (q) => q.slugs[0].mode === 'stand', idle, 600);
      return events.concat(s.events);
    };
    const bare = padded();
    bare.objs = [];
    const hurt = drop(bare).filter((e) => e.k === 'fall');
    expect(hurt).toHaveLength(1);
    expect(bare.slugs[0].hp).toBeLessThan(100);

    const s = padded();
    const events = drop(s);
    expect(thrown(events)).toHaveLength(1);
    expect(events.filter((e) => e.k === 'fall')).toEqual([]);
    expect(s.slugs[0].hp).toBe(100);
  });

  it('throws once a slug that comes straight back down onto it, and again only after the pad has lain clear', () => {
    // A wall the slug cannot clear, hard against the pad on the side it faces.
    const s = padded(landOf((x) => (x >= 811 ? 200 : FLOOR)));
    const events = run(s, 400, { keys: KEY.right });
    expect(thrown(events)).toHaveLength(1);
    expect(s.slugs[0].mode).toBe('stand');
    const arm = s.objs[0].arm;
    expect(arm).toBeGreaterThan(0);
    run(s, 100);
    expect(s.objs[0].arm).toBe(arm);
    stand(s, 0, 700, FLOOR);
    run(s, arm);
    expect(s.objs[0].arm).toBe(0);
  });

  it('bounces a grenade far higher than the ground does', () => {
    const peak = (pad: boolean) => {
      const s = padded();
      if (!pad) s.objs = [];
      advance(s, { keys: 0, act: { t: 'weapon', w: 'grenade' } });
      advance(s, { keys: 0, act: { t: 'fuse', n: 5 } });
      run(s, 3, { keys: KEY.fire });
      run(s, 2);
      expect(s.projs).toHaveLength(1);
      Object.assign(s.projs[0], { x: 800 * ONE, y: 340 * ONE, vx: 0, vy: 0 });
      const events: SlugEvent[] = [];
      let down = false;
      let top = FLOOR;
      for (let i = 0; i < 120; i++) {
        const before = s.projs[0].vy;
        events.push(...run(s, 1));
        const p = s.projs.find((q) => q.kind === 'grenade');
        if (!p) break;
        if (before > 0 && p.vy < 0) down = true;
        if (down) top = Math.min(top, px(p.y));
      }
      return { rise: FLOOR - top, springs: thrown(events).length };
    };
    const off = peak(false);
    const on = peak(true);
    expect(off.springs).toBe(0);
    expect(on.springs).toBe(1);
    expect(off.rise).toBeLessThan(40);
    expect(on.rise).toBeGreaterThan(80);
  });

  it('is knocked about by a blast and not destroyed', () => {
    const s = padded();
    explode(s, 815, FLOOR - 4, 50, 30, 0);
    expect(s.objs).toHaveLength(1);
    expect(s.objs[0].rest).toBe(false);
    run(s, 300);
    expect(s.objs.map((o) => o.kind)).toEqual(['spring']);
    expect(s.objs[0].rest).toBe(true);
  });
});

describe('the Fixtures option', SLOW, () => {
  /** A match's land, seats and loose objects as one number. */
  function digest(s: SlugsState): number {
    let h = 2166136261;
    for (let i = 0; i < s.terrain.length; i++) h = Math.imul(h ^ s.terrain[i], 16777619);
    for (const g of s.slugs) h = Math.imul(Math.imul(h ^ g.x, 16777619) ^ g.y, 16777619);
    for (const o of s.objs) h = Math.imul(Math.imul(h ^ o.x, 16777619) ^ o.y, 16777619);
    return h >>> 0;
  }

  const sameMatch = (a: SlugsState, b: SlugsState) => digest(a) === digest(b) && a.rng === b.rng && a.tick === b.tick;

  it.each([['classic', 'regular', 1], ['canyon', 'small', 3], ['spires', 'large', 4], ['archipelago', 'regular', 6]] as const)(
    'left out, or set to None, dresses %s %s seed %i with nothing, and Some changes that land',
    (map, field, seed) => {
      const s = newGame(seed, PEOPLE, 3, { map, field, mines: 4, barrels: 4 });
      expect(s.opts.fixtures).toBe('none');
      expect(s.terrain.includes(WOOD)).toBe(false);
      expect([s.bridges, s.cords, s.grip]).toEqual([[], [], null]);
      expect(s.objs.filter((o) => o.kind === 'spring')).toEqual([]);
      expect(sameMatch(newGame(seed, PEOPLE, 3, { map, field, mines: 4, barrels: 4, fixtures: 'none' }), s)).toBe(true);
      const dressed = newGame(seed, PEOPLE, 3, { map, field, mines: 4, barrels: 4, fixtures: 'lots' });
      expect(dressed.bridges.length + dressed.cords.length + dressed.objs.filter((o) => o.kind === 'spring').length).toBeGreaterThan(0);
      expect(digest(dressed)).not.toBe(digest(s));
    }
  );

  it('dresses the same land the same way for every client, and Lots lays more than Some', () => {
    const count = (s: SlugsState) => [s.bridges.length, s.cords.length, s.objs.filter((o) => o.kind === 'spring').length];
    const some = newGame(9, PEOPLE, 3, { map: 'canyon', fixtures: 'some', mines: 6, barrels: 6, crates: false });
    const again = newGame(9, PEOPLE, 3, { map: 'canyon', fixtures: 'some', mines: 6, barrels: 6, crates: false });
    expect(sameMatch(again, some)).toBe(true);
    expect([again.bridges, again.cords, again.objs]).toEqual([some.bridges, some.cords, some.objs]);
    expect(count(some).reduce((a, b) => a + b)).toBeGreaterThan(0);
    for (const [k, n] of count(some).entries()) expect(n).toBeLessThanOrEqual([2, 3, 2][k]);
    const lots = newGame(9, PEOPLE, 3, { map: 'canyon', fixtures: 'lots', mines: 6, barrels: 6, crates: false });
    for (const [k, n] of count(lots).entries()) expect(n).toBeLessThanOrEqual([4, 6, 5][k]);
    expect(count(lots).reduce((a, b) => a + b)).toBeGreaterThan(count(some).reduce((a, b) => a + b));
  });

  it('seats every slug on ground with room to stand, and lays no mine or barrel on a deck or at a cord', () => {
    let decks = 0;
    for (const [map, seed] of [['canyon', 11], ['spires', 12], ['archipelago', 13], ['rooftops', 14], ['classic', 15]] as const) {
      const s = newGame(seed, PEOPLE, 4, { map, fixtures: 'lots', mines: 12, barrels: 12, crates: false });
      const width = FIELD_W.regular;
      decks += s.bridges.length;
      for (const g of s.slugs) {
        expect(fits(s.terrain, px(g.x), px(g.y)), `${map} slug ${g.id}`).toBe(true);
        expect(fits(s.terrain, px(g.x), px(g.y) + 1), `${map} slug ${g.id}`).toBe(false);
      }
      for (const o of s.objs) {
        if (o.kind === 'spring') continue;
        for (let dx = -4; dx <= 4; dx++) for (let dy = 0; dy <= 16; dy++) expect(s.terrain[(px(o.y) + dy) * width + px(o.x) + dx], `${map} ${o.kind} at ${px(o.x)},${px(o.y)}`).not.toBe(WOOD);
        for (const c of s.cords) expect(Math.abs(px(o.x) - c.x) < 24 && px(o.y) > c.y - 30 && px(o.y) < c.y + c.len + 30, `${map} ${o.kind} by cord ${c.id}`).toBe(false);
      }
    }
    expect(decks).toBeGreaterThan(0);
  });

  it('is copied whole by cloneState, and a copy played the same way stays the same', () => {
    const s = world(step());
    s.bridges = layBridges(s.terrain, s.water, 1, 1);
    s.cords = hangCords(s.terrain, s.water, 1, 3, []);
    expect([s.bridges.length, s.cords.length]).toEqual([1, 1]);
    stand(s, 0, 760, 450);
    until(s, (q) => q.slugs[0].mode === 'climb', { keys: KEY.left }, 400);
    const copy = cloneState(s);
    expect(sameMatch(copy, s)).toBe(true);
    copy.bridges[0].x0 = 1;
    copy.cords[0].len = 1;
    copy.grip!.s = 1;
    expect([s.bridges[0].x0, s.cords[0].len, s.grip!.s]).toEqual([699, 166, 162 * ONE]);

    const twin = cloneState(s);
    for (const q of [s, twin]) {
      run(q, 50, { keys: KEY.up });
      run(q, 1, { keys: KEY.right });
      run(q, 100);
    }
    expect(sameMatch(twin, s)).toBe(true);
    expect({ ...twin, terrain: null }).toEqual({ ...s, terrain: null });
    expect(s.grip).toBeNull();
  });

  it('goes into a room and comes back out, and a room from before it has none', () => {
    expect(optionsOf(decodeSettings('')!, 7).fixtures).toBe('none');
    expect(optionsOf(decodeSettings('fixtures=1')!, 7).fixtures).toBe('some');
    expect(optionsOf(decodeSettings('fixtures=2')!, 7).fixtures).toBe('lots');
    expect(decodeSettings('fixtures=3')).toBeNull();
    expect(encodeSettings({ ...DEFAULT_SETTINGS, fixtures: 2 })).toBe('fixtures=2');
    const choices = choicesOf(DEFAULT_SETTINGS);
    expect(choices.options.fixtures).toBe('none');
    expect(settingsOf({ ...choices, options: { ...choices.options, fixtures: 'some' } }).fixtures).toBe(1);
  });
});

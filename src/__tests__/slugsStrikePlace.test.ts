import { describe, expect, it } from 'vitest';
import { FIELD_W, H, KEY, ONE, SLUG_HALF_H, SLUG_HALF_W, advance, cloneState, newGame, placeSpot, px, type SlugsState } from '../slugsGameLogic';
import { MAP_DESIGN_IDS } from '../slugsMaps';

const W = FIELD_W.regular;

const FLOOR = 400;
const people = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];

/** Flat land at FLOOR, with whatever `build` adds. */
function land(s: SlugsState, build: (t: Uint8Array) => void = () => {}): void {
  s.terrain.fill(0);
  s.terrain.fill(1, FLOOR * W, H * W);
  build(s.terrain);
  s.objs = [];
}

const block = (t: Uint8Array, x0: number, y0: number, x1: number, y1: number, cell = 1) => {
  for (let y = y0; y < y1; y++) t.fill(cell, y * W + x0, y * W + x1);
};

describe('an air strike', () => {
  const base = newGame(1, people, 2, { windScale: 0, weapons: 'all' });
  base.activeTeam = 0;
  base.active = 0;
  base.phase = 'turn';
  base.wind = 0;
  base.timeLeft = 99999;
  for (const g of base.slugs) g.x = 30 * ONE;

  const booms = (facing: 1 | -1, gravity: 'normal' | 'low', build?: (t: Uint8Array) => void) => {
    const s = cloneState(base);
    land(s, build);
    for (const g of s.slugs) Object.assign(g, { x: 30 * ONE, y: (FLOOR - SLUG_HALF_H) * ONE, mode: 'stand' });
    s.boost = gravity === 'low' ? 8 : 0;
    s.slugs[0].facing = facing;
    s.weapon = 'airstrike';
    const at: { x: number; y: number }[] = [];
    advance(s, { keys: 0, act: { t: 'target', x: 900, y: FLOOR - 2 } });
    for (let i = 0; i < 400; i++) {
      advance(s, { keys: 0 });
      for (const e of s.events) if (e.k === 'boom') at.push({ x: e.x, y: e.y });
    }
    return at;
  };

  for (const facing of [1, -1] as const) {
    it(`facing ${facing} comes down in a row on the point picked, in either gravity`, () => {
      for (const gravity of ['normal', 'low'] as const) {
        const at = booms(facing, gravity);
        expect(at.length).toBeGreaterThanOrEqual(5);
        const mid = at.slice(0, 5).map((b) => b.x).sort((a, b) => a - b)[2];
        expect(Math.abs(mid - 900), gravity).toBeLessThanOrEqual(30);
      }
    });

    it(`facing ${facing} reaches the floor of a cavern that is roofed at the top of the map`, () => {
      const at = booms(facing, 'normal', (t) => block(t, 0, 0, W, 40));
      expect(at.some((b) => b.y > FLOOR - 40 && Math.abs(b.x - 900) < 60)).toBe(true);
    });
  }
});

describe('a slug placed by a click', () => {
  const placing = (build?: (t: Uint8Array) => void) => {
    const s = newGame(5, people, 2, { placing: 'players' });
    land(s, build);
    return s;
  };

  it('stands on the ground straight below the exact point clicked', () => {
    const s = placing();
    for (const x of [300, 301, 640, 987]) {
      expect(placeSpot(s, x, 200)).toEqual({ x, y: FLOOR - SLUG_HALF_H });
    }
  });

  it('goes into a cave with the roof over it, not onto the roof', () => {
    const s = placing((t) => {
      block(t, 800, 250, 1000, FLOOR);
      block(t, 830, 350, 970, FLOOR, 0);
    });
    expect(placeSpot(s, 900, 370)).toEqual({ x: 900, y: FLOOR - SLUG_HALF_H });
    expect(placeSpot(s, 900, 200)).toEqual({ x: 900, y: 250 - SLUG_HALF_H });
  });

  it('is moved out of a wall to the room beside it, but refused deep in rock', () => {
    const s = placing((t) => block(t, 800, 250, 1000, FLOOR));
    expect(placeSpot(s, 806, 380)).toEqual({ x: 799 - SLUG_HALF_W, y: FLOOR - SLUG_HALF_H });
    expect(placeSpot(s, 900, 340)).toBeNull();
  });

  it('keeps the column clicked when it has room, though there is nearer room beside it', () => {
    const s = placing((t) => block(t, 800, 360, 1000, FLOOR));
    expect(placeSpot(s, 806, 370)).toEqual({ x: 806, y: 360 - SLUG_HALF_H });
  });

  it('is refused over water', () => {
    const s = placing((t) => block(t, 600, FLOOR, 700, H, 0));
    expect(placeSpot(s, 650, 380)).toBeNull();
  });
});

describe('mines and barrels', () => {
  it('are laid clear of the slugs and of each other on every map', () => {
    let laid = 0;
    for (const map of MAP_DESIGN_IDS) {
      const s = newGame(4, people, 4, { map, mines: 8, barrels: 6 });
      for (const [i, o] of s.objs.entries()) {
        for (const g of s.slugs) expect(Math.abs(px(g.x) - px(o.x)) + Math.abs(px(g.y) - px(o.y)), map).toBeGreaterThanOrEqual(o.kind === 'mine' ? 60 : 36);
        for (const p of s.objs.slice(0, i)) expect(Math.abs(px(p.x) - px(o.x)) + Math.abs(px(p.y) - px(o.y)), map).toBeGreaterThanOrEqual(26);
      }
      laid += s.objs.length;
    }
    expect(laid).toBeGreaterThan(MAP_DESIGN_IDS.length * 8);
  }, 60_000);

  it('are left out rather than laid on top of each other where the land is crowded', () => {
    const teams = ['A', 'B', 'C', 'D'].map((name) => ({ name, control: 'human' as const }));
    const s = newGame(1, teams, 4, { map: 'classic', mines: 20, barrels: 12 });
    const gaps = s.objs.flatMap((o, i) => s.objs.slice(0, i).map((p) => Math.abs(px(p.x) - px(o.x)) + Math.abs(px(p.y) - px(o.y))));
    expect(s.objs.length).toBeGreaterThanOrEqual(10);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(28);
  });

  it('a mine dropped lands a step ahead, not under the slug', () => {
    for (const facing of [1, -1] as const) {
      const s = newGame(1, people, 2, { weapons: 'all', windScale: 0 });
      land(s);
      for (const [i, g] of s.slugs.entries()) Object.assign(g, { x: (600 + i * 200) * ONE, y: (FLOOR - SLUG_HALF_H) * ONE, mode: 'stand' });
      Object.assign(s, { activeTeam: 0, active: 0, phase: 'turn', timeLeft: 99999, weapon: 'mine' });
      s.slugs[0].facing = facing;
      for (let i = 0; i < 4 && !s.objs.length; i++) advance(s, { keys: KEY.fire });
      expect(s.objs).toHaveLength(1);
      expect((px(s.objs[0].x) - 600) * facing).toBeGreaterThanOrEqual(8);
    }
  });
});

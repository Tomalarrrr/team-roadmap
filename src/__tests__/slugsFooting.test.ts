import { describe, expect, it } from 'vitest';
import { FIELD_W, BED_TOP, H, ONE, STEEL, advance, carve, explode, newGame, SLUG_HALF_H, type SlugsState } from '../slugsGameLogic';

const W = FIELD_W.regular;

/** Flat land from row `top` down, slug 0 standing on it at x 600 and the rest far off. */
function flat(top: number): SlugsState {
  const s = newGame(1, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 1, { windScale: 0 });
  s.terrain.fill(0);
  s.terrain.fill(1, top * W);
  s.objs = [];
  s.projs = [];
  s.zips = [];
  for (const [id, x] of [[0, 600], [1, 1700]] as const) {
    Object.assign(s.slugs[id], { x: x * ONE, y: (top - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', blown: false, build: 'regular' });
  }
  return s;
}
const at = (s: SlugsState, x: number, y: number) => s.terrain[y * W + x];

describe('the seabed', () => {
  it('is left by a blast that takes the land down to it', () => {
    const s = flat(560);
    explode(s, 1000, BED_TOP, 45, 40, 0);
    expect(at(s, 1000, BED_TOP - 1)).toBe(0);
    expect(at(s, 1000, BED_TOP)).toBe(1);
    expect(at(s, 1000, BED_TOP + 20)).toBe(1);
  });

  it('gives up a girder, but not steel', () => {
    const s = flat(BED_TOP);
    s.terrain[(BED_TOP + 5) * W + 1000] = 2;
    s.terrain[(BED_TOP + 5) * W + 1001] = STEEL;
    explode(s, 1000, BED_TOP + 5, 45, 40, 0);
    expect(at(s, 1000, BED_TOP + 5)).toBe(0);
    expect(at(s, 1001, BED_TOP + 5)).toBe(STEEL);
  });

  it('is not turned into girder by one laid over it', () => {
    const s = flat(BED_TOP + 2);
    Object.assign(s, { phase: 'turn', activeTeam: 0, active: 0, weapon: 'girder', girderRot: 2 });
    s.teams[0].ammo.girder = 1;
    for (let i = 0; i < 2; i++) advance(s, { keys: 0, ...(i === 0 && { act: { t: 'target' as const, x: 680, y: BED_TOP } }) });
    let girder = 0;
    let bed = 0;
    for (let y = BED_TOP - 60; y < BED_TOP + 60; y++) {
      if (at(s, 680, y) === 2) girder++;
      if (y >= BED_TOP + 2 && at(s, 680, y) === 1) bed++;
    }
    expect(girder).toBeGreaterThan(0);
    expect(bed).toBe(58);
  });

  it('can still be hollowed while a map is being made', () => {
    const t = new Uint8Array(W * H).fill(1);
    carve(t, 1000, BED_TOP + 10, 8, false);
    expect(t[(BED_TOP + 10) * W + 1000]).toBe(0);
  });

  it('stops a drill on it, leaving the slug on top', () => {
    const s = flat(540);
    Object.assign(s, { phase: 'turn', activeTeam: 0, active: 0 });
    s.using = { w: 'drill', t: 0, left: 400, hit: [] } as unknown as SlugsState['using'];
    for (let i = 0; i < 300 && s.using; i++) advance(s, { keys: 0 });
    expect(s.using).toBeNull();
    const feet = Math.trunc(s.slugs[0].y / ONE) + SLUG_HALF_H;
    expect(feet).toBeLessThanOrEqual(BED_TOP);
    expect(feet).toBeGreaterThan(BED_TOP - 8);
    expect(at(s, 600, BED_TOP)).toBe(1);
  });

  it('sets a borer off where it meets it', () => {
    const s = flat(540);
    const b = { kind: 'borer', x: 1000 * ONE, y: 560 * ONE, vx: 0, vy: 2 * ONE, dig: 45, fuse: -1, damage: 45, crater: 40, bias: 0, stuck: null, id: 999, owner: 0, age: 50 };
    s.projs = [b as unknown as SlugsState['projs'][number]];
    let boom: number | null = null;
    for (let i = 0; i < 60 && boom === null; i++) {
      advance(s, { keys: 0 });
      for (const e of s.events) if (e.k === 'boom') boom = e.y;
    }
    expect(boom).toBe(BED_TOP);
  });
});

describe('foot grip', () => {
  // One world put back between blasts: a new game for each of some 120 takes longer than a test may.
  const s = flat(400);
  const start = { ...s.slugs[0] };
  const hit = (mode: 'stand' | 'slide' | 'air', damage: number, x: number) => {
    s.terrain.fill(1, 400 * W);
    s.slugs[0] = { ...start, mode };
    explode(s, x, 400, damage, 40, 0);
    return s.slugs[0];
  };
  const speed = (v: { vx: number; vy: number }) => Math.hypot(v.vx, v.vy);

  it('holds a slug through a light push, which still hurts it', () => {
    const slug = hit('stand', 10, 620);
    expect(slug.mode).toBe('stand');
    expect(speed(slug)).toBe(0);
    expect(slug.hp).toBeLessThan(100);
  });

  it('gives a slug in the air the whole of the same push', () => {
    const slug = hit('air', 10, 620);
    expect(speed(slug)).toBeGreaterThan(0);
  });

  for (const mode of ['stand', 'slide'] as const) {
    it(`lets go of one in '${mode}' past a push of 2 px a tick, and throws it whole`, () => {
      const push = (damage: number) => hit('air', damage, 612);
      const held = Array.from({ length: 60 }, (_, d) => d + 1).filter((d) => hit(mode, d, 612).mode === mode);
      const last = held[held.length - 1];
      expect(held).toEqual(Array.from({ length: last }, (_, d) => d + 1));
      // unitTo rounds its distance to whole px, so a direction's length is a few percent off one.
      expect(Math.abs(speed(push(last)) - 2 * ONE)).toBeLessThan(ONE / 4);
      expect(speed(hit(mode, 60, 612))).toBeGreaterThan(0.97 * speed(push(60)));
    });
  }
});

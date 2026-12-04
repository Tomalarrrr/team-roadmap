import { describe, expect, it, vi } from 'vitest';
import {
  FIELD_W,
  HAIL_GAP, HAIL_STONES, HAIL_STRAY, H, KEY, ONE, PUFF_REACH, SALT_LOSS, SALT_REACH, SLUG_HALF_H, WEAPON,
  advance, cloneState, explode, newGame, newPlan, px, type Act, type Proj, type SlugEvent, type SlugsState, type WeaponId,
} from '../slugsGameLogic';

const W = FIELD_W.regular;

// jsdom has no 2D canvas for the weapon icons the module draws on load.
vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  iconOf: () => '',
}));

const { hudOf } = await import('../components/slugs/SlugsGame');
const { tallyEvents } = await import('../components/slugs/slugsTally');

const FLOOR = 400;

/** Flat land, slug 0 of team A at x 300 on its turn with every weapon, the other three far off. */
const base = (() => {
  const s = newGame(1, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 2, { windScale: 0, weapons: 'all', mines: 0, barrels: 1, crates: false });
  s.terrain.fill(0);
  s.terrain.fill(1, FLOOR * W, H * W);
  s.activeTeam = 0;
  s.active = 0;
  s.phase = 'turn';
  s.wind = 0;
  s.timeLeft = 99999;
  for (const [id, x] of [300, 60, 1500, 1700].entries()) stand(s, id, x);
  return s;
})();

const laid = base.objs.find((o) => o.kind === 'barrel')!;
const mate = base.teams[0].slugs[1];
const foes = base.teams[1].slugs;

const world = () => ({ ...cloneState(base), objs: [] as SlugsState['objs'] });

function stand(s: SlugsState, id: number, x: number, foot = FLOOR): void {
  Object.assign(s.slugs[id], { x: x * ONE, y: (foot - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', blown: false });
}

function run(s: SlugsState, n: number, keys = 0): SlugEvent[] {
  const events: SlugEvent[] = [];
  for (let i = 0; i < n; i++) {
    advance(s, { keys });
    events.push(...s.events);
  }
  return events;
}

function until(s: SlugsState, done: () => boolean, most = 2000): SlugEvent[] {
  const events: SlugEvent[] = [];
  for (let i = 0; i < most && !done(); i++) events.push(...run(s, 1));
  expect(done()).toBe(true);
  return events;
}

const act = (s: SlugsState, a: Act) => {
  advance(s, { keys: 0, act: a });
  return [...s.events];
};

/** Weapon `w` out, pointed at `aim`, charged for `power` ticks and let go. */
function loose(s: SlugsState, w: WeaponId, aim: number, power: number): Proj {
  Object.assign(s.slugs[0], { facing: 1, aim });
  act(s, { t: 'weapon', w });
  run(s, power, KEY.fire);
  for (let i = 0; i < 3 && !s.projs.length; i++) run(s, 1);
  expect(s.projs.length).toBe(1);
  return s.projs[0];
}

const ofKind = <K extends SlugEvent['k']>(events: SlugEvent[], k: K) => events.filter((e): e is Extract<SlugEvent, { k: K }> => e.k === k);
/** How far each burst that hurts no one reached. */
const reaches = (events: SlugEvent[], k: 'puff' | 'salt') => events.flatMap((e) => ((e.k === 'puff' || e.k === 'salt') && e.k === k ? [e.r] : []));
const foot = (s: SlugsState, id: number) => px(s.slugs[id].y) + SLUG_HALF_H;

describe('a sticky grenade', () => {
  /** One in the air over (x, y), about to drop. */
  function dropped(s: SlugsState, x: number, y: number): Proj {
    const p = { ...loose(world(), 'sticky', 45, 20), id: s.nextId++, x: x * ONE, y: y * ONE, vx: 0, vy: 0, fuse: 400, free: true };
    s.projs.push(p);
    return p;
  }

  it('holds where it meets the land, and goes off when its fuse is out', () => {
    const s = world();
    act(s, { t: 'fuse', n: 4 });
    const p = loose(s, 'sticky', 45, 25);
    until(s, () => p.stuck !== null, 200);
    expect(p.stuck).toBe('land');
    const at = [p.x, p.y];
    run(s, 20);
    expect([p.x, p.y]).toEqual(at);
    const booms = ofKind(until(s, () => s.projs.length === 0, 400), 'boom');
    expect(booms.map((b) => [b.x, b.y])).toEqual([at.map(px)]);
  });

  it('holds on a wall and a ceiling, where a grenade would drop', () => {
    for (const [vx, vy] of [[8, 0], [0, -8]]) {
      const s = world();
      for (let y = 200; y < 260; y++) s.terrain.fill(1, y * W + (vx ? 860 : 780), y * W + 900);
      const p = dropped(s, 800, vx ? 230 : 290);
      Object.assign(p, { vx: vx * ONE, vy: vy * ONE });
      until(s, () => p.stuck !== null, 60);
      const y = p.y;
      run(s, 60);
      expect([p.stuck, p.y]).toEqual(['land', y]);
    }
  });

  it('drops when the land it held to is dug away, and holds again below', () => {
    const s = world();
    for (let y = 300; y < 310; y++) s.terrain.fill(1, y * W + 780, y * W + 820);
    const p = dropped(s, 800, 280);
    until(s, () => p.stuck !== null, 60);
    expect(px(p.y)).toBeLessThan(301);
    for (let y = 300; y < 310; y++) s.terrain.fill(0, y * W + 780, y * W + 820);
    run(s, 1);
    expect(p.stuck).toBeNull();
    until(s, () => p.stuck !== null, 100);
    expect(px(p.y)).toBeGreaterThan(390);
  });

  it('goes with the slug it is on, and goes off on it', () => {
    const s = world();
    const foe = s.slugs[foes[0]];
    stand(s, foe.id, 800);
    const p = dropped(s, 802, 360);
    until(s, () => p.stuck !== null, 100);
    expect([p.stuck, p.on]).toEqual(['slug', foe.id]);
    const off = [px(p.x) - px(foe.x), px(p.y) - px(foe.y)];
    Object.assign(foe, { vx: 3 * ONE, vy: -4 * ONE, mode: 'air', blown: true });
    run(s, 20);
    expect(px(foe.x)).toBeGreaterThan(820);
    expect([px(p.x) - px(foe.x), px(p.y) - px(foe.y)]).toEqual(off);
    p.fuse = 1;
    const hit = ofKind(until(s, () => s.projs.length === 0, 10), 'hurt').filter((e) => e.id === foe.id);
    expect(hit[0].dmg).toBeGreaterThan(35);
  });

  it('holds to a barrel, and drops when the barrel is gone', () => {
    const s = world();
    s.objs.push({ ...laid, id: s.nextId++, x: 800 * ONE, y: (FLOOR - 8) * ONE });
    const p = dropped(s, 800, 340);
    until(s, () => p.stuck !== null, 100);
    expect([p.stuck, p.on]).toEqual(['obj', s.objs[0].id]);
    s.objs = [];
    until(s, () => p.stuck === 'land', 100);
  });

  it('is not shaken off by a blast, which throws one still loose', () => {
    const s = world();
    const held = dropped(s, 800, 390);
    until(s, () => held.stuck !== null, 60);
    const free = dropped(s, 800, 360);
    // Off the land, so that the ground it holds to is still there.
    explode(s, 800, 350, 45, 44, 0);
    expect([held.vx, held.vy]).toEqual([0, 0]);
    expect(free.vy).toBeGreaterThan(0);
  });

  it('shows no bounce setting, which it has no use for', () => {
    const s = world();
    for (const [w, want] of [['sticky', null], ['grenade', 'low']] as const) {
      act(s, { t: 'weapon', w });
      expect(hudOf(s, [0]).bounce, w).toBe(want);
    }
  });
});

describe('a puffball', () => {
  it('throws every slug within its reach, less the further off, and hurts none', () => {
    const thrown = (gap: number) => {
      const s = world();
      const foe = s.slugs[foes[0]];
      stand(s, foe.id, 800);
      const p = { ...loose(world(), 'puffball', 45, 20), id: s.nextId++, x: (800 - gap) * ONE, y: (FLOOR - 6) * ONE, vx: 0, vy: 8 * ONE };
      s.projs.push(p);
      const events = run(s, 2);
      expect(reaches(events, 'puff')).toEqual([PUFF_REACH]);
      expect(ofKind(events, 'boom')).toEqual([]);
      expect(ofKind(events, 'hurt')).toEqual([]);
      expect(foe.hp).toBe(s.opts.startHp);
      return foe.mode === 'stand' ? 0 : Math.hypot(foe.vx, foe.vy) / ONE;
    };
    const [near, mid, far] = [thrown(10), thrown(50), thrown(85)];
    expect(near).toBeGreaterThan(7);
    expect(mid).toBeGreaterThan(far);
    expect(near).toBeGreaterThan(mid);
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(near / 3);
    expect(thrown(PUFF_REACH + 8)).toBe(0);
  });

  it('leaves the land as it was', () => {
    const s = world();
    const land = s.terrain.slice();
    loose(s, 'puffball', 45, 20);
    const events = until(s, () => s.projs.length === 0, 400);
    expect(reaches(events, 'puff').length).toBe(1);
    expect(s.terrain.findIndex((v, i) => v !== land[i])).toBe(-1);
  });

  it('blows a loose grenade away but not a sticky one holding on', () => {
    for (const [stuck, moved] of [[null, true], ['land', false]] as const) {
      const s = world();
      const g = { ...loose(world(), stuck ? 'sticky' : 'grenade', 45, 20), id: s.nextId++, x: 820 * ONE, y: (FLOOR - 2) * ONE, vx: 0, vy: 0, fuse: 400, stuck, rest: true };
      const ball = { ...loose(world(), 'puffball', 45, 20), id: s.nextId++, x: 800 * ONE, y: (FLOOR - 6) * ONE, vx: 0, vy: 8 * ONE };
      s.projs.push(ball, g);
      run(s, 1);
      expect(g.vx > 0, String(stuck)).toBe(moved);
    }
  });
});

describe('salt', () => {
  it('salts the slugs within its reach and no other, and takes nothing at once', () => {
    const s = world();
    const [near, off] = foes;
    stand(s, near, 800 + SALT_REACH - 4);
    stand(s, off, 800 + SALT_REACH + 12);
    s.projs.push({ ...loose(world(), 'salt', 45, 20), id: s.nextId++, x: 800 * ONE, y: (FLOOR - 6) * ONE, vx: 0, vy: 8 * ONE });
    const events = run(s, 2);
    expect(reaches(events, 'salt')).toEqual([SALT_REACH]);
    expect([s.slugs[near].salted, s.slugs[off].salted]).toEqual([true, false]);
    expect(s.slugs[near].hp).toBe(s.opts.startHp);
  });

  /** Play the turn out with nothing done. */
  const endTurn = (s: SlugsState) => {
    act(s, { t: 'skip' });
    const team = s.activeTeam;
    return until(s, () => s.activeTeam !== team, 2000);
  };

  it('costs a salted slug 5 after every turn, down to 1 and no further', () => {
    const s = world();
    const foe = s.slugs[foes[0]];
    Object.assign(foe, { salted: true, hp: 12, shown: 12 });
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      endTurn(s);
      seen.push(foe.hp);
      expect(foe.shown).toBe(foe.hp);
    }
    expect(seen).toEqual([12 - SALT_LOSS, 2, 1, 1]);
    expect(foe.alive).toBe(true);
    expect(s.slugs[foes[1]].hp).toBe(s.opts.startHp);
  });

  it('is credited to neither team on the end card, as a shot is', () => {
    const s = world();
    s.slugs[foes[0]].salted = true;
    const tally = { shots: [0, 0], dealt: [0, 0], whole: true, playing: 0 };
    act(s, { t: 'skip' });
    let lost = 0;
    for (let i = 0; i < 2000 && s.activeTeam === 0; i++) {
      advance(s, { keys: 0 });
      lost += ofKind(s.events, 'hurt').length;
      tallyEvents(tally, s);
    }
    expect(lost).toBe(1);
    expect(tally.dealt).toEqual([0, 0]);
    s.events = [{ k: 'hurt', id: foes[0], dmg: 7 }];
    tally.playing = 0;
    tallyEvents(tally, s);
    expect(tally.dealt).toEqual([7, 0]);
  });

  it('is washed off by a health crate', () => {
    for (const [gift, salted] of [['health', false], ['grenade', true]] as const) {
      const s = world();
      s.slugs[0].salted = true;
      s.objs.push({ ...laid, id: s.nextId++, kind: 'crate', gift, x: 300 * ONE, y: (FLOOR - 8) * ONE });
      expect(ofKind(run(s, 2), 'gift').map((e) => e.what)).toEqual([gift]);
      expect(s.slugs[0].salted).toBe(salted);
    }
  });
});

describe('a hailstorm', () => {
  const storm = (seed: number) => {
    const s = world();
    s.rng = seed;
    act(s, { t: 'weapon', w: 'hail' });
    act(s, { t: 'target', x: 900, y: FLOOR });
    for (let i = 0; i < 3 && !s.projs.length; i++) run(s, 1);
    return s;
  };

  it('is ten stones, each a step from the next and no more than a stray off its place', () => {
    for (const seed of [1, 2, 3, 99]) {
      const s = storm(seed);
      const xs = s.projs.map((p) => px(p.x)).sort((a, b) => a - b);
      expect(xs.length).toBe(HAIL_STONES);
      for (const [i, x] of xs.entries()) expect(Math.abs(x - (900 + (i - (HAIL_STONES - 1) / 2) * HAIL_GAP))).toBeLessThanOrEqual(HAIL_STRAY);
    }
  });

  it('comes down one stone after another, not all at once nor from left to right', () => {
    const s = storm(5);
    const order = [...s.projs].sort((a, b) => b.y - a.y).map((p) => px(p.x));
    expect(order).not.toEqual([...order].sort((a, b) => a - b));
    expect(new Set(s.projs.map((p) => p.y)).size).toBe(HAIL_STONES);
    const ticks = new Set<number>();
    for (let i = 0; i < 400 && s.projs.length; i++) for (const e of run(s, 1)) if (e.k === 'boom') ticks.add(i);
    expect(ticks.size).toBeGreaterThanOrEqual(6);
  });

  it('hurts a slug under it and leaves one past its edge', () => {
    const s = storm(7);
    const half = ((HAIL_STONES - 1) * HAIL_GAP) / 2 + HAIL_STRAY;
    stand(s, foes[0], 900);
    stand(s, foes[1], 900 + half + WEAPON.hail.crater + 10);
    const hit = ofKind(until(s, () => s.projs.length === 0, 400), 'hurt');
    expect(hit.some((e) => e.id === foes[0])).toBe(true);
    expect(hit.some((e) => e.id === foes[1])).toBe(false);
  });

  it('comes from under the roof of a closed cavern', () => {
    const s = world();
    s.terrain.fill(1, 0, 100 * W);
    act(s, { t: 'weapon', w: 'hail' });
    act(s, { t: 'target', x: 900, y: FLOOR });
    for (let i = 0; i < 3 && !s.projs.length; i++) run(s, 1);
    const booms = ofKind(until(s, () => s.projs.length === 0, 600), 'boom');
    expect(booms.length).toBe(HAIL_STONES);
    for (const b of booms) expect(b.y).toBeGreaterThan(FLOOR - 20);
  });
});

describe('the computer', () => {
  /** A computer's turn with only `w` to fire and an enemy at `foeAt`: what it did. */
  function plays(w: WeaponId, foeAt: number, meAt: number, edge?: number, salted = false) {
    const s = world();
    s.teams[0].control = 5;
    s.timeLeft = 2400;
    for (const id of Object.keys(s.teams[0].ammo) as WeaponId[]) s.teams[0].ammo[id] = id === w ? 1 : 0;
    stand(s, 0, meAt);
    stand(s, mate, 40);
    stand(s, foes[0], foeAt);
    s.slugs[foes[0]].salted = salted;
    // A sheer edge the far side of the enemy, down to the water.
    if (edge !== undefined) for (let y = FLOOR; y < H; y++) s.terrain.fill(0, y * W + edge, y * W + W);
    // The other enemy is by the map's edge, where a puffball would drop it.
    s.slugs[foes[1]].alive = false;
    s.plan = newPlan();
    let fired: WeaponId | null = null;
    for (let i = 0; i < 4000 && s.activeTeam === 0 && s.phase !== 'over'; i++) {
      for (const e of run(s, 1)) if (e.k === 'fire') fired = e.w;
    }
    return { fired, foe: s.slugs[foes[0]] };
  }

  it('throws a sticky grenade at an enemy and hurts it', () => {
    const { fired, foe } = plays('sticky', 480, 300);
    expect(fired).toBe('sticky');
    expect(foe.hp).toBeLessThan(100);
  }, 60_000);

  it('salts an enemy', () => {
    const { fired, foe } = plays('salt', 480, 300);
    expect([fired, foe.salted]).toEqual(['salt', true]);
  }, 60_000);

  it('does not salt one that is salted already', () => {
    expect(plays('salt', 480, 300, undefined, true).fired).toBeNull();
  }, 60_000);

  it('hails on an enemy', () => {
    const { fired, foe } = plays('hail', 480, 300);
    expect(fired).toBe('hail');
    expect(foe.hp).toBeLessThan(100);
  }, 60_000);

  it('puffs an enemy off an edge, and does not waste one on an enemy it cannot drop', () => {
    const over = plays('puffball', 480, 300, 490);
    expect([over.fired, over.foe.alive]).toEqual(['puffball', false]);
    expect(plays('puffball', 480, 300).fired).toBeNull();
  }, 60_000);
});

describe('every new weapon', () => {
  it.each(['sticky', 'puffball', 'salt', 'hail'] as const)('%s is in the full kit and not the classic one', (w) => {
    const people = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];
    expect(newGame(1, people, 1, { weapons: 'all' }).teams[0].ammo[w]).toBe(WEAPON[w].ammo);
    expect(newGame(1, people, 1, { weapons: 'classic' }).teams[0].ammo[w]).toBe(0);
    expect(foot(base, 0)).toBe(FLOOR);
  });
});

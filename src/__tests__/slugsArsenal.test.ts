import { describe, expect, it } from 'vitest';
import {
  BATH_REACH, CONKER_CRACKS, FIELD_W, GEYSER_HALF, GEYSER_HIGH, GEYSER_RUMBLE, GEYSER_SPOUT, H, HARPOON_REACH, KEY, MARBLE_BOUNCES, MUD_REACH,
  ONE, PLUG_REACH, SKIM_MOST, SLUG_HALF_H, WEAPON, WEAPON_GIFTS,
  advance, cloneState, fits, newGame, px, solidAt, type Act, type Proj, type SlugEvent, type SlugsState, type WeaponId,
} from '../slugsGameLogic';

const W = FIELD_W.regular;
const FLOOR = 400;

/** Flat land, slug 0 of team A at x 300 on its turn with every weapon, its mate at 60, the foes far off at 1500 and 1700. */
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

const barrel = base.objs.find((o) => o.kind === 'barrel')!;
const foes = base.teams[1].slugs;

const world = () => ({ ...cloneState(base), objs: [] as SlugsState['objs'] });

function stand(s: SlugsState, id: number, x: number, foot = FLOOR): void {
  Object.assign(s.slugs[id], { x: x * ONE, y: (foot - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', blown: false });
}

function run(s: SlugsState, n: number, keys = 0): SlugEvent[] {
  const events: SlugEvent[] = [];
  for (let i = 0; i < n; i++) {
    advance(s, { keys });
    for (const g of s.slugs) if (g.alive && !fits(s.terrain, px(g.x), px(g.y))) throw new Error(`slug ${g.id} inside land at tick ${s.tick}`);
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

/** Weapon `w` out, pointed at `aim`, charged for `power` ticks (or pressed, for a gun) and let go. */
function loose(s: SlugsState, w: WeaponId, aim: number, power: number, facing: 1 | -1 = 1): Proj {
  Object.assign(s.slugs[0], { facing, aim });
  act(s, { t: 'weapon', w });
  run(s, WEAPON[w].use === 'charge' ? power : 1, KEY.fire);
  for (let i = 0; i < 3 && !s.projs.length; i++) run(s, 1);
  expect(s.projs.length).toBe(1);
  return s.projs[0];
}

/** One of `kind` placed in `s` at (x, y), still, as though just arrived there. */
function placed(s: SlugsState, w: WeaponId, x: number, y: number, v: Partial<Proj> = {}): Proj {
  const p = { ...loose(world(), w, 45, 20), id: s.nextId++, x: x * ONE, y: y * ONE, vx: 0, vy: 0, free: true, ...v };
  s.projs.push(p);
  return p;
}

const ofKind = <K extends SlugEvent['k']>(events: SlugEvent[], k: K) => events.filter((e): e is Extract<SlugEvent, { k: K }> => e.k === k);
const foot = (s: SlugsState, id: number) => px(s.slugs[id].y) + SLUG_HALF_H;

describe('a conker', () => {
  it('cracks at its first two landings, then its four last pieces burst: seven small blasts in all', () => {
    const s = world();
    placed(s, 'conker', 800, 380, { vy: 4 * ONE });
    const events = until(s, () => s.projs.length === 0, 1500);
    const booms = ofKind(events, 'boom');
    expect(booms.map((b) => b.src)).toEqual(['conker', 'conkerhalf', 'conkerhalf', 'conkerhalf', 'conkerhalf', 'conkerhalf', 'conkerhalf']);
    expect(booms.every((b) => b.r === WEAPON.conker.crater)).toBe(true);
    expect(booms[0].x).toBe(800);
    // The halves go one each way from every crack, so the pieces land either side of the first.
    expect(booms.some((b) => b.x < 790)).toBe(true);
    expect(booms.some((b) => b.x > 810)).toBe(true);
  });

  it('splits into two pieces a crack, and a last piece into none', () => {
    const s = world();
    placed(s, 'conker', 800, 390, { vy: 4 * ONE });
    run(s, 3);
    expect(s.projs.map((p) => [p.kind, p.hops])).toEqual([['conkerhalf', 1], ['conkerhalf', 1]]);
    expect(Math.sign(s.projs[0].vx) * Math.sign(s.projs[1].vx)).toBe(-1);
    const t = world();
    placed(t, 'conker', 800, 390, { kind: 'conkerhalf', hops: CONKER_CRACKS, vy: 4 * ONE });
    const events = run(t, 3);
    expect(ofKind(events, 'boom').length).toBe(1);
    expect(t.projs).toEqual([]);
  });
});

describe('a plughole', () => {
  it('drags slugs within its reach towards it, three gulps, then bursts', () => {
    const s = world();
    const [near, off] = foes;
    stand(s, near, 900);
    stand(s, off, 800 + PLUG_REACH + 40);
    placed(s, 'plughole', 800, FLOOR - 4, { vy: 2 * ONE });
    const events = until(s, () => ofKind(s.events, 'boom').length > 0, 400);
    // Where the burst finds it, before the burst throws it back out.
    const atBurst = px(s.slugs[near].x);
    events.push(...until(s, () => s.projs.length === 0 && s.slugs.every((g) => g.mode === 'stand'), 400));
    expect(ofKind(events, 'gulp').map((e) => [e.x, e.r])).toEqual([[800, PLUG_REACH], [800, PLUG_REACH], [800, PLUG_REACH]]);
    const booms = ofKind(events, 'boom');
    expect(booms.map((b) => [b.src, b.r])).toEqual([['plughole', WEAPON.plughole.crater]]);
    // From 100 px off, three half-way hops leave it in the burst.
    expect(Math.abs(atBurst - 800)).toBeLessThan(WEAPON.plughole.crater);
    expect(s.slugs[near].hp).toBeLessThan(s.opts.startHp - 10);
    expect(px(s.slugs[off].x)).toBe(800 + PLUG_REACH + 40);
    expect(s.slugs[off].hp).toBe(s.opts.startHp);
  });

  it('leaves a barrel where it stands, and drags a mine', () => {
    const s = world();
    s.objs.push({ ...barrel, id: s.nextId++, x: 880 * ONE, y: (FLOOR - 8) * ONE, rest: true });
    s.objs.push({ ...barrel, kind: 'mine', hp: 0, dud: true, id: s.nextId++, x: 700 * ONE, y: (FLOOR - 2) * ONE, rest: true });
    placed(s, 'plughole', 800, FLOOR - 4, { vy: 2 * ONE });
    until(s, () => ofKind(s.events, 'gulp').length > 0, 60);
    run(s, 30);
    expect(px(s.objs[0].x)).toBe(880);
    expect(px(s.objs[1].x)).toBeGreaterThan(720);
  });
});

describe('a geyser', () => {
  const spout = (s: SlugsState, x: number, y: number) => {
    act(s, { t: 'weapon', w: 'geyser' });
    return act(s, { t: 'target', x, y });
  };

  it('comes up on the land under the point, or on top of the land the point is in', () => {
    for (const y of [100, FLOOR + 30]) {
      const s = world();
      const events = spout(s, 800, y);
      expect(ofKind(events, 'geyser')).toEqual([{ k: 'geyser', x: 800, y: FLOOR - 1, spout: false }]);
    }
  });

  it('throws a slug over the vent high, does nothing to one beside it, and the fall does the damage', () => {
    const s = world();
    const [over, beside] = foes;
    stand(s, over, 805);
    stand(s, beside, 800 + GEYSER_HALF + 30);
    const events = spout(s, 800, FLOOR - 20);
    let top = FLOOR;
    events.push(...run(s, GEYSER_RUMBLE));
    expect(foot(s, over)).toBe(FLOOR);
    for (let i = 0; i < GEYSER_SPOUT + 120; i++) {
      events.push(...run(s, 1));
      top = Math.min(top, foot(s, over));
    }
    expect(FLOOR - top).toBeGreaterThan(GEYSER_HIGH);
    expect(foot(s, beside)).toBe(FLOOR);
    expect(s.slugs[beside].hp).toBe(s.opts.startHp);
    const hurt = ofKind(events, 'hurt').filter((e) => e.id === over);
    const falls = ofKind(events, 'fall').filter((e) => e.id === over);
    expect(falls.length).toBeGreaterThan(0);
    expect(hurt.map((e) => e.dmg)).toEqual(falls.map((e) => e.dmg));
    expect(hurt[0].dmg).toBeGreaterThan(10);
  });
});

describe('a mud pie', () => {
  it('leaves a round lump of new land where it lands, and leaves the land elsewhere', () => {
    const s = world();
    placed(s, 'mudpie', 800, 300, { vy: 4 * ONE });
    rockRow(s, 330, 760, 840);
    const was = s.terrain.slice();
    const events = until(s, () => s.projs.length === 0, 100);
    const mud = ofKind(events, 'mud');
    expect(mud.length).toBe(1);
    const { x, y } = mud[0];
    let added = 0;
    for (let i = 0; i < s.terrain.length; i++) {
      if (s.terrain[i] === was[i]) continue;
      added++;
      const dx = (i % W) - x;
      const dy = Math.floor(i / W) - y;
      expect(dx * dx + dy * dy).toBeLessThanOrEqual(MUD_REACH * MUD_REACH);
    }
    expect(added).toBeGreaterThan(400);
  });

  it('is built round a slug it lands on, which is left in a pocket of its own shape', () => {
    const s = world();
    const foe = foes[0];
    stand(s, foe, 800);
    placed(s, 'mudpie', 800, FLOOR - 30, { vy: 3 * ONE });
    until(s, () => s.projs.length === 0, 100);
    const g = s.slugs[foe];
    expect(fits(s.terrain, px(g.x), px(g.y))).toBe(true);
    // Land now lies close on either side of the body and over it.
    expect(solidAt(s.terrain, px(g.x) - 7, px(g.y))).toBe(true);
    expect(solidAt(s.terrain, px(g.x) + 7, px(g.y))).toBe(true);
    expect(solidAt(s.terrain, px(g.x), px(g.y) - SLUG_HALF_H - 3)).toBe(true);
    expect(s.slugs[foe].hp).toBe(s.opts.startHp);
  });
});

function rockRow(s: SlugsState, y: number, x0: number, x1: number): void {
  for (let r = y; r < y + 6; r++) s.terrain.fill(1, r * W + x0, r * W + x1);
}

describe('a boomerang', () => {
  it('loops back to its thrower, who catches it and keeps it', () => {
    const s = world();
    const before = s.teams[0].ammo.boomerang;
    loose(s, 'boomerang', 0, 30);
    expect(s.teams[0].ammo.boomerang).toBe(before - 1);
    const events = until(s, () => s.projs.length === 0, 300);
    expect(ofKind(events, 'catch').map((e) => e.id)).toEqual([0]);
    expect(s.teams[0].ammo.boomerang).toBe(before);
    expect(ofKind(events, 'hurt')).toEqual([]);
  });

  it('hits the first slug in its way for 30, throws it along its flight, and drops', () => {
    const s = world();
    const foe = foes[0];
    stand(s, foe, 330);
    const before = s.teams[0].ammo.boomerang;
    loose(s, 'boomerang', 0, 30);
    const events = until(s, () => s.projs.length === 0, 300);
    expect(ofKind(events, 'hurt').map((e) => [e.id, e.dmg])).toEqual([[foe, WEAPON.boomerang.damage]]);
    expect(ofKind(events, 'blow').map((e) => e.id)).toEqual([foe]);
    expect(ofKind(events, 'catch')).toEqual([]);
    expect(px(s.slugs[foe].x)).toBeGreaterThan(335);
    expect(s.teams[0].ammo.boomerang).toBe(before - 1);
  });
});

describe('a marble', () => {
  it('glances off the ground into a slug the straight line would miss', () => {
    const s = world();
    const foe = foes[0];
    stand(s, foe, 360);
    loose(s, 'marble', -20, 0);
    const events = until(s, () => s.projs.length === 0, 200);
    expect(ofKind(events, 'bounce').length).toBe(1);
    expect(ofKind(events, 'hurt').filter((e) => e.id === foe)[0].dmg).toBe(WEAPON.marble.damage);
  });

  it('comes straight back off a wall into whoever fired it', () => {
    const s = world();
    for (let y = 300; y < FLOOR; y++) s.terrain.fill(1, y * W + 420, y * W + 440);
    loose(s, 'marble', 0, 0);
    const events = until(s, () => s.projs.length === 0, 200);
    expect(ofKind(events, 'hurt').map((e) => e.id)).toEqual([0]);
  });

  it('breaks on its sixth meeting with the land', () => {
    const s = world();
    // A shaft it rattles up and down in: walls far enough apart that it never meets a slug.
    for (let y = 100; y < FLOOR; y++) {
      s.terrain.fill(1, y * W + 700, y * W + 704);
      s.terrain.fill(1, y * W + 760, y * W + 764);
    }
    s.terrain.fill(1, 96 * W + 700, 100 * W + 764);
    placed(s, 'marble', 730, 200, { vx: 3 * ONE, vy: 11 * ONE, hops: 0, age: 0 });
    const events = until(s, () => s.projs.length === 0, 400);
    expect(ofKind(events, 'bounce').length).toBe(MARBLE_BOUNCES + 1);
    expect(ofKind(events, 'boom')).toEqual([]);
  });
});

describe('a harpoon', () => {
  it.each(['regular', 'large', 'huge'] as const)('reels a %s slug in to the shooter\'s feet for 10', (build) => {
    const s = world();
    const foe = foes[0];
    s.slugs[foe].build = build;
    stand(s, foe, 450);
    Object.assign(s.slugs[0], { facing: 1, aim: 0 });
    const events = [...act(s, { t: 'weapon', w: 'harpoon' }), ...run(s, 1, KEY.fire)];
    events.push(...until(s, () => s.slugs.every((g) => g.mode === 'stand'), 300));
    expect(ofKind(events, 'harpoon').map((e) => e.on)).toEqual(['slug']);
    expect(ofKind(events, 'hurt').map((e) => [e.id, e.dmg])).toEqual([[foe, WEAPON.harpoon.damage]]);
    expect(Math.abs(px(s.slugs[foe].x) - 314)).toBeLessThan(24);
  });

  it('catches nothing past its reach', () => {
    const s = world();
    const foe = foes[0];
    stand(s, foe, 300 + HARPOON_REACH + 20);
    Object.assign(s.slugs[0], { facing: 1, aim: 0 });
    const events = [...act(s, { t: 'weapon', w: 'harpoon' }), ...run(s, 1, KEY.fire), ...run(s, 60)];
    expect(ofKind(events, 'harpoon').map((e) => e.on)).toEqual(['none']);
    expect(px(s.slugs[foe].x)).toBe(300 + HARPOON_REACH + 20);
    expect(px(s.slugs[0].x)).toBe(300);
  });

  it('caught on a cliff face, pulls the shooter up onto the top, unhurt', () => {
    const s = world();
    for (let y = 340; y < FLOOR; y++) s.terrain.fill(1, y * W + 500, y * W + 700);
    Object.assign(s.slugs[0], { facing: 1, aim: 10 });
    const events = [...act(s, { t: 'weapon', w: 'harpoon' }), ...run(s, 1, KEY.fire)];
    events.push(...until(s, () => s.slugs[0].mode === 'stand', 300));
    expect(ofKind(events, 'harpoon').map((e) => e.on)).toEqual(['land']);
    expect(foot(s, 0)).toBe(340);
    expect(px(s.slugs[0].x)).toBeGreaterThan(500);
    expect(px(s.slugs[0].x)).toBeLessThan(540);
    expect(ofKind(events, 'hurt')).toEqual([]);
  });
});

describe('a skimming stone', () => {
  /** Open water from x 400 to 1300, with a low island beyond it, its shore 30 px above the water. */
  const sea = () => {
    const s = world();
    s.terrain.fill(0);
    for (let y = FLOOR; y < H; y++) s.terrain.fill(1, y * W, y * W + 400);
    for (let y = s.water - 30; y < H; y++) s.terrain.fill(1, y * W + 1300, y * W + 1600);
    return s;
  };
  const splashes = (events: SlugEvent[]) => ofKind(events, 'splash').length;

  it('skips off the water when it comes in flat and fast, and bursts on the island beyond', () => {
    const s = sea();
    placed(s, 'skimmer', 900, s.water - 6, { vx: 12 * ONE, vy: 3 * ONE });
    const events = until(s, () => s.projs.length === 0, 600);
    expect(splashes(events)).toBeGreaterThan(0);
    const booms = ofKind(events, 'boom');
    expect(booms.map((b) => b.src)).toEqual(['skimmer']);
    expect(booms[0].x).toBeGreaterThan(1290);
  });

  it('sinks when it comes in steep or slow', () => {
    for (const [vx, vy] of [[4, 6], [2, 1]]) {
      const s = sea();
      placed(s, 'skimmer', 700, s.water - 6, { vx: vx * ONE, vy: vy * ONE });
      const events = until(s, () => s.projs.length === 0, 100);
      expect(splashes(events), `${vx} ${vy}`).toBe(1);
      expect(ofKind(events, 'boom')).toEqual([]);
    }
  });

  it('skips four times at most', () => {
    const s = sea();
    s.terrain.fill(0);
    placed(s, 'skimmer', 100, s.water - 4, { vx: 14 * ONE, vy: ONE });
    const events = until(s, () => s.projs.length === 0, 900);
    expect(splashes(events)).toBe(SKIM_MOST + 1);
  });
});

describe('a bathtub', () => {
  it('comes only in weapon crates, with every other new weapon', () => {
    const added: WeaponId[] = ['conker', 'plughole', 'geyser', 'mudpie', 'boomerang', 'marble', 'harpoon', 'skimmer', 'bathtub'];
    expect(added.filter((w) => !WEAPON_GIFTS.includes(w))).toEqual([]);
    expect(WEAPON.bathtub.ammo).toBe(0);
  });

  it('starts in no team\'s stock, and cannot be used without one', () => {
    const s = world();
    expect(s.teams.map((t) => t.ammo.bathtub)).toEqual([0, 0]);
    act(s, { t: 'weapon', w: 'bathtub' });
    expect(s.weapon).not.toBe('bathtub');
  });

  it('bursts where it lands and washes slugs out to its reach away, hurting only those in the blast', () => {
    const s = world();
    s.teams[0].ammo.bathtub = 1;
    const [hit, washed] = foes;
    stand(s, hit, 800);
    stand(s, washed, 800 + BATH_REACH - 50);
    const mate = s.teams[0].slugs[1];
    stand(s, mate, 800 - BATH_REACH - 30);
    act(s, { t: 'weapon', w: 'bathtub' });
    const events = act(s, { t: 'target', x: 800, y: FLOOR - 20 });
    events.push(...until(s, () => s.projs.length === 0, 400));
    expect(ofKind(events, 'wash').map((e) => e.r)).toEqual([BATH_REACH]);
    expect(s.slugs[hit].hp).toBeLessThan(s.opts.startHp - 40);
    expect(s.slugs[washed].hp).toBe(s.opts.startHp);
    expect(s.slugs[washed].vx).toBeGreaterThan(0);
    expect(s.slugs[mate].mode).toBe('stand');
    expect(s.teams[0].ammo.bathtub).toBe(0);
  });
});

describe('a long shot on the large field', () => {
  it('crosses the whole of it, to a slug 2600 px off', () => {
    const s = newGame(1, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 1, { windScale: 0, weapons: 'all', mines: 0, barrels: 0, crates: false, field: 'large' });
    const LW = FIELD_W.large;
    expect(s.terrain.length).toBe(LW * H);
    s.terrain.fill(0);
    s.terrain.fill(1, FLOOR * LW, H * LW);
    Object.assign(s, { activeTeam: 0, active: 0, phase: 'turn', wind: 0, timeLeft: 99999, objs: [] });
    const foe = s.teams[1].slugs[0];
    for (const [id, x] of [[s.teams[0].slugs[0], 100], [foe, 2700]]) {
      Object.assign(s.slugs[id], { x: x * ONE, y: (FLOOR - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', blown: false });
    }
    Object.assign(s.slugs[s.teams[0].slugs[0]], { facing: 1, aim: 0 });
    const events = [...act(s, { t: 'weapon', w: 'longshot' }), ...run(s, 1, KEY.fire)];
    expect(ofKind(events, 'hurt').map((e) => [e.id, e.dmg])).toEqual([[foe, WEAPON.longshot.damage]]);
  });
});

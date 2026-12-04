import { beforeAll, describe, expect, it } from 'vitest';
import {
  FIELD_W,
  ONE,
  SLUG_HALF_H,
  SLUG_HALF_W,
  STEEL,
  TEMPERS,
  WEAPON,
  WEAPONS,
  WIND_FINE,
  advance,
  cloneState,
  newGame,
  newPlan,
  px,
  type Control,
  type Input,
  type Obj,
  type SlugsOptions,
  type SlugsState,
  type Temper,
  type WeaponId,
} from '../slugsGameLogic';
import { MAP_DESIGN_IDS, type MapDesignId } from '../slugsMaps';

const W = FIELD_W.regular;

const idle: Input = { keys: 0 };
const FLOOR = 400;
/** Ticks a computer-only match may take: about 50 minutes of play. */
const MATCH_TICKS = 150_000;

function fnv(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  return h;
}

const hashOf = (s: SlugsState) => JSON.stringify({ ...s, terrain: fnv(s.terrain) });

interface Played {
  map: MapDesignId;
  levels: [number, number];
  ticks: number;
  winnerLevel: number | null;
  /** Per level: the computer's turns, its own side's and the other side's hp lost in them, and turns its slug died in. */
  turns: Record<number, { turns: number; ownLost: number; enemyLost: number; died: number }>;
  /** Ticks the computer spent thinking, each timed on its own. */
  thinkMs: number[];
  fired: Set<WeaponId>;
  moved: number;
}

function play(seed: number, map: MapDesignId, levels: [number, number], options: Partial<SlugsOptions> = {}): Played {
  const s = newGame(seed, [{ name: 'A', control: levels[0] as Control }, { name: 'B', control: levels[1] as Control }], 2, { map, ...options });
  const out: Played = { map, levels, ticks: 0, winnerLevel: null, turns: {}, thinkMs: [], fired: new Set(), moved: 0 };
  let team = -1;
  let active = -1;
  let hpAt: number[] = [];
  const close = () => {
    if (team < 0) return;
    const level = s.teams[team].control as number;
    const t = (out.turns[level] ??= { turns: 0, ownLost: 0, enemyLost: 0, died: 0 });
    t.turns++;
    for (const g of s.slugs) {
      const lost = Math.max(0, hpAt[g.id] - (g.alive ? Math.max(0, g.hp) : 0));
      if (g.team === team) t.ownLost += lost;
      else t.enemyLost += lost;
    }
    if (hpAt[active] > 0 && !s.slugs[active].alive) t.died++;
  };
  while (s.phase !== 'over' && s.tick < MATCH_TICKS) {
    const stage = s.plan?.stage;
    const thinking = s.phase === 'turn' && stage !== 'move' && stage !== 'aim';
    const t0 = performance.now();
    advance(s, idle);
    if (thinking) out.thinkMs.push(performance.now() - t0);
    if (s.plan?.stage === 'move' && stage !== 'move') out.moved++;
    for (const e of s.events) if (e.k === 'fire') out.fired.add(e.w);
    if (s.events.some((e) => e.k === 'turn')) {
      close();
      team = s.activeTeam;
      active = s.active;
      hpAt = s.slugs.map((g) => (g.alive ? Math.max(0, g.hp) : 0));
    }
  }
  close();
  out.ticks = s.tick;
  if (s.phase === 'over' && s.winner !== null) out.winnerLevel = s.teams[s.winner].control as number;
  return out;
}

const total = (games: Played[], level: number) => {
  const t = { turns: 0, ownLost: 0, enemyLost: 0, died: 0 };
  for (const g of games) {
    const l = g.turns[level];
    if (!l) continue;
    t.turns += l.turns;
    t.ownLost += l.ownLost;
    t.enemyLost += l.enemyLost;
    t.died += l.died;
  }
  return t;
};

describe('the computer against itself, on every map design', () => {
  const games: Played[] = [];
  beforeAll(() => {
    // Sides swap from map to map, so going first is no help to either level.
    MAP_DESIGN_IDS.forEach((map, i) => games.push(play(3, map, i % 2 ? [1, 5] : [5, 1])));
  }, 600_000);

  it('plays every match to a finish inside the tick budget', () => {
    expect(games).toHaveLength(MAP_DESIGN_IDS.length);
    expect(games.filter((g) => g.winnerLevel === null).map((g) => `${g.map} ${g.ticks}`)).toEqual([]);
    for (const g of games) expect(g.ticks).toBeLessThan(MATCH_TICKS);
  });

  it('level 5 beats level 1 in most matches', () => {
    // Two in three: the top level misses too now, so it no longer takes ten of every twelve.
    expect(games.filter((g) => g.winnerLevel === 5).length).toBeGreaterThanOrEqual(Math.ceil((games.length * 2) / 3));
  });

  it('hurts its own side rarely, even at level 1', () => {
    // Level 1 has lapses on about one turn in six, some of which cost it health; level 5 has none.
    for (const [level, lost, died] of [[1, 2, 3], [5, 0.5, 1]]) {
      const t = total(games, level);
      expect(t.turns).toBeGreaterThan(20);
      expect(t.ownLost / t.turns).toBeLessThan(lost);
      expect(t.died).toBeLessThanOrEqual(died);
    }
  });

  it('level 1 lands far less of its fire than level 5, but still lands some', () => {
    // Two seeds' matches: over one alone, level 1's share ran from 0.19 to 0.52 of level 5's on six seeds.
    const both = [...games, ...MAP_DESIGN_IDS.map((map, i) => play(12, map, i % 2 ? [1, 5] : [5, 1]))];
    const l1 = total(both, 1);
    const l5 = total(both, 5);
    expect(l1.enemyLost / l1.turns).toBeGreaterThan(1);
    expect(l1.enemyLost / l1.turns).toBeLessThan((l5.enemyLost / l5.turns) * 0.75);
  }, 600_000);

  it('thinks a piece a tick, never long on one', () => {
    const ms = games.flatMap((g) => g.thinkMs).sort((a, b) => a - b);
    expect(ms.length).toBeGreaterThan(1000);
    // Percentiles, as any one tick can stall behind a busy machine in a full run.
    expect(ms[ms.length >> 1]).toBeLessThan(15);
    expect(ms[Math.floor(ms.length * 0.99)]).toBeLessThan(80);
  });

  it('uses each of the classic weapons somewhere', () => {
    const fired = new Set(games.flatMap((g) => [...g.fired]));
    for (const w of ['bazooka', 'grenade', 'cluster', 'airstrike'] as const) expect(fired).toContain(w);
    expect(games.reduce((n, g) => n + g.moved, 0)).toBeGreaterThan(0);
  });
});

describe('the computer with every weapon', () => {
  const games: Played[] = [];
  beforeAll(() => {
    for (const map of MAP_DESIGN_IDS) games.push(play(5, map, [3, 3], { weapons: 'all', mines: 4, barrels: 3 }));
  }, 600_000);

  it('plays every match to a finish and hurts itself rarely', () => {
    expect(games.filter((g) => g.winnerLevel === null).map((g) => `${g.map} ${g.ticks}`)).toEqual([]);
    const t = total(games, 3);
    expect(t.ownLost / t.turns).toBeLessThan(1.5);
    expect(t.died).toBeLessThanOrEqual(1);
  });

  it('reaches past the bazooka and the grenade', () => {
    const fired = new Set(games.flatMap((g) => [...g.fired]));
    const others = WEAPONS.filter((w) => w !== 'bazooka' && w !== 'grenade' && fired.has(w));
    expect(others.length).toBeGreaterThanOrEqual(5);
  });
});

describe('the same match twice', () => {
  it('replays identically, and a copy taken mid-turn carries on the same', () => {
    const start = () => newGame(8, [{ name: 'A', control: 4 }, { name: 'B', control: 2 }], 2, { map: 'forts', weapons: 'all', mines: 4 });
    const a = start();
    const b = start();
    let copy: SlugsState | null = null;
    while (a.phase !== 'over' && a.tick < MATCH_TICKS) {
      advance(a, idle);
      // Partway through the computer's thinking, so its plan must carry the search.
      if (!copy && a.plan && a.plan.stage === 'shots' && a.plan.step === 3) copy = cloneState(a);
    }
    while (b.phase !== 'over' && b.tick < MATCH_TICKS) advance(b, idle);
    expect(a.phase).toBe('over');
    expect(hashOf(b)).toBe(hashOf(a));
    expect(copy).not.toBeNull();
    const c = copy as SlugsState;
    while (c.tick < a.tick) advance(c, idle);
    expect(hashOf(c)).toBe(hashOf(a));
  }, 120_000);
});

// --- Set pieces ---

/**
 * Slug 0 (the computer at level 5) at x on flat ground at FLOOR, slug 1 (a
 * person) at enemyX, slug 0's turn just begun, no wind, and only `weapons`
 * in stock.
 */
function lab(x: number, enemyX: number, weapons: WeaponId[]): SlugsState {
  const s = newGame(1, [{ name: 'A', control: 5 }, { name: 'B', control: 'human' }], 1);
  s.terrain.fill(0);
  s.terrain.fill(1, FLOOR * W);
  s.objs = [];
  s.projs = [];
  s.activeTeam = 0;
  s.active = 0;
  s.phase = 'turn';
  s.phaseT = 0;
  s.wind = 0;
  s.plan = null;
  for (const w of WEAPONS) s.teams[0].ammo[w] = weapons.includes(w) ? -1 : 0;
  s.weapon = weapons[0];
  for (const [id, at] of [[0, x], [1, enemyX]]) {
    const g = s.slugs[id];
    g.x = at * ONE;
    g.y = (FLOOR - SLUG_HALF_H) * ONE;
    g.mode = 'stand';
    g.facing = 1;
  }
  return s;
}

function fill(s: SlugsState, x0: number, y0: number, x1: number, y1: number, v: number): void {
  for (let y = Math.max(0, y0); y < y1; y++) s.terrain.fill(v, y * W + x0, y * W + x1);
}

/** Run the computer's turn until the damage is counted, and say how far it got from where it started. */
function playTurn(s: SlugsState) {
  const x0 = px(s.slugs[0].x);
  let furthest = x0;
  while (s.phase === 'turn' || s.phase === 'retreat' || s.phase === 'settle') {
    advance(s, idle);
    furthest = Math.max(furthest, px(s.slugs[0].x));
  }
  return { furthest, end: px(s.slugs[0].x) };
}

/** A steel tunnel over the enemy, too low to lob into and too thick to blast through: only a straight shot from close enough reaches it. */
function tunnel(s: SlugsState): void {
  fill(s, 900, FLOOR - 140, W, FLOOR - 26, STEEL);
}

describe('moving to get a shot', () => {
  it('walks, jumping a step too high to climb, until the shotgun reaches', () => {
    const s = lab(480, 1500, ['shotgun', 'bazooka']);
    tunnel(s);
    fill(s, 560, FLOOR - 20, 566, FLOOR, STEEL);
    // It has the range of this slug already, so the walk is what decides whether the shot lands, not the hand.
    Object.assign(s.teams[0], { ranged: 1, rangedX: 1500, rangedY: FLOOR - SLUG_HALF_H, rangedN: 2 });
    const { furthest } = playTurn(s);
    expect(furthest).toBeGreaterThan(600);
    expect(s.slugs[0].hp).toBe(100);
    expect(s.slugs[1].hp).toBeLessThan(100);
  }, 30_000);

  it('does not walk off a cliff into the water for it', () => {
    const s = lab(480, 1500, ['shotgun', 'bazooka']);
    tunnel(s);
    fill(s, 540, 0, 640, s.water + 40, 0);
    const { furthest } = playTurn(s);
    expect(s.slugs[0].alive).toBe(true);
    expect(s.slugs[0].hp).toBe(100);
    expect(furthest).toBeLessThan(540);
  }, 30_000);

  it('drops dynamite by an enemy and walks clear of it', () => {
    const s = lab(300, 318, ['dynamite']);
    const { end } = playTurn(s);
    expect(s.slugs[1].hp).toBeLessThan(100);
    expect(s.slugs[0].hp).toBe(100);
    expect(Math.abs(end - 300)).toBeGreaterThan(60);
  }, 30_000);

  it('walks clear of its own dynamite only as far as a cliff edge', () => {
    // The retreat is not rehearsed, so the walk itself must refuse the drop.
    const s = lab(300, 900, ['dynamite']);
    fill(s, 200, 0, 270, s.water + 40, 0);
    s.plan = { ...newPlan(), weapon: 'dynamite', tx: 320, ty: FLOOR - SLUG_HALF_H };
    s.phase = 'retreat';
    s.timeLeft = WEAPON.dynamite.retreat;
    const { end } = playTurn(s);
    expect(s.slugs[0].alive).toBe(true);
    expect(end).toBeLessThan(290);
    expect(end).toBeGreaterThanOrEqual(270 - SLUG_HALF_W);
  }, 30_000);
});

// --- The computer as a player: unsteady, wary, and of a temperament ---

/**
 * Flat ground at FLOOR with the slugs at `xs`, the first half the computer's (at `level`) and the rest a
 * person's, slug 0's turn just begun, no wind, and only `weapons` in stock.
 */
function scene(xs: number[], weapons: WeaponId[], level: Control = 5): SlugsState {
  const s = newGame(1, [{ name: 'A', control: level }, { name: 'B', control: 'human' }], xs.length / 2);
  s.terrain.fill(0);
  s.terrain.fill(1, FLOOR * W);
  s.objs = [];
  s.projs = [];
  s.zips = [];
  s.activeTeam = 0;
  s.active = 0;
  s.teams[0].last = 0;
  s.phase = 'turn';
  s.phaseT = 0;
  s.wind = 0;
  s.plan = null;
  for (const w of WEAPONS) s.teams[0].ammo[w] = weapons.includes(w) ? -1 : 0;
  s.weapon = weapons[0];
  xs.forEach((at, id) => {
    const g = s.slugs[id];
    g.x = at * ONE;
    g.y = (FLOOR - SLUG_HALF_H) * ONE;
    g.mode = 'stand';
    g.facing = 1;
  });
  return s;
}

/** Run the turn to the count of its damage, and say what was fired, where blasts went off and what was picked up. */
function watchTurn(s: SlugsState) {
  const seen = { fired: [] as WeaponId[], booms: [] as { x: number; y: number }[], gifts: 0 };
  while (s.phase === 'turn' || s.phase === 'retreat' || s.phase === 'settle') {
    advance(s, idle);
    for (const e of s.events) {
      if (e.k === 'fire') seen.fired.push(e.w);
      if (e.k === 'boom') seen.booms.push({ x: e.x, y: e.y });
      if (e.k === 'gift') seen.gifts++;
    }
  }
  return seen;
}

const mean = (ns: number[]) => ns.reduce((a, b) => a + b, 0) / ns.length;
const SEEDS = Array.from({ length: 24 }, (_, i) => (i + 1) * 7919);

/** A health crate at rest on the floor at x. Only what a crate needs: the rules add fields to Obj as kinds are added. */
const crateAt = (x: number) =>
  ({ id: 900, kind: 'crate', x: x * ONE, y: (FLOOR - 6) * ONE, vx: 0, vy: 0, rest: true, fuse: -1, delay: 0, dud: false, arm: 0, hp: 1, gift: 'health', chute: false, laid: false }) as Obj;

describe('how steady its hand is', () => {
  /** How far from the enemy a bazooka shell from 300 lands, over SEEDS; a shell that leaves the map counts as `far` out. */
  const misses = (level: Control, far: number, ready?: (s: SlugsState) => void) =>
    SEEDS.map((seed) => {
      const s = scene([300, 300 + far], ['bazooka'], level);
      s.rng = seed;
      ready?.(s);
      const { booms } = watchTurn(s);
      return booms.length ? Math.abs(booms[0].x - (300 + far)) : far;
    });

  it('scatters wider at the lower levels and at longer range, and hardly at all up close at the top one', () => {
    const near = { 1: mean(misses(1, 350)), 3: mean(misses(3, 350)), 5: mean(misses(5, 350)) };
    const far = { 1: mean(misses(1, 1100)), 3: mean(misses(3, 1100)), 5: mean(misses(5, 1100)) };
    console.log('spread', JSON.stringify({ near, far }));
    expect(near[1]).toBeGreaterThan(near[3] * 1.5);
    expect(near[3]).toBeGreaterThan(near[5] + 4);
    expect(far[1]).toBeGreaterThan(far[3] * 1.5);
    expect(far[3]).toBeGreaterThan(far[5] * 1.5);
    for (const level of [1, 3, 5] as const) expect(far[level]).toBeGreaterThan(near[level] * 1.5);
    // The top level's shell still lands inside the blast up close, and misses outright some of the time from far off.
    expect(near[5]).toBeLessThan(12);
    expect(far[5]).toBeGreaterThan(12);
  }, 240_000);

  it('ranges in: its second shot at a slug that has not moved lands closer than its first', () => {
    const first: number[] = [];
    const second: number[] = [];
    for (const seed of SEEDS) {
      const s = scene([300, 1000], ['bazooka'], 2);
      s.rng = seed;
      const again = cloneState(s);
      const a = watchTurn(s);
      first.push(a.booms.length ? Math.abs(a.booms[0].x - 1000) : 700);
      expect(s.teams[0].ranged).toBe(1);
      expect(s.teams[0].rangedN).toBe(1);
      // The same scene with only what the team remembers and the draws moved on, so nothing but the ranging differs.
      Object.assign(again.teams[0], { ranged: 1, rangedX: s.teams[0].rangedX, rangedY: s.teams[0].rangedY, rangedN: 1, offAim: s.teams[0].offAim, offPower: s.teams[0].offPower });
      again.rng = s.rng;
      const b = watchTurn(again);
      second.push(b.booms.length ? Math.abs(b.booms[0].x - 1000) : 700);
      expect(again.teams[0].rangedN).toBe(2);
    }
    // 158 and 127 px as measured.
    expect(mean(second)).toBeLessThan(mean(first) * 0.9);
  }, 240_000);

  it('is out by a quarter as much once it has had two shots at a slug where it stands', () => {
    // The same draws both times, so the two shots differ only in what the team remembers.
    const miss = (had: number) =>
      mean(misses(2, 700, (s) => Object.assign(s.teams[0], { ranged: 1, rangedX: 1000, rangedY: FLOOR - SLUG_HALF_H, rangedN: had, offAim: 0, offPower: 0 })));
    expect(miss(2)).toBeLessThan(miss(0) * 0.5);
  }, 240_000);

  it('ranges afresh on a slug that has moved', () => {
    const s = scene([300, 1000], ['bazooka'], 2);
    Object.assign(s.teams[0], { ranged: 1, rangedX: 900, rangedY: FLOOR - SLUG_HALF_H, rangedN: 3 });
    watchTurn(s);
    expect(s.teams[0].rangedN).toBe(1);
    expect(s.teams[0].rangedX).toBe(1000);
  }, 30_000);

  it('lands downwind of the slug when it has misread the wind, and on it when it has not', () => {
    const blown = (believed: number) =>
      mean(misses(5, 700, (s) => {
        s.wind = 6;
        s.plan = { ...newPlan(), wind: believed };
      }));
    const right = blown(6 * WIND_FINE);
    const forgot = blown(0);
    // 24 and 181 px as measured: the first is the top level's own unsteadiness at this range.
    expect(right).toBeLessThan(45);
    expect(forgot).toBeGreaterThan(100);
  }, 240_000);
});

describe('what it will not do', () => {
  it('never fires a blast that costs a teammate more than half what it costs the enemy', () => {
    let shots = 0;
    for (const level of [4, 5] as const) {
      for (const seed of SEEDS) {
        // The teammate stands 56 px from the enemy: a shell on the enemy leaves it alone, one a little short does not.
        const s = scene([300, 844, 900, 1800], ['bazooka'], level);
        s.rng = seed;
        // The other enemy is out of reach under steel, so the one beside the teammate is the only shot.
        fill(s, 1700, FLOOR - 120, W, FLOOR - 26, STEEL);
        const { fired } = watchTurn(s);
        shots += fired.length;
        const own = 100 - s.slugs[1].hp + (100 - s.slugs[0].hp);
        const enemy = 100 - Math.max(0, s.slugs[2].hp);
        expect(own * 2, `level ${level} seed ${seed}`).toBeLessThanOrEqual(enemy);
      }
    }
    // It does shoot: holding its fire every time would pass the line above for nothing.
    expect(shots).toBeGreaterThan(SEEDS.length);
  }, 240_000);

  it('does not fire a bazooka at an enemy beside it', () => {
    for (const seed of SEEDS.slice(0, 6)) {
      const s = scene([600, 624], ['bazooka'], 5);
      s.rng = seed;
      watchTurn(s);
      expect(s.slugs[0].hp).toBe(100);
    }
  }, 120_000);
});

describe('temperaments', () => {
  const teams = (seed: number) => newGame(seed, [{ name: 'A', control: 3 }, { name: 'B', control: 3 }, { name: 'C', control: 'human' }], 1).teams.map((t) => t.temper);

  it('deals every team in a match a different one, the same again for the same seed, and all five over a run of seeds', () => {
    const dealt = new Set<Temper>();
    for (let seed = 1; seed <= 20; seed++) {
      const ts = teams(seed);
      expect(new Set(ts).size).toBe(3);
      expect(teams(seed)).toEqual(ts);
      ts.forEach((t) => dealt.add(t));
    }
    expect([...dealt].sort()).toEqual([...TEMPERS].sort());
  }, 120_000);

  it('makes two teams choose differently from the same spot: a daredevil lays dynamite where a marksman shoots', () => {
    const pick = (temper: Temper) => {
      const s = scene([600, 630], ['shotgun', 'dynamite'], 5);
      s.teams[0].temper = temper;
      return watchTurn(s).fired[0];
    };
    expect(pick('daredevil')).toBe('dynamite');
    expect(pick('marksman')).toBe('shotgun');
  }, 60_000);
});

describe('what it notices', () => {
  it('walks apart from a teammate once it has fired', () => {
    const s = scene([600, 620, 1200, 1800], ['bazooka'], 5);
    watchTurn(s);
    expect(s.slugs[1].hp).toBe(100);
    expect(Math.abs(px(s.slugs[0].x) - 620)).toBeGreaterThan(60);
  }, 60_000);

  it('fetches a crate that lies a short walk off, and still fires', () => {
    const s = scene([600, 1300], ['bazooka'], 5);
    s.objs.push(crateAt(500));
    const { fired, gifts } = watchTurn(s);
    expect(gifts).toBe(1);
    expect(s.slugs[0].hp).toBe(125);
    expect(fired).toEqual(['bazooka']);
  }, 60_000);

  it('leaves a crate that lies past a drop into the water', () => {
    const s = scene([600, 1300], ['bazooka'], 5);
    s.objs.push(crateAt(440));
    fill(s, 470, 0, 560, s.water + 40, 0);
    const { fired, gifts } = watchTurn(s);
    expect(gifts).toBe(0);
    expect(s.slugs[0].alive).toBe(true);
    expect(fired).toEqual(['bazooka']);
  }, 60_000);

  it('of two slugs it can hit alike, shoots the one a blast would send into the water', () => {
    // Land from 400 on, and open water to the left of it. The slug at that edge is on the side searched second.
    const s = scene([800, 1800, 412, 1188], ['bazooka'], 5);
    fill(s, 0, 0, 400, s.water + 40, 0);
    fill(s, 1700, FLOOR - 120, W, FLOOR - 26, STEEL);
    watchTurn(s);
    expect(s.slugs[3].hp).toBe(100);
    expect(s.slugs[2].alive && s.slugs[2].hp === 100).toBe(false);
  }, 60_000);

  it('as a digger, burns a tunnel towards an enemy it has no shot at', () => {
    const s = scene([600, 800], ['shotgun', 'blowtorch'], 5);
    s.teams[0].temper = 'digger';
    // A block of land between them, up to the top of the map: nothing goes over or through.
    fill(s, 660, 0, 760, FLOOR, 1);
    const { fired } = watchTurn(s);
    expect(fired).toEqual(['blowtorch']);
    expect(s.terrain[(FLOOR - SLUG_HALF_H) * W + 670]).toBe(0);
    expect(px(s.slugs[0].x)).toBeGreaterThan(660);
  }, 60_000);

  it('stands a girder up against an enemy that can see it and that it cannot hurt', () => {
    const s = scene([600, 1100], ['prod', 'girder'], 5);
    s.teams[0].temper = 'hoarder';
    const { fired } = watchTurn(s);
    expect(fired).toEqual([]);
    // A girder is land of kind 2, upright 16 px in front of where it stood.
    expect(s.terrain[(FLOOR - 40) * W + 616]).toBe(2);
  }, 60_000);
});

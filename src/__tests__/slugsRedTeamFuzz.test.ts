import { describe, it, expect } from 'vitest';
import {
  advance, cloneState, fits, newGame, px, FIELD_W, H, KEY, WEAPONS,
  type Act, type Control, type Input, type SlugsState,
} from '../slugsGameLogic';
import { MAP_DESIGN_IDS } from '../slugsMaps';

const W = FIELD_W.regular;

/** The first rule of the game `s` breaks, or null. `inRock` counts, per slug, the ticks in a row it has overlapped land. */
function broken(s: SlugsState, inRock: number[]): string | null {
  const whole = (o: object, keys: string[]) => keys.find((k) => !Number.isInteger((o as Record<string, unknown>)[k]));
  for (const g of s.slugs) {
    const bad = whole(g, ['x', 'y', 'vx', 'vy', 'hp', 'aim', 'shown']);
    if (bad) return `slug ${g.id} ${bad} is not a whole number`;
    if (!g.alive) continue;
    inRock[g.id] = s.phase !== 'place' && !fits(s.terrain, px(g.x), px(g.y)) ? (inRock[g.id] ?? 0) + 1 : 0;
    if (inRock[g.id] > 30) return `slug ${g.id} is stuck in rock`;
    if (g.mode === 'rope' && (!s.rope || g.id !== s.active)) return `slug ${g.id} hangs from no rope`;
    if (g.hp <= 0 && (s.phase === 'ready' || s.phase === 'turn') && s.slugs[s.active].id === g.id) return `slug ${g.id} plays with no health`;
  }
  if (s.rope && !s.slugs.some((g) => g.mode === 'rope')) return 'a rope nobody hangs from';
  for (const p of s.projs) {
    const bad = whole(p, ['x', 'y', 'vx', 'vy']);
    if (bad) return `${p.kind} ${bad} is not a whole number`;
    if (p.age > 2500) return `${p.kind} never ends`;
  }
  for (const o of s.objs) {
    const bad = whole(o, ['x', 'y', 'vx', 'vy', 'hp']);
    if (bad) return `${o.kind} ${bad} is not a whole number`;
  }
  for (const t of s.teams) for (const w of WEAPONS) if (t.ammo[w] < -1) return `${t.name} has ${t.ammo[w]} ${w}`;
  return null;
}

const same = (a: SlugsState, b: SlugsState) =>
  JSON.stringify({ ...a, terrain: 0, events: 0 }) === JSON.stringify({ ...b, terrain: 0, events: 0 }) && a.terrain.every((v, i) => v === b.terrain[i]);

/** A match on random keys and acts. A clone taken along the way is played beside it and must not part from it. */
function play(seed: number, ticks: number) {
  let r = (seed * 2654435761) >>> 0;
  const rnd = (n: number) => {
    r ^= r << 13;
    r >>>= 0;
    r ^= r >>> 17;
    r ^= r << 5;
    r >>>= 0;
    return r % n;
  };
  const teams = Array.from({ length: 2 + rnd(3) }, (_, i) => ({ name: `T${i}`, control: 'human' as const }));
  const s = newGame(seed, teams, 1 + rnd(4), {
    map: MAP_DESIGN_IDS[seed % MAP_DESIGN_IDS.length],
    weapons: 'all', turnSeconds: 15, roundMinutes: 5, crates: true, mines: rnd(10), barrels: rnd(8), placing: rnd(2) ? 'auto' : 'players',
  });
  for (const t of s.teams) for (const w of ['lowgrav', 'fastwalk', 'double', 'laser'] as const) t.ammo[w] = 2;
  let keys = 0;
  let hold = 0;
  let turns = 0;
  let since = 0;
  let clone: SlugsState | null = null;
  const inRock: number[] = [];
  const fired = new Set<string>();
  for (let i = 0; i < ticks && s.phase !== 'over'; i++) {
    if (--hold <= 0) {
      hold = 3 + rnd(40);
      keys = [0, KEY.left, KEY.right, KEY.up, KEY.down, KEY.fire, KEY.fire, KEY.fire | KEY.left, KEY.fire | KEY.up, KEY.right | KEY.up][rnd(10)];
    }
    const a = s.slugs[s.active];
    const q = rnd(60);
    let act: Act | undefined;
    if (q === 0) act = { t: 'weapon', w: WEAPONS[rnd(WEAPONS.length)] };
    else if (q === 1) act = { t: (['jump', 'flip', 'backjump', 'hop'] as const)[rnd(4)] };
    else if (q === 2) act = { t: 'target', x: Math.max(0, px(a.x) - 250 + rnd(500)), y: Math.max(0, px(a.y) - 200 + rnd(300)) };
    else if (q === 3) act = { t: 'fuse', n: 1 + rnd(5) };
    else if (q === 4) act = { t: 'girder', rot: rnd(8) };
    else if (q === 5) act = { t: 'bounce' };
    else if (q === 6 && rnd(40) === 0) act = { t: 'skip' };
    else if (q === 7 && rnd(600) === 0) act = { t: 'surrender' };
    const input: Input = act ? { keys, act } : { keys };
    if (!clone && i === 200) clone = cloneState(s);
    advance(s, input);
    if (clone && i >= 200) {
      advance(clone, input);
      if (i === 700) {
        expect(same(clone, s), `seed ${seed}: the clone parted`).toBe(true);
        clone = null;
      }
    }
    for (const e of s.events) {
      if (e.k === 'turn') {
        turns++;
        since = i;
      }
      if (e.k === 'fire') fired.add(e.w);
    }
    expect(broken(s, inRock), `seed ${seed} tick ${i} ${s.phase} ${s.weapon}`).toBeNull();
    if (s.phase !== 'place') expect(i - since, `seed ${seed}: stuck at tick ${i}`).toBeLessThan(8000);
  }
  return { turns, fired };
}

describe('any keys at all', () => {
  it('break no rule and leave no match stuck, on every map', { timeout: 120_000 }, () => {
    let turns = 0;
    const fired = new Set<string>();
    MAP_DESIGN_IDS.forEach((_, i) => {
      const got = play(i + 1, 3000);
      turns += got.turns;
      got.fired.forEach((w) => fired.add(w));
    });
    // The control: matches were really played, with a spread of weapons.
    expect(turns).toBeGreaterThan(MAP_DESIGN_IDS.length * 2);
    expect(fired.size).toBeGreaterThan(10);
  });

  it('are judged by a check that can fail', () => {
    const bad = (spoil: (s: SlugsState) => void) => {
      const s = newGame(1, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 1, {});
      spoil(s);
      const inRock: number[] = [];
      let found: string | null = null;
      for (let i = 0; i < 40 && !found; i++) found = broken(s, inRock);
      return found;
    };
    expect(bad(() => {})).toBeNull();
    expect(bad((s) => { s.slugs[0].vx = 0.5; })).toBe('slug 0 vx is not a whole number');
    expect(bad((s) => { s.terrain.fill(1, 0, W * H); })).toBe('slug 0 is stuck in rock');
    expect(bad((s) => { s.slugs[0].mode = 'rope'; })).toBe('slug 0 hangs from no rope');
    expect(bad((s) => { s.slugs[s.active].hp = 0; s.phase = 'turn'; })).toMatch(/plays with no health$/);
    expect(bad((s) => { s.teams[0].ammo.mine = -2; })).toBe('A has -2 mine');
  });
});

describe('computers against each other', () => {
  // Deterministic, so a seed that ends today ends until the rules change.
  it.each([1, 2, 3, 4])('finish the match, seed %i', { timeout: 120_000 }, (seed) => {
    const level = (n: number) => (1 + (n % 5)) as Control;
    const s = newGame(seed, [{ name: 'A', control: level(seed) }, { name: 'B', control: level(seed * 3) }], 2, {
      map: MAP_DESIGN_IDS[seed], weapons: 'all', startHp: 50, waterRise: 40, roundMinutes: 5, turnSeconds: 30, placing: seed % 2 ? 'auto' : 'players',
    });
    const inRock: number[] = [];
    let fired = 0;
    for (let i = 0; i < 60000 && s.phase !== 'over'; i++) {
      advance(s, { keys: 0 });
      fired += s.events.filter((e) => e.k === 'fire').length;
      expect(broken(s, inRock), `tick ${i}`).toBeNull();
    }
    expect(s.phase).toBe('over');
    expect(fired).toBeGreaterThan(0);
  });
});

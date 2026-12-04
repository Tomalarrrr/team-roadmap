import { describe, expect, it } from 'vitest';
import { FIELD_W, H, ONE, WATER_START, advance, newGame, px, solidAt, widthOf, type FieldSize, type SlugsState } from '../slugsGameLogic';
import { buildMap, MAP_DESIGN_IDS } from '../slugsMaps';
import { decodeSettings, optionsOf } from '../components/slugs/slugsSync';
import { mapCover } from '../components/slugs/menuArt';

const PEOPLE = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];
const game = (field: FieldSize, seed = 3, teams = 2, perTeam = 4) =>
  newGame(seed, Array.from({ length: teams }, (_, i) => PEOPLE[i % 2]), perTeam, { field, map: 'classic', mines: 0, barrels: 0, crates: false });

describe('field sizes', () => {
  it('build land of the chosen width at the one height', () => {
    for (const field of ['small', 'regular', 'large'] as const) {
      const s = game(field);
      expect([widthOf(s.terrain), s.terrain.length / widthOf(s.terrain)]).toEqual([FIELD_W[field], H]);
    }
    expect(FIELD_W).toEqual({ small: 1280, regular: 1920, large: 2880 });
  });

  it('a regular field is the land maps had before there were sizes', () => {
    // FNV-1a over the first twelve designs, seeds 1 to 3, as built by c45684d, before fields existed.
    let h = 2166136261;
    for (const d of MAP_DESIGN_IDS.slice(0, 12)) for (const seed of [1, 2, 3]) {
      const t = buildMap(d, seed);
      for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t[i], 16777619);
    }
    expect(h >>> 0).toBe(2550325624);
    // Thirty-six lands at 60 to 150 ms each, longer on a busy machine.
  }, 60_000);

  it('pictures the whole width of each field at every screen density', () => {
    const was = window.devicePixelRatio;
    for (const field of ['small', 'regular', 'large'] as const) for (const ratio of [1, 2, 3]) {
      window.devicePixelRatio = ratio;
      const { tw, cover } = mapCover(new Uint8Array(FIELD_W[field] * H).fill(1));
      // All land, so every thumbnail px is fully covered; a column sampled past the field's edge is NaN.
      expect([field, ratio, tw, cover.filter(c => c !== 1).length]).toEqual([field, ratio, Math.round(FIELD_W[field] / 12) * ratio, 0]);
    }
    window.devicePixelRatio = was;
  });

  it('spread the slugs over the whole of a large field', () => {
    const xs = [1, 2, 3, 4].flatMap((seed) => game('large', seed).slugs.map((g) => px(g.x)));
    expect(Math.max(...xs)).toBeGreaterThan(FIELD_W.regular);
    expect(Math.max(...xs)).toBeLessThan(FIELD_W.large);
  });

  it('keep the land past the regular edge solid to shells and slugs', () => {
    const s: SlugsState = game('large');
    const x = 2400;
    let y = 0;
    while (y < H && !solidAt(s.terrain, x, y)) y++;
    expect(y).toBeLessThan(H);
    // A slug dropped above that column lands on it rather than falling through to the water.
    Object.assign(s.slugs[0], { x: x * ONE, y: (y - 60) * ONE, vx: 0, vy: 0, mode: 'air' });
    Object.assign(s, { phase: 'turn', active: 0, activeTeam: 0, timeLeft: 99999 });
    for (let i = 0; i < 200 && s.slugs[0].mode !== 'stand'; i++) advance(s, { keys: 0 });
    expect(s.slugs[0].mode).toBe('stand');
    expect(Math.abs(px(s.slugs[0].y) - y)).toBeLessThan(20);
  });

  it('seat six teams of eight on a small field without stacking them', () => {
    const s = game('small', 5, 6, 8);
    const at = s.slugs.map((g) => [px(g.x), px(g.y)]);
    expect(at).toHaveLength(48);
    let closest = Infinity;
    for (let i = 0; i < at.length; i++) for (let j = i + 1; j < at.length; j++) closest = Math.min(closest, Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]));
    expect(closest).toBeGreaterThanOrEqual(12);
  });

  it('twin forts on a small field keep the moat between the castles', () => {
    const W = FIELD_W.small;
    for (let seed = 1; seed <= 12; seed++) {
      const t = buildMap('forts', seed, W);
      const air = (x: number, y: number) => t[y * W + x] === 0;
      // Row 400 is above the ground, the bridges and the islet's stump, and below every front tower's top.
      let a = W / 2;
      let b = W / 2;
      while (a > 0 && air(a - 1, 400)) a--;
      while (b < W - 1 && air(b + 1, 400)) b++;
      const water = [[W / 2 - 250, W / 2], [W / 2, W / 2 + 250]].map(([from, to]) => {
        let n = 0;
        for (let x = from; x < to; x++) if (air(x, WATER_START - 2)) n++;
        return n;
      });
      expect([seed, b - a >= 400, Math.min(...water) >= 20]).toEqual([seed, true, true]);
    }
    const s = newGame(5, Array.from({ length: 6 }, (_, i) => PEOPLE[i % 2]), 8, { field: 'small', map: 'forts', mines: 0, barrels: 0, crates: false });
    expect(s.slugs).toHaveLength(48);
  }, 60_000);

  it('a room carries the field, and one from before fields is regular', () => {
    expect(['field=0', 'field=1', 'field=2', ''].map((set) => optionsOf(decodeSettings(set)!, 7).field)).toEqual(['small', 'regular', 'large', 'regular']);
    expect(decodeSettings('field=3')).toBeNull();
  });
});

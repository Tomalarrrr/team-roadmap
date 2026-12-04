import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OPTIONS, FIELD_W, H, ONE, SLUG_HALF_H, SPEED_CAP, WEAPON, WEAPONS, advance, explode, fallDamage, newGame, px,
  type SlugsOptions, type SlugsState,
} from '../slugsGameLogic';
import { choicesOf, decodeSettings, encodeSettings, optionsOf, settingsOf, DEFAULT_SETTINGS } from '../components/slugs/slugsSync';

const W = FIELD_W.regular;
const FLOOR = 400;
const PEOPLE = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];

/** Flat land, slug 0 on its turn at x 300 and slug 1 at 900. */
function world(options: Partial<SlugsOptions>): SlugsState {
  const s = newGame(1, PEOPLE, 1, { windScale: 0, weapons: 'all', mines: 0, barrels: 0, crates: false, ...options });
  s.terrain.fill(0);
  s.terrain.fill(1, FLOOR * W, H * W);
  Object.assign(s, { activeTeam: 0, active: 0, phase: 'turn', wind: 0, timeLeft: 99999 });
  for (const [id, x] of [300, 900].entries()) Object.assign(s.slugs[id], { x: x * ONE, y: (FLOOR - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', facing: 1 });
  return s;
}

describe('gravity', () => {
  const hop = (gravity: number) => {
    const s = world({ gravity });
    advance(s, { keys: 0, act: { t: 'hop' } });
    let top = FLOOR;
    for (let i = 0; i < 400 && s.slugs[0].mode !== 'stand'; i++) {
      advance(s, { keys: 0 });
      top = Math.min(top, px(s.slugs[0].y) + SLUG_HALF_H);
    }
    return FLOOR - top;
  };

  it('a hop rises twice as high at half the pull and two thirds as high at half as much again', () => {
    const [low, normal, high] = [50, 100, 150].map(hop);
    expect(normal).toBeGreaterThan(30);
    // Whole px of a 39 px hop: within a twentieth.
    expect(Math.abs(low / normal - 2)).toBeLessThan(0.1);
    expect(Math.abs(high / normal - 2 / 3)).toBeLessThan(0.05);
  });

  it('a slug in the air drops half as far in half a second at low gravity', () => {
    const drop = (gravity: number) => {
      const s = world({ gravity });
      Object.assign(s.slugs[0], { y: 100 * ONE, mode: 'air', vx: 0, vy: 0 });
      for (let i = 0; i < 25; i++) advance(s, { keys: 0 });
      return px(s.slugs[0].y) - 100;
    };
    const [low, normal, high] = [50, 100, 150].map(drop);
    expect([low < normal, normal < high]).toEqual([true, true]);
    expect(low / normal).toBeCloseTo(0.5, 1);
  });
});

describe('blast size', () => {
  it('scales every crater, and with it how far the damage reaches', () => {
    const at = (blast: number) => {
      const s = world({ blast });
      // 60 px from the far slug's body: outside a 50 px crater, inside a 75 px one.
      explode(s, 836, FLOOR - SLUG_HALF_H, 50, 50, 0);
      const boom = s.events.find((e) => e.k === 'boom');
      return { r: boom?.k === 'boom' ? boom.r : -1, lost: 100 - s.slugs[1].hp };
    };
    expect([75, 100, 150].map((b) => at(b).r)).toEqual([37, 50, 75]);
    expect(at(100).lost).toBe(0);
    expect(at(150).lost).toBeGreaterThan(0);
  });
});

describe('fall damage', () => {
  it('is the rules’ own at 100, double at 200 and nothing at 0, where the turn goes on', () => {
    const drops = (falls: number) => {
      const s = world({ falls });
      Object.assign(s.slugs[0], { y: 60 * ONE, mode: 'air', vx: 0, vy: 0 });
      let dmg = 0;
      for (let i = 0; i < 300 && s.slugs[0].mode !== 'stand'; i++) {
        advance(s, { keys: 0 });
        for (const e of s.events) if (e.k === 'fall') dmg = e.dmg;
      }
      return { dmg, phase: s.phase };
    };
    const [off, normal, hard] = [0, 100, 200].map(drops);
    expect(normal.dmg).toBeGreaterThan(10);
    expect(normal.dmg).toBeLessThanOrEqual(fallDamage(SPEED_CAP));
    expect(hard.dmg).toBe(2 * normal.dmg);
    expect(off.dmg).toBe(0);
    expect(off.phase).toBe('turn');
    expect(normal.phase).not.toBe('turn');
  });
});

describe('endless ammo', () => {
  it('makes what a team starts with unlimited and leaves crate-only weapons to the crates', () => {
    const stocked = newGame(1, PEOPLE, 1, { weapons: 'classic' }).teams[0].ammo;
    const endless = newGame(1, PEOPLE, 1, { weapons: 'classic', ammo: 'endless' }).teams[0].ammo;
    const limited = WEAPONS.filter((w) => stocked[w] > 0);
    const none = WEAPONS.filter((w) => stocked[w] === 0);
    expect(limited.length).toBeGreaterThan(0);
    expect(none.length).toBeGreaterThan(0);
    expect(limited.map((w) => endless[w])).toEqual(limited.map(() => -1));
    expect(none.map((w) => endless[w])).toEqual(none.map(() => 0));
    const all = newGame(1, PEOPLE, 1, { weapons: 'all', ammo: 'endless' }).teams[0].ammo;
    expect(WEAPONS.filter((w) => WEAPON[w].ammo !== 0).every((w) => all[w] === -1)).toBe(true);
  });
});

describe('the new settings in a room', () => {
  it('are kept, and a room from before them plays as it did', () => {
    const base = choicesOf(DEFAULT_SETTINGS);
    const picked = settingsOf({ ...base, options: { ...base.options, gravity: 50, blast: 150, falls: 0, ammo: 'endless' } });
    const read = optionsOf(decodeSettings(encodeSettings(picked))!, 7);
    expect([read.gravity, read.blast, read.falls, read.ammo]).toEqual([50, 150, 0, 'endless']);
    const old = optionsOf(decodeSettings('')!, 7);
    expect([old.gravity, old.blast, old.falls, old.ammo]).toEqual([DEFAULT_OPTIONS.gravity, DEFAULT_OPTIONS.blast, DEFAULT_OPTIONS.falls, DEFAULT_OPTIONS.ammo]);
    expect([100, 100, 100, 'stocked']).toEqual([old.gravity, old.blast, old.falls, old.ammo]);
    for (const set of ['gravity=75', 'blast=200', 'falls=50', 'ammo=2']) expect(decodeSettings(set), set).toBeNull();
  });
});

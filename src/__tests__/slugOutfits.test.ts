import { describe, expect, it, vi } from 'vitest';
import { drawSlug, HAT_IDS, HATS, SLUG_COLOURS, type SlugAnim, type SlugPose } from '../components/slugs/slugArt';
import { GROUND_WARDROBES, outfitOf, teamHatOf, type Outfits } from '../components/slugs/slugOutfits';
import { choicesOf, decodeSettings, DEFAULT_SETTINGS, encodeSettings, optionsOf, settingsOf } from '../components/slugs/slugsSync';
import { THEME_IDS } from '../components/slugs/slugThemes';
import { WEAR, WEAR_IDS, WEAR_INK } from '../components/slugs/slugWear';
import { advance, DEFAULT_OPTIONS, newGame } from '../slugsGameLogic';

const SEEDS = [1, 2, 3, 7, 99, 12345, 0xdeadbeef, 4294967295];
/** These loops are short, but this suite shares its machine with others: a slow run is not a failure. */
const SLOW = 60_000;
const MODES: Outfits[] = ['team', 'mixed', 'ground', 'none'];

/** jsdom has no 2D canvas or Path2D: these record what is drawn, as slugArt.test.ts does. */
let log: string[] = [];
const record = (key: string, args: unknown[]) => log.push(`${key}(${args.filter((a) => typeof a === 'number').join(',')})`);
class RecordingPath {
  constructor() {
    return new Proxy(this, { get: (_, key: string) => (...args: unknown[]) => record(`path.${key}`, args) });
  }
}
vi.stubGlobal('Path2D', RecordingPath);

function drawn(pose: Partial<SlugPose>): string[] {
  log = [];
  const target: Record<string, unknown> = { getTransform: () => ({ a: 4, b: 0 }) };
  const ctx = new Proxy(target, {
    get(_, key: string) {
      if (key in target) return target[key];
      if (key.endsWith('Gradient')) return () => ({ addColorStop: () => undefined });
      return (...args: unknown[]) => record(key, args);
    },
    set(_, key: string, value) {
      target[key] = value;
      log.push(`${key}=${String(value)}`);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  drawSlug(ctx, { facing: 1, aim: 0, t: 500, anim: 'idle', crawl: 0, band: '#3e8ef7', ...pose });
  return log;
}

describe('dealing outfits', () => {
  it('gives the same outfit for the same seed, slug, team, option and ground, whatever was asked before', () => {
    for (const mode of MODES) {
      for (const seed of SEEDS) {
        const one = Array.from({ length: 48 }, (_, id) => outfitOf(seed, id, id % 6, mode, 'snow'));
        // Another screen: asked in the other order, and about other matches in between.
        const other: typeof one = [];
        for (let id = 47; id >= 0; id--) {
          outfitOf(seed + 1, id, 0, 'mixed', 'coast');
          other[id] = outfitOf(seed, id, id % 6, mode, 'snow');
        }
        expect(other, `${mode} ${seed}`).toEqual(one);
      }
    }
  });

  it('is no part of the rules: a match plays out the same however its slugs are dressed', () => {
    const teams = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];
    // Long enough for the first turn to open and the wind to be drawn, both off the rules' random numbers.
    const play = (outfits: Outfits) => {
      const s = newGame(77, teams, 4, { outfits });
      for (let i = 0; i < 300; i++) advance(s, { keys: 0 });
      return s;
    };
    // The whole state but its one outfits option, the land as bytes: compared a field at a time it is a million numbers.
    const print = (s: ReturnType<typeof play>) =>
      JSON.stringify({ ...s, terrain: Buffer.from(s.terrain).toString('base64'), opts: { ...s.opts, outfits: 'team' } });
    const base = play('team');
    expect(base.tick).toBe(300);
    expect(base.rng).not.toBe((77 ^ 0x9e3779b9) >>> 0);
    for (const mode of ['mixed', 'ground', 'none'] as const) {
      const s = play(mode);
      expect(s.opts.outfits).toBe(mode);
      expect(print(s) === print(base), mode).toBe(true);
    }
  }, SLOW);

  it('team: every slug of a team wears its one hat, six teams wear six hats, and the seed picks which', () => {
    const first = new Set<string>();
    for (const seed of SEEDS) {
      const hats = [0, 1, 2, 3, 4, 5].map((team) => {
        const worn = Array.from({ length: 8 }, (_, k) => outfitOf(seed, team * 8 + k, team, 'team', 'tropical'));
        expect(new Set(worn.map((o) => o.hat)).size).toBe(1);
        expect(worn.every((o) => o.wear.length === 0)).toBe(true);
        expect(teamHatOf(seed, team, 'team')).toBe(worn[0].hat);
        return worn[0].hat!;
      });
      expect(hats.every((hat) => HAT_IDS.includes(hat))).toBe(true);
      expect(new Set(hats).size).toBe(6);
      first.add(hats[0]);
    }
    expect(first.size).toBeGreaterThan(3);
  });

  it('mixed: eight slugs of a team wear eight hats, and between them some costume', () => {
    for (const seed of SEEDS) {
      // The rules number a team's slugs in a row; in rows or dealt round six teams, no two of a team match.
      for (const ids of [[0, 1, 2, 3, 4, 5, 6, 7], [3, 9, 15, 21, 27, 33, 39, 45]]) {
        const worn = ids.map((id) => outfitOf(seed, id, 0, 'mixed', 'tropical'));
        expect(new Set(worn.map((o) => o.hat)).size, `seed ${seed}`).toBe(8);
        expect(worn.every((o) => HAT_IDS.includes(o.hat!))).toBe(true);
      }
      const pieces = Array.from({ length: 48 }, (_, id) => outfitOf(seed, id, 0, 'mixed', 'tropical').wear).flat();
      expect(pieces.every((id) => WEAR_IDS.includes(id))).toBe(true);
      expect(new Set(pieces).size, `seed ${seed}`).toBeGreaterThanOrEqual(5);
    }
    expect(teamHatOf(7, 0, 'mixed')).toBeUndefined();
  });

  it('none: no hat and nothing else, on any ground', () => {
    for (const seed of SEEDS) {
      for (let id = 0; id < 48; id++) expect(outfitOf(seed, id, id % 6, 'none', 'snow')).toEqual({ wear: [] });
    }
    expect(teamHatOf(7, 0, 'none')).toBeUndefined();
  });

  it('ground: dresses from that ground’s own wardrobe, and from everything on a ground with none', () => {
    const known = THEME_IDS.filter((id) => id in GROUND_WARDROBES);
    // The sixteen grounds there were when the wardrobes were written.
    expect(known.length).toBeGreaterThanOrEqual(16);
    for (const ground of known) {
      const set = GROUND_WARDROBES[ground];
      const hats = new Set<string>();
      const pieces = new Set<string>();
      for (const seed of SEEDS) {
        for (let id = 0; id < 48; id++) {
          const o = outfitOf(seed, id, id % 6, 'ground', ground);
          expect(set.hats, `${ground} hat`).toContain(o.hat);
          for (const piece of o.wear) expect(set.wear, `${ground} piece`).toContain(piece);
          hats.add(o.hat!);
          o.wear.forEach((piece) => pieces.add(piece));
        }
      }
      expect([...hats].sort(), ground).toEqual([...set.hats].sort());
      expect([...pieces].sort(), ground).toEqual([...set.wear].sort());
    }
    const anywhere = new Set(Array.from({ length: HAT_IDS.length }, (_, id) => outfitOf(7, id, 0, 'ground', 'no-such-ground').hat));
    expect([...anywhere].sort()).toEqual([...HAT_IDS].sort());
    // Snow and coast share almost nothing, so the ground does choose.
    expect(GROUND_WARDROBES.snow.hats).toContain('beanie');
    expect(GROUND_WARDROBES.snow.wear).toContain('scarf');
    expect(GROUND_WARDROBES.coast.hats).toContain('snorkel');
  }, SLOW);

  it('every wardrobe names only hats and pieces that exist, enough hats for a team to vary', () => {
    for (const [ground, set] of Object.entries(GROUND_WARDROBES)) {
      for (const hat of set.hats) expect(HAT_IDS, `${ground}: ${hat}`).toContain(hat);
      for (const piece of set.wear) expect(WEAR_IDS, `${ground}: ${piece}`).toContain(piece);
      expect(new Set(set.hats).size, ground).toBe(set.hats.length);
      expect(set.hats.length, ground).toBeGreaterThanOrEqual(6);
    }
  });

  it('never puts two pieces in one place, a scarf with a cape, or lenses under the snorkel’s mask', () => {
    const seen = new Set<string>();
    let withSnorkel = 0;
    for (const mode of ['mixed', 'ground'] as const) {
      for (let seed = 1; seed <= 120; seed++) {
        for (let id = 0; id < 48; id++) {
          const o = outfitOf(seed, id, 0, mode, 'coast');
          const slots = o.wear.map((piece) => WEAR[piece].slot);
          expect(new Set(slots).size).toBe(slots.length);
          expect(o.wear.includes('scarf') && o.wear.includes('cape'), `${mode} ${seed} ${id}`).toBe(false);
          if (o.hat === 'snorkel') {
            withSnorkel++;
            expect(o.wear.filter((piece) => piece === 'goggles' || piece === 'glasses'), `${mode} ${seed} ${id}`).toEqual([]);
          }
          o.wear.forEach((piece) => seen.add(piece));
        }
      }
    }
    // Each was dealt somewhere, or the rules above were never tried.
    expect(withSnorkel).toBeGreaterThan(100);
    for (const piece of ['scarf', 'cape', 'goggles', 'glasses']) expect(seen).toContain(piece);
  }, SLOW);
});

describe('painting outfits', () => {
  const ANIMS: SlugAnim[] = ['idle', 'aim', 'crawl', 'jump', 'fall', 'hurt', 'win', 'dead', 'drown'];

  it('draws the outline in the slug’s own', () => {
    expect(WEAR_INK).toBe(SLUG_COLOURS.outline);
  });

  it('has a drawing of its own for every hat, upright and curled, and refuses a hat it does not know', () => {
    expect(HAT_IDS.length).toBeGreaterThanOrEqual(24);
    for (const anim of ['idle', 'fall'] as const) {
      const bare = drawn({ anim }).join(';');
      const seen = new Set([bare]);
      for (const hat of HAT_IDS) {
        const d = drawn({ anim, hat }).join(';');
        expect(d.length, `${hat} ${anim}`).toBeGreaterThan(bare.length);
        expect(seen.has(d), `${hat} draws as another does`).toBe(false);
        seen.add(d);
      }
    }
    expect(() => drawn({ hat: 'no-such-hat' })).toThrow(/No hat is called no-such-hat/);
    expect(() => drawn({ anim: 'fall', hat: 'no-such-hat' })).toThrow(/No hat/);
  });

  it('has a drawing of its own for every costume piece in every pose, and refuses a piece it does not know', () => {
    expect(WEAR_IDS.length).toBeGreaterThanOrEqual(9);
    for (const anim of ANIMS) {
      const bare = drawn({ anim }).join(';');
      const seen = new Set([bare]);
      for (const piece of WEAR_IDS) {
        const d = drawn({ anim, wear: [piece] }).join(';');
        expect(d.length, `${piece} ${anim}`).toBeGreaterThan(bare.length);
        expect(seen.has(d), `${piece} draws as another does`).toBe(false);
        seen.add(d);
      }
    }
    expect(() => drawn({ wear: ['no-such-piece'] })).toThrow(/No costume piece is called no-such-piece/);
    expect(() => drawn({ anim: 'fall', wear: ['no-such-piece'] })).toThrow(/No costume piece/);
  });

  it('draws a slug dealt nothing exactly as one with no outfit', () => {
    expect(drawn({ wear: [] })).toEqual(drawn({}));
  });

  it('a tall hat leaves both eyes showing: the far stalk is drawn again over it', () => {
    const stalks = (hat: string) => drawn({ hat }).filter((l) => l === `strokeStyle=${SLUG_COLOURS.shade}`).length;
    const low = HAT_IDS.filter((hat) => !HATS[hat].tall);
    const tall = HAT_IDS.filter((hat) => HATS[hat].tall);
    expect(low.length).toBeGreaterThan(5);
    expect(tall.length).toBeGreaterThan(5);
    for (const hat of low) expect(stalks(hat), hat).toBe(stalks(low[0]));
    for (const hat of tall) expect(stalks(hat), hat).toBe(stalks(low[0]) + 1);
  });

  // The slug's picture (slugsScene: 48 px across, the slug's middle 40 px down, feet 8 px below that) at the
  // largest build's 1.75, which scales about the feet.
  const ROOM = { back: -24 / 1.75, top: 8 - 48 / 1.75 };

  /** Every point the cloth pieces' own paths pass through. A path with a point of the body's is the body's. */
  function clothPoints(pose: Partial<SlugPose>, piece: string): [number, number][] {
    const bare = new Set(drawn(pose));
    const pts: [number, number][] = [];
    for (const line of drawn({ ...pose, wear: [piece] })) {
      if (bare.has(line)) continue;
      const m = /^path\.(moveTo|lineTo|quadraticCurveTo)\((.*)\)$/.exec(line);
      if (!m) continue;
      const n = m[2].split(',').map(Number);
      for (let k = 0; k + 1 < n.length; k += 2) pts.push([n[k], n[k + 1]]);
    }
    return pts;
  }

  it('keeps a scarf and a cape inside the slug’s picture in every pose, and on the ground when it stands', () => {
    let furthest = 0;
    let lowest = 0;
    for (const piece of ['scarf', 'cape']) {
      for (const anim of ANIMS) {
        for (let t = 0; t < 3000; t += 149) {
          const pts = clothPoints({ anim, t, crawl: Math.floor(t / 40) % 18 }, piece);
          expect(pts.length, `${piece} ${anim}`).toBeGreaterThan(6);
          const back = Math.min(...pts.map((p) => p[0]));
          const top = Math.min(...pts.map((p) => p[1]));
          const foot = Math.max(...pts.map((p) => p[1]));
          expect(back, `${piece} ${anim} at ${t}`).toBeGreaterThan(ROOM.back);
          // Curled up, the picture turns about its middle by up to a quarter of a radian, which these points do not show.
          if (anim !== 'fall') expect(top, `${piece} ${anim} at ${t}`).toBeGreaterThan(ROOM.top);
          if (anim !== 'jump' && anim !== 'drown' && anim !== 'fall') {
            expect(foot, `${piece} ${anim} at ${t}`).toBeLessThanOrEqual(7.7);
            lowest = Math.max(lowest, foot);
          }
          furthest = Math.min(furthest, back);
        }
      }
    }
    // The cloth does stream well out behind and does reach the ground, so both limits above are tried.
    expect(furthest).toBeLessThan(-11);
    expect(lowest).toBe(7.7);
  }, SLOW);
});

describe('the outfits setting in a room', () => {
  it('is kept, and a room from before it reads as a hat a team', () => {
    const base = choicesOf(DEFAULT_SETTINGS);
    for (const outfits of MODES) {
      const picked = settingsOf({ ...base, options: { ...base.options, outfits } });
      const set = encodeSettings(picked);
      expect(set).toBe(outfits === 'team' ? '' : `outfits=${MODES.indexOf(outfits)}`);
      expect(optionsOf(decodeSettings(set)!, 7).outfits).toBe(outfits);
      expect(choicesOf(decodeSettings(set)!).options.outfits).toBe(outfits);
    }
    expect(optionsOf(decodeSettings('')!, 7).outfits).toBe('team');
    expect(optionsOf(decodeSettings('gravity=50;crates=1')!, 7).outfits).toBe('team');
    expect(DEFAULT_OPTIONS.outfits).toBe('team');
    expect(decodeSettings('outfits=4')).toBeNull();
    expect(decodeSettings('outfits=-1')).toBeNull();
  });
});

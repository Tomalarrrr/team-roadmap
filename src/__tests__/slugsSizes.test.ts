import { describe, expect, it, vi } from 'vitest';
import {
  FIELD_W,
  BUILD, DEFAULT_OPTIONS, H, KEY, ONE, SLUG_HALF_H, advance, buildHp, cloneState, explode, newGame, px, shotEnd,
  type Build, type SlugsOptions, type SlugsState,
} from '../slugsGameLogic';
import { choicesOf, decodeSettings, DEFAULT_SETTINGS, encodeSettings, optionsOf, settingsOf } from '../components/slugs/slugsSync';

const W = FIELD_W.regular;

// jsdom has no 2D canvas for the weapon icons the module draws on load.
vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  iconOf: () => '',
}));

const { hudOf } = await import('../components/slugs/SlugsGame');

const FLOOR = 400;
const PEOPLE = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];
const BUILDS: readonly Build[] = ['small', 'regular', 'large'];

const game = (sizes: SlugsOptions['sizes'], perTeam: number, startHp = 100) =>
  newGame(1, PEOPLE, perTeam, { sizes, startHp, windScale: 0, weapons: 'all', mines: 0, barrels: 0, crates: false });

const flat = (() => {
  const s = game('same', 1);
  s.terrain.fill(0);
  s.terrain.fill(1, FLOOR * W, H * W);
  Object.assign(s, { activeTeam: 0, active: 0, phase: 'turn', wind: 0, timeLeft: 99999 });
  for (const [id, x] of [300, 900].entries()) Object.assign(s.slugs[id], { x: x * ONE, y: (FLOOR - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', facing: 1 });
  return s;
})();

/** Flat land, slug 0 on its turn at x 300 and slug 1 at 900, both of one build. */
function world(build: Build): SlugsState {
  const s = cloneState(flat);
  for (const g of s.slugs) g.build = build;
  return s;
}

/** The same measured for a small, a regular and a large slug. */
const each = <T,>(measure: (build: Build) => T) => BUILDS.map(measure);

describe('which size a slug is', () => {
  const builds = (s: SlugsState, team: number) => s.teams[team].slugs.map((id) => s.slugs[id].build);

  it('is regular unless the setting says otherwise', () => {
    expect(DEFAULT_OPTIONS.sizes).toBe('same');
    expect(builds(game('same', 3), 0)).toEqual(['regular', 'regular', 'regular']);
    expect(builds(game('small', 2), 1)).toEqual(['small', 'small']);
    expect(builds(game('large', 2), 1)).toEqual(['large', 'large']);
  });

  it('is the same mix for every team, and regular for a team of one', () => {
    const mix: Record<number, Build[]> = {
      1: ['regular'],
      2: ['small', 'large'],
      3: ['small', 'large', 'regular'],
      4: ['small', 'large', 'regular', 'small'],
    };
    for (const n of [1, 2, 3, 4]) {
      const s = game('mixed', n);
      expect([builds(s, 0), builds(s, 1)]).toEqual([mix[n], mix[n]]);
    }
  });
});

describe('what a size changes', () => {
  it('health: 80, 100 and 130 of every 100, whole numbers at every setting', () => {
    const s = game('mixed', 3);
    expect(s.teams[0].slugs.map((id) => [s.slugs[id].hp, s.slugs[id].shown])).toEqual([[80, 80], [130, 130], [100, 100]]);
    expect(each((b) => buildHp(50, b))).toEqual([40, 50, 65]);
  });

  it('how far it walks in two seconds, level', () => {
    const walked = each((b) => {
      const s = world(b);
      for (let i = 0; i < 100; i++) advance(s, { keys: KEY.right });
      return px(s.slugs[0].x) - 300;
    });
    expect(walked[0] / walked[1]).toBeCloseTo(1.4, 1);
    expect(walked[2] / walked[1]).toBeCloseTo(0.75, 1);
  });

  it('and back, the same the other way', () => {
    for (const b of BUILDS) {
      const go = (keys: number, facing: 1 | -1) => {
        const s = world(b);
        s.slugs[0].facing = facing;
        for (let i = 0; i < 100; i++) advance(s, { keys });
        return Math.abs(px(s.slugs[0].x) - 300);
      };
      expect(Math.abs(go(KEY.right, 1) - go(KEY.left, -1)), b).toBeLessThanOrEqual(1);
    }
  });

  it.each(['jump', 'backjump', 'flip', 'hop'] as const)('how high and how far a %s goes', (t) => {
    const jump = (b: Build) => {
      const s = world(b);
      advance(s, { keys: 0, act: { t } });
      const off = Math.abs(s.slugs[0].vx);
      let top = FLOOR;
      for (let i = 0; i < 200 && s.slugs[0].mode !== 'stand'; i++) {
        advance(s, { keys: 0 });
        top = Math.min(top, px(s.slugs[0].y) + SLUG_HALF_H);
      }
      return { high: FLOOR - top, far: Math.abs(px(s.slugs[0].x) - 300), off };
    };
    const [small, regular, large] = BUILDS.map(jump);
    expect(small.high / regular.high).toBeGreaterThan(1.2);
    expect(large.high / regular.high).toBeLessThan(0.9);
    expect(large.high).toBeGreaterThan(8);
    expect(small.far).toBeGreaterThanOrEqual(regular.far);
    expect(regular.far).toBeGreaterThanOrEqual(large.far);
    // A hop has no speed along of its own, whatever the size.
    expect(regular.off === 0).toBe(t === 'hop');
    expect([small.off, large.off]).toEqual([115, 90].map((leap) => Math.trunc((regular.off * leap) / 100)));
  });

  it('how far it can be steered in the air', () => {
    const [small, regular, large] = each((b) => {
      const s = world(b);
      Object.assign(s.slugs[0], { mode: 'air', y: 100 * ONE, vx: 0, vy: 0 });
      for (let i = 0; i < 40; i++) advance(s, { keys: KEY.right });
      return s.slugs[0].vx;
    });
    expect(small).toBe(Math.trunc((regular * 115) / 100));
    expect(large).toBe(Math.trunc((regular * 90) / 100));
  });

  it('how fast a blast throws it, at the same distance from its body', () => {
    const [small, regular, large] = each((b) => {
      const s = world(b);
      // Off to one side, yet under the body of the narrowest.
      explode(s, 898, FLOOR + 10, 50, 48, 0);
      return s.slugs[1];
    });
    for (const along of ['vx', 'vy'] as const) {
      expect(regular[along]).not.toBe(0);
      expect(small[along] / regular[along], along).toBeCloseTo(1.25, 2);
      expect(large[along] / regular[along], along).toBeCloseTo(0.75, 2);
    }
  });

  it('where a shot meets it: over a small one’s head, into a large one’s', () => {
    const hits = (b: Build, y: number) => {
      const s = world(b);
      // A shot leaves at the shooter's own height, so the shooter is lifted to send one level with y.
      Object.assign(s.slugs[0], { build: 'regular', y: y * ONE });
      return shotEnd(s, s.slugs[0], 0, 640).stop === 'hit';
    };
    const feet = FLOOR - SLUG_HALF_H;
    const top = (b: Build) => {
      let high = 0;
      for (let up = 0; up < 40; up++) if (hits(b, feet - up)) high = up;
      return high;
    };
    const [small, regular, large] = each(top);
    // Twice the difference in half height, as every size stands on the same feet.
    expect([regular - small, large - regular]).toEqual([4, 4]);
  });

  it('and no size is kept out of a cave another fits in', () => {
    // A tunnel a regular slug's height and a little more.
    for (const b of BUILDS) {
      const s = world(b);
      for (let y = FLOOR - 60; y < FLOOR - SLUG_HALF_H * 2 - 2; y++) s.terrain.fill(1, y * W + 330, y * W + 380);
      for (let i = 0; i < 500 && px(s.slugs[0].x) < 400; i++) advance(s, { keys: KEY.right });
      expect(px(s.slugs[0].x), b).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('tiny and huge', () => {
  const ALL: readonly Build[] = ['tiny', 'small', 'regular', 'large', 'huge'];
  const builds = (s: SlugsState, team: number) => s.teams[team].slugs.map((id) => s.slugs[id].build);

  it('wild deals every size, the extremes first, the same to each team, and regular to a team of one', () => {
    const five = game('wild', 5);
    expect([builds(five, 0), builds(five, 1)]).toEqual([0, 1].map(() => ['tiny', 'huge', 'small', 'large', 'regular']));
    expect(builds(game('wild', 7), 1)).toEqual(['tiny', 'huge', 'small', 'large', 'regular', 'tiny', 'huge']);
    expect(builds(game('wild', 1), 0)).toEqual(['regular']);
    expect(builds(game('tiny', 2), 0)).toEqual(['tiny', 'tiny']);
    expect(builds(game('huge', 2), 1)).toEqual(['huge', 'huge']);
  });

  it('health 50 and 180 of every 100', () => {
    expect(ALL.map((b) => buildHp(100, b))).toEqual([50, 80, 100, 130, 180]);
    expect(ALL.map((b) => buildHp(150, b))).toEqual([75, 120, 150, 195, 270]);
  });

  it('walks, jumps and is thrown in size order', () => {
    const measure = (b: Build) => {
      const walk = world(b);
      for (let i = 0; i < 100; i++) advance(walk, { keys: KEY.right });
      const jump = world(b);
      advance(jump, { keys: 0, act: { t: 'jump' } });
      let top = FLOOR;
      for (let i = 0; i < 200 && jump.slugs[0].mode !== 'stand'; i++) {
        advance(jump, { keys: 0 });
        top = Math.min(top, px(jump.slugs[0].y) + SLUG_HALF_H);
      }
      const blast = world(b);
      explode(blast, 898, FLOOR + 10, 50, 48, 0);
      return { walked: px(walk.slugs[0].x) - 300, high: FLOOR - top, thrown: blast.slugs[1].vx };
    };
    const [tiny, small, regular, large, huge] = ALL.map(measure);
    expect(tiny.walked / regular.walked).toBeCloseTo(1.75, 1);
    expect(huge.walked / regular.walked).toBeCloseTo(0.55, 1);
    expect([tiny.high, small.high, regular.high, large.high]).toEqual([...[tiny.high, small.high, regular.high, large.high]].sort((x, y) => y - x));
    expect(large.high).toBeGreaterThan(huge.high);
    expect(huge.high).toBeGreaterThan(8);
    expect(tiny.thrown / regular.thrown).toBeCloseTo(1.6, 2);
    expect(huge.thrown / regular.thrown).toBeCloseTo(0.5, 2);
    expect(small.thrown).toBeGreaterThan(regular.thrown);
  });

  it('a shot meets a tiny slug and a huge one over their own heights', () => {
    // The target hangs in the air, clear of the floor, so every row of its body can be shot at.
    const rows = (b: Build) => {
      let n = 0;
      for (let y = FLOOR - 150; y < FLOOR - 50; y++) {
        const s = world(b);
        s.slugs[1].y = (FLOOR - 100) * ONE;
        Object.assign(s.slugs[0], { build: 'regular', y: y * ONE });
        if (shotEnd(s, s.slugs[0], 0, 640).stop === 'hit') n++;
      }
      return n;
    };
    const [tiny, regular, huge] = (['tiny', 'regular', 'huge'] as const).map(rows);
    expect([regular - tiny, huge - regular]).toEqual([2 * (BUILD.regular.halfH - BUILD.tiny.halfH), 2 * (BUILD.huge.halfH - BUILD.regular.halfH)]);
  });

  it('both get through a cave a regular slug fits', () => {
    for (const b of ['tiny', 'huge'] as const) {
      const s = world(b);
      for (let y = FLOOR - 60; y < FLOOR - SLUG_HALF_H * 2 - 2; y++) s.terrain.fill(1, y * W + 330, y * W + 380);
      for (let i = 0; i < 900 && px(s.slugs[0].x) < 400; i++) advance(s, { keys: KEY.right });
      expect(px(s.slugs[0].x), b).toBeGreaterThanOrEqual(400);
    }
  });
});

describe('sizes on screen and in a room', () => {
  it('a team’s bar is full at its own starting total', () => {
    const s = game('mixed', 2);
    const hud = hudOf(s, [0]);
    expect(hud.most).toBe(210);
    expect(hud.teams.map((t) => t.hp)).toEqual([210, 210]);
    for (const g of s.slugs) g.hp = g.shown = 50;
    expect(hudOf(s, [0]).most).toBe(210);
  });

  it('a room keeps the setting, and one from before it is regular', () => {
    for (const [n, sizes] of (['same', 'mixed', 'small', 'large', 'tiny', 'huge', 'wild'] as const).entries()) {
      const settings = settingsOf({ ...choicesOf(DEFAULT_SETTINGS), options: { ...choicesOf(DEFAULT_SETTINGS).options, sizes } });
      expect(settings.sizes).toBe(n);
      const read = decodeSettings(encodeSettings(settings))!;
      expect(choicesOf(read).options.sizes).toBe(sizes);
      expect(optionsOf(read, 7).sizes).toBe(sizes);
    }
    expect(optionsOf(decodeSettings('')!, 7).sizes).toBe('same');
    expect(decodeSettings('sizes=7')).toBeNull();
  });

  it('every size’s numbers are what the setup screen says they are', () => {
    expect(BUILDS.map((b) => [BUILD[b].hp, BUILD[b].walk, BUILD[b].leap, BUILD[b].thrown])).toEqual([
      [80, 140, 115, 125], [100, 100, 100, 100], [130, 75, 90, 75],
    ]);
  });
});

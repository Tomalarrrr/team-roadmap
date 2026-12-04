import { describe, expect, it } from 'vitest';
import { FIELD_W, H, KEY, ONE, SLUG_HALF_H, WEAPON, WEAPONS, advance, cloneState, explode, newGame, px, type Act, type SlugEvent, type SlugsState, type WeaponId } from '../slugsGameLogic';

const W = FIELD_W.regular;

const FLOOR = 400;
const BARREL_TOP = FLOOR - 16;

/** Flat land, slug 0 at x 300 on its turn with every weapon, the other three far off. */
const base = (() => {
  const s = newGame(1, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 2, { windScale: 0, weapons: 'all', barrels: 1 });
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

/** As the game lays one, with the hp the game gives it. */
const laid = base.objs.find((o) => o.kind === 'barrel')!;

const world = () => ({ ...cloneState(base), objs: [] as SlugsState['objs'] });

function stand(s: SlugsState, id: number, x: number, foot = FLOOR): void {
  Object.assign(s.slugs[id], { x: x * ONE, y: (foot - SLUG_HALF_H) * ONE, vx: 0, vy: 0, mode: 'stand', blown: false });
}

function barrel(s: SlugsState, x: number, foot = FLOOR): SlugsState['objs'][number] {
  const o = { ...laid, id: s.nextId++, x: x * ONE, y: (foot - 8) * ONE };
  s.objs.push(o);
  return o;
}

function run(s: SlugsState, n: number, keys = 0): SlugEvent[] {
  const events: SlugEvent[] = [];
  for (let i = 0; i < n; i++) {
    advance(s, { keys });
    events.push(...s.events);
  }
  return events;
}

const act = (s: SlugsState, a: Act) => {
  advance(s, { keys: 0, act: a });
  return [...s.events];
};

const bursts = (events: SlugEvent[]) => events.filter((e) => e.k === 'boom' && e.src === 'barrel').length;
const foot = (s: SlugsState, id = 0) => px(s.slugs[id].y) + SLUG_HALF_H;

/** Land under the test is steel from here on, so a blast leaves it where it was. */
const armour = (s: SlugsState) => s.terrain.fill(2, FLOOR * W, H * W);

describe('a barrel goes off', () => {
  const blasts = WEAPONS.filter((w) => WEAPON[w].damage >= 20 && WEAPON[w].crater >= 17);
  it('when a blast of any weapon meets it, and when one goes off a quarter of its crater away', () => {
    expect(blasts.length).toBeGreaterThanOrEqual(13);
    for (const w of blasts) {
      for (const off of [0, Math.trunc(WEAPON[w].crater / 4)]) {
        const s = world();
        barrel(s, 800);
        explode(s, 800 + 6 + off, FLOOR - 8, WEAPON[w].damage, WEAPON[w].crater, WEAPON[w].bias, w);
        expect(bursts(run(s, 1)), `${w} ${off} px off`).toBe(1);
        expect(s.objs).toEqual([]);
      }
    }
  });

  it('but not for a blast that does not reach it', () => {
    const s = world();
    const b = barrel(s, 800);
    const hp = b.hp;
    explode(s, 800 + 6 + WEAPON.bazooka.crater, FLOOR - 8, WEAPON.bazooka.damage, WEAPON.bazooka.crater, 0, 'bazooka');
    expect(bursts(run(s, 5))).toBe(0);
    expect(b.hp).toBe(hp);
  });

  it('for one shotgun shot, and for two handgun rounds and not one', () => {
    for (const [w, shots] of [['shotgun', 1], ['handgun', 2], ['longshot', 1]] as [WeaponId, number][]) {
      const s = world();
      barrel(s, 500);
      Object.assign(s.slugs[0], { facing: 1, aim: 0 });
      act(s, { t: 'weapon', w });
      let went = 0;
      let fired = 0;
      for (let i = 0; i < 60 && !went && fired < shots; i++) {
        const events = [...run(s, 1, i === 0 ? KEY.fire : 0)];
        fired += events.filter((e) => e.k === 'shot').length;
        went += bursts(events);
        if (fired < shots) expect(went, w).toBe(0);
      }
      expect(went, w).toBe(1);
    }
  });

  it('when it is punched, hit with a spade, burned with the blowtorch or drilled into, and not when prodded', () => {
    for (const [w, want] of [['uppercut', 1], ['spade', 1], ['blowtorch', 1], ['drill', 1], ['prod', 0]] as [WeaponId, number][]) {
      const s = world();
      if (w === 'drill') {
        barrel(s, 300);
        stand(s, 0, 300, BARREL_TOP);
      } else barrel(s, 300 + 14);
      Object.assign(s.slugs[0], { facing: 1, aim: 0 });
      act(s, { t: 'weapon', w });
      expect(bursts([...run(s, 1, KEY.fire), ...run(s, 30)]), w).toBe(want);
    }
  });

  it('is left alone by a punch thrown the other way', () => {
    const s = world();
    barrel(s, 300 + 14);
    s.slugs[0].facing = -1;
    act(s, { t: 'weapon', w: 'uppercut' });
    expect(bursts([...run(s, 1, KEY.fire), ...run(s, 30)])).toBe(0);
  });

  it('and hurts and throws the slug standing on it', () => {
    const s = world();
    const b = barrel(s, 800);
    stand(s, 2, 800, BARREL_TOP);
    b.hp = 0;
    const events = run(s, 1);
    expect(events.some((e) => e.k === 'hurt' && e.id === 2 && e.dmg > 20)).toBe(true);
    expect(s.slugs[2].vy).toBeLessThan(0);
  });
});

describe('a barrel is solid to a slug', () => {
  it('a slug jumps onto it, stays on it and walks off the far side', () => {
    const s = world();
    barrel(s, 360);
    s.slugs[0].facing = 1;
    act(s, { t: 'jump' });
    for (let i = 0; i < 200 && s.slugs[0].mode !== 'stand'; i++) run(s, 1);
    expect(s.slugs[0].mode).toBe('stand');
    expect(foot(s)).toBe(BARREL_TOP);
    const x = s.slugs[0].x;
    run(s, 100);
    expect([s.slugs[0].mode, foot(s), s.slugs[0].x]).toEqual(['stand', BARREL_TOP, x]);
    run(s, 150, KEY.right);
    expect(foot(s)).toBe(FLOOR);
    expect(px(s.slugs[0].x)).toBeGreaterThan(370);
  });

  it('a slug pressed against its side gets onto it with a jump or a hop and a push towards it', () => {
    for (const t of ['jump', 'hop'] as const) {
      const s = world();
      barrel(s, 311);
      s.slugs[0].facing = 1;
      act(s, { t });
      run(s, 4, KEY.right);
      run(s, 120);
      expect([s.slugs[0].mode, foot(s)], t).toEqual(['stand', BARREL_TOP]);
    }
  });

  it('a slug can jump again from on top of it', () => {
    const s = world();
    barrel(s, 340);
    stand(s, 0, 340, BARREL_TOP);
    act(s, { t: 'jump' });
    expect(s.slugs[0].mode).toBe('air');
    expect(s.slugs[0].vy).toBeLessThan(0);
  });

  it('a walk stops against its side, and does when there is none', () => {
    const walk = (there: boolean) => {
      const s = world();
      if (there) barrel(s, 340);
      run(s, 200, KEY.right);
      return px(s.slugs[0].x);
    };
    expect(walk(true)).toBe(340 - 11);
    expect(walk(false)).toBeGreaterThan(360);
  });

  it('a slug on it falls when it is gone', () => {
    const s = world();
    barrel(s, 800);
    stand(s, 2, 800, BARREL_TOP);
    run(s, 10);
    expect(foot(s, 2)).toBe(BARREL_TOP);
    s.objs = [];
    run(s, 60);
    expect([s.slugs[2].mode, foot(s, 2)]).toEqual(['stand', FLOOR]);
  });

  it('a slug thrown onto it comes to rest, and the turn can end', () => {
    for (const vx of [-3, -1, 0, 1, 3]) {
      for (let off = -10; off <= 10; off += 2) {
        const s = world();
        armour(s);
        barrel(s, 800);
        Object.assign(s.slugs[2], { x: (800 + off) * ONE, y: (BARREL_TOP - 60) * ONE, vx: vx * ONE, vy: 0, mode: 'air', blown: true });
        let n = 0;
        while (s.slugs[2].mode !== 'stand' && n++ < 600) run(s, 1);
        expect(s.slugs[2].mode, `${vx} ${off}`).toBe('stand');
        expect([BARREL_TOP, FLOOR], `${vx} ${off}`).toContain(foot(s, 2));
      }
    }
  });

  it('a slug a barrel fell on is not held inside it', () => {
    const s = world();
    barrel(s, 300);
    run(s, 80, KEY.right);
    expect(px(s.slugs[0].x)).toBeGreaterThan(320);
  });

  it('a slug hanging from a parachute lands on it', () => {
    const s = world();
    barrel(s, 800);
    Object.assign(s.slugs[2], { x: 800 * ONE, y: (BARREL_TOP - 80) * ONE, vx: 0, vy: 0, mode: 'chute' });
    run(s, 400);
    expect([s.slugs[2].mode, foot(s, 2)]).toEqual(['stand', BARREL_TOP]);
  });

  describe('and the land beside it, a little lower than its top, does not tilt it', () => {
    /** A slug half on a barrel and half over a shelf 2 px lower: the heights under its two sides read as steep. */
    const shelf = () => {
      const s = world();
      for (let y = BARREL_TOP + 2; y < FLOOR; y++) s.terrain.fill(1, y * W + 807, y * W + 900);
      barrel(s, 800);
      stand(s, 2, 806, BARREL_TOP);
      return s;
    };

    it('a slide onto it stops rather than being drawn down a hill that is not there', () => {
      const s = shelf();
      Object.assign(s.slugs[2], { mode: 'slide', blown: true });
      run(s, 1);
      expect([s.slugs[2].mode, s.slugs[2].x, foot(s, 2)]).toEqual(['stand', 806 * ONE, BARREL_TOP]);
    });

    it('a slug thrown straight down on it stops there, and never slides', () => {
      const s = shelf();
      Object.assign(s.slugs[2], { y: s.slugs[2].y - ONE, vy: ONE / 2, mode: 'air', blown: true });
      const modes = new Set<string>();
      for (let i = 0; i < 60; i++) {
        run(s, 1);
        modes.add(s.slugs[2].mode);
      }
      expect([...modes]).toEqual(['air', 'stand']);
      expect(s.slugs[2].x).toBe(806 * ONE);
    });

    it('a slug thrown hard down on it comes straight back up', () => {
      const s = shelf();
      Object.assign(s.slugs[2], { y: s.slugs[2].y - 20 * ONE, vy: 8 * ONE, mode: 'air', blown: true });
      for (let i = 0; i < 20 && s.slugs[2].vy > 0; i++) run(s, 1);
      expect(s.slugs[2].vy).toBeLessThan(-ONE);
      expect(s.slugs[2].vx).toBe(0);
    });
  });

  it('a walk off a ledge a little higher steps down onto it', () => {
    const s = world();
    for (let y = BARREL_TOP - 4; y < FLOOR; y++) s.terrain.fill(1, y * W + 280, y * W + 334);
    barrel(s, 340);
    stand(s, 0, 320, BARREL_TOP - 4);
    const modes = new Set<string>();
    for (let i = 0; i < 100 && px(s.slugs[0].x) < 342; i++) {
      run(s, 1, KEY.right);
      modes.add(s.slugs[0].mode);
    }
    expect(px(s.slugs[0].x)).toBeGreaterThanOrEqual(342);
    expect([foot(s), ...modes]).toEqual([BARREL_TOP, 'stand']);
  });

  it('a jetpack switched on while standing on it stays on', () => {
    const s = world();
    barrel(s, 300);
    stand(s, 0, 300, BARREL_TOP);
    act(s, { t: 'weapon', w: 'jetpack' });
    run(s, 1, KEY.fire);
    run(s, 10);
    expect([s.slugs[0].mode, foot(s)]).toEqual(['jet', BARREL_TOP]);
  });
});

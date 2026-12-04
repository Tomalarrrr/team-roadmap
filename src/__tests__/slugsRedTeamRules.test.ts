import { describe, it, expect, vi } from 'vitest';
import {
  advance, newGame, explode, fits, px, solidAt, FIELD_W, ONE, H, KEY, STEEL, SLUG_HALF_H, SLUG_HALF_W, WEAPON,
  type Input, type Obj, type SlugEvent, type SlugsState, type WeaponId,
} from '../slugsGameLogic';
import { MAP_DESIGN_IDS } from '../slugsMaps';

const W = FIELD_W.regular;

// Making a match lays a whole map, and these make many: seconds each on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const people = [{ name: 'A', control: 'human' as const }, { name: 'B', control: 'human' as const }];

/** Level ground at y=500, A's slug at x=400 facing right and to play, B's at x=800. */
function flat(per = 1): SlugsState {
  const s = newGame(1, people, per, { weapons: 'all', windScale: 0, crates: false });
  s.terrain.fill(0);
  box(s, 0, 500, W - 1, H - 1, 1);
  s.zips = [];
  s.objs = [];
  s.slugs.forEach((g, i) => {
    Object.assign(g, { x: (400 + i * 400) * ONE, y: (500 - SLUG_HALF_H) * ONE, mode: 'stand', vx: 0, vy: 0 });
  });
  s.activeTeam = 0;
  s.active = s.teams[0].slugs[0];
  s.phase = 'turn';
  s.phaseT = 0;
  s.slugs[s.active].facing = 1;
  return s;
}

function box(s: SlugsState, x0: number, y0: number, x1: number, y1: number, v: number) {
  for (let y = y0; y <= y1; y++) s.terrain.fill(v, y * W + x0, y * W + x1 + 1);
}

const barrel = (x: number, y = 491): Obj => ({
  id: 99, kind: 'barrel', x: x * ONE, y: y * ONE, vx: 0, vy: 0, rest: true, fuse: -1, delay: 0, dud: false,
  arm: 0, hp: 10, gift: null, chute: false, laid: false,
}) as Obj;

const me = (s: SlugsState) => s.slugs[s.active];
const pick = (s: SlugsState, w: WeaponId) => advance(s, { keys: 0, act: { t: 'weapon', w } });

function run(s: SlugsState, n: number, input: Input = { keys: 0 }): SlugEvent[] {
  const log: SlugEvent[] = [];
  for (let i = 0; i < n; i++) {
    advance(s, input);
    log.push(...s.events);
  }
  return log;
}

/** Pick `w`, use it, and play on until nothing is in flight. Half power for a charged one. */
function shoot(s: SlugsState, w: WeaponId): SlugEvent[] {
  pick(s, w);
  const log = run(s, WEAPON[w].use === 'charge' ? 12 : 1, { keys: KEY.fire });
  log.push(...run(s, 1));
  for (let i = 0; i < 600 && s.projs.length; i++) log.push(...run(s, 1));
  return log;
}
const hurtIds = (log: SlugEvent[]) => [...new Set(log.flatMap((e) => (e.k === 'hurt' ? [e.id] : [])))];

describe('placing by hand', () => {
  const start = (per = 1, teams = people) => newGame(1, teams, per, { placing: 'players' });

  it('runs its clock through clicks nowhere free, then takes the automatic seat', () => {
    const s = start();
    const limit = s.timeLeft;
    const first = s.active;
    run(s, limit - 1, { keys: 0, act: { t: 'target', x: 5, y: 690 } });
    expect([s.phase, s.active, s.timeLeft]).toEqual(['place', first, 1]);
    run(s, 1, { keys: 0, act: { t: 'target', x: 5, y: 690 } });
    expect(s.active).not.toBe(first);
    expect(fits(s.terrain, px(s.slugs[first].x), px(s.slugs[first].y))).toBe(true);
  });

  it('ends a two-team match when one gives up, for the other', () => {
    const s = start(2);
    const quitter = s.activeTeam;
    run(s, 1, { keys: 0, act: { t: 'surrender' } });
    expect([s.phase, s.winner]).toEqual(['over', 1 - quitter]);
  });

  it('carries on with three teams, never seating or starting the one that gave up', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const s = newGame(seed, [...people, { name: 'C', control: 'human' }], 2, { placing: 'players' });
      const quitter = s.activeTeam;
      run(s, 1, { keys: 0, act: { t: 'surrender' } });
      for (let i = 0; i < 10 && s.phase === 'place'; i++) {
        expect(s.activeTeam).not.toBe(quitter);
        run(s, 1, { keys: 0, act: { t: 'skip' } });
      }
      expect(s.phase).toBe('ready');
      expect(s.activeTeam).not.toBe(quitter);
      expect(s.slugs.filter((g) => g.alive && g.team === quitter)).toEqual([]);
    }
  });
});

describe('the end of a turn', () => {
  it('lets a team give up without its pops hurting anyone', () => {
    const s = flat();
    s.slugs[1].x = 412 * ONE;
    s.slugs[1].hp = s.slugs[1].shown = 10;
    run(s, 1, { keys: 0, act: { t: 'surrender' } });
    for (let i = 0; i < 5000 && s.phase !== 'over'; i++) run(s, 1);
    expect([s.winner, s.slugs[1].alive, s.slugs[1].hp]).toEqual([1, true, 10]);
  });

  it('still pops a slug that was killed', () => {
    const s = flat(2);
    s.slugs[1].hp = 0;
    run(s, 1, { keys: 0, act: { t: 'skip' } });
    expect(run(s, 600).filter((e) => e.k === 'boom' && e.src === 'pop').length).toBe(1);
  });

  /** Sudden death with B's next slug low enough for the first rise to cover, and the rest of B at `restY`. */
  function rising(restY: number) {
    const s = flat(2);
    s.sudden = true;
    s.terrain.fill(0);
    box(s, 0, 615, 300, H - 1, 1);
    box(s, 301, restY, W - 1, H - 1, 1);
    s.slugs.forEach((g, i) => Object.assign(g, { x: (500 + i * 200) * ONE, y: (restY - SLUG_HALF_H) * ONE }));
    const low = s.slugs[s.teams[1].slugs[0]];
    Object.assign(low, { x: 100 * ONE, y: (615 - SLUG_HALF_H) * ONE });
    s.water = 616;
    s.teams[1].last = -1;
    return { s, low };
  }

  it('drowns whoever the rising water covers before choosing who plays', () => {
    const { s, low } = rising(300);
    run(s, 1, { keys: 0, act: { t: 'skip' } });
    for (let i = 0; i < 3000 && s.phase !== 'ready'; i++) run(s, 1);
    expect(low.alive).toBe(false);
    expect([s.phase, s.activeTeam, me(s).alive]).toEqual(['ready', 1, true]);
  });

  it('ends the match when the rise takes a team’s last slug', () => {
    const { s, low } = rising(300);
    const other = s.slugs[s.teams[1].slugs[1]];
    other.alive = false;
    run(s, 1, { keys: 0, act: { t: 'skip' } });
    for (let i = 0; i < 3000 && s.phase !== 'over'; i++) run(s, 1);
    expect([low.alive, s.phase, s.winner]).toEqual([false, 'over', 0]);
  });
});

describe('crates', () => {
  /** Whether a crate, 6 px either way, has no land in it. */
  const clear = (s: SlugsState, x: number, y: number) => {
    for (let dy = -6; dy < 6; dy++) for (let dx = -6; dx <= 6; dx++) if (solidAt(s.terrain, x + dx, y + dy)) return false;
    return true;
  };

  it.each(MAP_DESIGN_IDS)('drop in clear air on %s', (map) => {
    let seen = 0;
    for (let seed = 1; seed <= 3; seed++) {
      const s = newGame(seed, people, 2, { map });
      for (let turn = 0; turn < 14 && s.phase !== 'over'; turn++) {
        run(s, 1, { keys: 0, act: { t: 'skip' } });
        for (let i = 0; i < 3000; i++) {
          if ((s.phase as string) === 'over' || (s.phase === 'ready' && s.phaseT > 0)) break;
          const had = s.objs.length;
          run(s, 1);
          const crate = s.events.some((e) => e.k === 'crate') && s.objs.length > had ? s.objs[s.objs.length - 1] : null;
          if (!crate) continue;
          seen++;
          expect(clear(s, px(crate.x), px(crate.y)), `${map} ${px(crate.x)},${px(crate.y)}`).toBe(true);
        }
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

describe('shots at close quarters', () => {
  const guns: WeaponId[] = ['shotgun', 'longshot', 'handgun'];
  const bursting: WeaponId[] = ['bazooka', 'borer'];

  it.each(guns.flatMap((w) => [0, 2, 4, 8, 14].map((dx) => [w, dx] as const)))('%s hits a slug %i px ahead', (w, dx) => {
    const s = flat();
    s.slugs[1].x = (400 + dx) * ONE;
    expect(hurtIds(shoot(s, w))).toContain(1);
  });

  it.each(guns.flatMap((w) => [2, 4, 5].map((dx) => [w, dx] as const)))('%s leaves a slug %i px behind alone', (w, dx) => {
    const s = flat();
    s.slugs[1].x = (400 - dx) * ONE;
    expect(hurtIds(shoot(s, w))).toEqual([]);
  });

  it.each(bursting.flatMap((w) => [0, 2, 4, 8, 14].map((dx) => [w, dx] as const)))('%s bursts on a slug %i px ahead', (w, dx) => {
    const s = flat();
    s.slugs[1].x = (400 + dx) * ONE;
    expect(hurtIds(shoot(s, w))).toContain(1);
  });

  it('throws a grenade against a wall it is touching without putting it in the rock', () => {
    const s = flat();
    box(s, 405, 300, 600, 499, 1);
    pick(s, 'grenade');
    run(s, 12, { keys: KEY.fire });
    run(s, 1);
    expect(s.projs.length).toBe(1);
    for (let i = 0; i < 60 && s.projs.length; i++) {
      expect(px(s.projs[0].x)).toBeLessThan(405);
      run(s, 1);
    }
  });

  it('sets a snail down in the open when the slug faces a wall', () => {
    const s = flat();
    box(s, 405, 300, 600, 499, 1);
    pick(s, 'snail');
    run(s, 1, { keys: KEY.fire });
    const xs = new Set<number>();
    for (let i = 0; i < 100 && s.projs.length; i++) {
      xs.add(px(s.projs[0].x));
      run(s, 1);
    }
    expect(Math.max(...xs)).toBeLessThan(405);
    expect(xs.size).toBeGreaterThan(5);
  });

  it.each(['bazooka', 'homing'] as WeaponId[])('lowers a %s being wound up when it is picked again, spending nothing', (w) => {
    const s = flat();
    pick(s, w);
    run(s, 1, { keys: 0, act: { t: 'target', x: 700, y: 480 } });
    const { mark } = s;
    const left = s.teams[0].ammo[w];
    run(s, 10, { keys: KEY.fire });
    expect(s.charging).toBe(true);
    run(s, 1, { keys: KEY.fire, act: { t: 'weapon', w } });
    run(s, 5, { keys: KEY.fire });
    run(s, 1);
    expect([s.charging, s.power, s.projs.length, s.teams[0].ammo[w]]).toEqual([false, 0, 0, left]);
    expect(s.mark).toEqual(mark);
    run(s, 2, { keys: KEY.fire });
    expect(s.charging).toBe(true);
  });

  it('keeps winding up when another weapon is picked', () => {
    const s = flat();
    pick(s, 'bazooka');
    run(s, 10, { keys: KEY.fire });
    run(s, 1, { keys: KEY.fire, act: { t: 'weapon', w: 'shotgun' } });
    expect([s.charging, s.weapon]).toEqual([true, 'bazooka']);
  });

  it('loses the shot being wound up when thrown off its feet', () => {
    const s = flat();
    pick(s, 'bazooka');
    run(s, 10, { keys: KEY.fire });
    const hp = me(s).hp;
    // Outside the crater, so unhurt, and a big enough blast that its shove beats a standing slug's grip.
    explode(s, 340, 492, 200, 48, 0, 'barrel');
    expect([me(s).blown, me(s).hp, s.phase]).toEqual([true, hp, 'turn']);
    run(s, 2, { keys: KEY.fire });
    run(s, 1);
    expect([s.charging, s.power, s.projs.length]).toEqual([false, 0, 0]);
  });
});

describe('land and steel in the way', () => {
  it('stops the borer at steel, and not at rock', () => {
    const through = (kind: number) => {
      const s = flat();
      box(s, 440, 300, 520, 499, kind);
      s.slugs[1].x = 528 * ONE;
      return hurtIds(shoot(s, 'borer'));
    };
    expect(through(STEEL)).not.toContain(1);
    expect(through(1)).toContain(1);
  });

  it('stops the borer at a plate one px thick', () => {
    for (let x = 440; x < 452; x++) {
      const s = flat();
      box(s, 430, 300, 520, 499, 1);
      box(s, x, 300, x, 499, STEEL);
      s.slugs[1].x = 528 * ONE;
      expect(hurtIds(shoot(s, 'borer')), `plate at ${x}`).not.toContain(1);
    }
  });

  it.each(['uppercut', 'spade', 'prod'] as WeaponId[])('%s does not reach through a wall, but does over a low lump', (w) => {
    const reach = (top: number) => {
      const s = flat();
      s.slugs[1].x = 414 * ONE;
      box(s, 406, top, 407, 499, 1);
      const was = { x: s.slugs[1].x, y: s.slugs[1].y };
      pick(s, w);
      run(s, 1, { keys: KEY.fire });
      run(s, 2);
      return s.slugs[1].x !== was.x || s.slugs[1].y !== was.y;
    };
    expect(reach(400)).toBe(false);
    expect(reach(496)).toBe(true);
  });
});

describe('digging tools', () => {
  it('drops the slug off the edge of the ground instead of torching across the air', () => {
    const s = flat();
    box(s, 450, 400, W - 1, H - 1, 0);
    me(s).x = 440 * ONE;
    const { y } = me(s);
    pick(s, 'blowtorch');
    run(s, 1, { keys: KEY.fire });
    let far = 0;
    for (let i = 0; i < 260 && s.using; i++) {
      run(s, 1);
      far = px(me(s).x);
    }
    expect(far).toBeLessThanOrEqual(450 + SLUG_HALF_W + 2);
    run(s, 10);
    expect(me(s).y).toBeGreaterThan(y);
  });

  it.each([-30, 0, 30])('keeps torching through solid rock aimed %i degrees', (aim) => {
    const s = flat();
    box(s, 410, 200, W - 1, H - 1, 1);
    pick(s, 'blowtorch');
    me(s).aim = aim;
    run(s, 1, { keys: KEY.fire });
    run(s, 80);
    expect(s.using?.w).toBe('blowtorch');
    expect(px(me(s).x)).toBeGreaterThan(425);
  });

  it('stops the drill once it is through, and keeps it going in rock', () => {
    const through = (floor: number) => {
      const s = flat();
      box(s, 0, floor, W - 1, H - 1, 0);
      pick(s, 'drill');
      run(s, 1, { keys: KEY.fire });
      run(s, 60);
      return s.using?.w;
    };
    expect(through(512)).toBeUndefined();
    expect(through(H - 1)).toBe('drill');
  });
});

describe('the rope', () => {
  it('spends a shot on a miss', () => {
    const s = flat();
    pick(s, 'rope');
    me(s).aim = 60;
    let misses = 0;
    for (let i = 0; i < 40; i++) misses += run(s, 1, { keys: i % 2 ? 0 : KEY.fire }).filter((e) => e.k === 'rope').length;
    expect([misses, s.ropeShots]).toEqual([2, 0]);
  });

  const hung = () => {
    const s = flat();
    box(s, 380, 300, 560, 320, 1);
    pick(s, 'rope');
    me(s).aim = 60;
    run(s, 1, { keys: KEY.fire });
    return s;
  };

  it('lets go when the land it hangs from is gone, and not before', () => {
    const s = hung();
    run(s, 20);
    expect(me(s).mode).toBe('rope');
    box(s, 380, 290, 560, 330, 0);
    run(s, 1);
    expect([me(s).mode, s.rope]).toEqual(['air', null]);
  });

  it('runs straight from the corner before when a corner it bends round is gone', () => {
    const s = hung();
    const anchor = { ...s.rope!.pts[0] };
    s.rope!.pts.push({ ...anchor, x: anchor.x - 30, y: anchor.y + 30 });
    const { len } = s.rope!;
    run(s, 1);
    expect(s.rope!.pts.map((p) => [p.x, p.y])).toEqual([[anchor.x, anchor.y]]);
    expect(Math.abs(px(s.rope!.len - len) - 42)).toBeLessThanOrEqual(2);
  });
});

describe('where a tool may be put', () => {
  it('refuses a teleport into a barrel and allows one beside it', () => {
    const to = (x: number) => {
      const s = flat();
      s.objs.push(barrel(600));
      pick(s, 'teleport');
      run(s, 1, { keys: 0, act: { t: 'target', x, y: 491 } });
      return px(s.slugs[0].x);
    };
    expect(to(600)).toBe(400);
    expect(to(640)).toBe(640);
  });

  it('refuses a girder centred off the map and allows one at its edge', () => {
    const at = (x: number) => {
      const s = flat();
      me(s).x = 10 * ONE;
      pick(s, 'girder');
      run(s, 1, { keys: 0, act: { t: 'target', x, y: 450 } });
      return s.terrain.some((v) => v === 2);
    };
    expect(at(-1)).toBe(false);
    expect(at(2)).toBe(true);
  });
});

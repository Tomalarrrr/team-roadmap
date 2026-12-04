import { describe, expect, it } from 'vitest';
import { advance, newGame, ONE } from '../slugsGameLogic';
import type { Obj, Proj, SlugsState } from '../slugsGameLogic';
import {
  DEATH_GAP, JELLY_MS, POPUP_IN_MS, danger, gaze, hop, jelly, popSwell, popupScale, popupSize, reactions,
} from '../components/slugs/slugMood';
import { rebound } from '../components/slugs/slugFx';

const game = (perTeam = 3) =>
  newGame(5, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], perTeam);

const ids = (s: SlugsState, team: number) => s.slugs.filter((slug) => slug.team === team).map((slug) => slug.id);

describe('reactions', () => {
  it("cheers the shooter's side and makes the victim's teammates groan", () => {
    const s = game();
    s.activeTeam = 0;
    const victim = ids(s, 1)[0];
    const out = reactions({ k: 'hurt', id: victim, dmg: 30 }, s);
    expect(out.filter((r) => r.mood === 'glad').map((r) => r.id).sort()).toEqual(ids(s, 0).sort());
    expect(out.filter((r) => r.mood === 'dismayed').map((r) => r.id).sort()).toEqual(ids(s, 1).filter((id) => id !== victim).sort());
    expect(out.some((r) => r.id === victim)).toBe(false);
  });

  it('a hit on its own side only groans, and nobody cheers', () => {
    const s = game();
    s.activeTeam = 0;
    const victim = ids(s, 0)[1];
    const out = reactions({ k: 'hurt', id: victim, dmg: 10 }, s);
    expect(out.map((r) => r.mood)).toEqual(['dismayed', 'dismayed']);
    expect(out.map((r) => r.id).sort()).toEqual(ids(s, 0).filter((id) => id !== victim).sort());
  });

  it('leaves out the dead and those already out of health', () => {
    const s = game();
    s.activeTeam = 0;
    const [a, b] = ids(s, 0);
    s.slugs[a].alive = false;
    s.slugs[b].hp = 0;
    const out = reactions({ k: 'hurt', id: ids(s, 1)[0], dmg: 30 }, s);
    expect(out.map((r) => r.id)).not.toContain(a);
    expect(out.map((r) => r.id)).not.toContain(b);
    expect(out.filter((r) => r.mood === 'glad')).toHaveLength(1);
  });

  it("nobody reacts to salt's loss after a turn; a hard landing dazes only the slug that landed", () => {
    const s = game();
    expect(reactions({ k: 'hurt', id: 1, dmg: 5, salted: true }, s)).toEqual([]);
    expect(reactions({ k: 'fall', id: 2, dmg: 7 }, s)).toEqual([{ id: 2, mood: 'dazed' }]);
    expect(reactions({ k: 'fall', id: 2, dmg: 0 }, s)).toEqual([]);
    expect(reactions({ k: 'jump', id: 2 }, s)).toEqual([]);
  });
});

describe('danger', () => {
  const shell = (s: SlugsState, dx: number, vx: number, extra: Partial<Proj> = {}): Proj => {
    const slug = s.slugs[0];
    const p = {
      id: 1, kind: 'shell', x: slug.x + dx * ONE, y: slug.y, vx: vx * ONE, vy: 0, fuse: -1, bounce: 0, wind: true, damage: 50,
      crater: 48, bias: 0, owner: 3, free: true, rest: false, age: 10, life: -1, stuck: null, on: 0, tx: 0, ty: 0, dir: 1, dig: 0, hops: 0,
      ...extra,
    } as Proj;
    s.projs = [p];
    return p;
  };

  it('rises as a shell coming closer gets nearer, and is 0 once it is past or beyond its crater and a little more', () => {
    const s = game();
    shell(s, 60, -10);
    const far = danger(s, s.slugs[0]);
    shell(s, 20, -10);
    const near = danger(s, s.slugs[0]);
    expect(far).toBeCloseTo(1 - 60 / 72, 5);
    expect(near).toBeCloseTo(1 - 20 / 72, 5);
    shell(s, 20, 10);
    expect(danger(s, s.slugs[0])).toBe(0);
    shell(s, 80, -10);
    expect(danger(s, s.slugs[0])).toBe(0);
  });

  it('counts a still fused shell whichever way it last moved, and nothing that does not explode', () => {
    const s = game();
    shell(s, 30, 10, { rest: true, fuse: 100 });
    expect(danger(s, s.slugs[0])).toBeCloseTo(1 - 30 / 72, 5);
    shell(s, 10, -10, { crater: 0 });
    expect(danger(s, s.slugs[0])).toBe(0);
  });

  it('counts a tripped mine and a burning drum, not a dud, a sleeping mine or a whole drum', () => {
    const s = game();
    s.projs = [];
    const slug = s.slugs[0];
    const obj = (o: Partial<Obj>): Obj => ({
      id: 9, kind: 'mine', x: slug.x + 25 * ONE, y: slug.y, vx: 0, vy: 0, rest: true, fuse: -1, delay: 100, dud: false, arm: 0, hp: 1,
      gift: null, chute: false, laid: false, ...o,
    });
    s.objs = [obj({ fuse: 40 })];
    expect(danger(s, slug)).toBeCloseTo(0.5, 5);
    s.objs = [obj({ fuse: 40, dud: true })];
    expect(danger(s, slug)).toBe(0);
    s.objs = [obj({})];
    expect(danger(s, slug)).toBe(0);
    s.objs = [obj({ kind: 'barrel', hp: 0 })];
    expect(danger(s, slug)).toBeCloseTo(0.5, 5);
    s.objs = [obj({ kind: 'barrel', hp: 30 })];
    expect(danger(s, slug)).toBe(0);
  });
});

describe('gaze', () => {
  it('points along world directions, y down', () => {
    expect(gaze(0, 0, 50, 0)).toEqual({ x: 1, y: 0 });
    expect(gaze(0, 0, 0, -50)).toEqual({ x: 0, y: -1 });
    expect(gaze(0, 0, -50, 0)).toEqual({ x: -1, y: 0 });
  });

  it('snaps to one of sixteen directions, so a small move leaves the eyes where they were', () => {
    expect(gaze(0, 0, 100, 3)).toEqual(gaze(0, 0, 100, -3));
    expect(gaze(0, 0, 100, 100)).toEqual({ x: 0.707, y: 0.707 });
    expect(gaze(0, 0, 100, 30)).not.toEqual(gaze(0, 0, 100, 0));
  });

  it('looks at nothing right on top of the eyes', () => {
    expect(gaze(10, 10, 13, 12)).toBeNull();
  });
});

describe('body motion', () => {
  const most = (dmg: number) => Math.max(...Array.from({ length: JELLY_MS }, (_, ms) => Math.abs(jelly(ms, dmg).rot)));

  it('a hit wobbles, harder for more damage, and is still by JELLY_MS', () => {
    expect(most(60)).toBeGreaterThan(most(5));
    expect(most(5)).toBeGreaterThan(0.03);
    expect(most(60)).toBeLessThanOrEqual(0.2);
    expect(jelly(JELLY_MS, 60)).toEqual({ rot: 0, squash: 0 });
    expect(jelly(-1, 60)).toEqual({ rot: 0, squash: 0 });
  });

  it('a cheer is two hops, the second lower, then stands', () => {
    expect(hop(0)).toBe(0);
    expect(hop(130)).toBeCloseTo(3, 5);
    expect(hop(390)).toBeCloseTo(1.8, 5);
    expect(hop(520)).toBe(0);
    expect(hop(2000)).toBe(0);
  });

  it('a damage number lands at 1.6 times its size and settles to it; heavier hits print bigger', () => {
    expect(popupScale(0)).toBeCloseTo(1.6, 5);
    expect(popupScale(POPUP_IN_MS / 2)).toBeCloseTo(1.15, 5);
    expect(popupScale(POPUP_IN_MS)).toBe(1);
    expect(popupSize(4)).toBe(15);
    expect(popupSize(35)).toBe(20);
    expect(popupSize(500)).toBe(24);
  });
});

describe('popSwell', () => {
  it("swells the next slug to pop over the rules' gap, up to the tick it pops, and no other", () => {
    const s = game();
    const [first, second] = ids(s, 1);
    for (const id of [first, second]) {
      s.slugs[id].hp = 0;
      s.slugs[id].shown = 0;
    }
    s.phase = 'deaths';
    s.phaseT = 0;
    let before = -1;
    let other = -1;
    let poppedAt = -1;
    for (let i = 0; i < DEATH_GAP * 2 && poppedAt < 0; i++) {
      before = popSwell(s, s.slugs[first]);
      other = popSwell(s, s.slugs[second]);
      advance(s, { keys: 0 });
      if (s.events.some((e) => e.k === 'die' && e.id === first)) poppedAt = s.phaseT;
    }
    expect(poppedAt).toBe(DEATH_GAP);
    expect(before).toBeCloseTo((DEATH_GAP - 1) / DEATH_GAP, 5);
    expect(other).toBe(0);
    expect(popSwell(s, s.slugs[first])).toBe(0);
  });

  it('is 0 outside the deaths phase', () => {
    const s = game();
    s.slugs[0].hp = 0;
    s.phaseT = 20;
    expect(popSwell(s, s.slugs[0])).toBe(0);
  });
});

describe('rebound', () => {
  it('a chunk landing fast skips up at a third of its speed, slowed along the ground', () => {
    const r = rebound(100, 300, 0)!;
    expect(r.vx).toBeCloseTo(60, 5);
    expect(r.vy).toBeCloseTo(-114, 5);
  });

  it('lies still when it lands slowly or has bounced twice', () => {
    expect(rebound(100, 100, 0)).toBeNull();
    expect(rebound(100, 300, 2)).toBeNull();
    expect(rebound(100, 300, 1)).not.toBeNull();
  });

  it('settles within a few bounces from the fastest fall a chunk can make', () => {
    let v = { vx: 0, vy: 900 };
    let hops = 0;
    for (let next = rebound(v.vx, v.vy, hops); next; next = rebound(v.vx, -v.vy, hops)) {
      v = next;
      hops++;
    }
    expect(hops).toBe(2);
  });
});

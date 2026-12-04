import { beforeAll, describe, expect, it, vi } from 'vitest';
import { px } from '../slugsGameLogic';
import type { WeaponId } from '../slugsGameLogic';
import { load, makeScene } from './slugsRedTeamHelp';

vi.mock('phaser', async () => (await import('./slugsRedTeamHelp')).fakePhaser);

vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

beforeAll(async () => {
  await load();
});

describe('the camera when a turn ends with nothing fired', () => {
  it('holds on the slug after a skip', async () => {
    const p = await makeScene();
    p.runTo('turn');
    const slug = p.scene.state.slugs[p.scene.state.active];
    p.tick({ keys: 0, act: { t: 'skip' } });
    expect(p.scene.state.phase).toBe('settle');
    expect(p.scene.cameraGoal(p.now())).toEqual({ x: px(slug.x), y: px(slug.y), fast: false });
  });

  it('holds on the slug, not on a blast of an earlier turn', async () => {
    const p = await makeScene();
    p.runTo('ready');
    p.scene.boomAt = { x: 1500, y: 222, t: p.now(), sx: 0, sy: 0 };
    p.tick({ keys: 0, act: { t: 'skip' } });
    p.runTo('settle');
    p.runTo('ready');
    p.tick({ keys: 0, act: { t: 'skip' } });
    const slug = p.scene.state.slugs[p.scene.state.active];
    expect(p.scene.cameraGoal(p.now()).x).toBe(px(slug.x));
  });

  it('holds on this turn’s blast once there was one', async () => {
    const p = await makeScene();
    p.runTo('turn');
    p.scene.boomAt = { x: 700, y: 222, t: p.now(), sx: 0, sy: 0 };
    p.tick({ keys: 0, act: { t: 'skip' } });
    expect(p.scene.cameraGoal(p.now() + 2000)).toEqual({ x: 700, y: 222, fast: false });
  });
});

describe('a press on the field', () => {
  const tap = (p: Awaited<ReturnType<typeof makeScene>>, x: number, y: number) => {
    p.mouse('pointerdown', x, y);
    p.mouse('pointerup', x, y);
  };

  it('picks the point with one finger', async () => {
    const p = await makeScene();
    p.armed('airstrike');
    tap(p, 500, 100);
    expect(p.acts).toEqual([{ t: 'target', x: 900, y: 150 }]);
  });

  it('picks nothing with two, whichever lifts first', async () => {
    const p = await makeScene();
    p.armed('airstrike');
    p.mouse('pointerdown', 400, 100, { id: 1 });
    p.mouse('pointerdown', 600, 100, { id: 2 });
    p.mouse('pointerup', 400, 100, { id: 1 });
    p.mouse('pointerup', 600, 100, { id: 2 });
    expect(p.acts).toEqual([]);
    tap(p, 500, 100);
    expect(p.acts).toHaveLength(1);
  });

  it('picks nothing with a finger put down while another pans', async () => {
    const p = await makeScene();
    p.armed('airstrike');
    p.mouse('pointerdown', 400, 100, { id: 1 });
    p.mouse('pointermove', 480, 100, { id: 1 });
    p.mouse('pointerdown', 600, 100, { id: 2 });
    p.mouse('pointerup', 600, 100, { id: 2 });
    p.mouse('pointerup', 480, 100, { id: 1 });
    expect(p.acts).toEqual([]);
  });

  it('places no slug with two fingers', async () => {
    const p = await makeScene({ placing: 'players' });
    expect(p.scene.state.phase).toBe('place');
    p.mouse('pointerdown', 400, 100, { id: 1 });
    p.mouse('pointerdown', 600, 100, { id: 2 });
    p.mouse('pointerup', 400, 100, { id: 1 });
    p.mouse('pointerup', 600, 100, { id: 2 });
    expect(p.acts).toEqual([]);
  });

  it('opens the weapons and fires nothing on Ctrl+click', async () => {
    const p = await makeScene();
    p.armed('airstrike');
    p.mouse('pointerdown', 500, 100, { ctrlKey: true });
    p.mouse('contextmenu', 500, 100, { ctrlKey: true });
    p.mouse('pointerup', 500, 100, { ctrlKey: true });
    expect(p.menu).toHaveBeenCalledTimes(1);
    expect(p.acts).toEqual([]);
    tap(p, 500, 100);
    expect(p.acts).toHaveLength(1);
  });

  it('picks again after a press whose release went to the menu', async () => {
    const p = await makeScene();
    p.armed('airstrike');
    p.mouse('pointerdown', 500, 100, { ctrlKey: true });
    p.mouse('contextmenu', 500, 100, { ctrlKey: true });
    tap(p, 500, 100);
    expect(p.acts).toEqual([{ t: 'target', x: 900, y: 150 }]);
  });
});

/** Ready for a turn with `w` in hand. */
async function readyWith(w: WeaponId) {
  const p = await makeScene();
  p.armed(w);
  const team = p.scene.state.activeTeam;
  do {
    p.tick({ keys: 0, act: { t: 'skip' } });
    p.runTo('ready');
  } while (p.scene.state.activeTeam !== team);
  p.acts.length = 0;
  return p;
}

describe('the moment before a turn starts', () => {
  it('takes a click on the field, and the rules set the weapon off on it', async () => {
    const p = await readyWith('airstrike');
    p.mouse('pointerdown', 500, 100);
    p.mouse('pointerup', 500, 100);
    expect(p.acts).toEqual([{ t: 'target', x: 900, y: 150 }]);
    p.tick({ keys: 0, act: p.acts[0] });
    expect(p.scene.state.projs.map((x) => x.kind)).toEqual(Array(5).fill('missile'));
  });

  it('marks a homing missile’s point, the rules starting the turn with it', async () => {
    const p = await readyWith('homing');
    p.mouse('pointerdown', 500, 100);
    p.mouse('pointerup', 500, 100);
    p.tick({ keys: 0, act: p.acts[0] });
    expect(p.scene.state.phase).toBe('turn');
    expect(p.scene.state.mark).toEqual({ x: 900, y: 150 });
  });

  it('places a girder in reach', async () => {
    const p = await readyWith('girder');
    const slug = p.scene.state.slugs[p.scene.state.active];
    p.tick({ keys: 0, act: { t: 'target', x: px(slug.x), y: px(slug.y) - 60 } });
    expect(p.scene.state.phase).toBe('retreat');
    expect(p.scene.state.events.map((e) => e.k)).toContain('girder');
  });

  it('shows where a click would land', async () => {
    const p = await readyWith('airstrike');
    const at: number[] = [];
    p.scene.overlay = { clear() {} };
    p.scene.drawRopeLine = () => {};
    p.scene.crosshair = (_g: object, x: number, y: number) => at.push(x, y);
    p.scene.pointer = { x: 500, y: 100 };
    p.scene.drawOverlay();
    expect(at).toEqual([900, 150]);
  });

  it('takes no click on another machine’s turn', async () => {
    const p = await readyWith('airstrike');
    Object.assign(p.mine, { length: 0 });
    p.mouse('pointerdown', 500, 100);
    p.mouse('pointerup', 500, 100);
    expect(p.acts).toEqual([]);
  });
});

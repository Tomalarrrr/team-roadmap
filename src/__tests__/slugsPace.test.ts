import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { load, makeScene } from './slugsRedTeamHelp';

vi.mock('phaser', async () => (await import('./slugsRedTeamHelp')).fakePhaser);

vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

beforeAll(async () => {
  await load();
});

interface Paced {
  watchPace(time: number, delta: number): void;
  lean: boolean;
  fx: { lean?: boolean };
  setRes: Mock<(full: boolean) => void>;
  pace: { rules: number };
}

/** A scene whose frames are fed by hand: `run` draws `ms` of them, each `frame` ms long with `rules` ms of it spent in the rules. */
async function paced() {
  const scene = (await makeScene()).scene as unknown as Paced;
  scene.setRes = vi.fn<(full: boolean) => void>();
  let now = 0;
  const run = (ms: number, frame: number, rules = 0) => {
    for (const end = now + ms; now < end; now += frame) {
      scene.pace.rules += rules;
      scene.watchPace(now, frame);
    }
  };
  return { scene, run };
}

const FAST = 16;
const SLOW = 30;
/** The first three seconds are never judged. */
const LOADING = 3000;

describe('the picture given up for speed', () => {
  it('keeps everything while frames are quick', async () => {
    const { scene, run } = await paced();
    run(LOADING + 60000, FAST);
    expect(scene.lean).toBe(false);
    expect(scene.setRes.mock.calls).toEqual([]);
  });

  it('goes lean after two slow spans and leaves the resolution alone', async () => {
    const { scene, run } = await paced();
    run(LOADING + 3900, SLOW);
    expect(scene.lean).toBe(false);
    run(300, SLOW);
    expect(scene.lean).toBe(true);
    expect(scene.fx.lean).toBe(true);
    expect(scene.setRes.mock.calls).toEqual([]);
  });

  it('lowers the resolution only when the lean tier is slow as well', async () => {
    const { scene, run } = await paced();
    run(LOADING + 4200, SLOW);
    run(3700, SLOW);
    expect(scene.setRes.mock.calls).toEqual([]);
    run(600, SLOW);
    expect(scene.setRes.mock.calls).toEqual([[false]]);
  });

  it('keeps the resolution when the lean tier put the pace right', async () => {
    const { scene, run } = await paced();
    run(LOADING + 4200, SLOW);
    run(120000, FAST);
    expect(scene.lean).toBe(true);
    expect(scene.setRes.mock.calls).toEqual([]);
  });

  it('is not moved by one slow span', async () => {
    const { scene, run } = await paced();
    run(LOADING + 2100, SLOW);
    run(2100, FAST);
    run(2100, SLOW);
    run(2100, FAST);
    expect(scene.lean).toBe(false);
  });

  it('does not count the time the rules took', async () => {
    const { scene, run } = await paced();
    run(LOADING + 30000, 40, 25);
    expect(scene.lean).toBe(false);
    expect(scene.setRes.mock.calls).toEqual([]);
  });

  it('counts a frame that is slow beyond the rules’ share of it', async () => {
    const { scene, run } = await paced();
    run(LOADING + 4200, 40, 10);
    expect(scene.lean).toBe(true);
  });

  it('does not judge a tab that was hidden', async () => {
    const { scene, run } = await paced();
    run(LOADING + 30000, 300);
    expect(scene.lean).toBe(false);
  });

  it('tries the full resolution again after half a minute, once', async () => {
    const { scene, run } = await paced();
    run(LOADING + 8400, SLOW);
    expect(scene.setRes.mock.calls).toEqual([[false]]);
    run(28000, FAST);
    expect(scene.setRes.mock.calls).toEqual([[false]]);
    run(4000, FAST);
    expect(scene.setRes.mock.calls).toEqual([[false], [true]]);
    run(120000, FAST);
    expect(scene.setRes.mock.calls).toEqual([[false], [true]]);
  });

  it('stays low when the second go is slow too', async () => {
    const { scene, run } = await paced();
    run(LOADING + 8400, SLOW);
    run(32000, FAST);
    expect(scene.setRes.mock.calls).toEqual([[false], [true]]);
    run(LOADING + 4200, SLOW);
    expect(scene.setRes.mock.calls).toEqual([[false], [true], [false]]);
    run(120000, FAST);
    run(20000, SLOW);
    expect(scene.setRes.mock.calls).toEqual([[false], [true], [false]]);
  });

  it('does not take the second go while frames are still slow', async () => {
    const { scene, run } = await paced();
    run(LOADING + 8400, SLOW);
    run(60000, SLOW);
    expect(scene.setRes.mock.calls).toEqual([[false]]);
  });
});

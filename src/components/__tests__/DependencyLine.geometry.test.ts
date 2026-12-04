import { describe, it, expect } from 'vitest';
import { backwardDependencyCorners, projectAnchorY, heightForSize } from '../../utils/capacity';
import type { ProjectSize } from '../../types';

/**
 * Regression guard for the dependency-arrow vertical anchor.
 *
 * Pills are 20 / 32 / 46 / 62 px tall (Small / Medium / Large / Full Time). The
 * arrow endpoint must sit at the *centre* of each pill, i.e. stackTop + height/2.
 *
 * An older version anchored at a fixed `BAR_HEIGHT / 2 = 26` regardless of size,
 * which put the endpoint below a Small pill and well above the centre of a Full
 * Time one. These tests fail against that constant.
 */
describe('projectAnchorY (dependency endpoint vertical centre)', () => {
  const laneOffset = 200;
  const stackOffset = 8; // LANE_PADDING, top of the lane

  it('centres the endpoint on the pill for every size', () => {
    const cases: Array<[ProjectSize, number]> = [
      ['small', 20],
      ['medium', 32],
      ['large', 46],
      ['full-time', 62],
    ];
    for (const [size, height] of cases) {
      expect(heightForSize(size)).toBe(height);
      expect(projectAnchorY(size, laneOffset, stackOffset)).toBe(
        laneOffset + stackOffset + height / 2,
      );
    }
  });

  it('produces a DIFFERENT centre per size (the old fixed 26 did not)', () => {
    const small = projectAnchorY('small', laneOffset, stackOffset);
    const fullTime = projectAnchorY('full-time', laneOffset, stackOffset);
    // Small centre is at +10, Full Time at +31 from the pill top.
    expect(fullTime - small).toBe((62 - 20) / 2);
    expect(small).toBe(laneOffset + stackOffset + 10);
  });

  it('falls back to the Small height for a missing/unknown size', () => {
    expect(projectAnchorY(undefined, laneOffset, stackOffset)).toBe(laneOffset + stackOffset + 10);
    expect(projectAnchorY('xl' as unknown as ProjectSize, laneOffset, stackOffset)).toBe(
      laneOffset + stackOffset + 10,
    );
  });

  it('adds lane and stack offsets to the centre', () => {
    // Medium centre = height/2 = 32/2 = 16.
    expect(projectAnchorY('medium', 500, 90)).toBe(500 + 90 + 16);
  });
});

describe('backwardDependencyCorners (target starts left of the source end)', () => {
  const gap = 16;

  it('runs back above a target that sits below the source, clear of the pill', () => {
    const from = { x: 600, y: 100, height: 28 };
    const to = { x: 200, y: 400, height: 62 };
    const corners = backwardDependencyCorners(from, to, gap);
    expect(corners).toEqual([
      { x: 616, y: 100 },
      { x: 616, y: 367 },
      { x: 184, y: 367 },
      { x: 184, y: 400 },
    ]);
    // 367 is above the pill's top edge (400 - 31 = 369), so the run never
    // crosses the pill it points at.
    expect(corners[1].y).toBeLessThan(to.y - to.height / 2);
  });

  it('runs back below a target that sits above the source', () => {
    const corners = backwardDependencyCorners({ x: 600, y: 400, height: 28 }, { x: 200, y: 100, height: 28 }, gap);
    expect(corners[1]).toEqual({ x: 616, y: 116 });
    expect(corners[2]).toEqual({ x: 184, y: 116 });
  });

  it('loops beneath the taller pill when both share a row', () => {
    const corners = backwardDependencyCorners({ x: 600, y: 100, height: 28 }, { x: 200, y: 117, height: 62 }, gap);
    expect(corners[1].y).toBe(150);
    expect(corners[2].y).toBe(150);
  });
});

import { describe, expect, it } from 'vitest';
import { FIELD_W, H, ONE, advance, explode, fits, newGame, type SlugsState } from '../slugsGameLogic';

const W = FIELD_W.regular;

/**
 * Flat land at row 300 with a pit `wide` px across at x 1482, the shape on 'forts' (seed 1014)
 * that kept a thrown slug rocking in 'slide' for ever and the match from ever reaching its next turn.
 */
function pitWorld(wide: number): SlugsState {
  const s = newGame(1, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 1, { windScale: 0 });
  s.terrain.fill(0);
  for (let x = 0; x < W; x++) {
    const top = x >= 1482 && x < 1482 + wide ? 326 : 300;
    for (let y = top; y < H; y++) s.terrain[y * W + x] = 1;
  }
  s.objs = [];
  s.projs = [];
  s.wind = 0;
  s.activeTeam = 0;
  s.active = 0;
  for (const [id, x] of [[0, 1485], [1, 200]] as const) {
    const slug = s.slugs[id];
    let y = 0;
    while (y < H && fits(s.terrain, x, y + 1)) y++;
    slug.x = x * ONE;
    slug.y = y * ONE;
    slug.vy = 0;
    slug.vx = 0;
    slug.mode = 'stand';
    slug.blown = false;
  }
  const thrown = s.slugs[0];
  thrown.mode = 'slide';
  thrown.blown = true;
  thrown.vx = ONE;
  s.phase = 'settle';
  s.phaseT = 0;
  s.quiet = 0;
  return s;
}

describe('a slide that never stops', () => {
  it('rocks for seconds, so the case is live, but is stood still within six', () => {
    const s = pitWorld(8);
    for (let i = 0; i < 200; i++) advance(s, { keys: 0 });
    expect(s.slugs[0].mode).toBe('slide');
    for (let i = 0; i < 100; i++) advance(s, { keys: 0 });
    expect(s.slugs[0].mode).toBe('stand');
  });

  it('starts its count again once it stands', () => {
    const s = pitWorld(8);
    for (let i = 0; i < 300; i++) advance(s, { keys: 0 });
    expect(s.slugs[0].slid).toBe(0);
  });

  it('starts its count again at a fresh throw', () => {
    const s = pitWorld(8);
    for (let i = 0; i < 200; i++) advance(s, { keys: 0 });
    const slug = s.slugs[0];
    expect(slug.slid).toBeGreaterThan(100);
    explode(s, Math.trunc(slug.x / ONE) + 10, Math.trunc(slug.y / ONE), 45, 40, 0);
    expect(slug.mode).toBe('air');
    expect(slug.slid).toBe(0);
  });

  it('lets the next turn come long before the settle runs out', () => {
    const s = pitWorld(8);
    let ticks = 0;
    while (ticks < 600 && !(s.phase === 'ready' || s.phase === 'turn')) {
      advance(s, { keys: 0 });
      ticks++;
    }
    expect(s.phase === 'ready' || s.phase === 'turn').toBe(true);
    expect(s.activeTeam).toBe(1);
    expect(s.slugs[0].mode).toBe('stand');
  });
});

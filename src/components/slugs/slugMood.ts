// How the slugs react to what goes on around them: where their eyes go, when they
// flinch, cheer, groan or reel, and how a hit or a coming pop moves the body.
// Picture only: it reads the rules' state and events and never writes to them.

import { px } from '../../slugsGameLogic';
import type { Slug, SlugEvent, SlugsState } from '../../slugsGameLogic';
import type { SlugMood } from './slugArt';

/**
 * Ticks between one slug popping and the next in the rules' 'deaths' phase (their DEATH_GAP, not exported).
 * slugsMood.test.ts runs a deaths phase on the rules to hold this to it.
 */
export const DEATH_GAP = 40;

/** How long each reaction to an event shows, ms. A daze outlasts the 700 ms hurt pose that comes with it. */
export const MOOD_MS: Record<Exclude<SlugMood, 'worried'>, number> = { glad: 1300, dismayed: 1300, dazed: 1700 };

/**
 * Who reacts to one event, and how. A hit by the side whose turn it is cheers that side and
 * makes the victim's teammates groan; a hit on its own side only groans. A hard landing dazes.
 * A salted slug's loss after a turn is no one's shot, so nobody reacts to it.
 */
export function reactions(e: SlugEvent, s: SlugsState): { id: number; mood: Exclude<SlugMood, 'worried'> }[] {
  if (e.k === 'fall') return e.dmg > 0 && s.slugs[e.id]?.alive ? [{ id: e.id, mood: 'dazed' }] : [];
  if (e.k !== 'hurt' || e.salted) return [];
  const victim = s.slugs[e.id];
  if (!victim) return [];
  const out: { id: number; mood: Exclude<SlugMood, 'worried'> }[] = [];
  for (const slug of s.slugs) {
    if (slug.id === victim.id || !slug.alive || slug.hp <= 0) continue;
    if (slug.team === victim.team) out.push({ id: slug.id, mood: 'dismayed' });
    else if (slug.team === s.activeTeam) out.push({ id: slug.id, mood: 'glad' });
  }
  return out;
}

/** World px beyond a blast's crater a slug still flinches from it. */
const FLINCH = 24;

/**
 * How close the nearest thing about to go off is to this slug: 0 when nothing is within its
 * crater and a little beyond, rising to 1 on top of it. A shell counts only while it is coming
 * closer; a lit fuse lying still, a tripped mine or a burning drum counts until it goes.
 */
export function danger(s: SlugsState, slug: Slug): number {
  const x = px(slug.x);
  const y = px(slug.y);
  let most = 0;
  const near = (tx: number, ty: number, reach: number) => {
    const d = Math.hypot(tx - x, ty - y);
    if (d < reach) most = Math.max(most, 1 - d / reach);
  };
  for (const p of s.projs) {
    if (p.crater <= 0) continue;
    const dx = x - px(p.x);
    const dy = y - px(p.y);
    if (!p.rest && dx * p.vx + dy * p.vy <= 0) continue;
    near(px(p.x), px(p.y), p.crater + FLINCH);
  }
  for (const o of s.objs) {
    const lit = (o.kind === 'mine' && o.fuse > 0 && !o.dud) || (o.kind === 'barrel' && o.hp <= 0);
    if (lit) near(px(o.x), px(o.y), 50);
  }
  return most;
}

/** Directions the eyes can point: enough that they follow a shell smoothly, few enough that a slug repaints only when they move. */
const GAZE_STEPS = 16;

/** A unit vector from (fx, fy) toward (tx, ty), turned to the nearest of GAZE_STEPS; null when the point is too close to look at. */
export function gaze(fx: number, fy: number, tx: number, ty: number): { x: number; y: number } | null {
  const dx = tx - fx;
  const dy = ty - fy;
  if (Math.hypot(dx, dy) < 6) return null;
  const step = (Math.PI * 2) / GAZE_STEPS;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  // Rounded, and -0 made 0, so the same direction always gives the same value.
  return { x: Math.round(Math.cos(a) * 1000) / 1000 + 0, y: Math.round(Math.sin(a) * 1000) / 1000 + 0 };
}

/** ms a struck slug wobbles for. */
export const JELLY_MS = 700;

/**
 * A struck slug's wobble `ms` after the hit, dying away: radians it rocks about its foot,
 * and the share of its height it squashes (+) or stretches (-). A heavier hit rocks harder.
 */
export function jelly(ms: number, dmg: number): { rot: number; squash: number } {
  if (ms < 0 || ms >= JELLY_MS) return { rot: 0, squash: 0 };
  const amp = Math.min(1, 0.35 + dmg / 60) * Math.exp(-ms / 200);
  const w = (Math.PI * 2) / 160;
  return { rot: 0.2 * amp * Math.sin(w * ms), squash: 0.14 * amp * Math.cos(w * 1.3 * ms) };
}

/** ms one hop of a cheer takes. */
const HOP_MS = 260;

/** World px a cheering slug is off the ground `ms` into its cheer: two hops, the second lower. */
export function hop(ms: number): number {
  if (ms < 0 || ms >= HOP_MS * 2) return 0;
  return (ms < HOP_MS ? 3 : 1.8) * Math.sin((Math.PI * (ms % HOP_MS)) / HOP_MS);
}

/**
 * How far the slug next to pop has swollen, 0 to 1 over the gap before the rules pop it; 0 for
 * any other slug. The rules pop the first live slug out of health whenever the phase's clock
 * reaches a multiple of DEATH_GAP.
 */
export function popSwell(s: SlugsState, slug: Slug): number {
  if (s.phase !== 'deaths' || !slug.alive || slug.hp > 0) return 0;
  const next = s.slugs.find((other) => other.alive && other.hp <= 0);
  if (next !== slug) return 0;
  return (s.phaseT % DEATH_GAP) / DEATH_GAP;
}

/** A slug's fall speed, px a tick, above which its landing throws up dust. */
export const THUD_SPEED = 3;

/** CSS px tall a damage number is drawn, by the damage: a heavy hit reads as heavy from across the map. */
export function popupSize(dmg: number): number {
  return Math.round(15 + Math.min(9, Math.max(0, dmg - 10) / 5));
}

/** ms a damage number takes to shrink from its first size to its own. */
export const POPUP_IN_MS = 180;

/** A damage number's scale `ms` after it appears: from 1.6 down to 1, easing out, so it lands with the hit. */
export function popupScale(ms: number): number {
  if (ms >= POPUP_IN_MS) return 1;
  const t = Math.max(0, ms) / POPUP_IN_MS;
  return 1 + 0.6 * (1 - t) * (1 - t);
}

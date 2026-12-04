import { WEAPON } from '../../slugsGameLogic';
import type { SlugsState, WeaponId } from '../../slugsGameLogic';

/** A match's shots and damage per team, for the end card. */
export interface Tally {
  shots: number[];
  dealt: number[];
  /** False when this screen joined a match already under way (a reload), so its count would be short. */
  whole: boolean;
  /** The team playing, followed through 'turn' events so a hit is credited to the team whose turn it was. */
  playing: number;
}

/** A tool is used, not shot: a jetpack and a rope raise the same event a bazooka does. */
const isAttack = (w: WeaponId) => WEAPON[w].category !== 'tool' && WEAPON[w].category !== 'utility';

export function tallyEvents(tally: Tally, state: SlugsState) {
  for (const e of state.events) {
    if (e.k === 'turn') tally.playing = state.slugs[e.id].team;
    else if (e.k === 'fire' && isAttack(e.w)) tally.shots[tally.playing]++;
    // A fall's damage arrives as a 'hurt' as well, so only those are counted.
    else if (e.k === 'hurt' && !e.salted && state.slugs[e.id].team !== tally.playing) tally.dealt[tally.playing] += e.dmg;
  }
}

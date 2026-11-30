import type { SlugsState } from '../../slugsGameLogic';

/** A match's shots and damage per team, for the end card. */
export interface Tally {
  shots: number[];
  dealt: number[];
  /** False when this screen joined a match already under way (a reload), so its count would be short. */
  whole: boolean;
  /** The team playing, followed through 'turn' events so a hit is credited to the team whose turn it was. */
  playing: number;
}

export function tallyEvents(tally: Tally, state: SlugsState) {
  for (const e of state.events) {
    if (e.k === 'turn') tally.playing = state.slugs[e.id].team;
    else if (e.k === 'fire') tally.shots[tally.playing]++;
    // A fall's damage arrives as a 'hurt' as well, so only those are counted.
    else if (e.k === 'hurt' && !e.salted && state.slugs[e.id].team !== tally.playing) tally.dealt[tally.playing] += e.dmg;
  }
}

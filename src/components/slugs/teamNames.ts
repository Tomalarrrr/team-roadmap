// Team names the setup screen can deal in place of the colours.

/** Names the setup can deal a team in place of its colour. Each fits the 16 letters a name may have. */
export const TEAM_NAME_IDEAS = [
  'The Drizzlers', 'Slime Time', 'Compost Crew', 'Soggy Bottoms', 'Lettuce Thieves', 'Mulch Ado', 'Salt Dodgers', 'Damp Squibs',
  'Garden Party', 'Ooze Brothers', 'Dew Process', 'Leaf Peepers', 'Rot Squad', 'The Squelchers', 'Patio Raiders', 'Hosta Takeover',
  'Moss Bosses', 'Puddle Jumpers', 'Bog Standard', 'Flowerbed Mob', 'Lawn Order', 'Mud Buddies', 'The Gastropods', 'Dribble Trouble',
  'Rain Dancers', 'Underlog Dogs', 'Pellet Dodgers', 'Greenhouse Gang', 'Marrow Minded', 'The Night Shift', 'Sticky Business', 'Slow Motion',
  'Trail Mix', 'Beer Trap Club', 'The Stalk Eyes', 'Mollusc Muscle', 'Wet Patch', 'Slick Customers', 'Snail Envy', 'Leaf It Out',
];

/** A different idea for each of `count` teams; `pick(n)` chooses one of the n still left, as a whole number below n. */
export function dealTeamNames(count: number, pick: (n: number) => number): string[] {
  const left = [...TEAM_NAME_IDEAS];
  return Array.from({ length: count }, () => left.splice(pick(left.length), 1)[0]);
}

/**
 * Names for a match's computer teams, from its seed alone: every screen in an online match works
 * them out for itself and must show the same ones. Whole-number arithmetic for that reason.
 */
export function computerTeamNames(seed: number, count: number): string[] {
  let h = (seed ^ 0x7ea3) >>> 0;
  return dealTeamNames(count, (n) => {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
    h = (h ^ (h >>> 15)) >>> 0;
    return h % n;
  });
}

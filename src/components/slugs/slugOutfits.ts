// Who wears what. A look and nothing more: every choice is worked out from the match's seed and
// the slug's own number, so each screen of an online match dresses the slugs alike, and nothing
// here reads or moves the rules' random numbers.

import type { SlugsOptions } from '../../slugsGameLogic';
import { HAT_IDS, hash3 } from './slugArt';
import { WEAR, WEAR_IDS, type WearSlot } from './slugWear';

export type Outfits = SlugsOptions['outfits'];

export interface Outfit {
  hat?: string;
  wear: readonly string[];
}

interface Wardrobe {
  hats: readonly string[];
  wear: readonly string[];
}

const EVERYTHING: Wardrobe = { hats: HAT_IDS, wear: WEAR_IDS };

/**
 * What suits each ground, by the ground's id in slugThemes. Looked up by name when a match is
 * dressed, so a ground added there without a wardrobe here is dressed from everything.
 */
export const GROUND_WARDROBES: Record<string, Wardrobe> = {
  tropical: { hats: ['leaf', 'boater', 'tricorn', 'snorkel', 'daisy', 'flowerpot', 'boat', 'bandana'], wear: ['goggles', 'patch', 'backpack', 'snailshell'] },
  countryside: { hats: ['daisy', 'acorn', 'cowboy', 'flowerpot', 'nest', 'boater', 'beanie', 'teapot'], wear: ['bowtie', 'backpack', 'glasses', 'snailshell', 'scarf'] },
  canyon: { hats: ['cowboy', 'bandana', 'miner', 'saucepan', 'nest', 'fez'], wear: ['patch', 'backpack', 'scarf', 'goggles'] },
  snow: { hats: ['beanie', 'nightcap', 'horns', 'teapot', 'tophat', 'saucepan'], wear: ['scarf', 'goggles', 'backpack', 'cape'] },
  volcano: { hats: ['miner', 'horns', 'saucepan', 'toque', 'cone', 'bandana'], wear: ['goggles', 'cape', 'patch', 'backpack'] },
  caves: { hats: ['miner', 'horns', 'saucepan', 'cone', 'bandana', 'nest'], wear: ['backpack', 'goggles', 'glasses', 'scarf'] },
  industrial: { hats: ['miner', 'cone', 'saucepan', 'propeller', 'tophat', 'bandana'], wear: ['goggles', 'backpack', 'monocle', 'bowtie'] },
  floating: { hats: ['propeller', 'wizard', 'leaf', 'nest', 'boat', 'party', 'eggshell'], wear: ['cape', 'scarf', 'goggles'] },
  coast: { hats: ['snorkel', 'boat', 'tricorn', 'boater', 'shell', 'bandana', 'eggshell'], wear: ['goggles', 'patch', 'snailshell', 'scarf'] },
  fantasy: { hats: ['wizard', 'crown', 'jester', 'horns', 'acorn', 'leaf', 'nest'], wear: ['cape', 'monocle', 'bowtie', 'glasses', 'scarf'] },
  sweets: { hats: ['toque', 'party', 'teapot', 'eggshell', 'propeller', 'crown', 'jester'], wear: ['bowtie', 'glasses', 'cape', 'monocle'] },
  moon: { hats: ['saucepan', 'propeller', 'cone', 'eggshell', 'party', 'miner'], wear: ['goggles', 'backpack', 'glasses', 'cape'] },
  jungle: { hats: ['leaf', 'miner', 'bandana', 'nest', 'flowerpot', 'daisy', 'cowboy', 'snorkel'], wear: ['backpack', 'monocle', 'patch', 'snailshell'] },
  dunes: { hats: ['fez', 'cowboy', 'bandana', 'saucepan', 'teapot', 'crown'], wear: ['scarf', 'goggles', 'glasses', 'cape'] },
  autumn: { hats: ['acorn', 'leaf', 'beanie', 'nest', 'shell', 'boater', 'nightcap'], wear: ['scarf', 'snailshell', 'glasses', 'backpack', 'bowtie'] },
  scrapyard: { hats: ['saucepan', 'cone', 'propeller', 'miner', 'eggshell', 'teapot', 'tophat'], wear: ['goggles', 'patch', 'backpack', 'monocle'] },
};

/**
 * Pairs never dealt to one slug, hats and pieces alike. A scarf and a cape are tied at the same
 * place in the same colour, so one hides the other; the snorkel's mask is a second pair of lenses.
 */
const CLASHES: readonly (readonly [string, string])[] = [['scarf', 'cape'], ['snorkel', 'goggles'], ['snorkel', 'glasses']];

const clash = (a: string, b: string) => CLASHES.some(([x, y]) => (x === a && y === b) || (x === b && y === a));

/** The places a piece can go, in the order they are dealt: a slug wears one thing in each at most. */
const SLOTS: readonly WearSlot[] = ['eyes', 'neck', 'back'];

/**
 * Of 100 slugs, how many wear something in each place. A motley crew has some slugs in a hat
 * alone; dressed for the ground, most wear a piece of it, since a ground's few pieces are what set it apart.
 */
const DRESSED = { mixed: 40, ground: 60 };

/** `list` in an order drawn from the seed. `deal` keeps one shuffle's draws apart from another's. */
function shuffled(list: readonly string[], seed: number, deal: number): string[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = hash3(i, deal, seed) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * What one slug wears in a match. `team` is the team's place in the colour order and `ground`
 * the id of the ground played on. The same five answers give the same outfit, always.
 */
export function outfitOf(seed: number, slug: number, team: number, outfits: Outfits, ground: string): Outfit {
  if (outfits === 'none') return { wear: [] };
  // One hat a team, each team a different one while there are hats to go round.
  if (outfits === 'team') return { hat: shuffled(HAT_IDS, seed, 1)[team % HAT_IDS.length], wear: [] };
  const from = outfits === 'ground' ? GROUND_WARDROBES[ground] ?? EVERYTHING : EVERYTHING;
  // Dealt round the shuffled hats by the slug's number: neighbours in a team never share one, and a hat
  // comes round again only when every other has been worn.
  const hat = shuffled(from.hats, seed, 2)[slug % from.hats.length];
  const wear: string[] = [];
  SLOTS.forEach((slot, k) => {
    const roll = hash3(slug, 3 + k, seed);
    if (roll % 100 >= DRESSED[outfits]) return;
    const fits = from.wear.filter((id) => WEAR[id].slot === slot && !clash(id, hat) && !wear.some((worn) => clash(id, worn)));
    if (fits.length > 0) wear.push(fits[(roll >>> 8) % fits.length]);
  });
  return { hat, wear };
}

/** The hat a whole team wears, for its portrait in the menus; none where each slug has its own or there are none. */
export const teamHatOf = (seed: number, team: number, outfits: Outfits): string | undefined =>
  outfits === 'team' ? outfitOf(seed, 0, team, outfits, '').hat : undefined;

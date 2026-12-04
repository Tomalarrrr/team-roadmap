// Slugs: a turn-based artillery game. Teams of slugs on a side-on landscape
// that explosions carve away, over water that drowns them.
//
// The whole game is a pure function of the seed, the options and the players'
// inputs, tick by tick, the way Swarm's is: integer arithmetic only, a seeded
// generator kept in the state, and no Math.sin/cos/atan2 (their last bits
// differ between browsers). Positions and speeds are fixed point, ONE to a
// pixel. The computer's inputs are worked out inside the tick from the state,
// so every client gives it the same ones.
//
// The physics numbers are the ones measured for the classic 2D artillery games
// on the Worms Knowledge Base (worms2d.info, "Physics Engine", "Fall Damage",
// "Worm Walking", "Detailed Weapon Settings", the weapon pages), collected in
// docs/slugs-mechanics-research.md. Where that source had no value, the
// constant says the number is ours.

import { buildMap, type MapDesignId } from './slugsMaps';

export const TICK_MS = 20;
export const ONE = 65536;
/**
 * The land's height in world px. Every field size shares it, so the water, the sky and the camera's
 * reach up and down are the same on all of them; only the width changes.
 */
export const H = 696;
export type FieldSize = 'small' | 'regular' | 'large';
/** World px across each field size. Regular is the original 1920. Ours. */
export const FIELD_W: Record<FieldSize, number> = { small: 1280, regular: 1920, large: 2880 };
/** The width of a land mask, which holds W × H bytes. */
export const widthOf = (t: Uint8Array) => t.length / H;

/** 0.24 px/frame². */
export const GRAVITY = 15728;
/** Each of the ten wind steps either way pushes a wind-borne shell sideways by 11.9% of gravity. */
export const WIND_STEP = 1872;
export const WIND_MOST = 10;
export const SPEED_CAP = 32 * ONE;
/** A full-power shot leaves at about 24 px/frame. The bar is taken as linear (not measured). */
export const FULL_SPEED = 24 * ONE;
/** Ticks for the power bar to fill. Ours: the source does not give it. */
export const CHARGE_TICKS = 60;
/** Ground friction per tick while sliding. */
export const FRICTION = 62914;

export const SLUG_HALF_W = 4;
export const SLUG_HALF_H = 8;
/** Most a slug climbs or drops in one step of a walk. */
export const STEP_PX = 8;
/** Quarter pixels walked on each tick of an 18-tick crawl cycle: about 27 px a second. */
export const WALK_CYCLE = [2, 0, 2, 2, 2, 2, 6, 7, 6, 5, 1, 0, 1, 1, 1, 0, 0, 0];

export const JUMP = { vx: Math.trunc(2.25 * ONE), vy: -Math.trunc(3.897 * ONE) };
export const FLIP = { vx: -Math.trunc(0.424 * ONE), vy: -Math.trunc(5.988 * ONE) };
/** The source gives only the result, about 28 px back; this launch lands there, rising about 52 px. */
export const BACKJUMP = { vx: -Math.trunc(0.672 * ONE), vy: -Math.trunc(5 * ONE) };
/** Straight up about 39 px, as the source's straight jump: v = sqrt(2 * gravity * 39). */
export const HOP = { vx: 0, vy: -Math.trunc(4.327 * ONE) };
const LEAP = { jump: JUMP, flip: FLIP, backjump: BACKJUMP, hop: HOP } as const;
/**
 * Holding left or right in the air pushes a slug that jumped or stepped off by this much a tick,
 * up to a forward jump's own speed. Ours: Worms has no steering in the air, and the table asked
 * for it so a jump can be carried over or up onto what it would otherwise fall short of.
 */
const AIR_PUSH = Math.trunc(0.12 * ONE);
const AIR_TOP = JUMP.vx;

/**
 * A slug's size, as percents of a regular one: its hp, its walking speed, its launch speed off the ground
 * (a jump's height goes with the square of it) and how far a blast or blow throws it. The half sizes are what a
 * shot or a blast measures to, standing on the same feet; the land meets every size as the one SLUG_HALF box,
 * so all of them fit the same caves and seats. All ours.
 */
export type Build = 'tiny' | 'small' | 'regular' | 'large' | 'huge';
export interface BuildSpec {
  hp: number;
  walk: number;
  leap: number;
  thrown: number;
  halfW: number;
  halfH: number;
}
export const BUILD: Record<Build, BuildSpec> = {
  tiny: { hp: 50, walk: 175, leap: 125, thrown: 160, halfW: 2, halfH: 4 },
  small: { hp: 80, walk: 140, leap: 115, thrown: 125, halfW: 3, halfH: 6 },
  regular: { hp: 100, walk: 100, leap: 100, thrown: 100, halfW: SLUG_HALF_W, halfH: SLUG_HALF_H },
  large: { hp: 130, walk: 75, leap: 90, thrown: 75, halfW: 6, halfH: 10 },
  huge: { hp: 180, walk: 55, leap: 80, thrown: 50, halfW: 8, halfH: 14 },
};
/** What a slug of this build starts with. */
export const buildHp = (startHp: number, build: Build) => Math.trunc((startHp * BUILD[build].hp) / 100);
/** Two a team get one small and one large rather than a regular and an odd one out, so no team's mix is better. */
const MIX: readonly Build[] = ['small', 'large', 'regular'];
/** Wild deals every build, the extremes first, in the same order to every team. */
const WILD: readonly Build[] = ['tiny', 'huge', 'small', 'large', 'regular'];
const buildFor = (sizes: SlugsOptions['sizes'], k: number, perTeam: number): Build => {
  if (sizes === 'same' || ((sizes === 'mixed' || sizes === 'wild') && perTeam === 1)) return 'regular';
  if (sizes === 'mixed') return MIX[k % MIX.length];
  if (sizes === 'wild') return WILD[k % WILD.length];
  return sizes;
};

/**
 * Landing faster than this hurts, by `((v - 8 + 1/65536) * FALL_COEF + 18) / 18` hp, and ends the turn.
 * The coefficient is the source's fall-damage setting at 2, double its default: at 1 a 300 px drop
 * cost 12 hp and falls hardly counted.
 */
export const FALL_SAFE = 8 * ONE;
export const FALL_COEF = 100;

export const TURN_TICKS = 45 * 50;
export const RETREAT_TICKS = 3 * 50;
/** Retreat after firing from a rope. */
const ROPE_RETREAT = 5 * 50;
export const ROUND_TICKS = 15 * 60 * 50;
/** The hot seat: the most a person's turn waits before its clock starts. Their first key or act starts it sooner. */
export const READY_TICKS = 5 * 50;
/** The computer's turn starts after this, as it has no key to press. */
const CPU_READY_TICKS = 60;
export const START_HP = 100;
/** Sudden death: every slug to 1 hp, then the water rises this much each turn. */
export const WATER_RISE = 20;
export const WATER_START = H - 70;
/** The most push from a blast a slug's hold on the land stands up to. Ours. */
const FOOT_GRIP = 2 * ONE;
/** Ticks the board must be still before the turn's damage is counted. Ours. */
const QUIET_TICKS = 25;
/** Longest a turn waits for the board to settle. Ours. */
const SETTLE_MOST = 30 * 50;
const DEATH_GAP = 40;
/** Bounce off a wall or roof keeps this much of the speed into it. Ours. */
const WALL_KEEP = 26214;

/**
 * Knockback, in fixed-point speed per hp of damage dealt. The source gives no
 * formula; this throws a slug hit squarely by a 50 hp blast about 7 px/frame.
 */
const KNOCK_PER_HP = 9800;

/**
 * How far past the crater a blast still shoves, as a percent of the crater radius. Ours. Damage
 * stops at the crater's edge, but a push that fell to nothing there as well left a slug at the rim
 * hurt but unmoved, and one a pixel outside untouched though the fireball covered it.
 */
const SHOVE_PCT = 150;

export interface SlugsOptions {
  turnSeconds: number;
  startHp: number;
  /** Wind strength as a percent of the measured scale; 0 turns it off. */
  windScale: number;
  /** Mines and barrels scattered on the land at the start. Fewer are placed if the land has no room. */
  mines: number;
  barrels: number;
  /** 'classic' is the first six weapons; 'all' stocks every weapon. */
  weapons: 'classic' | 'all';
  /** Minutes of play, settling between turns included, before sudden death. */
  roundMinutes: number;
  /** Pixels the water rises each turn in sudden death. */
  waterRise: number;
  /** Which map design the land is built from (slugsMaps.ts). */
  map: MapDesignId;
  /** How wide the battlefield is (FIELD_W). */
  field: FieldSize;
  /** 'players': before the first turn each team picks where its slugs start, one slug at a time (Worms' manual placement). */
  placing: 'auto' | 'players';
  /** Crates parachute in between turns: a weapon, 25 hp, or a utility, for whoever touches one first. */
  crates: boolean;
  /**
   * 'same': every slug is regular. 'mixed': each team gets the same mix of small, large and regular; 'wild', of all
   * five builds. Or every slug is of the one build.
   */
  sizes: 'same' | 'mixed' | 'small' | 'large' | 'tiny' | 'huge' | 'wild';
  /** Gravity as a percent of the measured 0.24 px/frame²: shots, jumps and falls all follow it. */
  gravity: number;
  /** Every crater's radius as a percent of its weapon's own. Damage reaches as far as the crater does. */
  blast: number;
  /** Fall damage as a percent of the rules' own; at 0 a hard landing neither hurts nor ends the turn. */
  falls: number;
  /** 'endless': what a team starts with never runs out. Weapons only found in crates stay that way. */
  ammo: 'stocked' | 'endless';
  /** Plank bridges and jetties, ropes to climb and spring pads dressed onto the land, and how many (FIXTURE_MOST). */
  fixtures: 'none' | 'some' | 'lots';
  /**
   * How the slugs are dressed, which no rule reads (slugOutfits.ts): a hat a team, every slug its own hat and
   * costume, outfits that suit the ground, or the neck band alone.
   */
  outfits: 'team' | 'mixed' | 'ground' | 'none';
}

export const DEFAULT_OPTIONS: SlugsOptions = {
  turnSeconds: TURN_TICKS / 50,
  startHp: START_HP,
  windScale: 100,
  mines: 0,
  barrels: 0,
  weapons: 'classic',
  roundMinutes: ROUND_TICKS / 3000,
  waterRise: WATER_RISE,
  map: 'classic',
  field: 'regular',
  placing: 'auto',
  crates: true,
  sizes: 'same',
  gravity: 100,
  blast: 100,
  falls: 100,
  ammo: 'stocked',
  fixtures: 'none',
  outfits: 'team',
};

// --- Fixed-point trig: sin of 0..90 degrees, times ONE. ---
const SIN_TABLE = [0,1144,2287,3430,4572,5712,6850,7987,9121,10252,11380,12505,13626,14742,15855,16962,18064,19161,20252,21336,22415,23486,24550,25607,26656,27697,28729,29753,30767,31772,32768,33754,34729,35693,36647,37590,38521,39441,40348,41243,42126,42995,43852,44695,45525,46341,47143,47930,48703,49461,50203,50931,51643,52339,53020,53684,54332,54963,55578,56175,56756,57319,57865,58393,58903,59396,59870,60326,60764,61183,61584,61966,62328,62672,62997,63303,63589,63856,64104,64332,64540,64729,64898,65048,65177,65287,65376,65446,65496,65526,65536];

/** sin of a whole number of degrees in -90..90, times ONE. */
export function sinDeg(deg: number): number {
  return deg < 0 ? -SIN_TABLE[-deg] : SIN_TABLE[deg];
}
export function cosDeg(deg: number): number {
  return SIN_TABLE[90 - Math.abs(deg)];
}

/** Aim is degrees above the horizontal (-90 straight down, 90 straight up), toward `facing`. */
export function aimVector(facing: number, aim: number, speed: number): { vx: number; vy: number } {
  return {
    vx: Math.trunc((facing * cosDeg(aim) * (speed / ONE))),
    vy: -Math.trunc(sinDeg(aim) * (speed / ONE)),
  };
}

export const px = (v: number) => Math.floor(v / ONE);
/** Exact integer square root for 0 <= n < 2^53, so it cannot depend on how a browser rounds. */
function isqrt(n: number): number {
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

// --- Seeded generator, its state kept in the game state so it can be copied. ---
export function nextRand(s: { rng: number }): number {
  s.rng = (s.rng + 0x6d2b79f5) >>> 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
/** A whole number in 0..n-1. */
export const randInt = (s: { rng: number }, n: number) => nextRand(s) % n;

function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

// --- Weapons ---

export type WeaponId =
  | 'bazooka' | 'homing' | 'mortar' | 'grenade' | 'cluster' | 'seedpod' | 'jar' | 'borer'
  | 'dynamite' | 'mine' | 'snail' | 'airstrike' | 'millstone'
  | 'shotgun' | 'handgun' | 'machinegun' | 'minigun' | 'longshot'
  | 'uppercut' | 'spade' | 'prod'
  | 'rope' | 'jetpack' | 'parachute' | 'teleport' | 'girder' | 'blowtorch' | 'drill'
  | 'lowgrav' | 'fastwalk' | 'laser' | 'double'
  | 'sticky' | 'puffball' | 'salt' | 'hail'
  | 'conker' | 'plughole' | 'geyser' | 'mudpie' | 'boomerang' | 'marble'
  | 'harpoon' | 'skimmer' | 'bathtub';

export const WEAPONS: readonly WeaponId[] = [
  'bazooka', 'homing', 'mortar', 'grenade', 'cluster', 'seedpod', 'jar', 'borer',
  'dynamite', 'mine', 'snail', 'airstrike', 'millstone',
  'shotgun', 'handgun', 'machinegun', 'minigun', 'longshot',
  'uppercut', 'spade', 'prod',
  'rope', 'jetpack', 'parachute', 'teleport', 'girder', 'blowtorch', 'drill',
  // Appended, not grouped with the tools: an online input names a weapon by its place in this list,
  // in one character of 62 (slugsSync's WEAPON_CHARS), so 62 is as many as it can hold.
  'lowgrav', 'fastwalk', 'laser', 'double',
  'sticky', 'puffball', 'salt', 'hail',
  'conker', 'plughole', 'geyser', 'mudpie', 'boomerang', 'marble',
  'harpoon', 'skimmer', 'bathtub',
];

/** 'utility': switched on for the rest of the turn, and does not use up the turn's attack. */
export type WeaponCategory = 'explosive' | 'special' | 'firearm' | 'melee' | 'tool' | 'utility';

/**
 * How a weapon is set off:
 * - 'charge': hold fire to fill the power bar, release to launch along the aim.
 * - 'shot': press fire and it happens at once along the aim (guns, close combat, and tools
 *   that start on a press: rope, jetpack, parachute, blowtorch, drill). Press again to let go
 *   of the rope, switch off the jetpack, or stop a blowtorch or drill early.
 * - 'drop': press fire and it is put down at the slug's feet.
 * - 'target': send `{ t: 'target', x, y }` and that sets it off at the point.
 * - 'mark': send `{ t: 'target', x, y }` to mark the point, then charge and fire like 'charge'.
 */
export type WeaponUse = 'charge' | 'shot' | 'drop' | 'target' | 'mark';

export interface WeaponSpec {
  name: string;
  /** One plain line on what it does. */
  desc: string;
  category: WeaponCategory;
  use: WeaponUse;
  /** Starting stock per team; -1 is unlimited, 0 only ever found in crates. Stocks are ours. */
  ammo: number;
  /** The fuse can be set (`{ t: 'fuse', n }`, 1 to 5 s). */
  fuse: boolean;
  wind: boolean;
  /** Whether the aim angle matters, so the crosshair is worth drawing. */
  aims: boolean;
  /** Using it is the turn's attack: retreat time follows and nothing else can be fired. */
  ends: boolean;
  /** Full damage of its blast or hit, before falloff. */
  damage: number;
  /** Blast radius in px; 0 for no blast. */
  crater: number;
  /** Percent of the crater radius the knockback centre is moved down, so a slug hit from above still flies up. */
  bias: number;
  retreat: number;
  /** In the classic set as well as in 'all'. */
  classic: boolean;
}

// Standard blast 50 hp / 97 px crater, large 75 / 147 (worms2d.info power 3); radii are half the diameters.
export const WEAPON: Record<WeaponId, WeaponSpec> = {
  bazooka: { name: 'Bazooka', desc: 'Charged shell that drifts with the wind and bursts on contact.', category: 'explosive', use: 'charge', ammo: -1, fuse: false, wind: true, aims: true, ends: true, damage: 50, crater: 48, bias: 0, retreat: RETREAT_TICKS, classic: true },
  homing: { name: 'Homing missile', desc: 'Mark a point, then fire: from half a second in it steers to the point until 4 s.', category: 'explosive', use: 'mark', ammo: 2, fuse: false, wind: true, aims: true, ends: true, damage: 50, crater: 48, bias: 5, retreat: RETREAT_TICKS, classic: false },
  mortar: { name: 'Mortar', desc: 'Full-power shell that drifts with the wind and throws five bomblets where it lands.', category: 'explosive', use: 'shot', ammo: 3, fuse: false, wind: true, aims: true, ends: true, damage: 20, crater: 17, bias: 0, retreat: RETREAT_TICKS, classic: false },
  grenade: { name: 'Grenade', desc: 'Thrown with a 1 to 5 s fuse; bounces and ignores the wind.', category: 'explosive', use: 'charge', ammo: -1, fuse: true, wind: false, aims: true, ends: true, damage: 50, crater: 48, bias: 10, retreat: RETREAT_TICKS, classic: true },
  cluster: { name: 'Cluster bomb', desc: 'Thrown with a fuse; bursts into five bomblets that go off on contact.', category: 'explosive', use: 'charge', ammo: 5, fuse: true, wind: false, aims: true, ends: true, damage: 26, crater: 23, bias: 10, retreat: RETREAT_TICKS, classic: true },
  seedpod: { name: 'Seed pod', desc: 'Thrown with a fuse; splits into four heavy seeds that bounce and go off after 1 to 2 s.', category: 'special', use: 'charge', ammo: 1, fuse: true, wind: false, aims: true, ends: true, damage: 40, crater: 36, bias: 10, retreat: RETREAT_TICKS, classic: false },
  jar: { name: 'Pickle jar', desc: 'Very large blast. Fixed 3 s fuse, and it waits until it has stopped rolling.', category: 'special', use: 'charge', ammo: 1, fuse: false, wind: false, aims: true, ends: true, damage: 100, crater: 99, bias: 75, retreat: RETREAT_TICKS, classic: false },
  borer: { name: 'Borer', desc: 'Charged shell that tunnels about 90 px into the land before it bursts.', category: 'explosive', use: 'charge', ammo: 2, fuse: false, wind: true, aims: true, ends: true, damage: 50, crater: 48, bias: 0, retreat: RETREAT_TICKS, classic: false },
  dynamite: { name: 'Dynamite', desc: 'Dropped at your feet; a large blast after 5 s.', category: 'explosive', use: 'drop', ammo: 1, fuse: false, wind: false, aims: false, ends: true, damage: 75, crater: 73, bias: 50, retreat: 5 * 50, classic: true },
  mine: { name: 'Mine', desc: 'Dropped at your feet; goes off 3 s after any slug comes within 48 px. One in six is a dud.', category: 'explosive', use: 'drop', ammo: 2, fuse: false, wind: false, aims: false, ends: true, damage: 50, crater: 48, bias: 50, retreat: RETREAT_TICKS, classic: false },
  snail: { name: 'Snail', desc: 'Crawls the way you face, hopping steps and turning at walls. Fire sets it off; it goes by itself after 20 s.', category: 'special', use: 'drop', ammo: 1, fuse: false, wind: false, aims: false, ends: true, damage: 75, crater: 73, bias: 50, retreat: RETREAT_TICKS, classic: false },
  airstrike: { name: 'Air strike', desc: 'Pick a point: five missiles come down across it from the side you face.', category: 'explosive', use: 'target', ammo: 1, fuse: false, wind: false, aims: false, ends: true, damage: 30, crater: 30, bias: 0, retreat: RETREAT_TICKS, classic: true },
  millstone: { name: 'Millstone', desc: 'Pick a point: a stone drops there and bursts through every layer of land down to the water.', category: 'special', use: 'target', ammo: 1, fuse: false, wind: false, aims: false, ends: true, damage: 60, crater: 40, bias: 100, retreat: RETREAT_TICKS, classic: false },
  shotgun: { name: 'Shotgun', desc: 'Two straight shots per turn, 25 damage each.', category: 'firearm', use: 'shot', ammo: -1, fuse: false, wind: false, aims: true, ends: true, damage: 25, crater: 12, bias: 5, retreat: RETREAT_TICKS, classic: true },
  handgun: { name: 'Handgun', desc: 'Six straight shots, 5 damage each; the aim can move between shots.', category: 'firearm', use: 'shot', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 5, crater: 4, bias: 5, retreat: RETREAT_TICKS, classic: false },
  machinegun: { name: 'Machine gun', desc: 'Ten scattered rounds, 5 damage each, one every 0.12 s.', category: 'firearm', use: 'shot', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 5, crater: 4, bias: 5, retreat: RETREAT_TICKS, classic: false },
  minigun: { name: 'Minigun', desc: 'Twenty scattered rounds, 5 damage each, one every 0.06 s.', category: 'firearm', use: 'shot', ammo: 1, fuse: false, wind: false, aims: true, ends: true, damage: 5, crater: 4, bias: 20, retreat: RETREAT_TICKS, classic: false },
  longshot: { name: 'Long shot', desc: 'One straight shot that crosses the whole map, 35 damage.', category: 'firearm', use: 'shot', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 35, crater: 6, bias: 5, retreat: RETREAT_TICKS, classic: false },
  uppercut: { name: 'Uppercut', desc: 'Leap up punching: 30 damage, and a slug just in front is thrown upward.', category: 'melee', use: 'shot', ammo: -1, fuse: false, wind: false, aims: false, ends: true, damage: 30, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  spade: { name: 'Spade', desc: 'Swing along the aim: 30 damage, and a slug just in front is thrown far.', category: 'melee', use: 'shot', ammo: 1, fuse: false, wind: false, aims: true, ends: true, damage: 30, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  prod: { name: 'Prod', desc: 'Nudge a slug just in front. No damage: a fall or the water does the rest.', category: 'melee', use: 'shot', ammo: -1, fuse: false, wind: false, aims: false, ends: true, damage: 0, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  rope: { name: 'Grapple', desc: 'Fire a rope upward along the aim to swing on. Up and down climb, left and right swing, fire lets go.', category: 'tool', use: 'shot', ammo: -1, fuse: false, wind: false, aims: true, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: true },
  jetpack: { name: 'Jetpack', desc: 'Fly on 5 s of thrust: up, left and right. Pick a weapon in flight and fire it from the air; fire with the jetpack still picked switches it off.', category: 'tool', use: 'shot', ammo: 2, fuse: false, wind: false, aims: false, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: true },
  parachute: { name: 'Parachute', desc: 'Open while falling: drifts with the wind and lands without fall damage.', category: 'tool', use: 'shot', ammo: 2, fuse: false, wind: true, aims: false, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: false },
  teleport: { name: 'Teleport', desc: 'Pick any clear spot and move there. Ends the turn.', category: 'tool', use: 'target', ammo: 2, fuse: false, wind: false, aims: false, ends: true, damage: 0, crater: 0, bias: 0, retreat: 0, classic: false },
  girder: { name: 'Girder', desc: 'Pick a spot within 200 px for a 64 px beam; turn it first with the girder control.', category: 'tool', use: 'target', ammo: 3, fuse: false, wind: false, aims: false, ends: true, damage: 0, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  blowtorch: { name: 'Blowtorch', desc: 'Burn a tunnel forward for up to 5 s: level, or angled up or down by the aim.', category: 'tool', use: 'shot', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 15, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  drill: { name: 'Drill', desc: 'Dig straight down for up to 5 s.', category: 'tool', use: 'shot', ammo: 2, fuse: false, wind: false, aims: false, ends: true, damage: 15, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  lowgrav: { name: 'Low gravity', desc: 'Halves gravity until the next turn, for slugs and everything thrown or fired. Keeps the turn going.', category: 'utility', use: 'shot', ammo: 0, fuse: false, wind: false, aims: false, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: false },
  fastwalk: { name: 'Fast walk', desc: 'Walk at twice the speed for the rest of the turn. Keeps the turn going.', category: 'utility', use: 'shot', ammo: 0, fuse: false, wind: false, aims: false, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: false },
  laser: { name: 'Laser sight', desc: 'A line shows where a gun shot will hit, for the rest of the turn. Keeps the turn going.', category: 'utility', use: 'shot', ammo: 0, fuse: false, wind: false, aims: false, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: false },
  double: { name: 'Double damage', desc: 'This turn\u2019s attack does twice the damage with twice the blast. Keeps the turn going.', category: 'utility', use: 'shot', ammo: 0, fuse: false, wind: false, aims: false, ends: false, damage: 0, crater: 0, bias: 0, retreat: 0, classic: false },
  sticky: { name: 'Sticky grenade', desc: 'Thrown with a 1 to 5 s fuse; clings to the first land, slug or barrel it meets, and travels with a slug.', category: 'explosive', use: 'charge', ammo: 2, fuse: true, wind: false, aims: true, ends: true, damage: 45, crater: 44, bias: 10, retreat: RETREAT_TICKS, classic: false },
  puffball: { name: 'Puffball', desc: 'Charged and drifts with the wind; bursts on contact and throws every slug within 90 px. No damage: a fall or the water does the rest.', category: 'special', use: 'charge', ammo: 2, fuse: false, wind: true, aims: true, ends: true, damage: 0, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  salt: { name: 'Salt bag', desc: 'Charged and drifts with the wind; salts every slug within 60 px. A salted slug loses 5 health after every turn, down to 1, until it picks up a health crate.', category: 'special', use: 'charge', ammo: 1, fuse: false, wind: true, aims: true, ends: true, damage: 0, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  hail: { name: 'Hailstorm', desc: 'Pick a point: ten hailstones fall across 160 px of it, 15 damage each.', category: 'special', use: 'target', ammo: 1, fuse: false, wind: false, aims: false, ends: true, damage: 15, crater: 14, bias: 0, retreat: RETREAT_TICKS, classic: false },
  conker: { name: 'Conker', desc: 'Thrown, and ignores the wind. It cracks in two at each of its first two bounces, a small blast each time, and the last four pieces burst where they land.', category: 'explosive', use: 'charge', ammo: 1, fuse: false, wind: false, aims: true, ends: true, damage: 20, crater: 18, bias: 10, retreat: RETREAT_TICKS, classic: false },
  plughole: { name: 'Plughole', desc: 'Thrown, and ignores the wind. Where it lands it drags every slug and loose thing within 150 px towards it, three gulps in 2 s, then bursts for 40.', category: 'special', use: 'charge', ammo: 1, fuse: false, wind: false, aims: true, ends: true, damage: 40, crater: 36, bias: 20, retreat: RETREAT_TICKS, classic: false },
  geyser: { name: 'Geyser', desc: 'Pick a point: the ground under it rumbles, then spouts for 1.2 s and throws whatever is over the spot high into the air. No damage: the fall does it.', category: 'special', use: 'target', ammo: 1, fuse: false, wind: false, aims: false, ends: true, damage: 0, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  mudpie: { name: 'Mud pie', desc: 'Charged and drifts with the wind; leaves a lump of new land 36 px across where it lands, built round any slug in the way.', category: 'tool', use: 'charge', ammo: 2, fuse: false, wind: true, aims: true, ends: true, damage: 0, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  boomerang: { name: 'Boomerang', desc: 'Thrown in a loop that curls up and back towards you: 30 damage to the first slug it meets. Catch it on the way back and you keep it.', category: 'special', use: 'charge', ammo: 1, fuse: false, wind: false, aims: true, ends: true, damage: 30, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  harpoon: { name: 'Harpoon', desc: 'Fires a barbed line 320 px along the aim. A slug it hits takes 10 and is reeled in to your feet; a crate or barrel is reeled in too; land it hits reels you to it.', category: 'firearm', use: 'shot', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 10, crater: 0, bias: 0, retreat: RETREAT_TICKS, classic: false },
  skimmer: { name: 'Skimming stone', desc: 'Thrown, and ignores the wind. Meeting the water at a shallow angle it skips off it, up to four times; it bursts for 40 on land or a slug.', category: 'special', use: 'charge', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 40, crater: 36, bias: 10, retreat: RETREAT_TICKS, classic: false },
  bathtub: { name: 'Bathtub', desc: 'Only from crates. Pick a point: a cast-iron bath drops on it, bursts for 60, and its water washes every slug within 160 px away.', category: 'special', use: 'target', ammo: 0, fuse: false, wind: false, aims: false, ends: true, damage: 60, crater: 52, bias: 30, retreat: RETREAT_TICKS, classic: false },
  marble: { name: 'Marble', desc: 'Flies straight and glances off the land up to five times; 30 damage to the first slug, barrel or crate it meets, which can be you.', category: 'firearm', use: 'shot', ammo: 2, fuse: false, wind: false, aims: true, ends: true, damage: 30, crater: 10, bias: 5, retreat: RETREAT_TICKS, classic: false },
};

/** What each utility switches on, as a bit of `SlugsState.boost`. */
export const BOOST = { lowgrav: 1, fastwalk: 2, laser: 4, double: 8 } as const;
export type BoostId = keyof typeof BOOST;
export const isBoost = (w: WeaponId): w is BoostId => w in BOOST;

/** Gravity this tick: halved while a low gravity is on, for everything that falls. */
export const gravity = (state: SlugsState) => {
  const g = Math.trunc((GRAVITY * state.opts.gravity) / 100);
  return state.boost & BOOST.lowgrav ? g >> 1 : g;
};

const CLUSTER_BITS = 5;
/** Mortar bomblets: about 19 hp and 35 px craters each (worms2d.info). How many there are is ours. */
const MORTAR_BITS = 5;
const MORTAR_BIT = { damage: 19, crater: 17 };
const CLUSTER_BIT = { damage: 26, crater: 23 };
/** Cluster bits go off on contact or after 9 s. */
const BIT_LIFE = 9 * 50;
const POD_SEEDS = 4;
const SHOTGUN_SHOTS = 2;
const SHOT_RANGE = 900;
/** A long shot crosses the whole map: 2400 px, or the field's width on a field wider than that. */
const longRange = (t: Uint8Array) => Math.max(2400, widthOf(t));
const DYNAMITE_FUSE = 5 * 50;
const JAR_FUSE = 3 * 50;
export const STRIKE_MISSILES = 5;
const STRIKE_GAP = 26;
/** Steep, so a hill beside the point picked rarely takes the missiles meant for it. Ours. */
const STRIKE_SPEED = 3 * ONE;
const STRIKE_FALL = 8 * ONE;
/** Hail: stones, the gap between two, how far one strays from its place, and the px of sky between one and the next. Ours. */
export const HAIL_STONES = 10;
export const HAIL_GAP = 16;
export const HAIL_STRAY = 4;
const HAIL_STAGGER = 40;
/** Puffball: how far it throws slugs, and how fast one right beside it goes. Ours. */
export const PUFF_REACH = 90;
const PUFF_PUSH = 9 * ONE;
/** Salt: how far it carries, and what a salted slug loses after every turn. Ours. */
export const SALT_REACH = 60;
export const SALT_LOSS = 5;
/** Conker: bounces it cracks at before the pieces go off on contact, and how its two halves are thrown apart. Ours. */
export const CONKER_CRACKS = 2;
const CONKER_SPLIT = 2 * ONE;
const CONKER_POP = 4 * ONE;
/** Plughole: how far it drags, its gulps and the ticks between them, and the hop each gulp gives. Ours. */
export const PLUG_REACH = 150;
export const PLUG_GULPS = 3;
export const PLUG_GAP = 25;
const PLUG_HOP = 3 * ONE;
/** A hop of PLUG_HOP is in the air about 25 ticks: across twice that, it lands halfway to the hole. */
const PLUG_FLIGHT = 50;
const PLUG_TOP = 5 * ONE;
/**
 * Geyser: ticks of rumble, then of spout; the column's half width and height; how fast it lifts (times a build's
 * `thrown`) and how fast it spills what it lifts off to one side. Ours.
 */
export const GEYSER_RUMBLE = 40;
export const GEYSER_SPOUT = 60;
export const GEYSER_HALF = 16;
export const GEYSER_HIGH = 220;
const GEYSER_LIFT = 7 * ONE;
const GEYSER_SPILL = ONE / 2;
const GEYSER_VENT = 6;
/** Mud pie: the radius of the lump it leaves. Ours. */
export const MUD_REACH = 18;
/**
 * Boomerang: its fastest throw, the degrees it turns a tick (a whole loop in 1.8 s), how long it flies before it
 * drops, and how hard it knocks what it hits. Ours.
 */
const RANG_TOP = 14 * ONE;
export const RANG_TURN = 4;
export const RANG_LOOP = 100;
const RANG_KNOCK = 5 * ONE;
/** Marble: its speed, the bounces it takes before it breaks, and how long it lasts. Ours. */
const MARBLE_SPEED = 12 * ONE;
export const MARBLE_BOUNCES = 5;
const MARBLE_LIFE = 4 * 50;
/**
 * Harpoon: how far the line reaches, the hop a reeled slug or object is given, the most it may cross a tick, and
 * how far short of the shooter a reeled slug is aimed to land. Ours.
 */
export const HARPOON_REACH = 320;
const HARPOON_HOP = 4 * ONE;
const HARPOON_TOP = 10 * ONE;
const HARPOON_SHORT = 14;
/** Reeled to land, the shooter rises this much over the point it hit, to come down on top of it. Ours. */
const HARPOON_OVER = 20;
/** Reeled to land: how far up a face it looks for the top, and how far past the edge it lands. Ours. */
const HARPOON_CLIMB = 60;
const HARPOON_PAST = 8;
/** Skimming stone: skips it can take, and what a skip keeps of its speed along and off the water, of ONE. Ours. */
export const SKIM_MOST = 4;
const SKIM_ALONG = 55705;
const SKIM_OFF = 45875;
/** Slower than this along the water, or steeper than 1 in 2, it sinks rather than skips. Ours. */
const SKIM_SLOWEST = 3 * ONE;
/** Bathtub: how far its water reaches and how fast it throws a slug right beside it. Ours. */
export const BATH_REACH = 160;
const BATH_PUSH = 8 * ONE;
/** Homing: flies as a shell for 0.5 s, steers until 4 s, goes off by itself at 10 s. */
const HOMING_LOCK = 25;
const HOMING_END = 200;
const HOMING_LIFE = 500;
/** Speed it steers toward, and the share of the gap closed each tick. Ours. */
const HOMING_SPEED = 12 * ONE;
const HOMING_TURN = 8;
/** Borer: tunnelling speed and ticks of tunnel before it bursts (about 90 px). Ours. */
const BORER_SPEED = 2 * ONE;
const BORER_TICKS = 45;
const BORER_HOLE = 7;
/** Snail: crawl speed, longest life, and hops at one wall before it turns. Ours, except the 20 s. */
const SNAIL_SPEED = Math.trunc(1.5 * ONE);
const SNAIL_LIFE = 20 * 50;
const SNAIL_HOPS = 2;
const SNAIL_HALF = 4;
/** Millstone: fastest fall, and ticks between two of its blasts. Ours. */
const STONE_FALL = 9 * ONE;
const STONE_GAP = 6;
/** Bullets: tick gap and rounds. Handgun gap and every spread are ours. */
const BURST: Partial<Record<WeaponId, { rounds: number; gap: number; spread: number }>> = {
  handgun: { rounds: 6, gap: 10, spread: 0 },
  machinegun: { rounds: 10, gap: 6, spread: 3 },
  minigun: { rounds: 20, gap: 3, spread: 4 },
};
/** Close combat reach in front of the slug. Ours. */
const MELEE_REACH = 18;
/** Spade at 45° throws a slug about 643 px on the flat: v = sqrt(643 × 0.24). */
const SPADE_SPEED = Math.trunc(12.42 * ONE);
const UPPERCUT_SELF = -5 * ONE;
const UPPERCUT_THROW = 9 * ONE;
const PROD_PUSH = 2 * ONE;
/** Dig tools last 5 s. Blowtorch tunnels about 141 px in that time, the drill about 158 px down. */
const DIG_TICKS = 250;
const TORCH_RATE = Math.trunc((141 * ONE) / 250);
const DRILL_RATE = Math.trunc((158 * ONE) / 250);
/** Rope: reach and the 16 px/frame cap from the source; the rest is ours. */
const ROPE_MAX = 378;
const ROPE_MIN = 10;
const ROPE_CAP = 16 * ONE;
/** Rope shots a turn: the source's default rope power 3 allows 2. */
const ROPE_SHOTS = 2;
const ROPE_REEL = 2 * ONE;
const ROPE_PUSH = 6554;
/** Shortest stretch of rope between two bends; closer bends are the same corner. */
const ROPE_BEND_MIN = 3;
/** Jetpack: 30 fuel, 6 a second per thruster, 5 px/frame cap. Thrust strengths are ours. */
const JET_FUEL = 30 * 50;
const JET_BURN = 6;
const JET_CAP = 5 * ONE;
const JET_UP = Math.trunc(GRAVITY * 1.8);
const JET_SIDE = Math.trunc(GRAVITY * 0.6);
/** Parachute: fall speed and the drift per wind step. Ours. */
const CHUTE_FALL = Math.trunc(1.5 * ONE);
const CHUTE_DRIFT = Math.trunc(0.25 * ONE);
const TELEPORT_TOP = 10;
/** Girder: reach about 200 px, long beam about 64 px, eight angles in 22.5° steps. Thickness ours. */
export const GIRDER_REACH = 200;
export const GIRDER_HALF = 32;
const GIRDER_THICK = 3;
const GIRDER_DIR: readonly (readonly [number, number])[] = [
  [65536, 0], [60547, 25080], [46341, 46341], [25080, 60547], [0, 65536], [-25080, 60547], [-46341, 46341], [-60547, 25080],
];
/** Mines: a 48 px diamond trips them, 3 s when placed by a slug; one trigger in each six is a dud. */
const MINE_REACH = 48;
const MINE_FUSE = 3 * 50;
const DUD_BAG = 6;
const MINE_HALF = { w: 4, h: 2 };
/** Barrels: what they take before they burst, and the burst. All ours (the source gives no numbers). */
/** Any blast that reaches a barrel with this much damage left bursts it. At 40, a bazooka had to land within 10 px and an air strike never did it. */
const BARREL_HP = 10;
const BARREL_HALF = { w: 6, h: 8 };
const BARREL_BLAST = { damage: 50, crater: 40, bias: 50 };
/**
 * Crates. From the source: at most 5 on the map, none dropped within 64 px (diamond) of another
 * object, 25 hp in a health crate, weights weapon 20, health 10, utility 10 (Intermediate scheme),
 * utility contents by its weights limited to the utilities Slugs has, no infinite-ammo weapon in a
 * weapon crate, no health crates in sudden death. Ours: a crate on half the turns as a fresh roll
 * (the source draws from a bag whose total it does not give), the 12 px box, the drop height,
 * equal weights within a weapon crate, and a broken weapon crate going off like a slug popping.
 */
const CRATE_MOST = 5;
const CRATE_GAP = 64;
export const CRATE_HEALTH = 25;
const CRATE_CHANCE = 50;
const CRATE_HALF = { w: 6, h: 6 };
/** Dropped this far above where it lands, so it comes down in view in about 2 s rather than from the top of the map. */
const CRATE_DROP = 160;
export type CrateKind = 'weapon' | 'health' | 'utility';
const CRATE_KINDS: readonly (readonly [CrateKind, number])[] = [['weapon', 20], ['health', 10], ['utility', 10]];
const UTILITY_GIFTS: readonly (readonly [WeaponId, number])[] = [['fastwalk', 20], ['laser', 10], ['double', 15], ['lowgrav', 10], ['jetpack', 10]];
/** The bathtub has no stock to start with: a crate is the only way to get one. */
export const WEAPON_GIFTS = WEAPONS.filter((w) => (WEAPON[w].ammo > 0 || w === 'bathtub') && !UTILITY_GIFTS.some(([u]) => u === w));
export const crateKind = (gift: Gift): CrateKind =>
  gift === 'health' ? 'health' : UTILITY_GIFTS.some(([u]) => u === gift) ? 'utility' : 'weapon';
/** A spring pad lies low, as a mine does, and wider. Ours. */
const SPRING_HALF = { w: 6, h: 3 };
export const objHalf = (kind: ObjKind) => (kind === 'mine' ? MINE_HALF : kind === 'crate' ? CRATE_HALF : kind === 'spring' ? SPRING_HALF : BARREL_HALF);
/** A grenade keeps 96% of its speed along the ground, and 60% (high bounce) or 30% (low) of it off the ground. */
const BOUNCE_ALONG = 62915;
const BOUNCE_HIGH = 39322;
const BOUNCE_LOW = 19661;
/** A thrown thing this slow, with ground under it, stops. Ours. */
const REST_SPEED = Math.trunc(0.6 * ONE);
/**
 * Ground steeper than 1 in 2 (about 27°) does not hold what slides or rolls on it: a thrown slug,
 * a grenade or a mine goes on down it. A slug standing on it stays put. Ours: the source gives none.
 */
const HOLD_SLOPE = ONE / 2;
/** A thrown slug coming down keeps this much of its speed into the ground, back off it. Ours. */
const SLUG_BOUNCE = 19661;
/** It flies on off a bounce only if that leaves it at least this fast off the ground; slower, it slides. Ours. */
const SLUG_HOP = ONE;
/** Slug death: a small burst of up to 25 hp. */
const POP_DAMAGE = 25;
const POP_CRATER = 20;

export type ProjKind =
  | 'shell' | 'grenade' | 'cluster' | 'bit' | 'dynamite' | 'missile'
  | 'homing' | 'mortar' | 'pod' | 'seed' | 'jar' | 'borer' | 'snail' | 'stone'
  | 'sticky' | 'puffball' | 'salt' | 'hailstone'
  | 'conker' | 'conkerhalf' | 'plughole' | 'geyser' | 'mudpie' | 'boomerang' | 'marble'
  | 'skimmer' | 'bathtub';

export interface Proj {
  id: number;
  kind: ProjKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Ticks to go off; -1 goes off on contact. */
  fuse: number;
  bounce: number;
  wind: boolean;
  damage: number;
  crater: number;
  bias: number;
  owner: number;
  /** Has left its owner's body, so it can hit them. */
  free: boolean;
  rest: boolean;
  /** Ticks since launch. */
  age: number;
  /** Goes off by itself at this age; -1 never. */
  life: number;
  /** Sticky grenade: what it clings to, the slug's or object's id in `on`; null while loose. */
  stuck: 'land' | 'slug' | 'obj' | null;
  on: number;
  /**
   * The point a homing missile steers to, in px. A sticky grenade on a slug or object: where on it, from its middle.
   * A boomerang: the heading it was thrown at, in degrees from its facing, and its speed.
   */
  tx: number;
  ty: number;
  /** Which way a snail crawls, or a boomerang was thrown. */
  dir: 1 | -1;
  /**
   * Borer: ticks of tunnel left once it has met land (0 before). Millstone: ticks until it can burst again.
   * Plughole: ticks until it bursts, once it has landed (0 before).
   */
  dig: number;
  /** Snail: hops at the wall in front of it. Conker: cracks so far. Marble: bounces so far. Boomerang: 1 once it drops. */
  hops: number;
}

export type ObjKind = 'mine' | 'barrel' | 'crate' | 'spring';

/** What a crate holds: a weapon or utility for the team that picks it up, or health for the slug. */
export type Gift = WeaponId | 'health';

/** Things lying on the land between turns: mines, barrels, crates and spring pads. */
export interface Obj {
  id: number;
  kind: ObjKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rest: boolean;
  /** Mine: ticks until it goes off once tripped; -1 not tripped. */
  fuse: number;
  /** Mine: the fuse it lights with. */
  delay: number;
  /** Mine: tripped and fizzled; it never goes off. */
  dud: boolean;
  /** Mine: ticks before a slug can trip it, so whoever drops it has the retreat to get clear. Spring: ticks before it throws again. */
  arm: number;
  /** Barrel: damage it takes before it bursts. Crate: 1, and 0 once a blast has broken it. */
  hp: number;
  /** Crate: what is in it; null for anything else. */
  gift: Gift | null;
  /** Crate: still under its parachute, until it first lands or a blast knocks it. */
  chute: boolean;
  /** Mine: laid as this turn's attack, so a double damage switched on this turn counts for it. */
  laid: boolean;
}

/** A rope from its first anchor, bent round corners: the slug swings on the last point. */
export interface Rope {
  /** Anchor, then each corner it is wrapped round, in px. `side` is the turn it wrapped with, to unwrap. */
  pts: { x: number; y: number; side: number }[];
  /** Free length from the last point to the slug, fixed point. */
  len: number;
}

/** A gun firing a burst, or a tool digging, over several ticks. */
export interface Using {
  w: WeaponId;
  /** Rounds, or dig ticks, left. */
  left: number;
  t: number;
  /** Slugs a dig tool has already hurt. */
  hit: number[];
}

// --- State ---

export type Control = 'human' | 1 | 2 | 3 | 4 | 5;

export interface TeamSetup {
  name: string;
  control: Control;
}

export interface Team {
  name: string;
  color: number;
  control: Control;
  slugs: number[];
  /** Index into slugs of the one that went last. */
  last: number;
  out: boolean;
  ammo: Record<WeaponId, number>;
  /** The weapon, fuse and bounce this team last chose, taken up again at the start of its next turn. */
  weapon: WeaponId;
  fuse: number;
  bounceHigh: boolean;
  /** How the computer plays this team, if it does. */
  temper: Temper;
  /**
   * The computer's ranging, kept from turn to turn: the enemy this team last shot at (-1 none) and where it
   * stood, the shots it has had at it there, and the error the last one carried, as CpuPlan's. Plain values,
   * so cloneState's copy of a team is a full one.
   */
  ranged: number;
  rangedX: number;
  rangedY: number;
  rangedN: number;
  offAim: number;
  offPower: number;
}

export interface Slug {
  id: number;
  team: number;
  name: string;
  build: Build;
  /** Loses SALT_LOSS hp after every turn until it picks up a health crate. */
  salted: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 'rope' swinging, 'jet' on a jetpack, 'chute' under a parachute, 'zip' hanging from a zip line, 'climb' on a cord hung from a ledge. */
  mode: 'stand' | 'air' | 'slide' | 'rope' | 'jet' | 'chute' | 'zip' | 'climb';
  /** Thrown by a blast or a blow: it cannot steer, and skids where it lands. */
  blown: boolean;
  /** Jetpack thrusters burning this tick, as KEY bits (up, left, right); 0 or absent when none. */
  thrust?: number;
  facing: 1 | -1;
  aim: number;
  hp: number;
  /** What its label shows. It catches up with hp when the turn's damage is counted. */
  shown: number;
  alive: boolean;
  drowned: boolean;
  walk: number;
  /** Ticks since it last moved, for the drawing. */
  still: number;
  /** Ticks spent sliding since it last stood or was thrown, hops between slides included. */
  slid: number;
}

/** What set off a blast: a projectile, a weapon fired straight, a barrel, a mine, a weapon crate, or a slug popping. */
export type BoomSource = ProjKind | WeaponId | ObjKind | 'pop';

export type Phase = 'place' | 'ready' | 'turn' | 'retreat' | 'settle' | 'tally' | 'deaths' | 'over';

export type SlugEvent =
  /** `src` is what went off, when the rules know it. */
  | { k: 'boom'; x: number; y: number; r: number; src?: BoomSource }
  | { k: 'fire'; w: WeaponId; x: number; y: number }
  /** A straight shot by slug `id`, from its gun at (x0, y0). */
  | { k: 'shot'; id: number; x0: number; y0: number; x1: number; y1: number }
  | { k: 'splash'; x: number; big: boolean }
  | { k: 'bounce'; x: number; y: number }
  /** `salted` is a salted slug's loss after a turn, which is no one's shot. */
  | { k: 'hurt'; id: number; dmg: number; salted?: true }
  | { k: 'fall'; id: number; dmg: number }
  | { k: 'die'; id: number }
  | { k: 'drown'; id: number }
  | { k: 'turn'; id: number }
  | { k: 'jump'; id: number }
  | { k: 'sudden' }
  | { k: 'rise' }
  /** Land changed in this box (dig, tunnel, girder) other than by a 'boom'; redraw it from the terrain. */
  | { k: 'land'; x0: number; y0: number; x1: number; y1: number }
  /** Rope caught at (x, y), or flew out to (x, y) and caught nothing. */
  | { k: 'rope'; x: number; y: number; hit: boolean }
  | { k: 'unrope'; id: number }
  | { k: 'teleport'; id: number; x0: number; y0: number; x1: number; y1: number }
  | { k: 'girder'; x0: number; y0: number; x1: number; y1: number }
  /** A mine was tripped; it goes off (or fizzles) in `fuse` ticks. */
  | { k: 'mine'; id: number; fuse: number }
  | { k: 'dud'; x: number; y: number }
  /** A close-combat blow landed on slug `id`. */
  | { k: 'blow'; w: WeaponId; id: number }
  | { k: 'jet'; id: number; on: boolean }
  | { k: 'chute'; id: number; open: boolean }
  /** A crate starts its drop at x. */
  | { k: 'crate'; x: number }
  /** Slug `id` picked up a crate at (x, y). */
  | { k: 'gift'; id: number; what: Gift; x: number; y: number }
  /**
   * A puffball or a salt bag burst at (x, y), reaching `r` px; a plughole gulped there, dragging from `r` px; a mud
   * pie left a lump of land `r` px round there.
   */
  | { k: 'puff' | 'salt'; x: number; y: number; r: number }
  | { k: 'gulp'; x: number; y: number; r: number }
  | { k: 'mud'; x: number; y: number; r: number }
  /** A geyser at (x, y) began to rumble, or to spout. */
  | { k: 'geyser'; x: number; y: number; spout: boolean }
  /** Slug `id` caught its own boomerang. */
  | { k: 'catch'; id: number; x: number; y: number }
  /** Slug `id` fired a harpoon from (x0, y0); it stopped at (x1, y1) on a slug, an object, land, or nothing. */
  | { k: 'harpoon'; id: number; x0: number; y0: number; x1: number; y1: number; on: 'slug' | 'obj' | 'land' | 'none' }
  /** A bathtub's water thrown out from (x, y), reaching `r` px. */
  | { k: 'wash'; x: number; y: number; r: number }
  /** Slug `id` switched on a utility. */
  | { k: 'boost'; id: number; w: WeaponId }
  /** Slug `id` caught zip line `line`, or came off it. */
  | { k: 'zip'; id: number; line: number; on: boolean }
  /** Zip line `line` was cut, or lost a post, at (x, y). */
  | { k: 'zipcut'; line: number; x: number; y: number }
  /** Slug `id` took hold of cord `cord`, or came off it. */
  | { k: 'cord'; id: number; cord: number; on: boolean }
  /** Cord `cord` was cut at row `y`, or fell whole; `len` px of it came away, from `y` down. */
  | { k: 'cordcut'; cord: number; y: number; len: number }
  /** Spring pad `id`, lying at (x, y), threw a slug or a shot. */
  | { k: 'spring'; id: number; x: number; y: number };

/** Where the computer's turn has got to: searching shots, looking for a place to move to, moving, trying out the shot, aiming it. */
export type CpuStage = 'shots' | 'moves' | 'move' | 'check' | 'aim';
export type CpuMove = 'walk' | 'jet' | 'rope' | 'teleport';
/**
 * A computer team's way of playing, dealt from the match seed so that two computer teams in a match differ
 * and a seed plays the same again. It leans the weapons picked and where the slug goes; it never changes
 * how well the level aims. Ours.
 */
export type Temper = 'bomber' | 'marksman' | 'digger' | 'daredevil' | 'hoarder';
export const TEMPERS: readonly Temper[] = ['bomber', 'marksman', 'digger', 'daredevil', 'hoarder'];
/**
 * A lapse the lower levels may have on a turn: 'wind' aims as if there were none, 'blast' forgets its own
 * blast reaches it, 'ledge' runs from its shot without minding a drop onto land.
 */
export type CpuSlip = 'none' | 'wind' | 'blast' | 'ledge';

/** The computer's turn so far. Plain values only, so cloneState's shallow copy is a full one. */
export interface CpuPlan {
  stage: CpuStage;
  /** The next search job, or move to try. */
  step: number;
  /** The best shot's worth so far (see `worth`). */
  score: number;
  weapon: WeaponId;
  facing: 1 | -1;
  aim: number;
  power: number;
  fuse: number;
  /** Where the shot is expected to go off, or the point picked for a 'target' or 'mark' weapon. */
  tx: number;
  ty: number;
  /** The shot as found, before the level's error. */
  aim0: number;
  power0: number;
  tx0: number;
  fuse0: number;
  /** Shots tried out and turned down for hurting its own side. */
  tries: number;
  /** A weapon left out of the second search after its shot kept hurting its own side. */
  banned: WeaponId | null;
  move: CpuMove | null;
  dir: 1 | -1;
  /** Ticks of walking, of rising on the jetpack, or of swinging on the rope. */
  len: number;
  moveAim: number;
  /** Teleport point. */
  mx: number;
  my: number;
  moveScore: number;
  moveT: number;
  /** Ticks on the jetpack or rope so far; -1 after the rope is fired and before it catches. */
  flown: number;
  moves: number;
  /** The team's temperament; null on a scratch plan that only ranks places to stand. */
  temper: Temper | null;
  /** This turn's draw for which weapons it fancies (see `liking`). */
  mood: number;
  /** The weapon the team had in hand as the turn began, fancied a little less so the same one does not come out every turn. */
  last: WeaponId | null;
  slip: CpuSlip;
  /** The wind it searches in, in WIND_FINE parts of a step: the real one as its level misjudges it. */
  wind: number;
  /** The enemy the shot is meant for, or -1. */
  target: number;
  /** The error the shot carries, in eighths of a degree and of a power tick. */
  offAim: number;
  offPower: number;
  /** A utility to switch on before it fires. */
  boost: BoostId | null;
  /** After firing: the column it makes for, or -1 until that is chosen. */
  goX: number;
  /** The coarse look (quickWorth) from where it stands, which a place to move to is weighed against. */
  quick: number;
}

export interface SlugsState {
  seed: number;
  rng: number;
  tick: number;
  /**
   * One byte a pixel: 0 empty, 1 land, 2 girder (destructible like land, drawn differently), 3 steel (STEEL: never carved),
   * 4 a bridge's planks (WOOD: destructible like land).
   */
  terrain: Uint8Array;
  water: number;
  wind: number;
  teams: Team[];
  slugs: Slug[];
  projs: Proj[];
  objs: Obj[];
  nextId: number;
  phase: Phase;
  /** Ticks into the phase. */
  phaseT: number;
  /** Turn time left, in ticks, while the timer runs. */
  timeLeft: number;
  roundT: number;
  sudden: boolean;
  activeTeam: number;
  active: number;
  weapon: WeaponId;
  fuse: number;
  bounceHigh: boolean;
  charging: boolean;
  power: number;
  shotsLeft: number;
  held: number;
  quiet: number;
  winner: number | null;
  plan: CpuPlan | null;
  /** The point marked for a 'mark' weapon, in px. */
  mark: { x: number; y: number } | null;
  /** Girder angle, 0..7 in 22.5° steps clockwise from flat. */
  girderRot: number;
  using: Using | null;
  /** Id of the projectile fire sets off (a snail); -1 none. */
  remote: number;
  rope: Rope | null;
  ropeShots: number;
  /** Zip lines strung when the map was made, by id. */
  zips: Zip[];
  /** The slug hanging from a zip line, if one is. */
  ride: Ride | null;
  /** Bridges and jetties laid into the land when the map was made, by id. */
  bridges: Bridge[];
  /** Ropes hung from ledges when the map was made, by id. */
  cords: Cord[];
  /** The slug climbing a cord, if one is. */
  grip: Grip | null;
  jetFuel: number;
  /** Utilities on until the next turn begins, as BOOST bits. */
  boost: number;
  /** Mine triggers still to draw before the bag is refilled; 1 is a dud. */
  dudBag: number[];
  /** Slugs still to be placed by their teams, the one being placed first; it stands hidden at its automatic seat meanwhile. */
  placing: number[];
  /** While slugs are placed: every place one may start, in a shuffled order for the automatic pick. Empty after. */
  seats: Spot[];
  opts: SlugsOptions;
  events: SlugEvent[];
}

/**
 * Keys held this tick. While on a rope, up and down climb and left and right
 * swing; on a jetpack, up, left and right are the thrusters. Otherwise up and
 * down aim and left and right walk.
 */
export const KEY = { left: 1, right: 2, up: 4, down: 8, fire: 16, fine: 32 } as const;

/**
 * One-off actions. 'jump' leaps forward and also lets go of a rope; 'backjump'
 * leaps back, 'hop' straight up and 'flip' is the high backflip. 'target' picks the point for
 * a 'target' weapon (which sets it off) or marks it for a 'mark' weapon.
 * 'girder' sets the girder's angle, 0..7.
 */
export type Act =
  | { t: 'jump' }
  | { t: 'flip' }
  | { t: 'backjump' }
  | { t: 'hop' }
  | { t: 'weapon'; w: WeaponId }
  | { t: 'fuse'; n: number }
  | { t: 'bounce' }
  | { t: 'target'; x: number; y: number }
  | { t: 'girder'; rot: number }
  | { t: 'skip' }
  | { t: 'surrender' };

export interface Input {
  keys: number;
  act?: Act;
}

export const TEAM_COLORS = ['#e5484d', '#3e8ef7', '#30a46c', '#e9c03a', '#d6409f', '#12a5b8'];

const SLUG_NAMES = [
  'Gloop', 'Ooze', 'Drizzle', 'Sprout', 'Mossy', 'Pebble', 'Slick', 'Dewdrop', 'Squelch', 'Tumble', 'Fern', 'Clover',
  'Puddle', 'Smudge', 'Wobble', 'Truffle', 'Bramble', 'Crumb', 'Sludge', 'Gherkin', 'Velvet', 'Glint', 'Mudlark', 'Nettle',
  'Parsnip', 'Rhubarb', 'Soggy', 'Toadstool', 'Bogey', 'Custard', 'Dribble', 'Lichen', 'Marrow', 'Noodle', 'Pickle', 'Spud',
  'Splodge', 'Mulch', 'Biscuit', 'Turnip', 'Wellie', 'Drip', 'Gumbo', 'Sprocket', 'Pudding', 'Tadpole', 'Blot', 'Squidge',
  'Bumble', 'Conker', 'Dumpling', 'Fungus', 'Goober', 'Haggis', 'Inkblot', 'Jelly', 'Kelp', 'Limpet', 'Muddle', 'Nugget',
  'Oatcake', 'Quagmire', 'Radish', 'Slurp', 'Trickle', 'Vinegar', 'Waffle', 'Yolk', 'Zest', 'Algae', 'Barnacle', 'Crumpet',
  'Dollop', 'Eggnog', 'Flump', 'Gravy', 'Hummus', 'Jumble', 'Kipper', 'Leek', 'Mildew', 'Nibble', 'Okra', 'Plop',
  'Quince', 'Ripple', 'Sorrel', 'Treacle', 'Vetch', 'Wilt', 'Yam', 'Zucchini', 'Acorn', 'Bogwort', 'Chutney', 'Dandelion',
  'Earwig', 'Fennel', 'Gristle', 'Hiccup', 'Ivy', 'Jam', 'Kale', 'Loam', 'Mash', 'Nudge', 'Oyster', 'Peat',
  'Quiver', 'Rummage', 'Stodge', 'Thistle', 'Vole', 'Whiff', 'Yeast', 'Burp', 'Compost', 'Damp', 'Fidget', 'Goo',
  'Sponge', 'Syrup', 'Tapioca', 'Twig', 'Wiggle', 'Porridge', 'Scone', 'Sprat', 'Stew', 'Suet', 'Swede', 'Trifle',
  'Whelk', 'Woodlouse',
];

// --- Terrain ---

export const solidAt = (t: Uint8Array, x: number, y: number) => {
  const W = widthOf(t);
  return x >= 0 && x < W && y >= 0 && y < H && t[y * W + x] !== 0;
};

function noise1(x: number, cell: number, seed: number): number {
  const i = Math.floor(x / cell);
  const f = x - i * cell;
  const a = hash2(i, 0, seed) & 1023;
  const b = hash2(i + 1, 0, seed) & 1023;
  const s = Math.trunc((f * f * (3 * cell - 2 * f)) / (cell * cell));
  return a + Math.trunc(((b - a) * s) / cell);
}

function noise2(x: number, y: number, cell: number, seed: number): number {
  const ix = Math.floor(x / cell);
  const iy = Math.floor(y / cell);
  const fx = x - ix * cell;
  const fy = y - iy * cell;
  const sx = Math.trunc((fx * fx * (3 * cell - 2 * fx)) / (cell * cell));
  const sy = Math.trunc((fy * fy * (3 * cell - 2 * fy)) / (cell * cell));
  const a = hash2(ix, iy, seed) & 1023;
  const b = hash2(ix + 1, iy, seed) & 1023;
  const c = hash2(ix, iy + 1, seed) & 1023;
  const d = hash2(ix + 1, iy + 1, seed) & 1023;
  const top = a + Math.trunc(((b - a) * sx) / cell);
  const bottom = c + Math.trunc(((d - c) * sx) / cell);
  return top + Math.trunc(((bottom - top) * sy) / cell);
}

/** Island spans on the regular field; other widths scale them. */
const ISLAND_SPANS: readonly (readonly [number, number])[][] = [
  [[120, 1800]],
  [[80, 880], [1040, 1840]],
  [[60, 620], [700, 1220], [1300, 1860]],
];

/** Land from the seed: one, two or three islands with rough edges, overhangs and caves. */
export function buildTerrain(seed: number, W = FIELD_W.regular): Uint8Array {
  const g = { rng: seed >>> 0 };
  const spans = ISLAND_SPANS[randInt(g, ISLAND_SPANS.length)].map(([a, b]) => [Math.trunc((a * W) / 1920), Math.trunc((b * W) / 1920)]);
  const top = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    const span = spans.find(([a, b]) => x >= a && x <= b);
    if (!span) {
      top[x] = H * 2;
      continue;
    }
    const edge = Math.min(x - span[0], span[1] - x);
    const taper = edge < 140 ? Math.trunc(((140 - edge) * (140 - edge) * 420) / (140 * 140)) : 0;
    top[x] =
      430 -
      Math.trunc((noise1(x, 260, seed) * 230) / 1023) -
      Math.trunc((noise1(x, 90, seed + 1) * 70) / 1023) -
      Math.trunc((noise1(x, 31, seed + 2) * 18) / 1023) +
      90 +
      taper;
  }
  const t = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const rough = Math.trunc((noise2(x, y, 70, seed + 3) * 90) / 1023) + Math.trunc((noise2(x, y, 23, seed + 4) * 26) / 1023) - 58;
      if (y - top[x] + rough > 0) t[y * W + x] = 1;
    }
  }
  const holes = 7 + randInt(g, 7);
  for (let i = 0; i < holes; i++) {
    const [a, b] = spans[randInt(g, spans.length)];
    const cx = a + 60 + randInt(g, Math.max(1, b - a - 120));
    const cy = top[cx] + 50 + randInt(g, Math.max(1, WATER_START - top[cx]));
    const r = 18 + randInt(g, 40);
    carve(t, cx, cy, r, false);
  }
  const chunks = randInt(g, 4);
  for (let i = 0; i < chunks; i++) {
    const cx = 200 + randInt(g, W - 400);
    const cy = 140 + randInt(g, 160);
    const rx = 30 + randInt(g, 50);
    const ry = 14 + randInt(g, 18);
    for (let y = cy - ry - 20; y <= cy + ry + 20; y++) {
      for (let x = cx - rx - 20; x <= cx + rx + 20; x++) {
        if (x < 0 || x >= W || y < 0 || y >= H) continue;
        const dx = ((x - cx) * 100) / rx;
        const dy = ((y - cy) * 100) / ry;
        const wobble = Math.trunc((noise2(x, y, 14, seed + 5) * 40) / 1023);
        if (dx * dx + dy * dy < (100 + wobble - 20) * (100 + wobble - 20)) t[y * W + x] = 1;
      }
    }
  }
  return smooth(t);
}

/** One pass of a 3x3 majority vote, which rubs off single-pixel spikes and pits. */
function smooth(t: Uint8Array): Uint8Array {
  const W = widthOf(t);
  const out = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += t[(y + dy) * W + x + dx];
      out[y * W + x] = n >= 5 ? 1 : 0;
    }
  }
  return out;
}

/** Terrain value for land nothing can carve: blasts, tools and girders leave it as it is. */
export const STEEL = 3;

/**
 * The seabed: the map's own land from this row down, which nothing digs in play. Without it a
 * crater on low ground opened straight onto the water and drowned healthy slugs. A girder down
 * here can still be blown away.
 */
export const BED_TOP = WATER_START - 40;

const inBed = (t: Uint8Array, i: number) => i >= BED_TOP * widthOf(t) && t[i] === 1;

function clearSpan(t: Uint8Array, from: number, to: number): void {
  for (let i = from; i < to; i++) if (t[i] !== STEEL && !inBed(t, i)) t[i] = 0;
}

/** Blow a round hole in the land. A map being made passes `bed` false, as its own hollows reach the water. */
export function carve(t: Uint8Array, cx: number, cy: number, r: number, bed = true): void {
  const W = widthOf(t);
  for (let dy = -r; dy <= r; dy++) {
    const y = cy + dy;
    if (y < 0 || y >= H) continue;
    const span = isqrt(r * r - dy * dy);
    const x0 = Math.max(0, cx - span);
    const x1 = Math.min(W - 1, cx + span);
    if (x1 < x0) continue;
    if (bed) clearSpan(t, y * W + x0, y * W + x1 + 1);
    else t.fill(0, y * W + x0, y * W + x1 + 1);
  }
}

function carveBox(state: SlugsState, x0: number, y0: number, x1: number, y1: number, live: boolean): void {
  const W = widthOf(state.terrain);
  const ax = Math.max(0, x0);
  const bx = Math.min(W - 1, x1);
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) if (bx >= ax) clearSpan(state.terrain, y * W + ax, y * W + bx + 1);
  if (live) state.events.push({ k: 'land', x0, y0, x1, y1 });
}

// --- Bodies against the land ---

/**
 * Whether the box about (x, y) holds no land. The computer's walks ask this hundreds of thousands of times
 * a turn, so it reads the rows itself, and from the bottom up: what stops a body is most often under it.
 */
function boxFree(t: Uint8Array, x: number, y: number, hw: number, hh: number): boolean {
  const W = widthOf(t);
  const from = Math.max(0, x - hw);
  const to = Math.min(W - 1, x + hw);
  for (let row = y + hh - 1; row >= y - hh; row--) {
    if (row < 0 || row >= H) continue;
    for (let i = row * W + from, end = row * W + to; i <= end; i++) if (t[i] !== 0) return false;
  }
  return true;
}

/** Whether the row a slug's box newly covers one px lower than (x, y) is clear: with the box clear at y, it is then clear at y + 1. */
function rowUnderFree(t: Uint8Array, x: number, y: number): boolean {
  const row = y + SLUG_HALF_H;
  if (row < 0 || row >= H) return true;
  const W = widthOf(t);
  for (let i = row * W + Math.max(0, x - SLUG_HALF_W), end = row * W + Math.min(W - 1, x + SLUG_HALF_W); i <= end; i++) if (t[i] !== 0) return false;
  return true;
}

export function fits(t: Uint8Array, x: number, y: number): boolean {
  return boxFree(t, x, y, SLUG_HALF_W, SLUG_HALF_H);
}

const grounded = (t: Uint8Array, x: number, y: number) => !fits(t, x, y + 1);

const inBarrel = (o: Obj, x: number, y: number) =>
  Math.abs(px(o.x) - x) <= SLUG_HALF_W + BARREL_HALF.w && Math.abs(px(o.y) - y) < SLUG_HALF_H + BARREL_HALF.h;

const NO_BARRELS: readonly Obj[] = [];

/** The barrels a slug cannot pass and can stand on. Not one it is already inside, as when one fell on it: it would be held there. */
function barrelsFor(state: SlugsState, slug: Slug): readonly Obj[] {
  if (!state.objs.some((o) => o.kind === 'barrel')) return NO_BARRELS;
  return state.objs.filter((o) => o.kind === 'barrel' && !inBarrel(o, px(slug.x), px(slug.y)));
}

const fitsAmong = (t: Uint8Array, barrels: readonly Obj[], x: number, y: number) =>
  fits(t, x, y) && !barrels.some((o) => inBarrel(o, x, y));

/** Whether a barrel, and no land, is what a slug is standing on. */
const onBarrel = (state: SlugsState, slug: Slug) =>
  !grounded(state.terrain, px(slug.x), px(slug.y)) && !fitsAmong(state.terrain, barrelsFor(state, slug), px(slug.x), px(slug.y) + 1);

/** Which way the land around a point faces: the sum of the empty directions. Not normalised. */
function normalAt(t: Uint8Array, x: number, y: number): { nx: number; ny: number } {
  let nx = 0;
  let ny = 0;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (dx * dx + dy * dy > 16) continue;
      if (solidAt(t, x + dx, y + dy)) {
        nx -= dx;
        ny -= dy;
      }
    }
  }
  return nx === 0 && ny === 0 ? { nx: 0, ny: -1 } : { nx, ny };
}

/** Bounce a speed off a surface facing (nx, ny): `along` of the part along it kept, `off` of the part into it reversed. */
function reflect(b: { vx: number; vy: number }, nx: number, ny: number, along: number, off: number): number {
  const nn = nx * nx + ny * ny;
  const vn = b.vx * nx + b.vy * ny;
  if (vn >= 0 || nn === 0) return 0;
  const nvx = Math.trunc((vn * nx) / nn);
  const nvy = Math.trunc((vn * ny) / nn);
  const tvx = b.vx - nvx;
  const tvy = b.vy - nvy;
  b.vx = Math.trunc((tvx * along) / ONE) - Math.trunc((nvx * off) / ONE);
  b.vy = Math.trunc((tvy * along) / ONE) - Math.trunc((nvy * off) / ONE);
  return Math.trunc(-vn / isqrt(nn));
}

/** The top of the land in column x near row y: the first land row, looked for at most 8 px up or down. */
function surfaceAt(t: Uint8Array, x: number, y: number): number {
  if (solidAt(t, x, y)) {
    for (let d = 0; d < 8 && solidAt(t, x, y - 1); d++) y--;
  } else {
    for (let d = 0; d < 8 && !solidAt(t, x, y); d++) y++;
  }
  return y;
}

/**
 * How far the land at (x, y) drops from 4 px left of it to 4 px right, positive when it is lower to
 * the right. Measured from heights because the 4 px surface normal cannot tell 20° from 30° (it reads
 * a 30° slope anywhere from 0.29 to 0.71).
 */
const dropAt = (t: Uint8Array, x: number, y: number) => surfaceAt(t, x + 4, y) - surfaceAt(t, x - 4, y);

/** Whether land dropping `drop` px over 8 is gentle enough to hold what comes to rest on it. */
const holds = (drop: number) => Math.abs(drop) * ONE < 8 * HOLD_SLOPE;

/** Gravity's sideways pull on something on land dropping `drop` px over 8: g sin θ cos θ, positive to the right. */
const downhill = (state: SlugsState, drop: number) => Math.trunc((gravity(state) * 8 * drop) / (64 + drop * drop));

/**
 * Whether a shot that bounced off land facing `nx` goes on down it. The heights alone call the
 * lip of a cliff steep, where the land it sits on is flat: a bounce there goes straight back up, and it
 * would bounce on the spot for ever, never held.
 */
const rollsOn = (drop: number, nx: number) => !holds(drop) && Math.sign(nx) === Math.sign(drop);

/**
 * Something moving along steep land catches on each pixel step of it, and bouncing there would
 * leave it hanging mid-slope with its speed but never moving. Under 1 px/frame into the land it
 * rides over the step instead: this is the pixel to shift by, off the land along the way it faces most.
 */
function rideOver(b: { vx: number; vy: number }, n: { nx: number; ny: number }): { dx: number; dy: number } | undefined {
  if (-(b.vx * n.nx + b.vy * n.ny) >= ONE * isqrt(n.nx * n.nx + n.ny * n.ny)) return undefined;
  return Math.abs(n.nx) > -n.ny ? { dx: Math.sign(n.nx), dy: 0 } : { dx: 0, dy: -1 };
}

/** A unit vector (times ONE) from (x0, y0) to (x1, y1) in px; straight up when they are the same point. */
function unitTo(x0: number, y0: number, x1: number, y1: number): { ux: number; uy: number; d: number } {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const d = isqrt(dx * dx + dy * dy);
  if (d === 0) return { ux: 0, uy: -ONE, d: 0 };
  return { ux: Math.trunc((dx * ONE) / d), uy: Math.trunc((dy * ONE) / d), d };
}

// --- Setting up ---

export interface Spot {
  x: number;
  y: number;
}

/** Ground needed either side of a starting slug's foot, so it does not perch on a spike or hang over an edge. Ours. */
const SEAT_HALF = 6;
/**
 * How far that ground may sit below or above the foot: the step a slug walks
 * down without falling, so a slope is fine but an edge it would hang over is not.
 */
const SEAT_DIP = STEP_PX;
/** Clear rock above a starting slug's head, where its name and health are drawn. */
const SEAT_HEADROOM = 24;
/** Names are cut off by the side of the map nearer than this. */
const SEAT_EDGE = 30;
/** A start must have this much ground to walk, both ways together, or it is a pit. */
const SEAT_ESCAPE = 100;
/** Dropping further than this below its start takes a slug out of whatever it stood in. */
const SEAT_DROP = 16;

/**
 * Every place a slug can start above the water, every 6 px across: room for
 * its body, its head and name, ground under its whole width, and off the edge.
 */
function standingSpots(t: Uint8Array, water: number): Spot[] {
  const W = widthOf(t);
  const spots: Spot[] = [];
  const clear = new Uint8Array(H);
  const rock = (x: number, y: number) => y >= 0 && t[y * W + x] !== 0;
  for (let x = SEAT_EDGE; x < W - SEAT_EDGE; x += 6) {
    for (let y = 0; y < H; y++) {
      let free = 1;
      for (let dx = -SLUG_HALF_W; dx <= SLUG_HALF_W && free; dx++) if (t[y * W + x + dx] !== 0) free = 0;
      clear[y] = free;
    }
    let run = 0;
    for (let y = 0; y < water - 24; y++) {
      run = clear[y] ? run + 1 : 0;
      // run covers rows y-run+1..y; a slug centred at c covers c-8..c+7.
      const c = y - SLUG_HALF_H + 1;
      if (run < SLUG_HALF_H * 2 || c < SLUG_HALF_H || clear[y + 1]) continue;
      const foot = y + 1;
      let ok = true;
      // Each column needs rock within a step of the foot and nothing above that, up past the head.
      for (let dx = -SEAT_HALF; dx <= SEAT_HALF && ok; dx++) {
        const cx = x + dx;
        for (let up = c - SLUG_HALF_H - SEAT_HEADROOM; up < foot - SEAT_DIP && ok; up++) ok = !rock(cx, up);
        if (!ok) break;
        ok = false;
        for (let d = -SEAT_DIP; d <= SEAT_DIP && !ok; d++) ok = rock(cx, foot + d);
      }
      if (ok) spots.push({ x, y: c });
    }
  }
  return spots;
}

/**
 * How far a slug centred at (x, y) walks towards `dir`, step by step as
 * stepAlong moves it, up to SEAT_ESCAPE. Dropping off a ledge by more than
 * SEAT_DROP, into the water or off the side counts as all the way. Jumps are
 * left out: they need a run-up a narrow hole does not have, so a start only
 * a jump leaves is a pit.
 */
function walkRoom(t: Uint8Array, x: number, y: number, dir: number, water: number): number {
  const W = widthOf(t);
  const y0 = y;
  for (let k = 1; k <= SEAT_ESCAPE; k++) {
    const nx = x + dir * k;
    if (nx - SLUG_HALF_W < 0 || nx + SLUG_HALF_W >= W) return SEAT_ESCAPE;
    const foot = footAt(t, nx, y, STEP_PX);
    if (!foot || tooSteep(t, nx, y, dir, STEP_PX)) return k - 1;
    y = foot.y;
    if (foot.drop) while (y + SLUG_HALF_H < water && fits(t, nx, y + 1)) y++;
    if (y - y0 > SEAT_DROP || y + SLUG_HALF_H >= water) return SEAT_ESCAPE;
  }
  return SEAT_ESCAPE;
}

/**
 * Where a slug's centre can be, marked 1 if that room joins the open air: the
 * top or a side of the map. A pocket sealed in rock, which no slug could walk,
 * jump or rope out of, stays 0. A land with no opening to the edge at all (one
 * closed cavern) counts its largest room as open instead.
 */
function openRoom(t: Uint8Array, water: number): Uint8Array {
  const W = widthOf(t);
  const sat = new Int32Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      row += t[y * W + x] !== 0 ? 1 : 0;
      sat[(y + 1) * (W + 1) + x + 1] = sat[y * (W + 1) + x + 1] + row;
    }
  }
  const x0 = SLUG_HALF_W;
  const x1 = W - SLUG_HALF_W - 1;
  const y0 = SLUG_HALF_H;
  const y1 = Math.min(H - SLUG_HALF_H, water - SLUG_HALF_H);
  // 0 rock, 1 room not yet reached, above 1 the room's label.
  const mark = new Int32Array(W * H);
  for (let y = y0; y < y1; y++) {
    const top = (y - SLUG_HALF_H) * (W + 1);
    const bottom = (y + SLUG_HALF_H) * (W + 1);
    for (let x = x0; x <= x1; x++) {
      const a = x - SLUG_HALF_W;
      const b = x + SLUG_HALF_W + 1;
      if (sat[bottom + b] - sat[top + b] - sat[bottom + a] + sat[top + a] === 0) mark[y * W + x] = 1;
    }
  }
  const queue = new Int32Array(W * H);
  const sizes: number[] = [0, 0];
  const edged: boolean[] = [false, false];
  for (let start = 0; start < mark.length; start++) {
    if (mark[start] !== 1) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    let edge = false;
    mark[start] = id;
    queue[tail++] = start;
    while (head < tail) {
      const at = queue[head++];
      const cx = at % W;
      if (cx === x0 || cx === x1 || at < (y0 + 1) * W) edge = true;
      // Room cells never sit on the map's outer columns or rows, so these stay in bounds.
      for (let k = 0; k < 4; k++) {
        const next = at + (k === 0 ? -1 : k === 1 ? 1 : k === 2 ? -W : W);
        if (mark[next] !== 1) continue;
        mark[next] = id;
        queue[tail++] = next;
      }
    }
    sizes.push(tail);
    edged.push(edge);
  }
  let keep = edged;
  if (!keep.includes(true)) {
    const largest = sizes.indexOf(Math.max(...sizes));
    keep = sizes.map((size, i) => i === largest && size > 0);
  }
  const open = new Uint8Array(W * H);
  for (let i = 0; i < mark.length; i++) if (keep[mark[i]]) open[i] = 1;
  return open;
}

/** Standing spots in the room that joins the open air. */
const openSpots = (state: SlugsState) => {
  const W = widthOf(state.terrain);
  const open = openRoom(state.terrain, state.water);
  return standingSpots(state.terrain, state.water).filter((s) => open[s.y * W + s.x] === 1);
};

/** Whether a slug at a spot can walk out of it (walkRoom both ways), worked out once a spot, as it is the dear check. */
function roomTest(state: SlugsState): (s: Spot) => boolean {
  const roomy = new Map<Spot, boolean>();
  return (s) => {
    let ok = roomy.get(s);
    if (ok === undefined) {
      ok = walkRoom(state.terrain, s.x, s.y, -1, state.water) + walkRoom(state.terrain, s.x, s.y, 1, state.water) >= SEAT_ESCAPE;
      roomy.set(s, ok);
    }
    return ok;
  };
}

/** Slugs closer than this to an enemy at the start, or this to anyone, are moved. Ours. */
const ENEMY_GAP = 140;
const FRIEND_GAP = 60;

/**
 * Seat the slugs on standing spots in turn order, team by team, at least
 * ENEMY_GAP from any enemy and FRIEND_GAP from a teammate, halving the gaps
 * up to twice. A crowded land (six teams of eight on hills or islets) still
 * runs out of room that way, so the last try sweeps the ground from a random
 * point and seats each team together, which needs about half the ground.
 * False if even that cannot seat them.
 */
export function placeSlugs(state: SlugsState): boolean {
  const W = widthOf(state.terrain);
  const spots = openSpots(state);
  const room = roomTest(state);
  if (spots.length === 0) return false;
  // standingSpots runs left to right, so this is the ground in order from a random start.
  const start = randInt(state, spots.length);
  const sweep = [...spots.slice(start), ...spots.slice(0, start)];
  for (let i = spots.length - 1; i > 0; i--) {
    const j = randInt(state, i + 1);
    [spots[i], spots[j]] = [spots[j], spots[i]];
  }
  const order: Slug[] = [];
  const most = Math.max(...state.teams.map((team) => team.slugs.length));
  for (let k = 0; k < most; k++) for (const team of state.teams) if (k < team.slugs.length) order.push(state.slugs[team.slugs[k]]);
  const together = state.teams.flatMap((team) => team.slugs.map((i) => state.slugs[i]));
  const tries: [Spot[], Slug[], number][] = [
    [spots, order, 0],
    [spots, order, 1],
    [spots, order, 2],
    [sweep, together, 2],
  ];
  // Six teams of eight on a small field: shoulder to shoulder rather than building land after land. A wider
  // field has the room, and takes another land sooner than seat enemies an eighth of the gap apart.
  if (W < FIELD_W.regular) tries.push([sweep, together, 3]);
  for (const [ground, slugs, relax] of tries) {
    const enemyGap = ENEMY_GAP >> relax;
    // The last pass still keeps two regular slugs apart.
    const friendGap = Math.max(12, FRIEND_GAP >> relax);
    const seated: { slug: Slug; at: Spot }[] = [];
    for (const slug of slugs) {
      const at = ground.find(
        (s) =>
          seated.every(({ slug: o, at: p }) => {
            const gap = o.team === slug.team ? friendGap : enemyGap;
            return (s.x - p.x) * (s.x - p.x) + (s.y - p.y) * (s.y - p.y) >= gap * gap;
          }) && room(s)
      );
      if (!at) break;
      seated.push({ slug, at });
    }
    if (seated.length === slugs.length) {
      for (const { slug, at } of seated) {
        slug.x = at.x * ONE;
        slug.y = at.y * ONE;
        slug.facing = at.x < W / 2 ? 1 : -1;
      }
      return true;
    }
  }
  return false;
}

/** A slug placed by a player keeps this far from every slug already placed, so two never stand in one another. Ours. */
const PLACE_APART = 2 * SLUG_HALF_W + 4;

/** Whether the slug being placed may start at `s`: clear of the slugs already placed. Mines and barrels come after. */
function seatFree(state: SlugsState, s: Spot): boolean {
  const placed = state.slugs.filter((g) => !state.placing.includes(g.id));
  return placed.every((g) => Math.abs(px(g.x) - s.x) >= PLACE_APART || Math.abs(px(g.y) - s.y) >= PLACE_APART);
}

/** A click that lands in rock, or on a slug already placed, still counts if there is room this near it. Ours. */
const PLACE_NUDGE = 24;

/**
 * Where a click at (x, y) puts the slug being placed: that spot exactly, or the
 * ground straight below it, in a cave as much as on a hilltop. With no room
 * there it is the nearest room within PLACE_NUDGE. Null outside placement, over
 * water or deep in rock. The scene shows the same answer under the pointer.
 */
export function placeSpot(state: SlugsState, x: number, y: number): Spot | null {
  const W = widthOf(state.terrain);
  if (state.phase !== 'place') return null;
  const t = state.terrain;
  const lowest = state.water - SLUG_HALF_H - 1;
  const at = Math.max(TELEPORT_TOP, Math.min(lowest, y));
  let best: Spot | null = null;
  let bestD = Infinity;
  for (let dx = 0; dx <= PLACE_NUDGE; dx = dx > 0 ? -dx : 1 - dx) {
    const cx = x + dx;
    if (cx < SLUG_HALF_W || cx >= W - SLUG_HALF_W) continue;
    for (let dy = 0; Math.abs(dy) <= PLACE_NUDGE; dy = dy < 0 ? -dy : -dy - 1) {
      const d = dx * dx + dy * dy;
      if (d >= bestD || at + dy < TELEPORT_TOP || at + dy > lowest || !fits(t, cx, at + dy)) continue;
      let floor = at + dy;
      // Only the row its feet come down into: the rest of the body was clear a row above.
      const open = (row: number) => row < H && t.subarray(row * W + cx - SLUG_HALF_W, row * W + cx + SLUG_HALF_W + 1).every((cell) => cell === 0);
      while (floor <= lowest && open(floor + SLUG_HALF_H)) floor++;
      if (floor <= lowest && seatFree(state, { x: cx, y: floor })) {
        best = { x: cx, y: floor };
        bestD = d;
      }
      break;
    }
    // The column clicked is kept whenever it has room at all: sideways is only for a click in a wall or on a slug.
    if (dx === 0 && best) return best;
  }
  return best;
}

/**
 * The seat picked for a computer team, or for a person who lets the clock run
 * out: the first free one in the shuffled list that keeps placeSlugs' gaps from
 * the slugs already placed, halving them up to twice, then any free one. Null
 * if none is free; the slug then keeps the seat placeSlugs gave it.
 */
function autoSeat(state: SlugsState): Spot | null {
  const slug = state.slugs[state.active];
  const placed = state.slugs.filter((g) => !state.placing.includes(g.id));
  for (let relax = 0; relax <= 2; relax++) {
    const at = state.seats.find(
      (s) =>
        seatFree(state, s) &&
        placed.every((o) => {
          const gap = (o.team === slug.team ? FRIEND_GAP : ENEMY_GAP) >> relax;
          return (s.x - px(o.x)) ** 2 + (s.y - px(o.y)) ** 2 >= gap * gap;
        })
    );
    if (at) return at;
  }
  return state.seats.find((s) => seatFree(state, s)) ?? null;
}

/**
 * Start placement: every seat placeSlugs would trust, shuffled, and the slugs
 * queued in turn order, a slug from each team in turn as the turns will run.
 */
function beginPlacing(state: SlugsState): void {
  const room = roomTest(state);
  const seats = openSpots(state).filter(room);
  for (let i = seats.length - 1; i > 0; i--) {
    const j = randInt(state, i + 1);
    [seats[i], seats[j]] = [seats[j], seats[i]];
  }
  state.seats = seats;
  const most = Math.max(...state.teams.map((team) => team.slugs.length));
  for (let k = 0; k < most; k++) for (const team of state.teams) if (k < team.slugs.length) state.placing.push(team.slugs[k]);
  nextToPlace(state);
}

/** Hand the next slug in the queue to its team to place, or, once all are placed, lay the mines and barrels and start the first turn. */
function nextToPlace(state: SlugsState): void {
  if (state.placing.length === 0) {
    state.seats = [];
    placeObjects(state);
    let first = randInt(state, state.teams.length);
    // A team that gave up while placing has nobody to open with.
    while (state.teams[first].out) first = (first + 1) % state.teams.length;
    beginTurn(state, first);
    return;
  }
  state.active = state.placing[0];
  state.activeTeam = state.slugs[state.active].team;
  state.phase = 'place';
  state.phaseT = 0;
  state.timeLeft = state.opts.turnSeconds * 50;
}

/**
 * One tick of placement. A person places with a 'target' act at the point, or
 * 'skip' to take the automatic pick, which the clock running out also takes; a
 * computer takes it after the same pause it starts a turn with.
 */
function placeTick(state: SlugsState, input: Input): void {
  const W = widthOf(state.terrain);
  const team = state.teams[state.activeTeam];
  let at: Spot | null | undefined;
  if (isComputer(team)) {
    if (state.phaseT >= CPU_READY_TICKS) at = autoSeat(state);
  } else {
    // The clock runs whatever is clicked: a click nowhere free must not hold the match.
    state.timeLeft--;
    if (input.act?.t === 'surrender') {
      giveUp(state, team);
      for (const id of team.slugs) state.slugs[id].alive = false;
      state.placing = state.placing.filter((id) => state.slugs[id].alive);
      if (overNow(state)) return;
      nextToPlace(state);
      return;
    }
    if (input.act?.t === 'target') at = placeSpot(state, input.act.x, input.act.y) ?? undefined;
    if (at === undefined && (input.act?.t === 'skip' || state.timeLeft <= 0)) at = autoSeat(state);
  }
  if (at === undefined) return;
  const slug = state.slugs[state.active];
  if (at) {
    slug.x = at.x * ONE;
    slug.y = at.y * ONE;
    slug.facing = at.x < W / 2 ? 1 : -1;
  }
  state.placing.shift();
  nextToPlace(state);
}

/** Places drawn for each mine or barrel; the one furthest from those already laid is taken, which spreads them over the land. Ours. */
const OBJ_DRAWS = 12;
/**
 * Clear ground kept from the slugs and from other mines and barrels, for a mine
 * and for a barrel. The second lets a crowded land (sixteen slugs on hills) take
 * the number asked for: still outside a mine's trigger. Ours.
 */
const OBJ_CLEAR: readonly { mine: number; barrel: number; each: number }[] = [
  { mine: MINE_REACH + 30, barrel: MINE_REACH + 30, each: 45 },
  { mine: MINE_REACH + 12, barrel: 36, each: 28 },
];

/** Lay the spring pads, then the mines and barrels on ground a slug could start on, clear of the slugs, the zip posts, the fixtures and each other. */
function placeObjects(state: SlugsState): void {
  const W = widthOf(state.terrain);
  const room = roomTest(state);
  // Only on ground that holds: a mine set down on a hillside slides off it before anyone has moved.
  const spots = openSpots(state).filter((s) => holds(dropAt(state.terrain, s.x, s.y + SLUG_HALF_H)));
  if (spots.length === 0) return;
  laySprings(state, spots);
  const apart = (s: Spot, x: number, y: number) => Math.abs(x - s.x) + Math.abs(y - s.y);
  const lay = (kind: 'mine' | 'barrel', clear: (typeof OBJ_CLEAR)[number]) => {
    const half = kind === 'mine' ? MINE_HALF : BARREL_HALF;
    let best: Spot | null = null;
    let bestGap = 0;
    for (let tries = 0, drawn = 0; tries < 120 && drawn < OBJ_DRAWS; tries++) {
      const spot = spots[randInt(state, spots.length)];
      const at = { x: spot.x, y: spot.y + SLUG_HALF_H - half.h };
      if (state.slugs.some((g) => apart(at, px(g.x), px(g.y)) < clear[kind])) continue;
      if (state.zips.some((z) => apart(spot, z.ax, z.ay) < 48 || apart(spot, z.bx, z.by) < 48)) continue;
      if (onFixture(state, spot)) continue;
      const gap = Math.min(W, ...state.objs.map((o) => apart(at, px(o.x), px(o.y))));
      if (gap < clear.each || !room(spot)) continue;
      drawn++;
      if (gap > bestGap) {
        best = at;
        bestGap = gap;
      }
    }
    if (best) state.objs.push(newObj(state, kind, best.x, best.y, 50 * randInt(state, 4)));
    return best !== null;
  };
  const kinds = [...Array<'mine'>(state.opts.mines).fill('mine'), ...Array<'barrel'>(state.opts.barrels).fill('barrel')];
  for (const kind of kinds) OBJ_CLEAR.some((clear) => lay(kind, clear));
}

function newObj(state: SlugsState, kind: ObjKind, x: number, y: number, delay: number): Obj {
  return {
    id: state.nextId++, kind, x: x * ONE, y: y * ONE, vx: 0, vy: 0, rest: false, fuse: -1, delay, dud: false, arm: 0,
    hp: kind === 'barrel' ? BARREL_HP : kind === 'crate' ? 1 : 0, gift: null, chute: false, laid: false,
  };
}

/** Stock a team for the weapon set: weapons outside it start at 0. */
function startAmmo(set: SlugsOptions['weapons'], ammo: SlugsOptions['ammo']): Record<WeaponId, number> {
  const stock = (w: WeaponId) => (set === 'all' || WEAPON[w].classic ? WEAPON[w].ammo : 0);
  return Object.fromEntries(WEAPONS.map((w) => [w, ammo === 'endless' && stock(w) !== 0 ? -1 : stock(w)])) as Record<WeaponId, number>;
}

export function newGame(seed: number, setups: TeamSetup[], perTeam: number, options: Partial<SlugsOptions> = {}): SlugsState {
  const opts: SlugsOptions = { ...DEFAULT_OPTIONS, ...options };
  const state: SlugsState = {
    seed,
    rng: (seed ^ 0x9e3779b9) >>> 0,
    tick: 0,
    terrain: buildMap(opts.map, seed, FIELD_W[opts.field]),
    water: WATER_START,
    wind: 0,
    teams: [],
    slugs: [],
    projs: [],
    objs: [],
    nextId: 1,
    phase: 'ready',
    phaseT: 0,
    timeLeft: opts.turnSeconds * 50,
    roundT: 0,
    sudden: false,
    activeTeam: 0,
    active: 0,
    weapon: 'bazooka',
    fuse: 3,
    bounceHigh: false,
    charging: false,
    power: 0,
    shotsLeft: SHOTGUN_SHOTS,
    held: 0,
    quiet: 0,
    winner: null,
    plan: null,
    mark: null,
    girderRot: 0,
    using: null,
    remote: -1,
    rope: null,
    ropeShots: ROPE_SHOTS,
    zips: [],
    ride: null,
    bridges: [],
    cords: [],
    grip: null,
    jetFuel: 0,
    boost: 0,
    dudBag: [],
    placing: [],
    seats: [],
    opts,
    events: [],
  };
  // Names are dealt by a generator of their own, as the tempers below are. The match's generator still moves on
  // by the 35 draws that shuffling the first pool of 36 names took, so seats and every later draw fall where they did.
  const names = [...SLUG_NAMES];
  const naming = { rng: (seed ^ 0x2c1b3c6d) >>> 0 };
  for (let i = names.length - 1; i > 0; i--) {
    const j = randInt(naming, i + 1);
    [names[i], names[j]] = [names[j], names[i]];
  }
  for (let i = 0; i < 35; i++) nextRand(state);
  // Dealt by a generator of their own, so the match's other draws fall as they did before teams had temperaments.
  const tempers = [...TEMPERS];
  const deal = { rng: (seed ^ 0x51ed270b) >>> 0 };
  for (let i = tempers.length - 1; i > 0; i--) {
    const j = randInt(deal, i + 1);
    [tempers[i], tempers[j]] = [tempers[j], tempers[i]];
  }
  setups.forEach((setup, ti) => {
    const team: Team = {
      name: setup.name,
      color: ti % TEAM_COLORS.length,
      control: setup.control,
      slugs: [],
      last: -1,
      out: false,
      ammo: startAmmo(opts.weapons, opts.ammo),
      weapon: 'bazooka',
      fuse: 3,
      bounceHigh: false,
      temper: tempers[ti % tempers.length],
      ranged: -1,
      rangedX: 0,
      rangedY: 0,
      rangedN: 0,
      offAim: 0,
      offPower: 0,
    };
    for (let k = 0; k < perTeam; k++) {
      const id = state.slugs.length;
      team.slugs.push(id);
      const build = buildFor(opts.sizes, k, perTeam);
      const hp = buildHp(opts.startHp, build);
      state.slugs.push({
        id, team: ti, name: names[id % names.length], build, salted: false, x: 0, y: 0, vx: 0, vy: 0, mode: 'stand', blown: false,
        facing: 1, aim: 0, hp, shown: hp, alive: true, drowned: false, walk: 0, still: 0, slid: 0,
      });
    }
    state.teams.push(team);
  });
  dressLand(state, seed);
  // A land too broken to seat everyone is swapped for the next seed's.
  for (let land = 1; !placeSlugs(state); land++) {
    const next = (seed + land * 7919) >>> 0;
    state.terrain = buildMap(opts.map, next, FIELD_W[opts.field]);
    dressLand(state, next);
  }
  state.zips = stringZips(state.terrain, state.water, seed);
  if (opts.fixtures !== 'none') {
    state.cords = hangCords(state.terrain, state.water, seed, fixtureCount(FIXTURE_MOST[opts.fixtures].cords, widthOf(state.terrain)), state.zips);
  }
  // Placement still seats everyone first: it proves the land has room, and is where a slug no seat is free for stays.
  if (opts.placing === 'players') {
    beginPlacing(state);
    return state;
  }
  placeObjects(state);
  state.activeTeam = randInt(state, state.teams.length);
  beginTurn(state, state.activeTeam);
  return state;
}

/** A copy that shares nothing with the original, so one can run on while the other is kept. */
export function cloneState(s: SlugsState): SlugsState {
  return {
    ...s,
    terrain: s.terrain.slice(),
    teams: s.teams.map((team) => ({ ...team, slugs: team.slugs.slice(), ammo: { ...team.ammo } })),
    slugs: s.slugs.map((slug) => ({ ...slug })),
    projs: s.projs.map((p) => ({ ...p })),
    objs: s.objs.map((o) => ({ ...o })),
    plan: s.plan && { ...s.plan },
    mark: s.mark && { ...s.mark },
    using: s.using && { ...s.using, hit: s.using.hit.slice() },
    rope: s.rope && { ...s.rope, pts: s.rope.pts.map((q) => ({ ...q })) },
    zips: s.zips.map((z) => ({ ...z })),
    ride: s.ride && { ...s.ride },
    bridges: s.bridges.map((b) => ({ ...b })),
    cords: s.cords.map((c) => ({ ...c })),
    grip: s.grip && { ...s.grip },
    dudBag: s.dudBag.slice(),
    placing: s.placing.slice(),
    // Spots are never changed, only the list replaced, so copies share them.
    seats: s.seats.slice(),
    opts: { ...s.opts },
    events: s.events.slice(),
  };
}

// --- Turns ---

/**
 * A wind step from -WIND_MOST to WIND_MOST, the sum of two rolls so light wind is common and
 * strong wind rare: 8 or more either way on about 1 turn in 10, where an even roll gave 2 in 7
 * and left the bazooka a lottery. Ours: the source leaves its distribution unstated.
 */
const windRoll = (state: SlugsState) => randInt(state, WIND_MOST + 1) + randInt(state, WIND_MOST + 1) - WIND_MOST;

function rollWind(state: SlugsState): void {
  const W = widthOf(state.terrain);
  const slug = state.slugs[state.active];
  let wind = windRoll(state);
  // Leans toward the middle of the map from where the slug stands (ours: the source gives the lean, not its size).
  if (randInt(state, 100) < 15) wind += px(slug.x) < W / 2 ? 2 : -2;
  if (wind === state.wind) wind = windRoll(state);
  state.wind = Math.max(-WIND_MOST, Math.min(WIND_MOST, wind));
}

/** Sideways push of the wind this tick on something the wind carries. */
const windPush = (state: SlugsState) => Math.trunc((state.wind * WIND_STEP * state.opts.windScale) / 100);

function nextLiving(state: SlugsState, team: Team): number {
  for (let k = 1; k <= team.slugs.length; k++) {
    const i = (team.last + k) % team.slugs.length;
    if (state.slugs[team.slugs[i]].alive) {
      team.last = i;
      return team.slugs[i];
    }
  }
  return -1;
}

function beginTurn(state: SlugsState, teamIndex: number): void {
  state.activeTeam = teamIndex;
  state.active = nextLiving(state, state.teams[teamIndex]);
  rollWind(state);
  state.phase = 'ready';
  state.phaseT = 0;
  state.timeLeft = state.opts.turnSeconds * 50;
  state.charging = false;
  state.power = 0;
  state.shotsLeft = SHOTGUN_SHOTS;
  state.plan = null;
  state.mark = null;
  state.ropeShots = ROPE_SHOTS;
  state.boost = 0;
  for (const o of state.objs) o.laid = false;
  const team = state.teams[teamIndex];
  state.weapon = team.ammo[team.weapon] === 0 ? 'bazooka' : team.weapon;
  state.fuse = team.fuse;
  state.bounceHigh = team.bounceHigh;
  state.events.push({ k: 'turn', id: state.active });
}

function endTurn(state: SlugsState): void {
  if (state.phase !== 'turn' && state.phase !== 'retreat' && state.phase !== 'ready') return;
  state.phase = 'settle';
  state.phaseT = 0;
  state.quiet = 0;
  state.charging = false;
  state.power = 0;
  state.using = null;
  const slug = state.slugs[state.active];
  if (slug.mode === 'rope') letGo(state, slug);
  if (slug.mode === 'jet') {
    slug.mode = 'air';
    slug.thrust = 0;
    state.events.push({ k: 'jet', id: slug.id, on: false });
  }
}

const teamAlive = (state: SlugsState, team: Team) => !team.out && team.slugs.some((id) => state.slugs[id].alive);

/** Put `team` out with every slug at nothing. */
function giveUp(state: SlugsState, team: Team): void {
  team.out = true;
  for (const id of team.slugs) if (state.slugs[id].alive) state.slugs[id].hp = 0;
}

/** Put out teams with nobody left, and end the match if at most one team is in it. */
function overNow(state: SlugsState): boolean {
  state.teams.forEach((team) => {
    if (!teamAlive(state, team)) team.out = true;
  });
  const living = state.teams.map((team, i) => (team.out ? -1 : i)).filter((i) => i >= 0);
  if (living.length > 1) return false;
  state.phase = 'over';
  state.phaseT = 0;
  state.winner = living.length === 1 ? living[0] : null;
  return true;
}

function finishTurn(state: SlugsState): void {
  if (overNow(state)) return;
  if (!state.sudden && state.roundT >= state.opts.roundMinutes * 3000) {
    state.sudden = true;
    state.slugs.forEach((slug) => {
      if (slug.alive) slug.hp = slug.shown = 1;
    });
    state.events.push({ k: 'sudden' });
  } else if (state.sudden) {
    state.water -= state.opts.waterRise;
    state.events.push({ k: 'rise' });
    // Taken now, not on the next tick: a slug chosen to play and then drowned would cost its team the turn.
    for (const slug of state.slugs) if (slug.alive && px(slug.y) + SLUG_HALF_H > state.water) drown(state, slug);
    if (overNow(state)) return;
  }
  for (const slug of state.slugs) {
    const loss = slug.alive && slug.salted ? Math.min(SALT_LOSS, slug.hp - 1) : 0;
    if (loss <= 0) continue;
    slug.hp -= loss;
    slug.shown -= loss;
    state.events.push({ k: 'hurt', id: slug.id, dmg: loss, salted: true });
  }
  let next = state.activeTeam;
  for (let k = 0; k < state.teams.length; k++) {
    next = (next + 1) % state.teams.length;
    if (!state.teams[next].out) break;
  }
  dropCrate(state);
  beginTurn(state, next);
}

/** Draw from weighted items. */
function pickWeighted<T>(state: SlugsState, items: readonly (readonly [T, number])[]): T {
  let i = 0;
  for (let r = randInt(state, items.reduce((sum, [, w]) => sum + w, 0)); r >= items[i][1]; i++) r -= items[i][1];
  return items[i][0];
}

/**
 * Maybe start a crate down on its parachute over a column with land above the water, clear of
 * everything else on the map. A column is scanned a row at a time, not with standingSpots,
 * because the computer's rehearsals can run this too.
 */
function dropCrate(state: SlugsState): void {
  const W = widthOf(state.terrain);
  if (!state.opts.crates || state.objs.filter((o) => o.kind === 'crate').length >= CRATE_MOST) return;
  if (randInt(state, 100) >= CRATE_CHANCE) return;
  const kind = pickWeighted(state, state.sudden ? CRATE_KINDS.filter(([k]) => k !== 'health') : CRATE_KINDS);
  const gift: Gift =
    kind === 'health' ? 'health' : kind === 'utility' ? pickWeighted(state, UTILITY_GIFTS) : WEAPON_GIFTS[randInt(state, WEAPON_GIFTS.length)];
  const { w: hw, h: hh } = CRATE_HALF;
  for (let tries = 0; tries < 10; tries++) {
    const x = hw + 8 + randInt(state, W - 2 * (hw + 8));
    const landAt = (y: number) => {
      for (let dx = -hw; dx <= hw; dx++) if (solidAt(state.terrain, x + dx, y)) return true;
      return false;
    };
    // Down through any roof to the first open air deep enough for a crate: a cavern is roofed all over.
    let top = 0;
    let open = 0;
    for (; top < state.water; top++) {
      if (!landAt(top)) open++;
      else if (open >= 2 * hh + 2) break;
      else open = 0;
    }
    if (top >= state.water) continue;
    // boxFree takes in hh rows above the centre and hh - 1 below, so this is the row it comes to rest on.
    const landY = top - hh;
    if (state.objs.some((o) => Math.abs(px(o.x) - x) + Math.abs(px(o.y) - landY) < CRATE_GAP)) continue;
    const crate = newObj(state, 'crate', x, Math.max(top - open + hh, landY - CRATE_DROP), 0);
    crate.gift = gift;
    crate.chute = true;
    state.objs.push(crate);
    state.events.push({ k: 'crate', x });
    return;
  }
}

/** What a slug gets from a crate: health for itself, or one more of the weapon for its team. */
function openCrate(state: SlugsState, slug: Slug, o: Obj): void {
  const gift = o.gift as Gift;
  if (gift === 'health') {
    slug.hp += CRATE_HEALTH;
    slug.shown += CRATE_HEALTH;
    slug.salted = false;
  } else {
    const ammo = state.teams[slug.team].ammo;
    if (ammo[gift] >= 0) ammo[gift]++;
  }
  state.events.push({ k: 'gift', id: slug.id, what: gift, x: px(o.x), y: px(o.y) });
}

// --- Damage ---

function hurt(state: SlugsState, slug: Slug, dmg: number): void {
  if (!slug.alive || dmg <= 0) return;
  slug.hp -= dmg;
  state.events.push({ k: 'hurt', id: slug.id, dmg });
  if (slug.id === state.active) endTurn(state);
}

function drown(state: SlugsState, slug: Slug): void {
  slug.alive = false;
  slug.drowned = true;
  slug.hp = 0;
  slug.mode = 'stand';
  slug.vx = slug.vy = 0;
  state.events.push({ k: 'drown', id: slug.id }, { k: 'splash', x: px(slug.x), big: true });
  if (slug.id === state.active) {
    state.rope = null;
    endTurn(state);
  }
}

/** Distance in px from a point to the nearest point of a slug's body. */
/** From (x, y) to the nearest point of a box centred at (bx, by), in px. */
function distToBox(bx: number, by: number, halfW: number, halfH: number, x: number, y: number): number {
  const dx = Math.max(0, Math.abs(x - bx) - halfW);
  const dy = Math.max(0, Math.abs(y - by) - halfH);
  return isqrt(dx * dx + dy * dy);
}

/** The middle of a slug's body, which stands on its feet whatever its build. */
const bodyY = (slug: Slug) => px(slug.y) + SLUG_HALF_H - BUILD[slug.build].halfH;
const distToSlug = (slug: Slug, x: number, y: number) => distToBox(px(slug.x), bodyY(slug), BUILD[slug.build].halfW, BUILD[slug.build].halfH, x, y);
/** Whether (x, y) is in a slug's body, or within `pad` px across and down of it. */
const onBody = (slug: Slug, x: number, y: number, pad = 0) =>
  Math.abs(px(slug.x) - x) <= BUILD[slug.build].halfW + pad && Math.abs(bodyY(slug) - y) <= BUILD[slug.build].halfH + pad;

/**
 * Damage falls off in a straight line from full at the centre to none at the
 * crater's edge. The source does not give the curve; linear is ours.
 */
export function blastDamage(damage: number, crater: number, dist: number): number {
  if (dist >= crater) return 0;
  return Math.ceil((damage * (crater - dist)) / crater);
}

/** Throw a slug off its feet: the speed is added, and if `blown` it cannot steer and skids on landing. */
function knock(slug: Slug, vx: number, vy: number, blown: boolean): void {
  slug.vx += Math.trunc((vx * BUILD[slug.build].thrown) / 100);
  slug.vy += Math.trunc((vy * BUILD[slug.build].thrown) / 100);
  if (slug.mode !== 'rope' && slug.mode !== 'jet') slug.mode = 'air';
  slug.blown = blown;
  slug.still = 0;
  slug.slid = 0;
}

/**
 * A blast at (x, y) throws a slug standing on land off it, never into it: for that slug the push is
 * measured from no higher than its feet, so a shot level with its body still lifts it out of
 * the crater rather than skimming it into the far wall and back towards the shooter.
 */
function throwFrom(slug: Slug, x: number, y: number, push: number): void {
  const footed = slug.mode === 'stand' || slug.mode === 'slide';
  const u = unitTo(x, footed ? Math.max(y, px(slug.y) + SLUG_HALF_H) : y, px(slug.x), px(slug.y));
  knock(slug, Math.trunc((u.ux * push) / ONE), Math.trunc((u.uy * push) / ONE), true);
}

/** Whether a push can move it: not one that goes off on contact, nor a sticky grenade holding on. */
const loose = (p: Proj) => p.fuse >= 0 && p.stuck === null;

/** A puffball bursting: everything near is thrown, and nothing is hurt. */
function puff(state: SlugsState, x: number, y: number): void {
  state.events.push({ k: 'puff', x, y, r: PUFF_REACH });
  const push = (d: number) => Math.trunc((PUFF_PUSH * (PUFF_REACH - d)) / PUFF_REACH);
  for (const slug of state.slugs) {
    const d = distToSlug(slug, x, y);
    if (slug.alive && d < PUFF_REACH) throwFrom(slug, x, y, push(d));
  }
  for (const b of [...state.projs.filter(loose), ...state.objs.filter((o) => o.kind !== 'barrel')]) {
    const { d } = unitTo(x, y, px(b.x), px(b.y));
    if (d >= PUFF_REACH) continue;
    // Lifted off the land as a slug is, or something lying on it is pushed flat along it and stops where it was.
    const u = unitTo(x, b.rest ? Math.max(y, px(b.y) + SLUG_HALF_H) : y, px(b.x), px(b.y));
    b.vx += Math.trunc((u.ux * push(d)) / ONE);
    b.vy += Math.trunc((u.uy * push(d)) / ONE);
    b.rest = false;
  }
}

function saltAround(state: SlugsState, x: number, y: number): void {
  state.events.push({ k: 'salt', x, y, r: SALT_REACH });
  for (const slug of state.slugs) if (slug.alive && distToSlug(slug, x, y) < SALT_REACH) slug.salted = true;
}

/**
 * Sets a slug off at (vx, vy) whatever its build and however it was moving, where knock() adds to its speed and
 * scales by the build's `thrown`: a pull aimed at a spot has to get there, heavy or light, and a slug still in the
 * air from the last pull would otherwise carry on past it.
 */
function setOff(slug: Slug, vx: number, vy: number, blown: boolean): void {
  knock(slug, 0, 0, blown);
  slug.vx = vx;
  slug.vy = vy;
}

/**
 * A plughole's gulp: everything within reach hops towards (x, y), across about half the way, so three gulps
 * bring it most of the way in. Hopping rather than sliding, it is dragged up a step or over a lip as well as off one.
 */
function gulp(state: SlugsState, x: number, y: number): void {
  state.events.push({ k: 'gulp', x, y, r: PLUG_REACH });
  const pull = (bx: number) => Math.max(-PLUG_TOP, Math.min(PLUG_TOP, Math.trunc(((x - bx) * ONE) / PLUG_FLIGHT)));
  for (const slug of state.slugs) {
    if (!slug.alive || distToSlug(slug, x, y) >= PLUG_REACH || Math.abs(px(slug.x) - x) <= BUILD[slug.build].halfW) continue;
    setOff(slug, pull(px(slug.x)), -PLUG_HOP, true);
  }
  for (const b of [...state.projs.filter(loose), ...state.objs.filter((o) => o.kind !== 'barrel')]) {
    if (unitTo(x, y, px(b.x), px(b.y)).d >= PLUG_REACH) continue;
    b.vx = pull(px(b.x));
    b.vy = -PLUG_HOP;
    b.rest = false;
    if ('chute' in b) b.chute = false;
  }
}

/** A bathtub's water: every slug within reach thrown outward, harder the nearer, after the blast has had its say. */
function wash(state: SlugsState, x: number, y: number): void {
  state.events.push({ k: 'wash', x, y, r: BATH_REACH });
  for (const slug of state.slugs) {
    const d = distToSlug(slug, x, y);
    if (slug.alive && d < BATH_REACH) throwFrom(slug, x, y, Math.trunc((BATH_PUSH * (BATH_REACH - d)) / BATH_REACH));
  }
}

/** The speed to cross `dx` px in `ticks`, no faster than `top` either way. */
const across = (dx: number, ticks: number, top: number) => Math.max(-top, Math.min(top, Math.trunc((dx * ONE) / Math.max(1, ticks))));

/**
 * A harpoon: a straight line out to HARPOON_REACH. What it catches is hopped over to the shooter; land it catches
 * hops the shooter there, high enough to come down on top of the point it hit.
 */
function harpoon(state: SlugsState, slug: Slug): void {
  const { x0, y0, x1, y1, stop } = shotEnd(state, slug, slug.aim, HARPOON_REACH);
  const caught = stop === 'hit' ? state.slugs.find((s) => s.alive && s.id !== slug.id && onBody(s, x1, y1)) : undefined;
  const obj = stop === 'hit' && !caught ? barrelAt(state, x1, y1) : undefined;
  const on = caught ? 'slug' : obj ? 'obj' : stop === 'hit' ? 'land' : 'none';
  state.events.push({ k: 'harpoon', id: slug.id, x0, y0, x1, y1, on });
  // A hop of HARPOON_HOP is in the air 2 v / g ticks; whatever is reeled in crosses to the shooter's feet in that time.
  const hop = Math.trunc((2 * HARPOON_HOP) / gravity(state));
  const toward = px(slug.x) + slug.facing * HARPOON_SHORT;
  if (caught) {
    // Not thrown: it stops where it lands, at the shooter's feet, rather than skidding on past them.
    setOff(caught, across(toward - px(caught.x), hop, HARPOON_TOP), -HARPOON_HOP, false);
    hurt(state, caught, state.boost & BOOST.double ? 2 * WEAPON.harpoon.damage : WEAPON.harpoon.damage);
  } else if (obj) {
    obj.vx = across(toward - px(obj.x), hop, HARPOON_TOP);
    obj.vy = -HARPOON_HOP;
    obj.rest = false;
    obj.chute = false;
  } else if (on === 'land') {
    // Caught on a face with its top in reach, the shooter is reeled up onto the top, just past the edge;
    // on a face too tall, or a roof, to the foot of where it caught.
    const t = state.terrain;
    let tx = x1 + slug.facing * HARPOON_PAST;
    let ty = y1;
    for (let k = 0; k < HARPOON_CLIMB && solidAt(t, tx, ty); k++) ty--;
    if (solidAt(t, tx, ty)) {
      tx = x1 - slug.facing * SLUG_HALF_W;
      ty = y1;
    }
    // Up to a little over the point, then down onto it: v = sqrt(2 g rise), up for v / g ticks and down for the rest.
    const rise = Math.max(HARPOON_OVER, px(slug.y) + SLUG_HALF_H - ty + HARPOON_OVER);
    const g = gravity(state);
    const v = Math.min(SPEED_CAP, isqrt(2 * g * rise * ONE));
    const ticks = Math.trunc(v / g) + isqrt(Math.trunc((2 * HARPOON_OVER * ONE) / g));
    setOff(slug, across(tx - px(slug.x), ticks, HARPOON_TOP), -v, false);
  }
}

/** A mud pie's lump: a disc of new land in the air round (x, y), leaving room for every slug and object where it is. */
function lump(state: SlugsState, x: number, y: number): void {
  const t = state.terrain;
  const W = widthOf(t);
  const r = MUD_REACH;
  const room = [
    ...state.slugs.filter((s) => s.alive).map((s) => ({ x: px(s.x), y: px(s.y), w: SLUG_HALF_W, h: SLUG_HALF_H })),
    ...state.objs.map((o) => ({ x: px(o.x), y: px(o.y), ...objHalf(o.kind) })),
  ].filter((b) => Math.abs(b.x - x) <= r + b.w + 1 && Math.abs(b.y - y) <= r + b.h + 1);
  // A slug's box, as fits() reads it, takes the rows from h above its middle to h - 1 below; the row under that is its footing.
  const kept = (cx: number, cy: number) => room.some((b) => Math.abs(cx - b.x) <= b.w + 1 && cy >= b.y - b.h - 1 && cy < b.y + b.h);
  for (let dy = -r; dy <= r; dy++) {
    const cy = y + dy;
    if (cy < 0 || cy >= state.water) continue;
    for (let dx = -r; dx <= r; dx++) {
      const cx = x + dx;
      if (cx < 0 || cx >= W || dx * dx + dy * dy > r * r || t[cy * W + cx] !== 0 || kept(cx, cy)) continue;
      t[cy * W + cx] = 1;
    }
  }
  state.events.push({ k: 'land', x0: x - r, y0: y - r, x1: x + r, y1: y + r }, { k: 'mud', x, y, r });
}

export function explode(state: SlugsState, x: number, y: number, damage: number, crater: number, bias: number, src?: BoomSource): void {
  // Double damage is the turn's attack: what lies on the map, or a slug popping, goes off as it always does.
  if (state.boost & BOOST.double && src !== 'barrel' && src !== 'mine' && src !== 'crate' && src !== 'pop') {
    damage *= 2;
    crater *= 2;
  }
  crater = Math.trunc((crater * state.opts.blast) / 100);
  carve(state.terrain, x, y, crater);
  cutZips(state, x, y, crater);
  cutCords(state, x, y, crater);
  state.events.push({ k: 'boom', x, y, r: crater, ...(src && { src }) });
  const kx = x;
  const ky = y + Math.trunc((crater * bias) / 100);
  const reach = Math.trunc((crater * SHOVE_PCT) / 100);
  // The push the damage gives, but never less than a shove that is an eighth of the full push at the
  // crater's edge and fades to none at `reach`: for a standard blast that is about 0.9 px/frame at
  // the rim, which skids a slug some 15 px. Nearer than about 0.8 of the crater the damage's push is larger.
  const atLeast = (dist: number) => (dist >= reach ? 0 : Math.trunc(((reach - dist) * damage * KNOCK_PER_HP) / (8 * (reach - crater))));
  for (const slug of state.slugs) {
    if (!slug.alive) continue;
    const dist = distToSlug(slug, x, y);
    const dmg = blastDamage(damage, crater, dist);
    const push = Math.min(SPEED_CAP, Math.max(dmg * KNOCK_PER_HP, atLeast(dist)));
    if (push <= 0) continue;
    // A slug with its feet on the land holds on through a light push. A harder one throws it whole:
    // less what it held, a middling blast only hopped it, and it slid back into the crater.
    const grip = slug.mode === 'stand' || slug.mode === 'slide' ? FOOT_GRIP : 0;
    if (push > grip) throwFrom(slug, kx, ky, push);
    hurt(state, slug, dmg);
  }
  const pushBody = (b: { x: number; y: number; vx: number; vy: number; rest: boolean }) => {
    const u = unitTo(kx, ky, px(b.x), px(b.y));
    const inner = u.d >= crater ? 0 : Math.trunc(((crater - u.d) * damage * KNOCK_PER_HP) / crater);
    const push = Math.max(inner, atLeast(u.d));
    if (push <= 0) return u.d;
    b.vx += Math.trunc((u.ux * push) / ONE);
    b.vy += Math.trunc((u.uy * push) / ONE);
    b.rest = false;
    return u.d;
  };
  for (const p of state.projs) if (loose(p)) pushBody(p);
  for (const o of state.objs) {
    // A mine is shoved out to `reach` and a barrel not at all, but only the crater itself hurts a barrel or trips a mine.
    // A barrel is hurt as a slug is, by the blast's distance to its body, so a shot that hits it does full damage.
    if (o.kind === 'barrel') {
      o.hp -= blastDamage(damage, crater, distToBox(px(o.x), px(o.y), BARREL_HALF.w, BARREL_HALF.h, x, y));
      continue;
    }
    const d = pushBody(o);
    // Left open, the chute would ease a shoved crate straight back to drifting with the wind.
    if (o.kind === 'crate' && d < reach) o.chute = false;
    if (d >= crater) continue;
    if (o.kind === 'crate') o.hp = 0;
    else if (o.kind === 'mine' && !o.dud && o.fuse < 0) {
      // A blast trips a mine whether or not it has armed, and it goes off as a slug would set it off.
      o.fuse = Math.max(1, o.delay);
      state.events.push({ k: 'mine', id: o.id, fuse: o.fuse });
    }
  }
}

// --- Projectiles ---

const steelAt = (t: Uint8Array, x: number, y: number) => {
  const W = widthOf(t);
  return [[0, 0], [-2, 0], [2, 0], [0, -2], [0, 2]].some(([dx, dy]) => x + dx >= 0 && x + dx < W && y + dy >= 0 && y + dy < H && t[(y + dy) * W + x + dx] === STEEL);
};

function projHitsLand(t: Uint8Array, x: number, y: number): boolean {
  const W = widthOf(t);
  // Every px of every shot the computer tries out asks this. Clear of the field's edge, which is nearly always, the five need no bounds of their own.
  if (x >= 2 && x < W - 2 && y >= 2 && y < H - 2) {
    const i = y * W + x;
    return t[i] !== 0 || t[i - 2] !== 0 || t[i + 2] !== 0 || t[i - 2 * W] !== 0 || t[i + 2 * W] !== 0;
  }
  return solidAt(t, x, y) || solidAt(t, x - 2, y) || solidAt(t, x + 2, y) || solidAt(t, x, y - 2) || solidAt(t, x, y + 2);
}

function slugHitBy(state: SlugsState, p: Proj, x: number, y: number): Slug | undefined {
  for (const s of state.slugs) if (s.alive && (p.free || s.id !== p.owner) && onBody(s, x, y, 2)) return s;
  return undefined;
}

/** A barrel or crate at (x, y), which a shot stops at. A mine or a spring pad lies too flat to be hit. */
function barrelAt(state: SlugsState, x: number, y: number): Obj | undefined {
  for (const o of state.objs) {
    if (o.kind === 'mine' || o.kind === 'spring') continue;
    const half = objHalf(o.kind);
    if (Math.abs(px(o.x) - x) <= half.w && Math.abs(px(o.y) - y) <= half.h) return o;
  }
  return undefined;
}

/**
 * Whether a shot crossing the box of px from (lox, loy) to (hix, hiy) could meet a slug, or a barrel or
 * crate, anywhere in it. A tick's flight is asked this once, and on most ticks the answer spares every px
 * of it the asking: the computer tries out thousands of flights a turn, each px of each against every slug.
 */
function slugNear(state: SlugsState, lox: number, loy: number, hix: number, hiy: number): boolean {
  for (const s of state.slugs) {
    if (!s.alive) continue;
    const b = BUILD[s.build];
    const x = px(s.x);
    const y = bodyY(s);
    if (x >= lox - b.halfW - 2 && x <= hix + b.halfW + 2 && y >= loy - b.halfH - 2 && y <= hiy + b.halfH + 2) return true;
  }
  return false;
}

function barrelNear(state: SlugsState, lox: number, loy: number, hix: number, hiy: number): boolean {
  for (const o of state.objs) {
    if (o.kind === 'mine' || o.kind === 'spring') continue;
    const half = objHalf(o.kind);
    const x = px(o.x);
    const y = px(o.y);
    if (x >= lox - half.w && x <= hix + half.w && y >= loy - half.h && y <= hiy + half.h) return true;
  }
  return false;
}

export type ProjFate = 'flying' | 'boom' | 'gone';

/**
 * One tick of one projectile. Used both by the game and by the computer
 * looking ahead, so `live` says whether it may touch the state's events and land.
 */
export function stepProj(state: SlugsState, p: Proj, live: boolean): ProjFate {
  const W = widthOf(state.terrain);
  const t = state.terrain;
  p.age++;
  if (p.life >= 0 && p.age >= p.life) return 'boom';
  if (p.fuse > 0) {
    // The jar's fuse burns down to its last tick, then waits for it to stop rolling.
    if (!(p.kind === 'jar' && p.fuse === 1 && !p.rest)) p.fuse--;
    if (p.fuse === 0) return 'boom';
  }
  if (p.kind === 'snail') return stepSnail(state, p, live);
  if (p.kind === 'stone') return stepStone(state, p, live);
  if (p.kind === 'borer' && p.dig > 0) return stepBorer(state, p, live);
  if (p.kind === 'plughole' && p.dig > 0) return stepPlug(state, p, live);
  if (p.kind === 'geyser') return stepGeyser(state, p, live);
  if (p.kind === 'boomerang') return stepRang(state, p, live);
  if (p.kind === 'marble') return stepMarble(state, p, live);
  if (p.stuck && clings(state, p)) return 'flying';
  if (p.rest) {
    if (projHitsLand(t, px(p.x), px(p.y) + 1)) return 'flying';
    p.rest = false;
  }
  const homing = p.kind === 'homing' && p.age >= HOMING_LOCK && p.age < HOMING_END;
  if (homing) {
    const u = unitTo(px(p.x), px(p.y), p.tx, p.ty);
    p.vx += Math.trunc((Math.trunc((u.ux * (HOMING_SPEED / ONE))) - p.vx) / HOMING_TURN);
    p.vy += Math.trunc((Math.trunc((u.uy * (HOMING_SPEED / ONE))) - p.vy) / HOMING_TURN);
  } else {
    p.vy += gravity(state);
    if (p.wind && !(p.kind === 'homing' && p.age >= HOMING_LOCK)) p.vx += windPush(state);
  }
  p.vx = Math.max(-SPEED_CAP, Math.min(SPEED_CAP, p.vx));
  p.vy = Math.max(-SPEED_CAP, Math.min(SPEED_CAP, p.vy));
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy)) / ONE));
  const x0 = p.x;
  const y0 = p.y;
  // Every px of the tick's flight lies between where it starts and where its speed would take it.
  const lox = Math.min(px(x0), px(x0 + p.vx));
  const hix = Math.max(px(x0), px(x0 + p.vx));
  const loy = Math.min(px(y0), px(y0 + p.vy));
  const hiy = Math.max(px(y0), px(y0 + p.vy));
  const slugs = slugNear(state, lox, loy, hix, hiy);
  const barrels = (p.fuse < 0 || p.kind === 'sticky') && barrelNear(state, lox, loy, hix, hiy);
  for (let i = 1; i <= steps; i++) {
    const nx = x0 + Math.trunc((p.vx * i) / steps);
    const ny = y0 + Math.trunc((p.vy * i) / steps);
    const ix = px(nx);
    const iy = px(ny);
    if (iy > state.water) {
      if (p.kind === 'skimmer' && skims(p)) {
        p.x = nx;
        p.y = state.water * ONE;
        p.vx = Math.trunc((p.vx * SKIM_ALONG) / ONE);
        p.vy = -Math.trunc((p.vy * SKIM_OFF) / ONE);
        p.hops++;
        if (live) state.events.push({ k: 'splash', x: ix, big: false });
        return 'flying';
      }
      if (live) state.events.push({ k: 'splash', x: ix, big: false });
      return 'gone';
    }
    if (ix < -600 || ix > W + 600) return 'gone';
    const owner = state.slugs[p.owner];
    if (!p.free && owner && !onBody(owner, ix, iy, 2)) p.free = true;
    const target = slugs ? slugHitBy(state, p, ix, iy) : undefined;
    const land = projHitsLand(t, ix, iy);
    const barrel = barrels && !target && !land ? barrelAt(state, ix, iy) : undefined;
    if (!land && !target && !barrel) {
      p.x = nx;
      p.y = ny;
      continue;
    }
    if (p.kind === 'borer' && land && !target && !steelAt(t, ix, iy)) {
      p.x = nx;
      p.y = ny;
      const u = unitTo(0, 0, Math.trunc(p.vx / 256), Math.trunc(p.vy / 256));
      p.vx = Math.trunc((u.ux * BORER_SPEED) / ONE);
      p.vy = Math.trunc((u.uy * BORER_SPEED) / ONE);
      p.dig = BORER_TICKS;
      return 'flying';
    }
    if (p.kind === 'plughole') {
      // It stays where it was, against what it met, and works from there.
      p.vx = p.vy = 0;
      p.dig = (PLUG_GULPS + 1) * PLUG_GAP;
      if (live) state.events.push({ k: 'bounce', x: px(p.x), y: px(p.y) });
      return 'flying';
    }
    if (p.fuse < 0) {
      p.x = nx;
      p.y = ny;
      return 'boom';
    }
    if (p.kind === 'sticky') {
      p.x = nx;
      p.y = ny;
      p.vx = p.vy = 0;
      p.stuck = target ? 'slug' : barrel ? 'obj' : 'land';
      const to = target ?? barrel;
      if (to) {
        p.on = to.id;
        p.tx = ix - px(to.x);
        p.ty = iy - px(to.y);
      }
      if (live) state.events.push({ k: 'bounce', x: ix, y: iy });
      return 'flying';
    }
    // Something with a fuse bounces off what it met, from where it was.
    const n = target ? { nx: px(p.x) - px(target.x), ny: px(p.y) - px(target.y) } : normalAt(t, px(p.x), px(p.y));
    const steep = !target && !barrel && rollsOn(dropAt(t, px(p.x), px(p.y)), n.nx);
    const lift = steep ? rideOver(p, n) : undefined;
    if (lift && !projHitsLand(t, ix + lift.dx, iy + lift.dy)) {
      p.x = nx + lift.dx * ONE;
      p.y = ny + lift.dy * ONE;
      continue;
    }
    let hit = reflect(p, n.nx, n.ny, BOUNCE_ALONG, p.bounce);
    if (hit === 0) {
      // The normal points along the motion (a narrow pit): bounce off whichever way is blocked.
      hit = Math.abs(p.vx) + Math.abs(p.vy);
      if (projHitsLand(t, px(p.x), iy)) {
        p.vy = -Math.trunc((p.vy * p.bounce) / ONE);
        p.vx = Math.trunc((p.vx * BOUNCE_ALONG) / ONE);
      } else {
        p.vx = -Math.trunc((p.vx * p.bounce) / ONE);
      }
    }
    if (live && hit > ONE) state.events.push({ k: 'bounce', x: px(p.x), y: px(p.y) });
    // Wedged in a notch, the bounce keeps most of its speed along the land but still points into it,
    // so it cannot take a step: by speed alone it would never come to rest, and a jar never go off.
    const fall = p.vy + gravity(state);
    const next = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(fall)) / ONE));
    const ax = px(p.x + Math.trunc(p.vx / next));
    const ay = px(p.y + Math.trunc(fall / next));
    const pinned = projHitsLand(t, ax, ay) || (target !== undefined && slugHitBy(state, p, ax, ay) !== undefined);
    const slow = Math.abs(p.vx) < REST_SPEED && Math.abs(p.vy) < REST_SPEED;
    // Steep land holds it only where the way on down is blocked: in a notch, not on a hillside.
    const down = n.nx > 0 ? 1 : -1;
    // One that went nowhere this tick is wedged whatever the slope says, as a mine is.
    const held = !steep || (p.x === x0 && p.y === y0) || (projHitsLand(t, px(p.x) + down, px(p.y)) && projHitsLand(t, px(p.x) + down, px(p.y) + 1));
    // A slug holds it up as land does: a jar lobbed straight up comes down on its thrower's head and
    // sits there, and with no rest its fuse never burns its last tick and the turn never ends.
    // Beside a spike it can be held from one side below with nothing straight under it, and go nowhere.
    const stuck = pinned && p.x === x0 && p.y === y0;
    const under = projHitsLand(t, px(p.x), px(p.y) + 3) || (stuck && (projHitsLand(t, px(p.x) - 1, px(p.y) + 1) || projHitsLand(t, px(p.x) + 1, px(p.y) + 1)));
    if ((pinned || slow) && held && (target || under)) {
      p.vx = p.vy = 0;
      p.rest = true;
    }
    return 'flying';
  }
  // Skimming along the ground without touching it would otherwise roll for ever.
  if (p.fuse >= 0 && projHitsLand(t, px(p.x), px(p.y) + 3)) p.vx = Math.trunc((p.vx * FRICTION) / ONE);
  return 'flying';
}

/** Whether a skimming stone coming down on the water skips: skips left, fast enough along it, and shallow enough. */
const skims = (p: Proj) => p.hops < SKIM_MOST && Math.abs(p.vx) >= SKIM_SLOWEST && Math.abs(p.vx) >= 2 * p.vy;

/** A sticky grenade holding on: carried by the slug or object it is on, until that or the land under it is gone. */
function clings(state: SlugsState, p: Proj): boolean {
  if (p.stuck === 'land') {
    if (projHitsLand(state.terrain, px(p.x), px(p.y))) return true;
  } else {
    const to = p.stuck === 'slug' ? state.slugs.find((s) => s.id === p.on && s.alive) : state.objs.find((o) => o.id === p.on);
    if (to) {
      p.x = to.x + p.tx * ONE;
      p.y = to.y + p.ty * ONE;
      return true;
    }
  }
  p.stuck = null;
  return false;
}

/** A borer inside the land: straight on, no gravity, cutting a hole, until its tunnel runs out or it meets a slug. */
function stepBorer(state: SlugsState, p: Proj, live: boolean): ProjFate {
  const W = widthOf(state.terrain);
  p.dig--;
  // Steel stops it, looked for a px at a time so a thin plate is not stepped over.
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy)) / ONE));
  const x0 = p.x;
  const y0 = p.y;
  for (let i = 1; i <= steps; i++) {
    const nx = x0 + Math.trunc((p.vx * i) / steps);
    const ny = y0 + Math.trunc((p.vy * i) / steps);
    if (steelAt(state.terrain, px(nx), px(ny))) return 'boom';
    p.x = nx;
    p.y = ny;
  }
  const ix = px(p.x);
  const iy = px(p.y);
  if (iy > state.water) {
    if (live) state.events.push({ k: 'splash', x: ix, big: false });
    return 'gone';
  }
  // Let into the seabed it would tunnel on out of sight, leaving no hole.
  if (p.dig <= 0 || (solidAt(state.terrain, ix, iy) && inBed(state.terrain, iy * W + ix)) || slugHitBy(state, p, ix, iy)) return 'boom';
  if (live) {
    carve(state.terrain, ix, iy, BORER_HOLE);
    state.events.push({ k: 'land', x0: ix - BORER_HOLE, y0: iy - BORER_HOLE, x1: ix + BORER_HOLE, y1: iy + BORER_HOLE });
  }
  return 'flying';
}

/** The millstone falls through everything, bursting wherever it is in land or on a slug. */
function stepStone(state: SlugsState, p: Proj, live: boolean): ProjFate {
  p.vy = Math.min(STONE_FALL, p.vy + gravity(state));
  p.y += p.vy;
  const ix = px(p.x);
  const iy = px(p.y);
  if (iy > state.water) {
    if (live) state.events.push({ k: 'splash', x: ix, big: true });
    return 'gone';
  }
  if (p.dig > 0) p.dig--;
  if (live && p.dig === 0 && (projHitsLand(state.terrain, ix, iy + 6) || slugHitBy(state, p, ix, iy))) {
    explode(state, ix, iy, p.damage, p.crater, p.bias, p.kind);
    p.dig = STONE_GAP;
  }
  return 'flying';
}

/** A plughole that has landed: it gulps every PLUG_GAP ticks and bursts when its count runs out. */
function stepPlug(state: SlugsState, p: Proj, live: boolean): ProjFate {
  const t = state.terrain;
  if (px(p.y) > state.water) {
    if (live) state.events.push({ k: 'splash', x: px(p.x), big: false });
    return 'gone';
  }
  // With the land blown from under it, it drops onto the next and goes on working there.
  if (projHitsLand(t, px(p.x), px(p.y) + 1)) p.vy = 0;
  else {
    p.vy = Math.min(SPEED_CAP, p.vy + gravity(state));
    for (let k = Math.max(1, px(p.vy)); k > 0 && !projHitsLand(t, px(p.x), px(p.y) + 1); k--) p.y += ONE;
  }
  p.dig--;
  if (p.dig <= 0) return 'boom';
  if (live && p.dig % PLUG_GAP === 0) gulp(state, px(p.x), px(p.y));
  return 'flying';
}

/** Where a geyser picked at (x, y) comes up: on the land under the point, or on top of the land the point is in. */
function geyser(state: SlugsState, slug: Slug, x: number, y: number): void {
  const t = state.terrain;
  let top = y;
  if (solidAt(t, x, top)) while (top > 0 && solidAt(t, x, top)) top--;
  else while (top < state.water && !solidAt(t, x, top + 1)) top++;
  state.projs.push(newProj(state.nextId++, 'geyser', x, top, 0, 0, slug.id, { fuse: -1, damage: 0, crater: 0, bias: 0 }));
  state.events.push({ k: 'fire', w: 'geyser', x, y: top }, { k: 'geyser', x, y: top, spout: false });
}

/**
 * A geyser: GEYSER_RUMBLE ticks of warning, then GEYSER_SPOUT of lifting whatever is over the vent. A slug in the
 * column rises at a steady speed and drifts off its side, so it leaves the top of the column with that speed and
 * comes down beside it.
 */
function stepGeyser(state: SlugsState, p: Proj, live: boolean): ProjFate {
  if (p.age > GEYSER_RUMBLE + GEYSER_SPOUT) return 'gone';
  if (p.age <= GEYSER_RUMBLE || !live) return 'flying';
  const x = px(p.x);
  const top = px(p.y);
  if (p.age === GEYSER_RUMBLE + 1) {
    carve(state.terrain, x, top, GEYSER_VENT);
    state.events.push(
      { k: 'land', x0: x - GEYSER_VENT, y0: top - GEYSER_VENT, x1: x + GEYSER_VENT, y1: top + GEYSER_VENT },
      { k: 'geyser', x, y: top, spout: true },
    );
  }
  const over = (bx: number, foot: number, halfW: number) =>
    Math.abs(bx - x) <= GEYSER_HALF + halfW && foot >= top - GEYSER_HIGH && foot <= top + GEYSER_VENT;
  for (const slug of state.slugs) {
    if (!slug.alive || !over(px(slug.x), px(slug.y) + SLUG_HALF_H, BUILD[slug.build].halfW)) continue;
    const lift = -Math.trunc((GEYSER_LIFT * BUILD[slug.build].thrown) / 100);
    if (slug.vy <= lift) continue;
    knock(slug, 0, 0, true);
    slug.vy = lift;
    slug.vx = (px(slug.x) < x ? -1 : 1) * GEYSER_SPILL;
  }
  for (const b of [...state.projs.filter(loose), ...state.objs.filter((o) => o.kind !== 'barrel')]) {
    if (!over(px(b.x), px(b.y), 0) || b.vy <= -GEYSER_LIFT) continue;
    b.vy = -GEYSER_LIFT;
    b.rest = false;
    if ('chute' in b) b.chute = false;
  }
  return 'flying';
}

/** A speed along a heading of any whole number of degrees, measured as an aim is: up from level, towards `facing`. */
function headingVector(facing: number, heading: number, speed: number): { vx: number; vy: number } {
  const h = ((((heading + 180) % 360) + 360) % 360) - 180;
  const sin = h > 90 ? sinDeg(180 - h) : h < -90 ? -sinDeg(180 + h) : sinDeg(h);
  const cos = Math.abs(h) > 90 ? -cosDeg(180 - Math.abs(h)) : cosDeg(h);
  return { vx: Math.trunc(facing * cos * (speed / ONE)), vy: -Math.trunc(sin * (speed / ONE)) };
}

/**
 * A boomerang: its heading turns RANG_TURN degrees a tick, upward first, so it loops and comes back. Its speed
 * comes from the throw and its age alone, never added up, so no rounding builds over a loop. It hits the first slug
 * or barrel it meets, is caught by its thrower, and stops in land; after RANG_LOOP ticks it drops.
 */
function stepRang(state: SlugsState, p: Proj, live: boolean): ProjFate {
  const t = state.terrain;
  const W = widthOf(t);
  if (p.hops === 0 && p.age > RANG_LOOP) p.hops = 1;
  if (p.hops === 0) {
    const v = headingVector(p.dir, p.tx + p.age * RANG_TURN, p.ty);
    p.vx = v.vx;
    p.vy = v.vy;
  } else {
    p.vy = Math.min(SPEED_CAP, p.vy + gravity(state));
  }
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy)) / ONE));
  const x0 = p.x;
  const y0 = p.y;
  const owner = state.slugs[p.owner];
  for (let i = 1; i <= steps; i++) {
    const nx = x0 + Math.trunc((p.vx * i) / steps);
    const ny = y0 + Math.trunc((p.vy * i) / steps);
    const ix = px(nx);
    const iy = px(ny);
    if (iy > state.water) {
      if (live) state.events.push({ k: 'splash', x: ix, big: false });
      return 'gone';
    }
    if (ix < -600 || ix > W + 600) return 'gone';
    if (!p.free && owner && !onBody(owner, ix, iy, 2)) p.free = true;
    if (p.hops === 0) {
      if (p.free && owner && owner.alive && onBody(owner, ix, iy, 3)) {
        if (live) {
          const ammo = state.teams[owner.team].ammo;
          if (ammo.boomerang >= 0) ammo.boomerang++;
          state.events.push({ k: 'catch', id: owner.id, x: ix, y: iy });
        }
        return 'gone';
      }
      if (slugHitBy(state, p, ix, iy) || barrelAt(state, ix, iy)?.kind === 'barrel') {
        p.x = nx;
        p.y = ny;
        return 'boom';
      }
    }
    if (projHitsLand(t, ix, iy)) {
      if (live) state.events.push({ k: 'bounce', x: ix, y: iy });
      return 'gone';
    }
    p.x = nx;
    p.y = ny;
  }
  return 'flying';
}

/** A boomerang meeting a slug or barrel: a blow along its flight, and it drops from there. */
function rangHit(state: SlugsState, p: Proj, x: number, y: number): void {
  const slug = slugHitBy(state, p, x, y);
  if (slug) {
    const u = unitTo(0, 0, Math.trunc(p.vx / 256), Math.trunc(p.vy / 256));
    state.events.push({ k: 'blow', w: 'boomerang', id: slug.id });
    // Always some lift, or a slug struck level along the ground is pushed into it and goes nowhere.
    knock(slug, Math.trunc((u.ux * RANG_KNOCK) / ONE), Math.trunc((u.uy * RANG_KNOCK) / ONE) - 2 * ONE, true);
    hurt(state, slug, state.boost & BOOST.double ? 2 * p.damage : p.damage);
  } else {
    const o = barrelAt(state, x, y);
    if (o?.kind === 'barrel') o.hp -= p.damage;
  }
  const dropped = newProj(state.nextId++, 'boomerang', x, y, -Math.trunc(p.vx / 4), -ONE, p.owner, { fuse: -1, damage: 0, crater: 0, bias: 0 });
  dropped.hops = 1;
  dropped.free = true;
  dropped.dir = p.dir;
  state.projs.push(dropped);
}

/** A marble: straight on with no gravity, glancing off land at its full speed until its bounces are used up. */
function stepMarble(state: SlugsState, p: Proj, live: boolean): ProjFate {
  const t = state.terrain;
  const W = widthOf(t);
  if (p.age > MARBLE_LIFE) return 'gone';
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy)) / ONE));
  const x0 = p.x;
  const y0 = p.y;
  const owner = state.slugs[p.owner];
  for (let i = 1; i <= steps; i++) {
    const nx = x0 + Math.trunc((p.vx * i) / steps);
    const ny = y0 + Math.trunc((p.vy * i) / steps);
    const ix = px(nx);
    const iy = px(ny);
    if (iy > state.water) {
      if (live) state.events.push({ k: 'splash', x: ix, big: false });
      return 'gone';
    }
    if (ix < -40 || ix > W + 40 || iy < -400) return 'gone';
    if (!p.free && owner && !onBody(owner, ix, iy, 2)) p.free = true;
    const target = slugHitBy(state, p, ix, iy);
    if (target || barrelAt(state, ix, iy)) {
      // Into the body it hit, so its 30 is the whole of it rather than the blast's edge.
      p.x = target ? target.x : nx;
      p.y = target ? bodyY(target) * ONE : ny;
      return 'boom';
    }
    if (projHitsLand(t, ix, iy)) {
      const n = normalAt(t, px(p.x), px(p.y));
      // Land is met a couple of px early; leaving it, the marble is let through that margin rather than turned back into it.
      if (p.vx * n.nx + p.vy * n.ny < 0 || solidAt(t, ix, iy)) {
        if (p.hops >= MARBLE_BOUNCES) {
          if (live) state.events.push({ k: 'bounce', x: ix, y: iy });
          return 'gone';
        }
        p.hops++;
        if (reflect(p, n.nx, n.ny, ONE, ONE) === 0) {
          p.vx = -p.vx;
          p.vy = -p.vy;
        }
        const u = unitTo(0, 0, Math.trunc(p.vx / 256), Math.trunc(p.vy / 256));
        p.vx = Math.trunc((u.ux * MARBLE_SPEED) / ONE);
        p.vy = Math.trunc((u.uy * MARBLE_SPEED) / ONE);
        if (live) state.events.push({ k: 'bounce', x: ix, y: iy });
        return 'flying';
      }
    }
    p.x = nx;
    p.y = ny;
  }
  return 'flying';
}

/** The snail crawls along the land, climbs small steps, hops at walls and turns after SNAIL_HOPS hops. */
function stepSnail(state: SlugsState, p: Proj, live: boolean): ProjFate {
  const t = state.terrain;
  const free = (x: number, y: number) => boxFree(t, x, y, SNAIL_HALF, SNAIL_HALF);
  const ix = px(p.x);
  const iy = px(p.y);
  if (iy > state.water) {
    if (live) state.events.push({ k: 'splash', x: ix, big: false });
    return 'gone';
  }
  if (!p.rest) {
    p.vy = Math.min(SPEED_CAP, p.vy + gravity(state));
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy)) / ONE));
    for (let i = 0; i < steps; i++) {
      const nx = p.x + Math.trunc(p.vx / steps);
      const ny = p.y + Math.trunc(p.vy / steps);
      if (free(px(nx), px(ny))) {
        p.x = nx;
        p.y = ny;
      } else if (free(px(p.x), px(ny))) {
        p.y = ny;
        p.vx = 0;
      } else {
        if (p.vy > 0) {
          p.rest = true;
          p.vx = p.vy = 0;
          p.y = px(p.y) * ONE;
        } else {
          p.vy = 0;
        }
        break;
      }
    }
    return 'flying';
  }
  if (free(ix, iy + 1)) {
    p.rest = false;
    return 'flying';
  }
  const before = px(p.x);
  p.x += p.dir * SNAIL_SPEED;
  for (let x = before + p.dir; p.dir > 0 ? x <= px(p.x) : x >= px(p.x); x += p.dir) {
    let up = 0;
    while (up <= STEP_PX && !free(x, iy - up)) up++;
    if (up > STEP_PX) {
      p.x = (x - p.dir) * ONE;
      p.hops++;
      if (p.hops > SNAIL_HOPS) {
        p.dir = p.dir > 0 ? -1 : 1;
        p.hops = 0;
      } else {
        p.vx = p.dir * Math.trunc(1.5 * ONE);
        p.vy = -Math.trunc(4.5 * ONE);
        p.rest = false;
      }
      return 'flying';
    }
    let y = iy - up;
    let down = 0;
    while (down <= STEP_PX && free(x, y + 1)) {
      y++;
      down++;
    }
    p.y = y * ONE;
    if (down > STEP_PX) {
      p.x = x * ONE;
      p.vx = p.dir * SNAIL_SPEED;
      p.vy = 0;
      p.rest = false;
      return 'flying';
    }
  }
  if (px(p.x) !== before) p.hops = 0;
  return 'flying';
}

function goOff(state: SlugsState, p: Proj): void {
  const x = px(p.x);
  const y = px(p.y);
  if (p.kind === 'mudpie') {
    lump(state, x, y);
    return;
  }
  if (p.kind === 'boomerang') {
    rangHit(state, p, x, y);
    return;
  }
  if (p.kind === 'puffball') {
    puff(state, x, y);
    return;
  }
  if (p.kind === 'salt') {
    saltAround(state, x, y);
    return;
  }
  explode(state, x, y, p.damage, p.crater, p.bias, p.kind);
  if (p.kind === 'bathtub') {
    wash(state, x, y);
    return;
  }
  if ((p.kind === 'conker' || p.kind === 'conkerhalf') && p.hops < CONKER_CRACKS) {
    // Each half leaps out of the crack its other half's blast has just dug, one each way.
    for (const side of [-1, 1]) {
      const half = newProj(state.nextId++, 'conkerhalf', x, y - 6, side * CONKER_SPLIT, -CONKER_POP + p.hops * ONE, p.owner, {
        fuse: -1, damage: p.damage, crater: p.crater, bias: p.bias, life: BIT_LIFE,
      });
      half.hops = p.hops + 1;
      state.projs.push(half);
    }
    return;
  }
  const spray = (n: number, kind: ProjKind, o: { fuse: number; damage: number; crater: number; bias: number; bounce: number; life: number }) => {
    for (let i = 0; i < n; i++) {
      const vx = (randInt(state, 9) - 4) * Math.trunc(ONE * 0.9);
      const vy = -(3 * ONE + randInt(state, 3 * ONE));
      state.projs.push(newProj(state.nextId++, kind, x, y - 4, vx, vy, p.owner, o));
    }
  };
  if (p.kind === 'cluster') spray(CLUSTER_BITS, 'bit', { fuse: -1, ...CLUSTER_BIT, bias: 10, bounce: 0, life: BIT_LIFE });
  if (p.kind === 'mortar') spray(MORTAR_BITS, 'bit', { fuse: -1, ...MORTAR_BIT, bias: 10, bounce: 0, life: BIT_LIFE });
  if (p.kind === 'pod') {
    for (let i = 0; i < POD_SEEDS; i++) {
      const vx = (randInt(state, 11) - 5) * Math.trunc(ONE * 0.8);
      const vy = -(4 * ONE + randInt(state, 3 * ONE));
      state.projs.push(newProj(state.nextId++, 'seed', x, y - 4, vx, vy, p.owner, {
        fuse: 50 + randInt(state, 51), damage: WEAPON.seedpod.damage, crater: WEAPON.seedpod.crater, bias: WEAPON.seedpod.bias, bounce: BOUNCE_HIGH, life: -1,
      }));
    }
  }
}

function newProj(
  id: number, kind: ProjKind, x: number, y: number, vx: number, vy: number, owner: number,
  o: { fuse: number; damage: number; crater: number; bias: number; wind?: boolean; bounce?: number; life?: number }
): Proj {
  return {
    id, kind, x: x * ONE, y: y * ONE, vx, vy, owner, free: kind === 'bit' || kind === 'missile' || kind === 'hailstone' || kind === 'seed' || kind === 'stone' || kind === 'conkerhalf',
    fuse: o.fuse, damage: o.damage, crater: o.crater, bias: o.bias, wind: o.wind ?? false, bounce: o.bounce ?? 0, rest: false,
    age: 0, life: o.life ?? -1, stuck: null, on: -1, tx: 0, ty: 0, dir: 1, dig: 0, hops: 0,
  };
}

const LAUNCHED: Partial<Record<WeaponId, ProjKind>> = {
  bazooka: 'shell', homing: 'homing', mortar: 'mortar', grenade: 'grenade', cluster: 'cluster', seedpod: 'pod', jar: 'jar', borer: 'borer',
  sticky: 'sticky', puffball: 'puffball', salt: 'salt',
  conker: 'conker', plughole: 'plughole', mudpie: 'mudpie', boomerang: 'boomerang', marble: 'marble', skimmer: 'skimmer',
};

/** Whether `other` is not behind `slug` along its aim, so a shot from overlapping bodies never hits the one at its back. */
const aheadOf = (slug: Slug, other: Slug, facing: 1 | -1, aim: number) =>
  (px(other.x) - px(slug.x)) * facing * cosDeg(aim) - (px(other.y) - px(slug.y)) * sinDeg(aim) >= 0;

/** The projectile a charged or aimed weapon leaves the slug as. */
function launch(
  state: SlugsState, id: number, w: WeaponId, slug: Slug, facing: 1 | -1, aim: number, power: number, fuse: number, high: boolean, mark: { x: number; y: number } | null
): Proj {
  const spec = WEAPON[w];
  const top = w === 'boomerang' ? RANG_TOP : FULL_SPEED;
  const speed = w === 'marble' ? MARBLE_SPEED : spec.use === 'shot' ? FULL_SPEED : Math.trunc((top * Math.max(1, power)) / CHARGE_TICKS);
  const { vx, vy } = aimVector(facing, aim, speed);
  // It leaves 8 px out, or short of that at land, or, where it bursts on touch, at a slug nearer than that.
  let ax = px(slug.x);
  let ay = px(slug.y) - 2;
  const bursts = !spec.fuse && w !== 'jar';
  for (let d = 0; d <= 8; d++) {
    const x = px(slug.x) + Math.trunc((facing * cosDeg(aim) * d) / ONE);
    const y = px(slug.y) - 2 - Math.trunc((sinDeg(aim) * d) / ONE);
    if (d > 0 && projHitsLand(state.terrain, x, y)) break;
    ax = x;
    ay = y;
    if (bursts && state.slugs.some((s) => s.alive && s.id !== slug.id && aheadOf(slug, s, facing, aim) &&
      Math.abs(px(s.x) - x) <= SLUG_HALF_W && Math.abs(px(s.y) - y) <= SLUG_HALF_H)) break;
  }
  const kind = LAUNCHED[w] as ProjKind;
  const p = newProj(id, kind, ax, ay, vx, vy, slug.id, {
    fuse: w === 'jar' ? JAR_FUSE : spec.fuse ? fuse * 50 : -1,
    damage: spec.damage,
    crater: spec.crater,
    bias: spec.bias,
    wind: spec.wind,
    bounce: w === 'seedpod' ? BOUNCE_HIGH : w === 'jar' ? BOUNCE_LOW : high ? BOUNCE_HIGH : BOUNCE_LOW,
    life: w === 'homing' ? HOMING_LIFE : -1,
  });
  if (mark) {
    p.tx = mark.x;
    p.ty = mark.y;
  }
  if (w === 'boomerang') {
    p.tx = aim;
    p.ty = speed;
    p.dir = facing;
  }
  return p;
}

// --- Objects ---

function stepObj(state: SlugsState, o: Obj): boolean {
  const W = widthOf(state.terrain);
  const t = state.terrain;
  // Water risen over something lying still takes it, as it would if it fell in.
  if (px(o.y) > state.water) {
    state.events.push({ k: 'splash', x: px(o.x), big: false });
    return false;
  }
  if (o.kind === 'barrel' && o.hp <= 0) {
    explode(state, px(o.x), px(o.y), BARREL_BLAST.damage, BARREL_BLAST.crater, BARREL_BLAST.bias, 'barrel');
    return false;
  }
  if (o.kind === 'mine' && !o.dud) {
    if (o.fuse > 0) {
      o.fuse--;
      if (o.fuse === 0) {
        if (state.dudBag.length === 0) {
          state.dudBag = Array.from({ length: DUD_BAG }, (_, i) => (i === 0 ? 1 : 0));
          for (let i = DUD_BAG - 1; i > 0; i--) {
            const j = randInt(state, i + 1);
            [state.dudBag[i], state.dudBag[j]] = [state.dudBag[j], state.dudBag[i]];
          }
        }
        if (state.dudBag.pop() === 1) {
          o.dud = true;
          o.fuse = -1;
          state.events.push({ k: 'dud', x: px(o.x), y: px(o.y) });
        } else {
          // explode leaves every mine undoubled, as most lie on the map; one laid this turn is the attack.
          const twice = o.laid && state.boost & BOOST.double ? 2 : 1;
          explode(state, px(o.x), px(o.y), twice * WEAPON.mine.damage, twice * WEAPON.mine.crater, WEAPON.mine.bias, 'mine');
          return false;
        }
      }
    } else if (o.arm > 0) {
      o.arm--;
    } else if (o.fuse < 0) {
      const near = state.slugs.some((s) => s.alive && Math.abs(px(s.x) - px(o.x)) + Math.abs(px(s.y) - px(o.y)) <= MINE_REACH);
      if (near) {
        o.fuse = Math.max(1, o.delay);
        state.events.push({ k: 'mine', id: o.id, fuse: o.fuse });
      }
    }
  }
  if (o.kind === 'crate') {
    if (o.hp <= 0) {
      if (crateKind(o.gift as Gift) === 'weapon') explode(state, px(o.x), px(o.y), POP_DAMAGE, POP_CRATER, 50, 'crate');
      return false;
    }
    const taker = state.slugs.find(
      (s) => s.alive && s.hp > 0 && Math.abs(px(s.x) - px(o.x)) <= SLUG_HALF_W + CRATE_HALF.w && Math.abs(px(s.y) - px(o.y)) <= SLUG_HALF_H + CRATE_HALF.h
    );
    if (taker) {
      openCrate(state, taker, o);
      return false;
    }
    // Under its parachute it comes down as a slug's does, drifting with the wind, until it first meets something.
    if (o.chute) {
      o.vy = Math.min(CHUTE_FALL, o.vy + gravity(state));
      o.vx += Math.trunc((Math.trunc((state.wind * CHUTE_DRIFT * state.opts.windScale) / 100) - o.vx) / 8);
      const nx = o.x + o.vx;
      const ny = o.y + o.vy;
      if (px(ny) > state.water) {
        state.events.push({ k: 'splash', x: px(nx), big: false });
        return false;
      }
      if (px(nx) < -40 || px(nx) > W + 40) return false;
      if (boxFree(t, px(nx), px(ny), CRATE_HALF.w, CRATE_HALF.h)) {
        o.x = nx;
        o.y = ny;
        return true;
      }
      o.chute = false;
      o.vx = o.vy = 0;
    }
  }
  const half = objHalf(o.kind);
  const free = (x: number, y: number) => boxFree(t, x, y, half.w, half.h);
  if (o.rest) {
    if (!free(px(o.x), px(o.y) + 1)) return true;
    o.rest = false;
  }
  o.vy = Math.min(SPEED_CAP, o.vy + gravity(state));
  o.vx = Math.max(-SPEED_CAP, Math.min(SPEED_CAP, o.vx));
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(o.vx), Math.abs(o.vy)) / ONE));
  const x0 = o.x;
  const y0 = o.y;
  for (let i = 1; i <= steps; i++) {
    const nx = x0 + Math.trunc((o.vx * i) / steps);
    const ny = y0 + Math.trunc((o.vy * i) / steps);
    if (px(ny) > state.water) {
      state.events.push({ k: 'splash', x: px(nx), big: false });
      return false;
    }
    if (px(nx) < -40 || px(nx) > W + 40) return false;
    if (free(px(nx), px(ny))) {
      o.x = nx;
      o.y = ny;
      continue;
    }
    const off = o.kind === 'mine' ? BOUNCE_HIGH : BOUNCE_LOW;
    // A mine bounces off the slope's own angle, as a grenade does, and so goes on down a hillside.
    const n = normalAt(t, px(o.x), px(o.y) + half.h);
    const steep = o.kind === 'mine' && !holds(dropAt(t, px(o.x), px(o.y) + half.h));
    const lift = steep ? rideOver(o, n) : undefined;
    if (lift && free(px(nx) + lift.dx, px(ny) + lift.dy)) {
      o.x = nx + lift.dx * ONE;
      o.y = ny + lift.dy * ONE;
      continue;
    }
    if (o.kind !== 'mine' || reflect(o, n.nx, n.ny, BOUNCE_ALONG, off) === 0) {
      // Bounce off whichever way is blocked. A surface normal can point along the
      // motion in a narrow pit, and bouncing off that would leave it stuck falling.
      if (free(px(o.x), px(ny))) {
        o.vx = -Math.trunc((o.vx * off) / ONE);
      } else {
        o.vy = -Math.trunc((o.vy * off) / ONE);
        o.vx = Math.trunc((o.vx * BOUNCE_ALONG) / ONE);
      }
    }
    // Wedged in a notch it cannot take a step, however fast the bounce leaves it.
    const fall = o.vy + gravity(state);
    const next = Math.max(1, Math.ceil(Math.max(Math.abs(o.vx), Math.abs(fall)) / ONE));
    const pinned = !free(px(o.x + Math.trunc(o.vx / next)), px(o.y + Math.trunc(fall / next)));
    const slow = Math.abs(o.vx) < REST_SPEED && Math.abs(o.vy) < REST_SPEED;
    // Steep land holds a mine only where the way on down is blocked: in a notch, not on a hillside.
    const down = n.nx > 0 ? 1 : -1;
    // One that went nowhere this tick is wedged whatever the slope says: its speed can settle into a
    // loop that the bounce takes off and gravity puts back, and the turn would wait on it for ever.
    const held = !steep || (o.x === x0 && o.y === y0) || (!free(px(o.x) + down, px(o.y)) && !free(px(o.x) + down, px(o.y) + 1));
    // In a V it can be held from one side below with nothing straight under it, and go nowhere.
    const stuck = pinned && o.x === x0 && o.y === y0;
    const under = !free(px(o.x), px(o.y) + 1) || (stuck && (!free(px(o.x) - 1, px(o.y) + 1) || !free(px(o.x) + 1, px(o.y) + 1)));
    if ((pinned || slow) && held && under) {
      o.vx = o.vy = 0;
      o.rest = true;
    }
    return true;
  }
  return true;
}

// --- Slugs moving ---

/**
 * Move a slug through the air by its speed, a pixel at a time. A wall or roof
 * takes most of the speed into it; land under it while it is coming down is a
 * landing. Returns the downward speed it landed with, or -1 if it did not land.
 */
function moveSlug(state: SlugsState, slug: Slug): number {
  const t = state.terrain;
  const barrels = barrelsFor(state, slug);
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(slug.vx), Math.abs(slug.vy)) / ONE));
  for (let i = 0; i < steps; i++) {
    const nx = slug.x + Math.trunc(slug.vx / steps);
    const ny = slug.y + Math.trunc(slug.vy / steps);
    if (fitsAmong(t, barrels, px(nx), px(ny))) {
      slug.x = nx;
      slug.y = ny;
      continue;
    }
    const upright = fitsAmong(t, barrels, px(slug.x), px(ny));
    const level = fitsAmong(t, barrels, px(nx), px(slug.y));
    // A slug that jumped or stepped off is not thrown: it climbs onto a lip it clips, as a walk
    // climbs a step, and meeting a wall it slides up it rather than being flung back off it.
    const leapt = slug.mode === 'air' && !slug.blown;
    if (leapt && nx !== slug.x && (upright || !level)) {
      let lip = 1;
      while (lip <= STEP_PX && !fitsAmong(t, barrels, px(nx), px(ny) - lip)) lip++;
      if (lip <= STEP_PX) {
        slug.x = nx;
        slug.y = ny - lip * ONE;
        continue;
      }
    }
    if (upright) {
      slug.y = ny;
      slug.vx = leapt ? 0 : -Math.trunc((slug.vx * WALL_KEEP) / ONE);
      continue;
    }
    if (slug.vy > 0) {
      const impact = slug.vy;
      if (level) slug.x = nx;
      // A thrown slug bounces off the ground's own slope, so one coming down on a hillside is sent on down it.
      if (slug.mode === 'air' && slug.blown) {
        const n = fits(t, px(slug.x), px(ny)) ? { nx: 0, ny: -1 } : groundUnder(t, slug);
        reflect(slug, n.nx, n.ny, BOUNCE_ALONG, SLUG_BOUNCE);
        if (slug.vy < -SLUG_HOP) return impact;
      }
      slug.vy = 0;
      settleDown(state, slug);
      return impact;
    }
    if (level) {
      slug.x = nx;
      slug.vy = -Math.trunc((slug.vy * WALL_KEEP) / ONE);
      continue;
    }
    slug.vx = -Math.trunc((slug.vx * WALL_KEEP) / ONE);
    slug.vy = 0;
    break;
  }
  return -1;
}

export function fallDamage(impact: number): number {
  if (impact <= FALL_SAFE) return 0;
  return Math.trunc(((impact - FALL_SAFE + 1) * FALL_COEF + 18 * ONE) / (18 * ONE));
}

function land(state: SlugsState, slug: Slug, impact: number): void {
  // Coming down on a spring pad is no landing: it takes the fall and throws the slug again.
  const pad = springUnder(state, slug);
  if (pad) {
    spring(state, slug, pad);
    return;
  }
  // A thrown slug's landing hurts too, as with the source's v3.8 option: without it a blast that
  // flings a slug across the map costs no more than one that nudges it.
  if (impact > FALL_SAFE && state.opts.falls > 0) {
    const dmg = Math.trunc((fallDamage(impact) * state.opts.falls) / 100);
    state.events.push({ k: 'fall', id: slug.id, dmg });
    hurt(state, slug, dmg);
  }
  if (slug.vy < 0) return;
  // Only a slug thrown by a blast or a blow skids on landing; a jump or a drop stops where it lands.
  // It stays thrown while it slides, so one that skids off a ledge falls without steering.
  // The slide's own stopping speed, so a slow throw skids a few px rather than stopping dead.
  if (slug.blown && (Math.abs(slug.vx) >= SLIDE_STOP || (!holds(dropAt(state.terrain, px(slug.x), px(slug.y) + SLUG_HALF_H)) && !onBarrel(state, slug)))) slug.mode = 'slide';
  else standStill(slug);
}

const SLIDE_STOP = ONE / 2;

/** Longest a slug slides without standing: past this it is rocking in a hollow, not going anywhere. Ours. */
const SLIDE_MOST = 5 * 50;

/** Which way the land under a slug's feet faces. */
const groundUnder = (t: Uint8Array, slug: Slug) => normalAt(t, px(slug.x), px(slug.y) + SLUG_HALF_H);

function standStill(slug: Slug): void {
  slug.vx = 0;
  slug.mode = 'stand';
  slug.blown = false;
}

function stepSlug(state: SlugsState, slug: Slug): void {
  const t = state.terrain;
  if (!slug.alive) return;
  slug.still++;
  if (px(slug.y) + SLUG_HALF_H > state.water) {
    drown(state, slug);
    return;
  }
  if (state.using && slug.id === state.active && (state.using.w === 'blowtorch' || state.using.w === 'drill')) return;
  switch (slug.mode) {
    case 'stand':
      slug.slid = 0;
      if (!grounded(t, px(slug.x), px(slug.y)) && !onBarrel(state, slug)) {
        slug.mode = 'air';
        slug.vx = 0;
        slug.vy = 0;
      }
      return;
    case 'slide': {
      if (++slug.slid > SLIDE_MOST) {
        standStill(slug);
        return;
      }
      const drop = dropAt(t, px(slug.x), px(slug.y) + SLUG_HALF_H);
      const steep = !holds(drop) && !onBarrel(state, slug);
      slug.vx = Math.trunc((slug.vx * FRICTION) / ONE) + (steep ? downhill(state, drop) : 0);
      if (!steep && Math.abs(slug.vx) < SLIDE_STOP) {
        standStill(slug);
        return;
      }
      slug.still = 0;
      const dir = slug.vx > 0 ? 1 : -1;
      const to = slug.x + slug.vx;
      for (let n = Math.abs(px(to) - px(slug.x)); n > 0; n--) {
        if (!stepAlong(state, slug, dir, 1, true)) {
          // A rise steeper than a slide climbs throws it back as a wall does, unless it is nearly stopped.
          if (Math.abs(slug.vx) < ONE) standStill(slug);
          else slug.vx = -Math.trunc((slug.vx * WALL_KEEP) / ONE);
          return;
        }
        if (slug.mode !== 'slide') return;
      }
      slug.x = px(slug.x) * ONE + (to - px(to) * ONE);
      return;
    }
    case 'air': {
      slug.still = 0;
      // Capped both ways: knocks from one cluster or barrel chain add up, and an uncapped throw could outlast the settle.
      slug.vy = Math.max(-SPEED_CAP, Math.min(SPEED_CAP, slug.vy + gravity(state)));
      slug.vx = Math.max(-SPEED_CAP, Math.min(SPEED_CAP, slug.vx));
      const impact = moveSlug(state, slug);
      if (impact >= 0) land(state, slug, impact);
      return;
    }
    case 'chute': {
      slug.still = 0;
      slug.vy = Math.min(CHUTE_FALL, slug.vy + gravity(state));
      const drift = Math.trunc((state.wind * CHUTE_DRIFT * state.opts.windScale) / 100);
      slug.vx += Math.trunc((drift - slug.vx) / 8);
      if (moveSlug(state, slug) >= 0) {
        slug.mode = 'stand';
        slug.vx = 0;
        slug.blown = false;
        state.events.push({ k: 'chute', id: slug.id, open: false });
      }
      return;
    }
    case 'jet': {
      slug.still = 0;
      slug.vy += gravity(state);
      slug.vx = Math.max(-JET_CAP, Math.min(JET_CAP, slug.vx));
      slug.vy = Math.max(-JET_CAP, Math.min(JET_CAP, slug.vy));
      const aloft = fitsAmong(t, barrelsFor(state, slug), px(slug.x), px(slug.y) + 1);
      if (moveSlug(state, slug) >= 0) {
        slug.vx = 0;
        // Coming down onto the land switches the jetpack off, as running out of fuel does; one
        // switched on or pushed sideways along the ground has not come down, and stays on.
        if (aloft) {
          slug.vy = 0;
          slug.mode = 'stand';
          slug.blown = false;
          slug.thrust = 0;
          state.events.push({ k: 'jet', id: slug.id, on: false });
          return;
        }
      }
      if (state.jetFuel <= 0) {
        slug.mode = 'air';
        slug.thrust = 0;
        state.events.push({ k: 'jet', id: slug.id, on: false });
      }
      return;
    }
    case 'rope':
      stepRope(state, slug);
      return;
    case 'zip':
      stepZip(state, slug);
      return;
    case 'climb':
      stepClimb(state, slug);
      return;
  }
}

/** A launch speed off the ground, as this build makes it. */
const buildSpeed = (build: Build, v: number) => Math.trunc((v * BUILD[build].leap) / 100);

/** Push a slug in the air towards `dir`, never past AIR_TOP for its build, and never slowing one already going faster that way. */
function steer(slug: Slug, dir: 1 | -1): void {
  slug.facing = dir;
  const top = buildSpeed(slug.build, AIR_TOP);
  if (dir * slug.vx >= top) return;
  slug.vx = dir * Math.min(top, dir * slug.vx + AIR_PUSH);
}

/** Snap a landed slug down onto the ground under it. */
function settleDown(state: SlugsState, slug: Slug): void {
  const barrels = barrelsFor(state, slug);
  for (let k = 0; k < STEP_PX && fitsAmong(state.terrain, barrels, px(slug.x), px(slug.y) + 1); k++) slug.y = (px(slug.y) + 1) * ONE;
  slug.y = px(slug.y) * ONE;
}

/**
 * Where a slug standing at height `y` stands in column `x`, climbing up to
 * `climb` px or dropping up to STEP_PX: its new height, and whether it walked
 * off a ledge (then the height is where it starts to fall from). Null if blocked.
 */
function footAt(t: Uint8Array, x: number, y: number, climb: number, barrels = NO_BARRELS): { y: number; drop: boolean } | null {
  for (let up = 0; up <= climb; up++) {
    if (!fitsAmong(t, barrels, x, y - up)) continue;
    let ny = y - up;
    let down = 0;
    while (down <= STEP_PX && rowUnderFree(t, x, ny) && !barrels.some((o) => inBarrel(o, x, ny + 1))) {
      ny++;
      down++;
    }
    return down > STEP_PX ? { y: ny - down + STEP_PX, drop: true } : { y: ny, drop: false };
  }
  return null;
}

/**
 * Most a walk climbs over CLIMB_RUN px of ground: the source's 14 px step. Each
 * pixel may still rise STEP_PX, so a ledge is climbed, but a staircase of such
 * rises (a wall at 80°) is not. The run is ours.
 */
const CLIMB_MOST = 14;
const CLIMB_RUN = 4;

/** Whether the ground from column `x` on rises more than CLIMB_MOST within CLIMB_RUN px. */
function tooSteep(t: Uint8Array, x: number, y: number, dir: number, climb: number, first = footAt(t, x, y, climb)): boolean {
  // Only a step that rises can start a climb too steep; the window is checked again
  // from where the rise begins. This keeps flat walking (and the computer's plans) cheap.
  if (!first || first.drop || first.y >= y) return false;
  let at = first.y;
  for (let k = 1; k < CLIMB_RUN; k++) {
    const foot = footAt(t, x + dir * k, at, climb);
    if (!foot || foot.drop) return false;
    at = foot.y;
    if (y - at > CLIMB_MOST) return true;
  }
  return false;
}

/**
 * Move a standing slug one pixel along the ground, climbing or dropping up to
 * `climb` px. False if the way is blocked. Walks (or slides) off a ledge into the air.
 */
function stepAlong(state: SlugsState, slug: Slug, dir: number, climb: number, keepSpeed: boolean): boolean {
  const W = widthOf(state.terrain);
  const t = state.terrain;
  const x = px(slug.x) + dir;
  const y = px(slug.y);
  if (x < -40 || x > W + 40) return false;
  const barrels = barrelsFor(state, slug);
  const foot = footAt(t, x, y, climb, barrels);
  // The slope is measured on the land alone. With no barrel about, the foot just found is the land's.
  if (!foot || tooSteep(t, x, y, dir, climb, barrels === NO_BARRELS ? foot : undefined)) return false;
  slug.x = x * ONE + (slug.x - px(slug.x) * ONE);
  slug.y = foot.y * ONE;
  if (foot.drop) {
    slug.mode = 'air';
    if (!keepSpeed) slug.vx = dir * Math.trunc(ONE / 2);
    slug.vy = 0;
  }
  return true;
}

// --- The rope ---

function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

/** First land pixel on the line from (x0, y0) to (x1, y1), skipping `skip` px at each end; the free pixel before it. */
function firstBlock(t: Uint8Array, x0: number, y0: number, x1: number, y1: number, skip: number): Spot | null {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let k = skip; k <= n - skip; k++) {
    const x = x0 + Math.trunc(((x1 - x0) * k) / n);
    const y = y0 + Math.trunc(((y1 - y0) * k) / n);
    if (solidAt(t, x, y)) {
      return { x: x0 + Math.trunc(((x1 - x0) * (k - 1)) / n), y: y0 + Math.trunc(((y1 - y0) * (k - 1)) / n) };
    }
  }
  return null;
}

/** Throw the rope along the aim (never below level); it catches the first land within reach. */
function fireRope(state: SlugsState, slug: Slug): void {
  const aim = Math.max(0, slug.aim);
  const sx = px(slug.x);
  const sy = px(slug.y) - 2;
  const ex = sx + Math.trunc((slug.facing * cosDeg(aim) * ROPE_MAX) / ONE);
  const ey = sy - Math.trunc((sinDeg(aim) * ROPE_MAX) / ONE);
  const at = firstBlock(state.terrain, sx, sy, ex, ey, 6);
  if (!at) {
    state.ropeShots--;
    state.events.push({ k: 'rope', x: ex, y: ey, hit: false });
    return;
  }
  const u = unitTo(at.x, at.y, sx, sy);
  state.rope = { pts: [{ x: at.x, y: at.y, side: 0 }], len: Math.max(ROPE_MIN, u.d) * ONE };
  state.ropeShots--;
  if (slug.mode === 'jet') state.events.push({ k: 'jet', id: slug.id, on: false });
  slug.mode = 'rope';
  slug.blown = false;
  slug.walk = 0;
  state.events.push({ k: 'rope', x: at.x, y: at.y, hit: true });
}

function letGo(state: SlugsState, slug: Slug): void {
  state.rope = null;
  slug.mode = 'air';
  slug.blown = false;
  state.events.push({ k: 'unrope', id: slug.id });
}

/** How far a slug hangs from a rope point, and the way to it (times 1024). */
function fromPoint(slug: Slug, at: Spot): { ux: number; uy: number; dist: number } {
  const dx = slug.x - at.x * ONE;
  const dy = slug.y - at.y * ONE;
  const dist = isqrt(Math.trunc(dx / 64) ** 2 + Math.trunc(dy / 64) ** 2) * 64;
  if (dist === 0) return { ux: 0, uy: 0, dist };
  return { ux: Math.trunc((dx * 1024) / dist), uy: Math.trunc((dy * 1024) / dist), dist };
}

/**
 * Reel the rope to `len`. A taut rope keeps the slug's turning momentum about its point, so
 * reeling in swings it faster and paying out slows it: speed across the rope times length holds.
 */
function reel(slug: Slug, rope: Rope, len: number): void {
  const { ux, uy, dist } = fromPoint(slug, rope.pts[rope.pts.length - 1]);
  if (dist > 0 && dist >= rope.len - ONE) {
    const out = Math.trunc((slug.vx * ux + slug.vy * uy) / 1024);
    const ox = Math.trunc((out * ux) / 1024);
    const oy = Math.trunc((out * uy) / 1024);
    slug.vx = ox + Math.trunc(((slug.vx - ox) * rope.len) / len);
    slug.vy = oy + Math.trunc(((slug.vy - oy) * rope.len) / len);
  }
  rope.len = len;
}

/** Length of rope already wound round corners, in px. */
function ropeWound(rope: Rope): number {
  let sum = 0;
  for (let i = 1; i < rope.pts.length; i++) sum += unitTo(rope.pts[i - 1].x, rope.pts[i - 1].y, rope.pts[i].x, rope.pts[i].y).d;
  return sum;
}

/**
 * Swing: gravity and the player's push, then the slug is held within the free
 * length of the last point, losing any speed outward. The rope wraps round
 * land it swings across and unwraps when the slug swings back past the corner.
 */
function stepRope(state: SlugsState, slug: Slug): void {
  const rope = state.rope as Rope;
  const t = state.terrain;
  slug.still = 0;
  const holdsOn = (at: Spot) => !boxFree(t, at.x, at.y, 3, 3);
  if (!holdsOn(rope.pts[0])) {
    letGo(state, slug);
    return;
  }
  // A corner blown away no longer bends it, so the rope past it runs straight from the one before.
  while (rope.pts.length > 1 && !holdsOn(rope.pts[rope.pts.length - 1])) {
    const off = rope.pts.pop() as Rope['pts'][number];
    const prev = rope.pts[rope.pts.length - 1];
    rope.len += unitTo(prev.x, prev.y, off.x, off.y).d * ONE;
  }
  slug.vy += gravity(state);
  const speed = isqrt(Math.trunc(slug.vx / 16) ** 2 + Math.trunc(slug.vy / 16) ** 2) * 16;
  if (speed > ROPE_CAP) {
    slug.vx = Math.trunc((slug.vx * (ROPE_CAP / 256)) / (speed / 256));
    slug.vy = Math.trunc((slug.vy * (ROPE_CAP / 256)) / (speed / 256));
  }
  moveSlug(state, slug);
  let last = rope.pts[rope.pts.length - 1];
  const { ux, uy, dist } = fromPoint(slug, last);
  if (dist > rope.len && dist > 0) {
    const tx = last.x * ONE + Math.trunc((ux * rope.len) / 1024);
    const ty = last.y * ONE + Math.trunc((uy * rope.len) / 1024);
    if (fits(t, px(tx), px(ty))) {
      slug.x = tx;
      slug.y = ty;
    }
    const out = Math.trunc((slug.vx * ux + slug.vy * uy) / 1024);
    if (out > 0) {
      slug.vx -= Math.trunc((out * ux) / 1024);
      slug.vy -= Math.trunc((out * uy) / 1024);
    }
  }
  const sx = px(slug.x);
  const sy = px(slug.y);
  if (rope.pts.length >= 2) {
    const prev = rope.pts[rope.pts.length - 2];
    const turn = cross(last.x - prev.x, last.y - prev.y, sx - last.x, sy - last.y);
    if (turn * last.side < 0) {
      rope.pts.pop();
      rope.len += unitTo(prev.x, prev.y, last.x, last.y).d * ONE;
      last = prev;
    }
  }
  const hit = firstBlock(t, last.x, last.y, sx, sy, 2);
  if (hit) {
    const corner = offRock(t, hit);
    const wound = unitTo(last.x, last.y, corner.x, corner.y).d;
    const side = Math.sign(cross(corner.x - last.x, corner.y - last.y, sx - corner.x, sy - corner.y));
    if (side !== 0 && wound >= ROPE_BEND_MIN) {
      rope.pts.push({ x: corner.x, y: corner.y, side });
      rope.len = Math.max(ROPE_MIN * ONE, rope.len - wound * ONE);
    }
  }
}

/**
 * A bend point stood off the rock by up to 2 px, so the rope from it does not
 * graze the same rock next tick and wrap again a pixel further along.
 */
function offRock(t: Uint8Array, at: Spot): Spot {
  const n = normalAt(t, at.x, at.y);
  const u = unitTo(0, 0, n.nx, n.ny);
  for (let d = 2; d > 0; d--) {
    const x = at.x + Math.round((u.ux * d) / ONE);
    const y = at.y + Math.round((u.uy * d) / ONE);
    if (!solidAt(t, x, y)) return { x, y };
  }
  return at;
}

// --- Zip lines ---
//
// Ours; the source has none. When the map is made, up to ZIP_MOST cables are strung between
// two posts across a gap: a cavern, a chasm or open water. The active slug walking past a post
// towards its cable, or jumping or falling into the cable, hangs from it on a pulley and runs
// along it. The cable sags, so a rider speeds into the dip and slows climbing out; left and right
// pull it along hand over hand, and up and down aim. Jump, or fire with a weapon that cannot be
// used from the air, lets go. A blast across the cable cuts it, and a post whose ground goes falls.

/** Cables strung on one map, at most. */
const ZIP_MOST = 2;
/** Across, in px, a cable may span. */
const ZIP_SPAN_MIN = 120;
const ZIP_SPAN_MAX = 560;
/** Height of a post's top above its foot, px. */
export const ZIP_POST = 24;
/** The rider's centre below the cable: at a post it hangs 4 px higher than it stands there, clear of the lip. */
export const ZIP_HANG = 12;
/** The cable sags a px for every this many px of span, at its middle. */
const ZIP_SAG_PER = 25;
/** The steepest a cable runs, as dx per px of rise (4: about 14°). With its sag, a rider can still pull itself up the steepest part. */
const ZIP_TILT = 4;
/** Ground this far below a rider's feet, or none, is a gap; most of a cable's span must cross one. */
const ZIP_GAP = 48;
/** Fastest along the cable, and fastest hand over hand. */
const ZIP_TOP = 7 * ONE;
const ZIP_CRAWL = Math.trunc(1.5 * ONE);
/** Pull hand over hand, per tick: more than gravity along the steepest part, so a rider never sticks. */
const ZIP_PULL = Math.trunc(GRAVITY * 0.6);
/** The pulley loses this part of its speed a tick, as 1/n. */
const ZIP_DRAG = 160;
/** Ticks after letting go of a cable before the same one catches its slug again, so a drop is a drop. */
const ZIP_REGRAB = 50;
/** Cable points tested against a blast. */
const ZIP_SAMPLES = 24;

/** A cable between two posts, in px. `a` is the left post's top, `b` the right one's. */
export interface Zip {
  id: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** How far the cable hangs below the straight line at its middle, px. */
  sag: number;
  /** Where a blast cut it, 0..ONE along from `a`; -1 while whole. */
  cut: number;
  /** Posts that have fallen: 1 the left, 2 the right, 3 both. */
  down: number;
  /** Tick its rider last let go or got off. */
  left: number;
}

/** A slug hanging from a cable: `s` is how far along from `a`, fixed point px, and `v` its speed along. */
export interface Ride {
  zip: number;
  slug: number;
  s: number;
  v: number;
}

export const zipWhole = (z: Zip) => z.cut < 0 && z.down === 0;
export const zipLength = (z: Zip) => isqrt((z.bx - z.ax) ** 2 + (z.by - z.ay) ** 2);

/** The cable's point `u` of the way from `a` to `b` (0..ONE), fixed point. The sag is a parabola. */
export function zipPoint(z: Zip, u: number): { x: number; y: number } {
  return {
    x: z.ax * ONE + (z.bx - z.ax) * u,
    y: z.ay * ONE + (z.by - z.ay) * u + Math.trunc((4 * z.sag * u * (ONE - u)) / ONE),
  };
}

/** The sine of the cable's slope at `u`, times ONE: positive where it runs downhill towards `b`. */
function zipSine(z: Zip, u: number): number {
  const tan = Math.trunc(((z.by - z.ay) * ONE + 4 * z.sag * (ONE - 2 * u)) / (z.bx - z.ax));
  return Math.trunc((tan * ONE) / isqrt(ONE * ONE + tan * tan));
}

/** Rock under the foot of a post standing on (x, foot). */
function zipFooted(t: Uint8Array, x: number, foot: number): boolean {
  for (let dx = -2; dx <= 2; dx++) for (let dy = 0; dy < 4; dy++) if (solidAt(t, x + dx, foot + dy)) return true;
  return false;
}

/** A post's place: a standing spot with its ground ending a few px further towards `dir` above a drop. */
function zipEdge(t: Uint8Array, s: Spot, dir: 1 | -1): boolean {
  const foot = s.y + SLUG_HALF_H;
  for (let k = 8; k <= 20; k++) {
    const x = s.x + dir * k;
    let empty = true;
    for (let y = foot - 6; y <= foot + ZIP_GAP && empty; y++) empty = !solidAt(t, x, y);
    if (empty) return true;
  }
  return false;
}

/** Whether a rider has room the whole way along, and the cable and pulley are clear of the land. */
function zipClear(t: Uint8Array, z: Zip, water: number): boolean {
  const len = zipLength(z);
  for (let d = 2; d <= len - 2; d += 2) {
    const p = zipPoint(z, Math.trunc((d * ONE) / len));
    const x = px(p.x);
    const y = px(p.y);
    if (y + ZIP_HANG + SLUG_HALF_H >= water - 8) return false;
    for (let k = -3; k <= 1; k++) if (solidAt(t, x, y + k)) return false;
    if (!boxFree(t, x, y + ZIP_HANG, SLUG_HALF_W, SLUG_HALF_H)) return false;
  }
  return true;
}

/** Of the samples across a cable's span, how many (of 100) have no ground within ZIP_GAP below a rider's feet. */
function zipGapShare(t: Uint8Array, z: Zip): number {
  let gaps = 0;
  let n = 0;
  for (let x = z.ax + 16; x <= z.bx - 16; x += 8) {
    const p = zipPoint(z, Math.trunc(((x - z.ax) * ONE) / (z.bx - z.ax)));
    const feet = px(p.y) + ZIP_HANG + SLUG_HALF_H;
    let empty = true;
    for (let y = feet; y < feet + ZIP_GAP && empty; y++) empty = !solidAt(t, x, y);
    if (empty) gaps++;
    n++;
  }
  return n === 0 ? 0 : Math.trunc((gaps * 100) / n);
}

/**
 * The cables for a land: pairs of posts facing each other across a gap, longer and more of a gap
 * first, with a hash of the seed breaking near ties so each seed of a map strings its own. Built
 * from the terrain and seed alone, so every client strings the same ones without drawing on the
 * state's generator.
 */
export function stringZips(t: Uint8Array, water: number, seed: number): Zip[] {
  // No post on a bridge: its planks are not ground to plant one in.
  const spots = standingSpots(t, water).filter((s) => !woodUnder(t, s));
  const lefts = spots.filter((s) => zipEdge(t, s, 1));
  const rights = spots.filter((s) => zipEdge(t, s, -1));
  const tries: { z: Zip; score: number }[] = [];
  for (const a of lefts) {
    for (const b of rights) {
      const dx = b.x - a.x;
      if (dx < ZIP_SPAN_MIN || dx > ZIP_SPAN_MAX || Math.abs(b.y - a.y) * ZIP_TILT > dx) continue;
      const z: Zip = {
        id: 0, ax: a.x, ay: a.y - ZIP_HANG - 4, bx: b.x, by: b.y - ZIP_HANG - 4,
        sag: Math.trunc(dx / ZIP_SAG_PER), cut: -1, down: 0, left: -ZIP_REGRAB,
      };
      if (z.ay < 4 || z.by < 4) continue;
      const gap = zipGapShare(t, z);
      if (gap < 60) continue;
      tries.push({ z, score: gap * 4 + dx - Math.abs(b.y - a.y) * 2 + (hash2(a.x, b.x, seed) % 120) });
    }
  }
  tries.sort((p, q) => q.score - p.score || p.z.ax - q.z.ax || p.z.bx - q.z.bx || p.z.ay - q.z.ay);
  const chosen: Zip[] = [];
  const near = (x0: number, y0: number, x1: number, y1: number) => Math.abs(x0 - x1) < 48 && Math.abs(y0 - y1) < 48;
  for (let i = 0; i < tries.length && i < 400 && chosen.length < ZIP_MOST; i++) {
    const z = tries[i].z;
    const crowded = chosen.some(
      (c) =>
        near(z.ax, z.ay, c.ax, c.ay) || near(z.ax, z.ay, c.bx, c.by) || near(z.bx, z.by, c.ax, c.ay) || near(z.bx, z.by, c.bx, c.by) ||
        (z.ax < c.bx && c.ax < z.bx && Math.abs(z.ay + z.by - c.ay - c.by) < 120)
    );
    if (crowded || !zipClear(t, z, water)) continue;
    z.id = chosen.length;
    chosen.push(z);
  }
  return chosen;
}

/** Hang the active slug from cable `z`, `s` px along from `a`, moving `v` along it; not where it has no room. */
function catchZip(state: SlugsState, slug: Slug, z: Zip, s: number, v: number): boolean {
  state.ride = { zip: z.id, slug: slug.id, s, v };
  if (!placeOnZip(state, slug)) {
    state.ride = null;
    return false;
  }
  slug.mode = 'zip';
  slug.blown = false;
  slug.walk = 0;
  slug.still = 0;
  state.events.push({ k: 'zip', id: slug.id, line: z.id, on: true });
  return true;
}

/** Put the rider where its pulley is on the cable, and its speed to that step's, for drawing and for letting go. */
function placeOnZip(state: SlugsState, slug: Slug): boolean {
  const ride = state.ride as Ride;
  const z = state.zips[ride.zip];
  const p = zipPoint(z, Math.trunc(ride.s / zipLength(z)));
  const y = p.y + ZIP_HANG * ONE;
  if (!fits(state.terrain, px(p.x), px(y))) return false;
  slug.vx = p.x - slug.x;
  slug.vy = y - slug.y;
  slug.x = p.x;
  slug.y = y;
  return true;
}

/** Off the cable, dropping with the speed it had, or from rest at the post it came to (`stop`). */
function leaveZip(state: SlugsState, slug: Slug, stop: boolean): void {
  const ride = state.ride as Ride;
  state.zips[ride.zip].left = state.tick;
  state.ride = null;
  slug.blown = false;
  if (stop) {
    slug.vx = 0;
    slug.vy = 0;
  }
  // From the 4 px it hangs above where it stands, it drops onto the post's ground.
  slug.mode = 'air';
  state.events.push({ k: 'zip', id: slug.id, line: ride.zip, on: false });
}

/** The pull a rider gives hand over hand, towards `dir`, up to ZIP_CRAWL. */
function pullZip(ride: Ride, dir: number): void {
  if (dir * ride.v >= ZIP_CRAWL) return;
  ride.v = dir > 0 ? Math.min(ZIP_CRAWL, ride.v + ZIP_PULL) : Math.max(-ZIP_CRAWL, ride.v - ZIP_PULL);
}

function stepZip(state: SlugsState, slug: Slug): void {
  const ride = state.ride;
  if (!ride || ride.slug !== slug.id) {
    slug.mode = 'air';
    return;
  }
  const z = state.zips[ride.zip];
  const len = zipLength(z);
  slug.still = 0;
  // With nobody at the keys (the turn is over), it pulls itself to the nearer post.
  if (state.phase !== 'turn' && state.phase !== 'retreat') pullZip(ride, ride.s * 2 < len * ONE ? -1 : 1);
  ride.v += Math.trunc((gravity(state) * zipSine(z, Math.trunc(ride.s / len))) / ONE);
  ride.v -= Math.trunc(ride.v / ZIP_DRAG);
  ride.v = Math.max(-ZIP_TOP, Math.min(ZIP_TOP, ride.v));
  if (Math.abs(ride.v) >= ONE / 4) slug.facing = ride.v > 0 ? 1 : -1;
  ride.s += ride.v;
  if (ride.s <= 0 || ride.s >= len * ONE) {
    ride.s = ride.s <= 0 ? 0 : len * ONE;
    placeOnZip(state, slug);
    leaveZip(state, slug, true);
    return;
  }
  // Land in the way (a girder laid across the cable): it lets go where it is.
  if (!placeOnZip(state, slug)) leaveZip(state, slug, false);
}

/** A blast cuts any cable it reaches, and blows away any post it reaches. */
function cutZips(state: SlugsState, x: number, y: number, r: number): void {
  for (const z of state.zips) {
    if (!zipWhole(z)) continue;
    let best = -1;
    let bestD = r + 1;
    for (let i = 1; i < ZIP_SAMPLES; i++) {
      const u = Math.trunc((i * ONE) / ZIP_SAMPLES);
      const p = zipPoint(z, u);
      const d = isqrt((px(p.x) - x) ** 2 + (px(p.y) - y) ** 2);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    if (distToBox(z.ax, z.ay + ZIP_POST / 2, 1, ZIP_POST / 2, x, y) <= r) z.down |= 1;
    if (distToBox(z.bx, z.by + ZIP_POST / 2, 1, ZIP_POST / 2, x, y) <= r) z.down |= 2;
    if (best >= 0 && z.down === 0) z.cut = best;
    if (zipWhole(z)) continue;
    const at = z.down === 0 ? zipPoint(z, z.cut) : null;
    state.events.push({ k: 'zipcut', line: z.id, x: at ? px(at.x) : z.down & 1 ? z.ax : z.bx, y: at ? px(at.y) : z.down & 1 ? z.ay : z.by });
    if (state.ride && state.ride.zip === z.id) leaveZip(state, state.slugs[state.ride.slug], false);
  }
}

/**
 * Once a tick, after the slugs move: posts whose ground has gone fall; a rider something else
 * took off its cable (a blast, the water) is let go of; and the active slug catches a cable it
 * walks onto from a post or jumps or falls into.
 */
function zipTick(state: SlugsState): void {
  const t = state.terrain;
  for (const z of state.zips) {
    if (!zipWhole(z)) continue;
    if (!zipFooted(t, z.ax, z.ay + ZIP_POST)) z.down |= 1;
    if (!zipFooted(t, z.bx, z.by + ZIP_POST)) z.down |= 2;
    if (zipWhole(z)) continue;
    state.events.push({ k: 'zipcut', line: z.id, x: z.down & 1 ? z.ax : z.bx, y: z.down & 1 ? z.ay : z.by });
    if (state.ride && state.ride.zip === z.id) leaveZip(state, state.slugs[state.ride.slug], false);
  }
  if (state.ride && state.slugs[state.ride.slug].mode !== 'zip') {
    state.zips[state.ride.zip].left = state.tick;
    state.ride = null;
  }
  if (state.ride || (state.phase !== 'turn' && state.phase !== 'retreat')) return;
  const slug = state.slugs[state.active];
  if (!slug || !slug.alive || slug.blown) return;
  const sx = px(slug.x);
  const sy = px(slug.y);
  for (const z of state.zips) {
    if (!zipWhole(z) || state.tick - z.left < ZIP_REGRAB) continue;
    const len = zipLength(z);
    if (slug.mode === 'stand' && slug.walk > 0) {
      // Walking past a post towards its cable.
      const atA = slug.facing === 1 && Math.abs(sx - z.ax) <= 2 && Math.abs(sy - (z.ay + ZIP_HANG + 4)) <= STEP_PX;
      const atB = slug.facing === -1 && Math.abs(sx - z.bx) <= 2 && Math.abs(sy - (z.by + ZIP_HANG + 4)) <= STEP_PX;
      if (atA && catchZip(state, slug, z, 2 * ONE, ONE / 2)) return;
      if (atB && catchZip(state, slug, z, (len - 2) * ONE, -ONE / 2)) return;
    } else if (slug.mode === 'air') {
      // Its pulley point (above its head) crossed the cable since the last tick.
      const dx = z.bx - z.ax;
      const x1 = slug.x;
      const x0 = slug.x - slug.vx;
      const lo = (z.ax + 8) * ONE;
      const hi = (z.bx - 8) * ONE;
      if (x1 < lo || x1 > hi || x0 < lo || x0 > hi) continue;
      const u1 = Math.trunc((x1 - z.ax * ONE) / dx);
      const u0 = Math.trunc((x0 - z.ax * ONE) / dx);
      const above1 = slug.y - ZIP_HANG * ONE - zipPoint(z, u1).y;
      const above0 = slug.y - slug.vy - ZIP_HANG * ONE - zipPoint(z, u0).y;
      if (above1 !== 0 && Math.sign(above1) === Math.sign(above0)) continue;
      // Its speed along the cable is kept, less a fifth for the catch.
      const sine = zipSine(z, u1);
      const cosine = isqrt(ONE * ONE - sine * sine);
      const along = Math.trunc((slug.vx * cosine + slug.vy * sine) / ONE);
      if (catchZip(state, slug, z, u1 * len, Math.trunc((along * 4) / 5))) return;
    }
  }
}

// --- Fixtures ---
//
// Ours; the source has none. With the Fixtures option on, the land is dressed when it is made: plank
// bridges across gaps and jetties off ledges, laid into the land itself as WOOD; cords, which are ropes
// hung from ledges to climb (named apart from the rope a slug fires); and spring pads lying on the
// ground. All are found from the land and a hash of the seed, never the state's generator, so every
// client dresses the same land the same way and a match without fixtures draws the numbers it always did.

/** Terrain value for a bridge's planks: solid, and broken by a blast as soil is. */
export const WOOD = 4;

/** Bridges (jetties among them), cords and spring pads on a regular field at each setting; other widths get them in proportion. Ours. */
const FIXTURE_MOST = { some: { bridges: 2, cords: 3, springs: 2 }, lots: { bridges: 4, cords: 6, springs: 5 } } as const;
const fixtureCount = (n: number, W: number) => Math.max(1, Math.trunc((n * W + FIELD_W.regular / 2) / FIELD_W.regular));
/** Mixed into the seed for the fixtures' own hashes, so they do not follow the zip lines' choices. */
const FIXTURE_SALT = 0x51ed27;

/** Clear air a ledge needs above it to be walked: a slug's height and a little. */
const LIP_HEAD = 22;
/** Nothing this far below a ledge's top, in the columns just past it, makes its end a drop. */
const LIP_DROP = 28;

/** The end of a ledge: the last column of ground a slug can walk before a drop towards `dir`. `y` is the ground's top row there. */
interface Lip {
  x: number;
  y: number;
  dir: 1 | -1;
}

function findLips(t: Uint8Array, water: number): Lip[] {
  const W = widthOf(t);
  const lips: Lip[] = [];
  const open = (x: number, y0: number, y1: number) => {
    for (let y = y0; y <= y1; y++) if (solidAt(t, x, y)) return false;
    return true;
  };
  for (let x = 16; x < W - 16; x++) {
    for (let y = LIP_HEAD + 8; y < water - 24; y++) {
      if (t[y * W + x] === 0 || t[(y - 1) * W + x] !== 0 || !open(x, y - LIP_HEAD, y - 2)) continue;
      for (const dir of [1, -1] as const) {
        let drop = true;
        for (let k = 1; k <= 3 && drop; k++) drop = open(x + dir * k, y - LIP_HEAD, y + LIP_DROP);
        // Ground behind it at about its own height, or it is a spike and no ledge.
        if (drop && solidAt(t, x - dir * 6, y + 3) && open(x - dir * 6, y - LIP_HEAD, y - 4)) lips.push({ x, y, dir });
      }
    }
  }
  return lips;
}

/** Whether a slug standing at `s` has a bridge's planks under its feet. */
function woodUnder(t: Uint8Array, s: Spot): boolean {
  const W = widthOf(t);
  for (let dx = -SLUG_HALF_W; dx <= SLUG_HALF_W; dx++) {
    for (let dy = 0; dy <= STEP_PX; dy++) if (t[(s.y + SLUG_HALF_H + dy) * W + s.x + dx] === WOOD) return true;
  }
  return false;
}

/** Whether a mine or barrel set down at `s` would lie on a bridge or at the foot of a cord. */
const onFixture = (state: SlugsState, s: Spot) =>
  woodUnder(state.terrain, s) || state.cords.some((c) => Math.abs(s.x - c.x) < 24 && s.y > c.y - 30 && s.y < c.y + c.len + 30);

/**
 * Whether a slug walks the ground from column `xa` to `xb`, starting with its feet at about row `foot`,
 * step by step as stepAlong moves it, with no wall and no drop on the way.
 */
function walksAlong(t: Uint8Array, xa: number, xb: number, foot: number): boolean {
  const dir = xb > xa ? 1 : -1;
  const first = footAt(t, xa, foot - SLUG_HALF_H, STEP_PX);
  if (!first || first.drop) return false;
  let y = first.y;
  for (let x = xa + dir; x !== xb + dir; x += dir) {
    const at = footAt(t, x, y, STEP_PX);
    if (!at || at.drop || tooSteep(t, x, y, dir, STEP_PX)) return false;
    y = at.y;
  }
  return true;
}

// Bridges and jetties

/** Across, in px, a bridge may span. */
const BRIDGE_MIN = 60;
const BRIDGE_MAX = 280;
/** A jetty's shortest, px; a hash of the seed adds up to three planks. */
const JETTY_MIN = 40;
/** A plank's width along the deck, px: the drawing's, and the step a jetty's length is counted in. */
export const BRIDGE_PLANK = 8;
/** The deck's thickness, px, and how far an end is let into its ledge. */
export const BRIDGE_THICK = 6;
const BRIDGE_TUCK = 4;
/** The steepest a deck runs from end to end, as px across per px of rise. With its sag it is still ground that holds (HOLD_SLOPE). */
const BRIDGE_TILT = 6;
/** The deck sags a px for every this many px of span, at its middle. */
const BRIDGE_SAG_PER = 16;
/** Air this deep under a deck is a gap worth bridging; most of a span must cross one. */
const BRIDGE_GAP = 40;
/** Decks nearer than this, across and (their ends' heights summed) up and down, crowd each other. */
const BRIDGE_APART = 48;

/** Planks laid into the land. Never changed in play: the land's WOOD is what a blast breaks. */
export interface Bridge {
  id: number;
  /** A 'bridge' joins two ledges, (x0, y0) the left one's lip. A 'jetty' leaves the land at (x0, y0) and ends in the air at (x1, y1). */
  kind: 'bridge' | 'jetty';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** How far the deck hangs below the straight line at its middle, px. */
  sag: number;
}

/** The top row of a deck in column `x`, between its ends. The sag is a parabola. */
export function bridgeY(b: Bridge, x: number): number {
  const span = b.x1 - b.x0;
  return b.y0 + Math.trunc(((b.y1 - b.y0) * (x - b.x0)) / span) + Math.trunc((4 * b.sag * (x - b.x0) * (b.x1 - x)) / (span * span));
}

/**
 * Of the samples along a deck, how many (of 100) have air BRIDGE_GAP deep beneath them; -1 if the
 * deck, or the room a slug needs to walk it, meets the land or comes too near the water.
 */
function deckGap(t: Uint8Array, b: Bridge, water: number): number {
  const dir = b.x1 > b.x0 ? 1 : -1;
  // A jetty's free end needs air past it too, or it is only a step onto the next ledge.
  const past = b.kind === 'jetty' ? 12 : -1;
  let gaps = 0;
  let n = 0;
  for (let k = 1; k <= Math.abs(b.x1 - b.x0) + past; k++) {
    const x = b.x0 + dir * k;
    const y = bridgeY(b, dir > 0 ? Math.min(x, b.x1) : Math.max(x, b.x1));
    if (y + BRIDGE_THICK >= water - 10) return -1;
    for (let r = y - LIP_HEAD; r <= y + BRIDGE_THICK; r++) if (solidAt(t, x, r)) return -1;
    if (k % 4 !== 0) continue;
    n++;
    let empty = true;
    for (let r = y + BRIDGE_THICK + 1; r <= y + BRIDGE_THICK + BRIDGE_GAP && empty; r++) empty = !solidAt(t, x, r);
    if (empty) gaps++;
  }
  return n === 0 ? 0 : Math.trunc((gaps * 100) / n);
}

/** Lay a deck into the air of the land, an end on land let BRIDGE_TUCK into it. Returns the cells it took, to lift it again. */
function layDeck(t: Uint8Array, b: Bridge): number[] {
  const W = widthOf(t);
  const lo = Math.min(b.x0, b.x1);
  const hi = Math.max(b.x0, b.x1);
  const landed = (x: number) => b.kind === 'bridge' || x === b.x0;
  const cells: number[] = [];
  for (let x = lo - (landed(lo) ? BRIDGE_TUCK : 0); x <= hi + (landed(hi) ? BRIDGE_TUCK : 0); x++) {
    const y = bridgeY(b, Math.max(lo, Math.min(hi, x)));
    for (let dy = 0; dy < BRIDGE_THICK; dy++) {
      const i = (y + dy) * W + x;
      if (t[i] !== 0) continue;
      t[i] = WOOD;
      cells.push(i);
    }
  }
  return cells;
}

/** Whether a slug walks a deck from the ground at its landed end, or ends, to the other and back. */
function deckWalks(t: Uint8Array, b: Bridge): boolean {
  const dir = b.x1 > b.x0 ? 1 : -1;
  const from = b.x0 - dir * 10;
  // A jetty is walked to where a slug still has its whole foot on the planks.
  const to = b.kind === 'bridge' ? b.x1 + dir * 10 : b.x1 - dir * (SLUG_HALF_W + 1);
  return walksAlong(t, from, to, b.y0) && walksAlong(t, to, from, b.y1);
}

/**
 * Lay up to `most` decks into the land and say where. Bridges first: pairs of lips facing each other
 * across a gap, at heights a deck can join, the longer and the more of a gap the better, a hash of the
 * seed breaking near ties so each seed of a map bridges its own. Where the land has fewer gaps than
 * that, jetties off the lips with the deepest drops make up the number. Each is kept only if a slug
 * walks it end to end.
 */
export function layBridges(t: Uint8Array, water: number, seed: number, most: number): Bridge[] {
  const W = widthOf(t);
  const lips = findLips(t, water);
  const salt = seed ^ FIXTURE_SALT;
  const tries: { b: Bridge; score: number }[] = [];
  for (const a of lips) {
    if (a.dir !== 1) continue;
    for (const z of lips) {
      const span = z.x - a.x;
      if (z.dir !== -1 || span < BRIDGE_MIN || span > BRIDGE_MAX || Math.abs(z.y - a.y) * BRIDGE_TILT > span) continue;
      const b: Bridge = { id: 0, kind: 'bridge', x0: a.x, y0: a.y, x1: z.x, y1: z.y, sag: Math.max(2, Math.trunc(span / BRIDGE_SAG_PER)) };
      const gap = deckGap(t, b, water);
      if (gap >= 70) tries.push({ b, score: 1000 + gap * 2 + span + (hash2(a.x, z.x, salt) % 160) });
    }
  }
  for (const lip of lips) {
    const len = JETTY_MIN + BRIDGE_PLANK * (hash2(lip.x, lip.y, salt) % 4);
    const b: Bridge = { id: 0, kind: 'jetty', x0: lip.x, y0: lip.y, x1: lip.x + lip.dir * len, y1: lip.y, sag: 0 };
    if (b.x1 < 24 || b.x1 >= W - 24 || deckGap(t, b, water) < 100) continue;
    let depth = 0;
    while (depth < 200 && lip.y + depth < water && !solidAt(t, b.x1, lip.y + BRIDGE_THICK + depth)) depth++;
    // Under every bridge's score, so a jetty only makes up the number.
    tries.push({ b, score: depth + (hash2(lip.y, lip.x, salt) % 100) });
  }
  tries.sort((p, q) => q.score - p.score || p.b.x0 - q.b.x0 || p.b.x1 - q.b.x1 || p.b.y0 - q.b.y0);
  const chosen: Bridge[] = [];
  for (let i = 0; i < tries.length && i < 600 && chosen.length < most; i++) {
    const b = tries[i].b;
    const lo = Math.min(b.x0, b.x1);
    const hi = Math.max(b.x0, b.x1);
    const crowded = chosen.some(
      (c) => lo < Math.max(c.x0, c.x1) + BRIDGE_APART && Math.min(c.x0, c.x1) < hi + BRIDGE_APART && Math.abs(b.y0 + b.y1 - c.y0 - c.y1) < 4 * BRIDGE_APART
    );
    // Tested again here: a deck laid since may now stand in this one's way.
    if (crowded || deckGap(t, b, water) < 0) continue;
    const cells = layDeck(t, b);
    if (!deckWalks(t, b)) {
      for (const c of cells) t[c] = 0;
      continue;
    }
    b.id = chosen.length;
    chosen.push(b);
  }
  return chosen;
}

/** Dress a land just built with its bridges, before anyone is seated on it. */
function dressLand(state: SlugsState, seed: number): void {
  if (state.opts.fixtures === 'none') return;
  const W = widthOf(state.terrain);
  state.bridges = layBridges(state.terrain, state.water, seed, fixtureCount(FIXTURE_MOST[state.opts.fixtures].bridges, W));
}

// Cords
//
// A cord hangs from a peg at a ledge's lip down to just above the ground below. The active slug
// walking into it, or jumping or falling into it, takes hold. Up and down climb; up at the top pulls
// it onto the ledge, down at the bottom lets go. A fresh press of left or right, or a jump, lets go
// with a hop that way. Held fine, the keys handle its weapon instead: up and down aim, left and right
// turn. A blast across the cord cuts it there, and one that takes the ledge's lip drops it whole.

/** The peg's tip above its ledge's top, and the cord's column out from the lip, px. */
export const CORD_TIE = 20;
export const CORD_OUT = 6;
/** The highest a climber's centre comes, px below the tie: its feet 2 px above the ledge it steps onto. */
const CORD_TOP = CORD_TIE - SLUG_HALF_H - 2;
/** The cord ends this far above the ground, and a climber's centre stays this far above its end: together, where it stands. */
const CORD_END = 4;
/** From the ledge's top to the ground below, px, a cord may drop. */
const CORD_DROP_MIN = 50;
const CORD_DROP_MAX = 300;
/** Cut shorter than this there is nothing left to hold, and the stub goes too. */
const CORD_SHORT = 28;
/** Hand over hand up, a tick, for a regular slug; twice that sliding down. */
const CORD_CLIMB = ONE;
/** Letting go sideways: about 30 px across, rising 13. */
const CORD_HOP = { vx: Math.trunc(1.5 * ONE), vy: -Math.trunc(2.5 * ONE) };
/** Ticks after letting go of a cord before it catches the same slug out of the air again, so a hop off it is a hop. */
const CORD_REGRAB = 40;
/** Cords closer than this across, where they hang at the same heights, are one too many. */
const CORD_APART = 90;

/** A rope to climb. (x, y) is the peg's tip, where it is tied; `len` px of it hang below, 0 once it has fallen. */
export interface Cord {
  id: number;
  x: number;
  y: number;
  len: number;
  /** The side of its ledge it hangs on: 1 off a lip facing right, -1 off one facing left. */
  side: 1 | -1;
  /** Tick its climber last let go. */
  left: number;
}

/** A slug on a cord: `s` is its centre's distance below the tie, fixed point px. */
export interface Grip {
  cord: number;
  slug: number;
  s: number;
  /** With the turn over it has given up on the ledge, and is on its way down. */
  down: boolean;
}

/**
 * The cords for a land: off lips with a clear drop to ground a slug can stand on, the longer first,
 * a hash of the seed breaking near ties, clear of the zip lines and of each other.
 */
export function hangCords(t: Uint8Array, water: number, seed: number, most: number, zips: readonly Zip[]): Cord[] {
  const tries: { c: Cord; score: number }[] = [];
  for (const lip of findLips(t, water)) {
    const x = lip.x + lip.dir * CORD_OUT;
    // A climber's box slid down the cord's column from the top: it hangs clear all the way, and stands where it stops.
    let y = lip.y - CORD_TIE + CORD_TOP;
    if (!fits(t, x, y)) continue;
    while (y - lip.y <= CORD_DROP_MAX && fits(t, x, y + 1)) y++;
    const drop = y + SLUG_HALF_H - lip.y;
    if (drop < CORD_DROP_MIN || drop > CORD_DROP_MAX || y + SLUG_HALF_H >= water - 16) continue;
    const c: Cord = { id: 0, x, y: lip.y - CORD_TIE, len: y + SLUG_HALF_H - CORD_END - (lip.y - CORD_TIE), side: lip.dir, left: -CORD_REGRAB };
    const tangled = zips.some(
      (z) =>
        (Math.abs(z.ax - lip.x) < 40 && Math.abs(z.ay + ZIP_POST - lip.y) < 60) || (Math.abs(z.bx - lip.x) < 40 && Math.abs(z.by + ZIP_POST - lip.y) < 60) ||
        (x > z.ax && x < z.bx && Math.abs(px(zipPoint(z, Math.trunc(((x - z.ax) * ONE) / (z.bx - z.ax))).y) - c.y - c.len / 2) < c.len / 2 + 24)
    );
    if (!tangled) tries.push({ c, score: drop + (hash2(lip.x, lip.y, seed ^ FIXTURE_SALT) % 200) });
  }
  tries.sort((p, q) => q.score - p.score || p.c.x - q.c.x || p.c.y - q.c.y);
  const chosen: Cord[] = [];
  for (const { c } of tries) {
    if (chosen.length >= most) break;
    if (chosen.some((o) => Math.abs(o.x - c.x) < CORD_APART && c.y < o.y + o.len + 40 && o.y < c.y + c.len + 40)) continue;
    c.id = chosen.length;
    chosen.push(c);
  }
  return chosen;
}

/** Take hold of cord `c` at the slug's own height; not where it has no room to hang. */
function catchCord(state: SlugsState, slug: Slug, c: Cord): boolean {
  const s = Math.max(CORD_TOP, Math.min(c.len - CORD_END, px(slug.y) - c.y));
  if (!fits(state.terrain, c.x, c.y + s)) return false;
  state.grip = { cord: c.id, slug: slug.id, s: s * ONE, down: false };
  slug.x = c.x * ONE;
  slug.y = (c.y + s) * ONE;
  slug.vx = slug.vy = 0;
  slug.mode = 'climb';
  slug.blown = false;
  slug.walk = 0;
  slug.still = 0;
  state.events.push({ k: 'cord', id: slug.id, cord: c.id, on: true });
  return true;
}

/** A walking slug that has just stepped into a cord's column takes hold of it. One that starts in the column and walks away does not. */
function walkOntoCord(state: SlugsState, slug: Slug): boolean {
  if (state.grip) return false;
  const x = px(slug.x);
  const y = px(slug.y);
  const c = state.cords.find((q) => q.len > 0 && q.x === x && y >= q.y + CORD_TOP - 4 && y <= q.y + q.len + CORD_END);
  return c !== undefined && catchCord(state, slug, c);
}

function dropGrip(state: SlugsState, slug: Slug): void {
  const grip = state.grip as Grip;
  state.cords[grip.cord].left = state.tick;
  state.grip = null;
  slug.blown = false;
  slug.vx = slug.vy = 0;
  state.events.push({ k: 'cord', id: slug.id, cord: grip.cord, on: false });
}

/** Off the cord: standing, where its feet are on the ground; else dropping, with a hop towards `dir` if it has one. */
function leaveCord(state: SlugsState, slug: Slug, dir: number): void {
  dropGrip(state, slug);
  if (grounded(state.terrain, px(slug.x), px(slug.y))) {
    slug.mode = 'stand';
    return;
  }
  slug.mode = 'air';
  if (dir !== 0) {
    slug.vx = dir * CORD_HOP.vx;
    slug.vy = CORD_HOP.vy;
  }
}

/** Off the top of a cord onto its ledge, standing just inside the lip. False if the ledge has no room for it. */
function mountLedge(state: SlugsState, slug: Slug, c: Cord): boolean {
  const x = c.x - c.side * (CORD_OUT + 2);
  const foot = footAt(state.terrain, x, px(slug.y), STEP_PX, barrelsFor(state, slug));
  if (!foot || foot.drop) return false;
  dropGrip(state, slug);
  // Walked straight back off the lip, it catches the cord again.
  c.left = state.tick - CORD_REGRAB;
  slug.x = x * ONE;
  slug.y = foot.y * ONE;
  slug.facing = c.side === 1 ? -1 : 1;
  slug.mode = 'stand';
  return true;
}

/** Move a climber `d` along its cord, down for positive, between the top and the cord's end. False if it did not move. */
function moveGrip(state: SlugsState, slug: Slug, d: number): boolean {
  const grip = state.grip as Grip;
  const c = state.cords[grip.cord];
  const s = Math.max(CORD_TOP * ONE, Math.min((c.len - CORD_END) * ONE, grip.s + d));
  // Land in the way (a girder laid across the cord): it goes no further.
  if (s === grip.s || !fits(state.terrain, c.x, c.y + px(s))) return false;
  grip.s = s;
  slug.y = c.y * ONE + s;
  slug.still = 0;
  return true;
}

/** The keys of a slug on a cord. True once it is off it. */
function climbKeys(state: SlugsState, slug: Slug, keys: number, pressed: number, canFire: boolean): boolean {
  const grip = state.grip as Grip;
  const c = state.cords[grip.cord];
  if (state.charging) return false;
  if (pressed & KEY.fire && !(canFire && usableAloft(state.weapon))) {
    leaveCord(state, slug, 0);
    return true;
  }
  if (keys & KEY.fine) {
    if (keys & KEY.left) slug.facing = -1;
    if (keys & KEY.right) slug.facing = 1;
    return false;
  }
  const dir = pressed & KEY.left ? -1 : pressed & KEY.right ? 1 : 0;
  if (dir !== 0) {
    slug.facing = dir;
    leaveCord(state, slug, dir);
    return true;
  }
  const rate = Math.trunc((CORD_CLIMB * BUILD[slug.build].walk) / 100) * (state.boost & BOOST.fastwalk ? 2 : 1);
  if (keys & KEY.up) {
    if (grip.s <= CORD_TOP * ONE) return mountLedge(state, slug, c);
    moveGrip(state, slug, -rate);
  } else if (keys & KEY.down) {
    if (grip.s >= (c.len - CORD_END) * ONE) {
      leaveCord(state, slug, 0);
      return true;
    }
    moveGrip(state, slug, 2 * rate);
  }
  return false;
}

function stepClimb(state: SlugsState, slug: Slug): void {
  const grip = state.grip;
  if (!grip || grip.slug !== slug.id) {
    slug.mode = 'air';
    return;
  }
  const c = state.cords[grip.cord];
  // Cut above it, or fallen whole.
  if (grip.s > (c.len - CORD_END) * ONE) {
    leaveCord(state, slug, 0);
    return;
  }
  if (state.phase === 'turn' || state.phase === 'retreat') return;
  // With nobody at the keys (the turn is over), it gets off at the nearer end: up onto the ledge, or down to the ground.
  if (!grip.down && grip.s * 2 < c.len * ONE) {
    if (grip.s <= CORD_TOP * ONE ? mountLedge(state, slug, c) : moveGrip(state, slug, -CORD_CLIMB)) return;
    grip.down = true;
  }
  if (!moveGrip(state, slug, 2 * CORD_CLIMB)) leaveCord(state, slug, 0);
}

/** Cut cord `c` at row `y`: what hangs below comes away, and a stub too short to hold goes with it. */
function cutCord(state: SlugsState, c: Cord, y: number): void {
  const kept = y - c.y < CORD_SHORT ? 0 : y - c.y;
  state.events.push({ k: 'cordcut', cord: c.id, y: c.y + kept, len: c.len - kept });
  c.len = kept;
}

/** A blast cuts any cord it reaches, at the highest point it reaches. */
function cutCords(state: SlugsState, x: number, y: number, r: number): void {
  for (const c of state.cords) {
    const dx = Math.abs(c.x - x);
    if (c.len === 0 || dx > r) continue;
    const reach = isqrt(r * r - dx * dx);
    if (y + reach < c.y || y - reach > c.y + c.len) continue;
    cutCord(state, c, Math.max(c.y, y - reach));
  }
}

/**
 * Once a tick, after the slugs move: a cord whose lip has gone falls whole; a climber something else
 * took off its cord (a blast, the water) is let go of; and the active slug catches a cord it jumps or
 * falls into.
 */
function cordTick(state: SlugsState): void {
  for (const c of state.cords) {
    if (c.len > 0 && !zipFooted(state.terrain, c.x - c.side * CORD_OUT, c.y + CORD_TIE)) cutCord(state, c, c.y);
  }
  if (state.grip && state.slugs[state.grip.slug].mode !== 'climb') {
    state.cords[state.grip.cord].left = state.tick;
    state.events.push({ k: 'cord', id: state.grip.slug, cord: state.grip.cord, on: false });
    state.grip = null;
  }
  if (state.grip || (state.phase !== 'turn' && state.phase !== 'retreat')) return;
  const slug = state.slugs[state.active];
  if (!slug || !slug.alive || slug.blown || slug.mode !== 'air') return;
  const x1 = px(slug.x);
  const x0 = px(slug.x - slug.vx);
  const y = px(slug.y);
  for (const c of state.cords) {
    if (c.len === 0 || state.tick - c.left < CORD_REGRAB || c.x < Math.min(x0, x1) || c.x > Math.max(x0, x1)) continue;
    if (y >= c.y + CORD_TOP - SLUG_HALF_H && y <= c.y + c.len + CORD_END && catchCord(state, slug, c)) return;
  }
}

// Spring pads

/** A slug leaves a pad at this speed up, whatever it came down at: it rises about 117 px, and lands again unhurt at the pad's height (under FALL_SAFE). */
const SPRING_UP = Math.trunc(7.5 * ONE);
/** And this fast the way it faces, which carries it off the pad: about 60 px by the time it is level again. */
const SPRING_ALONG = ONE;
/** A grenade or anything else that bounces leaves a pad at this speed up. */
const SPRING_SHOT = Math.trunc(6.5 * ONE);
/**
 * Ticks of a turn, with nothing lying on it, before a pad throws again: longer than a flight straight up and down
 * (63 ticks), so a slug or a jar that comes back down onto it stays down, and no turn waits on a bounce for ever.
 */
const SPRING_REARM = 75;
/** Clear air a pad is given above it, px, when it is laid. */
const SPRING_ROOM = 110;

const overPad = (o: Obj, x: number, foot: number) => Math.abs(px(o.x) - x) <= SPRING_HALF.w && Math.abs(px(o.y) + SPRING_HALF.h - foot) <= 4;

/** The pad under a slug's feet that is ready to throw it, if there is one. */
function springUnder(state: SlugsState, slug: Slug): Obj | undefined {
  return state.objs.find((o) => o.kind === 'spring' && o.rest && o.arm === 0 && overPad(o, px(slug.x), px(slug.y) + SLUG_HALF_H));
}

/** Throw a slug off a pad: up, and a little the way it faces. No damage, and it steers as after a jump unless a blast threw it there. */
function spring(state: SlugsState, slug: Slug, pad: Obj): void {
  slug.vx = slug.facing * SPRING_ALONG;
  slug.vy = -SPRING_UP;
  slug.mode = 'air';
  slug.walk = 0;
  slug.still = 0;
  slug.slid = 0;
  pad.arm = SPRING_REARM;
  state.events.push({ k: 'spring', id: pad.id, x: px(pad.x), y: px(pad.y) });
}

/**
 * Lay the spring pads: on ground that holds, with room to be thrown up into, clear of the slugs, the
 * zip posts, the bridges, the cords and each other. A pad with higher ground beside it that only a
 * spring reaches is taken first, a hash of the seed choosing among the rest.
 */
function laySprings(state: SlugsState, spots: readonly Spot[]): void {
  if (state.opts.fixtures === 'none') return;
  const t = state.terrain;
  const most = fixtureCount(FIXTURE_MOST[state.opts.fixtures].springs, widthOf(t));
  const apart = (s: Spot, x: number, y: number) => Math.abs(x - s.x) + Math.abs(y - s.y);
  const tries: { s: Spot; score: number }[] = [];
  for (const s of spots) {
    if (!boxFree(t, s.x, s.y - SPRING_ROOM / 2, SLUG_HALF_W, SPRING_ROOM / 2) || onFixture(state, s)) continue;
    if (state.slugs.some((g) => apart(s, px(g.x), px(g.y)) < 40)) continue;
    if (state.zips.some((z) => apart(s, z.ax, z.ay) < 48 || apart(s, z.bx, z.by) < 48)) continue;
    // Higher than a jump reaches and lower than the pad throws, a short way to either side.
    const lifts = spots.some((q) => Math.abs(q.x - s.x) >= 14 && Math.abs(q.x - s.x) <= 80 && s.y - q.y >= 36 && s.y - q.y <= 105);
    tries.push({ s, score: (lifts ? 1000 : 0) + (hash2(s.x, s.y, state.seed ^ FIXTURE_SALT) % 500) });
  }
  tries.sort((p, q) => q.score - p.score || p.s.x - q.s.x || p.s.y - q.s.y);
  const laid: Spot[] = [];
  for (const { s } of tries) {
    if (laid.length >= most) break;
    if (laid.some((o) => apart(s, o.x, o.y) < 160)) continue;
    laid.push(s);
    state.objs.push(newObj(state, 'spring', s.x, s.y + SLUG_HALF_H - SPRING_HALF.h, 0));
  }
}

/**
 * Once a tick: a pad lying still throws the slug that walks or slides onto it (one coming down on it
 * is thrown as it lands, see land) and the grenade that rolls or drops onto it, then waits out
 * SPRING_REARM with nothing on it before it throws again.
 */
function springTick(state: SlugsState): void {
  for (const o of state.objs) {
    if (o.kind !== 'spring' || !o.rest) continue;
    let on = false;
    for (const slug of state.slugs) {
      if (!slug.alive || slug.mode === 'air' || !overPad(o, px(slug.x), px(slug.y) + SLUG_HALF_H)) continue;
      on = true;
      if (o.arm === 0 && (slug.mode === 'stand' || slug.mode === 'slide')) spring(state, slug, o);
    }
    for (const p of state.projs) {
      if (!loose(p) || p.bounce === 0 || Math.abs(px(p.x) - px(o.x)) > SPRING_HALF.w + 2) continue;
      if (px(p.y) < px(o.y) - SPRING_HALF.h - 5 || px(p.y) > px(o.y) + SPRING_HALF.h) continue;
      on = true;
      if (o.arm !== 0) continue;
      p.vy = -SPRING_SHOT;
      p.rest = false;
      o.arm = SPRING_REARM;
      state.events.push({ k: 'spring', id: o.id, x: px(o.x), y: px(o.y) });
    }
    // Only while a turn's clock runs: with the turn over a pad throws once and no more, so a slug that slides back onto one cannot keep the land from settling.
    if (!on && o.arm > 0 && (state.phase === 'turn' || state.phase === 'retreat')) o.arm--;
  }
}

function fixtureTick(state: SlugsState): void {
  cordTick(state);
  springTick(state);
}

// --- The active slug's controls ---

/** Spend the turn's attack: retreat time from now. A shot that hurt its own slug has already ended the turn, and that stands. */
function attacked(state: SlugsState, w: WeaponId, slug: Slug): void {
  if (state.phase !== 'turn') return;
  state.charging = false;
  state.power = 0;
  state.phase = 'retreat';
  state.phaseT = 0;
  state.timeLeft = slug.mode === 'rope' ? Math.max(ROPE_RETREAT, WEAPON[w].retreat) : WEAPON[w].retreat;
  // Fired from the rope, the slug keeps roping through its retreat and may shoot it again.
  if (slug.mode === 'rope') state.weapon = 'rope';
}

function spend(team: Team, w: WeaponId): void {
  if (team.ammo[w] > 0) team.ammo[w]--;
}

function fire(state: SlugsState, slug: Slug): void {
  const team = state.teams[slug.team];
  const w = state.weapon;
  const spec = WEAPON[w];
  const sx = px(slug.x);
  const sy = px(slug.y) - 2;
  if (w === 'rope') {
    fireRope(state, slug);
    return;
  }
  state.events.push({ k: 'fire', w, x: sx, y: sy });
  switch (w) {
    case 'shotgun':
      bullet(state, slug, slug.aim, SHOT_RANGE, w);
      state.shotsLeft--;
      if (state.shotsLeft > 0) return;
      break;
    case 'longshot':
      bullet(state, slug, slug.aim, longRange(state.terrain), w);
      break;
    case 'harpoon':
      harpoon(state, slug);
      break;
    case 'handgun':
    case 'machinegun':
    case 'minigun':
      state.using = { w, left: (BURST[w] as { rounds: number }).rounds, t: 0, hit: [] };
      spend(team, w);
      state.charging = false;
      state.power = 0;
      return;
    case 'blowtorch':
    case 'drill':
      state.using = { w, left: DIG_TICKS, t: 0, hit: [] };
      spend(team, w);
      return;
    case 'dynamite': {
      // Facing a wall, it is dropped where the slug stands rather than inside the rock.
      const dx = projHitsLand(state.terrain, sx + slug.facing * 6, sy) ? 0 : slug.facing * 6;
      state.projs.push(newProj(state.nextId++, 'dynamite', sx + dx, sy, slug.facing * Math.trunc(ONE / 2), -ONE, slug.id, {
        fuse: DYNAMITE_FUSE, damage: spec.damage, crater: spec.crater, bias: spec.bias, bounce: BOUNCE_LOW,
      }));
      break;
    }
    case 'mine': {
      // Set down on the ground at its feet, a step ahead. At a ledge that step is over the edge, and it falls.
      const ahead = slug.facing * (MINE_HALF.w + SLUG_HALF_W);
      const foot = slug.mode === 'stand' ? footAt(state.terrain, sx + ahead, px(slug.y), STEP_PX) : null;
      const mine = newObj(state, 'mine', foot ? sx + ahead : sx, (foot ? foot.y : px(slug.y)) + SLUG_HALF_H - MINE_HALF.h, MINE_FUSE);
      mine.arm = spec.retreat;
      mine.laid = true;
      state.objs.push(mine);
      break;
    }
    case 'snail': {
      // Facing a wall, it starts short of the rock, where it can hop and turn.
      let out = 8;
      while (out > 0 && !boxFree(state.terrain, sx + slug.facing * out, sy, SNAIL_HALF, SNAIL_HALF)) out--;
      const p = newProj(state.nextId++, 'snail', sx + slug.facing * out, sy, 0, 0, slug.id, {
        fuse: -1, damage: spec.damage, crater: spec.crater, bias: spec.bias, life: SNAIL_LIFE,
      });
      p.dir = slug.facing;
      state.projs.push(p);
      state.remote = p.id;
      break;
    }
    case 'uppercut':
    case 'spade':
    case 'prod':
      blow(state, slug, w);
      break;
    case 'jetpack':
      spend(team, w);
      state.jetFuel = JET_FUEL;
      slug.mode = 'jet';
      slug.blown = false;
      state.events.push({ k: 'jet', id: slug.id, on: true });
      return;
    case 'parachute':
      spend(team, w);
      slug.mode = 'chute';
      slug.blown = false;
      state.events.push({ k: 'chute', id: slug.id, open: true });
      return;
    default:
      state.projs.push(launch(state, state.nextId++, w, slug, slug.facing, slug.aim, state.power, state.fuse, state.bounceHigh, state.mark));
  }
  spend(team, w);
  attacked(state, w, slug);
}

/** How far a gun's straight shot reaches, px. */
export const shotRange = (state: SlugsState, w: WeaponId) => (w === 'longshot' ? longRange(state.terrain) : w === 'harpoon' ? HARPOON_REACH : SHOT_RANGE);

/**
 * Where a straight shot from `slug` along `aim` stops, in px: at the first slug, barrel, crate or land on the
 * line ('hit'), in the water, or where it leaves the map or runs out of range. The laser sight draws this same line.
 */
export function shotEnd(state: SlugsState, slug: Slug, aim: number, range: number) {
  const W = widthOf(state.terrain);
  const x0 = px(slug.x);
  const y0 = px(slug.y) - 2;
  const dx = slug.facing * cosDeg(aim);
  const dy = -sinDeg(aim);
  let x1 = x0;
  let y1 = y0;
  for (let d = 0; d < range; d++) {
    x1 = x0 + Math.trunc((dx * d) / ONE);
    y1 = y0 + Math.trunc((dy * d) / ONE);
    if (y1 > state.water) return { x0, y0, x1, y1, stop: 'water' as const };
    if (x1 < -40 || x1 > W + 40 || y1 < -400) break;
    // Point-blank, the bodies overlap: only a slug ahead along the aim, and no barrel, stops the shot.
    const target = state.slugs.some((s) => s.alive && s.id !== slug.id && onBody(s, x1, y1) && (d >= 6 || aheadOf(slug, s, slug.facing, aim)));
    if (target || (d >= 6 && barrelAt(state, x1, y1)) || solidAt(state.terrain, x1, y1)) return { x0, y0, x1, y1, stop: 'hit' as const };
  }
  return { x0, y0, x1, y1, stop: 'away' as const };
}

/** A straight shot: the first slug, barrel or land on the line takes a small blast. */
function bullet(state: SlugsState, slug: Slug, aim: number, range: number, w: WeaponId): void {
  const spec = WEAPON[w];
  const { x0, y0, x1, y1, stop } = shotEnd(state, slug, aim, range);
  state.events.push({ k: 'shot', id: slug.id, x0, y0, x1, y1 });
  if (stop === 'water') state.events.push({ k: 'splash', x: x1, big: false });
  else if (stop === 'hit') explode(state, x1, y1, spec.damage, spec.crater, spec.bias, w);
}

/** Whether land stands between `slug` and (x, y) at both the middle and the head, so a step or a lump in the ground is no wall. */
const walled = (state: SlugsState, slug: Slug, x: number, y: number) =>
  [0, 6].every((up) => firstBlock(state.terrain, px(slug.x), px(slug.y) - up, x, y - up, 0) !== null);

/** Slugs within reach just in front of `slug`. */
function inReach(state: SlugsState, slug: Slug): Slug[] {
  const sx = px(slug.x);
  const sy = px(slug.y);
  return state.slugs.filter((s) => {
    if (!s.alive || s.id === slug.id) return false;
    const ahead = (px(s.x) - sx) * slug.facing;
    if (ahead < -2 || ahead > MELEE_REACH || Math.abs(px(s.y) - sy) > SLUG_HALF_H * 2) return false;
    return !walled(state, slug, px(s.x), px(s.y));
  });
}

function blow(state: SlugsState, slug: Slug, w: WeaponId): void {
  const spec = WEAPON[w];
  for (const s of inReach(state, slug)) {
    state.events.push({ k: 'blow', w, id: s.id });
    if (w === 'spade') {
      const v = aimVector(slug.facing, slug.aim, SPADE_SPEED);
      knock(s, v.vx, v.vy, true);
    } else if (w === 'uppercut') {
      const v = aimVector(slug.facing, 75, UPPERCUT_THROW);
      knock(s, v.vx, v.vy, true);
    } else {
      knock(s, slug.facing * PROD_PUSH, -PROD_PUSH, false);
    }
    hurt(state, s, state.boost & BOOST.double ? 2 * spec.damage : spec.damage);
  }
  for (const o of state.objs) {
    const ahead = (px(o.x) - px(slug.x)) * slug.facing;
    if (o.kind === 'barrel' && ahead >= -2 && ahead <= MELEE_REACH + BARREL_HALF.w && Math.abs(px(o.y) - px(slug.y)) <= SLUG_HALF_H * 2 && !walled(state, slug, px(o.x), px(o.y))) o.hp -= spec.damage;
  }
  if (w === 'uppercut') knock(slug, 0, UPPERCUT_SELF, true);
}

/** How far under its feet a dig tool may have open air: a rising torch or a drill leaves a few px of cut land there. Ours. */
const TOOL_FLOOR = 10;

/** One tick of a gun's burst or a dig tool. Fire stops a dig early. */
function stepUsing(state: SlugsState, slug: Slug, keys: number, pressed: number): void {
  const W = widthOf(state.terrain);
  const using = state.using as Using;
  const spec = WEAPON[using.w];
  const burst = BURST[using.w];
  if (burst) {
    if (keys & KEY.up) slug.aim = Math.min(90, slug.aim + 1);
    if (keys & KEY.down) slug.aim = Math.max(-90, slug.aim - 1);
    if (using.t % burst.gap === 0) {
      const spread = burst.spread ? randInt(state, burst.spread * 2 + 1) - burst.spread : 0;
      bullet(state, slug, Math.max(-90, Math.min(90, slug.aim + spread)), SHOT_RANGE, using.w);
      using.left--;
    }
    using.t++;
    if (using.left <= 0 && state.using === using) {
      state.using = null;
      attacked(state, using.w, slug);
    }
    return;
  }
  using.t++;
  using.left--;
  const sx = px(slug.x);
  const was = { x: slug.x, y: slug.y };
  if (using.w === 'blowtorch') {
    const tilt = slug.aim > 10 ? -25080 : slug.aim < -10 ? 25080 : 0;
    const along = tilt === 0 ? ONE : 60547;
    slug.x += Math.trunc((slug.facing * along * (TORCH_RATE / ONE)));
    slug.y += Math.trunc(tilt * (TORCH_RATE / ONE));
    const nx = px(slug.x);
    const ny = px(slug.y);
    const front = nx + slug.facing * (SLUG_HALF_W + 3);
    carveBox(state, Math.min(nx, front) - SLUG_HALF_W, ny - SLUG_HALF_H - 1, Math.max(nx, front) + SLUG_HALF_W, ny + SLUG_HALF_H - 1, true);
  } else {
    slug.y += DRILL_RATE;
    const ny = px(slug.y);
    carveBox(state, sx - SLUG_HALF_W - 1, ny - SLUG_HALF_H, sx + SLUG_HALF_W + 1, ny + SLUG_HALF_H + 2, true);
  }
  // Steel is not carved, so the tool stops against it rather than moving the slug into it, and
  // the map edge stops it too: past it there is nothing to burn through, only air.
  const blocked = !fits(state.terrain, px(slug.x), px(slug.y)) || px(slug.x) < SLUG_HALF_W || px(slug.x) >= W - SLUG_HALF_W;
  if (blocked) {
    slug.x = was.x;
    slug.y = was.y;
  }
  // A level torch follows the ground down a step. Either tool with no ground close under it stops,
  // and the slug falls: it cuts through land, and does not fly over a drop.
  const under = (deep: number) => {
    for (let d = 0; d <= deep; d++) if (grounded(state.terrain, px(slug.x), px(slug.y) + d)) return d;
    return -1;
  };
  let gap = blocked || onBarrel(state, slug) ? 0 : under(TOOL_FLOOR);
  if (using.w === 'blowtorch' && Math.abs(slug.aim) <= 10 && gap > 0 && gap <= STEP_PX) {
    slug.y += gap * ONE;
    gap = 0;
  }
  for (const s of state.slugs) {
    if (!s.alive || s.id === slug.id || using.hit.includes(s.id)) continue;
    const ahead = using.w === 'drill' ? px(s.y) - px(slug.y) : (px(s.x) - px(slug.x)) * slug.facing;
    const side = using.w === 'drill' ? Math.abs(px(s.x) - px(slug.x)) : Math.abs(px(s.y) - px(slug.y));
    if (ahead > 0 && ahead <= SLUG_HALF_H * 2 + 4 && side <= SLUG_HALF_H * 2) {
      using.hit.push(s.id);
      knock(s, using.w === 'drill' ? 0 : slug.facing * ONE * 2, -2 * ONE, true);
      hurt(state, s, state.boost & BOOST.double ? 2 * spec.damage : spec.damage);
    }
  }
  for (const o of state.objs) {
    if (o.kind !== 'barrel') continue;
    const ahead = using.w === 'drill' ? px(o.y) - px(slug.y) : (px(o.x) - px(slug.x)) * slug.facing;
    const side = using.w === 'drill' ? Math.abs(px(o.x) - px(slug.x)) : Math.abs(px(o.y) - px(slug.y));
    if (ahead > 0 && ahead <= SLUG_HALF_H * 2 + 4 && side <= SLUG_HALF_H * 2) o.hp -= spec.damage;
  }
  if (blocked || gap < 0 || using.left <= 0 || pressed & KEY.fire || slug.y > state.water * ONE) {
    state.using = null;
    attacked(state, using.w, slug);
  }
}

/** Fire a 'target' weapon at a point. False if the point cannot take it, which spends nothing. */
function fireAtPoint(state: SlugsState, slug: Slug, w: WeaponId, x: number, y: number): boolean {
  const W = widthOf(state.terrain);
  const team = state.teams[slug.team];
  if (w === 'airstrike') {
    strike(state, slug, Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(state.water, y)));
  } else if (w === 'hail') {
    hail(state, slug, Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(state.water, y)));
  } else if (w === 'bathtub') {
    const from = fromSky(state, 0, Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(state.water, y)), -80);
    state.projs.push(newProj(state.nextId++, 'bathtub', from.x, from.y, 0, from.vy, slug.id, {
      fuse: -1, damage: WEAPON.bathtub.damage, crater: WEAPON.bathtub.crater, bias: WEAPON.bathtub.bias,
    }));
    state.events.push({ k: 'fire', w, x: from.x, y });
  } else if (w === 'geyser') {
    geyser(state, slug, Math.max(0, Math.min(W - 1, x)), Math.max(0, Math.min(state.water, y)));
  } else if (w === 'millstone') {
    const sx = Math.max(0, Math.min(W - 1, x));
    state.projs.push(newProj(state.nextId++, 'stone', sx, -40, 0, 2 * ONE, slug.id, {
      fuse: -1, damage: WEAPON.millstone.damage, crater: WEAPON.millstone.crater, bias: WEAPON.millstone.bias,
    }));
    state.events.push({ k: 'fire', w, x: sx, y });
  } else if (w === 'teleport') {
    if (x < SLUG_HALF_W || x >= W - SLUG_HALF_W || y < TELEPORT_TOP || y + SLUG_HALF_H >= state.water || !fits(state.terrain, x, y)) return false;
    // Another slug is as solid as rock to arrive in.
    const taken = state.slugs.some((s) => s.alive && s.id !== slug.id && Math.abs(px(s.x) - x) <= SLUG_HALF_W * 2 && Math.abs(px(s.y) - y) < SLUG_HALF_H * 2);
    if (taken || !fitsAmong(state.terrain, state.objs.filter((o) => o.kind === 'barrel'), x, y)) return false;
    state.events.push({ k: 'teleport', id: slug.id, x0: px(slug.x), y0: px(slug.y), x1: x, y1: y });
    slug.x = x * ONE;
    slug.y = y * ONE;
    slug.vx = slug.vy = 0;
    slug.mode = grounded(state.terrain, x, y) ? 'stand' : 'air';
    spend(team, w);
    endTurn(state);
    return true;
  } else if (w === 'girder') {
    if (!placeGirder(state, slug, x, y)) return false;
  } else {
    return false;
  }
  spend(team, w);
  attacked(state, w, slug);
  return true;
}

function placeGirder(state: SlugsState, slug: Slug, cx: number, cy: number): boolean {
  const W = widthOf(state.terrain);
  if (cx < 0 || cx >= W || cy < 0 || cy >= state.water || unitTo(px(slug.x), px(slug.y), cx, cy).d > GIRDER_REACH) return false;
  const [ux, uy] = GIRDER_DIR[state.girderRot];
  const x0 = cx - Math.trunc((ux * GIRDER_HALF) / ONE);
  const y0 = cy - Math.trunc((uy * GIRDER_HALF) / ONE);
  const x1 = cx + Math.trunc((ux * GIRDER_HALF) / ONE);
  const y1 = cy + Math.trunc((uy * GIRDER_HALF) / ONE);
  const cells: number[] = [];
  for (let y = Math.min(y0, y1) - GIRDER_THICK; y <= Math.max(y0, y1) + GIRDER_THICK; y++) {
    for (let x = Math.min(x0, x1) - GIRDER_THICK; x <= Math.max(x0, x1) + GIRDER_THICK; x++) {
      if (x < 0 || x >= W || y < 0 || y >= state.water) continue;
      // Distance from the beam's centre line, along and across, in px times ONE.
      const along = (x - cx) * ux + (y - cy) * uy;
      const across = -(x - cx) * uy + (y - cy) * ux;
      if (Math.abs(along) <= GIRDER_HALF * ONE && Math.abs(across) <= GIRDER_THICK * ONE) cells.push(y * W + x);
    }
  }
  const covers = (bx: number, by: number, hw: number, hh: number) =>
    cells.some((c) => Math.abs((c % W) - bx) <= hw + 1 && Math.abs(Math.floor(c / W) - by) <= hh + 1);
  if (cells.length === 0) return false;
  if (state.slugs.some((s) => s.alive && covers(px(s.x), px(s.y), SLUG_HALF_W, SLUG_HALF_H))) return false;
  if (state.objs.some((o) => covers(px(o.x), px(o.y), BARREL_HALF.w, BARREL_HALF.h))) return false;
  // Over the seabed it would turn land nothing digs into girder, which a blast takes away.
  for (const c of cells) if (state.terrain[c] !== STEEL && !inBed(state.terrain, c)) state.terrain[c] = 2;
  state.events.push(
    { k: 'girder', x0, y0, x1, y1 },
    { k: 'land', x0: Math.min(x0, x1) - GIRDER_THICK, y0: Math.min(y0, y1) - GIRDER_THICK, x1: Math.max(x0, x1) + GIRDER_THICK, y1: Math.max(y0, y1) + GIRDER_THICK },
  );
  return true;
}

/**
 * Where something from the sky starts, at `top` px and falling, to come down on (tx, ty) with the steady
 * sideways speed `vx`. Where the land reaches the top of the map it comes out from under that roof instead,
 * or nothing aimed into a closed cavern could ever land.
 */
function fromSky(state: SlugsState, vx: number, tx: number, ty: number, top: number): { x: number; y: number; vy: number } {
  const path = [{ x: 0, y: top * ONE, vy: STRIKE_FALL }];
  while (px(path[path.length - 1].y) < ty) {
    const at = path[path.length - 1];
    const vy = Math.min(SPEED_CAP, at.vy + gravity(state));
    path.push({ x: at.x + vx, y: at.y + vy, vy });
  }
  const over = tx - px(path[path.length - 1].x);
  const inside = path.findIndex((at) => at.y >= 0);
  let k = 0;
  if (inside >= 0 && solidAt(state.terrain, over + px(path[inside].x), 0)) {
    const open = path.findIndex((at, n) => n >= inside && !projHitsLand(state.terrain, over + px(at.x), px(at.y)));
    if (open > 0) k = open;
  }
  return { x: over + px(path[k].x), y: px(path[k].y), vy: path[k].vy };
}

function strike(state: SlugsState, slug: Slug, tx: number, ty: number): void {
  const vx = slug.facing * STRIKE_SPEED;
  for (let i = 0; i < STRIKE_MISSILES; i++) {
    const from = fromSky(state, vx, tx + (i - (STRIKE_MISSILES >> 1)) * STRIKE_GAP, ty, -60 - i * 4);
    state.projs.push(newProj(state.nextId++, 'missile', from.x, from.y, vx, from.vy, slug.id, {
      fuse: -1, damage: WEAPON.airstrike.damage, crater: WEAPON.airstrike.crater, bias: WEAPON.airstrike.bias,
    }));
  }
  state.events.push({ k: 'fire', w: 'airstrike', x: tx, y: ty });
}

/** Ten stones straight down, one after another and not in line, each on its own place across the width. */
function hail(state: SlugsState, slug: Slug, tx: number, ty: number): void {
  for (let i = 0; i < HAIL_STONES; i++) {
    // 7 shares no factor with the ten places, so each is taken once, in a scattered order.
    const place = ((i * 7) % HAIL_STONES) * HAIL_GAP - ((HAIL_STONES - 1) * HAIL_GAP) / 2;
    const x = tx + place + randInt(state, HAIL_STRAY * 2 + 1) - HAIL_STRAY;
    const from = fromSky(state, 0, x, ty, -60 - i * HAIL_STAGGER);
    state.projs.push(newProj(state.nextId++, 'hailstone', from.x, from.y, 0, from.vy, slug.id, {
      fuse: -1, damage: WEAPON.hail.damage, crater: WEAPON.hail.crater, bias: WEAPON.hail.bias,
    }));
  }
  state.events.push({ k: 'fire', w: 'hail', x: tx, y: ty });
}

/** Weapons that can be fired while hanging on a rope, flying a jetpack or under a parachute. */
const firesAloft = (w: WeaponId) => {
  const spec = WEAPON[w];
  return (spec.category === 'explosive' || spec.category === 'special' || spec.category === 'firearm') && spec.use !== 'target';
};

/** Picked while hanging on a rope or zip line or flying a jetpack, fire uses it rather than letting go. */
const usableAloft = (w: WeaponId) => firesAloft(w) || isBoost(w);

/**
 * Whether the active team may pick a weapon now, or why not: 'used' once the
 * turn's attack is spent (or it is not a turn at all), 'busy' while charging
 * or using a tool, 'between shots' after the shotgun's first. In the hot seat
 * a pick is allowed: it starts the turn.
 */
export function canPickWeapon(state: SlugsState): true | 'used' | 'busy' | 'between shots' {
  if (state.phase !== 'turn' && state.phase !== 'ready') return 'used';
  if (state.charging || state.using) return 'busy';
  if (state.shotsLeft < SHOTGUN_SHOTS) return 'between shots';
  return true;
}

function control(state: SlugsState, input: Input): void {
  const W = widthOf(state.terrain);
  const slug = state.slugs[state.active];
  if (!slug || !slug.alive) return;
  const team = state.teams[slug.team];
  const keys = input.keys;
  const pressed = keys & ~state.held;
  state.held = keys;
  const act = input.act;
  // Thrown off its feet it loses the shot it was winding up, as it could not have started one there.
  if (state.charging && slug.blown && (slug.mode === 'air' || slug.mode === 'slide')) {
    state.charging = false;
    state.power = 0;
  }
  const canFire = state.phase === 'turn';
  const aloft = slug.mode === 'rope' || slug.mode === 'jet' || slug.mode === 'chute' || slug.mode === 'zip' || slug.mode === 'climb';

  if (act) {
    if (act.t === 'skip') {
      endTurn(state);
      return;
    }
    if (act.t === 'surrender') {
      giveUp(state, team);
      endTurn(state);
      return;
    }
    // Picking what is in hand lowers it: how a screen that lost the keyboard drops a charge unfired.
    if (act.t === 'weapon' && state.charging && act.w === state.weapon) {
      state.charging = false;
      state.power = 0;
    } else if (act.t === 'weapon' && canPickWeapon(state) === true && team.ammo[act.w] !== 0) {
      // A utility is picked only to be used, so the team's weapon for its next turn stays as it was.
      state.weapon = act.w;
      if (!isBoost(act.w)) team.weapon = act.w;
      state.mark = null;
    }
    if (act.t === 'fuse' && act.n >= 1 && act.n <= 5) state.fuse = team.fuse = act.n;
    if (act.t === 'bounce') state.bounceHigh = team.bounceHigh = !state.bounceHigh;
    if (act.t === 'girder' && act.rot >= 0 && act.rot < GIRDER_DIR.length) state.girderRot = Math.trunc(act.rot);
    if (act.t === 'target' && canFire && team.ammo[state.weapon] !== 0) {
      const tx = Math.trunc(act.x);
      const ty = Math.trunc(act.y);
      if (WEAPON[state.weapon].use === 'target' && slug.mode === 'stand' && fireAtPoint(state, slug, state.weapon, tx, ty)) return;
      if (WEAPON[state.weapon].use === 'mark') state.mark = { x: Math.max(0, Math.min(W - 1, tx)), y: Math.max(-400, Math.min(H, ty)) };
    }
    if (act.t === 'jump' && slug.mode === 'rope') {
      letGo(state, slug);
      return;
    }
    if (act.t === 'jump' && slug.mode === 'zip') {
      leaveZip(state, slug, false);
      return;
    }
    if ((act.t === 'jump' || act.t === 'backjump' || act.t === 'flip') && slug.mode === 'climb' && !state.charging) {
      leaveCord(state, slug, act.t === 'jump' ? slug.facing : -slug.facing);
      return;
    }
    if ((act.t === 'jump' || act.t === 'flip' || act.t === 'backjump' || act.t === 'hop') && slug.mode === 'stand' && !state.charging && !state.using) {
      const v = LEAP[act.t];
      slug.vx = slug.facing * buildSpeed(slug.build, v.vx);
      slug.vy = buildSpeed(slug.build, v.vy);
      slug.mode = 'air';
      slug.still = 0;
      state.events.push({ k: 'jump', id: slug.id });
      return;
    }
  }

  if (state.using) {
    stepUsing(state, slug, keys, pressed);
    return;
  }
  const remote = state.remote >= 0 ? state.projs.find((p) => p.id === state.remote) : undefined;
  if (remote) {
    if (pressed & KEY.fire) remote.life = remote.age + 1;
    return;
  }

  if (slug.mode === 'rope') {
    const rope = state.rope as Rope;
    if (keys & KEY.up) reel(slug, rope, Math.max(ROPE_MIN * ONE, rope.len - ROPE_REEL));
    if (keys & KEY.down) reel(slug, rope, Math.min((ROPE_MAX - ropeWound(rope)) * ONE, rope.len + ROPE_REEL));
    if (keys & KEY.left) slug.vx -= ROPE_PUSH;
    if (keys & KEY.right) slug.vx += ROPE_PUSH;
    if (keys & KEY.left) slug.facing = -1;
    if (keys & KEY.right) slug.facing = 1;
    if (!state.charging && pressed & KEY.fire && !(canFire && state.weapon !== 'rope' && usableAloft(state.weapon))) {
      letGo(state, slug);
      return;
    }
  } else if (slug.mode === 'jet') {
    slug.thrust = keys & (KEY.up | KEY.left | KEY.right);
    let burn = 0;
    if (keys & KEY.up) {
      slug.vy -= JET_UP;
      burn += JET_BURN;
    }
    if (keys & KEY.left) {
      slug.vx -= JET_SIDE;
      slug.facing = -1;
      burn += JET_BURN;
    }
    if (keys & KEY.right) {
      slug.vx += JET_SIDE;
      slug.facing = 1;
      burn += JET_BURN;
    }
    state.jetFuel = Math.max(0, state.jetFuel - burn);
    if (pressed & KEY.fire && !(canFire && usableAloft(state.weapon))) {
      slug.mode = 'air';
      slug.thrust = 0;
      slug.blown = false;
      state.events.push({ k: 'jet', id: slug.id, on: false });
      return;
    }
  } else {
    if (slug.mode === 'zip') {
      const ride = state.ride as Ride;
      if (keys & KEY.left) pullZip(ride, -1);
      if (keys & KEY.right) pullZip(ride, 1);
      if (keys & KEY.left) slug.facing = -1;
      if (keys & KEY.right) slug.facing = 1;
      if (!state.charging && pressed & KEY.fire && !(canFire && usableAloft(state.weapon))) {
        leaveZip(state, slug, false);
        return;
      }
    }
    if (slug.mode === 'climb' && climbKeys(state, slug, keys, pressed, canFire)) return;
    // Aim: a degree a tick, or one every other tick held fine. On a cord up and down climb, and aim only held fine.
    const aimStep = keys & KEY.fine ? (state.tick % 2 === 0 ? 1 : 0) : slug.mode === 'climb' ? 0 : 1;
    if (keys & KEY.up) slug.aim = Math.min(90, slug.aim + aimStep);
    if (keys & KEY.down) slug.aim = Math.max(-90, slug.aim - aimStep);
  }

  const w = state.weapon;
  const spec = WEAPON[w];
  const ready = slug.mode === 'stand' || (aloft && firesAloft(w));
  // A utility already on is not used up again.
  if (isBoost(w) && canFire && pressed & KEY.fire && team.ammo[w] !== 0 && !(state.boost & BOOST[w])) {
    state.boost |= BOOST[w];
    spend(team, w);
    state.events.push({ k: 'boost', id: slug.id, w });
    // The jetpack or rope in use stays in hand with none left, so fire still lets go of it rather than firing a bazooka.
    const inUse = (team.weapon === 'jetpack' && slug.mode === 'jet') || (team.weapon === 'rope' && slug.mode === 'rope');
    state.weapon = inUse || team.ammo[team.weapon] !== 0 ? team.weapon : 'bazooka';
    return;
  }
  if (w === 'parachute' && pressed & KEY.fire && slug.mode === 'air' && team.ammo.parachute !== 0) {
    fire(state, slug);
    return;
  }
  if (w === 'rope' && pressed & KEY.fire && state.ropeShots > 0 && (slug.mode === 'stand' || slug.mode === 'air' || slug.mode === 'jet')) {
    fire(state, slug);
    return;
  }
  if (canFire && spec.use !== 'target' && w !== 'rope' && w !== 'parachute' && !isBoost(w) && team.ammo[w] !== 0) {
    if (spec.use === 'charge' || spec.use === 'mark') {
      if (pressed & KEY.fire && ready && (spec.use === 'charge' || state.mark)) {
        state.charging = true;
        state.power = 0;
      }
      if (state.charging) {
        if (keys & KEY.fire) state.power++;
        if (!(keys & KEY.fire) || state.power >= CHARGE_TICKS) fire(state, slug);
        return;
      }
    } else if (pressed & KEY.fire && ready && (spec.category !== 'melee' && spec.category !== 'tool' ? true : slug.mode === 'stand')) {
      fire(state, slug);
      return;
    }
  }

  // Walk. Turning round takes a tick; between the shotgun's shots the slug may turn but not walk.
  const dir = keys & KEY.left ? -1 : keys & KEY.right ? 1 : 0;
  if (dir !== 0 && slug.mode === 'air' && !slug.blown && !state.charging) steer(slug, dir);
  if (dir === 0 || slug.mode !== 'stand' || state.charging) {
    slug.walk = 0;
    return;
  }
  if (dir !== slug.facing) {
    slug.facing = dir;
    slug.walk = 0;
    return;
  }
  if (state.shotsLeft < SHOTGUN_SHOTS) {
    slug.walk = 0;
    return;
  }
  const quarter = WALK_CYCLE[slug.walk % WALK_CYCLE.length] * (state.boost & BOOST.fastwalk ? 2 : 1);
  slug.walk++;
  slug.still = 0;
  const sub = (slug.x - px(slug.x) * ONE) + Math.trunc((dir * quarter * ONE * BUILD[slug.build].walk) / 400);
  const whole = Math.floor(sub / ONE);
  slug.x = px(slug.x) * ONE + (sub - whole * ONE);
  for (let i = 0; i < Math.abs(whole); i++) {
    if (!stepAlong(state, slug, dir, STEP_PX, false)) {
      slug.x = px(slug.x) * ONE;
      break;
    }
    if (slug.mode !== 'stand' || walkOntoCord(state, slug)) break;
  }
}

// --- The computer ---
//
// The computer's turn is worked out a piece a tick, so no single tick stalls
// a frame, and its progress lives in state.plan, so a clone or a replay
// partway through a turn carries on from the same point. Moves and the chosen
// shot are tried out on a clone of the state run through advance() itself,
// with the computer pressing the same keys it then presses for real, so what
// it expects to happen is what happens.

// The levels differ in how steady the hand is, not in what they look for. An error is drawn in eighths, so the
// best level's is mostly none up close; it grows with how far the shot has to go, and halves with each shot at
// a slug that has not moved, so every level ranges in on one as a person does. All ours.
/**
 * The most the aim and the power are out at ERR_REF px, by level, in eighths of a degree and of a power
 * tick. A 'target' weapon's point is out by as many px as the aim's eighths, at any distance.
 */
const AIM_ERROR = [0, 100, 70, 44, 18, 4];
const POWER_ERROR = [0, 110, 76, 48, 20, 5];
/** At d px the error is the level's times (ERR_NEAR + d) / (ERR_NEAR + ERR_REF). */
const ERR_NEAR = 400;
const ERR_REF = 600;
/** The most a level misjudges the wind by, as a percent of its strength. */
const WIND_ERROR = [0, 70, 50, 32, 16, 6];
/** The wind it believes in is kept in this many parts of a step. */
export const WIND_FINE = 16;
/** Chance in 100 that a fuse is set a second out, on a first shot at a slug. */
const FUSE_SLIP = [0, 30, 20, 12, 6, 2];
/** Chance in 100 of a lapse on a turn (CpuSlip). */
const SLIP = [0, 18, 10, 4, 0, 0];
const SLIPS: readonly CpuSlip[] = ['wind', 'blast', 'ledge'];
/** A slug that has moved more than this since the team last shot at it is ranged afresh. */
const RANGED_STILL = 24;
/** Shots at a still slug that go on steadying the aim: after these the error is a quarter of a first shot's, and stays there. */
const RANGED_MOST = 2;
/** The furthest from where a shot is due that a slug counts as what it was meant for. */
const TARGET_NEAR = 120;
const THINK_TICKS = 40;
const IDLE: Input = { keys: 0 };
/** A shot's worth is its damage score times this; a miss is worth minus how far from an enemy it lands. */
const HIT = 1024;
const NO_SHOT = -(1 << 30);
/** Below this score (about hp of damage) it looks for somewhere better to stand. Ours. */
const MOVE_BAR = 20;
/** Error draws for a shot before it gives up on that weapon for the turn. Ours. */
const REDRAWS = 3;
/** Bomblets land round the burst; scored as one wider blast of about two bomblets' damage. Ours. */
const SPRAY: Partial<Record<WeaponId, { damage: number; reach: number }>> = {
  cluster: { damage: CLUSTER_BIT.damage * 2, reach: 50 },
  mortar: { damage: MORTAR_BIT.damage * 2, reach: 50 },
  seedpod: { damage: WEAPON.seedpod.damage * 2, reach: 60 },
  conker: { damage: WEAPON.conker.damage * 2, reach: 60 },
};
/** Guns the line search weighs, with how far they carry and how much of a burst it counts on landing. */
const GUNS: { w: WeaponId; range: number; rounds: number; scatter: boolean }[] = [
  { w: 'shotgun', range: SHOT_RANGE, rounds: SHOTGUN_SHOTS, scatter: false },
  // As far as the line search itself reaches, which is the long shot's own range.
  { w: 'longshot', range: Infinity, rounds: 1, scatter: false },
  { w: 'handgun', range: SHOT_RANGE, rounds: 6, scatter: false },
  { w: 'machinegun', range: SHOT_RANGE, rounds: 10, scatter: true },
  { w: 'minigun', range: SHOT_RANGE, rounds: 20, scatter: true },
];
/** What the computer counts a newly salted slug for, as hp of damage: two or three turns of it. Ours. */
const SALT_WORTH = 15;
/** The furthest from an enemy a puffball is worth trying out. Ours. */
const PUFF_NEAR = 40;
const CLOSE: WeaponId[] = ['uppercut', 'prod', 'dynamite', 'mine'];

interface Landing {
  x: number;
  y: number;
}

/** Fly a shot through the current land without changing anything, and say where it goes off. */
export function predict(
  state: SlugsState, weapon: WeaponId, slug: Slug, facing: 1 | -1, aim: number, power: number, fuse: number, mark: Landing | null = null
): Landing | null {
  const p = launch(state, 0, weapon, slug, facing, aim, power, fuse, false, mark);
  for (let i = 0; i < 600; i++) {
    const fate = stepProj(state, p, false);
    if (fate === 'boom') return { x: px(p.x), y: px(p.y) };
    if (fate === 'gone') return null;
  }
  // Still going after 12 s: nothing to plan a shot on.
  return null;
}

function scoreBlast(state: SlugsState, me: Slug, at: Landing, damage: number, crater: number): number {
  let score = 0;
  for (const s of state.slugs) {
    if (!s.alive) continue;
    const dmg = Math.min(Math.max(0, s.hp), blastDamage(damage, crater, distToSlug(s, at.x, at.y)));
    if (dmg <= 0) continue;
    if (s.team !== me.team) score += prize(state, s, at, dmg);
    else if (s.id !== me.id || state.plan?.slip !== 'blast') score -= dmg * (s.id === me.id ? 3 : 2);
  }
  return score;
}

function scoreSalt(state: SlugsState, me: Slug, at: Landing): number {
  let score = 0;
  for (const s of state.slugs) {
    if (!s.alive || s.salted || distToSlug(s, at.x, at.y) >= SALT_REACH) continue;
    const loss = Math.min(SALT_WORTH, Math.max(0, s.hp - 1));
    score += s.team === me.team ? -2 * loss : loss;
  }
  // Salt that lands by no one is wasted: unlike a blast's, its miss digs nothing out of the next shot's way.
  return score === 0 ? -1 : score;
}

/** A boomerang hurts the one slug it meets, with no blast round it. */
function scoreRang(state: SlugsState, me: Slug, at: Landing): number {
  const s = state.slugs.find((g) => g.alive && onBody(g, at.x, at.y, 2));
  if (!s) return 0;
  const dmg = Math.min(Math.max(0, s.hp), WEAPON.boomerang.damage);
  return s.team === me.team ? -dmg * (s.id === me.id ? 3 : 2) : dmg + (dmg >= s.hp ? 30 : 0);
}

function scoreAt(state: SlugsState, me: Slug, w: WeaponId, at: Landing): number {
  const spec = WEAPON[w];
  if (w === 'salt') return scoreSalt(state, me, at);
  if (w === 'boomerang') return scoreRang(state, me, at);
  // The gulps drag in what is within PLUG_REACH, so the burst is counted as reaching that far, falling off as a
  // blast's does: one dragged in from the edge ends up nearer the rim than one that stood by the hole.
  if (w === 'plughole') return scoreBlast(state, me, at, spec.damage, PLUG_REACH);
  const spray = SPRAY[w];
  return scoreBlast(state, me, at, spec.damage, spec.crater) + (spray ? scoreBlast(state, me, at, spray.damage, spray.reach) : 0);
}

const enemiesOf = (state: SlugsState, me: Slug) =>
  state.slugs
    .filter((s) => s.alive && s.team !== me.team)
    .sort((a, b) => Math.abs(px(a.x) - px(me.x)) + Math.abs(px(a.y) - px(me.y)) - (Math.abs(px(b.x) - px(me.x)) + Math.abs(px(b.y) - px(me.y))) || a.id - b.id);

function nearestEnemy(state: SlugsState, me: Slug, at: Landing): number {
  const W = widthOf(state.terrain);
  let d = W + H;
  for (const e of state.slugs) if (e.alive && e.team !== me.team) d = Math.min(d, Math.abs(px(e.x) - at.x) + Math.abs(px(e.y) - at.y));
  return d;
}

/** A shot's worth on the HIT scale, or NO_SHOT if it hurts its own side more than an enemy. */
function worth(state: SlugsState, me: Slug, score: number, at: Landing): number {
  if (score > 0) return score * HIT;
  return score === 0 ? -nearestEnemy(state, me, at) : NO_SHOT;
}

type Shot = Pick<CpuPlan, 'weapon' | 'facing' | 'aim' | 'power' | 'fuse' | 'tx' | 'ty'>;

function consider(plan: CpuPlan, hit: number, shot: Shot): void {
  // Only a hit is leaned on: a miss is ranked by where it lands, whatever threw it.
  const value = hit > 0 ? Math.trunc((hit * liking(plan, shot.weapon)) / 8) : hit;
  if (value <= plan.score) return;
  plan.score = value;
  plan.weapon = shot.weapon;
  plan.facing = shot.facing;
  plan.aim = shot.aim;
  plan.power = shot.power;
  plan.fuse = shot.fuse;
  plan.tx = shot.tx;
  plan.ty = shot.ty;
}

function tryThrow(state: SlugsState, me: Slug, plan: CpuPlan, weapon: WeaponId, facing: 1 | -1, aim: number, power: number, fuse: number): void {
  const at = predict(state, weapon, me, facing, aim, power, fuse);
  if (at) consider(plan, worth(state, me, scoreAt(state, me, weapon, at), at), { weapon, facing, aim, power, fuse, tx: at.x, ty: at.y });
}

/** The first slug a straight shot along `aim` meets, or none if land or the range stops it first. */
function lineHits(state: SlugsState, me: Slug, facing: 1 | -1, aim: number, range: number): Slug | undefined {
  const x0 = px(me.x);
  const y0 = px(me.y) - 2;
  const dx = facing * cosDeg(aim);
  const dy = -sinDeg(aim);
  for (let d = 6; d < range; d += 2) {
    const x = x0 + Math.trunc((dx * d) / ONE);
    const y = y0 + Math.trunc((dy * d) / ONE);
    if (y > state.water || solidAt(state.terrain, x, y)) return undefined;
    const s = state.slugs.find((g) => g.alive && g.id !== me.id && onBody(g, x, y));
    if (s) return s;
  }
  return undefined;
}

function searchLines(state: SlugsState, me: Slug, plan: CpuPlan, guns: typeof GUNS): void {
  for (const facing of [1, -1] as const) {
    for (let aim = -60; aim <= 60; aim += 2) {
      const s = lineHits(state, me, facing, aim, longRange(state.terrain));
      if (!s || s.team === me.team) continue;
      const at = { x: px(s.x), y: px(s.y) };
      const d = Math.abs(at.x - px(me.x)) + Math.abs(at.y - px(me.y));
      for (const g of guns) {
        if (d >= g.range) continue;
        // A scattered burst loses rounds past about 100 px (ours, from the spread).
        const rounds = g.scatter && d > 100 ? Math.max(1, Math.trunc((g.rounds * 100) / d)) : g.rounds;
        const spec = WEAPON[g.w];
        consider(plan, worth(state, me, scoreBlast(state, me, at, spec.damage * rounds, spec.crater), at), { weapon: g.w, facing, aim, power: 0, fuse: 3, tx: at.x, ty: at.y });
      }
    }
  }
}

/** Run a clone on, the computer pressing its own keys, until the turn's damage is about to be counted. */
function playOn(c: SlugsState, most: number): void {
  for (let i = 0; i < most && (c.phase === 'turn' || c.phase === 'retreat' || c.phase === 'settle'); i++) advance(c, IDLE);
}

interface Outcome {
  /** On the scoreBlast scale: enemy hp lost and kills, less its own side's. */
  value: number;
  own: number;
  enemy: number;
  died: boolean;
  /** Something it fired was still about when the damage came to be counted. */
  stuck: boolean;
}

function outcome(before: SlugsState, after: SlugsState, me: Slug): Outcome {
  const out: Outcome = { value: 0, own: 0, enemy: 0, died: false, stuck: after.projs.length > 0 };
  for (const s of before.slugs) {
    if (!s.alive || s.hp <= 0) continue;
    const now = after.slugs[s.id];
    const left = now.alive ? Math.max(0, now.hp) : 0;
    const salt = now.alive && now.salted && !s.salted ? Math.min(SALT_WORTH, Math.max(0, left - 1)) : 0;
    const lost = s.hp - left + salt;
    if (lost <= 0) continue;
    if (s.team === me.team) {
      out.own += lost;
      out.value -= lost * (s.id === me.id ? 3 : 2) + (left === 0 ? 60 : 0);
      if (s.id === me.id && left === 0) out.died = true;
    } else {
      out.enemy += lost;
      out.value += lost + (left === 0 ? KILL_WORTH : 0);
    }
  }
  return out;
}

/** Take a shot on a clone, getting clear after it as it would, and see what it does. */
function rehearseShot(state: SlugsState, me: Slug, shot: Shot): Outcome {
  const c = cloneState(state);
  Object.assign(c.plan as CpuPlan, shot, { stage: 'aim' });
  playOn(c, 3000);
  return outcome(state, c, me);
}

function tryRehearsed(state: SlugsState, me: Slug, plan: CpuPlan, shot: Shot): void {
  const out = rehearseShot(state, me, shot);
  if (out.value > 0 && !out.stuck) consider(plan, out.value * HIT, shot);
}

/** The jobs of a shot search from where the slug stands, one a tick. The list depends only on the state, so every tick of the search rebuilds the same one. */
function shotJobs(state: SlugsState, me: Slug, plan: CpuPlan, level: number): (() => void)[] {
  const team = state.teams[me.team];
  // The jar and millstone hit hard even thrown wide, so the two easiest levels keep to the classic kit.
  const has = (w: WeaponId) => team.ammo[w] !== 0 && w !== plan.banned && (level >= 3 || WEAPON[w].classic);
  const jobs: (() => void)[] = [];
  const grid = (w: WeaponId, fuses: number[]) => {
    if (!has(w)) return;
    for (const facing of [1, -1] as const) {
      for (const fuse of fuses) {
        jobs.push(() => {
          for (let aim = -24; aim <= 84; aim += 6) for (let power = 12; power <= CHARGE_TICKS; power += 6) tryThrow(state, me, plan, w, facing, aim, power, fuse);
        });
      }
    }
  };
  grid('bazooka', [3]);
  grid('grenade', [2, 3]);
  grid('cluster', [2]);
  grid('borer', [3]);
  grid('seedpod', [2]);
  grid('jar', [3]);
  grid('sticky', [1, 2]);
  grid('salt', [3]);
  grid('conker', [3]);
  grid('plughole', [3]);
  grid('boomerang', [3]);
  grid('skimmer', [3]);
  if (has('marble')) {
    for (const facing of [1, -1] as const) {
      jobs.push(() => {
        for (let aim = -60; aim <= 60; aim += 3) tryThrow(state, me, plan, 'marble', facing, aim, CHARGE_TICKS, 3);
      });
    }
  }
  if (has('mortar')) {
    jobs.push(() => {
      for (const facing of [1, -1] as const) for (let aim = -24; aim <= 84; aim += 2) tryThrow(state, me, plan, 'mortar', facing, aim, CHARGE_TICKS, 3);
    });
  }
  const guns = GUNS.filter((g) => has(g.w));
  if (guns.length) jobs.push(() => searchLines(state, me, plan, guns));
  const enemies = enemiesOf(state, me);
  for (const e of enemies.slice(0, 2)) {
    const ex = px(e.x);
    const ey = px(e.y);
    const toward: 1 | -1 = ex < px(me.x) ? -1 : 1;
    if (has('homing')) {
      jobs.push(() => {
        const mark = { x: ex, y: ey };
        for (const facing of [toward, -toward as 1 | -1]) {
          for (let aim = 30; aim <= 90; aim += 20) {
            for (let power = 24; power <= CHARGE_TICKS; power += 18) {
              const at = predict(state, 'homing', me, facing, aim, power, 3, mark);
              if (at) consider(plan, worth(state, me, scoreAt(state, me, 'homing', at), at), { weapon: 'homing', facing, aim, power, fuse: 3, tx: ex, ty: ey });
            }
          }
        }
      });
    }
    // A puffball does no damage, so only trying it out says whether it drops anyone in the water or off a height.
    if (has('puffball')) {
      for (const facing of [toward, -toward as 1 | -1]) {
        jobs.push(() => {
          let near = PUFF_NEAR;
          let shot: Shot | null = null;
          for (let aim = -24; aim <= 84; aim += 6) {
            for (let power = 12; power <= CHARGE_TICKS; power += 6) {
              const at = predict(state, 'puffball', me, facing, aim, power, 3);
              const d = at ? distToSlug(e, at.x, at.y) : near;
              if (!at || d >= near) continue;
              near = d;
              shot = { weapon: 'puffball', facing, aim, power, fuse: 3, tx: at.x, ty: at.y };
            }
          }
          if (shot) tryRehearsed(state, me, plan, shot);
        });
      }
    }
    if (has('hail')) jobs.push(() => tryRehearsed(state, me, plan, { weapon: 'hail', facing: me.facing, aim: me.aim, power: 0, fuse: 3, tx: ex, ty: ey }));
    // A geyser does no damage of its own, so only trying it out says what the fall does, or the water.
    if (has('bathtub')) jobs.push(() => tryRehearsed(state, me, plan, { weapon: 'bathtub', facing: me.facing, aim: me.aim, power: 0, fuse: 3, tx: ex, ty: ey }));
    if (has('geyser')) jobs.push(() => tryRehearsed(state, me, plan, { weapon: 'geyser', facing: me.facing, aim: me.aim, power: 0, fuse: 3, tx: ex, ty: ey }));
    if (has('airstrike')) for (const facing of [toward, -toward as 1 | -1]) jobs.push(() => tryRehearsed(state, me, plan, { weapon: 'airstrike', facing, aim: me.aim, power: 0, fuse: 3, tx: ex, ty: ey }));
    if (has('millstone')) jobs.push(() => tryRehearsed(state, me, plan, { weapon: 'millstone', facing: me.facing, aim: me.aim, power: 0, fuse: 3, tx: ex, ty: ey }));
    if (Math.abs(ex - px(me.x)) <= 40 && Math.abs(ey - px(me.y)) <= SLUG_HALF_H * 2) {
      for (const w of CLOSE) {
        if (has(w)) jobs.push(() => tryRehearsed(state, me, plan, { weapon: w, facing: toward, aim: me.aim, power: 0, fuse: 3, tx: px(me.x) + toward * 8, ty: px(me.y) }));
      }
      if (has('spade')) for (const aim of [10, 45]) jobs.push(() => tryRehearsed(state, me, plan, { weapon: 'spade', facing: toward, aim, power: 0, fuse: 3, tx: px(me.x), ty: px(me.y) }));
    }
  }
  jobs.push(() => {
    if (plan.score < HIT || WEAPON[plan.weapon].use !== 'charge') return;
    const { weapon, facing, aim, power, fuse } = plan;
    for (let da = -4; da <= 4; da += 2) {
      for (let dp = -4; dp <= 4; dp += 2) {
        if ((da || dp) && aim + da >= -90 && aim + da <= 90 && power + dp >= 4 && power + dp <= CHARGE_TICKS) tryThrow(state, me, plan, weapon, facing, aim + da, power + dp, fuse);
      }
    }
  });
  return jobs;
}

/** A coarse look at what could be hit from where the slug now stands, to rank places to move to. */
function quickWorth(state: SlugsState, me: Slug): number {
  const team = state.teams[me.team];
  const best = newPlan();
  for (const w of ['bazooka', 'grenade'] as const) {
    if (team.ammo[w] === 0) continue;
    for (const facing of [1, -1] as const) {
      for (let aim = -24; aim <= 84; aim += 12) for (let power = 18; power <= CHARGE_TICKS; power += 14) tryThrow(state, me, best, w, facing, aim, power, 3);
    }
  }
  const guns = GUNS.filter((g) => team.ammo[g.w] !== 0);
  if (guns.length) searchLines(state, me, best, guns);
  for (const e of enemiesOf(state, me)) {
    if (Math.abs(px(e.x) - px(me.x)) <= 30 && Math.abs(px(e.y) - px(me.y)) <= SLUG_HALF_H * 2 && CLOSE.some((w) => team.ammo[w] !== 0)) {
      best.score = Math.max(best.score, 30 * HIT);
    }
  }
  return best.score;
}

// --- The computer: what it notices ---

/** What a kill is worth over the hp it takes: one fewer slug to be shot at by. Ours. */
const KILL_WORTH = 40;
/** A blast of at least this much damage throws a slug far enough to go over an edge BRINK_NEAR or twice that away. Ours. */
const BRINK_PUSH = 15;
const BRINK_NEAR = 24;
/** The most a slug on the brink adds to a shot's worth: what the water would take of the hp the blast leaves. Ours. */
const BRINK_WORTH = 25;
/** What picking up a crate is worth, about in hp; a hoarder counts it twice. Ours. */
const CRATE_WORTH = 25;
/** How far along the land, and how far up or down, a crate is worth looking for a walk to. Ours. */
const CRATE_LOOK = 200;
const CRATE_CLIMB = 80;
/** A daredevil looks for a closer place to stand unless its shot is worth this. Ours. */
const DARE_BAR = 40;
/** Risk at which a slug looks for somewhere else to stand before it fires. Ours. */
const PERIL_BAR = 30;
/** Teammates this close share a blast. Ours. */
const HUDDLE = 60;
/** A marksman keeps enemies further off than this. Ours. */
const KEEP_OFF = 220;
/** How far an enemy with a clear line counts as seeing a slug. Ours. */
const SIGHT = 700;
/** How far to the side a drop to the water counts as the edge. Ours. */
const EDGE_NEAR = 20;
/** How far off an enemy behind land is worth burning a tunnel towards, and how far above or below tilts the tunnel. Ours. */
const TORCH_LOOK = 320;
const TORCH_TILT = 40;
/** A girder stood upright, this far in front of the slug and this far above its middle, as a wall. Ours. */
const WALL_ROT = 4;
const WALL_OFF = 16;
const WALL_UP = 12;
/** What standing inside its own shot's blast counts for in the retreat, over any other risk. Ours. */
const BLAST_PERIL = 200;
/** A shot worth this is worth a double damage. Ours. */
const DOUBLE_BAR = 35;
const DIGS: readonly WeaponId[] = ['borer', 'millstone', 'mine', 'dynamite', 'blowtorch', 'drill', 'spade'];

/**
 * How much a temperament leans to a weapon, in eighths of a shot's worth: 8 is no leaning. Read off the
 * weapon's spec where it can be, so a new weapon is leaned to by its kind. Ours.
 */
function leaning(temper: Temper, w: WeaponId): number {
  const spec = WEAPON[w];
  const close = spec.category === 'melee' || spec.use === 'drop';
  const gun = spec.category === 'firearm';
  switch (temper) {
    case 'bomber':
      return spec.crater >= 60 ? 12 : spec.use === 'target' || SPRAY[w] ? 11 : gun || spec.category === 'melee' ? 6 : 8;
    case 'marksman':
      return gun ? 12 : close ? 5 : spec.wind && spec.aims ? 10 : spec.fuse ? 7 : 8;
    case 'digger':
      return DIGS.includes(w) ? 12 : gun ? 7 : 8;
    case 'daredevil':
      return close ? 13 : gun ? 10 : spec.use === 'target' ? 5 : 8;
    case 'hoarder':
      // It spends what never runs out, and keeps what it has found.
      return spec.ammo < 0 ? 9 : 7;
  }
}

/** A hit's worth to this team on this turn, in eighths: its leaning, a fancy that changes with the turn, and less for the weapon it had last. */
function liking(plan: CpuPlan, w: WeaponId): number {
  if (!plan.temper) return 8;
  return leaning(plan.temper, w) + (hash2(WEAPONS.indexOf(w), plan.mood, 0) % 3) - 1 - (w === plan.last ? 1 : 0);
}

/** Whether the column at x is open from y down to the water, or is off the map: a slug sent that way is lost. */
function overWater(state: SlugsState, x: number, y: number): boolean {
  for (let cy = y; cy < state.water; cy += 4) if (solidAt(state.terrain, x, cy)) return false;
  return true;
}

/** What hurting an enemy is worth: the hp, more for a kill, and more for one the blast would send over the land's edge. */
function prize(state: SlugsState, s: Slug, at: Landing, dmg: number): number {
  if (dmg >= s.hp) return dmg + KILL_WORTH;
  if (dmg < BRINK_PUSH) return dmg;
  const away = px(s.x) >= at.x ? 1 : -1;
  const brink = overWater(state, px(s.x) + away * BRINK_NEAR, px(s.y)) || overWater(state, px(s.x) + away * BRINK_NEAR * 2, px(s.y));
  return brink ? dmg + Math.min(s.hp - dmg, BRINK_WORTH) : dmg;
}

/**
 * What standing at (x, y) risks, about in hp: a mine or a barrel in reach, a teammate close enough to share
 * a blast, the land's edge over the water, and each enemy with a clear line to the spot. Height counts a
 * little the other way. Weights ours.
 */
function perilAt(state: SlugsState, me: Slug, x: number, y: number): number {
  const temper = state.teams[me.team].temper;
  let peril = 0;
  for (const o of state.objs) {
    const d = Math.abs(px(o.x) - x) + Math.abs(px(o.y) - y);
    if (o.kind === 'mine' && !o.dud && d <= MINE_REACH + 16) peril += 40;
    if (o.kind === 'barrel' && d <= BARREL_BLAST.crater + 16) peril += 20;
  }
  for (const s of state.slugs) {
    if (!s.alive || s.id === me.id) continue;
    const d = Math.abs(px(s.x) - x) + Math.abs(px(s.y) - y);
    if (s.team === me.team) {
      if (d <= HUDDLE) peril += 12;
      continue;
    }
    if (temper === 'marksman' && d <= KEEP_OFF) peril += 10;
    // A daredevil does not mind being seen; a digger minds twice as much.
    if (temper !== 'daredevil' && d <= SIGHT && !firstBlock(state.terrain, x, y - 2, px(s.x), px(s.y), 6)) peril += temper === 'digger' ? 8 : 4;
  }
  if (overWater(state, x - EDGE_NEAR, y) || overWater(state, x + EDGE_NEAR, y)) peril += 15;
  return peril - Math.min(10, (state.water - (y + SLUG_HALF_H)) >> 5);
}

/** A move's worth: the coarse look at what can be hit from where it ends, and what else the place has for it, on the HIT scale. */
interface MoveWorth {
  shot: number;
  extra: number;
}
/** What a spot's risk takes off its worth: four of risk to a point of damage. Ours. */
const riskCost = (state: SlugsState, me: Slug, x: number, y: number) => perilAt(state, me, x, y) * (HIT >> 2);
/** How much better a place must be, in points of damage, to be walked to with no better shot from it. Ours. */
const EXTRA_BAR = 8;

/**
 * Whether a move beats staying put: a clearly better shot from there, or by the same coarse look about as
 * good a shot and a place better by EXTRA_BAR: a crate on the way, a risk left behind.
 */
function worthMoving(plan: CpuPlan, to: MoveWorth, here: number): boolean {
  if (beats(to.shot, plan.score)) return true;
  const slack = plan.quick >= HIT ? plan.quick >> 2 : 60;
  return to.shot >= plan.quick - slack && to.extra + here >= EXTRA_BAR * HIT;
}

/** Whether a crate has come to rest within a walk of the slug and about on its level. */
function crateNear(state: SlugsState, me: Slug): boolean {
  return state.objs.some((o) => o.kind === 'crate' && o.rest && Math.abs(px(o.x) - px(me.x)) <= CRATE_LOOK && Math.abs(px(o.y) - px(me.y)) <= CRATE_CLIMB);
}

/** Whether to look for somewhere else to stand before firing: no shot worth the name from here, a crate in reach, or too risky a spot. */
function wantsMove(state: SlugsState, me: Slug, plan: CpuPlan): boolean {
  const bar = plan.temper === 'daredevil' ? DARE_BAR : MOVE_BAR;
  return plan.score < bar * HIT || crateNear(state, me) || perilAt(state, me, px(me.x), px(me.y)) >= PERIL_BAR;
}

/** The nearest enemy with a clear line to the slug, if any has one. */
function watcher(state: SlugsState, me: Slug): Slug | undefined {
  return enemiesOf(state, me).find(
    (e) => Math.abs(px(e.x) - px(me.x)) + Math.abs(px(e.y) - px(me.y)) <= SIGHT && !firstBlock(state.terrain, px(me.x), px(me.y) - 2, px(e.x), px(e.y), 6),
  );
}

/**
 * With nothing it can hurt from where it stands, it does something for its position rather than lob a shell
 * at the scenery: burns a tunnel towards an enemy behind land, or stands a girder up between itself and one
 * that can see it. A digger tunnels whenever it has no hit; the others only when even a miss lands nowhere
 * near. The choice goes through 'check' like any shot, which tries it out first.
 */
function lastResort(state: SlugsState, me: Slug, plan: CpuPlan, level: number): void {
  // Neither tool is in the classic kit, which is all the two easiest levels use.
  if (level < 3) return;
  const team = state.teams[me.team];
  const has = (w: WeaponId) => team.ammo[w] !== 0 && w !== plan.banned;
  const x = px(me.x);
  const y = px(me.y);
  const foe = enemiesOf(state, me)[0];
  if (!foe) return;
  const dx = px(foe.x) - x;
  const dy = px(foe.y) - y;
  if (
    has('blowtorch') && Math.abs(dx) <= TORCH_LOOK && (plan.temper === 'digger' || plan.score < -TORCH_LOOK / 2) &&
    firstBlock(state.terrain, x, y - 2, px(foe.x), px(foe.y), 6)
  ) {
    Object.assign(plan, { score: HIT, weapon: 'blowtorch', facing: dx < 0 ? -1 : 1, aim: dy < -TORCH_TILT ? 20 : dy > TORCH_TILT ? -20 : 0, power: 0, fuse: 3, tx: x, ty: y });
    return;
  }
  const seer = watcher(state, me);
  if (!seer || !has('girder')) return;
  const side = px(seer.x) < x ? -1 : 1;
  const c = cloneState(state);
  c.girderRot = WALL_ROT;
  // Tried on a copy: a girder that cannot go there would leave it pressing for one until the clock ran out.
  if (solidAt(state.terrain, x + side * WALL_OFF, y - WALL_UP) || !placeGirder(c, c.slugs[me.id], x + side * WALL_OFF, y - WALL_UP)) return;
  Object.assign(plan, { score: HIT, weapon: 'girder', facing: side, aim: me.aim, power: 0, fuse: 3, tx: x + side * WALL_OFF, ty: y - WALL_UP });
}

/** A utility worth switching on for the shot picked: double damage for a good hit. */
function boostFor(state: SlugsState, me: Slug, plan: CpuPlan): BoostId | null {
  return state.teams[me.team].ammo.double !== 0 && WEAPON[plan.weapon].damage > 0 && plan.score >= DOUBLE_BAR * HIT ? 'double' : null;
}

/** The enemy a shot due at (x, y) is meant for: the nearest within TARGET_NEAR px, or -1. */
function targetOf(state: SlugsState, me: Slug, x: number, y: number): number {
  let near = TARGET_NEAR;
  let target = -1;
  for (const s of state.slugs) {
    if (!s.alive || s.team === me.team) continue;
    const d = distToSlug(s, x, y);
    if (d < near) {
      near = d;
      target = s.id;
    }
  }
  return target;
}

// --- The computer: moving ---

type StepAhead = 'clear' | 'wall' | 'drop';

/** Fall a copy of a slug through the land: false if it would drown, be hurt landing (unless `hard` falls are taken), or come down near a mine. */
function fallsSafely(state: SlugsState, s: Slug, hard = false): boolean {
  for (let i = 0; i < 400; i++) {
    if (px(s.y) + SLUG_HALF_H > state.water) return false;
    s.vy = Math.min(SPEED_CAP, s.vy + gravity(state));
    s.vx = Math.max(-SPEED_CAP, Math.min(SPEED_CAP, s.vx));
    const impact = moveSlug(state, s);
    if (impact >= 0) return (hard || impact <= FALL_SAFE) && !nearMine(state, s);
  }
  return false;
}

function nearMine(state: SlugsState, s: Slug): boolean {
  return state.objs.some((o) => o.kind === 'mine' && !o.dud && o.fuse < 0 && Math.abs(px(o.x) - px(s.x)) + Math.abs(px(o.y) - px(s.y)) <= MINE_REACH + 6);
}

/** What the next few pixels of a walk towards `dir` hold: a walk on, a wall, or a drop it should not take. */
function stepAhead(state: SlugsState, me: Slug, dir: 1 | -1, hard = false): StepAhead {
  const s = { ...me };
  for (let i = 0; i < 3; i++) {
    if (!stepAlong(state, s, dir, STEP_PX, false)) return i === 0 ? 'wall' : 'clear';
    if (s.mode === 'air') return fallsSafely(state, s, hard) ? 'clear' : 'drop';
    if (nearMine(state, s)) return 'drop';
  }
  return 'clear';
}

/** A jump towards `dir` that lands unhurt more than `past` px further on. */
function jumpsSafely(state: SlugsState, me: Slug, dir: 1 | -1, past: number): boolean {
  const s = { ...me, vx: dir * buildSpeed(me.build, JUMP.vx), vy: buildSpeed(me.build, JUMP.vy), mode: 'air' as const };
  return fallsSafely(state, s) && (px(s.x) - px(me.x)) * dir > past;
}

/** A jump rises too slowly to clear a high step from its foot, so it is taken from as far back as clears it. */
const WALL_LOOK = 24;

/** Pixels of walking before a wall within WALL_LOOK px, or -1 if there is none. */
function wallIn(state: SlugsState, me: Slug, dir: 1 | -1): number {
  const s = { ...me };
  for (let k = 0; k < WALL_LOOK; k++) {
    if (!stepAlong(state, s, dir, STEP_PX, false)) return k;
    if (s.mode !== 'stand') return -1;
  }
  return -1;
}

/** Walk towards `dir`, jumping what it cannot climb; null where it should stop. `careless` walks off any drop that ends on land. */
function walkOn(state: SlugsState, me: Slug, dir: 1 | -1, careless = false): Input | null {
  const key = dir < 0 ? KEY.left : KEY.right;
  if (me.facing !== dir) return { keys: key };
  const ahead = stepAhead(state, me, dir, careless);
  if (ahead === 'drop') return null;
  const wall = wallIn(state, me, dir);
  if (wall >= 0 && jumpsSafely(state, me, dir, wall + 1)) return { keys: 0, act: { t: 'jump' } };
  return wall === 0 ? null : { keys: key };
}

function moveDone(plan: CpuPlan): Input {
  plan.stage = 'shots';
  plan.step = 0;
  plan.score = NO_SHOT;
  plan.moves++;
  plan.move = null;
  return IDLE;
}

/** The keys for a tick of the move picked. A pure function of the state and the plan, so the clone that tried it out pressed the same. */
function moveInput(state: SlugsState, me: Slug, plan: CpuPlan): Input {
  plan.moveT++;
  const dirKey = plan.dir < 0 ? KEY.left : KEY.right;
  const fresh = (keys: number) => ({ keys: state.held & KEY.fire ? keys & ~KEY.fire : keys });
  if (plan.moveT > plan.len + 400 && me.mode === 'stand') return moveDone(plan);
  switch (plan.move) {
    case 'walk': {
      if (me.mode !== 'stand') return IDLE;
      if (plan.moveT > plan.len) return moveDone(plan);
      return walkOn(state, me, plan.dir) ?? moveDone(plan);
    }
    case 'jet': {
      if (me.mode === 'stand') {
        if (plan.flown > 0) return moveDone(plan);
        if (state.weapon !== 'jetpack') return { keys: 0, act: { t: 'weapon', w: 'jetpack' } };
        return fresh(KEY.fire);
      }
      if (me.mode !== 'jet') return IDLE;
      plan.flown++;
      if ((plan.flown > 8 && (grounded(state.terrain, px(me.x), px(me.y)) || onBarrel(state, me))) || plan.flown > 300) return fresh(KEY.fire);
      // Rise for `len` ticks; push sideways for twice that, then brake, and hold the fall to 2 px a tick.
      let keys = plan.flown < plan.len || me.vy > 2 * ONE ? KEY.up : 0;
      if (plan.flown < plan.len * 2) keys |= dirKey;
      else if (me.vx * plan.dir > ONE / 2) keys |= plan.dir < 0 ? KEY.right : KEY.left;
      return { keys };
    }
    case 'rope': {
      if (me.mode === 'stand') {
        if (plan.flown !== 0) return moveDone(plan);
        if (state.weapon !== 'rope') return { keys: 0, act: { t: 'weapon', w: 'rope' } };
        if (me.facing !== plan.dir) return { keys: dirKey };
        if (me.aim < plan.moveAim) return { keys: KEY.up };
        if (me.aim > plan.moveAim) return { keys: KEY.down };
        if (state.held & KEY.fire) return IDLE;
        plan.flown = -1;
        return { keys: KEY.fire };
      }
      if (me.mode !== 'rope') return IDLE;
      plan.flown = Math.max(0, plan.flown) + 1;
      if (plan.flown >= plan.len) return { keys: 0, act: { t: 'jump' } };
      return { keys: dirKey | (plan.flown * 2 < plan.len ? KEY.up : 0) };
    }
    case 'teleport': {
      if (state.weapon !== 'teleport') return { keys: 0, act: { t: 'weapon', w: 'teleport' } };
      if (plan.moveT > 4) return moveDone(plan);
      return { keys: 0, act: { t: 'target', x: plan.mx, y: plan.my } };
    }
  }
  return moveDone(plan);
}

/** A clear, standing spot for a slug in the column at `x`, nearest the height `y`. */
function landingSpot(state: SlugsState, x: number, y: number): Landing | null {
  const W = widthOf(state.terrain);
  if (x < SLUG_HALF_W || x >= W - SLUG_HALF_W) return null;
  let best: Landing | null = null;
  for (let cy = TELEPORT_TOP; cy + SLUG_HALF_H < state.water; cy++) {
    if (!fits(state.terrain, x, cy) || fits(state.terrain, x, cy + 1)) continue;
    if (!best || Math.abs(cy - y) < Math.abs(best.y - y)) best = { x, y: cy };
  }
  return best;
}

interface MoveTry {
  move: CpuMove;
  dir: 1 | -1;
  len: number;
  aim: number;
  x: number;
  y: number;
}

/** Ways to move this turn: walks of several lengths each way, and the jetpack, rope and teleport if it has them. */
function moveTries(state: SlugsState, me: Slug): MoveTry[] {
  const team = state.teams[me.team];
  const tries: MoveTry[] = [];
  const room = Math.min(400, state.timeLeft - 700);
  for (const dir of [1, -1] as const) for (let len = 40; len <= room; len += 40) tries.push({ move: 'walk', dir, len, aim: 0, x: 0, y: 0 });
  if (team.ammo.jetpack !== 0) for (const dir of [1, -1] as const) for (const len of [15, 35, 60]) tries.push({ move: 'jet', dir, len, aim: 0, x: 0, y: 0 });
  if (team.ammo.rope !== 0) {
    for (const dir of [1, -1] as const) for (const aim of [50, 75]) for (const len of [40, 80]) tries.push({ move: 'rope', dir, len, aim, x: 0, y: 0 });
  }
  if (team.ammo.teleport !== 0) {
    for (const e of enemiesOf(state, me).slice(0, 3)) {
      for (const dx of [-110, 110]) {
        const at = landingSpot(state, px(e.x) + dx, px(e.y));
        if (at && !state.slugs.some((s) => s.alive && Math.abs(px(s.x) - at.x) < 30 && Math.abs(px(s.y) - at.y) < 30)) {
          tries.push({ move: 'teleport', dir: 1, len: 0, aim: 0, x: at.x, y: at.y });
        }
      }
    }
  }
  return tries;
}

/** Make the move on a clone and say what it is worth from where it ends, or null if it goes wrong or goes nowhere new. */
function tryMove(state: SlugsState, me: Slug, t: MoveTry): MoveWorth | null {
  const c = cloneState(state);
  const cme = c.slugs[me.id];
  if (t.move === 'teleport') {
    cme.x = t.x * ONE;
    cme.y = t.y * ONE;
    if (nearMine(c, cme)) return null;
    const v = quickWorth(c, cme);
    // It ends the turn, and the wind will have changed by the shot.
    return { shot: v >= HIT ? Math.trunc(v / 2) : v - 150, extra: -riskCost(c, cme, t.x, t.y) };
  }
  const p = c.plan as CpuPlan;
  Object.assign(p, { stage: 'move', move: t.move, dir: t.dir, len: t.len, moveAim: t.aim, moveT: 0, flown: 0 });
  let found = 0;
  for (let i = 0; i < t.len + 500 && p.stage === 'move' && c.phase === 'turn'; i++) {
    advance(c, IDLE);
    if (c.events.some((e) => e.k === 'hurt' || e.k === 'fall' || e.k === 'drown' || e.k === 'mine')) return null;
    if (c.events.some((e) => e.k === 'gift' && e.id === me.id)) found++;
  }
  if (p.stage === 'move' || c.phase !== 'turn' || !cme.alive || cme.mode !== 'stand') return null;
  if (Math.abs(px(cme.x) - px(me.x)) + Math.abs(px(cme.y) - px(me.y)) < 12) return null;
  // A walk that stopped short ends where a shorter one did.
  if (t.move === 'walk' && p.moveT < t.len - 40) return null;
  const temper = state.teams[me.team].temper;
  const crates = found * CRATE_WORTH * (temper === 'hoarder' ? 2 : 1);
  // A daredevil counts every 16 px nearer the enemy as a point of damage.
  const nearer = temper === 'daredevil' ? Math.max(0, nearestEnemy(state, me, { x: px(me.x), y: px(me.y) }) - nearestEnemy(c, cme, { x: px(cme.x), y: px(cme.y) })) >> 4 : 0;
  return { shot: quickWorth(c, cme), extra: (crates + nearer) * HIT - riskCost(c, cme, px(cme.x), px(cme.y)) };
}

/** Whether a move worth `v` beats staying put with a shot worth `base`. */
function beats(v: number, base: number): boolean {
  if (v >= HIT) return base < HIT || v > (base * 3) / 2;
  return base < HIT && v > base + 60;
}

// --- The computer: the turn ---

export function newPlan(): CpuPlan {
  return {
    stage: 'shots', step: 0, score: NO_SHOT,
    weapon: 'bazooka', facing: 1, aim: 45, power: CHARGE_TICKS, fuse: 3, tx: 0, ty: 0, aim0: 45, power0: CHARGE_TICKS, tx0: 0, fuse0: 3, tries: 0, banned: null,
    move: null, dir: 1, len: 0, moveAim: 0, mx: 0, my: 0, moveScore: NO_SHOT, moveT: 0, flown: 0, moves: 0,
    temper: null, mood: 0, last: null, slip: 'none', wind: 0, target: -1, offAim: 0, offPower: 0, boost: null, goX: -1, quick: NO_SHOT,
  };
}

/** A turn's plan as it opens: the team's temperament, this turn's fancy, whether the level has a lapse, and the wind as it reads it. */
function openPlan(state: SlugsState, me: Slug, level: number): CpuPlan {
  const team = state.teams[me.team];
  const plan = newPlan();
  plan.temper = team.temper;
  plan.last = team.weapon;
  plan.mood = randInt(state, 1 << 16);
  if (randInt(state, 100) < SLIP[level]) plan.slip = SLIPS[randInt(state, SLIPS.length)];
  const wind = state.wind * WIND_FINE;
  const most = Math.trunc((Math.abs(wind) * WIND_ERROR[level]) / 100);
  plan.wind = plan.slip === 'wind' ? 0 : wind + randInt(state, 2 * most + 1) - most;
  return plan;
}

/** Eighths to the nearest whole, a half going away from nought either way. */
const eighths = (v: number) => Math.trunc((v + (v < 0 ? -4 : 4)) / 8);

/** Shots the team has already had at the slug this one is meant for, where it still stands. */
function rangedOn(state: SlugsState, me: Slug, plan: CpuPlan): number {
  const team = state.teams[me.team];
  if (plan.target < 0 || team.ranged !== plan.target) return 0;
  const foe = state.slugs[plan.target];
  return Math.abs(px(foe.x) - team.rangedX) + Math.abs(px(foe.y) - team.rangedY) <= RANGED_STILL ? team.rangedN : 0;
}

/** Keep, for the team's next shot at the same slug, what this one was out by. */
function remember(state: SlugsState, me: Slug, plan: CpuPlan): void {
  const team = state.teams[me.team];
  const had = rangedOn(state, me, plan);
  team.ranged = plan.target;
  if (plan.target < 0) return;
  const foe = state.slugs[plan.target];
  team.rangedX = px(foe.x);
  team.rangedY = px(foe.y);
  team.rangedN = Math.min(RANGED_MOST, had + 1);
  team.offAim = plan.offAim;
  team.offPower = plan.offPower;
}

/** Add the level's error to the shot as found, and work out where the shot as it will be fired goes off. */
function drawError(state: SlugsState, me: Slug, plan: CpuPlan, level: number): void {
  const spec = WEAPON[plan.weapon];
  const team = state.teams[me.team];
  const had = rangedOn(state, me, plan);
  const far = plan.target < 0 ? Math.abs(plan.tx0 - px(me.x)) : Math.abs(px(state.slugs[plan.target].x) - px(me.x)) + Math.abs(px(state.slugs[plan.target].y) - px(me.y));
  const atRange = (most: number) => Math.trunc((most * (ERR_NEAR + far)) / (ERR_NEAR + ERR_REF));
  // A first shot is out by anything up to `most`; a later one by half of what the last was, and half as much again of its own.
  const out = (most: number, last: number) => (had ? Math.trunc(last / 2) : 0) + randInt(state, 2 * (most >> had) + 1) - (most >> had);
  plan.aim = plan.aim0;
  plan.power = plan.power0;
  plan.tx = plan.tx0;
  plan.fuse = plan.fuse0;
  plan.offAim = 0;
  plan.offPower = 0;
  // A tool is put where it is meant: a tunnel or a girder a few degrees out is no nearer a miss.
  if (spec.category !== 'tool') {
    if (spec.use === 'target') {
      plan.offAim = out(AIM_ERROR[level], team.offAim);
      plan.tx = plan.tx0 + plan.offAim;
    } else if (spec.aims) {
      plan.offAim = out(atRange(AIM_ERROR[level]), team.offAim);
      plan.aim = Math.max(-90, Math.min(90, plan.aim0 + eighths(plan.offAim)));
    }
    if (spec.use === 'charge') {
      plan.offPower = out(atRange(POWER_ERROR[level]), team.offPower);
      plan.power = Math.max(4, Math.min(CHARGE_TICKS, plan.power0 + eighths(plan.offPower)));
    }
    if (spec.fuse && had === 0 && randInt(state, 100) < FUSE_SLIP[level]) {
      const d = randInt(state, 2) ? 1 : -1;
      plan.fuse = plan.fuse0 + d < 1 || plan.fuse0 + d > 5 ? plan.fuse0 - d : plan.fuse0 + d;
    }
  }
  if (LAUNCHED[plan.weapon] && spec.use !== 'mark') {
    const at = predict(state, plan.weapon, me, plan.facing, plan.aim, plan.power, plan.fuse);
    if (at) {
      plan.tx = at.x;
      plan.ty = at.y;
    }
  }
}

function think(state: SlugsState, me: Slug, plan: CpuPlan, level: number): Input {
  if (me.mode !== 'stand' || state.using) return IDLE;
  if (plan.stage === 'shots') {
    const jobs = shotJobs(state, me, plan, level);
    if (plan.step < jobs.length) {
      // It searches in the wind it believes in; the shot then flies in the real one.
      const wind = state.wind;
      state.wind = plan.wind / WIND_FINE;
      jobs[plan.step++]();
      state.wind = wind;
      return IDLE;
    }
    if (plan.moves === 0 && state.timeLeft > 900 && wantsMove(state, me, plan)) {
      plan.stage = 'moves';
      plan.step = 0;
      plan.move = null;
      plan.moveScore = 2 * NO_SHOT;
      plan.quick = quickWorth(state, me);
      return IDLE;
    }
    if (plan.score < HIT) lastResort(state, me, plan, level);
    if (plan.score === NO_SHOT) return { keys: 0, act: { t: 'skip' } };
    plan.stage = 'check';
    plan.aim0 = plan.aim;
    plan.power0 = plan.power;
    plan.tx0 = plan.tx;
    plan.fuse0 = plan.fuse;
    plan.tries = 0;
    plan.target = targetOf(state, me, plan.tx, plan.ty);
    plan.boost = boostFor(state, me, plan);
    drawError(state, me, plan, level);
    return IDLE;
  }
  if (plan.stage === 'moves') {
    const tries = moveTries(state, me);
    if (plan.step < tries.length) {
      const t = tries[plan.step++];
      const to = tryMove(state, me, t);
      if (to && to.shot + to.extra > plan.moveScore && worthMoving(plan, to, riskCost(state, me, px(me.x), px(me.y)))) {
        plan.moveScore = to.shot + to.extra;
        plan.move = t.move;
        plan.dir = t.dir;
        plan.len = t.len;
        plan.moveAim = t.aim;
        plan.mx = t.x;
        plan.my = t.y;
      }
      return IDLE;
    }
    if (plan.move) {
      plan.stage = 'move';
      plan.moveT = 0;
      plan.flown = 0;
      return IDLE;
    }
    plan.moves++;
    plan.step = Number.MAX_SAFE_INTEGER;
    plan.stage = 'shots';
    return IDLE;
  }
  // 'check': try the shot as it will be fired; if it hurts its own side, draw the error again, then search without that weapon.
  const out = rehearseShot(state, me, plan);
  // A lapse is one it does not see coming, so trying the shot out stops only what would kill it.
  const lapse = plan.slip === 'blast' || plan.slip === 'ledge';
  if (!out.died && !out.stuck && (lapse || out.own === 0 || out.own * 2 <= out.enemy)) {
    remember(state, me, plan);
    plan.stage = 'aim';
    return IDLE;
  }
  plan.tries++;
  // A tool is not drawn again: it carries no error, so it would only go wrong the same way.
  if (plan.tries < REDRAWS && WEAPON[plan.weapon].category !== 'tool') {
    plan.boost = null;
    drawError(state, me, plan, level);
  } else if (plan.banned === null) {
    plan.banned = plan.weapon;
    plan.stage = 'shots';
    plan.step = 0;
    plan.score = NO_SHOT;
  } else {
    return { keys: 0, act: { t: 'skip' } };
  }
  return IDLE;
}

function aimInput(state: SlugsState, me: Slug, plan: CpuPlan): Input {
  if (state.phaseT < THINK_TICKS || me.mode !== 'stand' || state.using) return IDLE;
  const spec = WEAPON[plan.weapon];
  if (plan.boost && !(state.boost & BOOST[plan.boost])) {
    if (state.weapon !== plan.boost) return { keys: 0, act: { t: 'weapon', w: plan.boost } };
    return { keys: state.held & KEY.fire ? 0 : KEY.fire };
  }
  if (state.weapon !== plan.weapon) return { keys: 0, act: { t: 'weapon', w: plan.weapon } };
  if (plan.weapon === 'girder' && state.girderRot !== WALL_ROT) return { keys: 0, act: { t: 'girder', rot: WALL_ROT } };
  if (spec.fuse && state.fuse !== plan.fuse) return { keys: 0, act: { t: 'fuse', n: plan.fuse } };
  // predict() throws with the low bounce.
  if (spec.fuse && state.bounceHigh) return { keys: 0, act: { t: 'bounce' } };
  if (me.facing !== plan.facing) return { keys: plan.facing < 0 ? KEY.left : KEY.right };
  if (spec.use === 'target' || (spec.use === 'mark' && !state.mark)) return { keys: 0, act: { t: 'target', x: plan.tx, y: plan.ty } };
  if (spec.aims && me.aim < plan.aim) return { keys: KEY.up };
  if (spec.aims && me.aim > plan.aim) return { keys: KEY.down };
  if (spec.use === 'charge' || spec.use === 'mark') return state.charging && state.power >= plan.power ? IDLE : { keys: KEY.fire };
  return { keys: state.held & KEY.fire ? 0 : KEY.fire };
}

/**
 * Where to make for once it has fired: the least risky spot a walk either way reaches in the retreat, its
 * own shot's blast counting above everything else. The walks are stepped on a copy of the slug and stop at
 * a wall, a drop or a mine, so it never makes for somewhere it would not walk to.
 */
function refuge(state: SlugsState, me: Slug, plan: CpuPlan): number {
  const spec = WEAPON[plan.weapon];
  // With the 'blast' lapse it has forgotten the blast reaches it, and stands where it is.
  const reach = spec.crater === 0 || plan.slip === 'blast' ? 0 : (spec.crater + (SPRAY[plan.weapon]?.reach ?? 0)) * (state.boost & BOOST.double ? 2 : 1) + 24;
  const inBlast = (x: number, y: number) => Math.abs(plan.tx - x) < reach && Math.abs(plan.ty - y) < reach;
  const risk = (x: number, y: number) => perilAt(state, me, x, y) + (inBlast(x, y) ? BLAST_PERIL + reach - Math.abs(plan.tx - x) : 0);
  let best = px(me.x);
  let least = risk(px(me.x), px(me.y));
  // What it can walk in the time, less a moment to turn round: a regular slug's crawl is 26 px a second.
  const most = Math.trunc(((state.timeLeft - 8) * 26 * BUILD[me.build].walk) / 5000);
  for (const dir of [1, -1] as const) {
    // Out of its own blast it goes away from the point, never across it.
    if (inBlast(px(me.x), px(me.y)) && (plan.tx - px(me.x)) * dir > 0) continue;
    const s = { ...me };
    for (let gone = 1; gone <= most; gone++) {
      if (!stepAlong(state, s, dir, STEP_PX, false) || s.mode !== 'stand' || nearMine(state, s)) break;
      if (gone % 12 !== 0 && gone !== most) continue;
      const r = risk(px(s.x), px(s.y));
      // Better by more than a little, or it would shuffle about for nothing.
      if (r < least - 2) {
        least = r;
        best = px(s.x);
      }
    }
  }
  return best;
}

/** After firing, walk out of reach of where the shot is due to go off and on to safer ground, without walking off anything. */
function getClear(state: SlugsState, me: Slug, plan: CpuPlan): Input {
  if (me.mode !== 'stand' || state.using || state.remote >= 0) return IDLE;
  if (plan.slip === 'ledge') {
    // The lapse: it bolts from the nearest enemy without looking where the land ends.
    const foe = enemiesOf(state, me)[0];
    return (foe && walkOn(state, me, px(foe.x) < px(me.x) ? 1 : -1, true)) || IDLE;
  }
  if (plan.goX < 0) {
    plan.goX = refuge(state, me, plan);
    plan.dir = plan.goX < px(me.x) ? -1 : 1;
  }
  // A jump on the way may carry it past: then it stays where it came down.
  if ((plan.goX - px(me.x)) * plan.dir < 2) return IDLE;
  return walkOn(state, me, plan.dir) ?? IDLE;
}

function cpuInput(state: SlugsState, level: number): Input {
  const me = state.slugs[state.active];
  if (!me || !me.alive) return IDLE;
  if (state.phase === 'retreat') return state.plan ? getClear(state, me, state.plan) : IDLE;
  if (state.phase !== 'turn') return IDLE;
  if (!state.plan) state.plan = openPlan(state, me, level);
  const plan = state.plan;
  if (plan.stage === 'move') return moveInput(state, me, plan);
  if (plan.stage === 'aim') return aimInput(state, me, plan);
  return think(state, me, plan, level);
}

// --- The tick ---

export const isComputer = (team: Team) => team.control !== 'human';

export function advance(state: SlugsState, input: Input): void {
  state.events = [];
  state.tick++;
  state.phaseT++;
  // Nothing moves while slugs are placed, and the round clock has not started.
  if (state.phase === 'place') {
    placeTick(state, input);
    return;
  }
  // The round runs on the match clock, retreats and settling included, as the classic game's does.
  if (state.phase !== 'over') state.roundT++;
  const team = state.teams[state.activeTeam];

  if (state.phase === 'ready') {
    // A key held over from before the turn came round does not start it; a new press or an act does.
    const held = state.held;
    const pressed = input.keys & ~held;
    state.held = input.keys;
    const person = !isComputer(team);
    const started = person && (input.act !== undefined || (state.phaseT > 1 && pressed !== 0));
    if (started || state.phaseT >= (person ? READY_TICKS : CPU_READY_TICKS)) {
      state.phase = 'turn';
      state.phaseT = 0;
      // The press that starts the turn also counts in it.
      state.held = held;
    }
  }
  if (state.phase === 'turn' || state.phase === 'retreat') {
    const given = isComputer(team) ? cpuInput(state, team.control as number) : input;
    control(state, given);
    if (!state.charging && !state.using && state.remote < 0) state.timeLeft--;
    if (state.timeLeft <= 0) endTurn(state);
  }

  for (const slug of state.slugs) stepSlug(state, slug);
  zipTick(state);
  fixtureTick(state);

  // A shot leaves the list the moment it ends, before it goes off, and everything else
  // stays in it, so a blast pushes what is later in the list as well as what came before.
  for (const p of state.projs.slice()) {
    const fate = stepProj(state, p, true);
    if (fate === 'flying') continue;
    state.projs.splice(state.projs.indexOf(p), 1);
    if (fate === 'boom') goOff(state, p);
  }
  if (state.remote >= 0 && !state.projs.some((p) => p.id === state.remote)) state.remote = -1;

  const removed = new Set<Obj>();
  for (const o of state.objs.slice()) if (!stepObj(state, o)) removed.add(o);
  if (removed.size) state.objs = state.objs.filter((o) => !removed.has(o));

  if (state.phase === 'settle') {
    const busy =
      state.projs.length > 0 ||
      state.slugs.some((s) => s.alive && s.mode !== 'stand') ||
      state.objs.some((o) => !o.rest || o.fuse > 0 || (o.kind === 'barrel' && o.hp <= 0));
    state.quiet = busy ? 0 : state.quiet + 1;
    if (state.quiet >= QUIET_TICKS || state.phaseT > SETTLE_MOST) {
      // A slide over a pit narrower than dropAt's span can rock for ever (seed 1014, forts),
      // and deaths sends any slug not standing back here, so the turn would never end.
      if (state.phaseT > SETTLE_MOST) for (const s of state.slugs) if (s.alive && s.mode === 'slide') standStill(s);
      state.phase = 'tally';
      state.phaseT = 0;
    }
  } else if (state.phase === 'tally') {
    let counting = false;
    for (const slug of state.slugs) {
      const target = Math.max(0, slug.hp);
      if (slug.shown > target) {
        slug.shown--;
        counting = true;
      } else if (slug.shown < target) {
        slug.shown = target;
      }
    }
    if (!counting && state.phaseT > 10) {
      state.phase = 'deaths';
      state.phaseT = 0;
    }
  } else if (state.phase === 'deaths') {
    if (state.phaseT % DEATH_GAP === 0) {
      const dying = state.slugs.find((s) => s.alive && s.hp <= 0);
      if (dying) {
        dying.alive = false;
        state.events.push({ k: 'die', id: dying.id });
        // A team that gave up goes quietly: its pops would be a last attack, and could kill the winners.
        if (!state.teams[dying.team].out) explode(state, px(dying.x), px(dying.y), POP_DAMAGE, POP_CRATER, 50, 'pop');
      } else if (state.slugs.some((s) => s.alive && (s.mode !== 'stand' || Math.max(0, s.hp) !== s.shown)) || state.projs.length) {
        state.phase = 'settle';
        state.phaseT = 0;
        state.quiet = 0;
      } else {
        finishTurn(state);
      }
    }
  }
}

/** Seconds on the turn clock as shown: rounded up, so it reads 1 until the last tick. */
export const secondsLeft = (state: SlugsState) => Math.max(0, Math.ceil(state.timeLeft / 50));

export const teamHealth = (state: SlugsState, team: Team) => team.slugs.reduce((sum, id) => sum + Math.max(0, state.slugs[id].shown), 0);

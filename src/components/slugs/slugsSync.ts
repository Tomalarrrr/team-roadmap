// What keeps two clients' Slugs matches the same match.
//
// Swarm's lockstep (see swarmSync.ts), cut to fit a turn-based game. Every
// client runs the same rules from the same seed. Each seat writes only its own
// inputs, tick-stamped, and a promise `k`: nothing more will be added for a
// tick up to k. Nobody reports damage or a result; each client works it out.
//
// Only one team plays at a time, and the rules read the input of that team
// alone. So a tick waits on one seat at most: the active team's, when a person
// plays it on another machine. On this machine's own turn nothing is waited
// for and the match runs as the keys are pressed. On the computer's turn
// nothing is waited for either: its moves come from the state. On the other
// person's turn the match runs a little behind their promise, so that what
// arrives in bursts over the network plays back at an even speed.
//
// There is one state, not Swarm's confirmed and shown pair: the state never
// runs ahead of what is known, so there is nothing to take back. Only a second
// tab on the same seat can change inputs already run, and then the match is
// run again from the start (see takeRoom).
//
// A seat's inputs grow through the match, so old ones are sealed in chunks
// under h/ (see slugsApi) and each write carries only the newest.

import { advance, DEFAULT_OPTIONS, newGame, TICK_MS, WEAPONS } from '../../slugsGameLogic';
import type { Act, Control, FieldSize, Input, SlugEvent, SlugsOptions, SlugsState, TeamSetup } from '../../slugsGameLogic';
import { chunkKey, chunksIn, teamSeats } from '../../api/slugsApi';
import type { Seat, SeatWrite, SlugsMatch, SlugsRoom, SlugsSeatState } from '../../api/slugsApi';
import { BEAT_LIVE_MS, orderTick } from '../swarm/swarmSync';
import { MAP_DESIGN_IDS, MAP_DESIGNS } from '../../slugsMaps';
import type { MapDesignId } from '../../slugsMaps';
import { THEME_IDS } from './slugThemes';
import { computerTeamNames } from './teamNames';
import type { ThemeId } from './slugThemes';

// --- Settings ---

/**
 * The map knob's value for a design drawn from the game's seed, and the
 * ground knob's for the ground that design was drawn for. Both lie outside
 * the list places, so a client from before them refuses the room (reload)
 * rather than playing a different map from everyone else.
 */
export const RANDOM_MAP = 99;
export const MAP_GROUND = 99;

/**
 * What the host can choose, each from a short list so the database can hold
 * it as a number and a client can refuse one it does not know. `weapons`,
 * `ground` and `map` are stored as a place in their list.
 */
export const KNOBS = {
  perTeam: [1, 2, 3, 4, 5, 6, 7, 8],
  level: [1, 2, 3, 4, 5],
  ground: [MAP_GROUND, ...THEME_IDS.map((_, i) => i)],
  turnSeconds: [15, 20, 30, 45, 60, 90],
  startHp: [50, 100, 150, 200],
  windScale: [0, 50, 100, 150],
  mines: [0, 4, 8, 12],
  barrels: [0, 4, 8, 12],
  weapons: [0, 1],
  roundMinutes: [5, 10, 15, 20, 30],
  placing: [0, 1],
  map: [RANDOM_MAP, ...MAP_DESIGN_IDS.map((_, i) => i)],
  crates: [0, 1],
  sizes: [0, 1, 2, 3, 4, 5, 6],
  field: [0, 1, 2],
  gravity: [50, 100, 150],
  blast: [75, 100, 150],
  falls: [0, 100, 200],
  ammo: [0, 1],
  fixtures: [0, 1, 2],
  outfits: [0, 1, 2, 3],
} as const satisfies Record<string, readonly number[]>;

export type Knob = keyof typeof KNOBS;
export type Settings = Record<Knob, number>;

const WEAPON_SETS: readonly SlugsOptions['weapons'][] = ['classic', 'all'];
const PLACINGS: readonly SlugsOptions['placing'][] = ['auto', 'players'];
const SIZES: readonly SlugsOptions['sizes'][] = ['same', 'mixed', 'small', 'large', 'tiny', 'huge', 'wild'];
const FIELDS: readonly FieldSize[] = ['small', 'regular', 'large'];
const AMMOS: readonly SlugsOptions['ammo'][] = ['stocked', 'endless'];
const FIXTURES: readonly SlugsOptions['fixtures'][] = ['none', 'some', 'lots'];
const OUTFITS: readonly SlugsOptions['outfits'][] = ['team', 'mixed', 'ground', 'none'];

/**
 * What a room's empty `set` stands for. A room made now does not start from
 * these but from the host's own setup (settingsOf), which is Random by default;
 * these stay as they were so a room set up before Random reads as it did.
 */
export const DEFAULT_SETTINGS: Settings = {
  perTeam: 4,
  level: 3,
  ground: 0,
  turnSeconds: DEFAULT_OPTIONS.turnSeconds,
  startHp: DEFAULT_OPTIONS.startHp,
  windScale: DEFAULT_OPTIONS.windScale,
  mines: DEFAULT_OPTIONS.mines,
  barrels: DEFAULT_OPTIONS.barrels,
  weapons: WEAPON_SETS.indexOf(DEFAULT_OPTIONS.weapons),
  roundMinutes: DEFAULT_OPTIONS.roundMinutes,
  placing: PLACINGS.indexOf(DEFAULT_OPTIONS.placing),
  map: MAP_DESIGN_IDS.indexOf(DEFAULT_OPTIONS.map),
  // Rooms from before crates had none. A room with them on says so, and a client without crates refuses it.
  crates: 0,
  sizes: SIZES.indexOf(DEFAULT_OPTIONS.sizes),
  field: FIELDS.indexOf(DEFAULT_OPTIONS.field),
  gravity: DEFAULT_OPTIONS.gravity,
  blast: DEFAULT_OPTIONS.blast,
  falls: DEFAULT_OPTIONS.falls,
  ammo: AMMOS.indexOf(DEFAULT_OPTIONS.ammo),
  // Rooms from before fixtures had none: the same seed dresses no land for them.
  fixtures: FIXTURES.indexOf(DEFAULT_OPTIONS.fixtures),
  // Rooms from before outfits had a hat a team, and still read that way.
  outfits: OUTFITS.indexOf(DEFAULT_OPTIONS.outfits),
};

/** `key=value;...` for the settings that differ from the default, which is the shape the rules hold `m/set` to. */
export function encodeSettings(settings: Settings): string {
  return (Object.keys(KNOBS) as Knob[])
    .filter((knob) => settings[knob] !== DEFAULT_SETTINGS[knob])
    .map((knob) => `${knob}=${settings[knob]}`)
    .join(';');
}

declare const __SLUGS_RULES__: number;

/**
 * Which rules this client plays by: a hash of this code and the rules', worked
 * out by vite.config.ts. A tab left open across a deploy keeps the rules it
 * loaded, and on other rules the same inputs play a different match with
 * nothing to show it; in room 8WBG one screen ended the game while the other
 * played on. So a room's `set` carries the number of the client that set it,
 * and a client plays only a room carrying its own.
 */
export const RULES: number = __SLUGS_RULES__;

/** A room's `set` as the host writes it: the encoded settings, and the rules they are played by. */
export const stamped = (set: string): string => (set ? `${set};rules=${RULES}` : `rules=${RULES}`);

/** Whether a room was set up by a client on this client's rules. One set up before rooms said so was not. */
export const sameRules = (set: string | undefined): boolean =>
  Boolean(set?.split(';').includes(`rules=${RULES}`));

/** The settings a room's `set` stands for, or null when it holds one this client does not know. */
export function decodeSettings(set: string | undefined): Settings | null {
  const settings = { ...DEFAULT_SETTINGS };
  if (!set) return settings;
  for (const pair of set.split(';')) {
    const [knob, value] = pair.split('=');
    // Which rules, not a setting: sameRules reads it.
    if (knob === 'rules') continue;
    // Not `in`: that also matches `constructor` and the rest of Object's own names.
    if (!Object.hasOwn(KNOBS, knob)) return null;
    const n = Number(value);
    if (!(KNOBS[knob as Knob] as readonly number[]).includes(n)) return null;
    settings[knob as Knob] = n;
  }
  return settings;
}

/**
 * The design a game is played on. Random takes it from the game's seed, so
 * every client works out the same one and the host's next game draws again.
 * The seed is mixed first because the map is also built from it: the design
 * should not follow from the same bits that shape its ground.
 */
export function mapOf(settings: Settings, seed: number): MapDesignId {
  if (settings.map !== RANDOM_MAP) return MAP_DESIGN_IDS[settings.map];
  let h = Math.imul(seed ^ (seed >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return MAP_DESIGN_IDS[(h >>> 0) % MAP_DESIGN_IDS.length];
}

/**
 * The seed for a room's next game. On Random the host draws again until the
 * design differs from the one the last seed gave, so a room never plays the
 * same map twice running; every client still reads the design from the seed
 * alone, so the rules and older clients need nothing new.
 */
export function nextSeed(settings: Settings, last: number): number {
  const lastMap = mapOf(settings, last);
  for (;;) {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    if (settings.map !== RANDOM_MAP || mapOf(settings, seed) !== lastMap) return seed;
  }
}

export function optionsOf(settings: Settings, seed: number): SlugsOptions {
  return {
    ...DEFAULT_OPTIONS,
    turnSeconds: settings.turnSeconds,
    startHp: settings.startHp,
    windScale: settings.windScale,
    mines: settings.mines,
    barrels: settings.barrels,
    weapons: WEAPON_SETS[settings.weapons],
    roundMinutes: settings.roundMinutes,
    placing: PLACINGS[settings.placing],
    map: mapOf(settings, seed),
    crates: settings.crates === 1,
    sizes: SIZES[settings.sizes],
    field: FIELDS[settings.field],
    gravity: settings.gravity,
    blast: settings.blast,
    falls: settings.falls,
    ammo: AMMOS[settings.ammo],
    fixtures: FIXTURES[settings.fixtures],
    outfits: OUTFITS[settings.outfits],
  };
}

export const themeOf = (settings: Settings, seed: number): ThemeId =>
  settings.ground === MAP_GROUND ? MAP_DESIGNS[mapOf(settings, seed)].theme : THEME_IDS[settings.ground];

/** The options a room's knobs can carry; the rest are the rules' own online. */
type KnobOptions = Pick<SlugsOptions, 'turnSeconds' | 'startHp' | 'windScale' | 'mines' | 'barrels' | 'weapons' | 'roundMinutes' | 'placing' | 'crates' | 'sizes' | 'field' | 'gravity' | 'blast' | 'falls' | 'ammo' | 'fixtures' | 'outfits'>;

/**
 * A match setup in the local setup screen's terms. A room a person makes
 * starts from theirs, and what they pick as its host goes back into it.
 */
export interface MatchChoices {
  perTeam: number;
  level: 1 | 2 | 3 | 4 | 5;
  map: MapDesignId | 'random';
  ground: ThemeId | 'map';
  options: KnobOptions;
}

/** A room's settings for a setup; a part no knob offers is left at the default. */
export function settingsOf(choices: MatchChoices): Settings {
  const o = choices.options;
  const wanted: Settings = {
    perTeam: choices.perTeam,
    level: choices.level,
    ground: choices.ground === 'map' ? MAP_GROUND : THEME_IDS.indexOf(choices.ground),
    turnSeconds: o.turnSeconds,
    startHp: o.startHp,
    windScale: o.windScale,
    mines: o.mines,
    barrels: o.barrels,
    weapons: WEAPON_SETS.indexOf(o.weapons),
    roundMinutes: o.roundMinutes,
    placing: PLACINGS.indexOf(o.placing),
    map: choices.map === 'random' ? RANDOM_MAP : MAP_DESIGN_IDS.indexOf(choices.map),
    crates: o.crates ? 1 : 0,
    sizes: SIZES.indexOf(o.sizes),
    field: FIELDS.indexOf(o.field),
    gravity: o.gravity,
    blast: o.blast,
    falls: o.falls,
    ammo: AMMOS.indexOf(o.ammo),
    fixtures: FIXTURES.indexOf(o.fixtures),
    outfits: OUTFITS.indexOf(o.outfits),
  };
  const settings = { ...DEFAULT_SETTINGS };
  for (const knob of Object.keys(KNOBS) as Knob[]) {
    if ((KNOBS[knob] as readonly number[]).includes(wanted[knob])) settings[knob] = wanted[knob];
  }
  return settings;
}

/** A room's settings in the setup screen's terms, which every knob value has one in. */
export function choicesOf(settings: Settings): MatchChoices {
  return {
    perTeam: settings.perTeam,
    // decodeSettings and settingsOf only let a value of KNOBS.level through.
    level: settings.level as MatchChoices['level'],
    map: settings.map === RANDOM_MAP ? 'random' : MAP_DESIGN_IDS[settings.map],
    ground: settings.ground === MAP_GROUND ? 'map' : THEME_IDS[settings.ground],
    options: {
      turnSeconds: settings.turnSeconds,
      startHp: settings.startHp,
      windScale: settings.windScale,
      mines: settings.mines,
      barrels: settings.barrels,
      weapons: WEAPON_SETS[settings.weapons],
      roundMinutes: settings.roundMinutes,
      placing: PLACINGS[settings.placing],
      crates: settings.crates === 1,
      sizes: SIZES[settings.sizes],
      field: FIELDS[settings.field],
      gravity: settings.gravity,
      blast: settings.blast,
      falls: settings.falls,
      ammo: AMMOS[settings.ammo],
      fixtures: FIXTURES[settings.fixtures],
      outfits: OUTFITS[settings.outfits],
    },
  };
}

/** The teams of a match, in seat order, as the rules are given them. A computer's team is named from the game's seed. */
export function setupsOf(match: Pick<SlugsMatch, 'players' | 'cpu' | 'seed'>, level: number): TeamSetup[] {
  const seats = teamSeats(match);
  const dealt = computerTeamNames(match.seed, seats.length);
  return seats.map((seat, i) => {
    const player = match.players[seat];
    if (player) return { name: player.name.trim() || `Player ${seat.toUpperCase()}`, control: 'human' };
    return { name: dealt[i], control: level as Control };
  });
}

// --- Inputs as text ---
//
// One string per seat per game. Each entry is the ticks since the entry before
// it in base 36, then what happened: K and the keys held, or an act. Each
// entry is written only from the one before, so the inputs of a seat grow by
// adding to the end of the string, which is what the rules check a write
// against (`beginsWith`).

export interface Entry {
  tick: number;
  keys?: number;
  act?: Act;
}

const KEY_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_-';
const KEYS_MASK = KEY_CHARS.length - 1;
/**
 * A weapon's place in WEAPONS, one character. The first 36 are the base-36 digits they were before the
 * list outgrew them, so an input written then reads the same; capitals carry it on to 62.
 */
const WEAPON_CHARS = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** Three base-36 digits, for a target's x and y. */
const COORD_MOST = 36 ** 3 - 1;

/** The same shape the database rules hold `in`, `prev` and each chunk to (see database.rules.json). */
export const INPUT_SHAPE = /^([0-9a-z]{1,5}(K[0-9A-Za-z_-]|[JFRHBSX]|W[0-9a-zA-Z]|U[0-9a-z]|G[0-9a-z]|T[0-9a-z]{6}))*$/;

/** Most characters the rules let a seat's `in`, `prev` or a chunk hold. */
export const IN_MOST = 4096;
/** A seat's `in` is sealed into a chunk once the room holds this much of it. */
export const SEAL_AT = 1024;
/** Most chunks the rules let a seat seal in one game. */
export const CHUNKS_MOST = 1000;

const clampInt = (v: number, most: number) => Math.min(most, Math.max(0, Math.trunc(v)));
const b36 = (n: number, width = 1) => n.toString(36).padStart(width, '0');

/** An act as it reads back from its text, so this client runs the same act as every other. */
export function normalAct(act: Act): Act {
  switch (act.t) {
    case 'fuse':
      return { t: 'fuse', n: clampInt(act.n, 35) };
    case 'girder':
      return { t: 'girder', rot: clampInt(act.rot, 35) };
    case 'target':
      return { t: 'target', x: clampInt(act.x, COORD_MOST), y: clampInt(act.y, COORD_MOST) };
    default:
      return act;
  }
}

function actText(act: Act): string {
  switch (act.t) {
    case 'jump':
      return 'J';
    case 'flip':
      return 'F';
    case 'backjump':
      return 'R';
    case 'hop':
      return 'H';
    case 'bounce':
      return 'B';
    case 'skip':
      return 'S';
    case 'surrender':
      return 'X';
    case 'weapon': {
      const i = WEAPONS.indexOf(act.w);
      if (i < 0 || i >= WEAPON_CHARS.length) throw new Error(`weapon ${act.w} has no letter`);
      return `W${WEAPON_CHARS[i]}`;
    }
    case 'fuse':
      return `U${b36(clampInt(act.n, 35))}`;
    case 'girder':
      return `G${b36(clampInt(act.rot, 35))}`;
    case 'target':
      return `T${b36(clampInt(act.x, COORD_MOST), 3)}${b36(clampInt(act.y, COORD_MOST), 3)}`;
    default: {
      // A new act in the rules has to be given a letter here, and in INPUT_SHAPE and the rules' copy of it.
      const unknown: never = act;
      throw new Error(`act ${JSON.stringify(unknown)} has no letter`);
    }
  }
}

export function encodeEntry(entry: Entry, after: number): string {
  const body = entry.act ? actText(entry.act) : `K${KEY_CHARS[entry.keys! & KEYS_MASK]}`;
  return b36(entry.tick - after) + body;
}

/** `entries` after one at tick `after`, as text to add to the end of what is already written. */
export function encodeFrom(entries: readonly Entry[], after: number): string {
  let text = '';
  for (const entry of entries) {
    text += encodeEntry(entry, after);
    after = entry.tick;
  }
  return text;
}

export const encodeInputs = (entries: readonly Entry[]): string => encodeFrom(entries, 0);

/**
 * One entry of INPUT_SHAPE, matched where the last left off. INPUT_SHAPE run
 * over a whole game's joined chunks overflows the stack at a few million
 * characters, which anyone can write, so the joined text is read an entry at a time.
 */
const ENTRY = /([0-9a-z]{1,5})(K[0-9A-Za-z_-]|[JFRHBSX]|W[0-9a-zA-Z]|U[0-9a-z]|G[0-9a-z]|T[0-9a-z]{6})/y;

/** The entries `text` stands for, or null when it is not inputs. Anyone can write a seat, so this is read with care. */
export function parseInputs(text: string): Entry[] | null {
  if (text.length > IN_MOST * (CHUNKS_MOST + 1)) return null;
  const entries: Entry[] = [];
  let tick = 0;
  ENTRY.lastIndex = 0;
  while (ENTRY.lastIndex < text.length) {
    const at = ENTRY.exec(text);
    if (!at) return null;
    tick += parseInt(at[1], 36);
    const body = at[2];
    const kind = body[0];
    if (kind === 'K') {
      entries.push({ tick, keys: KEY_CHARS.indexOf(body[1]) });
      continue;
    }
    const simple = ({ J: 'jump', F: 'flip', R: 'backjump', H: 'hop', B: 'bounce', S: 'skip', X: 'surrender' } as const)[kind as 'J'];
    if (simple) {
      entries.push({ tick, act: { t: simple } });
      continue;
    }
    if (kind === 'T') {
      entries.push({ tick, act: { t: 'target', x: parseInt(body.slice(1, 4), 36), y: parseInt(body.slice(4, 7), 36) } });
      continue;
    }
    if (kind === 'W') {
      const w = WEAPON_CHARS.indexOf(body[1]);
      if (w >= WEAPONS.length) return null;
      entries.push({ tick, act: { t: 'weapon', w: WEAPONS[w] } });
      continue;
    }
    const n = parseInt(body[1], 36);
    if (kind === 'U') {
      entries.push({ tick, act: { t: 'fuse', n } });
    } else {
      entries.push({ tick, act: { t: 'girder', rot: n } });
    }
  }
  return entries;
}

const sameEntry = (a: Entry, b: Entry) => a.tick === b.tick && encodeEntry(a, a.tick) === encodeEntry(b, b.tick);

/** Whether a seat's state as read from the room is one a game can be run on. */
export function sound(state: SlugsSeatState): boolean {
  return (
    Number.isInteger(state.seq) &&
    Number.isInteger(state.game) &&
    Number.isInteger(state.k) &&
    state.k >= 0 &&
    Number.isInteger(state.n) &&
    state.n >= 0 &&
    state.n <= CHUNKS_MOST &&
    typeof state.in === 'string' &&
    state.in.length <= IN_MOST &&
    INPUT_SHAPE.test(state.in) &&
    (state.n === 0 || typeof state.prev === 'string')
  );
}

// --- One seat's inputs, read in tick order ---

interface SeatLog {
  text: string;
  entries: Entry[];
  /** Entries before this one have been read by `inputAt`. */
  at: number;
  /** The keys as of the last tick read. */
  keys: number;
}

const emptyLog = (): SeatLog => ({ text: '', entries: [], at: 0, keys: 0 });

/** The input for `tick`. Ticks are asked for in rising order: the log is read once through. */
function inputAt(log: SeatLog, tick: number): Input {
  let act: Act | undefined;
  while (log.at < log.entries.length && log.entries[log.at].tick <= tick) {
    const entry = log.entries[log.at];
    if (entry.keys !== undefined) log.keys = entry.keys;
    // Two acts are never written for one tick by this file; one written by
    // anything else is read the same way on every client: the first counts.
    else if (entry.tick === tick && !act) act = entry.act;
    log.at++;
  }
  return act ? { keys: log.keys, act } : { keys: log.keys };
}

// --- One game as one client runs it ---

export interface Lockstep {
  game: number;
  seed: number;
  /** Team i is played from seats[i]. */
  seats: Seat[];
  setups: TeamSetup[];
  perTeam: number;
  options: SlugsOptions;
  settings: Settings;
  /** This client's seat. */
  seat: Seat;
  state: SlugsState;
  logs: Partial<Record<Seat, SeatLog>>;
  /** Sealed chunks as far as this client has them, by seat and place. */
  chunks: Partial<Record<Seat, string[]>>;
  /** How many sealed chunks the room last said each seat has. One past that may be anyone's, and is not kept. */
  sealedTo: Partial<Record<Seat, number>>;
  /** Each other seat's promise in this game, as last read. */
  k: Partial<Record<Seat, number>>;
  /** Seats that left a game of more than two: the computer plays them from the tick after. */
  out: Partial<Record<Seat, number>>;
  /**
   * Seats whose inputs broke a promise or were replaced. Ticks already run
   * cannot be taken back on every client alike, so nothing more is read from
   * them: the match stands still on their turn until they are given up.
   */
  refused: Partial<Record<Seat, true>>;

  /**
   * The write of this seat that this client's inputs are built on, NO_WRITE
   * before the first. The first names it too: no write has that `seq`, so a
   * copy of the first that arrives late is refused like any other.
   */
  ownSeq: number;
  /** Every write of this client's in this game, oldest first: how it tells its own from another tab's. */
  sent: number[];
  /** The last tick this seat promised its inputs complete through. */
  promised: number;
  /** The promise the room holds for this seat as of `ownSeq`. */
  roomK: number;
  /**
   * Whether the room, as last read, is playing this game. The rules take a sealed
   * chunk only then: a seal sent after the result is refused, and the seat write
   * behind it never goes.
   */
  live: boolean;
  /** What the room holds for this seat as of `ownSeq`: the chunks sealed, the open part and the last sealed. */
  roomN: number;
  roomIn: string;
  roomPrev: string | undefined;
  /** Length of this seat's text that is sealed: chunks 0..roomN-1. */
  sealedLen: number;
  /** The last keys written for this seat, so only a change is written. */
  keys: number;
  /** The tick of this seat's last written act, so a second act goes on the tick after. */
  lastAct: number;
  /** The text as last sent, so a change to it is sent at once. */
  sentText: string;

  // Pacing.
  clock: number | null;
  budget: number;
  /** How far the other person's promise has jumped at each of the last reads that moved it, for the playback buffer. */
  jumps: number[];
  /** Events of ticks run since the screen last asked. */
  pending: SlugEvent[];
  /** The highest tick whose events the screen has been given: a run again from the start gives none of them twice. */
  shownTo: number;
  /** Times the match was run again from the start. Each run makes a new terrain array, which is what tells the scene to repaint the land. */
  reruns: number;
}

const NO_WRITE = 0;

export const OTHER_RULES = 'This game was set up on a different version of Slugs. Reload the page, and start a new game.';

/**
 * A new game's lockstep, before anything has been heard or sent. Throws on
 * settings this client does not know, or a room set up on other rules: the
 * game cannot be run the same as on a client that does.
 */
export function newLockstep(match: SlugsMatch, seat: Seat): Lockstep {
  const settings = decodeSettings(match.set);
  if (!settings) throw new Error('This room was set up by a newer version of Slugs. Reload the page.');
  if (!sameRules(match.set)) throw new Error(OTHER_RULES);
  const seats = teamSeats(match);
  const setups = setupsOf(match, settings.level);
  const options = optionsOf(settings, match.seed);
  const state = newGame(match.seed, setups, settings.perTeam, options);
  const logs: Partial<Record<Seat, SeatLog>> = {};
  for (const each of seats) if (match.players[each]) logs[each] = emptyLog();
  return {
    game: match.game,
    seed: match.seed,
    seats,
    setups,
    perTeam: settings.perTeam,
    options,
    settings,
    seat,
    state,
    logs,
    chunks: {},
    sealedTo: {},
    k: {},
    out: {},
    refused: {},
    ownSeq: NO_WRITE,
    sent: [],
    promised: 0,
    roomK: 0,
    live: false,
    roomN: 0,
    roomIn: '',
    roomPrev: undefined,
    sealedLen: 0,
    keys: 0,
    lastAct: -1,
    sentText: '',
    clock: null,
    budget: 0,
    jumps: [],
    // `newGame` already raised the first turn's events.
    pending: state.events.slice(),
    shownTo: 0,
    reruns: 0,
  };
}

const ownLog = (ls: Lockstep) => ls.logs[ls.seat]!;

/** The seat the next tick waits on: a person playing the active team, or null when the rules read nobody's input. */
export function waitsOn(ls: Lockstep): Seat | null {
  const { state } = ls;
  if (state.phase !== 'place' && state.phase !== 'ready' && state.phase !== 'turn' && state.phase !== 'retreat') return null;
  const seat = ls.seats[state.activeTeam];
  if (state.teams[state.activeTeam].control !== 'human') return null;
  const out = ls.out[seat];
  if (out !== undefined && state.tick >= out) return null;
  return seat;
}

/** Whether every input of the next tick is known. */
export function canStep(ls: Lockstep): boolean {
  if (ls.state.phase === 'over') return false;
  const seat = waitsOn(ls);
  return seat === null || seat === ls.seat || (ls.k[seat] ?? 0) > ls.state.tick;
}

/** Run one tick. Only when canStep. */
function step(ls: Lockstep): void {
  const { state } = ls;
  // A seat that left is handed to the computer on the first tick after its
  // last promise, which every client reaches with the same state: nobody can
  // run that seat's turn past its promise until then.
  for (const [seat, from] of Object.entries(ls.out) as [Seat, number][]) {
    const team = state.teams[ls.seats.indexOf(seat)];
    if (state.tick >= from && team.control === 'human') team.control = ls.settings.level as Control;
  }
  const seat = waitsOn(ls);
  advance(state, seat ? inputAt(ls.logs[seat]!, state.tick + 1) : { keys: 0 });
}

/** Run the match again from its start up to where it was, giving none of the replayed ticks' events. */
function rerun(ls: Lockstep): void {
  const to = ls.state.tick;
  ls.state = newGame(ls.seed, ls.setups, ls.perTeam, ls.options);
  for (const log of Object.values(ls.logs)) {
    log.at = 0;
    log.keys = 0;
  }
  while (ls.state.tick < to && canStep(ls)) step(ls);
  ls.pending = [];
  ls.reruns++;
}

/**
 * This seat's inputs once what the room holds for it is taken in: `mine`
 * itself when that changes nothing. Otherwise the room's come first, as the
 * other clients have them, and after them whatever this client gave that the
 * room's promise still leaves room for, as Swarm's withStored does. An input
 * dropped there is one a second tab on the seat was overtaken on.
 */
export function withStored(mine: Entry[], kept: Entry[], k: number): Entry[] {
  let shared = 0;
  while (shared < mine.length && shared < kept.length && sameEntry(mine[shared], kept[shared])) shared++;
  const unsent = mine.slice(shared);
  if (shared === kept.length && unsent.every((entry) => entry.tick > k)) return mine;
  // Not before the room's last either: the text can only count forward.
  const last = kept.length ? kept[kept.length - 1].tick : 0;
  return [...kept, ...unsent.filter((entry) => entry.tick > k && entry.tick >= last)];
}

/**
 * Whether a read of the room shows a write of this tab's older than one it
 * knows has landed since (Swarm's `behind`). Going back to it would get the
 * next write refused.
 */
function behind(ls: Lockstep, seen: number): boolean {
  return seen < ls.ownSeq && ls.sent.includes(seen) && ls.sent.includes(ls.ownSeq);
}

/** A seat's sealed chunks 0..n-1, from what this client has or the room read; undefined while one is missing. */
function chunksOf(ls: Lockstep, room: SlugsRoom, seat: Seat, { n, prev }: SlugsSeatState): string[] | undefined {
  const known = (ls.chunks[seat] ??= []);
  ls.sealedTo[seat] = n;
  const read = chunksIn(room, ls.game, seat);
  for (let i = known.length; i < n; i++) {
    const text = read?.[chunkKey(i)];
    if (typeof text !== 'string' || text.length > IN_MOST || !INPUT_SHAPE.test(text)) return undefined;
    known.push(text);
  }
  // The seat itself says what its last chunk holds, and the rules hold it to
  // that. The chunk may be a stranger's, or a second tab's that was overtaken.
  if (n > 0 && prev !== undefined) known[n - 1] = prev;
  return known.slice(0, n);
}

/** Add chunks fetched on their own (getChunks), so the next read of the room can use them. */
export function addChunks(ls: Lockstep, seat: Seat, byKey: Record<string, string>): void {
  const known = (ls.chunks[seat] ??= []);
  for (let text = byKey[chunkKey(known.length)]; typeof text === 'string' && known.length < (ls.sealedTo[seat] ?? 0); text = byKey[chunkKey(known.length)]) {
    if (text.length > IN_MOST || !INPUT_SHAPE.test(text)) return;
    known.push(text);
  }
}

const PLAYBACK_JUMPS = 8;

/**
 * Take in a read of the room. Returns the seats whose sealed chunks this
 * client does not have yet: they are fetched, and the room taken in again.
 *
 * The room's copy of this seat's own inputs is read as well as the others'. A
 * tab that was reloaded starts with none and has to take them back, and the
 * same seat open in a second tab is giving inputs this one has not seen;
 * either way the other clients are running them.
 */
export function takeRoom(ls: Lockstep, room: SlugsRoom): Seat[] {
  const missing: Seat[] = [];
  let late = false;
  ls.live = room.m.status === 'playing' && room.m.game === ls.game;
  if (room.m.game === ls.game && room.m.out) {
    for (const seat of ls.seats) {
      const from = room.m.out[seat];
      if (from === undefined || ls.out[seat] !== undefined) continue;
      ls.out[seat] = from;
      // Ticks run past the hand-over were run on this seat's own inputs, which the others do not count.
      if (from < ls.state.tick) late = true;
    }
  }
  for (const seat of ls.seats) {
    const log = ls.logs[seat];
    const stored = room.s?.[seat];
    if (!log || !stored || stored.game !== ls.game) continue;
    if (seat !== ls.seat && ls.refused[seat]) continue;
    if (!sound(stored)) {
      if (seat !== ls.seat) refuse(ls, seat);
      continue;
    }
    if (seat === ls.seat) {
      if (stored.seq === ls.ownSeq || behind(ls, stored.seq)) continue;
      const chunks = chunksOf(ls, room, seat, stored);
      if (!chunks) {
        missing.push(seat);
        continue;
      }
      const kept = parseInputs(chunks.join('') + stored.in);
      if (!kept) continue;
      takeOwn(ls, stored, chunks, kept);
      continue;
    }
    if (stored.k < (ls.k[seat] ?? 0)) continue;
    const chunks = chunksOf(ls, room, seat, stored);
    if (!chunks) {
      missing.push(seat);
      continue;
    }
    const text = chunks.join('') + stored.in;
    const before = ls.k[seat] ?? 0;
    if (text !== log.text) {
      // An older read than one already taken in: reads and writes cross on the wire.
      if (log.text.startsWith(text) && stored.k <= before) continue;
      const entries = parseInputs(text);
      // A seat's text only grows, and only with inputs after its last promise.
      if (!entries || !text.startsWith(log.text) || entries.slice(log.entries.length).some((entry) => entry.tick <= before)) {
        refuse(ls, seat);
        continue;
      }
      log.text = text;
      log.entries = entries;
    }
    if (stored.k > before) {
      ls.jumps.push(stored.k - before);
      if (ls.jumps.length > PLAYBACK_JUMPS) ls.jumps.shift();
    }
    ls.k[seat] = stored.k;
  }
  for (const seat of ls.seats) {
    const from = ls.out[seat];
    // No more is read from it, so its promise stops short of the hand-over: the inputs taken are all there are.
    if (ls.refused[seat] && from !== undefined) ls.k[seat] = from;
  }
  if (late) rerun(ls);
  return missing;
}

function refuse(ls: Lockstep, seat: Seat): void {
  console.warn(`[Slugs] Seat ${seat} changed inputs it had already given; no more are taken from it`);
  ls.refused[seat] = true;
}

function takeOwn(ls: Lockstep, stored: SlugsSeatState, chunks: string[], kept: Entry[]): void {
  const log = ownLog(ls);
  ls.ownSeq = stored.seq;
  ls.promised = Math.max(ls.promised, stored.k);
  ls.roomK = stored.k;
  ls.roomN = stored.n;
  ls.roomIn = stored.in;
  ls.roomPrev = stored.prev;
  ls.sealedLen = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = withStored(log.entries, kept, stored.k);
  if (merged === log.entries) return;
  let differ = 0;
  while (differ < merged.length && differ < log.entries.length && sameEntry(merged[differ], log.entries[differ])) differ++;
  const first = Math.min(merged[differ]?.tick ?? Infinity, log.entries[differ]?.tick ?? Infinity);
  const storedText = chunks.join('') + stored.in;
  log.text = storedText + encodeFrom(merged.slice(kept.length), kept.length ? kept[kept.length - 1].tick : 0);
  log.entries = merged;
  const lastKeys = [...merged].reverse().find((entry) => entry.keys !== undefined);
  ls.keys = lastKeys?.keys ?? 0;
  const lastAct = [...merged].reverse().find((entry) => entry.act);
  ls.lastAct = lastAct?.tick ?? -1;
  // Entries the reader has passed may have changed under it.
  if (first <= ls.state.tick) rerun(ls);
  else log.at = Math.min(log.at, differ);
}

/** Whether this machine plays the team whose turn it is. */
export function myTurn(ls: Lockstep): boolean {
  return waitsOn(ls) === ls.seat;
}

/**
 * Write down what this machine is pressing. Keys are written whenever they
 * change; an act only on this seat's turn, when the rules would read it. The
 * input is turned down when it would not fit what a seat may store: past that
 * every write would be refused and the seat's promise would stop moving.
 */
export function record(ls: Lockstep, input: Input): void {
  const { state } = ls;
  if (state.phase === 'over') return;
  const log = ownLog(ls);
  const lastTick = log.entries.length ? log.entries[log.entries.length - 1].tick : 0;
  const keys = input.keys & KEYS_MASK;
  if (keys !== ls.keys) {
    add(ls, { tick: orderTick(state.tick + 1, ls.promised, state.tick, lastTick), keys });
  }
  if (input.act && myTurn(ls)) {
    const last = log.entries.length ? log.entries[log.entries.length - 1].tick : 0;
    add(ls, { tick: orderTick(state.tick + 1, ls.promised, state.tick, Math.max(last, ls.lastAct + 1)), act: normalAct(input.act) });
  }
}

function add(ls: Lockstep, entry: Entry): void {
  const log = ownLog(ls);
  const after = log.entries.length ? log.entries[log.entries.length - 1].tick : 0;
  const text = encodeEntry(entry, after);
  if (log.text.length + text.length - ls.sealedLen - (sealDue(ls) ? ls.roomIn.length : 0) > IN_MOST) return;
  log.text += text;
  log.entries.push(entry);
  if (entry.keys !== undefined) ls.keys = entry.keys;
  else ls.lastAct = entry.tick;
}

const sealDue = (ls: Lockstep) => ls.live && ls.roomIn.length >= SEAL_AT && ls.roomN < CHUNKS_MOST;

/** A chunk to seal before a seat write, at its place among the seat's chunks. */
export interface Seal {
  index: number;
  text: string;
}

/**
 * What this seat writes now, and the chunk to seal first when the room holds
 * enough of its inputs. Sending it is a promise, so it is made here and not
 * when the write lands.
 */
export function sending(ls: Lockstep, seq: number): { write: SeatWrite; seal?: Seal } {
  ls.promised = Math.max(ls.promised, ls.state.tick);
  ls.sent.push(seq);
  const text = ownLog(ls).text;
  ls.sentText = text;
  let n = ls.roomN;
  let prev = ls.roomPrev;
  let from = ls.sealedLen;
  let seal: Seal | undefined;
  if (sealDue(ls)) {
    seal = { index: n, text: ls.roomIn };
    n += 1;
    prev = ls.roomIn;
    from += ls.roomIn.length;
  }
  // Once this seat is handed to the computer, the rules refuse a promise past the
  // tick it was handed over at: a tab that slept through it would be refused for ever.
  const out = ls.out[ls.seat];
  const write: SeatWrite = {
    seq,
    game: ls.game,
    k: out === undefined ? ls.promised : Math.min(ls.promised, out),
    n,
    in: text.slice(from),
    ...(prev !== undefined && { prev }),
    base: ls.ownSeq,
  };
  return seal ? { write, seal } : { write };
}

/** The chunk is in the room: this client can count on it. */
export function sealed(ls: Lockstep, seal: Seal): void {
  const known = (ls.chunks[ls.seat] ??= []);
  if (known.length === seal.index) known.push(seal.text);
}

/** A write of this seat's has landed. Unless the room moved on from what it was built on, it is now what the next one builds on. */
export function landed(ls: Lockstep, write: SeatWrite): void {
  if (ls.ownSeq !== write.base) return;
  ls.ownSeq = write.seq;
  ls.roomK = write.k;
  if (write.n > ls.roomN) ls.sealedLen += ls.roomIn.length;
  ls.roomN = write.n;
  ls.roomIn = write.in;
  ls.roomPrev = write.prev;
}

/**
 * Whether the room holds every input of this seat's that the match has run on.
 * A result recorded before it does would leave the other client waiting for
 * inputs that, with this client gone to the lobby, never come.
 */
export function inputsHeld(ls: Lockstep): boolean {
  return ls.roomK >= Math.min(ls.state.tick, ls.out[ls.seat] ?? Infinity) && ownLog(ls).text.length === ls.sealedLen + ls.roomIn.length;
}

/**
 * What a seat writes while it is not running a game: the lobby's heartbeat.
 * In a game it repeats what the room holds for it, as Swarm's restingReport
 * does: saying "no game" there would withdraw inputs the other client has
 * run. A finished game's are kept too, for a client still playing its end.
 */
export function restingReport(match: Pick<SlugsMatch, 'game'>, stored: SlugsSeatState | undefined, seq: number): SeatWrite {
  if (match.game > 0 && stored?.game === match.game && sound(stored)) {
    return {
      seq,
      game: stored.game,
      k: stored.k,
      n: stored.n,
      in: stored.in,
      ...(stored.prev !== undefined && { prev: stored.prev }),
      base: stored.seq,
    };
  }
  return { seq, game: 0, k: 0, n: 0, in: '' };
}

/** Swarm's: on this seat's turn a write goes at least this often in ticks, so the other client can run on. */
export const REPORT_EVERY = 4;

/** Whether this seat should write now, given when it last did. */
export function reportDue(ls: Lockstep, sinceLastMs: number): boolean {
  if (sinceLastMs >= BEAT_LIVE_MS) return true;
  if (ls.state.phase === 'over') return !inputsHeld(ls);
  if (!myTurn(ls)) return false;
  return ownLog(ls).text !== ls.sentText || ls.state.tick - ls.promised >= REPORT_EVERY;
}

// --- Pacing ---

/**
 * Most ticks one frame runs while keeping time: a second's worth. A hidden tab
 * is run from a timer the browser holds to once a second, and on this seat's
 * turn the other client is waiting on it.
 */
const FRAME_MOST = 50;
/** Most ticks one frame runs while catching up: a reload deep into a match, or a long wait ending. About 60ms of rules on a laptop. */
const CATCH_UP_MOST = 1000;
/** Behind the furthest promise by this much, the match is caught up at full speed instead of played. 5 seconds. */
const CATCH_UP_FROM = 250;
/** Bounds on how far behind the other person's promise their turn is played. 0.12 to 1 second. */
const BUFFER_LEAST = 6;
const BUFFER_MOST = 50;

/** How many ticks behind the other person's promise their turn is played: as much as their promise has jumped lately. */
export function bufferOf(ls: Lockstep): number {
  return Math.min(BUFFER_MOST, Math.max(BUFFER_LEAST, ...ls.jumps));
}

/** The furthest tick any seat still listened to has promised. */
function horizon(ls: Lockstep): number {
  return Math.max(ls.promised, ...ls.seats.map((seat) => (ls.refused[seat] ? 0 : (ls.k[seat] ?? 0))));
}

/** Whether this client is far enough behind the rest to hurry. */
export const catchingUp = (ls: Lockstep) => canStep(ls) && horizon(ls) - ls.state.tick > CATCH_UP_FROM && !(myTurn(ls) && ls.state.tick >= ls.promised);

/**
 * Bring the match up to `now` (a local clock in ms) on the inputs known, and
 * hand back the state with every event since the last call in
 * `state.events`. Time is this machine's own: a tick waits only for an input
 * not yet known, so no clock is shared and none can step back between clients.
 */
export function frame(ls: Lockstep, now: number, input: Input): SlugsState {
  const elapsed = ls.clock === null ? 0 : Math.max(0, now - ls.clock);
  ls.clock = now;
  record(ls, input);

  const { state } = ls;
  const waiting = waitsOn(ls);
  let rate = 1;
  if (waiting !== null && waiting !== ls.seat) {
    const lag = (ls.k[waiting] ?? 0) - state.tick;
    const buffer = bufferOf(ls);
    rate = lag < buffer ? 0.8 : lag > 2 * buffer ? 1.5 : 1;
  }
  ls.budget = Math.min(ls.budget + (elapsed / TICK_MS) * rate, FRAME_MOST);
  const lag = horizon(ls) - state.tick;
  let owed = lag > CATCH_UP_FROM ? Math.min(lag, CATCH_UP_MOST) : 0;

  while (canStep(ls)) {
    // Nobody has seen this seat's turn past its own promise, so however far the
    // others have promised, its player is owed the time to play it.
    if (owed >= 1 && !(myTurn(ls) && ls.state.tick >= ls.promised)) {
      owed -= 1;
      ls.budget = Math.min(ls.budget, 1);
    } else if (ls.budget >= 1) ls.budget -= 1;
    else break;
    step(ls);
    if (ls.state.tick > ls.shownTo) {
      ls.pending.push(...ls.state.events);
      ls.shownTo = ls.state.tick;
    }
  }
  // Time spent waiting is not owed afterwards: the match resumes at its own pace.
  if (!canStep(ls)) ls.budget = Math.min(ls.budget, 1);

  ls.state.events = ls.pending;
  ls.pending = [];
  return ls.state;
}

/** Stand still: the time until the next frame that runs is not owed, and nothing pressed meanwhile is recorded. */
export function hold(ls: Lockstep): SlugsState {
  ls.clock = null;
  ls.state.events = ls.pending;
  ls.pending = [];
  return ls.state;
}

/** Whether the next tick waits on a person and every promise the room holds has been run. */
export function atEnd(ls: Lockstep): boolean {
  return waitsOn(ls) !== null && ls.state.tick >= horizon(ls);
}

/** The result as this client's own state has it: a seat, 'draw', or null while the match is on. */
export function resultOf(ls: Lockstep): Seat | 'draw' | null {
  const { state } = ls;
  if (state.phase !== 'over') return null;
  return state.winner === null ? 'draw' : ls.seats[state.winner];
}


// Slugs: the popup, the setup screen, and the battle's controls and readouts.
// The battlefield itself is drawn by slugsScene.ts (Phaser), which is imported
// only when a match starts so the engine is downloaded only by people who play.

import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BOOST, BUILD, CRATE_HEALTH, DEFAULT_OPTIONS, FIELD_W, KEY, TEAM_COLORS, WEAPON, WEAPONS, WIND_MOST, canPickWeapon, isComputer, secondsLeft, teamHealth, buildHp,
} from '../../slugsGameLogic';
import type { Act, BoostId, Build, Control, FieldSize, Input, SlugsOptions, SlugsState, TeamSetup, WeaponCategory, WeaponId } from '../../slugsGameLogic';
import { MAP_DESIGN_IDS, MAP_DESIGNS } from '../../slugsMaps';
import type { MapDesignId } from '../../slugsMaps';
import type { GameDriver } from './driver';
import { localDriver } from './localDriver';
import { MapPicker } from './MapPicker';
import { computerTeamNames, dealTeamNames } from './teamNames';
import { ICON_PX, iconOf, PORTRAIT_PX, portraitOf } from './menuArt';
import { netNote, spokenNote } from './netNote';
import { teamHatOf } from './slugOutfits';
import type { OnlineDriver, OnlineStatus } from './onlineDriver';
import { THEMES, THEME_IDS } from './slugThemes';
import { tallyEvents, type Tally } from './slugsTally';
import type { ThemeId } from './slugThemes';
import type { LobbyInfo } from './SlugsLobby';
import type { MatchChoices } from './slugsSync';
import type { Battlefield } from './slugsScene';
import styles from './SlugsGame.module.css';

// The lobby pulls in the room code and its database calls; only people who play online download it.
const SlugsLobby = lazy(() => import('./SlugsLobby').then((m) => ({ default: m.SlugsLobby })));

type Mode = 'cpu' | 'local' | 'online';

interface Settings {
  mode: Mode;
  names: string[];
  perTeam: number;
  level: 1 | 2 | 3 | 4 | 5;
  /** A design, or a different one drawn for each match. */
  map: MapDesignId | 'random';
  /** A ground, or the one the match's design was drawn for. */
  ground: ThemeId | 'map';
  /** The match options but the map, which `map` chooses. */
  options: Omit<SlugsOptions, 'map'>;
}

interface Match {
  id: number;
  driver: GameDriver;
  theme: ThemeId;
  /** Set for a match shared online, which ends, and is replayed, through the lobby. */
  online: OnlineDriver | null;
}

const DEFAULT_NAMES = ['Red', 'Blue', 'Green', 'Yellow', 'Pink', 'Teal'];
const MOST_TEAMS = 6;

const CATEGORY_NAME: Record<WeaponCategory, string> = {
  explosive: 'Explosives',
  firearm: 'Guns',
  melee: 'Close combat',
  special: 'Specials',
  tool: 'Getting about',
  utility: 'Utilities',
};
const CATEGORY_ORDER: WeaponCategory[] = ['explosive', 'firearm', 'melee', 'special', 'tool', 'utility'];
const CLASSIC_COUNT = WEAPONS.filter((w) => WEAPON[w].classic).length;
const ALL_COUNT = WEAPONS.filter((w) => WEAPON[w].ammo !== 0).length;

/** The weapons a match was stocked with, less those only found in crates. */
const inSet = (w: WeaponId, set: SlugsOptions['weapons']) => (set === 'all' || WEAPON[w].classic) && WEAPON[w].ammo !== 0;

const KEY_BITS: Record<string, number> = {
  ArrowLeft: KEY.left,
  ArrowRight: KEY.right,
  ArrowUp: KEY.up,
  ArrowDown: KEY.down,
  ' ': KEY.fire,
  Shift: KEY.fine,
};

/** The one key the game lets through to the page: Cmd+K (Ctrl+K) opens search on top of it. */
const opensSearch = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key === 'k';

/**
 * A team's colour is its place in the list, so a team still called by a colour is renamed
 * to its new place's colour when one before it goes; a name someone typed is kept.
 */
// eslint-disable-next-line react-refresh/only-export-components -- for the setup tests, as hudOf is for the HUD ones
export function withoutTeam(names: string[], gone: number): string[] {
  return names.filter((_, k) => k !== gone).map((name, k) => (DEFAULT_NAMES.includes(name.trim()) ? DEFAULT_NAMES[k] : name));
}

const newSeed = () => (Math.random() * 0x100000000) >>> 0;

/**
 * The name each computer's team is dealt from the match's seed, and null for a person's team. A computer
 * plays under it while its own name is its colour or blank; the setup shows it in the name box, so the
 * name seen there is the one played under.
 */
function dealtNames(settings: Settings, seed: number): (string | null)[] {
  const dealt = computerTeamNames(seed, settings.names.length);
  return settings.names.map((_, i) => (settings.mode === 'cpu' && i > 0 ? dealt[i] : null));
}

function setupsOf(settings: Settings, seed: number): TeamSetup[] {
  const dealt = dealtNames(settings, seed);
  return settings.names.map((name, i) => {
    const typed = name.trim() === DEFAULT_NAMES[i] ? '' : name.trim();
    return {
      name: typed || dealt[i] || DEFAULT_NAMES[i],
      control: (dealt[i] === null ? 'human' : settings.level) as Control,
    };
  });
}

// --- What the readouts show, worked out from the state each frame and only re-rendered when it changes ---

/** Why a weapon cannot be picked now; null when it can. */
type PickWait = 'placing' | 'theirs' | 'busy' | 'between shots' | 'used' | null;

interface TeamBar {
  name: string;
  colour: string;
  hp: number;
  out: boolean;
}

interface Hud {
  teams: TeamBar[];
  most: number;
  clock: number | null;
  /** As it blows in this match: the Wind setting scales the rolled wind. */
  wind: number;
  /** The strongest wind this match's setting allows. */
  windMost: number;
  slug: string;
  team: string;
  colour: string;
  mine: boolean;
  cpu: boolean;
  weapon: WeaponId;
  ammo: number;
  fuse: number | null;
  bounce: 'high' | 'low' | null;
  aim: number | null;
  girder: number | null;
  marked: boolean | null;
  set: SlugsOptions['weapons'];
  sudden: boolean;
  over: boolean;
  winner: string | null;
  /** Slugs are being placed before the first turn. */
  placing: boolean;
  wait: PickWait;
  /** Whether the rules take a skip or a surrender from this machine now. Placing takes a skip only, and settling neither. */
  canSkip: boolean;
  canSurrender: boolean;
  /** Stock of the team the weapons panel shows: the playing team when it is this machine's, else this machine's own. */
  stock: number[];
  /** Utilities switched on this turn, as BOOST bits. */
  boost: number;
}

function pickWait(state: SlugsState, mine: boolean): PickWait {
  if (state.phase === 'place') return 'placing';
  if (!mine) return 'theirs';
  const can = canPickWeapon(state);
  return can === true ? null : can;
}

// eslint-disable-next-line react-refresh/only-export-components -- for the HUD tests; an edit to this file reloads the page in development, as a component-only one would not
export function hudOf(state: SlugsState, mine: readonly number[]): Hud {
  const team = state.teams[state.activeTeam];
  const slug = state.slugs[state.active];
  const spec = WEAPON[state.weapon];
  const timed = state.phase === 'place' || state.phase === 'ready' || state.phase === 'turn' || state.phase === 'retreat';
  const isMine = mine.includes(state.activeTeam);
  const own = isMine ? team : state.teams[mine.find((i) => !state.teams[i].out) ?? state.activeTeam];
  return {
    teams: state.teams.map((t) => ({ name: t.name, colour: TEAM_COLORS[t.color], hp: teamHealth(state, t), out: t.out })),
    // Health crates can take a team past where it started, and a bar clipped at full would hide its losses.
    most: Math.max(...state.teams.map((t) => t.slugs.reduce((sum, id) => sum + buildHp(state.opts.startHp, state.slugs[id].build), 0)), ...state.teams.map((t) => teamHealth(state, t))),
    clock: timed ? secondsLeft(state) : null,
    wind: Math.sign(state.wind) * Math.round((Math.abs(state.wind) * state.opts.windScale) / 100),
    windMost: Math.round((WIND_MOST * state.opts.windScale) / 100),
    slug: slug?.name ?? '',
    team: team.name,
    colour: TEAM_COLORS[team.color],
    mine: isMine,
    cpu: isComputer(team),
    weapon: state.weapon,
    ammo: team.ammo[state.weapon],
    fuse: spec.fuse ? state.fuse : null,
    bounce: spec.fuse && spec.use === 'charge' && state.weapon !== 'sticky' ? (state.bounceHigh ? 'high' : 'low') : null,
    aim: spec.aims && slug ? slug.aim : null,
    girder: state.weapon === 'girder' ? state.girderRot : null,
    marked: spec.use === 'mark' ? state.mark !== null : null,
    set: state.opts.weapons,
    sudden: state.sudden,
    over: state.phase === 'over',
    winner: state.phase === 'over' && state.winner !== null ? state.teams[state.winner].name : null,
    placing: state.phase === 'place',
    wait: pickWait(state, isMine),
    canSkip: isMine && (state.phase === 'place' || state.phase === 'ready' || state.phase === 'turn' || state.phase === 'retreat'),
    canSurrender: isMine && (state.phase === 'ready' || state.phase === 'turn' || state.phase === 'retreat'),
    stock: WEAPONS.map((w) => own.ammo[w]),
    boost: state.boost,
  };
}

const BOOST_IDS = Object.keys(BOOST) as BoostId[];
const boostNames = (bits: number) => BOOST_IDS.filter((w) => bits & BOOST[w]).map((w) => WEAPON[w].name).join(', ');

/** What the turn's crates gave, said at the top as it happens; null when no crate was opened. */
function crateNote(state: SlugsState): string | null {
  const gift = state.events.find((e) => e.k === 'gift');
  if (!gift || gift.k !== 'gift') return null;
  return `${state.slugs[gift.id].name} found ${gift.what === 'health' ? `${CRATE_HEALTH} health` : WEAPON[gift.what].name}`;
}

/**
 * Keeps last frame's arrays where they have not changed, so the memoised readouts
 * that take them skip re-rendering while only the aim or the clock moves.
 */
function sameShape(prev: Hud | null, next: Hud): Hud {
  if (!prev) return next;
  const teams = JSON.stringify(prev.teams) === JSON.stringify(next.teams) ? prev.teams : next.teams;
  const stock = prev.stock.every((n, i) => n === next.stock[i]) ? prev.stock : next.stock;
  return { ...next, teams, stock };
}

// --- The end card ---

/** Ticks into a match before which a screen's first frame still counts as seeing it from the start. */
const TALLY_FROM_TICK = 5;

interface Summary {
  name: string;
  colour: string;
  shots: number | null;
  dealt: number | null;
  left: number;
  of: number;
}

function summaryOf(state: SlugsState, tally: Tally | null): Summary[] {
  const counted = tally?.whole ?? false;
  return state.teams.map((t, i) => ({
    name: t.name,
    colour: TEAM_COLORS[t.color],
    shots: counted ? tally!.shots[i] : null,
    dealt: counted ? tally!.dealt[i] : null,
    left: t.slugs.filter((id) => state.slugs[id].alive).length,
    of: t.slugs.length,
  }));
}

// --- The readouts ---

/** How soon a second Enter or Backspace must follow the first to make the other jump. */
const DOUBLE_PRESS_MS = 250;

/** The few seconds a change of turn, weapon, fuse or bounce stays written at the top. */
const FLASH_MS = 1800;

/** What a change from the last readout is worth saying; null when nothing worth a word changed. */
function flashFor(prev: Hud | null, next: Hud): string | null {
  if (!prev || prev.slug !== next.slug || prev.team !== next.team) {
    return `${next.slug}, ${next.team}${next.cpu ? ' (computer)' : ''}`;
  }
  // Using a utility puts the weapon back too; what was switched on is the news.
  if (next.boost & ~prev.boost) return `${boostNames(next.boost & ~prev.boost)} on`;
  if (prev.weapon !== next.weapon) return `${WEAPON[next.weapon].name}${next.ammo >= 0 ? `, ${next.ammo} left` : ''}`;
  if (prev.fuse !== next.fuse && next.fuse !== null) return `Fuse ${next.fuse} s`;
  if (prev.bounce !== next.bounce && next.bounce) return `Bounce ${next.bounce}`;
  if (prev.wait !== 'between shots' && next.wait === 'between shots') return 'Second shot';
  return null;
}

/** The last seconds of a turn are set heavier and inverted: noticed, without an alarm colour. */
const CLOCK_LATE = 5;

const Clock = memo(function Clock({ seconds }: { seconds: number }) {
  const late = seconds <= CLOCK_LATE;
  return (
    <span className={`${styles.clock} ${late ? styles.clockLate : ''}`} role="timer" aria-label={`${seconds} seconds left in the turn`}>
      {seconds}
    </span>
  );
});

/** The wind arrow's track: the full-strength arrow's length, so the plate keeps its width as the wind changes. */
const WIND_TRACK = 44;
const WIND_SHORTEST = 8;

/**
 * One arrow pointing the way the wind blows, starting from the side it blows from and longer with
 * strength, and the strength as a number: direction, size and the exact figure, read at a glance.
 */
const Wind = memo(function Wind({ wind, most }: { wind: number; most: number }) {
  const strength = Math.abs(wind);
  const label = wind === 0 ? 'No wind' : `Wind ${strength} of ${most}, blowing ${wind < 0 ? 'left' : 'right'}`;
  const tip = Math.round(WIND_SHORTEST + ((strength - 1) * (WIND_TRACK - WIND_SHORTEST)) / (most - 1));
  const step = strength <= most * 0.3 ? styles.windSoft : strength >= most * 0.8 ? styles.windHeed : '';
  return (
    <div className={styles.wind} role="img" aria-label={label} title={label}>
      <svg className={`${styles.windTrack} ${step}`} width={WIND_TRACK} height="12" viewBox={`0 0 ${WIND_TRACK} 12`} aria-hidden>
        {strength > 0 && (
          <g fill="currentColor" stroke="currentColor" transform={wind < 0 ? `translate(${WIND_TRACK} 0) scale(-1 1)` : undefined}>
            <path d={`M1 6H${tip - 5}`} strokeWidth="2" strokeLinecap="round" />
            <path d={`M${tip} 6L${tip - 6} 1.5V10.5Z`} strokeWidth="1" strokeLinejoin="round" />
          </g>
        )}
      </svg>
      <span className={`${styles.windNum} ${step}`}>{strength}</span>
    </div>
  );
});

const TeamBars = memo(function TeamBars({ teams, most }: { teams: TeamBar[]; most: number }) {
  return (
    <div className={styles.teams}>
      {teams.map((t) => (
        <div key={t.name + t.colour} className={`${styles.teamRow} ${t.out ? styles.teamOut : ''}`}>
          <span className={styles.teamName} style={{ color: t.colour }}>{t.name}</span>
          <span className={styles.teamTrack}>
            <span className={styles.teamFill} style={{ transform: `scaleX(${t.hp / most})`, background: t.colour }} />
          </span>
        </div>
      ))}
    </div>
  );
});

// --- The weapons panel ---

interface WeaponGroup {
  category: WeaponCategory;
  list: WeaponId[];
}

/** The match's weapons, and any other the team has found in a crate and not yet used. */
const groupsFor = (set: SlugsOptions['weapons'], stock: readonly number[]): WeaponGroup[] =>
  CATEGORY_ORDER.map((category) => ({
    category,
    list: WEAPONS.filter((w, i) => WEAPON[w].category === category && (inSet(w, set) || stock[i] !== 0)),
  })).filter((g) => g.list.length > 0);

/** Arrow-key moves over the grid: along a row (and on to the next), or up and down a category keeping the column. */
function moveCursor(groups: WeaponGroup[], from: WeaponId, key: string): WeaponId {
  const flat = groups.flatMap((g) => g.list);
  const at = Math.max(0, flat.indexOf(from));
  if (key === 'ArrowLeft') return flat[(at - 1 + flat.length) % flat.length];
  if (key === 'ArrowRight') return flat[(at + 1) % flat.length];
  const row = groups.findIndex((g) => g.list.includes(from));
  if (row < 0) return flat[0];
  const col = groups[row].list.indexOf(from);
  const next = groups[(row + (key === 'ArrowDown' ? 1 : -1) + groups.length) % groups.length];
  return next.list[Math.min(col, next.list.length - 1)];
}

const WAIT_NOTE: Record<Exclude<PickWait, null>, (team: string) => string> = {
  placing: () => 'Slugs are still being placed. Pick once your first turn starts.',
  theirs: (team) => `${team} is playing. You can look now and pick on your turn.`,
  busy: () => 'Finish this move to change weapon.',
  'between shots': () => 'Fire the second shot first.',
  used: () => 'This turn’s attack is used. Pick again next turn.',
};

const stockText = (left: number) => (left < 0 ? 'Unlimited' : left === 0 ? 'None left' : `${left} left`);

export const WeaponPanel = memo(function WeaponPanel({
  set, stock, weapon, wait, canSkip, canSurrender, team, cursor, onCursor, onPick, onSkip, onSurrender, onHelp,
}: {
  set: SlugsOptions['weapons'];
  stock: number[];
  weapon: WeaponId;
  wait: PickWait;
  canSkip: boolean;
  canSurrender: boolean;
  team: string;
  cursor: WeaponId;
  onCursor: (w: WeaponId) => void;
  onPick: (w: WeaponId) => void;
  onSkip: () => void;
  onSurrender: () => void;
  /** Set on a touch screen, which has no ? key. */
  onHelp?: () => void;
}) {
  const [hover, setHover] = useState<WeaponId | null>(null);
  // The description follows whichever moved last: an arrow press drops the hover until the pointer enters another cell.
  const [hoverCursor, setHoverCursor] = useState(cursor);
  if (hoverCursor !== cursor) {
    setHoverCursor(cursor);
    setHover(null);
  }
  const cells = useRef(new Map<WeaponId, HTMLButtonElement>());
  // The arrow keys move a cursor the game's key handler owns; focus follows it so the ring shows where it is.
  useEffect(() => {
    cells.current.get(cursor)?.focus({ preventScroll: true });
  }, [cursor]);
  const shown = hover ?? cursor;
  const shownLeft = stock[WEAPONS.indexOf(shown)];
  return (
    <div className={styles.panel} role="dialog" aria-label="Weapons">
      {wait && <p className={styles.panelNote}>{WAIT_NOTE[wait](team)}</p>}
      <div className={styles.weaponRows}>
        {groupsFor(set, stock).map(({ category, list }) => (
          <div key={category} className={styles.weaponRow} role="group" aria-label={CATEGORY_NAME[category]}>
            <span className={styles.groupName}>{CATEGORY_NAME[category]}</span>
            <div className={styles.weaponCells}>
              {list.map((w) => {
                const left = stock[WEAPONS.indexOf(w)];
                const blocked = wait !== null || left === 0;
                return (
                  <button
                    key={w}
                    data-weapon={w}
                    ref={(el) => {
                      if (el) cells.current.set(w, el);
                      else cells.current.delete(w);
                    }}
                    className={`${styles.weaponCell} ${weapon === w && wait !== 'theirs' && wait !== 'placing' ? styles.weaponOn : ''} ${left === 0 ? styles.weaponEmpty : ''}`}
                    aria-disabled={blocked}
                    aria-label={`${WEAPON[w].name}, ${stockText(left).toLowerCase()}`}
                    onClick={() => {
                      if (!blocked) onPick(w);
                    }}
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerEnter={() => setHover(w)}
                    onPointerLeave={() => setHover(null)}
                    onFocus={() => onCursor(w)}
                  >
                    <img className={styles.weaponIcon} src={iconOf(w)} alt="" width={ICON_PX} height={ICON_PX} />
                    <span className={styles.weaponName}>{WEAPON[w].name}</span>
                    {left >= 0 && <span className={styles.weaponLeft}>{left}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className={styles.desc}>
        <span className={styles.strong}>{WEAPON[shown].name}</span>
        <span className={styles.muted}> {stockText(shownLeft)}. </span>
        {WEAPON[shown].desc}
      </p>
      <div className={styles.panelFoot} data-foot>
        <span className={styles.panelKeys}>Arrows move, Enter picks, Esc closes</span>
        {onHelp && (
          <button className={styles.textBtn} onClick={onHelp} onMouseDown={(e) => e.preventDefault()}>
            Controls
          </button>
        )}
        <button className={styles.textBtn} disabled={!canSkip} onClick={onSkip} onMouseDown={(e) => e.preventDefault()}>
          Skip this turn
        </button>
        <button className={styles.textBtn} disabled={!canSurrender} onClick={onSurrender} onMouseDown={(e) => e.preventDefault()}>
          Surrender
        </button>
      </div>
    </div>
  );
});

// --- The end card ---

function EndCard({
  title, summary, online, onRematch, onSetup, onLobby,
}: {
  title: string;
  summary: Summary[] | null;
  online: boolean;
  onRematch: () => void;
  onSetup: () => void;
  onLobby: () => void;
}) {
  const counted = summary?.some((s) => s.shots !== null) ?? false;
  return (
    <div className={styles.centre} role="dialog" aria-label="Match over">
      <span className={styles.centreTitle}>{title}</span>
      {summary && (
        <table className={styles.summary}>
          <thead>
            <tr>
              <th scope="col">Team</th>
              {counted && <th scope="col">Shots</th>}
              {counted && <th scope="col">Damage dealt</th>}
              <th scope="col">Slugs left</th>
            </tr>
          </thead>
          <tbody>
            {summary.map((s) => (
              <tr key={s.name + s.colour}>
                <th scope="row">
                  <span className={styles.dot} style={{ background: s.colour }} />
                  {s.name}
                </th>
                {counted && <td>{s.shots}</td>}
                {counted && <td>{s.dealt}</td>}
                <td>{s.left} of {s.of}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {online ? (
        <div className={styles.buttonRow}>
          <button className={styles.primaryBtn} onClick={onLobby} autoFocus>Back to the room</button>
        </div>
      ) : (
        <div className={styles.buttonRow}>
          <button className={styles.secondaryBtn} onClick={onSetup}>Change the setup</button>
          <button className={styles.primaryBtn} onClick={onRematch} autoFocus>Rematch</button>
        </div>
      )}
    </div>
  );
}

// --- The battle ---

interface Controls {
  held: number;
  /** Keys pressed since the last tick ran, so a tap shorter than a tick is still seen by the rules. */
  latched: number;
  acts: Act[];
}

/** How often an online match's connection and the other seats are looked at for the readouts. */
const NET_EVERY_MS = 500;

/** Says who left only when that is why it ended: a result this screen could not play out to is a forfeit with nobody gone. */
function forfeitTitle({ winner, mine }: NonNullable<OnlineStatus['result']>, others: OnlineStatus['others']): string {
  if (others.length > 0 && others.every((o) => o.state === 'left')) {
    return `${others.map((o) => o.name).join(' and ')} left the match${mine ? ': you win' : ''}`;
  }
  if (mine) return 'The match is over: you win';
  if (winner === 'draw') return 'The match is over: a draw';
  const won = others.find((o) => o.seat === winner);
  return won ? `The match is over: ${won.name} wins` : 'The match is over';
}

const ALL_KEYS = Object.values(KEY).reduce((all, bit) => all | bit, 0);

function TouchHelp({ onClose }: { onClose: () => void }) {
  return (
    <>
      <dl className={styles.keys}>
        <dt>← →</dt><dd>Crawl, or turn round; in a jump, steer</dd>
        <dt>↑ ↓</dt><dd>Aim; with Fine on, more slowly</dd>
        <dt>Fire</dt><dd>Hold to charge, let go to fire</dd>
        <dt>Jump</dt><dd>Leap forward; tap twice, leap back</dd>
        <dt>Hop</dt><dd>Straight up; tap twice, backflip</dd>
        <dt>Jetpack</dt><dd>↑ ← → thrust; Fire switches it off</dd>
        <dt>Rope</dt><dd>↑ ↓ climb, ← → swing, Fire or Jump lets go</dd>
        <dt>Parachute</dt><dd>Picked, Fire while falling opens it</dd>
        <dt>Tap</dt><dd>Pick the spot, for anything called in or marked</dd>
        <dt>Drag, pinch</dt><dd>Move and zoom the view</dd>
      </dl>
      <div className={styles.panelFoot}>
        <button className={styles.textBtn} onClick={onClose}>Close</button>
      </div>
    </>
  );
}

/** The bars' plates take clicks meant for the field, and with them the right-click that opens the weapons there. */
const noMenu = (e: React.MouseEvent) => e.preventDefault();

const noMouseFocus = (e: React.MouseEvent) => e.preventDefault();

function Battle({
  match, onRematch, onSetup, onLeave, onLobby, leaving, onAskLeave, onKeepPlaying,
}: {
  match: Match;
  onRematch: () => void;
  onSetup: () => void;
  onLeave: () => void;
  onLobby: () => void;
  /** The leave question is owned by the popup, because its close button asks it too. */
  leaving: boolean;
  onAskLeave: () => void;
  onKeepPlaying: () => void;
}) {
  const battleEl = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const cover = useRef({ top: 0, bottom: 0 });
  const battleRef = useRef<Battlefield | null>(null);
  const controls = useRef<Controls>({ held: 0, latched: 0, acts: [] });
  const [hud, setHud] = useState<Hud | null>(null);
  const hudKey = useRef('');
  // The key handler reads the latest readouts without being re-attached each time they change.
  const hudRef = useRef<Hud | null>(null);
  const lastState = useRef<SlugsState | null>(null);
  const tally = useRef<Tally | null>(null);
  const [loadError, setLoadError] = useState('');
  const [weaponsOpen, setWeaponsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [touch, setTouch] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const [fine, setFine] = useState(false);
  const fineRef = useRef(false);
  const [cursor, setCursor] = useState<WeaponId>('bazooka');
  // A question and the end card take the screen: the panels, pads and field behind them answer nothing.
  const questionOpen = useRef(false);
  // One panel at a time: both open from the same corner and the later one would cover the other.
  const toggleWeapons = useCallback(() => {
    if (questionOpen.current) return;
    setHelpOpen(false);
    setWeaponsOpen((open) => {
      if (!open && hudRef.current) setCursor(hudRef.current.weapon);
      return !open;
    });
  }, []);
  const toggleHelp = useCallback(() => {
    setWeaponsOpen(false);
    setHelpOpen((open) => !open);
  }, []);
  const [net, setNet] = useState<OnlineStatus | null>(null);

  useEffect(() => {
    const online = match.online;
    if (!online) return;
    let key = '';
    const look = () => {
      const next = online.status();
      const nextKey = JSON.stringify(next);
      if (nextKey === key) return;
      key = nextKey;
      setNet(next);
    };
    look();
    const timer = window.setInterval(look, NET_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [match.online]);

  // The host started the next game while this screen still showed the last: the lobby hands it over.
  useEffect(() => {
    if (net?.next) onLobby();
  }, [net?.next, onLobby]);

  const forfeit = net?.result?.forfeit ? net.result : null;
  // Played here against two or more computers, a player whose teams are all out would otherwise
  // watch the computers finish it with nothing to do; online, the match is everyone's and plays on.
  const knockedOut = Boolean(!match.online && hud && !hud.over && match.driver.mine.length > 0 && match.driver.mine.every((i) => hud.teams[i].out));
  const ended = Boolean(net?.result?.ended);
  const over = Boolean(hud?.over || forfeit || ended || knockedOut);
  const note = net && hud ? netNote(net, hud.teams.length) : null;
  const goable = net && !over ? net.others.find((o) => o.mayGo) : undefined;
  const [askGo, setAskGo] = useState(false);
  const [goError, setGoError] = useState('');
  // They came back, or the match ended, while the question was open.
  const asking = askGo && goable !== undefined && !leaving;
  useEffect(() => {
    if (!goable) setAskGo(false);
  }, [goable]);
  const askToGo = useCallback(() => {
    controls.current.held = 0;
    setGoError('');
    setWeaponsOpen(false);
    setHelpOpen(false);
    setAskGo(true);
  }, []);
  const goOn = () => {
    match.online!.goOnWithout(goable!.seat).then(
      () => setAskGo(false),
      (err: Error) => {
        console.warn('[Slugs] Could not go on without the stalled seat:', err);
        setGoError('That did not get through. Try again.');
      }
    );
  };
  questionOpen.current = leaving || over || asking;
  fineRef.current = fine;

  // Said once at the top when it changes, then gone: the slug's own label and the aim line carry the rest.
  const [flash, setFlash] = useState<{ text: string; n: number; ms: number } | null>(null);
  const flashPrev = useRef<Hud | null>(null);
  // With no keys on screen, the first turn of one's own says where to find them.
  const toldKeys = useRef(false);
  useEffect(() => {
    if (!hud || hud.over) return;
    const text = flashFor(flashPrev.current, hud);
    flashPrev.current = hud;
    if (!text) return;
    if (hud.mine && !toldKeys.current && window.matchMedia('(pointer: fine)').matches) {
      toldKeys.current = true;
      setFlash((f) => ({ text: `${text}. Press ? for the keys`, n: (f?.n ?? 0) + 1, ms: FLASH_MS * 2 }));
    } else {
      setFlash((f) => ({ text, n: (f?.n ?? 0) + 1, ms: FLASH_MS }));
    }
  }, [hud]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), flash.ms);
    return () => clearTimeout(t);
  }, [flash]);

  // A finished match has nothing to lose, so the close button needs no question. One that ends with
  // the question up drops the question instead: its answer was never given, and the end card is next.
  const wasOver = useRef(over);
  useEffect(() => {
    if (leaving && over) (wasOver.current ? onLeave : onKeepPlaying)();
    wasOver.current = over;
  }, [leaving, over, onLeave, onKeepPlaying]);

  // Asked whether to leave, a player at this machine should not lose turn time deciding.
  useEffect(() => {
    match.driver.hold?.(leaving);
  }, [match.driver, leaving]);

  const act = useCallback((a: Act) => {
    if (!questionOpen.current) controls.current.acts.push(a);
  }, []);

  /**
   * Lets keys go that the player did not. Letting fire go shoots, so a charge is lowered first, which picking
   * the weapon in hand does. Online the state here can be a press behind, so that is sent for any held fire.
   */
  const drop = useCallback((bits: number) => {
    const c = controls.current;
    const s = lastState.current;
    if (c.held & bits & KEY.fire && s?.phase === 'turn' && match.driver.mine.includes(s.activeTeam)) c.acts.unshift({ t: 'weapon', w: s.weapon });
    c.held &= ~bits;
    c.latched &= ~bits;
  }, [match.driver]);
  useEffect(() => {
    if (leaving) drop(ALL_KEYS);
  }, [leaving, drop]);

  // The scene reads how much of the canvas the HUD strips cover every frame; measured
  // here only when they change size, and handed over through a ref so no frame re-renders.
  // The same figures place the weapons panel between the strips, as CSS variables.
  useEffect(() => {
    const box = battleEl.current!;
    const top = topRef.current!;
    const bottom = bottomRef.current!;
    const measure = () => {
      const b = box.getBoundingClientRect();
      // Neither strip may claim more than half the canvas, so a misplaced one cannot hide every label.
      const half = b.height / 2;
      const next = {
        top: Math.round(Math.min(half, Math.max(0, top.getBoundingClientRect().bottom - b.top))),
        bottom: Math.round(Math.min(half, Math.max(0, b.bottom - bottom.getBoundingClientRect().top))),
      };
      cover.current = next;
      box.style.setProperty('--hud-top', `${next.top}px`);
      box.style.setProperty('--hud-bottom', `${next.bottom}px`);
    };
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    watch.observe(top);
    watch.observe(bottom);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const field = fieldRef.current!;
    let cancelled = false;
    let battle: Battlefield | null = null;
    import('./slugsScene')
      .then(({ startBattlefield }) => {
        if (cancelled) return;
        battle = startBattlefield(field, {
          driver: match.driver,
          theme: match.theme,
          input(): Input {
            const c = controls.current;
            const keys = c.held | c.latched;
            return { keys: fineRef.current && keys & (KEY.up | KEY.down) ? keys | KEY.fine : keys, act: c.acts.shift() };
          },
          delivered() {
            controls.current.latched = 0;
          },
          act,
          menu: toggleWeapons,
          hudCover: () => cover.current,
          // Online, the lockstep keeps running while a replay would hold this screen, so the turn clock would run out under it.
          replays: () => !match.online,
          frame(state) {
            lastState.current = state;
            tally.current ??= {
              shots: state.teams.map(() => 0),
              dealt: state.teams.map(() => 0),
              whole: state.tick <= TALLY_FROM_TICK,
              playing: state.activeTeam,
            };
            tallyEvents(tally.current, state);
            const found = crateNote(state);
            if (found) setFlash((f) => ({ text: found, n: (f?.n ?? 0) + 1, ms: FLASH_MS }));
            const next = hudOf(state, match.driver.mine);
            // The end card counts what the readouts don't show, such as slugs still to pop after a surrender.
            const key = JSON.stringify([next, summaryOf(state, tally.current)]);
            if (key !== hudKey.current) {
              hudKey.current = key;
              const shared = sameShape(hudRef.current, next);
              hudRef.current = shared;
              setHud(shared);
            }
          },
        });
        battleRef.current = battle;
      })
      .catch((err: Error) => setLoadError(`The battlefield could not load: ${err.message}`));
    return () => {
      cancelled = true;
      battle?.destroy();
      battleRef.current = null;
    };
  }, [match, act, toggleWeapons]);

  const pick = useCallback((w: WeaponId) => {
    act({ t: 'weapon', w });
    setWeaponsOpen(false);
  }, [act]);

  // Worms' jumps: Enter leaps forward and twice leaps back; Backspace hops straight up and twice flips over
  // backwards. So a first press waits DOUBLE_PRESS_MS to learn whether a second is coming, as in Worms.
  const pendingJump = useRef<{ key: string; timer: number } | null>(null);
  const jumpKey = useCallback((key: string) => {
    const single: Act = key === 'Enter' ? { t: 'jump' } : { t: 'hop' };
    const double: Act = key === 'Enter' ? { t: 'backjump' } : { t: 'flip' };
    const p = pendingJump.current;
    if (p) {
      clearTimeout(p.timer);
      pendingJump.current = null;
      if (p.key === key) {
        act(double);
        return;
      }
      act(p.key === 'Enter' ? { t: 'jump' } : { t: 'hop' });
    }
    pendingJump.current = {
      key,
      timer: window.setTimeout(() => {
        pendingJump.current = null;
        act(single);
      }, DOUBLE_PRESS_MS),
    };
  }, [act]);
  useEffect(() => () => {
    if (pendingJump.current) clearTimeout(pendingJump.current.timer);
  }, []);

  // Keys: captured before the roadmap's own shortcuts see them, and stopped there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const c = controls.current;
      const bit = KEY_BITS[e.key];
      // A key let go anywhere is let go: one held as Cmd+K moved focus to search would otherwise stay held.
      if (e.type === 'keyup' && bit) c.held &= ~bit;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (opensSearch(e)) return;
      e.stopPropagation();
      if (e.type === 'keyup') return;
      // macOS sends no keyup for a key let go while Cmd is down.
      if (e.key === 'Meta') drop(ALL_KEYS);
      // Alt+Left goes back a page.
      if (bit && e.altKey) e.preventDefault();
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Holding a key is one press: what it did may have put something else under it. Only the panel's cursor runs on.
      if (e.repeat && !(weaponsOpen && e.key.startsWith('Arrow'))) {
        e.preventDefault();
        return;
      }
      // A question on screen takes the keyboard: its buttons answer Enter and Space, and nothing moves behind it.
      if (leaving || asking) {
        if (e.key === 'Escape') {
          if (leaving) onKeepPlaying();
          else setAskGo(false);
        }
        if (e.key === 'Tab') {
          // Kept to the question's own buttons: what is behind it cannot be used yet.
          e.preventDefault();
          const buttons = [...battleEl.current!.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button')];
          const at = buttons.indexOf(document.activeElement as HTMLButtonElement) + (e.shiftKey ? -1 : 1);
          buttons[(at + buttons.length) % buttons.length].focus();
        }
        return;
      }
      // So does the end card: Rematch and the way out answer Enter, Space and Tab as on any page, and Esc goes back to setup.
      if (over) {
        if (e.key === 'Escape' && e.type === 'keydown' && !match.online) onSetup();
        return;
      }
      if (weaponsOpen && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const h = hudRef.current;
        if (!h) return;
        const groups = groupsFor(h.set, h.stock);
        const foot = [...battleEl.current!.querySelectorAll<HTMLButtonElement>('[data-foot] button:not(:disabled)')];
        const at = foot.findIndex((b) => b === document.activeElement);
        if (at >= 0 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          foot[(at + (e.key === 'ArrowRight' ? 1 : foot.length - 1)) % foot.length].focus();
        } else if (at >= 0) {
          const to = e.key === 'ArrowUp' ? cursor : moveCursor(groups, cursor, e.key);
          battleEl.current!.querySelector<HTMLButtonElement>(`[data-weapon="${to}"]`)?.focus();
        } else if (e.key === 'ArrowDown' && foot.length > 0 && groups[groups.length - 1].list.includes(cursor)) {
          foot[0].focus();
        } else {
          setCursor((w) => moveCursor(groups, w, e.key));
        }
        return;
      }
      if (weaponsOpen && (e.key === 'Enter' || e.key === ' ')) {
        // Skip and Surrender, reached with the arrows, answer as buttons do.
        if ((document.activeElement as HTMLElement | null)?.closest('[data-foot]')) return;
        e.preventDefault();
        const h = hudRef.current;
        if (h && h.wait === null && h.stock[WEAPONS.indexOf(cursor)] !== 0) pick(cursor);
        return;
      }
      if (bit) {
        e.preventDefault();
        c.held |= bit;
        c.latched |= bit;
        return;
      }
      if (e.key === 'Escape') {
        if (weaponsOpen) setWeaponsOpen(false);
        else if (helpOpen) setHelpOpen(false);
        else if (!hudRef.current?.over) onAskLeave();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        toggleWeapons();
        return;
      }
      if (e.key === '?') {
        toggleHelp();
        return;
      }
      if ((e.key === 'e' || e.key === 'E') && goable) {
        e.preventDefault();
        askToGo();
        return;
      }
      if (e.key === 'Enter' && hudRef.current?.placing) {
        e.preventDefault();
        if (hudRef.current.canSkip) act({ t: 'skip' });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Backspace') {
        e.preventDefault();
        jumpKey(e.key);
      } else if (e.key >= '1' && e.key <= '5') {
        act({ t: 'fuse', n: Number(e.key) });
      } else if (e.key === 'b' || e.key === 'B') {
        act({ t: 'bounce' });
      } else if ((e.key === '+' || e.key === '=') && hudRef.current?.bounce === 'low') {
        // Worms' keys: + sets the bounce high and - low, where B only swaps it.
        act({ t: 'bounce' });
      } else if (e.key === '-' && hudRef.current?.bounce === 'high') {
        act({ t: 'bounce' });
      } else if ((e.key === 'r' || e.key === 'R') && hudRef.current?.girder != null) {
        act({ t: 'girder', rot: (hudRef.current.girder + 1) % 8 });
      }
    };
    // A key let go while the window was not looking would otherwise stay held.
    const onBlur = () => drop(ALL_KEYS);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [act, drop, jumpKey, pick, cursor, leaving, asking, goable, askToGo, over, weaponsOpen, helpOpen, toggleWeapons, toggleHelp, onAskLeave, onKeepPlaying, onSetup, match.online]);

  const hold = (bit: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      if (questionOpen.current) return;
      controls.current.held |= bit;
      controls.current.latched |= bit;
    },
    onPointerUp: () => {
      controls.current.held &= ~bit;
    },
    onPointerCancel: () => drop(bit),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const turnGirder = useCallback(() => {
    const girder = hudRef.current?.girder;
    if (girder != null) act({ t: 'girder', rot: (girder + 1) % 8 });
  }, [act]);
  const skip = useCallback(() => {
    act({ t: 'skip' });
    setWeaponsOpen(false);
  }, [act]);
  const surrender = useCallback(() => {
    act({ t: 'surrender' });
    setWeaponsOpen(false);
  }, [act]);

  const summary = useMemo(
    () => (over && lastState.current ? summaryOf(lastState.current, tally.current) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `hud` is renewed whenever the state's summary changes
    [over, hud]
  );

  let endTitle = '';
  if (hud && over) {
    endTitle = forfeit
      ? forfeitTitle(forfeit, net!.others)
      : ended ? 'The match was ended over a stalled connection: nobody wins'
      : knockedOut ? (match.driver.mine.length > 1 ? 'Your teams are out' : 'Your team is out')
      : hud.winner ? `${hud.winner} wins` : 'Nobody is left: a draw';
  }

  return (
    <div
      ref={battleEl}
      className={styles.battle}
      data-touch={touch || undefined}
      onPointerDownCapture={(e) => {
        if (e.pointerType === 'touch') setTouch(true);
      }}
    >
      <div ref={fieldRef} className={styles.field} />
      {loadError && <div className={styles.centreNote} role="alert">{loadError}</div>}

      {/* Always here: a reader announces a change to a region it knows, and may miss one that arrives already filled. */}
      <div className={styles.spoken} role="status">
        {over ? '' : spokenNote(note)}
        {goable && ` You can press E to ${hud && hud.teams.length > 2 ? `let the computer play for ${goable.name}` : 'end the match with no winner'}, or keep waiting.`}
      </div>

      <div ref={topRef} className={styles.topBar} onContextMenu={noMenu}>
        {hud && !over && (
          <>
            {flash && <span key={flash.n} className={styles.flash} style={{ animationDuration: `120ms, ${flash.ms}ms` }} role="status">{flash.text}</span>}
            {hud.placing && (hud.mine ? (
              <>
                <span className={styles.note}>Tap or click where {hud.slug} starts</span>
                <button className={styles.note} onClick={skip} onMouseDown={noMouseFocus}>{touch ? 'Place it for me' : 'Place it for me (Enter)'}</button>
              </>
            ) : (
              <span className={styles.note}>{hud.team} is placing {hud.slug}</span>
            ))}
            {hud.mine && hud.marked === false && <span className={styles.note}>Click the map to mark the point</span>}
            {hud.mine && hud.girder !== null && (
              <button className={styles.note} onClick={turnGirder} onMouseDown={noMouseFocus}>
                Turn the girder ({hud.girder * 22.5}°, or R)
              </button>
            )}
            {hud.boost !== 0 && <span className={styles.note}>{boostNames(hud.boost)} on until the next turn</span>}
            {hud.sudden && <span className={styles.note}>Sudden death: the water rises each turn</span>}
            {note && <span className={`${styles.note} ${styles.netNote}`} aria-hidden>{note}</span>}
            {goable && (
              <button className={`${styles.note} ${styles.netNote} ${styles.goBtn}`} onClick={askToGo} aria-keyshortcuts="E">
                {hud.teams.length > 2 ? `Let the computer play for ${goable.name}` : 'End the match'}
                <span className={styles.goKey}> (E)</span>
              </button>
            )}
          </>
        )}
      </div>

      <div ref={bottomRef} className={styles.bottomBar} onContextMenu={noMenu}>
        {hud && (
          <>
            <div className={styles.clockArea}>{hud.clock !== null && !over && <Clock seconds={hud.clock} />}</div>
            <TeamBars teams={hud.teams} most={hud.most} />
            <div className={styles.windArea}><Wind wind={hud.wind} most={hud.windMost} /></div>
            <div className={styles.pads}>
              <div className={styles.touchPad} data-area="pad">
                <button className={styles.touchBtn} {...hold(KEY.left)} aria-label="Crawl left">←</button>
                <button className={styles.touchBtn} {...hold(KEY.up)} aria-label="Aim up">↑</button>
                <button className={styles.touchBtn} {...hold(KEY.down)} aria-label="Aim down">↓</button>
                <button className={styles.touchBtn} {...hold(KEY.right)} aria-label="Crawl right">→</button>
                <button className={styles.touchBtn} onClick={() => setFine((f) => !f)} aria-pressed={fine} aria-label="Fine aim">Fine</button>
              </div>
              <div className={styles.touchPad} data-area="act">
                <button className={`${styles.touchBtn} ${styles.touchWide}`} onClick={toggleWeapons} aria-expanded={weaponsOpen}>
                  Weapons
                </button>
                {hud.mine && hud.fuse !== null && (
                  <button className={styles.touchBtn} onClick={() => act({ t: 'fuse', n: (hud.fuse! % 5) + 1 })} aria-label={`Fuse ${hud.fuse} seconds, tap for the next`}>
                    {hud.fuse} s
                  </button>
                )}
                {hud.mine && hud.bounce && (
                  <button className={styles.touchBtn} onClick={() => act({ t: 'bounce' })} aria-label={`Bounce ${hud.bounce}, tap to swap`}>
                    {hud.bounce === 'high' ? 'High' : 'Low'}
                  </button>
                )}
                {/* Tapped twice it jumps back, as Enter pressed twice does. */}
                <button className={styles.touchBtn} onClick={() => jumpKey('Enter')}>Jump</button>
                <button className={styles.touchBtn} onClick={() => jumpKey('Backspace')}>Hop</button>
                <button className={`${styles.touchBtn} ${styles.touchFire}`} {...hold(KEY.fire)}>Fire</button>
              </div>
            </div>
          </>
        )}
      </div>

      {weaponsOpen && hud && !leaving && !over && (
        <WeaponPanel
          set={hud.set}
          stock={hud.stock}
          weapon={hud.weapon}
          wait={hud.wait}
          canSkip={hud.canSkip}
          canSurrender={hud.canSurrender}
          team={hud.team}
          cursor={cursor}
          onCursor={setCursor}
          onPick={pick}
          onSkip={skip}
          onSurrender={surrender}
          onHelp={touch ? toggleHelp : undefined}
        />
      )}

      {helpOpen && !leaving && !over && (touch ? (
        <div className={styles.panel} role="dialog" aria-label="Controls">
          <TouchHelp onClose={toggleHelp} />
        </div>
      ) : (
        <div className={styles.panel} role="dialog" aria-label="Controls">
          <dl className={styles.keys}>
            <dt>← →</dt><dd>Crawl, or turn round; in a jump, steer, to carry it over or up onto a ledge</dd>
            <dt>↑ ↓</dt><dd>Aim; hold Shift for a degree at a time</dd>
            <dt>Space</dt><dd>Hold to charge, let go to fire</dd>
            <dt>Enter</dt><dd>Jump forward; twice, jump back</dd>
            <dt>Backspace</dt><dd>Hop straight up; twice, backflip</dd>
            <dt>Jetpack</dt><dd>↑ ← → thrust; Space switches it off; the fuel left shows over the slug</dd>
            <dt>Rope</dt><dd>↑ ↓ climb, ← → swing, Space or Enter lets go; Space again fires a fresh rope</dd>
            <dt>Parachute</dt><dd>Picked, Space while falling opens it; the wind carries it</dd>
            <dt>Hanging rope</dt><dd>Walk or jump into it to take hold; ↑ ↓ climb, ← → or Enter hop off; hold Shift to aim and turn instead</dd>
            <dt>Aloft</dt><dd>On a rope, jetpack or parachute, pick an explosive or a gun and Space drops or fires it</dd>
            <dt>1 to 5</dt><dd>Fuse in seconds, for anything with one</dd>
            <dt>B, + and -</dt><dd>Grenade bounce: B swaps it, + sets it high, - low</dd>
            <dt>R</dt><dd>Turn the girder</dd>
            <dt>Tab, right-click</dt><dd>Weapons</dd>
            <dt>Click</dt><dd>Pick the spot, for anything called in or marked</dd>
            <dt>Drag, wheel, pinch</dt><dd>Move and zoom the view</dd>
            <dt>Esc</dt><dd>Close a panel, or leave the match</dd>
          </dl>
        </div>
      ))}

      {leaving && !over && (
        <div className={styles.centre} role="alertdialog" aria-label="Leave the match">
          <span className={styles.centreTitle}>Leave this match?</span>
          <div className={styles.buttonRow}>
            <button className={styles.secondaryBtn} onClick={onKeepPlaying} autoFocus>Keep playing</button>
            <button className={styles.primaryBtn} onClick={onLeave}>Leave</button>
          </div>
        </div>
      )}

      {asking && hud && (
        <div className={styles.centre} role="alertdialog" aria-modal aria-labelledby="slugs-go" aria-describedby="slugs-go-why">
          <span id="slugs-go" className={styles.centreTitle}>
            {hud.teams.length > 2 ? `Let the computer play for ${goable.name}?` : 'End the match?'}
          </span>
          <span id="slugs-go-why" className={styles.goWhy}>
            {goable.name}'s connection has stalled for over 90 seconds.{' '}
            {hud.teams.length > 2 ? 'They cannot take their team back in this match.' : 'Nobody wins.'}
          </span>
          {goError && <span className={styles.goWhy} role="alert">{goError}</span>}
          <div className={styles.buttonRow}>
            <button className={styles.secondaryBtn} onClick={() => setAskGo(false)} autoFocus>Keep waiting</button>
            <button className={styles.primaryBtn} onClick={goOn}>{hud.teams.length > 2 ? 'Computer plays' : 'End the match'}</button>
          </div>
        </div>
      )}

      {hud && over && (
        <EndCard
          title={endTitle}
          summary={summary}
          online={Boolean(match.online)}
          onRematch={onRematch}
          onSetup={onSetup}
          onLobby={onLobby}
        />
      )}
    </div>
  );
}

// --- Setup ---

function Choice<T extends string | number>({
  label, value, choices, onPick, hint,
}: {
  label: string;
  value: T;
  choices: readonly (readonly [T, string])[];
  onPick: (v: T) => void;
  hint?: string;
}) {
  return (
    <div className={styles.row}>
      <span className={styles.label}>{label}</span>
      <div className={styles.rowControl}>
        <div className={styles.segments} role="radiogroup" aria-label={label}>
          {choices.map(([v, text]) => (
            <button
              key={String(v)}
              type="button"
              role="radio"
              aria-checked={value === v}
              className={`${styles.segment} ${value === v ? styles.segmentOn : ''}`}
              onClick={() => onPick(v)}
            >
              {text}
            </button>
          ))}
        </div>
        {hint && <span className={styles.hint}>{hint}</span>}
      </div>
    </div>
  );
}

const LEVELS = [[1, 'Easy'], [2, 'Fair'], [3, 'Good'], [4, 'Hard'], [5, 'Best']] as const;
const PER_TEAM = [1, 2, 3, 4, 5, 6, 7, 8];

/**
 * What the setup offers for each match option; a saved setup is only trusted
 * where it holds one of these. The lists a room has a knob for are the
 * knob's (slugsSync KNOBS), so what a host picks there can be kept here.
 */
const OFFERED = {
  weapons: ['classic', 'all'],
  turnSeconds: [15, 20, 30, 45, 60, 90],
  startHp: [50, 100, 150, 200],
  windScale: [0, 50, 100, 150],
  mines: [0, 4, 8, 12],
  barrels: [0, 4, 8, 12],
  roundMinutes: [5, 10, 15, 20, 30],
  waterRise: [10, 20, 40],
  placing: ['auto', 'players'],
  crates: [true, false],
  sizes: ['same', 'mixed', 'wild', 'tiny', 'small', 'large', 'huge'],
  field: ['small', 'regular', 'large'],
  gravity: [50, 100, 150],
  blast: [75, 100, 150],
  falls: [0, 100, 200],
  ammo: ['stocked', 'endless'],
  fixtures: ['none', 'some', 'lots'],
  outfits: ['mixed', 'team', 'ground', 'none'],
} as const satisfies Record<keyof Settings['options'], readonly (string | number | boolean)[]>;

const SIZE_NAME: Record<SlugsOptions['sizes'], string> = {
  same: 'Regular', mixed: 'Mixed', wild: 'Wild', tiny: 'Tiny', small: 'Small', large: 'Large', huge: 'Huge',
};

function buildHint(build: Exclude<Build, 'regular'>, startHp: number): string {
  const b = BUILD[build];
  const name = build[0].toUpperCase() + build.slice(1);
  return b.walk > 100
    ? `${name}: ${buildHp(startHp, build)} health, walks ${b.walk - 100}% faster, jumps higher, is thrown further and is harder to hit.`
    : `${name}: ${buildHp(startHp, build)} health, walks ${100 - b.walk}% slower, jumps lower, is thrown less far and is easier to hit.`;
}

function sizesHint(sizes: SlugsOptions['sizes'], startHp: number, perTeam: number): string | undefined {
  if (sizes === 'same') return undefined;
  if ((sizes === 'mixed' || sizes === 'wild') && perTeam === 1) return 'With one slug each, everyone’s is regular.';
  if (sizes === 'mixed') return `${buildHint('small', startHp)} ${buildHint('large', startHp)}${perTeam > 2 ? ` Regular: ${startHp} health.` : ''}`;
  if (sizes === 'wild') {
    const dealt = Math.min(perTeam, 5);
    return `Each team gets the same ${dealt} sizes, from tiny (${buildHp(startHp, 'tiny')} health, quick, flung far by blasts) to huge (${buildHp(startHp, 'huge')} health, slow, hard to shift).`;
  }
  return buildHint(sizes, startHp);
}

const FIELD_NAME: Record<FieldSize, string> = { small: 'Small', regular: 'Regular', large: 'Large' };
const FIXTURES_NAME: Record<SlugsOptions['fixtures'], string> = { none: 'None', some: 'Some', lots: 'Lots' };
const OUTFITS_NAME: Record<SlugsOptions['outfits'], string> = { mixed: 'Mixed', team: 'A hat a team', ground: 'To suit the ground', none: 'None' };
const OUTFITS_HINT: Record<SlugsOptions['outfits'], string> = {
  mixed: 'Every slug gets its own hat, and some a scarf, a cape, glasses or a pack. The neck band shows the team.',
  team: 'Each team wears one hat, drawn for the match.',
  ground: 'Hats and costumes picked for the ground: woolly hats and scarves on snow, snorkels on the coast.',
  none: 'Bare slugs: the neck band alone shows the team.',
};
const GRAVITY_NAME: Record<number, string> = { 50: 'Low', 100: 'Normal', 150: 'High' };
const BLAST_NAME: Record<number, string> = { 75: 'Small', 100: 'Normal', 150: 'Big' };
const FALLS_NAME: Record<number, string> = { 0: 'Harmless', 100: 'Normal', 200: 'Hard' };

const WIND_NAME: Record<number, string> = { 0: 'None', 50: 'Half', 100: 'Normal', 150: 'Strong' };

function Setup({
  settings, seed, onChange, onStart,
}: {
  settings: Settings;
  seed: number;
  onChange: (s: Settings) => void;
  onStart: () => void;
}) {
  const set = (patch: Partial<Settings>) => onChange({ ...settings, ...patch });
  const o = settings.options;
  const opt = (patch: Partial<SlugsOptions>) => set({ options: { ...o, ...patch } });
  const [advanced, setAdvanced] = useState(false);
  const online = settings.mode === 'online';
  const dealt = dealtNames(settings, seed);

  return (
    <form
      className={styles.setup}
      onSubmit={(e) => {
        e.preventDefault();
        onStart();
      }}
    >
      <span className={styles.title}>Slugs</span>

      <Choice
        label="Play"
        value={settings.mode}
        choices={[['cpu', 'Against the computer'], ['local', 'Same screen'], ['online', 'Online']]}
        onPick={(mode) => set({ mode })}
      />

      {!online && (
        <>
          <div className={styles.row}>
            <span className={styles.label}>Teams</span>
            <div className={styles.rowControl}>
              <div className={styles.teamInputs}>
                {settings.names.map((name, i) => (
                  <div key={i} className={styles.teamInput}>
                    <img
                      className={styles.portrait}
                      src={portraitOf(TEAM_COLORS[i], teamHatOf(seed, i, o.outfits))}
                      style={{ background: TEAM_COLORS[i] }}
                      alt=""
                      width={PORTRAIT_PX}
                      height={PORTRAIT_PX}
                    />
                    <input
                      className={styles.input}
                      value={dealt[i] !== null && name === DEFAULT_NAMES[i] ? dealt[i] : name}
                      placeholder={dealt[i] ?? DEFAULT_NAMES[i]}
                      maxLength={16}
                      aria-label={`Team ${i + 1} name`}
                      onChange={(e) => set({ names: settings.names.map((n, k) => (k === i ? e.target.value : n)) })}
                    />
                    {settings.mode === 'cpu' && <span className={styles.who}>{i === 0 ? 'You' : 'Computer'}</span>}
                    {settings.names.length > 2 && (
                      <button
                        type="button"
                        className={styles.removeBtn}
                        aria-label={`Remove ${name || DEFAULT_NAMES[i]}`}
                        onClick={() => set({ names: withoutTeam(settings.names, i) })}
                      >
                        <svg width="10" height="10" viewBox="0 0 14 14" fill="none">
                          <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                        </svg>
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <div className={styles.teamActions}>
                {settings.names.length < MOST_TEAMS && (
                  <button
                    type="button"
                    className={styles.textBtn}
                    onClick={() => set({ names: [...settings.names, DEFAULT_NAMES[settings.names.length]] })}
                  >
                    Add a team
                  </button>
                )}
                <button type="button" className={styles.textBtn} onClick={() => set({ names: dealTeamNames(settings.names.length, (n) => Math.floor(Math.random() * n)) })}>
                  Deal team names
                </button>
              </div>
            </div>
          </div>

          {settings.mode === 'cpu' && (
            <Choice label="Computer" value={settings.level} choices={LEVELS} onPick={(level) => set({ level })} />
          )}

          <div className={styles.row}>
            <span className={styles.label}>Map</span>
            <div className={styles.rowControl}>
              <MapPicker value={settings.map} seed={seed} field={o.field} ground={settings.ground} onPick={(map) => set({ map })} />
              <span className={styles.hint}>
                {settings.map === 'random' ? 'A different map each match.' : MAP_DESIGNS[settings.map].blurb}
              </span>
            </div>
          </div>

          {advanced && (
            <>
              <Choice
                label="Slugs each"
                value={settings.perTeam}
                choices={PER_TEAM.map((n) => [n, String(n)] as const)}
                onPick={(perTeam) => set({ perTeam })}
              />
              <Choice
                label="Sizes"
                value={o.sizes}
                choices={OFFERED.sizes.map((z) => [z, SIZE_NAME[z]] as const)}
                onPick={(sizes) => opt({ sizes })}
                hint={sizesHint(o.sizes, o.startHp, settings.perTeam)}
              />
              <Choice
                label="Outfits"
                value={o.outfits}
                choices={OFFERED.outfits.map((f) => [f, OUTFITS_NAME[f]] as const)}
                onPick={(outfits) => opt({ outfits })}
                hint={OUTFITS_HINT[o.outfits]}
              />
              <Choice
                label="Placing"
                value={o.placing}
                choices={OFFERED.placing.map((p) => [p, p === 'auto' ? 'Automatic' : 'Players'] as const)}
                onPick={(placing) => opt({ placing })}
                hint={o.placing === 'players' ? 'Before the first turn, each team clicks where its slugs start, one slug at a time.' : undefined}
              />
              <Choice
                label="Weapons"
                value={o.weapons}
                choices={OFFERED.weapons.map((w) => [w, w === 'classic' ? `Classic ${CLASSIC_COUNT}` : `All ${ALL_COUNT}`] as const)}
                onPick={(weapons) => opt({ weapons })}
              />
              <Choice
                label="Crates"
                value={o.crates ? 'on' : 'off'}
                choices={[['on', 'On'], ['off', 'Off']] as const}
                onPick={(v) => opt({ crates: v === 'on' })}
                hint={o.crates ? 'Between turns a crate may parachute in: a weapon, 25 health or a utility for whoever reaches it.' : undefined}
              />
              <Choice
                label="Fixtures"
                value={o.fixtures}
                choices={OFFERED.fixtures.map((f) => [f, FIXTURES_NAME[f]] as const)}
                onPick={(fixtures) => opt({ fixtures })}
                hint={o.fixtures === 'none' ? undefined : 'Plank bridges across gaps, ropes hung from ledges to climb and spring pads on the ground. A blast breaks a bridge and cuts a rope.'}
              />
              <Choice
                label="Ammo"
                value={o.ammo}
                choices={OFFERED.ammo.map((a) => [a, a === 'stocked' ? 'Stocked' : 'Endless'] as const)}
                onPick={(ammo) => opt({ ammo })}
                hint={o.ammo === 'endless' ? 'Nothing a team starts with runs out, air strikes included.' : undefined}
              />
              <Choice
                label="Turn"
                value={o.turnSeconds}
                choices={OFFERED.turnSeconds.map((n) => [n, `${n}s`] as const)}
                onPick={(turnSeconds) => opt({ turnSeconds })}
              />
              <Choice
                label="Field"
                value={o.field}
                choices={OFFERED.field.map((f) => [f, FIELD_NAME[f]] as const)}
                onPick={(field) => opt({ field })}
                hint={`${FIELD_W[o.field]} px across.${o.field === 'large' ? ' Room for long shots and big teams.' : o.field === 'small' ? ' Close quarters: every slug is in range.' : ''}`}
              />
              <div className={styles.row}>
                <label className={styles.label} htmlFor="slugs-theme">Ground</label>
                <div className={styles.rowControl}>
                  <select
                    id="slugs-theme"
                    className={styles.input}
                    value={settings.ground}
                    onChange={(e) => set({ ground: e.target.value as Settings['ground'] })}
                  >
                    <option value="map">Map’s own</option>
                    {THEME_IDS.map((id) => (
                      <option key={id} value={id}>{THEMES[id].name}</option>
                    ))}
                  </select>
                </div>
              </div>
              <Choice
                label="Health"
                value={o.startHp}
                choices={OFFERED.startHp.map((n) => [n, String(n)] as const)}
                onPick={(startHp) => opt({ startHp })}
              />
              <Choice
                label="Wind"
                value={o.windScale}
                choices={OFFERED.windScale.map((n) => [n, WIND_NAME[n]] as const)}
                onPick={(windScale) => opt({ windScale })}
              />
              <Choice
                label="Mines"
                value={o.mines}
                choices={OFFERED.mines.map((n) => [n, String(n)] as const)}
                onPick={(mines) => opt({ mines })}
              />
              <Choice
                label="Barrels"
                value={o.barrels}
                choices={OFFERED.barrels.map((n) => [n, String(n)] as const)}
                onPick={(barrels) => opt({ barrels })}
              />
              <Choice
                label="Sudden death"
                value={o.roundMinutes}
                choices={OFFERED.roundMinutes.map((n) => [n, `${n} min`] as const)}
                onPick={(roundMinutes) => opt({ roundMinutes })}
                hint="Counted in turn time. Then every slug drops to 1 health and the water rises each turn."
              />
              <Choice
                label="Water rise"
                value={o.waterRise}
                choices={OFFERED.waterRise.map((n) => [n, `${n} px`] as const)}
                onPick={(waterRise) => opt({ waterRise })}
              />
              <Choice
                label="Gravity"
                value={o.gravity}
                choices={OFFERED.gravity.map((n) => [n, GRAVITY_NAME[n]] as const)}
                onPick={(gravity) => opt({ gravity })}
                hint={o.gravity < 100 ? 'Half the pull: shots carry about twice as far and jumps go twice as high.' : o.gravity > 100 ? 'Half as much pull again: shots drop short and jumps are low.' : undefined}
              />
              <Choice
                label="Blasts"
                value={o.blast}
                choices={OFFERED.blast.map((n) => [n, BLAST_NAME[n]] as const)}
                onPick={(blast) => opt({ blast })}
                hint={o.blast === 100 ? undefined : `Every crater is ${o.blast}% of its usual width, and hurts as far as it reaches.`}
              />
              <Choice
                label="Falls"
                value={o.falls}
                choices={OFFERED.falls.map((n) => [n, FALLS_NAME[n]] as const)}
                onPick={(falls) => opt({ falls })}
                hint={o.falls === 0 ? 'A hard landing costs no health and does not end the turn.' : o.falls > 100 ? 'A hard landing costs twice the health.' : undefined}
              />
            </>
          )}
        </>
      )}

      <div className={styles.setupFoot}>
        <button type="submit" className={styles.primaryBtn}>
          {online ? 'Make or join a room' : 'Start the match'}
        </button>
        {!online && (
          <button type="button" className={styles.fold} aria-expanded={advanced} onClick={() => setAdvanced((a) => !a)}>
            {advanced ? 'Fewer settings' : 'More settings'}
          </button>
        )}
      </div>
    </form>
  );
}

// --- The last setup, kept on this browser so the next game starts from it ---

const SETUP_KEY = 'slugs-setup';

const FIRST_SETUP: Settings = {
  mode: 'cpu',
  names: DEFAULT_NAMES.slice(0, 2),
  perTeam: 4,
  level: 3,
  map: 'random',
  ground: 'map',
  options: {
    weapons: 'all',
    turnSeconds: DEFAULT_OPTIONS.turnSeconds,
    startHp: DEFAULT_OPTIONS.startHp,
    windScale: DEFAULT_OPTIONS.windScale,
    mines: DEFAULT_OPTIONS.mines,
    barrels: DEFAULT_OPTIONS.barrels,
    roundMinutes: DEFAULT_OPTIONS.roundMinutes,
    waterRise: DEFAULT_OPTIONS.waterRise,
    placing: DEFAULT_OPTIONS.placing,
    crates: DEFAULT_OPTIONS.crates,
    sizes: 'mixed',
    field: DEFAULT_OPTIONS.field,
    gravity: DEFAULT_OPTIONS.gravity,
    blast: DEFAULT_OPTIONS.blast,
    falls: DEFAULT_OPTIONS.falls,
    ammo: DEFAULT_OPTIONS.ammo,
    fixtures: 'some',
    outfits: 'mixed',
  },
};

const isIn = <T,>(list: readonly T[], v: unknown): v is T => list.includes(v as T);

/**
 * The saved setup, each part checked against what the setup offers; a part
 * that fails keeps the first setup's. A setup saved before Random held its map
 * in `options.map` and its ground in `theme`; those are left behind, since
 * nearly every one was the old default rather than a choice. The weapons of
 * one saved before sizes are left behind for the same reason.
 */
function recallSetup(): Settings {
  let raw: string | null;
  try {
    raw = localStorage.getItem(SETUP_KEY);
  } catch (err) {
    console.warn('[Slugs] The saved setup could not be read:', err);
    return FIRST_SETUP;
  }
  if (!raw) return FIRST_SETUP;
  let saved: Partial<Record<keyof Settings, unknown>>;
  try {
    // A saved 'null' is JSON too.
    saved = JSON.parse(raw) ?? {};
  } catch (err) {
    console.warn('[Slugs] The saved setup is not JSON, so it is ignored:', err);
    return FIRST_SETUP;
  }
  const { mode, names, perTeam, level, map, ground } = saved;
  const options = (saved.options ?? {}) as Partial<Record<keyof Settings['options'], unknown>>;
  const kept = { ...FIRST_SETUP.options };
  for (const key of Object.keys(OFFERED) as (keyof Settings['options'])[]) {
    const v = options[key];
    if (isIn<string | number | boolean>(OFFERED[key], v)) Object.assign(kept, { [key]: v });
  }
  if (options.sizes === undefined) kept.weapons = FIRST_SETUP.options.weapons;
  const namesOk = Array.isArray(names) && names.length >= 2 && names.length <= MOST_TEAMS
    && names.every((n) => typeof n === 'string' && n.length <= 16);
  return {
    mode: isIn<Mode>(['cpu', 'local', 'online'], mode) ? mode : FIRST_SETUP.mode,
    names: namesOk ? (names as string[]) : FIRST_SETUP.names,
    perTeam: isIn(PER_TEAM, perTeam) ? perTeam : FIRST_SETUP.perTeam,
    level: isIn(LEVELS.map(([n]) => n), level) ? level : FIRST_SETUP.level,
    map: map === 'random' || isIn(MAP_DESIGN_IDS, map) ? map : FIRST_SETUP.map,
    ground: ground === 'map' || isIn(THEME_IDS, ground) ? ground : FIRST_SETUP.ground,
    options: kept,
  };
}

let warnedStore = false;

function saveSetup(settings: Settings) {
  try {
    localStorage.setItem(SETUP_KEY, JSON.stringify(settings));
  } catch (err) {
    // Blocked storage stays blocked: once is enough to say so.
    if (!warnedStore) console.warn('[Slugs] The setup could not be saved for next time:', err);
    warnedStore = true;
  }
}

// --- The popup ---

interface SlugsGameProps {
  onClose: () => void;
  isSearchOpen: boolean;
  /** A room code from a ?slugs=CODE invite link, for the online lobby. */
  inviteCode?: string | null;
}

export function SlugsGame({ onClose, isSearchOpen, inviteCode }: SlugsGameProps) {
  const [settings, setSettings] = useState<Settings>(() => {
    const last = recallSetup();
    return inviteCode ? { ...last, mode: 'online' } : last;
  });
  useEffect(() => saveSetup(settings), [settings]);
  // The next local match's seed, chosen now so the setup can show the very ground it will be played on.
  const [seed, setSeed] = useState(newSeed);
  const [match, setMatch] = useState<Match | null>(null);
  const [inLobby, setInLobby] = useState(Boolean(inviteCode));
  const isSearchOpenRef = useRef(isSearchOpen);
  isSearchOpenRef.current = isSearchOpen;

  // Let go of a match's driver (an online one holds a room connection) when the
  // match is replaced or the popup closes. Here rather than in Battle, which
  // React's development double-mount would make drop the room at once.
  useEffect(() => () => match?.driver.dispose(), [match]);

  // The engine starts downloading while the setup screen is read.
  useEffect(() => {
    void import('./slugsScene');
  }, []);

  // Random never deals the design just played, so a rematch is always somewhere new.
  const lastMap = useRef<MapDesignId | null>(null);
  const start = useCallback(
    (from: Settings, matchSeed: number) => {
      if (from.mode === 'online') {
        setInLobby(true);
        return;
      }
      const others = MAP_DESIGN_IDS.filter((id) => id !== lastMap.current);
      const map = from.map === 'random' ? others[Math.floor(Math.random() * others.length)] : from.map;
      lastMap.current = map;
      setMatch((m) => ({
        id: (m?.id ?? 0) + 1,
        driver: localDriver(matchSeed, setupsOf(from, matchSeed), from.perTeam, { ...from.options, map }),
        theme: from.ground === 'map' ? MAP_DESIGNS[map].theme : from.ground,
        online: null,
      }));
    },
    []
  );

  const keepChoices = useCallback(
    (choices: MatchChoices) => setSettings((s) => ({ ...s, ...choices, options: { ...s.options, ...choices.options } })),
    []
  );

  const startOnline = useCallback((driver: OnlineDriver, info: LobbyInfo) => {
    setInLobby(false);
    setMatch((m) => ({ id: (m?.id ?? 0) + 1, driver, theme: info.theme, online: driver }));
  }, []);

  const backToLobby = useCallback(() => {
    setMatch(null);
    // The question, if it was up, was about the match that has gone.
    setLeaving(null);
    setInLobby(true);
  }, []);

  // Esc asks to go back to setup; the close button asks to shut the game. Either way an
  // online seat is given up first, so the room doesn't wait on a player who has gone.
  const [leaving, setLeaving] = useState<null | 'setup' | 'close'>(null);
  const leave = useCallback(() => {
    match?.online?.leave().catch((err) => console.warn('[Slugs] Could not leave the match:', err));
    setMatch(null);
    setSeed(newSeed());
    setLeaving(null);
    if (leaving === 'close') onClose();
  }, [match, leaving, onClose]);

  // Setup and the lobby keep their keys from the roadmap behind, where [ and ] move
  // a project's dates and Cmd+Backspace deletes it. Escape steps back: from setup
  // it closes the popup, from the lobby it goes back to setup. In a match the battle takes the keys.
  useEffect(() => {
    if (match) return;
    const onKey = (e: KeyboardEvent) => {
      if (isSearchOpenRef.current || opensSearch(e)) return;
      e.stopPropagation();
      if (e.key !== 'Escape' || e.repeat) return;
      if (inLobby) setInLobby(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [match, inLobby, onClose]);

  return (
    <div className={styles.backdrop}>
      <div className={`${styles.popup} ${match ? styles.popupBattle : ''}`} role="dialog" aria-label="Slugs">
        <button className={styles.closeBtn} onClick={match ? () => setLeaving('close') : onClose} aria-label="Close Slugs" title="Close">
          <svg width="12" height="12" viewBox="0 0 14 14" fill="none">
            <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        {match ? (
          <Battle
            key={match.id}
            match={match}
            onRematch={() => start(settings, newSeed())}
            onSetup={() => {
              setMatch(null);
              setSeed(newSeed());
            }}
            onLeave={leave}
            leaving={leaving !== null}
            onAskLeave={() => setLeaving('setup')}
            onKeepPlaying={() => setLeaving(null)}
            onLobby={backToLobby}
          />
        ) : inLobby ? (
          <Suspense fallback={null}>
            <SlugsLobby
              onStart={startOnline}
              onBack={() => setInLobby(false)}
              inviteCode={inviteCode}
              choices={settings}
              onChoices={keepChoices}
            />
          </Suspense>
        ) : (
          <Setup settings={settings} seed={seed} onChange={setSettings} onStart={() => start(settings, seed)} />
        )}
      </div>
    </div>
  );
}

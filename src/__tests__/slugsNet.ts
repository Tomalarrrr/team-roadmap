// The slugs database rules, and a room held to them that clients play through.

import { expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KEY, WEAPONS } from '../slugsGameLogic';
import type { Act, Input, SlugsState } from '../slugsGameLogic';
import type { Seat, SeatWrite, SlugsMatch, SlugsRoom } from '../api/slugsApi';
import { canStep, DEFAULT_SETTINGS, encodeSettings, frame, landed, myTurn, newLockstep, reportDue, sealed, sending, stamped, takeRoom } from '../components/slugs/slugsSync';
import type { Lockstep, Settings } from '../components/slugs/slugsSync';

// --- The database rules, run against a stand-in for the server's evaluator ---
//
// Copied from src/api/__tests__/swarmRules.test.ts, which says what it models,
// with every `$` variable passed in rather than only $code and $seat: the
// slugs block also has $g (a game's sealed inputs) and $c (one chunk).

export type RuleNode = { [key: string]: RuleNode | string | boolean };
type Tree = { [key: string]: unknown };

export const RULES = (JSON.parse(readFileSync(resolve(process.cwd(), 'database.rules.json'), 'utf-8')) as { rules: RuleNode }).rules;
const VAR_NAMES = ['$code', '$seat', '$g', '$c', '$other'];

class Snap {
  private readonly tree: unknown;
  private readonly path: string[];
  constructor(tree: unknown, path: string[]) {
    this.tree = tree;
    this.path = path;
  }
  private at(): unknown {
    let value = this.tree;
    for (const key of this.path) {
      if (value === null || typeof value !== 'object') return null;
      value = (value as Tree)[key] ?? null;
    }
    return value ?? null;
  }
  val(): unknown {
    return this.at();
  }
  exists(): boolean {
    return this.at() !== null;
  }
  child(path: string): Snap {
    return new Snap(this.tree, [...this.path, ...path.split('/')]);
  }
  parent(): Snap {
    return new Snap(this.tree, this.path.slice(0, -1));
  }
  hasChild(path: string): boolean {
    return this.child(path).exists();
  }
  hasChildren(keys?: string[]): boolean {
    const value = this.at();
    if (value === null || typeof value !== 'object') return false;
    return keys ? keys.every((key) => this.hasChild(key)) : true;
  }
  isNumber(): boolean {
    return typeof this.at() === 'number';
  }
  isString(): boolean {
    return typeof this.at() === 'string';
  }
  isBoolean(): boolean {
    return typeof this.at() === 'boolean';
  }
}

type Vars = Record<string, string>;

function holds(rule: string | boolean, before: unknown, after: unknown, path: string[], vars: Vars, now: number): boolean {
  if (typeof rule === 'boolean') return rule;
  const js = rule
    .replace(/\.matches\(/g, '.match(')
    .replace(/\.contains\(/g, '.includes(')
    .replace(/\.beginsWith\(/g, '.startsWith(')
    .replace(/([!=])=/g, '$1==');
  // slop-check-ignore: runs this repo's own database.rules.json in a test, never user input
  const run = new Function('root', 'data', 'newData', 'now', ...VAR_NAMES, `return !!(${js});`);
  try {
    return run(new Snap(before, []), new Snap(before, path), new Snap(after, path), now, ...VAR_NAMES.map((name) => vars[name])) as boolean;
  } catch (error) {
    if (error instanceof TypeError) return false;
    throw error;
  }
}

function descend(node: RuleNode, key: string, vars: Vars): [RuleNode, Vars] | null {
  const named = node[key];
  if (typeof named === 'object') return [named, vars];
  const wild = Object.keys(node).find((each) => each.startsWith('$'));
  if (!wild) return null;
  return [node[wild] as RuleNode, { ...vars, [wild]: key }];
}

export function put(tree: unknown, path: string[], value: unknown): unknown {
  if (path.length === 0) return value;
  const copy: Tree = tree !== null && typeof tree === 'object' ? { ...(tree as Tree) } : {};
  const next = put(copy[path[0]] ?? null, path.slice(1), value);
  if (next === null || (typeof next === 'object' && Object.keys(next as Tree).length === 0)) delete copy[path[0]];
  else copy[path[0]] = next;
  return Object.keys(copy).length === 0 ? null : copy;
}

export function allowed(before: unknown, at: string, value: unknown, now: number): boolean {
  const path = at.split('/');
  const after = put(before, path, value);
  const valid = (node: RuleNode, here: string[], vars: Vars): boolean =>
    new Snap(after, here).val() === null || node['.validate'] === undefined || holds(node['.validate'] as string | boolean, before, after, here, vars, now);

  let node: RuleNode | null = RULES;
  let vars: Vars = {};
  let granted = false;
  for (let i = 0; node; i++) {
    const here = path.slice(0, i);
    if (node['.write'] !== undefined && holds(node['.write'] as string | boolean, before, after, here, vars, now)) granted = true;
    if (i > 0 && i < path.length && !valid(node, here, vars)) return false;
    if (i === path.length) break;
    const down: [RuleNode, Vars] | null = descend(node, path[i], vars);
    if (!down) {
      node = null;
      break;
    }
    [node, vars] = down;
  }
  if (!granted) return false;
  if (!node) return true;

  const subtree = (rules: RuleNode, here: string[], vars: Vars): boolean => {
    if (!valid(rules, here, vars)) return false;
    const value = new Snap(after, here).val();
    if (value === null || typeof value !== 'object') return true;
    return Object.keys(value as Tree).every((key) => {
      const down = descend(rules, key, vars);
      return !down || subtree(down[0], [...here, key], down[1]);
    });
  };
  return subtree(node, path, vars);
}

// --- A room held to those rules, and clients that play through it ---

export const CODE = 'QX7Z';
export const T0 = 1_800_000_000_000;

export class Db {
  tree: unknown = null;
  now = T0;
  refused = 0;
  write(at: string, value: unknown): boolean {
    if (!allowed(this.tree, at, value, this.now)) {
      this.refused++;
      return false;
    }
    this.tree = put(this.tree, at.split('/'), value);
    return true;
  }
  room(): SlugsRoom {
    return structuredClone((this.tree as { slugs: Record<string, SlugsRoom> }).slugs[CODE]);
  }
}

export const roomAt = (sub = '') => `slugs/${CODE}${sub}`;

export function lobbyMatch(set: Settings): SlugsMatch {
  return {
    status: 'waiting',
    createdAt: T0,
    seed: 0,
    game: 0,
    players: { a: { sessionId: 'session-a', name: 'Ann' }, b: { sessionId: 'session-b', name: 'Bob' } },
    set: stamped(encodeSettings(set)),
  };
}

/** A room with Ann and Bob in game 1, made and started through the rules. */
export function startedDb(set: Settings, seed = 12345, cpu?: string): Db {
  const db = new Db();
  expect(db.write(roomAt(), { m: lobbyMatch(set) })).toBe(true);
  const playing: SlugsMatch = { ...lobbyMatch(set), status: 'playing', seed, game: 1, ...(cpu && { cpu }) };
  expect(db.write(roomAt('/m'), playing)).toBe(true);
  return db;
}

export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * What a person might do on their turn: walk, aim, charge and let go, change
 * weapon, and now and then something else. A bot that does not fire only aims,
 * for whole turns: walking and jumping slugs drown, and the match has to last
 * long enough to measure.
 */
export function bot(seed: number, surrenderAfter = Infinity, fires = true) {
  const rnd = mulberry(seed);
  let keys = 0;
  let holdFor = 0;
  let turns = 0;
  let wasMine = false;
  return (ls: Lockstep): Input => {
    const mine = myTurn(ls) && ls.state.phase === 'turn';
    if (mine && !wasMine) turns++;
    wasMine = mine;
    if (!mine) {
      keys = 0;
      return { keys };
    }
    if (turns > surrenderAfter) return { keys: 0, act: { t: 'surrender' } };
    let act: Act | undefined;
    if (holdFor-- <= 0) {
      holdFor = 4 + Math.floor(rnd() * 30);
      const pick = rnd();
      keys =
        !fires ? [KEY.up, KEY.down, KEY.up | KEY.fine, KEY.down | KEY.fine, 0][Math.floor(pick * 5)] : pick < 0.3 ? KEY.left : pick < 0.5 ? KEY.right : pick < 0.6 ? KEY.up | KEY.fine : pick < 0.7 ? KEY.down : pick < 0.85 ? KEY.fire : 0;
      const roll = rnd();
      if (!fires) act = undefined;
      else if (roll < 0.08) act = { t: 'weapon', w: WEAPONS[Math.floor(rnd() * 6)] };
      else if (roll < 0.1) act = { t: 'jump' };
      else if (roll < 0.11) act = { t: 'fuse', n: 1 + Math.floor(rnd() * 5) };
      else if (roll < 0.12) act = { t: 'target', x: Math.floor(rnd() * 2000), y: Math.floor(rnd() * 900) };
      else if (roll < 0.125) act = { t: 'skip' };
    }
    return act ? { keys, act } : { keys };
  };
}

interface Flight {
  write: SeatWrite;
  seal?: { index: number; text: string };
  at: number;
}

export interface Client {
  name: string;
  ls: Lockstep;
  seq: number;
  sentAt: number;
  flight: Flight | null;
  reads: { at: number; room: SlugsRoom }[];
  nextRead: number;
  play: (ls: Lockstep) => Input;
  rnd: () => number;
  heard: boolean;
}

export function client(name: string, seat: Seat, match: SlugsMatch, play: (ls: Lockstep) => Input, seed: number): Client {
  return { name, ls: newLockstep(match, seat), seq: seed * 1000, sentAt: -Infinity, flight: null, reads: [], nextRead: 0, play, rnd: mulberry(seed), heard: false };
}

/** Delays in ms on the way to and from the room: a few tens, now and then a few hundred. */
const lag = (c: Client) => 30 + Math.floor(c.rnd() * 120) + (c.rnd() < 0.05 ? 600 : 0);

/** One frame of one client, at `now` on the shared clock (each client's own clock is the same, which this file does not need to vary). */
export function step(db: Db, c: Client, now: number) {
  if (now >= c.nextRead) {
    c.reads.push({ at: now + lag(c), room: db.room() });
    c.nextRead = now + 150;
  }
  // Reads come back in the order they arrive, which need not be the order they were made.
  c.reads.sort((x, y) => x.at - y.at);
  while (c.reads.length && c.reads[0].at <= now) {
    takeRoom(c.ls, c.reads.shift()!.room);
    c.heard = true;
  }
  if (c.flight && c.flight.at <= now) {
    const { write, seal } = c.flight;
    c.flight = null;
    const chunkOk = !seal || db.write(roomAt(`/h/g${write.game}/${c.ls.seat}/c${seal.index}`), seal.text);
    if (seal && chunkOk) sealed(c.ls, seal);
    if (chunkOk && db.write(roomAt(`/s/${c.ls.seat}`), { ...write, at: db.now })) landed(c.ls, write);
    else c.sentAt = -Infinity;
  }
  if (!c.heard) return;
  frame(c.ls, now, c.play(c.ls));
  if (!c.flight && reportDue(c.ls, now - c.sentAt)) {
    const { write, seal } = sending(c.ls, ++c.seq);
    c.sentAt = now;
    c.flight = { write, ...(seal && { seal }), at: now + lag(c) };
  }
}

export const FRAME_MS = 16;

/** Run the clients until every one has finished the match, or `most` ms pass. */
export function run(db: Db, clients: Client[], most: number, from = 0, until?: (now: number) => boolean): number {
  let now = from;
  for (; now < from + most; now += FRAME_MS) {
    db.now = T0 + now;
    for (const c of clients) step(db, c, now);
    if (until?.(now)) break;
    if (clients.every((c) => c.ls.state.phase === 'over')) {
      // Let the last writes land, so a client made from the room afterwards has them all.
      for (let settle = 0; settle < 100; settle++) {
        now += FRAME_MS;
        db.now = T0 + now;
        for (const c of clients) step(db, c, now);
      }
      break;
    }
  }
  return now;
}

export function hash(state: SlugsState): string {
  let h = 2166136261;
  const mix = (n: number) => {
    h = Math.imul(h ^ n, 16777619) >>> 0;
  };
  const text = JSON.stringify(state, (key, value: unknown) => {
    if (key === 'events') return undefined;
    if (value instanceof Uint8Array) {
      for (let i = 0; i < value.length; i++) mix(value[i]);
      return value.length;
    }
    return value;
  });
  for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i));
  return h.toString(16);
}

/** A client made from the room alone, as a reload is, run to the end of the match. */
export function replay(db: Db, seat: Seat): Lockstep {
  return replayRoom(db.room(), seat);
}

export function replayRoom(room: SlugsRoom, seat: Seat): Lockstep {
  const ls = newLockstep(room.m, seat);
  expect(takeRoom(ls, room)).toEqual([]);
  for (let now = 0; now < 1e7 && ls.state.phase !== 'over'; now += 1000) {
    frame(ls, now, { keys: 0 });
    if (!canStep(ls)) break;
  }
  return ls;
}

export const QUICK: Settings = { ...DEFAULT_SETTINGS, perTeam: 2, turnSeconds: 15, startHp: 50, roundMinutes: 5 };

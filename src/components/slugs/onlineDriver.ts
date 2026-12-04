// A match shared with a friend online: the GameDriver the screen runs, over
// the lockstep in slugsSync and the room in slugsApi. The network side is
// Swarm's (SwarmGame.tsx): the room is followed over its stream while that
// delivers and read on a timer while it does not, one seat write is in flight
// at a time. A seat that goes silent is never given up unasked: its connection may
// only have stalled, so after 90 seconds the players waiting are offered it.

import {
  followRoom,
  getChunks,
  getRoom,
  putChunk,
  putSeat,
  recordResult,
  seatOf,
  vacateSeat,
} from '../../api/slugsApi';
import type { Seat, SlugsMatch, SlugsRoom } from '../../api/slugsApi';
import { databaseUrl, noteStall } from '../../api/lanes';
import type { Input, SlugEvent, SlugsState } from '../../slugsGameLogic';
import { BEAT_LIVE_MS, POLL_LIVE_MS, SILENT_LIVE_MS } from '../swarm/swarmSync';
import type { Ear } from '../swarm/swarmSync';
import type { GameDriver } from './driver';
import { addChunks, atEnd, canStep, catchingUp, frame, hold, inputsHeld, landed, myTurn, newLockstep, reportDue, resultOf, sealed, sending, takeRoom, waitsOn } from './slugsSync';

/** rAF stops in a hidden tab; this keeps the match running and the seat reporting from there. */
const BACKGROUND_PUMP_MS = 250;
/** Swarm's stream timings; see SwarmGame.tsx. */
const STREAM_FIRST_MS = 3000;
const STREAM_GRACE_MS = 2000;
const REFOLLOW_MS = 5000;
const REFOLLOW_MAX_MS = 60_000;
/** Vercel ends a held request at 300 s (its request log, 2026-11-30), so the next stream through it is opened before that. */
const RENEW_MS = 280_000;
/** Both seats write once a second, so a stream quiet for two beats may be dead: the room is read as well until it speaks. */
const STREAM_LATE_MS = 2 * BEAT_LIVE_MS;
/** Nothing heard from the room for this long is shown as a lost connection. */
const LOST_MS = 4 * BEAT_LIVE_MS;
/** After a refused or failed seat write, the wait before the next, doubling each time it fails again. */
const RETRY_FIRST_MS = 100;
const RETRY_MOST_MS = 2000;
/**
 * A seat that wrote nothing for this long is shown as stalled: soon while
 * the match stands still for its inputs, later while its silence costs nobody anything.
 */
const QUIET_WAITED_MS = 4 * BEAT_LIVE_MS;
const QUIET_MS = 10 * BEAT_LIVE_MS;
/** How long a match the room has ended may go on here without getting there itself before the room is believed. */
const STUCK_MS = 10 * BEAT_LIVE_MS;
/** Reads in a row that found no room before it counts as removed. */
const GONE_READS = 3;

/** A write out this long without landing stops this seat's own turn. Two sends of a request that died (1.2 s each) fit well inside it. */
const HOLD_MS = 4 * BEAT_LIVE_MS;
/** Once writes land again, the wait before the turn goes on, to get back to the controls. */
const RESUME_MS = 3000;

const ROOM_KEY = 'slugs-room';

/** The room this tab is in, so a reload goes straight back to it. */
export function recallRoom(): string {
  try {
    return sessionStorage.getItem(ROOM_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberRoom(code: string | null) {
  try {
    if (code) sessionStorage.setItem(ROOM_KEY, code);
    else sessionStorage.removeItem(ROOM_KEY);
  } catch {
    // sessionStorage blocked (private browsing): rejoin by hand
  }
}

interface Stream {
  stop: () => void;
  at: number;
  direct: boolean;
}

export interface OtherSeat {
  seat: Seat;
  name: string;
  state: 'here' | 'stalled' | 'left';
  /** The match stands still for this seat's inputs. */
  waited: boolean;
  /** Silent so long that this client may go on without it. */
  mayGo: boolean;
}

export interface OnlineStatus {
  /** Whether this client can read the room. */
  link: 'connected' | 'lost';
  /** This seat's own turn standing still because its writes do not land, or counting down to going on. */
  paused: { state: 'stalled' | 'resuming'; seconds: number } | null;
  others: OtherSeat[];
  /** Once the match is decided: by the rules, by a forfeit when the other person left, or ended over a stalled connection. */
  result: { winner: Seat | 'draw'; forfeit: boolean; ended: boolean; mine: boolean } | null;
  /** The room has started a newer game than this one. */
  next: boolean;
  /** The room was removed, or went back to its lobby, with this match undecided: nothing more is coming. */
  closed?: boolean;
  /** This player's own seat was given up, and the computer plays it. */
  away?: boolean;
}

export interface OnlineDriver extends GameDriver {
  readonly code: string;
  readonly seat: Seat;
  status(): OnlineStatus;
  /** Leave the match on purpose. In a game of two that is a forfeit. */
  leave(): Promise<void>;
  /**
   * Go on without a seat that has been silent too long: a match of two ends
   * with no winner, in a larger one the computer takes the team. False when
   * the seat has been heard from since it was offered.
   */
  goOnWithout(other: Seat): Promise<boolean>;
}

/**
 * Throws when this session has no seat in `match`, or `match` was set up by a
 * newer version: either way this client cannot play it.
 */
export function onlineDriver(code: string, sessionId: string, match: SlugsMatch): OnlineDriver {
  const seat = seatOf(match, sessionId);
  if (!seat) throw new Error('You do not have a seat in that match.');
  const ls = newLockstep(match, seat);
  const mine = [ls.seats.indexOf(seat)];
  const names = new Map(ls.seats.map((each, i) => [each, ls.setups[i].name]));

  let room: SlugsRoom | null = null;
  /** No write goes until the room has been read once: a reload has to take back its own inputs first. */
  let heard = false;
  /** When the room was last read, from the stream or the timer. */
  let readAt = performance.now();
  let seq = Math.floor(Math.random() * 1e9);
  let putBusy = false;
  let sentAt = -Infinity;
  let retryAt = 0;
  let retryWait = RETRY_FIRST_MS;
  let resultBusy = false;
  let resultAt = -Infinity;
  /** When the oldest write that has not landed was first sent. */
  let unsentSince: number | null = null;
  /** While this seat's turn stands still: when it goes on. */
  let resumeAt: number | null = null;
  /** Once seen it stands: the lobby under this screen can change the room again before the next read. */
  let forfeit: { winner: Seat | 'draw'; gone: Seat } | null = null;
  /** Since when the match has stood still for a seat that writes but sends no inputs. */
  let stall: { seat: Seat; at: number } | null = null;
  /** Since when the room has had a result this client's own match has not reached. */
  let stuckAt: number | null = null;
  let goneReads = 0;
  const ears: Partial<Record<Seat, Ear>> = {};
  const fetching = new Set<Seat>();
  /** Events run by the background pump that the screen has not been given. */
  let unseen: SlugEvent[] = [];
  let lastKeys = 0;

  let running = false;
  /** Tells a poll still out when the driver was stopped that a new one has replaced it. */
  let runs = 0;
  let left = false;
  let ticked = false;
  let pollTimer = 0;
  let pumpTimer = 0;
  let stream: Stream | null = null;
  /** The stream that replaces the one above when it first speaks, so that nothing is missed between the two. */
  let fresh: Stream | null = null;
  let renewAt = 0;
  let direct = false;
  let heardAt = 0;
  let followAt = 0;
  let refollow = REFOLLOW_MS;

  // A real draw reaches every client's own state: the inputs that led to it are in the room.
  const ended = () => room?.m.game === ls.game && room.m.status === 'finished' && room.m.winner === 'draw' && resultOf(ls) === null && atEnd(ls);

  const stalledNow = (now: number) => unsentSince !== null && now - unsentSince > HOLD_MS;

  const held = (now: number) => {
    if (!myTurn(ls)) resumeAt = null;
    else if (stalledNow(now)) resumeAt = now + RESUME_MS;
    else if (resumeAt !== null && now >= resumeAt) resumeAt = null;
    return resumeAt !== null;
  };

  const away = () => room?.m.out?.[seat] !== undefined;

  // Writes that bring no inputs hold the match as still as silence does, so
  // they are offered the same way.
  const mayGo = (other: Seat) => {
    const m = room?.m;
    const ear = ears[other];
    return (
      ear !== undefined &&
      m?.status === 'playing' &&
      m.game === ls.game &&
      m.out?.[other] === undefined &&
      !away() &&
      performance.now() - readAt <= LOST_MS &&
      (readAt - ear.at > SILENT_LIVE_MS || (stall?.seat === other && readAt - stall.at > SILENT_LIVE_MS))
    );
  };

  const take = (next: SlugsRoom | null) => {
    const now = performance.now();
    // Nothing was read for a while, as after a laptop slept: the others' silence over it was this client's own.
    if (now - readAt > LOST_MS) {
      for (const ear of Object.values(ears)) ear.at = now;
      if (stall) stall.at = now;
    }
    readAt = now;
    goneReads = next ? 0 : goneReads + 1;
    if (!next) return;
    room = next;
    heard = true;
    const missing = next.m.game === ls.game ? takeRoom(ls, next) : [];
    for (const each of missing) fetchChunks(each);

    const { m } = next;
    if (m.game === ls.game && m.status === 'finished' && m.gone && m.winner) forfeit ??= { winner: m.winner, gone: m.gone };
    const playing = m.status === 'playing' && m.game === ls.game;
    for (const other of ls.seats) {
      if (other === seat || !m.players[other]) continue;
      const ear = (ears[other] ??= { seq: undefined, at: now, playing: false });
      const theirs = next.s?.[other];
      if (theirs?.seq !== ear.seq || playing !== ear.playing) Object.assign(ear, { seq: theirs?.seq, at: now, playing });
    }

    const waited = playing && !away() && !canStep(ls) ? waitsOn(ls) : null;
    const own = next.s?.[seat];
    // Writes that arrive with no new inputs in them hold the match as still as
    // none. An honest clock runs whatever its player does, but only a client
    // that has this one's inputs can get to its turn.
    if (waited === null || own?.game !== ls.game || own.k < ls.state.tick) stall = null;
    else if (stall?.seat !== waited) stall = { seat: waited, at: now };

    const over = m.game === ls.game && m.status === 'finished' && resultOf(ls) === null;
    if (!over || catchingUp(ls)) stuckAt = null;
    else stuckAt ??= now;
  };

  const fetchChunks = (each: Seat) => {
    if (fetching.has(each)) return;
    fetching.add(each);
    getChunks(code, ls.game, each)
      .then((byKey) => {
        if (!running) return;
        addChunks(ls, each, byKey);
        if (room) take(room);
      })
      .catch((err) => console.warn('[Slugs] Could not read sealed inputs:', err))
      .finally(() => fetching.delete(each));
  };

  const follow = (): Stream => {
    const made: Stream = { stop: () => {}, at: performance.now(), direct };
    made.stop = followRoom(
      code,
      direct ? 'direct' : 'same-origin',
      (next) => {
        if (!running) return;
        if (made === fresh) {
          stream?.stop();
          stream = made;
          fresh = null;
        }
        heardAt = performance.now();
        refollow = REFOLLOW_MS;
        take(next);
        pump();
      },
      () => {
        if (!running) return;
        if (made === fresh) fresh = null;
        else {
          noteStall(`Room stream ended (${made.direct ? 'direct' : 'same-origin'}) after ${Math.round(performance.now() - made.at)} ms`);
          dropStream(heardAt === 0);
        }
      }
    );
    return made;
  };

  const dropStream = (neverDelivered: boolean) => {
    stream?.stop();
    heardAt = 0;
    stream = fresh;
    fresh = null;
    if (stream) return;
    direct = !direct && databaseUrl() !== undefined;
    followAt = performance.now() + (neverDelivered ? refollow : 0);
    if (neverDelivered) refollow = Math.min(refollow * 2, REFOLLOW_MAX_MS);
  };

  /** Keep the stream going: replaced before Vercel ends it, and dropped for the other route when it goes quiet. */
  const tend = (now: number) => {
    if (fresh && now - fresh.at > STREAM_FIRST_MS) {
      fresh.stop();
      fresh = null;
    }
    if (stream && (heardAt ? now - heardAt > BEAT_LIVE_MS * 2 + STREAM_GRACE_MS : now - stream.at > STREAM_FIRST_MS)) {
      const what = heardAt ? `went quiet for ${Math.round(now - heardAt)} ms` : 'sent nothing';
      noteStall(`Room stream (${stream.direct ? 'direct' : 'same-origin'}) ${what}; reading the room instead`);
      dropStream(heardAt === 0);
    }
    if (typeof EventSource === 'undefined') return;
    if (!stream) {
      if (now >= followAt) stream = follow();
    } else if (!stream.direct && now - stream.at > RENEW_MS && now >= renewAt) {
      renewAt = now + REFOLLOW_MS;
      fresh = follow();
    }
  };

  const poll = async (run: number) => {
    tend(performance.now());
    const heardBefore = heardAt;
    if (!heardAt || performance.now() - heardAt > STREAM_LATE_MS) {
      try {
        const next = await getRoom(code);
        if (run !== runs) return;
        // What the stream said while the read was out is newer.
        if (heardAt === heardBefore || !heardAt) take(next);
      } catch (err) {
        if (run !== runs) return;
        console.warn('[Slugs] Room read failed:', err);
        // Silence is only counted against the other seats while this one can hear.
        for (const ear of Object.values(ears)) ear.at = performance.now();
        if (stall) stall.at = performance.now();
      }
    }
    pump();
    pollTimer = window.setTimeout(() => void poll(run), POLL_LIVE_MS);
  };

  const advanceTo = (now: number, input: Input) => {
    if (!heard || forfeit || ended()) return;
    const state = held(performance.now()) ? hold(ls) : frame(ls, now, input);
    unseen.push(...state.events);
    state.events = [];
  };

  const report = () => {
    if (!running || !heard || putBusy || performance.now() < retryAt || !reportDue(ls, performance.now() - sentAt)) return;
    const { write, seal } = sending(ls, ++seq);
    putBusy = true;
    sentAt = performance.now();
    unsentSince ??= sentAt;
    const sealFirst = seal ? putChunk(code, ls.game, seat, seal.index, seal.text).then(() => sealed(ls, seal)) : Promise.resolve();
    sealFirst
      .then(() => putSeat(code, seat, write))
      .then(
        () => {
          landed(ls, write);
          unsentSince = null;
          retryWait = RETRY_FIRST_MS;
        },
        // The next write carries everything this one did. It waits a while first:
        // a write the rules refuse is refused again, and every frame would send it.
        (err) => {
          console.warn('[Slugs] Report failed:', err);
          sentAt = -Infinity;
          retryAt = performance.now() + retryWait;
          retryWait = Math.min(retryWait * 2, RETRY_MOST_MS);
        }
      )
      .finally(() => {
        putBusy = false;
      });
  };

  const settle = () => {
    const winner = resultOf(ls);
    if (!running || winner === null || resultBusy || performance.now() < resultAt || room?.m.status !== 'playing' || room.m.game !== ls.game || !inputsHeld(ls)) return;
    resultBusy = true;
    // Tried again while the room plays on: the result may have been turned down
    // over a hand-over this client has not read yet, which changes the winner.
    resultAt = performance.now() + BEAT_LIVE_MS;
    recordResult(code, ls.game, winner, ls.out)
      .catch((err) => console.warn('[Slugs] Could not record the result:', err))
      .finally(() => {
        resultBusy = false;
      });
  };

  // The background half of a frame: the screen's own frames do the same while it is drawn.
  const pump = () => {
    // A match nobody has been shown yet waits for its screen, unless this tab is hidden and the others are waiting on it.
    if (ticked || document.hidden) advanceTo(performance.now(), { keys: lastKeys });
    settle();
    report();
  };

  const start = () => {
    if (running || left) return;
    running = true;
    void poll(++runs);
    pumpTimer = window.setInterval(pump, BACKGROUND_PUMP_MS);
  };

  const stop = () => {
    running = false;
    runs++;
    window.clearTimeout(pollTimer);
    window.clearInterval(pumpTimer);
    stream?.stop();
    fresh?.stop();
    stream = fresh = null;
    heardAt = 0;
  };

  // Not left to the first frame: a tab opened in the background draws none, and
  // would look silent to the others, and be offered to them, with its match running.
  start();

  return {
    code,
    seat,
    mine,
    tick(now: number, input: Input): SlugsState {
      // The screen is mounted twice in development (StrictMode) and disposes the first.
      start();
      ticked = true;
      lastKeys = input.keys;
      advanceTo(now, input);
      settle();
      report();
      ls.state.events = unseen;
      unseen = [];
      return ls.state;
    },
    status(): OnlineStatus {
      const m = room?.m;
      const now = performance.now();
      const others: OtherSeat[] = [];
      const waited = canStep(ls) ? null : waitsOn(ls);
      for (const other of ls.seats) {
        if (other === seat || !match.players[other]) continue;
        const name = names.get(other)!;
        const gone = forfeit?.gone === other || (m?.game === ls.game && (!m.players[other] || m.out?.[other] !== undefined));
        const ear = ears[other];
        const state = { seat: other, name, waited: waited === other, mayGo: mayGo(other) };
        if (gone) {
          others.push({ ...state, state: 'left' });
          continue;
        }
        // Counted to the last read and not to now: while this client hears nothing, the silence is its own.
        const quiet = ear && heard && m?.status === 'playing' ? readAt - ear.at : 0;
        const still = stall?.seat === other ? readAt - stall.at : 0;
        if (quiet > (waited === other ? QUIET_WAITED_MS : QUIET_MS) || still > QUIET_WAITED_MS) others.push({ ...state, state: 'stalled' });
        else others.push({ ...state, state: 'here' });
      }
      let result: OnlineStatus['result'] = null;
      const winner = resultOf(ls);
      if (forfeit) result = { winner: forfeit.winner, forfeit: true, ended: false, mine: forfeit.winner === seat };
      else if (ended()) result = { winner: 'draw', forfeit: false, ended: true, mine: false };
      else if (winner !== null) result = { winner, forfeit: false, ended: false, mine: winner === seat };
      else if (stuckAt !== null && readAt - stuckAt > STUCK_MS && m?.winner) {
        result = { winner: m.winner, forfeit: m.winner !== 'draw', ended: m.winner === 'draw', mine: m.winner === seat };
      }
      return {
        link: running && now - readAt > LOST_MS ? 'lost' : 'connected',
        paused:
          resumeAt === null
            ? null
            : stalledNow(now)
              ? { state: 'stalled', seconds: 0 }
              : { state: 'resuming', seconds: Math.max(1, Math.ceil((resumeAt - now) / 1000)) },
        others,
        result,
        next: Boolean(m && m.game > ls.game),
        closed: !result && (goneReads >= GONE_READS || (m?.game === ls.game && m.status === 'waiting')),
        away: m?.game === ls.game && m.out?.[seat] !== undefined,
      };
    },
    async leave() {
      left = true;
      stop();
      rememberRoom(null);
      // The room's promise, not ls.promised: that runs ahead of a write still in
      // flight or refused, and the others would wait on ticks that never come.
      const stored = room?.s?.[seat];
      await vacateSeat(code, seat, stored?.game === ls.game ? stored.k : 0);
    },
    async goOnWithout(other: Seat) {
      if (!mayGo(other)) return false;
      const stored = room?.s?.[other];
      if (ls.seats.length === 2) await recordResult(code, ls.game, 'draw');
      else await vacateSeat(code, other, stored?.game === ls.game ? stored.k : 0, ls.game);
      return true;
    },
    // Not a forfeit: the screen disposes on unmount, which a reload or StrictMode also does.
    dispose: stop,
  };
}


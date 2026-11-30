import { describe, expect, it } from 'vitest';
import type { SeatWrite, SlugsMatch } from '../api/slugsApi';
import type { Seat } from '../api/slugsApi';
import { INPUT_SHAPE, restingReport } from '../components/slugs/slugsSync';
import { allowed, Db, QUICK, roomAt, RULES, startedDb, T0 } from './slugsNet';
import type { RuleNode } from './slugsNet';

// What the database refuses of a seat. It cannot know who is writing: these
// hold whoever writes a seat to what a seat may say.

const first: SeatWrite = { seq: 1, game: 1, k: 10, n: 0, in: '' };
const write = (db: Db, seat: Seat, w: SeatWrite) => db.write(roomAt(`/s/${seat}`), { ...w, at: db.now });

describe('what a seat may promise', () => {
  it('is bounded on its first write of a game', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', { ...first, k: 20_001 })).toBe(false);
    expect(write(db, 'b', { ...first, k: 20_000 })).toBe(true);
  });

  it('then grows with the server’s clock, five times as fast as a match runs', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', first)).toBe(true);
    const next = { ...first, seq: 2, base: 1 };
    expect(write(db, 'b', { ...next, k: 20_011 })).toBe(false);
    db.now += 1000;
    expect(write(db, 'b', { ...next, k: 20_111 })).toBe(false);
    expect(write(db, 'b', { ...next, k: 20_110 })).toBe(true);
  });

  it('is never past the longest match', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', first)).toBe(true);
    db.now += 1e12;
    expect(write(db, 'b', { ...first, seq: 2, base: 1, k: 10_000_001 })).toBe(false);
    expect(write(db, 'b', { ...first, seq: 2, base: 1, k: 10_000_000 })).toBe(true);
  });

  it('is for no game after the room’s, and starts a game with nothing sealed', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', { ...first, game: 2 })).toBe(false);
    expect(write(db, 'b', { ...first, n: 1, prev: '3K1' })).toBe(false);
    expect(write(db, 'b', { ...first, game: 0 })).toBe(true);
  });

  it('is numbered in whole numbers', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', { ...first, seq: 1.5 })).toBe(false);
  });
});

describe('a seat write in a game', () => {
  it('names the write it is built on', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', first)).toBe(true);
    expect(write(db, 'b', { ...first, seq: 2 })).toBe(false);
    expect(write(db, 'b', { ...first, seq: 2, base: 0 })).toBe(false);
    expect(write(db, 'b', { ...first, seq: 2, base: 1 })).toBe(true);
  });

  it('is taken from the client that is live now: a baseless first write, then one with its base, then a seal', () => {
    const db = startedDb(QUICK);
    expect(write(db, 'a', { ...first, in: '3K1' })).toBe(true);
    expect(write(db, 'a', { ...first, seq: 2, k: 20, in: '3K15J', base: 1 })).toBe(true);
    expect(db.write(roomAt('/h/g1/a/c0'), '3K15J')).toBe(true);
    expect(write(db, 'a', { seq: 3, game: 1, k: 30, n: 1, prev: '3K15J', in: '2K0', base: 2 })).toBe(true);
  });

  it('is taken as the lobby’s heartbeat before, between and after games', () => {
    const db = startedDb(QUICK);
    const beat = (seq: number) => write(db, 'a', restingReport(db.room().m, db.room().s?.a, seq));
    expect(beat(1)).toBe(true);
    expect(write(db, 'a', { ...first, seq: 2 })).toBe(true);
    expect(beat(3)).toBe(true);
    const m: SlugsMatch = { ...db.room().m, status: 'finished', winner: 'a' };
    expect(db.write(roomAt('/m'), m)).toBe(true);
    expect(beat(4)).toBe(true);
    const rematch: SlugsMatch = { ...m, status: 'playing', game: 2 };
    delete rematch.winner;
    expect(db.write(roomAt('/m'), rematch)).toBe(true);
    expect(beat(5)).toBe(true);
  });

  it('has the same shape in the rules as in the client', () => {
    const slugs = (RULES.slugs as RuleNode).$code as RuleNode;
    const seat = (slugs.s as RuleNode).$seat as RuleNode;
    for (const part of ['in', 'prev']) expect((seat[part] as RuleNode)['.validate']).toContain(`matches(${INPUT_SHAPE})`);
  });
});

describe('a sealed chunk', () => {
  const open = '3K15J';
  const withOpen = () => {
    const db = startedDb(QUICK);
    expect(write(db, 'b', { ...first, in: open })).toBe(true);
    return db;
  };
  const chunk = (db: Db, at: string, text: string) => allowed(db.tree, roomAt(`/h/${at}`), text, T0);

  it('is the inputs its seat holds open, at the next place, in the game being played', () => {
    const db = withOpen();
    expect(chunk(db, 'g1/b/c0', '3K1')).toBe(false);
    expect(chunk(db, 'g1/b/c1', open)).toBe(false);
    expect(chunk(db, 'g2/b/c0', open)).toBe(false);
    expect(chunk(db, 'g1/a/c0', open)).toBe(false);
    expect(chunk(db, 'g1/b/c0', open)).toBe(true);
  });

  it('is not of inputs its seat gave in the game before', () => {
    const db = withOpen();
    expect(db.write(roomAt('/m'), { ...db.room().m, status: 'finished', winner: 'a' })).toBe(true);
    expect(db.write(roomAt('/m'), { ...db.room().m, status: 'playing', game: 2, winner: null })).toBe(true);
    expect(chunk(db, 'g2/b/c0', open)).toBe(false);
    expect(write(db, 'b', { ...first, seq: 2, game: 2, in: open })).toBe(true);
    expect(chunk(db, 'g2/b/c0', open)).toBe(true);
  });

  it('cannot be kept back by one put in its place before the rules held it', () => {
    const db = withOpen();
    db.tree = { slugs: { QX7Z: { ...db.room(), h: { g1: { b: { c0: '1K0' } } } } } };
    expect(chunk(db, 'g1/b/c0', open)).toBe(true);
  });

  it('stands once its seat has counted it', () => {
    const db = withOpen();
    const seal = { seq: 2, game: 1, k: 20, n: 1, prev: open, in: '', base: 1 };
    expect(write(db, 'b', seal)).toBe(false);
    expect(db.write(roomAt('/h/g1/b/c0'), open)).toBe(true);
    expect(write(db, 'b', seal)).toBe(true);
    expect(chunk(db, 'g1/b/c0', '1K0')).toBe(false);
    expect(chunk(db, 'g1/b/c0', open)).toBe(true);
  });

  it('is not counted while the room holds another in its place', () => {
    const db = withOpen();
    db.tree = { slugs: { QX7Z: { ...db.room(), h: { g1: { b: { c0: '1K0' } } } } } };
    expect(write(db, 'b', { seq: 2, game: 1, k: 20, n: 1, prev: open, in: '', base: 1 })).toBe(false);
  });
});

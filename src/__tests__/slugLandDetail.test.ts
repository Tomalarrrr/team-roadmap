import { describe, expect, it } from 'vitest';
import { LandDetail, TILE } from '../components/slugs/slugLandDetail';
import type { Box, ToWorker } from '../components/slugs/slugLandDetail';

type Ask = Extract<ToWorker, { t: 'tile' }>;

/** A land of `w` by `h` world px whose worker is the test: `asked` is what was posted, `answer` paints one. */
function detail(w = 1920, h = 696) {
  const posted: ToWorker[] = [];
  const made: { box: Box; shown: boolean; dropped: boolean }[] = [];
  const d = new LandDetail((m) => posted.push(m), 5, w, h, (_px, box) => {
    const picture = { box, shown: false, dropped: false };
    made.push(picture);
    return { show: (on) => (picture.shown = on), drop: () => (picture.dropped = true) };
  });
  const asked = () => posted.filter((m): m is Ask => m.t === 'tile');
  const answer = (ask: Ask, land = true) => d.receive({ land: 5, job: ask.job, pixels: land ? new Uint8ClampedArray(4) : null });
  /** Show `view` and answer whatever is asked until nothing more is. */
  const settle = (view: Box) => {
    let done = 0;
    for (let covered = d.show(view); ; covered = d.show(view)) {
      const now = asked();
      if (now.length === done) return covered;
      for (; done < now.length; done++) answer(now[done]);
    }
  };
  return { d, posted, made, asked, answer, settle };
}

/** Inside one tile (column 4, row 2) with its margins, so the view needs that tile alone. */
const ONE: Box = { x0: 4 * TILE + 30, y0: 2 * TILE + 30, x1: 5 * TILE - 30, y1: 3 * TILE - 30 };
const tileAt = (tx: number, ty: number): Box => ({ x0: tx * TILE, y0: ty * TILE, x1: (tx + 1) * TILE, y1: (ty + 1) * TILE });
const boxOf = ({ x0, y0, x1, y1 }: Box): Box => ({ x0, y0, x1, y1 });

describe('the land in view painted finer', () => {
  it('asks for the tile under the middle of the view first, two at a time', () => {
    const { d, asked, answer } = detail();
    expect(d.show(ONE)).toBe(false);
    // The four beside it are as near as each other: the one above is met first.
    expect(asked().map(boxOf)).toEqual([tileAt(4, 2), tileAt(4, 1)]);
    d.show(ONE);
    expect(asked().length).toBe(2);
    answer(asked()[1]);
    d.show(ONE);
    expect(asked().length).toBe(3);
  });

  it('is not what is drawn until every tile the view needs is painted, and shows none before', () => {
    const { d, made, asked, answer } = detail();
    const view = { x0: 4 * TILE + 30, y0: 2 * TILE + 30, x1: 6 * TILE - 30, y1: 3 * TILE - 30 };
    d.show(view);
    answer(asked()[0]);
    expect(d.show(view)).toBe(false);
    expect(made.map((p) => p.shown)).toEqual([false]);
    answer(asked()[1]);
    expect(d.show(view)).toBe(true);
    expect(made.map((p) => p.shown)).toEqual([true, true]);
  });

  it('counts the margin round the view: a tile the view stops short of by less is needed too', () => {
    const { d, asked, answer } = detail();
    const view = { ...ONE, x1: 5 * TILE - 10 };
    d.show(view);
    answer(asked().find((a) => a.x0 === 4 * TILE && a.y0 === 2 * TILE)!);
    expect(d.show(view)).toBe(false);
  });

  it('paints the tiles further out as well, without waiting for them', () => {
    const { d, asked, settle } = detail();
    d.show(ONE);
    const first = asked()[0];
    d.receive({ land: 5, job: first.job, pixels: new Uint8ClampedArray(4) });
    expect(d.show(ONE)).toBe(true);
    settle(ONE);
    expect(asked().map(boxOf)).toEqual(expect.arrayContaining([tileAt(3, 1), tileAt(5, 3), tileAt(4, 1), tileAt(3, 2)]));
    expect(asked().length).toBe(9);
  });

  it('cuts the last tiles off at the land’s edge and asks for none beyond it', () => {
    const { asked, settle } = detail(300, 200);
    expect(settle({ x0: -500, y0: -500, x1: 900, y1: 900 })).toBe(true);
    expect(asked().map(boxOf).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)).toEqual([
      { x0: 0, y0: 0, x1: 128, y1: 128 },
      { x0: 128, y0: 0, x1: 256, y1: 128 },
      { x0: 256, y0: 0, x1: 300, y1: 128 },
      { x0: 0, y0: 128, x1: 128, y1: 200 },
      { x0: 128, y0: 128, x1: 256, y1: 200 },
      { x0: 256, y0: 128, x1: 300, y1: 200 },
    ]);
  });

  it('takes a tile with no land in it as painted, with nothing to draw', () => {
    const { d, made, asked, answer } = detail();
    d.show(ONE);
    answer(asked()[0], false);
    expect(d.show(ONE)).toBe(true);
    expect(made).toEqual([]);
  });

  it('goes back to the land it replaced when a blast reaches a tile in view, until that tile is painted again', () => {
    const { d, made, asked, answer, settle } = detail();
    settle(ONE);
    const before = asked().length;
    d.painted({ x0: 4 * TILE + 60, y0: 2 * TILE + 60, x1: 4 * TILE + 70, y1: 2 * TILE + 70 });
    expect(d.show(ONE)).toBe(false);
    expect(made.some((p) => p.shown)).toBe(false);
    const again = asked().slice(before);
    expect(again.map(boxOf)).toEqual([tileAt(4, 2)]);
    answer(again[0]);
    expect(d.show(ONE)).toBe(true);
    const mine = made.filter((p) => p.box.x0 === 4 * TILE && p.box.y0 === 2 * TILE);
    expect(mine.map((p) => [p.dropped, p.shown])).toEqual([[true, false], [false, true]]);
  });

  it('leaves alone the tiles a blast does not reach', () => {
    const { d, asked, settle } = detail();
    settle(ONE);
    const before = asked().length;
    d.painted({ x0: 9 * TILE, y0: 0, x1: 10 * TILE, y1: TILE });
    expect(d.show(ONE)).toBe(true);
    expect(asked().length).toBe(before);
  });

  it('throws away an answer painted before the blast, and asks again', () => {
    const { d, made, asked, answer } = detail();
    d.show(ONE);
    const early = asked()[0];
    d.painted(tileAt(4, 2));
    answer(early);
    expect(made).toEqual([]);
    expect(d.show(ONE)).toBe(false);
    const again = asked().filter((a) => a.x0 === 4 * TILE && a.y0 === 2 * TILE);
    expect(again.length).toBe(2);
    answer(again[1]);
    expect(d.show(ONE)).toBe(true);
  });

  it('hides its tiles when told to, and keeps them for the next time', () => {
    const { d, made, asked, settle } = detail();
    settle(ONE);
    d.hide();
    expect(made.some((p) => p.shown)).toBe(false);
    const before = asked().length;
    expect(d.show(ONE)).toBe(true);
    expect(asked().length).toBe(before);
  });

  it('shows only the tiles of the view it is drawing', () => {
    const { made, settle } = detail();
    settle(ONE);
    settle({ x0: ONE.x0 + 6 * TILE, y0: ONE.y0, x1: ONE.x1 + 6 * TILE, y1: ONE.y1 });
    const left = made.filter((p) => p.box.x0 <= 5 * TILE);
    expect(left.length).toBe(9);
    expect(left.some((p) => p.shown)).toBe(false);
    expect(made.filter((p) => p.shown).length).toBe(9);
  });

  it('keeps 60 tiles and drops the ones longest out of view', () => {
    const { made, settle } = detail(2880, 696);
    const at = (tx: number): Box => ({ x0: tx * TILE + 30, y0: 2 * TILE + 30, x1: (tx + 1) * TILE - 30, y1: 3 * TILE - 30 });
    for (let tx = 1; tx <= 19; tx += 3) settle(at(tx));
    // Seven views of nine tiles each: the first is the three over.
    expect(made.length).toBe(63);
    const dropped = made.filter((p) => p.dropped);
    expect(dropped.length).toBe(3);
    expect(dropped.every((p) => p.box.x0 < 3 * TILE)).toBe(true);
  });

  it('leaves a view that needs more than 60 tiles to the land it has, and asks for nothing', () => {
    const { d, asked } = detail(2880, 696);
    expect(d.show({ x0: 0, y0: 0, x1: 11 * TILE, y1: 696 })).toBe(false);
    expect(asked()).toEqual([]);
  });

  it('paints no further out when the view and the tiles round it would be more than 60', () => {
    const { asked, settle } = detail(2880, 696);
    // Ten columns by six rows are needed; a tile further out each way would be twelve by six.
    expect(settle({ x0: 2 * TILE + 30, y0: 0, x1: 12 * TILE - 30, y1: 696 })).toBe(true);
    expect(asked().length).toBe(60);
  });

  it('drops every picture and tells the worker when the land goes', () => {
    const { d, posted, made, settle } = detail();
    settle(ONE);
    d.destroy();
    expect(made.every((p) => p.dropped)).toBe(true);
    expect(posted[posted.length - 1]).toEqual({ t: 'drop', land: 5 });
  });

  it('ignores an answer for a land that has gone', () => {
    const { d, made, asked, answer } = detail();
    d.show(ONE);
    const late = asked()[0];
    d.destroy();
    answer(late);
    expect(made).toEqual([]);
  });
});

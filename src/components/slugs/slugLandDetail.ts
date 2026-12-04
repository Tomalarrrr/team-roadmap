// The land on screen, painted finer. The whole land is kept at 2 canvas px per world
// px (slugLand.ts): on a dense screen that is half the screen's own density at a
// playing zoom and a quarter at the closest, so its outline, pebbles and grass show
// their px beside the slugs, which are drawn at the screen's density. Painting the
// whole land at 4 would take four times as long (0.65 s becomes 2.6 s on the machine
// this was measured on) and four times the memory, and every blast would repaint four
// times the px. So only the part in view is painted at 4, in tiles, on a worker: a
// tile of 128 world px is 512 canvas px a side and takes 20 to 60 ms there, none of
// it the frame's. Until the tiles for a view have all come back the land at 2 is what
// is drawn, so a fast pan or a blast shows that and the finer picture follows.
//
// This file is the bookkeeping: which tiles a view needs, which are asked for, which
// are stale. It makes no canvas and no worker, so it can be tested as it is.

import type { ThemeId } from './slugThemes';

/** Canvas px per world px in a tile. */
export const DETAIL_K = 4;
/** World px along a tile's side. */
export const TILE = 128;
/** World px round the view that must be painted before the tiles are shown: a blast shakes the camera by a few. */
const SLACK = 24;
/** World px further out that are asked for too, so a slug walking on does not outrun the paint. */
const AHEAD = 64;
/**
 * Tiles kept, each a megabyte of canvas and a megabyte of texture. A view at a playing zoom is about 640 by 370
 * world px on any screen, 48 tiles with its margins; one that needs more than this is left to the land at 2.
 */
const KEEP = 60;
/** Tiles asked of the worker at once: enough that it never idles, few enough that a view left behind is not painted. */
const IN_FLIGHT = 2;

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type ToWorker =
  | { t: 'land'; land: number; mask: Uint8Array; scorch: Uint8Array; w: number; h: number; theme: ThemeId; seed: number }
  | ({ t: 'patch'; land: number; mask: Uint8Array; scorch: Uint8Array } & Box)
  | ({ t: 'tile'; land: number; job: number } & Box)
  | { t: 'drop'; land: number };

/** `pixels` is null for a tile with no land in it. */
export interface FromWorker {
  land: number;
  job: number;
  pixels: Uint8ClampedArray<ArrayBuffer> | null;
}

/** A painted tile on screen, made by the caller from the worker's px. */
export interface TilePicture {
  show(on: boolean): void;
  drop(): void;
}

interface Tile {
  box: Box;
  /** The job whose answer is awaited, or 0. */
  job: number;
  /** Painted from the land as it stands. A tile a blast has reached keeps its old picture, unshown, until the new one comes. */
  fresh: boolean;
  picture: TilePicture | null;
  /** The frame it was last wanted on, for dropping the longest unwanted. */
  seen: number;
}

export class LandDetail {
  private readonly post: (m: ToWorker) => void;
  private readonly land: number;
  private readonly w: number;
  private readonly h: number;
  private readonly make: (pixels: Uint8ClampedArray<ArrayBuffer>, box: Box) => TilePicture;
  private readonly tiles = new Map<number, Tile>();
  private readonly jobs = new Map<number, number>();
  private nextJob = 1;
  private frame = 0;

  /** `land` names this land to the worker, which has been sent it; `make` puts a tile's px on screen, hidden. */
  constructor(post: (m: ToWorker) => void, land: number, w: number, h: number, make: (pixels: Uint8ClampedArray<ArrayBuffer>, box: Box) => TilePicture) {
    this.post = post;
    this.land = land;
    this.w = w;
    this.h = h;
    this.make = make;
  }

  /** The land inside `box` was painted again: tiles it reaches are stale. The worker must be sent the change first. */
  painted(box: Box) {
    for (const tile of this.tiles.values()) {
      if (tile.box.x0 >= box.x1 || tile.box.x1 <= box.x0 || tile.box.y0 >= box.y1 || tile.box.y1 <= box.y0) continue;
      tile.fresh = false;
      // An answer on its way was painted from the land before the change.
      tile.job = 0;
    }
  }

  receive(m: FromWorker) {
    const key = this.jobs.get(m.job);
    if (key === undefined) return;
    this.jobs.delete(m.job);
    const tile = this.tiles.get(key);
    if (!tile || tile.job !== m.job) return;
    tile.job = 0;
    tile.fresh = true;
    tile.picture?.drop();
    tile.picture = m.pixels ? this.make(m.pixels, tile.box) : null;
  }

  /**
   * Draw `view` (world px) from the tiles if every one it needs is painted, and ask for
   * those that are not. Returns whether the tiles are what is drawn: if not, none is
   * shown and the caller draws the land it has. Called every frame the land is drawn finer.
   */
  show(view: Box): boolean {
    this.frame++;
    const cols = Math.ceil(this.w / TILE);
    const range = (grow: number) => ({
      x0: Math.max(0, Math.floor((view.x0 - grow) / TILE)),
      y0: Math.max(0, Math.floor((view.y0 - grow) / TILE)),
      x1: Math.min(cols, Math.ceil((view.x1 + grow) / TILE)),
      y1: Math.min(Math.ceil(this.h / TILE), Math.ceil((view.y1 + grow) / TILE)),
    });
    const need = range(SLACK);
    const count = (r: Box) => (r.x1 - r.x0) * (r.y1 - r.y0);
    if (count(need) > KEEP) {
      this.hide();
      return false;
    }
    const far = range(SLACK + AHEAD);
    const ahead = count(far) > KEEP ? need : far;
    let covered = true;
    const wanted: Tile[] = [];
    for (let ty = ahead.y0; ty < ahead.y1; ty++) {
      for (let tx = ahead.x0; tx < ahead.x1; tx++) {
        const key = ty * cols + tx;
        let tile = this.tiles.get(key);
        if (!tile) {
          tile = { box: { x0: tx * TILE, y0: ty * TILE, x1: Math.min(this.w, (tx + 1) * TILE), y1: Math.min(this.h, (ty + 1) * TILE) }, job: 0, fresh: false, picture: null, seen: 0 };
          this.tiles.set(key, tile);
        }
        tile.seen = this.frame;
        if (tile.fresh) continue;
        if (tx >= need.x0 && tx < need.x1 && ty >= need.y0 && ty < need.y1) covered = false;
        if (tile.job === 0) wanted.push(tile);
      }
    }
    // Nearest the middle of the view first: that is where the slug is.
    const cx = (view.x0 + view.x1) / 2;
    const cy = (view.y0 + view.y1) / 2;
    const off = (t: Tile) => Math.abs((t.box.x0 + t.box.x1) / 2 - cx) + Math.abs((t.box.y0 + t.box.y1) / 2 - cy);
    wanted.sort((a, b) => off(a) - off(b));
    for (const tile of wanted) {
      if (this.jobs.size >= IN_FLIGHT) break;
      tile.job = this.nextJob++;
      this.jobs.set(tile.job, Math.floor(tile.box.y0 / TILE) * cols + Math.floor(tile.box.x0 / TILE));
      this.post({ t: 'tile', land: this.land, job: tile.job, ...tile.box });
    }
    for (const tile of this.tiles.values()) tile.picture?.show(covered && tile.fresh && tile.seen === this.frame);
    if (this.tiles.size > KEEP) {
      const old = [...this.tiles].filter(([, t]) => t.seen !== this.frame).sort((a, b) => a[1].seen - b[1].seen);
      for (const [key, tile] of old.slice(0, this.tiles.size - KEEP)) {
        tile.picture?.drop();
        this.tiles.delete(key);
      }
    }
    return covered;
  }

  hide() {
    for (const tile of this.tiles.values()) tile.picture?.show(false);
  }

  destroy() {
    for (const tile of this.tiles.values()) tile.picture?.drop();
    this.tiles.clear();
    this.jobs.clear();
    this.post({ t: 'drop', land: this.land });
  }
}

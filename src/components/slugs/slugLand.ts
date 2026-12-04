// The painted land on screen: the canvas slugArt paints, as a Phaser texture, plus
// smaller copies for zooms that shrink it. The renderer is WebGL 1, where a texture
// that is not a power of two in size cannot have mipmaps, and the land (1920 × 696
// world px at 2 canvas px each) is not: shrunk more than twice by plain LINEAR
// filtering it shimmers as the overview pans. Each copy is half the one before, so
// whichever is shown is shrunk less than twice.
//
// Enlarged, the land is drawn px by px. It is pixel art at 2 canvas px per world px,
// and a dense screen at a playing zoom gives each of those 2 to 4 screen px: LINEAR
// filtering blends neighbours right across them and the ground goes soft beside the
// slugs, which are painted at the screen's own density. Phaser's smooth pixel art
// sampling keeps each px its own colour and blends only over the one screen px where
// two meet (edge contrast of a view of land at 4.6 screen px per world px, mean
// squared step between neighbours: 237 filtered, 469 this way; 143 and 451 at 8).

import * as Phaser from 'phaser';
import { landState } from './slugArt';
import { DETAIL_K, LandDetail } from './slugLandDetail';
import type { Box, FromWorker, TilePicture } from './slugLandDetail';
import type { ThemeId } from './slugThemes';

interface Level {
  canvas: HTMLCanvasElement;
  tex: Phaser.Textures.CanvasTexture;
  img: Phaser.GameObjects.Image;
  /** Canvas px per world px. */
  density: number;
}

/**
 * The worker that paints the finer tiles, started with the first land that wants it and kept for
 * the page: null where there are no workers. It answers to whichever land asked.
 */
let painter: Worker | null | undefined;
const asking = new Map<number, LandDetail>();
let lands = 0;

function tilePainter(): Worker | null {
  if (painter === undefined) {
    painter = typeof Worker === 'undefined' ? null : new Worker(new URL('./slugLandWorker.ts', import.meta.url), { type: 'module' });
    if (painter) painter.onmessage = (e: MessageEvent<FromWorker>) => asking.get(e.data.land)?.receive(e.data);
  }
  return painter;
}

export class LandLayer {
  private readonly scene: Phaser.Scene;
  private readonly place: (img: Phaser.GameObjects.Image) => Phaser.GameObjects.Image;
  private readonly key: () => string;
  private readonly levels: Level[] = [];
  private shown = 0;
  private visible = true;
  /** Whether the renderer can draw a texture px by px: see show. */
  private readonly crisp: boolean;
  /** World px painted since the last upload, or null. */
  private dirty: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private scratch: HTMLCanvasElement | null = null;
  /** The part in view painted finer, for a land that asked for it: see slugLandDetail.ts. */
  private detail: LandDetail | null = null;
  private detailId = 0;
  private across = 0;

  /**
   * `canvas` is the land at `density` canvas px per world px; `place` adds an image to
   * the world camera, `key` makes a fresh texture key. `finer`, the map the canvas was
   * painted from, has the part in view painted at DETAIL_K as well.
   */
  constructor(
    scene: Phaser.Scene, canvas: HTMLCanvasElement, density: number, place: (img: Phaser.GameObjects.Image) => Phaser.GameObjects.Image, key: () => string,
    finer?: { w: number; h: number; theme: ThemeId; seed: number },
  ) {
    this.scene = scene;
    this.place = place;
    this.key = key;
    // The sampling is written with screen-space derivatives, which Phaser's shader asks for without checking.
    this.crisp = scene.renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer && scene.renderer.standardDerivativesExtension !== null;
    this.add(canvas, density);
    const worker = finer && this.crisp && density < DETAIL_K ? tilePainter() : null;
    if (finer && worker) {
      const id = ++lands;
      // Copies: the worker keeps its own, and the ones here go on being painted from.
      const { mask, scorch } = landState(canvas);
      const sent = { mask: mask.slice(), scorch: scorch.slice() };
      worker.postMessage({ t: 'land', land: id, ...sent, ...finer }, [sent.mask.buffer, sent.scorch.buffer]);
      this.detail = new LandDetail((m) => worker.postMessage(m), id, finer.w, finer.h, (pixels, box) => this.tile(pixels, box));
      this.detailId = id;
      this.across = finer.w;
      asking.set(id, this.detail);
    }
  }

  /** A tile's px as a picture in the world, hidden until its view is all painted. */
  private tile(pixels: Uint8ClampedArray<ArrayBuffer>, box: Box): TilePicture {
    const canvas = document.createElement('canvas');
    canvas.width = (box.x1 - box.x0) * DETAIL_K;
    canvas.height = (box.y1 - box.y0) * DETAIL_K;
    canvas.getContext('2d')!.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
    const tex = this.scene.textures.addCanvas(this.key(), canvas)!;
    // Phaser repeats a texture whose sides are powers of two, as a whole tile's are: its edge px
    // would be blended with the far edge's, a line of the wrong colour where two tiles meet.
    const { gl } = this.scene.renderer as Phaser.Renderer.WebGL.WebGLRenderer;
    tex.setWrap(gl.CLAMP_TO_EDGE, gl.CLAMP_TO_EDGE);
    const img = this.place(this.scene.add.image(box.x0, box.y0, tex).setOrigin(0, 0).setDepth(10).setScale(1 / DETAIL_K).setVisible(false));
    return {
      show: (on) => img.setVisible(on),
      drop: () => {
        img.destroy();
        this.scene.textures.remove(tex);
      },
    };
  }

  /** The full-size canvas: repaintArea and dugColours work on it. */
  get canvas(): HTMLCanvasElement {
    return this.levels[0].canvas;
  }

  /** The world px box [x0, x1) × [y0, y1) of the full-size canvas was painted again. */
  painted(box: { x0: number; y0: number; x1: number; y1: number }) {
    const d = this.dirty;
    this.dirty = d ? { x0: Math.min(d.x0, box.x0), y0: Math.min(d.y0, box.y0), x1: Math.max(d.x1, box.x1), y1: Math.max(d.y1, box.y1) } : { ...box };
    if (!this.detail) return;
    // The worker's copy of the mask and burns first, so a tile asked for after this is painted from them.
    const { mask, scorch } = landState(this.canvas);
    const wide = box.x1 - box.x0;
    const cut = { mask: new Uint8Array(wide * (box.y1 - box.y0)), scorch: new Uint8Array(wide * (box.y1 - box.y0)) };
    for (let y = box.y0; y < box.y1; y++) {
      const from = y * this.across + box.x0;
      cut.mask.set(mask.subarray(from, from + wide), (y - box.y0) * wide);
      cut.scorch.set(scorch.subarray(from, from + wide), (y - box.y0) * wide);
    }
    painter!.postMessage({ t: 'patch', land: this.detailId, ...box, ...cut }, [cut.mask.buffer, cut.scorch.buffer]);
    this.detail.painted(box);
  }

  /**
   * Bring the smaller copies and the GPU up to date with what was painted. Only the
   * changed box is sent: the whole land is 3840 × 1392 px, 21 MB of RGBA, and every
   * blast used to send all of it.
   */
  upload() {
    const d = this.dirty;
    if (!d) return;
    this.dirty = null;
    const top = this.levels[0].density;
    // The box in full-size canvas px, widened to the coarsest copy's px so it halves exactly at every step.
    const step = 2 ** (this.levels.length - 1);
    let x0 = Math.floor((d.x0 * top) / step) * step;
    let y0 = Math.floor((d.y0 * top) / step) * step;
    let x1 = Math.ceil((d.x1 * top) / step) * step;
    let y1 = Math.ceil((d.y1 * top) / step) * step;
    for (let i = 0; i < this.levels.length; i++) {
      const level = this.levels[i];
      x1 = Math.min(x1, level.canvas.width);
      y1 = Math.min(y1, level.canvas.height);
      if (i > 0) {
        const ctx = level.canvas.getContext('2d')!;
        ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
        ctx.drawImage(this.levels[i - 1].canvas, x0 * 2, y0 * 2, (x1 - x0) * 2, (y1 - y0) * 2, x0, y0, x1 - x0, y1 - y0);
      }
      this.send(level, x0, y0, x1, y1);
      x0 /= 2;
      y0 /= 2;
      x1 = Math.ceil(x1 / 2);
      y1 = Math.ceil(y1 / 2);
    }
  }

  /**
   * Show the copy that suits `zoom` (device px per world px): the smallest not enlarged. Enlarged by half or
   * more, with `view` (the world px on screen) given, the finer tiles are drawn in its place once they cover the view.
   */
  show(zoom: number, view?: Box) {
    while (this.levels[this.levels.length - 1].density > zoom * 2 && this.levels[this.levels.length - 1].canvas.width > 64) this.addHalf();
    let pick = 0;
    while (pick + 1 < this.levels.length && this.levels[pick + 1].density >= zoom) pick++;
    // Only while enlarged: shrunk, the same sampling reads between px and is the softer of the two (540 against 619
    // on the measure above at 1.33, 878 against 961 at 1.7). At one px a px the two agree, so nothing jumps.
    if (this.crisp) this.levels[pick].tex.setSmoothPixelArt(this.levels[pick].density < zoom);
    const finer = this.detail !== null && view !== undefined && this.visible && zoom >= this.levels[0].density * 1.5;
    // Both at once would show: the land at 2 has a stepped edge, and it lies outside the finer one's in places.
    const covered = finer && this.detail!.show(view);
    if (!covered) this.detail?.hide();
    if (pick !== this.shown) {
      this.levels[this.shown].img.setVisible(false);
      this.shown = pick;
    }
    this.levels[pick].img.setVisible(this.visible && !covered);
  }

  setVisible(on: boolean) {
    this.visible = on;
    this.levels[this.shown].img.setVisible(on);
    if (!on) this.detail?.hide();
  }

  destroy() {
    if (this.detail) {
      this.detail.destroy();
      asking.delete(this.detailId);
    }
    for (const level of this.levels) {
      level.img.destroy();
      this.scene.textures.remove(level.tex);
    }
    this.levels.length = 0;
  }

  private add(canvas: HTMLCanvasElement, density: number) {
    const tex = this.scene.textures.addCanvas(this.key(), canvas)!;
    const img = this.place(this.scene.add.image(0, 0, tex).setOrigin(0, 0).setDepth(10).setScale(1 / density));
    img.setVisible(this.levels.length === this.shown && this.visible);
    this.levels.push({ canvas, tex, img, density });
  }

  private addHalf() {
    const from = this.levels[this.levels.length - 1];
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(from.canvas.width / 2);
    canvas.height = Math.ceil(from.canvas.height / 2);
    // At exactly half size, bilinear sampling lands between four source px: a 2 × 2 box average.
    canvas.getContext('2d')!.drawImage(from.canvas, 0, 0, canvas.width * 2, canvas.height * 2, 0, 0, canvas.width, canvas.height);
    this.add(canvas, from.density / 2);
  }

  /** texSubImage2D of one box of a level. Phaser 4.2.1 has no call for part of a texture, so this goes to GL itself. */
  private send(level: Level, x0: number, y0: number, x1: number, y1: number) {
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) return;
    const renderer = this.scene.renderer;
    if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return;
    const source = level.tex.source[0];
    const wrapper = source.glTexture;
    // glTexture is null until Phaser has made one; refresh makes it from the whole canvas.
    if (!wrapper || (w === level.canvas.width && h === level.canvas.height)) {
      level.tex.refresh();
      return;
    }
    const scratch = (this.scratch ??= document.createElement('canvas'));
    scratch.width = w;
    scratch.height = h;
    scratch.getContext('2d')!.drawImage(level.canvas, x0, y0, w, h, 0, 0, w, h);
    const gl = renderer.gl;
    renderer.glTextureUnits.bind(wrapper, 0);
    renderer.glWrapper.updateTexturing({ texturing: { flipY: source.flipY, premultiplyAlpha: wrapper.pma } });
    // Flipped on upload, the texture's first row is the canvas's last.
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, source.flipY ? level.canvas.height - y1 : y0, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
  }
}

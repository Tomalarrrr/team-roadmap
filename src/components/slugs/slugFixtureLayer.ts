// The fixtures as the player sees them, apart from the planks (land, painted with it) and the spring pads (objects,
// drawn with the mines): each bridge's posts, rails and hangers, each jetty's post and stay, each cord with its
// gallows, and a cut length of cord falling. Drawing only: the rules decide where they are, what a blast breaks and
// who climbs (slugsGameLogic's fixtures section); the sway and the fallen rope never feed back into them.

import type * as Phaser from 'phaser';
import { BRIDGE_PLANK, CORD_OUT, CORD_TIE, H, WOOD, bridgeY, solidAt, widthOf } from '../../slugsGameLogic';
import type { Bridge, Cord, SlugEvent, SlugsState } from '../../slugsGameLogic';
import { drawRope } from './slugArt';
import { POST_BACK, RAIL_RISE, STAY_RISE, drawBridgePost, drawCordEnd, drawCordGallows, drawRailRope } from './slugFixtureArt';
import { kickChain, stepChain } from './slugZipLayer';
import type { Chain, ZipHost } from './slugZipLayer';

/** A rope strip's tile, px, and its texture px per px: as the zip cable's. */
const STRIP_RUN = 64;
const STRIP_RES = 8;
// In front of the land (10) and behind mines, barrels and crates (15); a cord hangs just behind its climber (30).
const RAIL_DEPTH = 13.8;
const POST_DEPTH = 14;
const CORD_DEPTH = 28.9;
const END_DEPTH = 29;
/** The post picture, px, with the deck's top at the lip at (POST_X, POST_Y). drawBridgePost reaches 5 px either side and 27 above. */
const POST_W = 14;
const POST_H = 34;
const POST_X = 7;
const POST_Y = 29;
/** The gallows picture, px, with the ledge's lip at (GALLOWS_X, GALLOWS_Y). */
const GALLOWS_W = 26;
const GALLOWS_H = 30;
const GALLOWS_X = 13;
const GALLOWS_Y = 25;
const END_W = 6;
const END_H = 8;
/** A hanger every other plank. */
const HANGER_GAP = 2 * BRIDGE_PLANK;
/** A cord is drawn as runs this long, px, each swung a little further than the one above. */
const CORD_RUN = 10;
/** A swing dies away over about this long, ms, and goes to and fro once in SWING_MS. */
const SWING_FADE = 900;
const SWING_MS = 1100;
/** The most a cord's end swings, px: taken hold of, let go, and from a blast at its centre. */
const SWING_GRAB = 2.5;
const SWING_BLAST = 7;
/** A cut length's links, px, and the rules' tick its fall is stepped at. */
const LINK = 6;
const STEP_MS = 20;
const STEPS_MOST = 5;
const STILL_STEPS = 50;
/** Steps a cut length is given to come to rest at once, for reduced motion. */
const SETTLE_MOST = 1000;
/** Strips drawn into each other at a joint, px, so a bend shows no notch. */
const OVERLAP = 0.5;

interface PostView {
  img: Phaser.GameObjects.Image;
  /** Its foot: land here, or it has gone with its ledge. */
  x: number;
  y: number;
}

interface Rig {
  seg: Phaser.GameObjects.TileSprite;
  /** What this rope is tied to: planks that must still be there, and posts (by their place in the view) that must still stand. */
  planks: { x: number; y: number }[];
  posts: number[];
}

interface BridgeView {
  posts: PostView[];
  rig: Rig[];
}

interface CordView {
  gallows: PostView;
  segs: Phaser.GameObjects.TileSprite[];
  end: Phaser.GameObjects.Image;
  /** The swing's size at its start, px, and when it started. */
  swing: number;
  swungAt: number;
}

interface Fallen {
  chain: Chain;
  segs: Phaser.GameObjects.TileSprite[];
}

export class FixtureLayer {
  private host: ZipHost;
  private bridges: BridgeView[] = [];
  private cords: CordView[] = [];
  private fallen: Fallen[] = [];
  /** The seed and fixtures the views were built for. */
  private built = '';
  /** The land changed since the rigging was last checked against it. */
  private stale = true;
  private postTex: Record<string, Phaser.Textures.CanvasTexture>;
  private endTex: Phaser.Textures.CanvasTexture;
  private res = 0;
  private acc = 0;

  constructor(host: ZipHost) {
    this.host = host;
    const strip = (key: string, tall: number, paint: (ctx: CanvasRenderingContext2D) => void) => {
      const tex = host.scene.textures.createCanvas(key, STRIP_RUN * STRIP_RES, tall * STRIP_RES)!;
      tex.context.setTransform(STRIP_RES, 0, 0, STRIP_RES, 0, (tall / 2) * STRIP_RES);
      paint(tex.context);
      tex.refresh();
    };
    strip('slugcord', 3, (ctx) => drawRope(ctx, -4, 0, STRIP_RUN + 4, 0));
    strip('slugrail', 2, (ctx) => drawRailRope(ctx, -4, STRIP_RUN + 4));
    this.postTex = {
      'rail1': host.paintable('fixpost', POST_W, POST_H), 'rail-1': host.paintable('fixpost', POST_W, POST_H),
      'stay1': host.paintable('fixpost', POST_W, POST_H), 'stay-1': host.paintable('fixpost', POST_W, POST_H),
      'cord1': host.paintable('fixgallows', GALLOWS_W, GALLOWS_H), 'cord-1': host.paintable('fixgallows', GALLOWS_W, GALLOWS_H),
    };
    this.endTex = host.paintable('fixcordend', END_W, END_H);
  }

  event(e: SlugEvent, s: SlugsState, now: number) {
    if (e.k === 'boom' || e.k === 'land') this.stale = true;
    if (e.k === 'boom') {
      for (const f of this.fallen) {
        if (this.host.reduced) f.chain.still = 0;
        else kickChain(f.chain, e.x, e.y, e.r);
      }
      s.cords.forEach((c, i) => {
        const view = this.cords[i];
        if (!view || c.len === 0) return;
        const d = Math.hypot(c.x - e.x, c.y + c.len / 2 - e.y) - c.len / 2;
        const reach = e.r * 1.6 + 30;
        if (d < reach) this.swing(view, (c.x >= e.x ? 1 : -1) * SWING_BLAST * (1 - Math.max(0, d) / reach), now);
      });
    } else if (e.k === 'cord') {
      const view = this.cords[e.cord];
      if (view) this.swing(view, s.slugs[e.id].facing * SWING_GRAB, now);
    } else if (e.k === 'cordcut') {
      const c = s.cords[e.cord];
      const n = Math.max(1, Math.round(e.len / LINK));
      const xs = new Float64Array(n + 1).fill(c.x);
      const ys = Float64Array.from({ length: n + 1 }, (_, k) => e.y + (e.len * k) / n);
      this.fallen.push({ chain: { xs, ys, ox: xs.slice(), oy: ys.slice(), link: e.len / n, pinned: false, still: 0 }, segs: [] });
    }
  }

  draw(s: SlugsState, now: number, dt: number) {
    const sig = `${s.seed}|${s.bridges.map((b) => `${b.x0},${b.y0},${b.x1},${b.y1}`).join(';')}|${s.cords.map((c) => `${c.x},${c.y}`).join(';')}`;
    if (sig !== this.built) this.build(s, sig);
    this.paint();
    if (this.stale) {
      this.stale = false;
      this.checkRigging(s);
    }
    s.cords.forEach((c, i) => this.drawCord(s, c, this.cords[i], now));
    this.acc = Math.min(this.acc + dt, STEP_MS * STEPS_MOST);
    let steps = 0;
    for (; this.acc >= STEP_MS; this.acc -= STEP_MS) steps++;
    for (const f of this.fallen) this.drawFallen(s, f, steps);
  }

  private swing(view: CordView, size: number, now: number) {
    if (this.host.reduced) return;
    view.swing = size;
    view.swungAt = now;
  }

  private strip(key: string, tall: number, depth: number) {
    return this.host.world(this.host.scene.add.tileSprite(0, 0, 1, tall, key).setDepth(depth).setTileScale(1 / STRIP_RES, 1 / STRIP_RES));
  }

  /** Lay a strip from (x0, y0) to (x1, y1). The origin is set after the size, as the zip layer's strips are. */
  private lay(seg: Phaser.GameObjects.TileSprite, tall: number, x0: number, y0: number, x1: number, y1: number) {
    return seg.setSize(Math.hypot(x1 - x0, y1 - y0) + OVERLAP, tall).setOrigin(0, 0.5).setPosition(x0, y0).setRotation(Math.atan2(y1 - y0, x1 - x0));
  }

  private post(kind: string, toward: 1 | -1, x: number, y: number, ox: number, oy: number, w: number, h: number, back: number): PostView {
    const img = this.host.world(this.host.scene.add.image(x, y, this.postTex[`${kind}${toward}`]).setOrigin(ox / w, oy / h).setDepth(POST_DEPTH));
    return { img, x: x - toward * back, y: y + 1 };
  }

  private build(s: SlugsState, sig: string) {
    for (const view of this.bridges) {
      for (const p of view.posts) p.img.destroy();
      for (const r of view.rig) r.seg.destroy();
    }
    for (const view of this.cords) {
      view.gallows.img.destroy();
      view.end.destroy();
      for (const seg of view.segs) seg.destroy();
    }
    for (const f of this.fallen) for (const seg of f.segs) seg.destroy();
    this.fallen = [];
    this.built = sig;
    this.stale = true;
    this.bridges = s.bridges.map((b) => this.buildBridge(b));
    this.cords = s.cords.map((c) => ({
      gallows: this.post('cord', c.side, c.x - c.side * CORD_OUT, c.y + CORD_TIE, GALLOWS_X, GALLOWS_Y, GALLOWS_W, GALLOWS_H, 4),
      segs: Array.from({ length: Math.ceil(c.len / CORD_RUN) }, () => this.strip('slugcord', 3, CORD_DEPTH)),
      end: this.host.world(this.host.scene.add.image(0, 0, this.endTex).setOrigin(0.5, 2 / END_H).setDepth(END_DEPTH)),
      swing: 0,
      swungAt: 0,
    }));
    // The textures may already be painted at this zoom: new images still have to take their size.
    this.res = 0;
  }

  private buildBridge(b: Bridge): BridgeView {
    const dir = b.x1 > b.x0 ? 1 : -1;
    const rope = (x0: number, y0: number, x1: number, y1: number, planks: Rig['planks'], posts: number[]): Rig => ({
      seg: this.lay(this.strip('slugrail', 2, RAIL_DEPTH), 2, x0, y0, x1, y1), planks, posts,
    });
    const deck = (x: number) => ({ x, y: bridgeY(b, x) + 2 });
    if (b.kind === 'jetty') {
      // One taller post at the lip, and a stay from its top down to the planks near the free end.
      const tip = b.x1 - dir * BRIDGE_PLANK;
      return {
        posts: [this.post('stay', dir, b.x0, b.y0, POST_X, POST_Y, POST_W, POST_H, POST_BACK)],
        rig: [rope(b.x0 - dir * POST_BACK, b.y0 - STAY_RISE, tip, b.y1, [deck(tip), deck(b.x0 + dir * BRIDGE_PLANK)], [0])],
      };
    }
    const posts = [
      this.post('rail', 1, b.x0, b.y0, POST_X, POST_Y, POST_W, POST_H, POST_BACK),
      this.post('rail', -1, b.x1, b.y1, POST_X, POST_Y, POST_W, POST_H, POST_BACK),
    ];
    // The rail runs from post to post a hand's height over the deck, hung to it every other plank.
    const xs = [b.x0 - POST_BACK];
    for (let x = b.x0 + HANGER_GAP; x <= b.x1 - HANGER_GAP / 2; x += HANGER_GAP) xs.push(x);
    xs.push(b.x1 + POST_BACK);
    const railY = (i: number) => (i === 0 ? b.y0 : i === xs.length - 1 ? b.y1 : bridgeY(b, xs[i])) - RAIL_RISE;
    const last = xs.length - 1;
    const planks = (i: number) => (i === 0 || i === last ? [] : [deck(xs[i])]);
    const tied = (i: number) => (i === 0 ? [0] : i === last ? [1] : []);
    const rig: Rig[] = [];
    for (let i = 0; i < last; i++) rig.push(rope(xs[i], railY(i), xs[i + 1], railY(i + 1), [...planks(i), ...planks(i + 1)], [...tied(i), ...tied(i + 1)]));
    for (let i = 1; i < last; i++) rig.push(rope(xs[i], railY(i), xs[i], bridgeY(b, xs[i]) + 1, planks(i), []));
    return { posts, rig };
  }

  /** Posts whose ledge has gone, and ropes whose planks have, are not drawn. */
  private checkRigging(s: SlugsState) {
    const W = widthOf(s.terrain);
    const planked = (at: { x: number; y: number }) => s.terrain[at.y * W + at.x] === WOOD;
    for (const view of this.bridges) {
      const standing = view.posts.map((p) => solidAt(s.terrain, p.x, p.y) || solidAt(s.terrain, p.x, p.y + 2));
      for (const [k, p] of view.posts.entries()) p.img.setVisible(standing[k]);
      for (const r of view.rig) r.seg.setVisible(r.planks.every(planked) && r.posts.every((k) => standing[k]));
    }
    for (const { gallows: g } of this.cords) g.img.setVisible(solidAt(s.terrain, g.x, g.y) || solidAt(s.terrain, g.x, g.y + 2));
  }

  /** Repaint the small pictures when the zoom crosses a resolution step, and give every image its texture's new size. */
  private paint() {
    const res = this.host.res();
    if (res === this.res) return;
    this.res = res;
    const paint = (tex: Phaser.Textures.CanvasTexture, w: number, h: number, ox: number, oy: number, draw: (ctx: CanvasRenderingContext2D) => void) => {
      tex.setSize(w * res, h * res);
      const ctx = tex.context;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, tex.width, tex.height);
      ctx.setTransform(res, 0, 0, res, ox * res, oy * res);
      draw(ctx);
      tex.refresh();
    };
    for (const toward of [1, -1] as const) {
      paint(this.postTex[`rail${toward}`], POST_W, POST_H, POST_X, POST_Y, (ctx) => drawBridgePost(ctx, toward, RAIL_RISE));
      paint(this.postTex[`stay${toward}`], POST_W, POST_H, POST_X, POST_Y, (ctx) => drawBridgePost(ctx, toward, STAY_RISE));
      paint(this.postTex[`cord${toward}`], GALLOWS_W, GALLOWS_H, GALLOWS_X, GALLOWS_Y, (ctx) => drawCordGallows(ctx, toward));
    }
    paint(this.endTex, END_W, END_H, END_W / 2, 2, drawCordEnd);
    const sized = (img: Phaser.GameObjects.Image, w: number, h: number) => img.setSizeToFrame(img.texture.get()).updateDisplayOrigin().setDisplaySize(w, h);
    for (const view of this.bridges) for (const p of view.posts) sized(p.img, POST_W, POST_H);
    for (const view of this.cords) {
      sized(view.gallows.img, GALLOWS_W, GALLOWS_H);
      sized(view.end, END_W, END_H);
    }
  }

  private drawCord(s: SlugsState, c: Cord, view: CordView, now: number) {
    const n = Math.ceil(c.len / CORD_RUN);
    view.end.setVisible(c.len > 0);
    view.segs.forEach((seg, k) => seg.setVisible(k < n));
    if (c.len === 0) return;
    const age = now - view.swungAt;
    const swing = view.swing * Math.exp(-age / SWING_FADE) * Math.cos((age / SWING_MS) * Math.PI * 2);
    // A climber's weight holds the cord straight down to its hands; only what hangs below it swings.
    const held = s.grip && s.grip.cord === c.id ? this.host.drawnAt(s.grip.slug) : null;
    const taut = held ? Math.max(0, Math.min(c.len, held.y - c.y)) : 0;
    const at = (d: number) => {
      const free = d <= taut ? 0 : (d - taut) / Math.max(1, c.len - taut);
      return { x: c.x + swing * free * free, y: c.y + d };
    };
    let a = at(0);
    for (let k = 0; k < n; k++) {
      const b = at(Math.min(c.len, (k + 1) * CORD_RUN));
      this.lay(view.segs[k], 3, a.x, a.y, b.x, b.y);
      a = b;
    }
    view.end.setPosition(a.x, a.y);
  }

  private drawFallen(s: SlugsState, f: Fallen, steps: number) {
    const { chain } = f;
    const gone = chain.ys.every((y) => y > H);
    if (!gone && chain.still < STILL_STEPS) {
      const most = this.host.reduced ? SETTLE_MOST : steps;
      for (let k = 0; k < most && chain.still < STILL_STEPS && !chain.ys.every((y) => y > H); k++) stepChain(chain, s.terrain);
    }
    const n = chain.xs.length - 1;
    while (f.segs.length < n) f.segs.push(this.strip('slugcord', 3, CORD_DEPTH));
    for (let i = 0; i < n; i++) {
      this.lay(f.segs[i], 3, chain.xs[i], chain.ys[i], chain.xs[i + 1], chain.ys[i + 1]).setVisible(chain.ys[i] <= H || chain.ys[i + 1] <= H);
    }
  }
}

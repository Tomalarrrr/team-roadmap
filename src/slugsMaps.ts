// Slugs map designs. Each design is its own landscape family (a cavern, sky
// islands, two castles...) and the seed only varies the details, so a match on
// "Twin forts" is always two castles across a moat, never a different shape.
//
// Like the rest of the rules this is a pure function of the seed: integer
// arithmetic and seeded hashing only, because both online players build the
// land from the same seed and must get the same bytes. Imports from the rules
// are only used inside functions, so the rules can import this file back.

import type { ThemeId } from './components/slugs/slugThemes';
import { buildTerrain, FIELD_W, H, randInt, STEP_PX, WATER_START, widthOf } from './slugsGameLogic';

export type MapDesignId =
  | 'classic'
  | 'cavern'
  | 'sky'
  | 'forts'
  | 'canyon'
  | 'hive'
  | 'spires'
  | 'arch'
  | 'toadstools'
  | 'wreck'
  | 'volcano'
  | 'archipelago'
  | 'cheese'
  | 'tree'
  | 'rooftops'
  | 'ziggurat'
  | 'letters'
  | 'bowl'
  | 'siege'
  | 'gears'
  | 'skeleton'
  | 'antfarm'
  | 'pirates';

export const MAP_DESIGNS: Record<MapDesignId, { name: string; blurb: string; theme: ThemeId }> = {
  classic: { name: 'Islands', blurb: 'One to three rolling islands with a few holes and floating rocks.', theme: 'tropical' },
  cavern: { name: 'Drowned cavern', blurb: 'A rock roof over the whole map with stalactites, pillars and a lake floor; shots go under the roof.', theme: 'caves' },
  sky: { name: 'Sky islands', blurb: 'Islands floating at two heights with open drops between them, and caves cut into the bigger ones.', theme: 'floating' },
  forts: { name: 'Twin forts', blurb: 'Two castles with towers, battlements, rooms and a cellar tunnel, facing each other over a moat.', theme: 'snow' },
  canyon: { name: 'Canyon', blurb: 'Two high plateaus split by a deep gorge with overhanging lips, alcoves in the walls and a stone bridge.', theme: 'canyon' },
  hive: { name: 'Hive mountain', blurb: 'One mountain bored through with rooms and tunnels, opening onto both slopes.', theme: 'countryside' },
  spires: { name: 'Spires', blurb: 'Tall rock needles of different heights rising from the sea, with ledges and thin bridges.', theme: 'fantasy' },
  arch: { name: 'Sea arch', blurb: 'Two headlands joined by a huge stone arch over open water, with sea caves and stacks below.', theme: 'coast' },
  toadstools: { name: 'Toadstool wood', blurb: 'Giant mushrooms at three heights over low ground; stand on the caps, shelter under them.', theme: 'fantasy' },
  wreck: { name: 'Shipwreck', blurb: 'A steel ship broken in two on the sandbanks, with decks and holds to fight through.', theme: 'tropical' },
  volcano: { name: 'Volcano', blurb: 'A tall cone with a crater, lava tubes running through it and shelves on the flanks.', theme: 'volcano' },
  archipelago: { name: 'Archipelago', blurb: 'A long chain of small islets and sea stacks with water between every one.', theme: 'tropical' },
  cheese: { name: 'Cheese wedge', blurb: 'A wedge of holey cheese on a board over the sea, its round holes joined by mouse runs, with a knife stuck in the top.', theme: 'countryside' },
  tree: { name: 'Great tree', blurb: 'One huge hollow tree: rooms stacked up the trunk, branches at several heights to stand on, and roots arching over the water.', theme: 'fantasy' },
  rooftops: { name: 'Rooftops', blurb: 'City blocks of different heights standing in the water, with rooms on every floor, girder walkways between them and a crane.', theme: 'industrial' },
  ziggurat: { name: 'Ziggurats', blurb: 'Stepped pyramids with stairs up alternate faces, a hall and a chamber inside, and a shaft down from the summit temple.', theme: 'canyon' },
  letters: { name: 'Big letters', blurb: 'The word SLUGS in giant letters over a broken underline; stand on the strokes and hide inside the curves.', theme: 'floating' },
  bowl: { name: 'Half-pipe', blurb: 'A deep bowl with overhanging lips and floodlight towers; anything dropped rolls to the floor, where a box and a drain to the sea wait.', theme: 'industrial' },
  siege: { name: 'Siege', blurb: 'A wide castle with a great hall and a tall one with a spire, on facing hills over a ditch with a ruined watchtower; a broken bridge, a drawbridge and a tunnel between the dungeons.', theme: 'countryside' },
  gears: { name: 'Clockwork', blurb: 'Giant meshing gears over the floor of a clock case, with steel teeth on their rims and a pendulum hanging free.', theme: 'industrial' },
  skeleton: { name: 'Skeleton', blurb: 'The bones of a huge beast lying in the sand: ribs to shelter under, a spine to walk along and a skull to hole up in.', theme: 'canyon' },
  antfarm: { name: 'Ant farm', blurb: 'A thin crust with anthills over a deep maze of narrow galleries and chambers, between the glass frame of an ant farm.', theme: 'caves' },
  pirates: { name: 'Pirate ships', blurb: 'Two ships bow to bow with a plank between them: cabins and holds below decks, masts with sails, yards and crow\'s nests above.', theme: 'tropical' },
};

export const MAP_DESIGN_IDS = Object.keys(MAP_DESIGNS) as MapDesignId[];

const BUILDERS: Record<MapDesignId, (seed: number, W: number) => Uint8Array> = {
  classic: buildTerrain,
  cavern,
  sky,
  forts,
  canyon,
  hive,
  spires,
  arch,
  toadstools,
  wreck,
  volcano,
  archipelago,
  cheese,
  tree,
  rooftops,
  ziggurat,
  letters,
  bowl,
  siege,
  gears,
  skeleton,
  antfarm,
  pirates,
};

/** The land for a design and seed, one byte a pixel, `width` by H: 0 air, 1 land, 2 girder steel. */
export function buildMap(design: MapDesignId, seed: number, width = FIELD_W.regular): Uint8Array {
  return BUILDERS[design](seed >>> 0, width);
}

/** Girder: solid and destructible like soil, painted as steel plate. */
const GIRDER = 2;

type Rng = { rng: number };

const rng = (seed: number, salt: number): Rng => ({ rng: (seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0 });
/** A whole number in a..b inclusive. */
const pick = (g: Rng, a: number, b: number) => a + randInt(g, b - a + 1);
/** A length laid out for the regular field, scaled to a field W wide; unchanged at the regular width. */
const fit = (a: number, W: number) => Math.trunc((a * W) / FIELD_W.regular);

function isqrt(n: number): number {
  let r = Math.floor(Math.sqrt(n));
  while (r * r > n) r--;
  while ((r + 1) * (r + 1) <= n) r++;
  return r;
}

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

/** Smooth 1D noise in -amp..amp, on a grid of `cell` px. */
function wave(x: number, cell: number, amp: number, seed: number): number {
  const i = Math.floor(x / cell);
  const f = x - i * cell;
  const a = hash(i, 0, seed) & 1023;
  const b = hash(i + 1, 0, seed) & 1023;
  const s = Math.trunc((f * f * (3 * cell - 2 * f)) / (cell * cell));
  const v = a + Math.trunc(((b - a) * s) / cell);
  return Math.trunc(((2 * v - 1023) * amp) / 1023);
}

// --- Drawing on the mask. Everything clips to the map. ---

function rect(t: Uint8Array, x0: number, y0: number, x1: number, y1: number, v: number): void {
  const W = widthOf(t);
  const ax = Math.max(0, Math.min(x0, x1));
  const bx = Math.min(W - 1, Math.max(x0, x1));
  if (bx < ax) return;
  for (let y = Math.max(0, Math.min(y0, y1)); y <= Math.min(H - 1, Math.max(y0, y1)); y++) t.fill(v, y * W + ax, y * W + bx + 1);
}

function column(t: Uint8Array, x: number, y0: number, y1: number, v: number): void {
  const W = widthOf(t);
  if (x < 0 || x >= W) return;
  for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) t[y * W + x] = v;
}

function ellipse(t: Uint8Array, cx: number, cy: number, rx: number, ry: number, v: number): void {
  for (let dy = -ry; dy <= ry; dy++) {
    const hw = Math.trunc((rx * isqrt(ry * ry - dy * dy)) / ry);
    rect(t, cx - hw, cy + dy, cx + hw, cy + dy, v);
  }
}

/** A round-ended stroke of radius r from one point to another. */
function tube(t: Uint8Array, x0: number, y0: number, x1: number, y1: number, r: number, v: number): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / Math.max(1, r >> 1)));
  for (let i = 0; i <= n; i++) ellipse(t, x0 + Math.trunc(((x1 - x0) * i) / n), y0 + Math.trunc(((y1 - y0) * i) / n), r, r, v);
}

const solid = (t: Uint8Array, x: number, y: number) => {
  const W = widthOf(t);
  return x >= 0 && x < W && y >= 0 && y < H && t[y * W + x] !== 0;
};

/** First solid row in a column from `from` down, or H if none. */
function surface(t: Uint8Array, x: number, from = 0): number {
  const W = widthOf(t);
  for (let y = from; y < H; y++) if (t[y * W + x] !== 0) return y;
  return H;
}

/**
 * Push every pixel by a smooth random offset of up to `amp` px, so ruled and
 * round shapes come out weathered. Offsets are kept on a coarse grid and
 * interpolated, which is far cheaper than noise per pixel.
 */
function warp(t: Uint8Array, amp: number, cell: number, seed: number): Uint8Array {
  const W = widthOf(t);
  const gw = Math.floor(W / cell) + 2;
  const gh = Math.floor(H / cell) + 2;
  const ox = new Int32Array(gw * gh);
  const oy = new Int32Array(gw * gh);
  for (let i = 0; i < gw * gh; i++) {
    ox[i] = (hash(i, 1, seed) % (2 * amp + 1)) - amp;
    oy[i] = (hash(i, 2, seed) % (2 * amp + 1)) - amp;
  }
  const out = new Uint8Array(W * H);
  const cc = cell * cell;
  for (let y = 0; y < H; y++) {
    const iy = Math.floor(y / cell);
    const fy = y - iy * cell;
    for (let x = 0; x < W; x++) {
      const ix = Math.floor(x / cell);
      const fx = x - ix * cell;
      const k = iy * gw + ix;
      const lerp = (o: Int32Array) => {
        const top = o[k] * cell + (o[k + 1] - o[k]) * fx;
        const bottom = o[k + gw] * cell + (o[k + gw + 1] - o[k + gw]) * fx;
        return Math.trunc((top * cell + (bottom - top) * fy) / cc);
      };
      const sx = Math.min(W - 1, Math.max(0, x + lerp(ox)));
      const sy = Math.min(H - 1, Math.max(0, y + lerp(oy)));
      out[y * W + x] = t[sy * W + sx];
    }
  }
  return out;
}

/** One 3x3 majority pass to rub off single-pixel spikes and pits. The outer frame is left as it is. */
function smooth(t: Uint8Array): Uint8Array {
  const W = widthOf(t);
  const out = t.slice();
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      let n = 0;
      for (let dy = -W; dy <= W; dy += W) n += (t[i + dy - 1] !== 0 ? 1 : 0) + (t[i + dy] !== 0 ? 1 : 0) + (t[i + dy + 1] !== 0 ? 1 : 0);
      out[i] = n >= 5 ? t[i] || 1 : 0;
    }
  }
  return out;
}

/**
 * Fill every pocket of air above the water that reaches neither an open edge
 * of the map (top, left, right) nor the water, so the land has no sealed
 * bubbles in it. Air over water, such as the space under a bridge, is kept:
 * it is open to the sea, and the rules will not seat a slug there unless it
 * also reaches open air. A map whose edges are all rock (the cavern) keeps
 * its largest pocket.
 */
function seal(t: Uint8Array): Uint8Array {
  const W = widthOf(t);
  const rows = WATER_START;
  const label = new Int32Array(W * rows).fill(-1);
  const stack = new Int32Array(W * rows);
  const sizes: number[] = [];
  const open: boolean[] = [];
  for (let start = 0; start < W * rows; start++) {
    if (t[start] !== 0 || label[start] >= 0) continue;
    const id = sizes.length;
    let size = 0;
    let edge = false;
    let top = 0;
    stack[top++] = start;
    label[start] = id;
    while (top > 0) {
      const i = stack[--top];
      size++;
      const x = i % W;
      if (i < W || x === 0 || x === W - 1 || i >= W * (rows - 1)) edge = true;
      if (x > 0 && t[i - 1] === 0 && label[i - 1] < 0) { label[i - 1] = id; stack[top++] = i - 1; }
      if (x < W - 1 && t[i + 1] === 0 && label[i + 1] < 0) { label[i + 1] = id; stack[top++] = i + 1; }
      if (i >= W && t[i - W] === 0 && label[i - W] < 0) { label[i - W] = id; stack[top++] = i - W; }
      if (i + W < W * rows && t[i + W] === 0 && label[i + W] < 0) { label[i + W] = id; stack[top++] = i + W; }
    }
    sizes.push(size);
    open.push(edge);
  }
  const keep = open.slice();
  if (!open.includes(true) && sizes.length > 0) keep[sizes.indexOf(Math.max(...sizes))] = true;
  for (let i = 0; i < W * rows; i++) if (label[i] >= 0 && !keep[label[i]]) t[i] = 1;
  return t;
}

/** Merlons along the top of a wall: teeth a slug can step over (so the wall walk is not a row of pits) with 20 px gaps it can stand in. */
function battlements(t: Uint8Array, x0: number, x1: number, top: number, v: number): void {
  for (let x = x0; x + 9 <= x1; x += 30) rect(t, x, top - STEP_PX, x + 9, top - 1, v);
  rect(t, x1 - 9, top - STEP_PX, x1, top - 1, v);
}

// --- Designs ---

/**
 * A closed cave: rock roof and walls to the water, so nothing can be lobbed
 * over the top. Pillars carry the roof and each has a window, or the cave
 * would be split into rooms that only meet underwater.
 */
function cavern(seed: number, W: number): Uint8Array {
  const g = rng(seed, 1);
  const t = new Uint8Array(W * H);
  const roof = new Int32Array(W);
  for (let x = 0; x < W; x++) roof[x] = 78 + wave(x, 170, 30, seed) + wave(x, 41, 10, seed + 1);
  const wallL = pick(g, 34, 60);
  const wallR = pick(g, 34, 60);
  for (let y = 0; y < H; y++) {
    const foot = y > 380 ? Math.trunc((y - 380) / 3) : 0;
    rect(t, 0, y, wallL + wave(y, 60, 14, seed + 2) + foot, y, 1);
    rect(t, W - 1 - wallR - wave(y, 60, 14, seed + 3) - foot, y, W - 1, y, 1);
  }
  for (let x = 0; x < W; x++) column(t, x, 0, roof[x], 1);

  // Lake floor: flat-topped mounds with water between them.
  const floor = new Int32Array(W).fill(H);
  for (let x = wallL + 90 + pick(g, 0, 60); x < W - wallR - 160; ) {
    const hw = pick(g, 80, 170);
    const cx = x + hw;
    const ty = pick(g, 470, 545);
    for (let dx = -2 * hw; dx <= 2 * hw; dx++) {
      const d = Math.max(0, Math.abs(dx) - (hw >> 1));
      const y = ty + Math.trunc((d * d * 150) / (hw * hw)) + wave(cx + dx, 29, 6, seed + 4);
      if (cx + dx >= 0 && cx + dx < W) floor[cx + dx] = Math.min(floor[cx + dx], y);
    }
    x = cx + hw + pick(g, 70, 170);
  }
  for (let x = 0; x < W; x++) column(t, x, floor[x], H - 1, 1);

  const pillars: number[] = [];
  const nPillars = pick(g, 2, 3);
  for (let k = 0; k < nPillars; k++) {
    const px = Math.trunc((W * (k + 1)) / (nPillars + 1)) + pick(g, -90, 90);
    pillars.push(px);
    const mid = pick(g, 260, 380);
    for (let y = 0; y < H; y++) {
      const hw = 20 + Math.trunc((Math.abs(y - mid) * 34) / 300) + wave(y, 50, 5, seed + 10 + k);
      rect(t, px - hw, y, px + hw, y, 1);
    }
    ellipse(t, px + pick(g, -6, 6), pick(g, 250, 420), pick(g, 34, 44), pick(g, 26, 36), 0);
  }

  const stalactites = pick(g, 16, 24);
  for (let k = 0; k < stalactites; k++) {
    const x = pick(g, wallL + 40, W - wallR - 40);
    if (pillars.some((p) => Math.abs(p - x) < 70)) continue;
    const room = surface(t, x, roof[x] + 2) - roof[x];
    const len = Math.min(pick(g, 40, 200), room - 110);
    const base = pick(g, 9, 24);
    for (let dy = 0; dy < len; dy++) {
      const hw = Math.trunc((base * (len - dy)) / len) + (dy < 14 ? (14 - dy) >> 1 : 0);
      const xc = x + wave(dy + k * 97, 34, 3, seed + 5);
      rect(t, xc - hw, roof[x] - 4 + dy, xc + hw, roof[x] - 4 + dy, 1);
    }
  }

  // Shelves out of the side walls, at heights that differ between the sides.
  for (const side of [-1, 1]) {
    const levels = side < 0 ? [pick(g, 240, 300), pick(g, 380, 440)] : [pick(g, 300, 350), pick(g, 420, 460)];
    for (const y of levels) {
      const len = pick(g, 110, 210);
      const th = pick(g, 22, 32);
      const wall = side < 0 ? wallL + 20 : W - 1 - wallR - 20;
      for (let u = -30; u <= len; u++) {
        const depth = th + Math.trunc(((len - Math.max(0, u)) * th) / len);
        const x = wall - side * u;
        column(t, x, y, y + depth - (u > len - 12 ? (u - len + 12) * 2 : 0), 1);
      }
    }
  }

  // Shelves hung from the roof on a rock stem, in the open middle of the cave.
  const shelves = pick(g, 2, 3);
  for (let k = 0; k < shelves; k++) {
    const x = Math.trunc((W * (2 * k + 1)) / (2 * shelves)) + pick(g, -60, 60);
    if (pillars.some((p) => Math.abs(p - x) < 170)) continue;
    const y = Math.min(pick(g, 250, 340), surface(t, x, roof[x] + 2) - 120);
    tube(t, x, roof[x], x + pick(g, -10, 10), y, pick(g, 12, 18), 1);
    const hw = pick(g, 60, 100);
    for (let dx = -hw; dx <= hw; dx++) column(t, x + dx, y, y + 14 + Math.trunc(((hw - Math.abs(dx)) * 16) / hw), 1);
  }

  const mites = pick(g, 6, 10);
  for (let k = 0; k < mites; k++) {
    const x = pick(g, wallL + 60, W - wallR - 60);
    const y = surface(t, x, 200);
    if (y > WATER_START - 30) continue;
    const len = pick(g, 18, 50);
    const base = pick(g, 7, 13);
    for (let dy = 0; dy < len; dy++) {
      const hw = Math.trunc((base * (len - dy)) / len);
      rect(t, x - hw, y + 6 - dy, x + hw, y + 6 - dy, 1);
    }
  }
  return seal(smooth(warp(t, 5, 22, seed + 9)));
}

/** A floating island: a domed top and a ragged hanging keel. */
function island(t: Uint8Array, cx: number, ty: number, hw: number, depth: number, seed: number): void {
  for (let x = cx - hw; x <= cx + hw; x++) {
    const d = Math.abs(x - cx);
    const shoulder = d > hw - 28 ? Math.trunc(((d - hw + 28) * (d - hw + 28)) / 14) : 0;
    const top = ty + wave(x, 37, 4, seed) + shoulder;
    const keel = ty + 16 + Math.trunc((depth * (hw * hw - d * d)) / (hw * hw)) + wave(x, 13, 9, seed + 1) + wave(x, 41, 12, seed + 2);
    if (keel > top) column(t, x, top, keel, 1);
  }
}

/** Islands at two heights in five or six slots, with stepping stones in the gaps and nothing to fall onto but water. */
function sky(seed: number, W: number): Uint8Array {
  const g = rng(seed, 2);
  const t = new Uint8Array(W * H);
  const cols = pick(g, 5, 6);
  const slot = Math.trunc((W - 80) / cols);
  const caves: [number, number, number, number][] = [];
  for (let c = 0; c < cols; c++) {
    const mid = 40 + c * slot + (slot >> 1);
    const most = (slot >> 1) - 24;
    if (randInt(g, 3) > 0) {
      const lean = randInt(g, 2) ? 1 : -1;
      const hw1 = pick(g, 70, Math.min(130, most));
      const ty1 = pick(g, 110, 230);
      const d1 = pick(g, 50, 90);
      const cx1 = mid + lean * pick(g, 0, Math.max(0, most - hw1));
      island(t, cx1, ty1, hw1, d1, seed + c * 16);
      const hw2 = pick(g, Math.min(80, most), most);
      const ty2 = Math.max(ty1 + d1 + 100, pick(g, 340, 450));
      const d2 = Math.min(pick(g, 60, 110), WATER_START - 70 - ty2);
      const cx2 = mid - lean * pick(g, 0, Math.max(0, most - hw2));
      island(t, cx2, ty2, hw2, d2, seed + c * 16 + 5);
      if (hw2 >= 110) caves.push([cx2, ty2, hw2, -lean]);
    } else {
      const hw = pick(g, Math.min(110, most), most);
      const ty = pick(g, 230, 380);
      island(t, mid + pick(g, -20, 20), ty, hw, Math.min(pick(g, 90, 150), WATER_START - 70 - ty), seed + c * 16 + 9);
      caves.push([mid, ty, hw, randInt(g, 2) ? 1 : -1]);
    }
  }

  const stones = pick(g, 8, 12);
  for (let k = 0, tries = 0; k < stones && tries < 200; tries++) {
    const x = pick(g, 60, W - 60);
    const y = pick(g, 110, 520);
    const rx = pick(g, 16, 30);
    let clear = true;
    for (let yy = y - 60; yy <= y + 60 && clear; yy += 6) for (let xx = x - rx - 50; xx <= x + rx + 50 && clear; xx += 6) if (solid(t, xx, yy)) clear = false;
    if (!clear) continue;
    island(t, x, y, rx, pick(g, 8, 18), seed + 400 + k);
    k++;
  }

  const stacks = pick(g, 1, 3);
  for (let k = 0; k < stacks; k++) {
    const x = pick(g, 100, W - 100);
    const top = pick(g, 540, 575);
    if (solid(t, x, top - 60) || solid(t, x, top - 140)) continue;
    const hw = pick(g, 18, 32);
    for (let y = top; y < H; y++) rect(t, x - hw - Math.trunc((y - top) / 6), y, x + hw + Math.trunc((y - top) / 6), y, 1);
  }

  const out = smooth(warp(t, 4, 18, seed + 7));
  // Caves after the warp, so their floors stay flat enough to stand on.
  for (const [cx, ty, hw, side] of caves) {
    const y = ty + 40;
    if (surface(out, cx, ty - 10) > ty + 12) continue;
    ellipse(out, cx, y, Math.trunc(hw / 3), 20, 0);
    rect(out, cx - Math.trunc(hw / 3), y, cx + Math.trunc(hw / 3), y + 6, 1);
    tube(out, cx, y - 4, cx + side * (hw + 30), y - 4, 15, 0);
  }
  return seal(out);
}

type CastlePlan = { rearW: number; rearH: number; wallA: number; keepW: number; keepH: number; wallB: number; wallH: number; frontW: number; frontH: number };

/** A castle's widths and heights, rear tower to front. Both castles are built from the one plan. */
function castlePlan(g: Rng): CastlePlan {
  const rearW = pick(g, 50, 62);
  const rearH = pick(g, 150, 190);
  const wallA = pick(g, 70, 100);
  const keepW = pick(g, 100, 120);
  const keepH = pick(g, 260, 310);
  const wallB = pick(g, 90, 120);
  const wallH = pick(g, 105, 125);
  const frontW = pick(g, 64, 76);
  const frontH = pick(g, 180, 220);
  return { rearW, rearH, wallA, keepW, keepH, wallB, wallH, frontW, frontH };
}

/**
 * One castle facing the enemy. Drawn through `R`, which mirrors it for the
 * right-hand side, so both castles are the same shape and neither side has
 * the better fort.
 */
function castle(t: Uint8Array, c: CastlePlan, gy: number, x0: number, mirror: boolean): number {
  const W = widthOf(t);
  const R = (a: number, y0: number, b: number, y1: number, v: number) => (mirror ? rect(t, W - 1 - a, y0, W - 1 - b, y1, v) : rect(t, a, y0, b, y1, v));
  const crenels = (a: number, b: number, top: number) => {
    for (let x = a; x + 9 <= b; x += 30) R(x, top - STEP_PX, x + 9, top - 1, 1);
    R(b - 9, top - STEP_PX, b, top - 1, 1);
  };
  // Rooms one above another, each with a doorway on the enemy side at floor level.
  const rooms = (a: number, b: number, top: number, from: number) => {
    let k = 0;
    for (let floor = gy - from; floor - 50 > top + 20; floor -= 64, k++) {
      R(a + 12, floor - 50, b - 12, floor - 1, 0);
      R(b - 12, floor - 32, b + 1, floor - 1, 0);
      if (k > 0) R(k % 2 ? a + 12 : b - 40, floor, k % 2 ? a + 40 : b - 12, floor + 14, 0);
    }
  };
  const { rearW, wallA, keepW, wallB, frontW } = c;
  const rearTop = gy - c.rearH;
  const keepTop = gy - c.keepH;
  const wallTop = gy - c.wallH;
  const frontTop = gy - c.frontH;
  const k0 = x0 + rearW + wallA;
  const k1 = k0 + keepW;
  const f0 = k1 + wallB;
  const f1 = f0 + frontW;

  R(x0, gy, f1, H - 1, 1);
  R(x0, rearTop, x0 + rearW, gy, 1);
  crenels(x0, x0 + rearW, rearTop);
  R(x0 + rearW, wallTop + 15, k0, gy, 1);
  crenels(x0 + rearW, k0, wallTop + 15);
  R(k0, keepTop, k1, gy, 1);
  crenels(k0, k1, keepTop);
  R(k1, wallTop, f0, gy, 1);
  crenels(k1, f0, wallTop);
  R(f0, frontTop, f1, gy, 1);
  crenels(f0, f1, frontTop);

  rooms(k0, k1, keepTop, 14);
  rooms(f0, f1, frontTop, 14);
  rooms(x0, x0 + rearW, rearTop, 80);
  // Gate passage at ground level from the keep, under the front wall, into the front tower.
  R(k1 - 12, gy - 40, f0 + 12, gy - 14, 0);
  // Gallery inside the back wall, opening into the keep.
  R(x0 + rearW + 10, wallTop + 40, k0 + 12, wallTop + 80, 0);
  // Cellar under the keep, with a hatch up into it and a tunnel out toward the moat.
  R(k0 + 12, gy + 16, k1 - 12, gy + 60, 0);
  R(k0 + 40, gy - 14, k0 + 66, gy + 16, 0);
  return mirror ? W - 1 - f1 : f1;
}

function forts(seed: number, W: number): Uint8Array {
  const g = rng(seed, 3);
  const t = new Uint8Array(W * H);
  const gy = pick(g, 450, 490);
  let x0 = pick(g, 50, 110);
  let moat = pick(g, 150, 230);
  let isle = pick(g, 40, 60);
  const isleTop = pick(g, 520, 560);
  const stump = pick(g, 60, 110);
  const plan = castlePlan({ rng: g.rng });
  // The moat's slope starts `shoulder` px behind the bank; `stub` is the shortest bridge end.
  let shoulder = 160;
  let slope = 140;
  let stub = 90;
  if (W < FIELD_W.regular) {
    // A castle laid out for the regular field is deeper than half a small one,
    // and stood both over the moat. The towers keep their width, or their rooms
    // would be too narrow to stand in; the walls between them, the moat and its
    // islet shrink with the field, and what is left over is the outer ground.
    plan.wallA = fit(plan.wallA, W);
    plan.wallB = fit(plan.wallB, W);
    const depth = plan.rearW + plan.wallA + plan.keepW + plan.wallB + plan.frontW;
    // 90 px of bank between the front tower and the moat, 20 px of ground behind the castle.
    const spare = W / 2 - 90 - depth;
    // No narrower than 120, so the bridge ends stay clear of the islet's tower.
    moat = Math.min(Math.max(120, fit(moat, W)), spare - 20);
    x0 = Math.max(20, Math.min(fit(x0, W), spare - moat));
    isle = fit(isle, W);
    shoulder = fit(shoulder, W);
    // As deep at the bank as on the regular field, over the shorter slope.
    slope = fit(fit(slope, W), W);
    stub = fit(stub, W);
  }
  const bank = W / 2 - moat;
  for (let x = 0; x < W; x++) {
    const d = Math.abs(x - W / 2);
    const s = x < W / 2 ? seed + 1 : seed + 2;
    let top = gy + 4 + wave(x, 90, 14, s) + wave(x, 23, 4, s + 9);
    if (d < moat + shoulder) top += Math.trunc(((moat + shoulder - d) * (moat + shoulder - d)) / slope);
    column(t, x, top, H - 1, 1);
  }
  // Islet in the moat with the stump of an old tower on it.
  for (let dx = -isle - 40; dx <= isle + 40; dx++) {
    const d = Math.max(0, Math.abs(dx) - isle);
    column(t, W / 2 + dx, isleTop + Math.trunc((d * d) / 12) + wave(dx, 17, 4, seed + 3), H - 1, 1);
  }
  for (let dx = -22; dx <= 22; dx++) column(t, W / 2 + dx, isleTop - stump + (hash(dx >> 2, 7, seed) & 15), isleTop, 1);
  const land = seal(smooth(warp(t, 4, 20, seed + 4)));

  castle(land, plan, gy, x0, false);
  const front = castle(land, plan, gy, x0, true);
  const frontL = W - 1 - front;
  // A broken bridge reaching out from each bank, on a pier.
  const reach = pick(g, stub, Math.max(stub, moat - 70));
  for (const side of [-1, 1]) {
    const a = side < 0 ? Math.min(frontL + 30, bank - 40) : W - 1 - Math.min(frontL + 30, bank - 40);
    const b = side < 0 ? bank + reach : W - 1 - bank - reach;
    rect(land, a, gy - 6, b, gy + 10, 1);
    rect(land, b + side * 6, gy + 10, b + side * 30, H - 1, 1);
    battlements(land, Math.min(a, b), Math.max(a, b), gy - 6, 1);
    // A tunnel from the castle cellar to the bank, coming out under the bridge.
    const cellar = side < 0 ? x0 + 140 : W - 1 - x0 - 140;
    tube(land, cellar, gy + 46, side < 0 ? bank - 10 : W - 1 - bank + 10, gy + 60, 14, 0);
  }
  return seal(land);
}

/** Two plateaus with a gorge between; the gorge walls narrow toward the water and are undercut, so the lips overhang. */
function canyon(seed: number, W: number): Uint8Array {
  const g = rng(seed, 4);
  const t = new Uint8Array(W * H);
  const mid = (W >> 1) + pick(g, -80, 80);
  const half = pick(g, 130, 190);
  const base = [pick(g, 150, 200), pick(g, 150, 200)];
  const outer = [pick(g, 40, 110), pick(g, 40, 110)];
  const top = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    const s = x < mid ? 0 : 1;
    top[x] = base[s] + 38 * Math.trunc((wave(x, 240, 55, seed + 5 + s) + 55) / 38) + wave(x, 23, 3, seed + 7);
  }
  const edgeOf = (side: number, y: number) => {
    const s = seed + 20 + side;
    const lip = y < base[side] + 46 ? 46 : 0;
    const depth = y - base[side];
    const narrowing = Math.trunc((Math.max(0, depth) * 12) / 100);
    const c = base[side] + 230;
    const u = Math.abs(y - c);
    const bulge = u < 130 ? Math.trunc((60 * (130 * 130 - u * u)) / (130 * 130)) : 0;
    return half - narrowing + bulge - lip + wave(y, 60, 16, s);
  };
  for (let y = 0; y < H; y++) {
    const eL = mid - edgeOf(0, y);
    const eR = mid + edgeOf(1, y);
    const oL = outer[0] + wave(y, 70, 14, seed + 30) + (y > WATER_START - 90 ? -Math.trunc((y - WATER_START + 90) / 2) : 0);
    const oR = W - 1 - outer[1] - wave(y, 70, 14, seed + 31) - (y > WATER_START - 90 ? -Math.trunc((y - WATER_START + 90) / 2) : 0);
    for (let x = Math.max(0, oL); x <= eL; x++) if (y >= top[x]) t[y * W + x] = 1;
    for (let x = eR; x <= Math.min(W - 1, oR); x++) if (y >= top[x]) t[y * W + x] = 1;
  }
  // Sea caves at the foot of the outer cliffs.
  ellipse(t, outer[0] + pick(g, 20, 50), WATER_START - 20, pick(g, 50, 80), pick(g, 36, 52), 0);
  ellipse(t, W - 1 - outer[1] - pick(g, 20, 50), WATER_START - 20, pick(g, 50, 80), pick(g, 36, 52), 0);

  const land = smooth(warp(t, 4, 20, seed + 8));
  const wallAt = (side: number, y: number) => {
    if (side < 0) {
      for (let x = mid; x > 0; x--) if (solid(land, x, y)) return x;
      return 0;
    }
    for (let x = mid; x < W - 1; x++) if (solid(land, x, y)) return x;
    return W - 1;
  };

  // Alcoves cut into the gorge walls, staggered so the two sides look at each other across the drop.
  const alcoves: [number, number, number][] = [];
  for (const side of [-1, 1]) {
    const b = base[side < 0 ? 0 : 1];
    for (let k = 0; k < 3; k++) {
      const floor = b + 120 + k * 115 + (side > 0 ? 55 : 0) + pick(g, -15, 15);
      if (floor > WATER_START - 50) continue;
      const e = wallAt(side, floor - 20);
      const depth = pick(g, 70, 120);
      const back = e - side * depth;
      rect(land, back, floor - 40, e + side * 6, floor - 1, 0);
      ellipse(land, back, floor - 22, 18, 18, 0);
      rect(land, back - 20, floor, back + 20, floor + 8, 1);
      alcoves.push([side, back, floor]);
    }
    // A shelf jutting out between the alcoves.
    const sy = b + 175 + (side > 0 ? -55 : 55) + pick(g, -10, 10);
    const se = wallAt(side, sy + 8);
    const len = pick(g, 50, 80);
    for (let u = -12; u <= len; u++) column(land, se + side * u, sy, sy + 16 + Math.trunc(((len - Math.max(0, u)) * 16) / len), 1);
  }

  // A stone bridge across the gorge, sometimes broken; else a pillar standing in the water.
  if (randInt(g, 100) < 60) {
    const yb = Math.max(base[0], base[1]) + pick(g, 90, 150);
    const a = wallAt(-1, yb) - 20;
    const b = wallAt(1, yb) + 20;
    const sag = pick(g, 18, 36);
    const hl = (b - a) >> 1;
    for (let x = a; x <= b; x++) {
      const u = x - a - hl;
      const y = yb + Math.trunc((sag * (hl * hl - u * u)) / (hl * hl));
      column(land, x, y, y + 20 + Math.trunc((u * u * 20) / (hl * hl)), 1);
    }
    if (randInt(g, 100) < 45) {
      const gap = pick(g, 45, 80);
      const at = a + hl + pick(g, -hl >> 1, hl >> 1);
      rect(land, at - (gap >> 1), yb - 10, at + (gap >> 1), yb + sag + 50, 0);
    }
  } else {
    const x = mid + pick(g, -30, 30);
    const yh = Math.max(base[0], base[1]) + pick(g, 200, 270);
    for (let y = yh; y < H; y++) {
      const hw = 28 + wave(y, 40, 6, seed + 40) + (y > WATER_START - 40 ? (y - WATER_START + 40) >> 1 : 0);
      rect(land, x - hw, y, x + hw, y, 1);
    }
    for (let dx = -60; dx <= 60; dx++) column(land, x + dx, yh - 6, yh + 10 + ((60 - Math.abs(dx)) >> 2), 1);
  }

  // A shaft from each plateau down to its top alcove: a way to drop into the wall unseen.
  for (const side of [-1, 1]) {
    const first = alcoves.find(([s]) => s === side);
    if (!first) continue;
    const [, back, floor] = first;
    const sx = back - side * pick(g, 90, 160);
    tube(land, sx, surface(land, sx) - 10, back, floor - 18, 14, 0);
  }

  // Rocks on each plateau to hide behind.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      const x = side < 0 ? pick(g, outer[0] + 80, mid - half - 120) : pick(g, mid + half + 120, W - 1 - outer[1] - 80);
      const y = surface(land, x);
      const h = pick(g, 40, 90);
      for (let dy = 0; dy < h; dy++) {
        const hw = 10 + wave(dy, 20, 3, seed + 50 + k) + (dy > h - 14 ? 14 : 0);
        rect(land, x - hw, y - dy, x + hw, y - dy, 1);
      }
    }
  }
  return seal(land);
}

/** A mountain bored through with rooms on a staggered lattice, joined by a spanning tree of tunnels so every room has a way out. */
function hive(seed: number, W: number): Uint8Array {
  const g = rng(seed, 5);
  const t = new Uint8Array(W * H);
  const peak = (W >> 1) + pick(g, -140, 140);
  const peakY = pick(g, 100, 140);
  const spanL = peak - pick(g, 60, 110);
  const spanR = W - 1 - pick(g, 60, 110) - peak;
  const top = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    const d = x < peak ? peak - x : x - peak;
    const span = x < peak ? spanL : spanR;
    top[x] = peakY + Math.trunc((d * (WATER_START + 30 - peakY)) / span) - Math.trunc((d * (span - d) * 110) / (span * span)) + wave(x, 110, 26, seed) + wave(x, 31, 7, seed + 1);
    column(t, x, top[x], H - 1, 1);
  }
  const land = smooth(warp(t, 4, 20, seed + 2));

  const rooms: [number, number][] = [];
  for (let r = 0, cy = pick(g, 230, 260); cy < WATER_START - 50; r++, cy += 78) {
    for (let cx = 120 + (r % 2 ? 64 : 0) + pick(g, -10, 10); cx < W - 120; cx += 128) {
      if (Math.max(top[cx - 60], top[cx + 60], top[cx]) > cy - 64) continue;
      if (randInt(g, 100) < 22) continue;
      rooms.push([cx, cy]);
    }
  }
  const floorOf = (i: number) => rooms[i][1] + 20;
  for (const [cx, cy] of rooms) {
    const rx = pick(g, 40, 54);
    ellipse(land, cx, cy, rx, 30, 0);
    rect(land, cx - rx, cy + 21, cx + rx, cy + 30, 1);
  }

  const edges: [number, number][] = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const dx = Math.abs(rooms[i][0] - rooms[j][0]);
      const dy = rooms[j][1] - rooms[i][1];
      if ((dy === 0 && dx <= 140) || (dy === 78 && dx <= 80)) edges.push([i, j]);
    }
  }
  for (let i = edges.length - 1; i > 0; i--) {
    const j = randInt(g, i + 1);
    [edges[i], edges[j]] = [edges[j], edges[i]];
  }
  const parent = rooms.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const [i, j] of edges) {
    const joins = find(i) !== find(j);
    if (!joins && randInt(g, 100) >= 30) continue;
    parent[find(i)] = find(j);
    const [ax, ay] = rooms[i];
    const [bx, by] = rooms[j];
    if (ay === by) rect(land, Math.min(ax, bx), floorOf(i) - 30, Math.max(ax, bx), floorOf(i), 0);
    else tube(land, ax, ay, bx, by, 13, 0);
  }

  // Doors onto the slopes: in each row the outermost rooms tunnel out sideways.
  const rows = [...new Set(rooms.map(([, cy]) => cy))];
  for (const cy of rows) {
    const inRow = rooms.map((r, i) => [r[0], i] as const).filter(([, i]) => rooms[i][1] === cy);
    for (const [cx, i] of [inRow[0], inRow[inRow.length - 1]]) {
      const dir = cx < peak ? -1 : 1;
      let x = cx + dir * 60;
      while (x > 0 && x < W - 1 && solid(land, x, floorOf(i) - 15)) x += dir;
      rect(land, Math.min(cx, x), floorOf(i) - 30, Math.max(cx, x), floorOf(i), 0);
    }
  }
  // Chimneys from the top row to the summit.
  const topRow = Math.min(...rows);
  for (const [cx, cy] of rooms) if (cy === topRow && randInt(g, 2)) tube(land, cx, cy, cx + pick(g, -20, 20), top[cx] - 20, 12, 0);
  return seal(land);
}

/** Rock needles from the sea, each with a flat cap and ledges; some pairs joined by a thin sagging bridge. */
function spires(seed: number, W: number): Uint8Array {
  const g = rng(seed, 6);
  const t = new Uint8Array(W * H);
  const n = pick(g, 9, 12);
  const slot = Math.trunc((W - 160) / n);
  const tips: [number, number, number][] = [];
  let last = 0;
  for (let i = 0; i < n; i++) {
    const cx = 80 + slot * i + (slot >> 1) + pick(g, -Math.trunc(slot / 5), Math.trunc(slot / 5));
    let ty = pick(g, 130, 440);
    if (Math.abs(ty - last) < 70) ty = ty > 285 ? ty - 110 : ty + 110;
    last = ty;
    const hw = pick(g, 20, 34);
    for (let y = ty; y < H; y++) {
      const flare = y > WATER_START - 70 ? (y - WATER_START + 70) >> 1 : 0;
      const w = hw + wave(y, 60, 7, seed + i) + flare;
      const lean = wave(y, 140, 12, seed + 50 + i);
      rect(t, cx + lean - w, y, cx + lean + w, y, 1);
    }
    const cap = hw + pick(g, 22, 44);
    const capTh = pick(g, 16, 24);
    const lean = wave(ty, 140, 12, seed + 50 + i);
    for (let dx = -cap; dx <= cap; dx++) column(t, cx + lean + dx, ty - 4, ty + capTh - Math.trunc((Math.abs(dx) * capTh) / (cap * 2)), 1);
    const ledges = pick(g, 1, 3);
    for (let k = 0, side = randInt(g, 2) ? 1 : -1; k < ledges; k++, side = -side) {
      const y = pick(g, ty + 70, WATER_START - 80);
      const len = pick(g, 30, 60);
      const at = cx + wave(y, 140, 12, seed + 50 + i) + side * (hw - 4);
      for (let u = 0; u <= len; u++) column(t, at + side * u, y, y + 14 + Math.trunc(((len - u) * 10) / len), 1);
    }
    tips.push([cx, ty, hw]);
  }
  const out = smooth(warp(t, 3, 16, seed + 3));
  for (let i = 0; i + 1 < tips.length; i++) {
    if (randInt(g, 100) >= 40) continue;
    const [ax, aty, ahw] = tips[i];
    const [bx, bty, bhw] = tips[i + 1];
    const y = Math.max(aty, bty) + pick(g, 40, 100);
    if (y > WATER_START - 90) continue;
    const a = ax + ahw - 10;
    const b = bx - bhw + 10;
    const hl = (b - a) >> 1;
    if (hl <= 0) continue;
    const sag = pick(g, 10, 26);
    for (let x = a; x <= b; x++) {
      const u = x - a - hl;
      const yy = y + Math.trunc((sag * (hl * hl - u * u)) / (hl * hl));
      column(out, x, yy, yy + 12 + Math.trunc((u * u * 6) / (hl * hl)), 1);
    }
  }
  // Windows through the thicker needles, low down: shots pass, slugs shelter.
  for (const [cx, ty, hw] of tips) if (hw > 26 && WATER_START - ty > 260 && randInt(g, 2)) tube(out, cx - 60, ty + 150, cx + 60, ty + 150, 13, 0);
  return seal(out);
}

/** Two headlands and one great arch between them, its underside a half-round from the water to the crown. */
function arch(seed: number, W: number): Uint8Array {
  const g = rng(seed, 7);
  const t = new Uint8Array(W * H);
  const hl = pick(g, 340, 460);
  const hr = pick(g, 340, 460);
  const topL = pick(g, 290, 350);
  const topR = pick(g, 290, 350);
  for (let x = 0; x < W; x++) {
    const left = x < W / 2;
    const s = left ? seed : seed + 1;
    const cliff = left ? hl - x : x - (W - 1 - hr);
    if (cliff < 0) continue;
    const head = (left ? topL : topR) + wave(x, 120, 22, s) + wave(x, 29, 5, s + 2);
    const outerEdge = left ? x : W - 1 - x;
    const drop = outerEdge < 70 ? Math.trunc(((70 - outerEdge) * (70 - outerEdge)) / 10) : 0;
    column(t, x, head + drop, H - 1, 1);
  }
  const a = hl - 80;
  const b = W - 1 - hr + 80;
  const half = (b - a) >> 1;
  const m = a + half;
  const deck = Math.min(topL, topR) - pick(g, 10, 40);
  const thick = pick(g, 50, 75);
  const rise = WATER_START + 30 - (deck + thick);
  for (let x = a; x <= b; x++) {
    const u = x - m;
    const crown = Math.trunc((26 * (half * half - u * u)) / (half * half));
    const upper = deck - crown + wave(x, 70, 10, seed + 3);
    const lower = WATER_START + 30 - Math.trunc((rise * isqrt(half * half - u * u)) / half);
    if (lower > upper) column(t, x, upper, lower, 1);
  }
  // A smaller window through the arch's shoulder.
  if (randInt(g, 2)) ellipse(t, m + (randInt(g, 2) ? 1 : -1) * Math.trunc((half * 2) / 3), deck + 40, pick(g, 22, 34), pick(g, 18, 26), 0);

  const stacks = pick(g, 2, 3);
  for (let k = 0; k < stacks; k++) {
    const x = a + 120 + Math.trunc(((b - a - 240) * (2 * k + 1)) / (2 * stacks)) + pick(g, -40, 40);
    const top = pick(g, 470, 560);
    const hw = pick(g, 20, 34);
    for (let y = top; y < H; y++) rect(t, x - hw - ((y - top) >> 3), y, x + hw + ((y - top) >> 3), y, 1);
  }
  // Sea caves in each headland's cliff, with a blowhole up to the top.
  for (const side of [-1, 1]) {
    const face = side < 0 ? hl : W - 1 - hr;
    const cy = pick(g, 470, 540);
    const depth = pick(g, 140, 220);
    tube(t, face + side * 20, cy, face - side * depth, cy - pick(g, 0, 40), pick(g, 26, 34), 0);
    const bx = face - side * (depth - 10);
    tube(t, bx, cy - 20, bx - side * pick(g, 10, 40), 200, 12, 0);
  }
  const land = smooth(warp(t, 5, 22, seed + 4));
  for (const side of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      const x = side < 0 ? pick(g, 90, hl - 140) : W - 1 - pick(g, 90, hr - 140);
      const y = surface(land, x);
      ellipse(land, x, y - 6, pick(g, 18, 30), pick(g, 14, 22), 1);
    }
  }
  return seal(land);
}

/** Low ground with ponds, and toadstools whose caps sit at three heights so there is always a roof or a perch near. */
function toadstools(seed: number, W: number): Uint8Array {
  const g = rng(seed, 8);
  const t = new Uint8Array(W * H);
  const ground = new Int32Array(W);
  const ponds = [pick(g, fit(380, W), fit(700, W)), pick(g, fit(1220, W), fit(1540, W))];
  for (let x = 0; x < W; x++) {
    let y = 545 + wave(x, 150, 28, seed) + wave(x, 37, 6, seed + 1);
    for (const p of ponds) {
      const d = Math.abs(x - p);
      if (d < 110) y += Math.trunc(((110 - d) * (110 - d)) / 90);
    }
    const edge = Math.min(x, W - 1 - x);
    if (edge < 60) y += Math.trunc(((60 - edge) * (60 - edge)) / 20);
    ground[x] = y;
    column(t, x, y, H - 1, 1);
  }
  const n = pick(g, 8, 11);
  const slot = Math.trunc((W - 120) / n);
  const tiers = [[170, 240], [280, 350], [390, 450]];
  const caps: [number, number, number][] = [];
  let prevTier = -1;
  for (let i = 0; i < n; i++) {
    let tier = randInt(g, 3);
    if (tier === prevTier) tier = (tier + 1 + randInt(g, 2)) % 3;
    prevTier = tier;
    const bx = 60 + slot * i + (slot >> 1) + pick(g, -Math.trunc(slot / 4), Math.trunc(slot / 4));
    if (ponds.some((p) => Math.abs(bx - p) < 90)) continue;
    const capY = pick(g, tiers[tier][0], tiers[tier][1]);
    const gy = ground[bx];
    const lean = pick(g, -40, 40);
    const sw = pick(g, 9, 15);
    for (let y = capY; y <= gy + 10; y++) {
      const up = gy - y;
      const span = Math.max(1, gy - capY);
      const x = bx + Math.trunc((lean * up * up) / (span * span));
      const flare = up < 30 ? (30 - up) >> 1 : 0;
      rect(t, x - sw - flare, y, x + sw + flare, y, 1);
    }
    const cx = bx + lean;
    const r = pick(g, 60, 120);
    const dome = pick(g, 22, 38);
    for (let dx = -r; dx <= r; dx++) {
      const q = isqrt(r * r - dx * dx);
      const top = capY - Math.trunc((dome * q) / r);
      const bottom = capY + 10 - Math.trunc((8 * q) / r) + (r - q > r - 8 ? 4 : 0);
      column(t, cx + dx, top, bottom, 1);
    }
    caps.push([cx, capY, r]);
    // Bracket fungi on taller stalks, as steps up.
    if (gy - capY > 170) {
      const y = capY + pick(g, 70, gy - capY - 60);
      const up = gy - y;
      const at = bx + Math.trunc((lean * up * up) / ((gy - capY) * (gy - capY)));
      const side = randInt(g, 2) ? 1 : -1;
      const len = pick(g, 26, 44);
      for (let u = 0; u <= len; u++) column(t, at + side * (sw - 2 + u), y, y + 6 + Math.trunc(((len - u) * 8) / len), 1);
    }
  }
  const small = pick(g, 5, 9);
  for (let k = 0; k < small; k++) {
    const x = pick(g, 80, W - 80);
    if (ponds.some((p) => Math.abs(x - p) < 120)) continue;
    const h = pick(g, 24, 56);
    const gy = ground[x];
    rect(t, x - 5, gy - h, x + 5, gy + 4, 1);
    const r = pick(g, 18, 32);
    for (let dx = -r; dx <= r; dx++) {
      const q = isqrt(r * r - dx * dx);
      column(t, x + dx, gy - h - Math.trunc((12 * q) / r), gy - h + 6, 1);
    }
  }
  return seal(smooth(warp(t, 2, 18, seed + 2)));
}

/**
 * The hull is a cut-away in side view: a steel shell with decks and
 * bulkheads inside, so its holds are rooms to stand in. Tilt is a vertical
 * shear, which reads as a ship listing without any rotation.
 */
function hull(t: Uint8Array, g: Rng, x0: number, len: number, keelY: number, tilt: number, bowRight: boolean, seed: number): void {
  const at = (u: number) => (bowRight ? x0 + u : x0 + len - u);
  const shear = (u: number) => Math.trunc((u * tilt) / 100);
  const depth = pick(g, 120, 150);
  const bowRun = pick(g, 120, 170);
  const decks = [0, pick(g, 50, 64)];
  for (let u = 0; u <= len; u++) {
    const x = at(u);
    const s = shear(u);
    const toBow = Math.max(0, u - (len - bowRun));
    const keel = keelY + s - Math.trunc((toBow * toBow * (depth - 30)) / (bowRun * bowRun));
    const deck = keelY - depth + s - Math.trunc((u * u * 30) / (len * len));
    // Ragged teeth where the ship broke.
    const broken = u < 20 ? hash(u >> 2, 3, seed) % 60 : 0;
    if (keel - deck < 20) continue;
    column(t, x, deck + broken, keel, GIRDER);
    if (u > 6 && u < len - 8 && keel - 9 > deck + 7) {
      column(t, x, deck + 7 + broken, keel - 9, 0);
      // Sand washed into the bottom of the hold gives the lower deck a floor to fight on.
      column(t, x, keel - 9 - Math.trunc(((keel - deck) * 22) / 100) - wave(u, 40, 8, seed + 2), keel - 9, 1);
    }
    for (const d of decks.slice(1)) if (deck + d + 6 < keel - 12 && u > 10) column(t, x, deck + d, deck + d + 5, GIRDER);
  }
  // Bulkheads with doorways at floor level, and portholes in the shell.
  for (let u = 110; u < len - bowRun; u += pick(g, 100, 130)) {
    const x = at(u);
    const deck = keelY - depth + shear(u) - Math.trunc((u * u * 30) / (len * len));
    rect(t, x - 3, deck, x + 3, keelY + shear(u) - 6, GIRDER);
    rect(t, x - 3, deck + decks[1] - 32, x + 3, deck + decks[1] - 1, 0);
    rect(t, x - 3, keelY + shear(u) - 40, x + 3, keelY + shear(u) - 10, 0);
  }
  for (let u = 40; u < len - 40; u += 58) {
    const x = at(u);
    const deck = keelY - depth + shear(u) - Math.trunc((u * u * 30) / (len * len));
    ellipse(t, x, deck + decks[1] - 20, 9, 9, 0);
  }
}

function wreck(seed: number, W: number): Uint8Array {
  const g = rng(seed, 9);
  const t = new Uint8Array(W * H);
  const bankL = pick(g, fit(380, W), fit(480, W));
  const bankR = pick(g, fit(380, W), fit(480, W));
  for (let x = 0; x < W; x++) {
    const fromL = bankL - x;
    const fromR = x - (W - 1 - bankR);
    let y = H;
    if (fromL > -180) y = 520 + wave(x, 90, 16, seed) + (fromL < 0 ? Math.trunc((fromL * fromL) / 220) : 0);
    if (fromR > -180) y = Math.min(y, 505 + wave(x, 90, 16, seed + 1) + (fromR < 0 ? Math.trunc((fromR * fromR) / 220) : 0));
    const edge = Math.min(x, W - 1 - x);
    if (edge < 50) y += Math.trunc(((50 - edge) * (50 - edge)) / 12);
    // Reef rocks the hulls rest on, just under the surface.
    const reef = WATER_START - 20 + wave(x, 60, 30, seed + 2);
    column(t, x, Math.min(y, reef + 30), H - 1, 1);
  }
  const land = smooth(warp(t, 4, 20, seed + 3));

  const gap = pick(g, 60, 110);
  const bowLen = pick(g, fit(460, W), fit(560, W));
  const sternLen = pick(g, fit(420, W), fit(500, W));
  const bowX = bankL - pick(g, 60, 130);
  const sternX = bowX + bowLen + gap;
  // The bow half lies on the left bank, nose up; the stern half has settled lower to the right.
  hull(land, g, bowX, bowLen, pick(g, 560, 590), pick(g, -14, -8), false, seed + 10);
  hull(land, g, sternX, sternLen, pick(g, 600, 640), pick(g, 4, 9), true, seed + 11);

  // Deckhouse and funnel on the stern half, the mast and crow's nest on the bow half.
  const hx = sternX + pick(g, fit(120, W), fit(220, W));
  const deckAt = (x: number) => surface(land, x, 300);
  const hy = deckAt(hx);
  const hw = pick(g, 90, 120);
  rect(land, hx, hy - 70, hx + hw, hy, GIRDER);
  rect(land, hx + 6, hy - 64, hx + hw - 6, hy - 6, 0);
  for (let wx = hx + 14; wx + 18 < hx + hw; wx += 30) rect(land, wx, hy - 52, wx + 14, hy - 40, 0);
  rect(land, hx + hw - 6, hy - 30, hx + hw, hy - 6, 0);
  rect(land, hx - 4, hy - 76, hx + hw + 4, hy - 70, GIRDER);
  const fx = hx + (hw >> 1);
  rect(land, fx - 16, hy - 150, fx + 16, hy - 76, GIRDER);
  rect(land, fx - 10, hy - 144, fx + 10, hy - 76, 0);

  const mx = bowX + Math.trunc(bowLen / 3);
  const my = deckAt(mx);
  const mastH = pick(g, 170, 230);
  rect(land, mx - 3, my - mastH, mx + 3, my, GIRDER);
  rect(land, mx - 26, my - mastH + 40, mx + 26, my - mastH + 45, GIRDER);
  rect(land, mx - 26, my - mastH + 26, mx - 22, my - mastH + 40, GIRDER);
  rect(land, mx + 22, my - mastH + 26, mx + 26, my - mastH + 40, GIRDER);
  rect(land, mx - 50, my - mastH + 100, mx + 50, my - mastH + 104, GIRDER);

  // Rocks on the banks to hide behind.
  for (let k = 0; k < 4; k++) {
    const x = k < 2 ? pick(g, 70, bankL - 120) : W - 1 - pick(g, 70, bankR - 60);
    if (solid(land, x, 380)) continue;
    const y = surface(land, x, 300);
    ellipse(land, x, y - 4, pick(g, 18, 34), pick(g, 14, 24), 1);
  }
  return seal(land);
}

/** A cone with a crater. Lava tubes wander down from the crater floor and come out on the flanks. */
function volcano(seed: number, W: number): Uint8Array {
  const g = rng(seed, 10);
  const t = new Uint8Array(W * H);
  const c = (W >> 1) + pick(g, -120, 120);
  const rim = pick(g, 150, 195);
  const crater = pick(g, 120, 160);
  const floorY = rim + pick(g, 120, 160);
  const reachL = c - pick(g, 80, 140);
  const reachR = W - 1 - pick(g, 80, 140) - c;
  for (let x = 0; x < W; x++) {
    const d = Math.abs(x - c);
    const reach = x < c ? reachL : reachR;
    let top: number;
    if (d < crater) {
      top = floorY - Math.trunc(((floorY - rim) * d * d) / (crater * crater));
    } else {
      const u = d - crater;
      const span = reach - crater;
      // Concave flanks: steep near the rim, flattening toward the sea.
      top = rim + Math.trunc((u * (WATER_START + 40 - rim)) / span) - Math.trunc((u * (span - u) * 220) / (span * span));
    }
    top += wave(x, 80, 12, seed + 1) + wave(x, 21, 4, seed + 2);
    column(t, x, top, H - 1, 1);
  }
  // A plug of cooled lava in the crater.
  if (randInt(g, 2)) ellipse(t, c, floorY, pick(g, 22, 34), pick(g, 26, 44), 1);

  // Each tube runs down and out, then carries on level until it breaks out of the flank, so none ends blind.
  const tubes = pick(g, 3, 4);
  for (let k = 0; k < tubes; k++) {
    const dir = k % 2 ? 1 : -1;
    let x = c + dir * pick(g, 50, crater - 30);
    let y = floorY - 10;
    const steps = pick(g, 2, 4);
    for (let step = 0; step < steps; step++) {
      const nx = x + dir * pick(g, 70, 130);
      const ny = Math.min(WATER_START - 70, y + pick(g, 40, 90));
      tube(t, x, y, nx, ny, 16, 0);
      if (step === 1) {
        ellipse(t, nx, ny, pick(g, 44, 60), 28, 0);
        rect(t, nx - 44, ny + 18, nx + 44, ny + 28, 1);
      }
      x = nx;
      y = ny;
    }
    // Scan from past the chamber's widest edge, or a tube ending in its chamber stops at once and is sealed.
    let out = x + dir * 64;
    while (out > 0 && out < W - 1 && solid(t, out, y - 20)) out += dir;
    rect(t, Math.min(x, out), y - 30, Math.max(x, out), y + 2, 0);
  }
  // Hardened flows jutting out of the flanks.
  const flows = pick(g, 3, 5);
  for (let k = 0; k < flows; k++) {
    const dir = k % 2 ? 1 : -1;
    const y = pick(g, 300, 520);
    let x = c;
    while (x > 0 && x < W - 1 && solid(t, x, y)) x += dir;
    const len = pick(g, 40, 80);
    for (let u = -20; u <= len; u++) column(t, x + dir * u, y, y + 12 + Math.trunc(((len - Math.max(0, u)) * 18) / len), 1);
  }
  // Cinder islets off the shore.
  for (const side of [-1, 1]) {
    if (!randInt(g, 3)) continue;
    const x = side < 0 ? pick(g, 60, Math.max(61, c - reachL + 30)) : W - 1 - pick(g, 60, Math.max(61, W - 1 - c - reachR + 30));
    const top = pick(g, 500, 560);
    const r = pick(g, 40, 60);
    for (let dx = -r - 50; dx <= r + 50; dx++) column(t, x + dx, top + Math.trunc((Math.max(0, Math.abs(dx) - (r >> 1)) * 100) / r), H - 1, 1);
  }
  return seal(smooth(warp(t, 4, 20, seed + 3)));
}

/** A chain of small islets, undercut by the waves, with the odd tall stack and one or two natural arches. */
function archipelago(seed: number, W: number): Uint8Array {
  const g = rng(seed, 11);
  const t = new Uint8Array(W * H);
  const isles: [number, number, number][] = [];
  for (let x = pick(g, 40, 90); x < W - 80; ) {
    const tall = randInt(g, 100) < 22;
    const hw = tall ? pick(g, 20, 34) : pick(g, 40, 90);
    const cx = x + hw;
    if (cx + hw > W - 30) break;
    const top = tall ? pick(g, 290, 400) : pick(g, 440, 555);
    // Rounded shoulders so the islets read as rocks, not blocks, over a flat
    // top a whole team can stand on. Each leans a little so the chain is not a
    // row of pillars.
    const r = tall ? 10 : pick(g, 14, 22);
    const lean = pick(g, -24, 24);
    const middleAt = (y: number) => cx + Math.trunc((lean * Math.max(0, WATER_START - y)) / 300);
    for (let y = top; y < H; y++) {
      const d = r - (y - top);
      const round = d > 0 ? r - isqrt(r * r - d * d) : 0;
      // The wave notch: narrowest just above the waterline, then the foot spreads out underwater.
      const notch = y > WATER_START - 34 && y < WATER_START + 6 ? Math.trunc((14 * (20 - Math.abs(y - WATER_START + 14))) / 20) : 0;
      const foot = y > WATER_START + 6 ? (y - WATER_START - 6) >> 1 : 0;
      const w = hw - round - notch + foot + wave(y, 30, 5, seed + cx);
      if (w > 0) rect(t, middleAt(y) - w, y, middleAt(y) + w, y, 1);
    }
    if (tall || WATER_START - top > 110) {
      // A shelf halfway down a stack or a high islet: a second floor to fight from.
      const y = top + ((WATER_START - top) >> 1);
      const side = randInt(g, 2) ? 1 : -1;
      const len = pick(g, 26, 44);
      const from = middleAt(y) + side * (hw - 6);
      rect(t, Math.min(from, from + side * len), y, Math.max(from, from + side * len), y + 12, 1);
    }
    isles.push([middleAt(top), top, hw]);
    x = cx + hw + pick(g, 34, 80);
  }
  const arches = pick(g, 1, 2);
  for (let k = 0; k < arches; k++) {
    const i = pick(g, 0, isles.length - 2);
    const [ax, at, ahw] = isles[i];
    const [bx, bt, bhw] = isles[i + 1];
    const y = Math.max(at, bt) + 10;
    if (y > WATER_START - 60) continue;
    const a = ax + ahw - 8;
    const b = bx - bhw + 8;
    const hl = (b - a) >> 1;
    if (hl <= 0) continue;
    for (let x = a; x <= b; x++) {
      const u = x - a - hl;
      column(t, x, y - Math.trunc((10 * (hl * hl - u * u)) / (hl * hl)), y + 14 + Math.trunc((u * u * 30) / (hl * hl)), 1);
    }
  }
  return seal(smooth(warp(t, 6, 22, seed + 2)));
}

/**
 * A wedge of cheese on a board over the sea. Round holes inside it would be
 * sealed shut, so each is joined by a mouse run to the nearest hole already
 * open, growing out from the ones that break the rind: every hole is a room
 * with a way in, and the runs are the way through.
 */
function cheese(seed: number, W: number): Uint8Array {
  const g = rng(seed, 12);
  const t = new Uint8Array(W * H);
  const b0 = pick(g, 30, 70);
  const b1 = W - 1 - pick(g, 30, 70);
  const board = pick(g, 556, 568);
  rect(t, b0, board, b1, board + 20, 1);
  for (const fx of [b0 + 40, (b0 + b1) >> 1, b1 - 40]) rect(t, fx - 16, board + 20, fx + 16, H - 1, 1);

  const dir = randInt(g, 2) ? 1 : -1;
  const len = Math.trunc((W * pick(g, 56, 64)) / 100);
  const tall = Math.min(370, 220 + Math.trunc(W / 13));
  const thin = pick(g, 24, 34);
  const face = dir > 0 ? b0 + pick(g, 90, 200) : b1 - pick(g, 90, 200);
  const top0 = board - tall;
  const half = tall >> 1;
  for (let y = top0; y < board; y++) {
    const yy = y - top0;
    const reach = yy >= tall - thin ? len : Math.trunc((yy * len) / (tall - thin));
    // The rind bulges a little, as the back of a wedge cut from a round cheese does.
    const u = y - top0 - half;
    const bulge = Math.trunc((22 * (half * half - u * u)) / (half * half));
    rect(t, face - dir * bulge, y, face + dir * reach, y, 1);
  }
  const top = new Int32Array(W);
  for (let x = 0; x < W; x++) top[x] = surface(t, x);
  const within = (x: number, y: number) => solid(t, x, y) && y < board - 8;

  const kx = face + Math.trunc((dir * len * pick(g, 28, 44)) / 100);
  const ky = top[kx];
  const lean = -dir * pick(g, 24, 36);
  const blade = pick(g, 100, 130);
  const nearBlade = (x: number, y: number, r: number) =>
    y + r > ky - 46 && y - r < ky + blade + 10 && Math.abs(x - kx - Math.trunc((lean * (y - ky)) / 100)) < r + 26;

  const holes: [number, number, number][] = [];
  const budget = Math.trunc((len * (tall + thin) * 34) / 200);
  let used = 0;
  for (let tries = 0; tries < 1500 && used < budget; tries++) {
    const k = randInt(g, 100);
    const r = k < 42 ? pick(g, 10, 16) : k < 82 ? pick(g, 19, 32) : pick(g, 36, 58);
    const x = face + dir * pick(g, 0, len);
    const y = pick(g, top0, board - 10);
    const h2 = r >> 1;
    // The centre must be in the cheese and the bottom clear of the board; the top may bite through the rind.
    if (!within(x, y) || !within(x, y + r + 2) || !within(x - h2, y + h2) || !within(x + h2, y + h2)) continue;
    if (nearBlade(x, y, r) || holes.some(([hx, hy, hr]) => (hx - x) * (hx - x) + (hy - y) * (hy - y) < (hr + r + 6) * (hr + r + 6))) continue;
    holes.push([x, y, r]);
    used += Math.trunc((355 * r * r) / 113);
  }
  // A hole is open when the rim around it reaches the air outside the wedge.
  const open = holes.map(([x, y, r]) => {
    const d = r + 3;
    const e = Math.trunc((d * 7) / 10);
    return [[d, 0], [-d, 0], [0, -d], [e, -e], [-e, -e], [e, e], [-e, e]].some(([dx, dy]) => !solid(t, x + dx, y + dy));
  });
  for (const [x, y, r] of holes) ellipse(t, x, y, r, r, 0);
  const RUN = 10;
  for (;;) {
    let best = -1;
    let bestD = Infinity;
    let from = -1;
    for (let j = 0; j < holes.length; j++) {
      if (open[j]) continue;
      const [x, y, r] = holes[j];
      const up = y - r - top[x];
      if (up < bestD) {
        bestD = up;
        best = j;
        from = -1;
      }
      for (let i = 0; i < holes.length; i++) {
        if (!open[i]) continue;
        const [ix, iy, ir] = holes[i];
        const d = isqrt((ix - x) * (ix - x) + (iy - y) * (iy - y)) - ir - r;
        if (d < bestD) {
          bestD = d;
          best = j;
          from = i;
        }
      }
    }
    if (best < 0) break;
    const [x, y] = holes[best];
    if (from < 0) tube(t, x, y, x, top[x] - 6, RUN, 0);
    else tube(t, x, y, holes[from][0], holes[from][1], RUN, 0);
    open[best] = true;
  }

  // The knife: a steel blade driven into the slope, its wooden handle a perch over everything.
  // The blade does not fill a mouse run it crosses, or the holes past it would be sealed.
  for (let y = ky - 46; y <= ky + blade; y++) {
    const xc = kx + Math.trunc((lean * (y - ky)) / 100);
    const tip = ky + blade - y;
    const hw = tip < 24 ? Math.trunc((tip * 11) / 24) : 11;
    for (let x = xc - hw + (dir > 0 ? 0 : 3); x <= xc + hw - (dir > 0 ? 3 : 0); x++) if (solid(t, x, y) || y < top[x]) t[y * W + x] = GIRDER;
  }
  for (let y = ky - 150; y < ky - 46; y++) {
    const xc = kx + Math.trunc((lean * (y - ky)) / 100);
    const hw = y > ky - 58 ? 17 : 14;
    rect(t, xc - hw, y, xc + hw, y, y > ky - 58 ? GIRDER : 1);
  }

  // Crumbs on the board: cover for whoever is down there.
  const crumbs = 2 + Math.trunc(W / 1100);
  for (let k = 0, tries = 0; k < crumbs && tries < 40; tries++) {
    const x = pick(g, b0 + 40, b1 - 40);
    const w = pick(g, 24, 44);
    if (solid(t, x - w - 50, board - 30) || solid(t, x + w + 50, board - 30) || solid(t, x, board - 30)) continue;
    const h = pick(g, 34, 60);
    rect(t, x - w, board - h, x + w, board - 1, 1);
    ellipse(t, x + (randInt(g, 2) ? w : -w), board - h, pick(g, 9, 14), pick(g, 9, 14), 0);
    k++;
  }
  return seal(smooth(t));
}

/**
 * One huge hollow tree. The trunk is a stack of rooms joined by hatches, and
 * each branch leaves from a room's floor through a door, so a slug can walk
 * out of the trunk along a branch. The roots arch out over the water.
 */
function tree(seed: number, W: number): Uint8Array {
  const g = rng(seed, 13);
  const t = new Uint8Array(W * H);
  const c = (W >> 1) + pick(g, -50, 50);
  const gy = pick(g, 556, 570);
  const tw = pick(g, 78, 90);
  const fork = pick(g, 236, 256);
  const reach = Math.min((W >> 1) - 110, pick(g, 430, 560));

  for (let x = c - tw - 280; x <= c + tw + 280; x++) {
    const d = Math.max(0, Math.abs(x - c) - tw - 60);
    column(t, x, gy + Math.trunc((d * d) / 190) + wave(x, 40, 4, seed), H - 1, 1);
  }
  for (let y = fork - 30; y < gy + 20; y++) {
    const up = gy - y;
    const flare = up < 110 ? Math.trunc(((110 - up) * (110 - up)) / 120) : 0;
    const hw = tw + flare + wave(y, 70, 4, seed + 1);
    rect(t, c - hw, y, c + hw, y, 1);
  }
  // Roots: a quadratic curve each, out and over and down into the sea, thinning as they go.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 2; k++) {
      const p0x = c + side * (tw + 40 + k * 30);
      const p0y = gy - 10 + k * 14;
      const p2x = c + side * Math.min(reach - 30, k ? pick(g, 330, 420) : pick(g, 200, 260));
      const p1x = (p0x + p2x) >> 1;
      const p1y = gy - pick(g, 70, 110) + k * 40;
      const n = 32;
      for (let i = 0; i <= n; i++) {
        const a = (n - i) * (n - i);
        const b = 2 * i * (n - i);
        const e = i * i;
        const x = Math.trunc((a * p0x + b * p1x + e * p2x) / (n * n));
        const y = Math.trunc((a * p0y + b * p1y + e * (H - 1)) / (n * n));
        ellipse(t, x, y, 22 - Math.trunc((i * 10) / n), 22 - Math.trunc((i * 10) / n), 1);
      }
    }
  }

  // Storeys: floor tops inside the trunk, ground floor first.
  const floors: number[] = [];
  for (let f = gy - 12; f - 60 > fork + 20; f -= 74) floors.push(f);
  const doors: [number, number][] = [];
  let side = randInt(g, 2) ? 1 : -1;
  const clumps: [number, number, number, number][] = [];
  for (let k = 1; k < floors.length; k++, side = -side) {
    const sides = randInt(g, 100) < 40 ? [side, -side] : [side];
    for (const s of sides) {
      const f = floors[k];
      const len = Math.trunc((reach * pick(g, 70, 100) * (100 - 8 * k)) / 10000) - tw;
      const rise = pick(g, 20, 60);
      for (let u = -6; u <= len; u++) {
        const v = Math.max(0, u);
        const y = f - Math.trunc((rise * v * v) / (len * len));
        column(t, c + s * (tw + u), y, y + 28 - Math.trunc((v * 18) / len), 1);
      }
      const ex = c + s * (tw + len);
      clumps.push([ex, f - rise - 8, pick(g, 44, 66), pick(g, 22, 32)]);
      // A twig off the middle with its own leaves: a perch above the branch.
      const m = len >> 1;
      const my = f - Math.trunc((rise * m * m) / (len * len));
      const tx = c + s * (tw + m + pick(g, 40, 70));
      const ty = my - pick(g, 60, 90);
      tube(t, c + s * (tw + m), my, tx, ty, 7, 1);
      clumps.push([tx, ty - 4, pick(g, 28, 40), pick(g, 15, 20)]);
    }
    // One door a storey, onto the first branch: doors in both walls at one height would
    // cut the trunk through and leave the top of it standing on nothing.
    doors.push([side, floors[k]]);
  }
  for (const [x, y, rx, ry] of clumps) ellipse(t, x, y, rx, ry, 1);

  // The crown: limbs out of the top of the trunk, each ending in a clump of leaves, the
  // clumps in a dome with gaps between them so the crown is perches, not a lid.
  const crown = fork - 60;
  const spread = pick(g, 230, 290);
  for (let k = -3; k <= 3; k++) {
    const x = c + Math.trunc((k * spread) / 3) + pick(g, -16, 16);
    const y = crown - 70 + Math.trunc((k * k * 70) / 9) + pick(g, -10, 10);
    tube(t, c + Math.trunc((k * tw) / 4), fork, x, y + 10, k === 0 ? 20 : 14 - Math.abs(k), 1);
    ellipse(t, x, y, pick(g, 56, 78) - Math.abs(k) * 4, pick(g, 22, 30), 1);
  }

  // A smaller solid tree: a trunk, a bough each way and a crown.
  const sapling = (sx: number, sh: number, s: number) => {
    const sy = surface(t, sx);
    const hw = 6 + (sh >> 5);
    rect(t, sx - hw, sy - sh, sx + hw, sy, 1);
    for (const b of [s, -s]) {
      const y = sy - Math.trunc((sh * (b === s ? 50 : 72)) / 100);
      const ex = sx + b * pick(g, 50, 30 + (sh >> 1));
      tube(t, sx, y, ex, y - pick(g, 20, 40), 6, 1);
      ellipse(t, ex, y - 40, pick(g, 30, 42), pick(g, 16, 20), 1);
    }
    ellipse(t, sx, sy - sh - 10, pick(g, 60, 70) + (sh >> 3), pick(g, 28, 36), 1);
  };
  // A low bank at each edge of the map, with a sapling on it where there is room, and on
  // a wide field an islet with a tree of its own between the bank and the great tree.
  for (const s of [-1, 1]) {
    const bw = pick(g, 130, 200);
    for (let u = 0; u < bw + 60; u++) {
      const x = s < 0 ? u : W - 1 - u;
      const d = Math.max(0, u - bw);
      column(t, x, 536 + wave(x, 60, 10, seed + 3) + Math.trunc((d * d) / 30), H - 1, 1);
    }
    const open = s < 0 ? c - tw - 280 - (bw + 60) : W - 1 - bw - 60 - (c + tw + 280);
    if (open < 120) continue;
    sapling(s < 0 ? bw >> 1 : W - 1 - (bw >> 1), pick(g, 130, 180), s);
    if (open < 600) continue;
    const ix = s < 0 ? bw + 60 + (open >> 1) : W - 1 - bw - 60 - (open >> 1);
    const iw = pick(g, 90, 130);
    for (let x = ix - iw - 50; x <= ix + iw + 50; x++) {
      const d = Math.max(0, Math.abs(x - ix) - iw);
      column(t, x, 520 + wave(x, 50, 8, seed + 5) + Math.trunc((d * d) / 24), H - 1, 1);
    }
    sapling(ix, pick(g, 200, 260), -s);
  }

  const land = smooth(warp(t, 3, 20, seed + 4));
  // Hollow the trunk, then put the floors back with a hatch in each, on alternate sides.
  const in0 = c - tw + 26;
  const in1 = c + tw - 26;
  rect(land, in0, floors[floors.length - 1] - 62, in1, floors[0] - 1, 0);
  for (let k = 1; k < floors.length; k++) {
    rect(land, in0, floors[k], in1, floors[k] + 11, 1);
    const hx = k % 2 ? in0 : in1 - 34;
    rect(land, hx, floors[k], hx + 34, floors[k] + 11, 0);
  }
  // Doors at floor level onto the branches, and out at the foot on the side the first branch is not.
  for (const [s, f] of [[-doors[0][0], floors[0]], ...doors]) {
    let x = c + s * (tw - 14);
    while (x > 0 && x < W - 1 && solid(land, x, f - 17)) x += s;
    rect(land, c, f - 34, x, f - 1, 0);
  }
  return seal(land);
}

/**
 * City blocks standing in the water, each a stack of rooms with a hatch up to
 * the next floor and one through the roof. Every block keeps to the same
 * storey grid, so a walkway between two blocks always meets a floor or a roof
 * at both ends.
 */
function rooftops(seed: number, W: number): Uint8Array {
  const g = rng(seed, 14);
  const t = new Uint8Array(W * H);
  const STOREY = 64;
  const SLAB = 12;
  const WALL = 16;
  const floorAt = (k: number) => WATER_START - 30 - STOREY * k;
  const count = Math.max(4, Math.trunc((W - 40) / 300));
  const slot = Math.trunc((W - 40) / count);
  const blocks: { x0: number; x1: number; n: number }[] = [];
  for (let i = 0, prev = 0; i < count; i++) {
    const gap = pick(g, 60, 120);
    const x0 = 20 + i * slot + (i ? gap >> 1 : 0);
    const x1 = 20 + (i + 1) * slot - (i < count - 1 ? gap >> 1 : 0) - 1;
    let n = pick(g, 2, 6);
    if (Math.abs(n - prev) < 1) n = n > 3 ? n - 2 : n + 2;
    prev = n;
    blocks.push({ x0, x1, n });
  }
  // One tower always stands over the rest: high ground worth taking.
  const tower = pick(g, 1, count - 2);
  blocks[tower].n = 7;

  for (const { x0, x1, n } of blocks) {
    rect(t, x0, floorAt(n), x1, H - 1, 1);
    for (let k = 0; k < n; k++) {
      rect(t, x0 + WALL, floorAt(k + 1) + SLAB, x1 - WALL, floorAt(k) - 1, 0);
      // Hatch up into this room from the one below, and from the top room onto the roof.
      const hx = k % 2 ? x0 + WALL : x1 - WALL - 30;
      rect(t, hx, floorAt(k + 1), hx + 30, floorAt(k + 1) + SLAB - 1, 0);
      // Windows to shoot out of, above head height of anyone on the floor.
      if (!randInt(g, 3)) rect(t, x0, floorAt(k) - 44, x0 + WALL, floorAt(k) - 26, 0);
      if (!randInt(g, 3)) rect(t, x1 - WALL, floorAt(k) - 44, x1, floorAt(k) - 26, 0);
      // Wide blocks split some storeys into two rooms, with a doorway.
      if (x1 - x0 > 200 && randInt(g, 2)) {
        const mx = ((x0 + x1) >> 1) + pick(g, -20, 20);
        rect(t, mx - 5, floorAt(k + 1) + SLAB, mx + 5, floorAt(k) - 1, 1);
        rect(t, mx - 5, floorAt(k) - 34, mx + 5, floorAt(k) - 1, 0);
      }
    }
    const roof = floorAt(n);
    rect(t, x0, roof - 8, x0 + 6, roof - 1, 1);
    rect(t, x1 - 6, roof - 8, x1, roof - 1, 1);
    // A stair hut over the roof hatch, its door facing the middle of the roof.
    const hx = n % 2 ? x0 + WALL : x1 - WALL - 30;
    const into = n % 2 ? 1 : -1;
    rect(t, hx - 8, roof - 46, hx + 38, roof - 1, 1);
    rect(t, hx, roof - 38, hx + 30, roof - 1, 0);
    rect(t, into > 0 ? hx + 30 : hx - 8, roof - 32, into > 0 ? hx + 38 : hx, roof - 1, 0);
    rect(t, hx - 12, roof - 50, hx + 42, roof - 46, 1);
  }

  // Walkways between neighbours: one at the lower roof, sometimes another lower down.
  const bridge = (a: (typeof blocks)[number], b: (typeof blocks)[number], k: number) => {
    const f = floorAt(k);
    for (const [blk, wall] of [[a, a.x1 - WALL], [b, b.x0]] as const) {
      if (k < blk.n) rect(t, wall, f - 34, wall + WALL, f - 1, 0);
      else rect(t, wall - 2, f - 8, wall + WALL + 2, f - 1, 0);
    }
    rect(t, a.x1 + 1, f, b.x0 - 1, f + 7, GIRDER);
    if (randInt(g, 100) < 25) {
      const m = (a.x1 + b.x0) >> 1;
      const w = pick(g, 12, 18);
      rect(t, m - w, f, m + w, f + 7, 0);
    }
  };
  for (let i = 0; i + 1 < count; i++) {
    const a = blocks[i];
    const b = blocks[i + 1];
    const low = Math.min(a.n, b.n);
    if (randInt(g, 100) < 75) bridge(a, b, low);
    if (low > 2 && randInt(g, 100) < 45) bridge(a, b, pick(g, 1, low - 1));
  }

  // Roof furniture: a water tank on legs, a mast, or vents to hide behind.
  for (const { x0, x1, n } of blocks) {
    const roof = floorAt(n);
    const hx = n % 2 ? x0 + WALL : x1 - WALL - 30;
    const free0 = n % 2 ? hx + 60 : x0 + 20;
    const free1 = n % 2 ? x1 - 20 : hx - 30;
    if (free1 - free0 < 50) continue;
    const kind = randInt(g, 3);
    const x = pick(g, free0, free1 - 50);
    if (kind === 0 && roof > 150) {
      const legs = pick(g, 36, 56);
      rect(t, x + 4, roof - legs, x + 8, roof - 1, GIRDER);
      rect(t, x + 42, roof - legs, x + 46, roof - 1, GIRDER);
      rect(t, x + 4, roof - legs + 14, x + 46, roof - legs + 17, GIRDER);
      rect(t, x, roof - legs - 40, x + 50, roof - legs - 1, 1);
      for (let d = 0; d < 12; d++) rect(t, x + d * 2, roof - legs - 41 - d, x + 50 - d * 2, roof - legs - 41 - d, 1);
    } else if (kind === 1 && roof > 200) {
      const h = Math.min(roof - 60, pick(g, 90, 140));
      rect(t, x + 22, roof - h, x + 25, roof - 1, GIRDER);
      rect(t, x + 8, roof - h + 20, x + 39, roof - h + 23, GIRDER);
      rect(t, x + 14, roof - h + 50, x + 33, roof - h + 53, GIRDER);
    } else {
      rect(t, x, roof - 22, x + 26, roof - 1, 1);
      rect(t, x + 34, roof - 34, x + 46, roof - 1, 1);
    }
  }

  // A crane on a mid-height block, its jib reaching out over the street toward the middle of the map.
  const mids = blocks.map((b, i) => [b, i] as const).filter(([b]) => b.n >= 3 && b.n <= 5);
  if (mids.length) {
    const [b] = mids[randInt(g, mids.length)];
    const roof = floorAt(b.n);
    const toward = (b.x0 + b.x1) >> 1 < W >> 1 ? 1 : -1;
    const mx = toward > 0 ? b.x0 + 40 : b.x1 - 40;
    const top = Math.max(70, roof - pick(g, 150, 200));
    rect(t, mx - 5, top, mx + 5, roof - 1, GIRDER);
    for (let y = top + 30; y < roof - 20; y += 40) rect(t, mx - 5, y, mx + 5, y + 2, 0);
    const jib = Math.min(pick(g, 220, 300), toward > 0 ? W - 40 - mx : mx - 40);
    rect(t, mx - toward * 70, top - 8, mx + toward * jib, top - 1, GIRDER);
    rect(t, mx - toward * 70, top, mx - toward * 44, top + 26, 1);
    rect(t, mx + toward * 6, top, mx + toward * 36, top + 24, 1);
    const hookX = mx + toward * (jib - 20);
    const drop = pick(g, 50, 110);
    rect(t, hookX - 1, top, hookX + 1, top + drop, GIRDER);
    rect(t, hookX - 10, top + drop, hookX + 10, top + drop + 12, GIRDER);
  }
  return seal(t);
}

/**
 * Stepped pyramids. Each tier has a stair up one face, the faces taking turns,
 * so the climb zigzags; the other face is a bare wall with an alcove in it.
 * The big one has a hall through its foot, a chamber reached by an inner stair,
 * and a shaft down to the chamber from the temple on top.
 */
function ziggurat(seed: number, W: number): Uint8Array {
  const g = rng(seed, 15);
  const t = new Uint8Array(W * H);
  const gy = pick(g, 560, 572);
  const th = 64;
  const c = (W >> 1) + pick(g, -40, 40);
  const B = Math.min(Math.trunc((W * 24) / 100), 520);
  const canal = pick(g, 50, 70);
  const cuts = [c - B - canal - 20, c + B + canal + 20];
  for (let x = 0; x < W; x++) {
    let y = gy + wave(x, 90, 3, seed);
    for (const k of cuts) {
      const d = Math.abs(x - k);
      if (d < canal + 30) y += Math.trunc(((canal + 30 - d) * (canal + 30 - d)) / 30);
    }
    const edge = Math.min(x, W - 1 - x);
    if (edge < 50) y += Math.trunc(((50 - edge) * (50 - edge)) / 18);
    column(t, x, y, H - 1, 1);
  }

  const zig = (cx: number, base: number, tiers: number, summit: number, first: number) => {
    const inset = Math.trunc((base - summit) / tiers);
    for (let k = 0; k < tiers; k++) {
      const hw = base - k * inset;
      rect(t, cx - hw, gy - (k + 1) * th, cx + hw, gy - k * th + 12, 1);
    }
    for (let k = 0; k < tiers; k++) {
      const hw = base - k * inset;
      const s = k % 2 ? -first : first;
      const steps = th >> 3;
      const run = Math.max(8, Math.trunc((inset - 18) / steps));
      for (let j = 1; j < steps; j++) rect(t, cx + s * hw, gy - k * th - 8 * j, cx + s * (hw + run * (steps - j)), gy - k * th - 1, 1);
      // An alcove in the bare face across, to shelter in from the far side.
      if (k > 0 && inset > 50) {
        const d = pick(g, 34, 54);
        rect(t, cx - s * (hw - d), gy - k * th - 36, cx - s * hw, gy - k * th - 1, 0);
      }
    }
    return gy - tiers * th;
  };

  const tiers = B > 400 ? 6 : 5;
  const summit = pick(g, 74, 90);
  const first = randInt(g, 2) ? 1 : -1;
  const top = zig(c, B, tiers, summit, first);
  // Every way in is a dead end or comes back out the same face: a passage right through
  // would leave everything above it standing on nothing.
  // The temple on the summit, open both sides.
  const tw = summit - 16;
  rect(t, c - tw, top - 64, c + tw, top - 1, 1);
  rect(t, c - tw + 16, top - 46, c + tw - 16, top - 1, 0);
  rect(t, c - first * (tw - 16), top - 36, c - first * tw, top - 1, 0);
  rect(t, c - tw - 10, top - 72, c + tw + 10, top - 65, 1);
  rect(t, c - (tw >> 1), top - 84, c + (tw >> 1), top - 73, 1);

  // A hall in from the bare face of the bottom tier, a stair up from its end to a chamber
  // two tiers up, and a shaft from the chamber to the temple floor.
  const cf = gy - 2 * th - 8;
  const cw = Math.min(110, (B >> 1) - 40);
  rect(t, c - cw, cf - 56, c + cw, cf - 1, 0);
  const steps = (gy - cf) >> 3;
  const sx = c - first * (cw + steps * 12);
  rect(t, c - first * (B + 2), gy - 36, sx, gy - 1, 0);
  for (let i = 0; i <= steps; i++) {
    const x = sx + first * i * 12;
    rect(t, x, gy - 8 * i - 36, x + first * 12, gy - 8 * i - 1, 0);
  }
  rect(t, c - 11, top - 1, c + 11, cf - 50, 0);

  // Smaller ones beyond the canals where the field leaves room.
  for (const s of [-1, 1]) {
    const room = s < 0 ? cuts[0] - canal - 30 : W - 1 - cuts[1] - canal - 30;
    const b2 = Math.min(300, (room >> 1) - 20);
    if (b2 < 110) {
      // No room for a pyramid: an obelisk on the bank instead, a perch and a wall to hide behind.
      const ox = s < 0 ? (cuts[0] - canal) >> 1 : (cuts[1] + canal + W) >> 1;
      const oy = surface(t, ox);
      const oh = pick(g, 120, 170);
      for (let y = oy - oh; y < oy + 4; y++) {
        const hw = 10 + Math.trunc(((y - oy + oh) * 6) / oh);
        rect(t, ox - hw, y, ox + hw, y, 1);
      }
      for (let d = 0; d < 14; d++) rect(t, ox - 10 + Math.trunc((d * 10) / 14), oy - oh - d, ox + 10 - Math.trunc((d * 10) / 14), oy - oh - d, 1);
      continue;
    }
    const cx = s < 0 ? cuts[0] - canal - 30 - b2 - pick(g, 10, 30) : cuts[1] + canal + 30 + b2 + pick(g, 10, 30);
    const n = Math.max(2, Math.min(4, Math.trunc(b2 / 70)));
    zig(cx, b2, n, pick(g, 40, 60), -s);
    // A room in the foot with its door in the outer face; the stair is on the inner one.
    const rw = Math.min(90, b2 >> 1);
    rect(t, cx - rw, gy - 52, cx + rw, gy - 1, 0);
    rect(t, cx + s * rw, gy - 36, cx + s * (b2 + 2), gy - 1, 0);
  }
  return seal(smooth(t));
}

/**
 * Quarters of an elliptical ring `th` thick: 1 top left, 2 top right, 4 bottom
 * left, 8 bottom right. The top right stops at row `trTo` and the bottom left
 * starts at `blFrom` (both from the centre), for the ends of an S or a G.
 */
function ring(t: Uint8Array, cx: number, cy: number, rx: number, ry: number, th: number, quarters: number, trTo = 0, blFrom = 0): void {
  const ix = rx - th;
  const iy = ry - th;
  for (let dy = -ry; dy <= ry; dy++) {
    const ho = Math.trunc((rx * isqrt(ry * ry - dy * dy)) / ry);
    const hi = Math.abs(dy) < iy ? Math.trunc((ix * isqrt(iy * iy - dy * dy)) / iy) : -1;
    const left = (dy <= 0 && quarters & 1) || (dy >= 0 && dy >= blFrom && quarters & 4);
    const right = (dy <= 0 && dy <= trTo && quarters & 2) || (dy >= 0 && quarters & 8);
    if (left) rect(t, cx - ho, cy + dy, hi < 0 ? cx : cx - hi - 1, cy + dy, 1);
    if (right) rect(t, hi < 0 ? cx : cx + hi + 1, cy + dy, cx + ho, cy + dy, 1);
  }
}

/**
 * SLUGS in giant letters, each at its own height and slant, over an underline
 * broken under each letter that sits just above the waves. The letters are
 * drawn upright on a scratch mask and sheared row by row onto the land, so
 * flat strokes stay flat enough to stand on.
 */
function letters(seed: number, W: number): Uint8Array {
  const g = rng(seed, 16);
  const t = new Uint8Array(W * H);
  const word = W >= 2400 ? 'SLUGS!' : 'SLUGS';
  const unit: Record<string, number> = { S: 100, L: 74, U: 92, G: 104, '!': 30 };
  const units = [...word].reduce((a, ch) => a + unit[ch], 0);
  // As wide as the field allows up to a broad face, with at least 60 px of sea between letters.
  const room = Math.trunc(((W - 120 - (word.length - 1) * 60) * 100) / units);
  const h = Math.min(370, Math.trunc((room * 100) / 76));
  const w = Math.min(room, Math.trunc((h * 95) / 100));
  const th = Math.trunc((h * 16) / 100);
  const widths = [...word].map((ch) => Math.trunc((w * unit[ch]) / 100));
  const gap = Math.trunc((W - 120 - widths.reduce((a, b) => a + b, 0)) / (word.length - 1));
  const base = pick(g, 486, 510);
  const scratch = new Uint8Array(W * H);
  const under = pick(g, 590, 600);
  let x0 = 60;
  [...word].forEach((ch, i) => {
    const lw = widths[i];
    const y0 = base - h - pick(g, 0, 60);
    const cx = x0 + (lw >> 1);
    const rx = lw >> 1;
    if (ch === 'S') {
      const ry = (h + th) >> 2;
      ring(scratch, cx, y0 + ry, rx, ry, th, 1 | 2 | 4, -(ry >> 2));
      ring(scratch, cx, y0 + h - ry, rx, ry, th, 2 | 4 | 8, 0, ry >> 2);
    } else if (ch === 'L') {
      rect(scratch, x0, y0, x0 + th - 1, y0 + h - 1, 1);
      rect(scratch, x0, y0 + h - th, x0 + lw - 1, y0 + h - 1, 1);
    } else if (ch === 'U') {
      const ry = Math.trunc((lw * 45) / 100);
      rect(scratch, x0, y0, x0 + th - 1, y0 + h - ry, 1);
      rect(scratch, x0 + lw - th, y0, x0 + lw - 1, y0 + h - ry, 1);
      ring(scratch, cx, y0 + h - ry - 1, rx, ry, th, 4 | 8);
    } else if (ch === 'G') {
      const ry = h >> 1;
      ring(scratch, cx, y0 + ry, rx, ry, th, 1 | 2 | 4 | 8, -Math.trunc((ry * 45) / 100));
      rect(scratch, cx, y0 + ry, x0 + lw - 1, y0 + ry + th - 1, 1);
    } else {
      rect(scratch, x0, y0, x0 + lw - 1, y0 + Math.trunc((h * 62) / 100), 1);
      rect(scratch, x0, y0 + h - Math.min(lw, Math.trunc((h * 22) / 100)), x0 + lw - 1, y0 + h - 1, 1);
    }
    const slant = pick(g, -10, 10);
    const mid = y0 + (h >> 1);
    for (let y = y0; y < y0 + h; y++) {
      const shift = Math.trunc(((mid - y) * slant) / 100);
      for (let x = x0; x < x0 + lw; x++) {
        if (!scratch[y * W + x]) continue;
        scratch[y * W + x] = 0;
        const nx = x + shift;
        if (nx >= 0 && nx < W) t[y * W + nx] = 1;
      }
    }
    const most = Math.max(4, (gap >> 1) - 26);
    rect(t, x0 - pick(g, 4, most), under, x0 + lw + pick(g, 4, most), H - 1, 1);
    x0 += lw + gap;
  });
  return seal(smooth(t));
}

/**
 * A skate bowl: decks at the rim, walls that curve down to a flat floor (a
 * quarter ellipse, so the top of the wall is sheer and a slug knocked onto it
 * slides to the bottom), lips over the drop, a box with a tunnel on the floor
 * and a drain from the floor out to the sea. A large field gets two bowls.
 */
function bowl(seed: number, W: number): Uint8Array {
  const g = rng(seed, 17);
  const t = new Uint8Array(W * H);
  const rim = pick(g, 160, 196);
  const floor = pick(g, 470, 500);
  const n = W >= 2400 ? 2 : 1;
  const e0 = pick(g, 50, 80);
  const e1 = pick(g, 50, 80);
  const deck = pick(g, 90, 130);
  const midDeck = pick(g, 130, 180);
  const each = Math.trunc((W - e0 - e1 - 2 * deck - (n - 1) * midDeck) / n);
  const rx = Math.min(300, Math.trunc((each * 30) / 100));
  const ry = floor - rim;
  const bowls: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = e0 + deck + i * (each + midDeck);
    bowls.push([a, a + each]);
  }
  for (let x = 0; x < W; x++) {
    let y = rim + wave(x, 70, 3, seed);
    if (x < e0) y = rim + Math.trunc(((e0 - x) * (e0 - x) * (WATER_START + 10 - rim)) / (e0 * e0));
    if (x > W - 1 - e1) y = rim + Math.trunc(((x - W + 1 + e1) * (x - W + 1 + e1) * (WATER_START + 10 - rim)) / (e1 * e1));
    for (const [a, b] of bowls) {
      if (x < a || x > b) continue;
      const d = Math.min(x - a, b - x);
      y = d < rx ? rim + Math.trunc((ry * isqrt(rx * rx - (rx - d) * (rx - d))) / rx) : floor;
    }
    column(t, x, y, H - 1, 1);
  }

  for (const [a, b] of bowls) {
    // Lips over the drop, thinning and curling down at the tip.
    const lip = pick(g, 34, 54);
    for (const [wall, s] of [[a, 1], [b, -1]]) {
      for (let u = -10; u <= lip; u++) {
        const v = Math.max(0, u);
        const y = rim + Math.trunc((v * v * 14) / (lip * lip));
        column(t, wall + s * u, y, y + 18 - Math.trunc((v * 8) / lip), 1);
      }
    }
    // The box on the floor, ramped both sides, with a cubby in each ramp to shelter in.
    const hx = ((a + b) >> 1) + pick(g, -40, 40);
    const hh = pick(g, 76, 104);
    const ht = pick(g, 30, 56);
    for (let x = hx - ht - hh; x <= hx + ht + hh; x++) column(t, x, floor - hh + Math.max(0, Math.abs(x - hx) - ht), floor + 10, 1);
    for (const s of [-1, 1]) rect(t, hx + s * 14, floor - 36, hx + s * (ht + hh - 30), floor - 1, 0);
    // Rails to duck behind, one each side of the box.
    for (const s of [-1, 1]) {
      if (!randInt(g, 3)) continue;
      const r0 = hx + s * (ht + hh + pick(g, 30, 60));
      const r1 = r0 + s * pick(g, 60, 100);
      rect(t, Math.min(r0, r1), floor - 28, Math.max(r0, r1), floor - 24, GIRDER);
      rect(t, r0 - 2, floor - 24, r0 + 2, floor - 1, GIRDER);
      rect(t, r1 - 2, floor - 24, r1 + 2, floor - 1, GIRDER);
    }
    // The drain: a hole in the floor down to a sump, a hiding place that takes a rope to leave.
    const out = randInt(g, 2) ? 1 : -1;
    const room = out > 0 ? b - rx - (hx + ht + hh) : hx - ht - hh - (a + rx);
    if (room < 90) continue;
    const dx = hx + out * (ht + hh + pick(g, 40, room - 40));
    rect(t, dx - 14, floor - 2, dx + 14, floor + 60, 0);
    ellipse(t, dx, floor + 68, 70, 24, 0);
    rect(t, dx - 70, floor + 68, dx + 70, floor + 92, 1);
  }
  // A plant room in each outer wall, its door in the outside face: somewhere to hide off the rim.
  for (const s of [-1, 1]) {
    const y = rim + pick(g, 110, 170);
    const wall = s < 0 ? bowls[0][0] : bowls[n - 1][1];
    const room = wall + s * pick(g, 30, 60);
    let x = room + s * 30;
    while (x > 0 && x < W - 1 && solid(t, x, y - 15)) x += s;
    rect(t, Math.min(room, x), y - 32, Math.max(room, x), y - 1, 0);
    rect(t, room - 34, y - 50, room + 34, y - 1, 0);
  }

  // Floodlight towers on the decks: a perch over the whole bowl.
  const decks = [e0 + (deck >> 1), W - 1 - e1 - (deck >> 1)];
  for (let i = 1; i < n; i++) decks.push(bowls[i][0] - (midDeck >> 1));
  for (const x of decks) {
    const y = surface(t, x);
    const tall = pick(g, 110, 160);
    rect(t, x - 3, y - tall, x + 3, y - 1, GIRDER);
    rect(t, x - 24, y - tall - 12, x + 24, y - tall - 1, GIRDER);
    rect(t, x - 26, y - tall - 16, x + 26, y - tall - 12, GIRDER);
    rect(t, x - 14, y - (tall >> 1), x + 14, y - (tall >> 1) + 3, GIRDER);
  }
  return seal(smooth(t));
}

/**
 * A siege: two castles of different builds on their own hills, facing over a
 * dry ditch. One is wide, a great hall with a tower at its back; the other is
 * a tall keep with a spire. Each has a gatehouse at the cliff with its
 * portcullis half up, a yard, a curtain wall and a dungeon, and a tunnel joins
 * the two dungeons under the ditch. From one gate a stone bridge breaks off
 * halfway; from the other a drawbridge hangs half down. A ruined watchtower
 * holds the knoll in the middle and a siege tower stands against one cliff.
 * A wide field gets outworks behind each castle rather than bigger castles.
 */
function siege(seed: number, W: number): Uint8Array {
  const g = rng(seed, 18);
  const t = new Uint8Array(W * H);
  const ditch = Math.max(360, Math.min(700, Math.trunc((W * 28) / 100)));
  const S = (W - ditch) >> 1;
  const floorY = pick(g, 524, 544);
  const mid = (W >> 1) + pick(g, -30, 30);
  const ground = [pick(g, 388, 416), pick(g, 388, 416)];
  const slope = [pick(g, 40, 70), pick(g, 40, 70)];
  const edge = [pick(g, 24, 44), pick(g, 24, 44)];
  for (let x = 0; x < W; x++) {
    const side = x < W >> 1 ? 0 : 1;
    const u = side ? W - 1 - x : x;
    const gy = ground[side];
    let y = floorY + wave(x, 70, 6, seed + 2);
    if (u < edge[side]) y = gy + Math.trunc(((edge[side] - u) * (edge[side] - u) * (WATER_START + 20 - gy)) / (edge[side] * edge[side]));
    else if (u <= S) y = gy + wave(x, 60, 2, seed);
    else if (u <= S + slope[side]) y = Math.min(y, gy + Math.trunc(((u - S) * (floorY - gy)) / slope[side]) + wave(x, 23, 8, seed + 1));
    const d = Math.max(0, Math.abs(x - mid) - 60);
    y = Math.min(y, floorY - 44 + Math.trunc((d * d) / 40));
    column(t, x, y, H - 1, 1);
  }
  const land = smooth(warp(t, 4, 20, seed + 3));
  const knoll = surface(land, mid);

  const dungeons: [number, number][] = [];
  const gates: number[] = [];
  const wideSide = randInt(g, 2);
  for (const side of [0, 1]) {
    const gy = ground[side];
    const X = (u: number) => (side ? W - 1 - u : u);
    const R = (a: number, y0: number, b: number, y1: number, v: number) => rect(land, X(a), y0, X(b), y1, v);
    const crenels = (a: number, b: number, top: number) => {
      for (let u = a; u + 9 <= b; u += 26) R(u, top - STEP_PX, u + 9, top - 1, 1);
      R(b - 9, top - STEP_PX, b, top - 1, 1);
    };
    // Floors every 64 px from the ground, hatches on alternate sides, one up through the roof,
    // and arrow slits in both walls: 7 px high, so a shot goes through and a slug does not.
    const rooms = (a: number, b: number, top: number) => {
      let k = 0;
      let f = gy;
      for (; f - 116 > top; f -= 64, k++) {
        R(a + 16, f - 52, b - 16, f - 1, 0);
        const hx = k % 2 ? a + 16 : b - 46;
        if (k > 0) R(hx, f, hx + 30, f + 11, 0);
        R(a, f - 30, a + 16, f - 24, 0);
        R(b - 16, f - 30, b, f - 24, 0);
      }
      const hx = k % 2 ? a + 16 : b - 46;
      R(hx, top, hx + 30, f + 11, 0);
    };
    const tower = (a: number, b: number, top: number) => {
      R(a, top, b, gy + 10, 1);
      crenels(a, b, top);
      rooms(a, b, top);
    };

    // The gatehouse on the cliff top, its passage cut through with the portcullis half up
    // (a slug crawls under it) and a guard room over it, reached by a murder hole.
    const gw = pick(g, 70, 84);
    const g0 = S - gw;
    const gTop = gy - pick(g, 150, 172);
    R(g0, gTop, S, gy + 10, 1);
    crenels(g0, S, gTop);
    R(g0 - 2, gy - 44, S + 2, gy - 1, 0);
    R(S - 24, gy - 44, S - 21, gy - 21, GIRDER);
    R(S - 16, gy - 44, S - 13, gy - 21, GIRDER);
    R(g0 + 14, gy - 108, S - 14, gy - 60, 0);
    R(g0 + 24, gy - 60, g0 + 50, gy - 45, 0);
    R(g0, gy - 90, g0 + 14, gy - 84, 0);
    R(S - 14, gy - 90, S, gy - 84, 0);
    gates.push(gTop);

    // The yard behind the gate, with a well to duck behind.
    const yard = Math.max(60, Math.min(130, Math.trunc(S / 7)));
    const y1 = g0 - 1;
    const wx = y1 - (yard >> 1);
    R(wx - 14, gy - 14, wx + 14, gy - 1, 1);
    R(wx - 12, gy - 40, wx - 10, gy - 15, GIRDER);
    R(wx + 10, gy - 40, wx + 12, gy - 15, GIRDER);
    R(wx - 18, gy - 46, wx + 18, gy - 41, 1);

    const b1 = g0 - yard;
    let back: number;
    if (side === wideSide) {
      // The great hall: a long pitched roof, the hall itself on the ground floor, a solar
      // above, and a tower at its back.
      const hw = Math.max(160, Math.min(290, S - gw - yard - 66 - 70));
      const b0 = b1 - hw;
      const eaves = gy - pick(g, 172, 186);
      R(b0, eaves, b1, gy + 10, 1);
      const apex = pick(g, 56, 74);
      for (let d = 0; d < apex; d++) {
        const inset = Math.trunc((d * (hw + 16)) / (2 * apex));
        R(b0 - 8 + inset, eaves - 1 - d, b1 + 8 - inset, eaves - 1 - d, 1);
      }
      R(b0 + 30, eaves - apex + 10, b0 + 48, eaves - 1, 1);
      R(b0 + 16, gy - 96, b1 - 16, gy - 1, 0);
      R(b0 + 16, eaves + 14, b1 - 16, gy - 109, 0);
      R(b0 + 16, gy - 108, b0 + 46, gy - 97, 0);
      R(b1 - 16, gy - 40, b1 + 1, gy - 1, 0);
      R(b1 - 16, gy - 136, b1 + 1, gy - 112, 0);
      for (let u = b0 + 60; u < b1 - 40; u += 50) R(u, gy - 60, u + 10, gy - 40, 0);
      R(b0, gy - 60, b0 + 16, gy - 54, 0);
      const ta = b0 - 66;
      tower(ta, b0 + 4, gy - pick(g, 236, 264));
      R(b0 - 14, gy - 34, b0 + 17, gy - 1, 0);
      dungeons.push([X(b0 + 40), X(b1 - 30)]);
      back = ta;
    } else {
      // The tall keep, a turret on its roof under a spire, and a lower tower behind it.
      const kw = pick(g, 120, 140);
      const k0 = b1 - kw;
      const top = pick(g, 140, 160);
      tower(k0, b1, top);
      R(b1 - 16, gy - 34, b1 + 1, gy - 1, 0);
      const tu0 = k0 + 16;
      const tu1 = tu0 + 52;
      R(tu0, top - 52, tu1, top - 1, 1);
      R(tu0, top - 34, tu1, top - 28, 0);
      const tc = (tu0 + tu1) >> 1;
      for (let d = 0; d < 76; d++) {
        const half = Math.trunc((34 * (76 - d)) / 76);
        R(tc - half, top - 53 - d, tc + half, top - 53 - d, 1);
      }
      dungeons.push([X(k0 + 30), X(b1 - 30)]);
      back = k0;
    }

    // Behind the main building: a curtain wall at the height of the second floor, with a door
    // from its walk into the building, out to a corner tower, and on a wide field outworks beyond.
    const room = back - edge[side];
    // On a small field the wide castle's back tower leaves no room: a corner tower squeezed in
    // would overlap it and turn its roof hatch into a pit.
    if (room < 140) continue;
    const outworks = room > 380;
    const ct1 = outworks ? back - pick(g, 120, 160) : edge[side] + 10 + 64;
    const ct0 = ct1 - 64;
    tower(ct0, ct1, gy - pick(g, 176, 206));
    R(ct1, gy - 128, back, gy + 10, 1);
    crenels(ct1, back, gy - 128);
    R(back, gy - 162, back + 16, gy - 129, 0);
    R(ct1 - 16, gy - 162, ct1, gy - 129, 0);
    R(ct0, gy - 34, ct0 + 16, gy - 1, 0);
    for (let u = ct1 + 30; u < back - 20; u += 46) R(u, gy - 96, u + 14, gy - 90, 0);
    if (outworks) {
      // A barbican at the far edge, a stretch of town wall, and houses between it and the castle.
      const bb0 = edge[side] + 8;
      tower(bb0, bb0 + 70, gy - pick(g, 160, 190));
      R(bb0 + 70 - 16, gy - 34, bb0 + 71, gy - 1, 0);
      const tw1 = bb0 + 70 + pick(g, 50, 90);
      R(bb0 + 70, gy - 64, tw1, gy + 10, 1);
      crenels(bb0 + 70, tw1, gy - 64);
      for (let u = tw1 + pick(g, 24, 40); u + 70 < ct0 - 20; ) {
        const hw = pick(g, 64, 96);
        const wall = pick(g, 48, 60);
        R(u, gy - wall, u + hw, gy + 10, 1);
        for (let d = 0; d < 30; d++) R(u - 6 + d * 2, gy - wall - 1 - d, u + hw + 6 - d * 2, gy - wall - 1 - d, 1);
        R(u + 10, gy - wall + 10, u + hw - 10, gy - 1, 0);
        R(u + hw - 10, gy - 32, u + hw + 1, gy - 1, 0);
        u += hw + pick(g, 30, 60);
      }
    }
  }

  // A tunnel from one dungeon down under the ditch and up into the other. The dungeons sit
  // under the ground floors, each with a hatch down into it.
  const deep = Math.min(floorY + 46, WATER_START - 24);
  for (const side of [0, 1]) {
    const [a, b] = dungeons[side];
    const gy = ground[side];
    rect(land, a, gy + 24, b, gy + 76, 0);
    rect(land, a, gy, a + (side ? -30 : 30), gy + 23, 0);
    const inner = side ? Math.min(a, b) : Math.max(a, b);
    const foot = side ? W - 1 - S - slope[side] - 20 : S + slope[side] + 20;
    tube(land, inner, gy + 60, foot, deep, 13, 0);
  }
  tube(land, S + slope[0] + 20, deep, W - 1 - S - slope[1] - 20, deep, 13, 0);

  // The wide castle's stone bridge, broken off over the ditch; the tall one's drawbridge half down.
  for (const side of [0, 1]) {
    const gy = ground[side];
    const X = (u: number) => (side ? W - 1 - u : u);
    if (side === wideSide) {
      const reach = Math.trunc((ditch * pick(g, 38, 48)) / 100);
      const pier = S + Math.trunc((reach * 55) / 100);
      const ca = (S + pier) >> 1;
      const half = Math.max(1, (pier - S) >> 1);
      for (let u = S; u <= S + reach; u++) {
        const broken = u > S + reach - 34 ? hash(u >> 3, 5, seed) % 34 : 0;
        const under = u <= pier ? Math.trunc(((u - ca) * (u - ca) * 60) / (half * half)) : Math.trunc(((u - pier) * 30) / Math.max(1, reach - (pier - S)));
        column(land, X(u), gy + broken, gy + 24 + under, 1);
      }
      rect(land, Math.min(X(pier - 17), X(pier + 17)), gy, Math.max(X(pier - 17), X(pier + 17)), floorY + 20, 1);
      for (let u = S + 20; u + 9 < S + reach - 40; u += 30) rect(land, Math.min(X(u), X(u + 9)), gy - STEP_PX, Math.max(X(u), X(u + 9)), gy - 1, 1);
      for (let k = 0; k < 3; k++) ellipse(land, X(S + reach + pick(g, 0, 50)), surface(land, X(S + reach + 30), gy + 40), pick(g, 10, 18), pick(g, 8, 12), 1);
    } else {
      const ex = X(S + pick(g, 92, 110));
      const ey = gy + pick(g, 54, 70);
      tube(land, X(S), gy - 4, ex, ey, 5, GIRDER);
      tube(land, X(S - 4), gates[side] + 40, ex, ey - 6, 1, GIRDER);
    }
  }

  // The ruined watchtower on the knoll: rooms inside, its top broken to a ragged edge and one corner gone.
  const th = pick(g, 190, 230);
  const tt = knoll - th;
  const bite = randInt(g, 2) ? 1 : -1;
  for (let x = mid - 44; x <= mid + 44; x++) column(land, x, tt + (hash((x - mid + 64) >> 3, 9, seed) % 40), knoll + 10, 1);
  for (let k = 0, f = knoll; f - 60 > tt + 40; f -= 64, k++) {
    rect(land, mid - 30, f - 52, mid + 30, f - 1, 0);
    if (k > 0) rect(land, k % 2 ? mid - 30 : mid, f, k % 2 ? mid : mid + 30, f + 11, 0);
    rect(land, mid - 44, f - 30, mid - 30, f - 24, 0);
    rect(land, mid + 30, f - 30, mid + 44, f - 24, 0);
  }
  rect(land, mid - bite * 44, knoll - 34, mid - bite * 30, knoll - 1, 0);
  ellipse(land, mid + bite * 46, tt + 20, pick(g, 46, 60), pick(g, 50, 70), 0);
  for (let k = 0; k < 4; k++) {
    const x = mid + (k % 2 ? 1 : -1) * pick(g, 60, 120);
    ellipse(land, x, surface(land, x) + 2, pick(g, 10, 18), pick(g, 6, 12), 1);
  }

  // A siege tower of timber (girder) rolled up to the drawbridge castle, past the end of
  // the drawbridge, as tall as that hill.
  const ss = 1 - wideSide;
  const sx0 = ss ? W - 1 - S - slope[1] - pick(g, 150, 180) - 70 : S + slope[0] + pick(g, 110, 140);
  const sTop = ground[ss] - 46;
  const sFoot = surface(land, sx0 + 35, sTop);
  rect(land, sx0, sTop, sx0 + 5, sFoot, GIRDER);
  rect(land, sx0 + 65, sTop, sx0 + 70, sFoot, GIRDER);
  for (let y = sFoot - 60; y > sTop + 30; y -= 60) rect(land, sx0, y, sx0 + 70, y + 5, GIRDER);
  rect(land, sx0, sTop, sx0 + 70, sTop + 5, GIRDER);
  const shield = ss ? sx0 + 70 : sx0;
  rect(land, shield - 2, sTop - 34, shield + 3, sTop - 1, GIRDER);
  ellipse(land, sx0 + 12, sFoot - 8, 9, 9, GIRDER);
  ellipse(land, sx0 + 58, sFoot - 8, 9, 9, GIRDER);

  // On a wide field, more of the old wall stands in the ditch.
  if (ditch >= 600) {
    for (const s of [-1, 1]) {
      const x = mid + s * Math.trunc(ditch / 3);
      if (Math.abs(x - sx0 - 35) < 90) continue;
      const y = surface(land, x);
      for (let dx = -16; dx <= 16; dx++) column(land, x + dx, y - pick(g, 60, 110) + (hash(dx >> 2, 11, seed) % 24), y + 6, 1);
    }
  }
  return seal(land);
}

/**
 * 256 directions round a circle, x and y scaled by 1024. Made by integer
 * rotation (Minsky's circle) rather than Math.cos, so every machine builds the
 * same table.
 */
let circle: Int32Array | null = null;
function dirs(): Int32Array {
  if (circle) return circle;
  const out = new Int32Array(512);
  let x = 1 << 24;
  let y = 0;
  for (let i = 0; i < 256; i++) {
    out[2 * i] = Math.trunc(x / 16384);
    out[2 * i + 1] = Math.trunc(y / 16384);
    x -= Math.trunc((y * 1608) / 65536);
    y += Math.trunc((x * 1608) / 65536);
  }
  return (circle = out);
}

/**
 * The inside of a clock: a case floor and a chain of meshing gears above it,
 * each soil with a steel rim, hub and teeth, held (as in a real clock) by
 * axles into a back plate the side view does not show. Neighbours keep a few
 * pixels between their teeth and never both sink into the floor, or the air
 * under them would be shut in and filled.
 */
function gears(seed: number, W: number): Uint8Array {
  const g = rng(seed, 19);
  const t = new Uint8Array(W * H);
  const D = dirs();
  const fy = pick(g, 548, 566);
  for (let x = 0; x < W; x++) {
    const e = Math.min(x, W - 1 - x);
    column(t, x, fy + (e < 40 ? Math.trunc(((40 - e) * (40 - e)) / 10) : 0), H - 1, 1);
  }
  const wheels: [number, number, number][] = [];
  let px = 0;
  let py = 0;
  let pr = 0;
  let sunk = false;
  for (let tries = 0; tries < 200; tries++) {
    const r = randInt(g, 3) ? pick(g, 50, 110) : pick(g, 130, 190);
    let cx: number;
    let cy: number;
    if (!wheels.length) {
      cx = 60 + r;
      cy = pick(g, Math.max(90 + r, fy - r - 60), fy - r - 20);
    } else {
      const d = pr + r + 24;
      const lo = Math.max(-d + 20, 80 + r - py);
      const hi = Math.min(d - 20, (sunk ? fy - r - 30 : fy + Math.trunc((r * 2) / 5)) - py);
      if (lo > hi) continue;
      const dy = pick(g, lo, hi);
      cx = px + isqrt(d * d - dy * dy);
      cy = py + dy;
    }
    if (cx + r > W - 50) {
      if (r > 50) continue;
      break;
    }
    if (wheels.slice(0, -1).some(([x, y, rr]) => (x - cx) * (x - cx) + (y - cy) * (y - cy) < (rr + r + 30) * (rr + r + 30))) continue;
    wheels.push([cx, cy, r]);
    px = cx;
    py = cy;
    pr = r;
    sunk = cy + r > fy;
  }
  wheels.forEach(([cx, cy, r], i) => {
    ellipse(t, cx, cy, r, r, GIRDER);
    ellipse(t, cx, cy, r - 8, r - 8, 1);
    ellipse(t, cx, cy, Math.max(10, r >> 3), Math.max(10, r >> 3), GIRDER);
    const teeth = Math.max(10, Math.trunc(r / 5));
    const phase = randInt(g, 256);
    for (let k = 0; k < teeth; k++) {
      const a = (phase + Math.trunc((k * 256) / teeth)) & 255;
      const dx = D[2 * a];
      const dy = D[2 * a + 1];
      tube(t, cx + Math.trunc((dx * (r - 4)) / 1024), cy + Math.trunc((dy * (r - 4)) / 1024), cx + Math.trunc((dx * (r + 3)) / 1024), cy + Math.trunc((dy * (r + 3)) / 1024), 5, GIRDER);
    }
    // Big wheels have a catwalk across the face at hub height: somewhere flat in the middle of the works.
    if (r >= 130 && i % 2 === 0) rect(t, cx - r + 20, cy - 4, cx + r - 20, cy + 3, GIRDER);
  });
  // The pendulum, hung from a bracket in the clear strip nearest the middle, if the gears leave one.
  const bobY = pick(g, 250, 330);
  let pxp = -1;
  for (let d = 0; d < (W >> 1) - 100 && pxp < 0; d += 10) {
    for (const x of [(W >> 1) - d, (W >> 1) + d]) {
      let clear = true;
      for (let y = 30; y < bobY + 80 && clear; y += 6) for (let dx = -50; dx <= 50 && clear; dx += 10) if (solid(t, x + dx, y)) clear = false;
      if (clear) {
        pxp = x;
        break;
      }
    }
  }
  if (pxp >= 0) {
    const swing = pick(g, -16, 16);
    rect(t, pxp - 40, 30, pxp + 40, 37, GIRDER);
    tube(t, pxp, 37, pxp + swing, bobY, 3, GIRDER);
    ellipse(t, pxp + swing, bobY + 30, 38, 34, 1);
  }
  // Springs and weights on the floor: low cover between the posts.
  for (let k = 0; k < 2 + Math.trunc(W / 900); k++) {
    const x = pick(g, 80, W - 80);
    if (solid(t, x, fy - 30)) continue;
    const h = pick(g, 30, 54);
    rect(t, x - 16, fy - h, x + 16, fy - 1, 1);
    rect(t, x - 3, fy - h - 30, x + 3, fy - h - 1, GIRDER);
  }
  return seal(t);
}

/**
 * A huge beast's bones in the sand. A spine runs from the tail on the sand up over
 * the hips and shoulders and down the neck to the skull; ribs hang off it, each
 * stopping short of the sand so no space between two ribs is shut. The skull is a
 * bunker: a room behind the eye, reached through the open jaws.
 */
function skeleton(seed: number, W: number): Uint8Array {
  const g = rng(seed, 20);
  const t = new Uint8Array(W * H);
  const sand = new Int32Array(W);
  for (let x = 0; x < W; x++) {
    const e = Math.min(x, W - 1 - x);
    sand[x] = 548 + wave(x, 140, 14, seed) + wave(x, 37, 4, seed + 1) + (e < 70 ? Math.trunc(((70 - e) * (70 - e)) / 40) : 0);
    column(t, x, sand[x], H - 1, 1);
  }
  const head = randInt(g, 2) ? 1 : -1;
  const X = (f: number) => (head > 0 ? 50 + Math.trunc(((W - 100) * f) / 1000) : W - 51 - Math.trunc(((W - 100) * f) / 1000));
  const skullLen = Math.max(220, Math.min(340, Math.trunc((W * 17) / 100)));
  const neckF = 1000 - Math.trunc((skullLen * 1000) / (W - 100)) - 30;
  // The beast lies over a lagoon: with both legs on the sand, the space under its belly is
  // only open because the lagoon reaches the sea.
  const l0 = Math.min(X(400), X(Math.trunc((neckF * 68) / 100)));
  const l1 = Math.max(X(400), X(Math.trunc((neckF * 68) / 100)));
  for (let x = l0 - 60; x <= l1 + 60; x++) {
    const d = Math.max(0, Math.max(l0 - x, x - l1));
    sand[x] = Math.max(sand[x], WATER_START + 30 - Math.trunc((d * d) / 30));
  }
  t.fill(0);
  for (let x = 0; x < W; x++) column(t, x, sand[x], H - 1, 1);
  const pts: [number, number, number][] = [
    [X(0), sand[X(0)] - 64, 7],
    [X(140), sand[X(140)] - 100, 9],
    [X(330), pick(g, 250, 290), 15],
    [X(Math.trunc((neckF * 75) / 100)), pick(g, 200, 240), 16],
    [X(neckF), pick(g, 330, 370), 13],
  ];
  const along: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay, ar] = pts[i];
    const [bx, by, br] = pts[i + 1];
    const n = Math.max(1, Math.trunc(Math.abs(bx - ax) / 4));
    for (let k = 0; k < n; k++) {
      const x = ax + Math.trunc(((bx - ax) * k) / n);
      const y = ay + Math.trunc(((by - ay) * k) / n);
      const r = ar + Math.trunc(((br - ar) * k) / n);
      ellipse(t, x, y, r, r, 1);
      along.push([x, y]);
    }
  }
  const spineAt = (x: number) => {
    let best = along[0];
    for (const p of along) if (Math.abs(p[0] - x) < Math.abs(best[0] - x)) best = p;
    return best[1];
  };
  // Vertebrae: a knob every 34 px, with a spine on top along the back.
  for (let k = 0; k < along.length; k += 8) {
    const [x, y] = along[k];
    const back = (head > 0 ? x > X(300) && x < X(neckF - 60) : x < X(300) && x > X(neckF - 60));
    ellipse(t, x, y, 11, 19, 1);
    if (back && k % 16 === 0) {
      const h = pick(g, 24, 42);
      for (let d = 0; d < h; d++) rect(t, x - 6 + Math.trunc((d * 6) / h), y - 18 - d, x + 6 - Math.trunc((d * 6) / h), y - 18 - d, 1);
    }
  }
  // Ribs between hips and shoulders, curving out toward the head and back in, ending above the sand.
  for (let x = l0 + 10; x <= l1 - 10; x += pick(g, 54, 68)) {
    const ys = spineAt(x);
    const ex = x - head * pick(g, 10, 30);
    const ey = Math.min(sand[x], sand[ex]) - pick(g, 34, 70);
    const cx = x + head * pick(g, 40, 60);
    const cy = (ys + ey) >> 1;
    const n = 60;
    for (let i = 0; i <= n; i++) {
      const a = (n - i) * (n - i);
      const b = 2 * i * (n - i);
      const e = i * i;
      ellipse(t, Math.trunc((a * x + b * cx + e * ex) / (n * n)), Math.trunc((a * ys + b * cy + e * ey) / (n * n)), 8, 8, 1);
    }
  }
  // Legs: thigh, knee, shin, foot. The hind knee points to the head, the front one to the tail.
  for (const [f, k] of [[300, 1], [Math.trunc((neckF * 80) / 100), -1]]) {
    const hx = X(f);
    const hy = spineAt(hx) + 20;
    const foot = hx + head * k * pick(g, -20, 10);
    const fy = sand[foot] - 8;
    const kx = hx + head * k * pick(g, 50, 70);
    const ky = (hy + fy) >> 1;
    tube(t, hx, hy, kx, ky, 12, 1);
    tube(t, kx, ky, foot, fy, 9, 1);
    ellipse(t, kx, ky, 16, 16, 1);
    ellipse(t, foot + head * k * 14, fy + 2, 30, 10, 1);
    ellipse(t, hx, hy, 34, 26, 1);
  }

  // The skull: cranium, upper jaw over open lower jaw, teeth that leave a gap a slug fits through,
  // a room behind the eye with a passage down to the mouth.
  const back = X(neckF) + head * 10;
  const sx = (u: number) => back + head * u;
  const gy = sand[sx(skullLen >> 1)];
  const crY = gy - 96;
  ellipse(t, sx(Math.trunc(skullLen * 0.34)), crY, Math.trunc(skullLen * 0.36), 70, 1);
  for (let u = Math.trunc(skullLen * 0.3); u <= skullLen; u++) {
    const f = u - Math.trunc(skullLen * 0.3);
    const span = skullLen - Math.trunc(skullLen * 0.3);
    const top = crY - 50 + Math.trunc((f * 52) / span);
    column(t, sx(u), top, gy - 78, 1);
    if (u < skullLen - 12) column(t, sx(u), gy - 34 + Math.trunc((f * 8) / span), gy - 4, 1);
  }
  for (let u = Math.trunc(skullLen * 0.45); u < skullLen - 14; u += 18) {
    for (let d = 0; d < 12; d++) {
      rect(t, sx(u) - 5 + (d >> 1), gy - 78 + d, sx(u) + 5 - (d >> 1), gy - 78 + d, 1);
      rect(t, sx(u + 9) - 4 + (d >> 1), gy - 34 - d, sx(u + 9) + 4 - (d >> 1), gy - 34 - d, 1);
    }
  }
  rect(t, Math.min(sx(0), sx(Math.trunc(skullLen * 0.4))), gy - 60, Math.max(sx(0), sx(Math.trunc(skullLen * 0.4))), sand[sx(10)], 1);
  const room = sx(Math.trunc(skullLen * 0.3));
  ellipse(t, room, crY + 10, Math.trunc(skullLen * 0.17), 30, 0);
  rect(t, room - Math.trunc(skullLen * 0.17), crY + 24, room + Math.trunc(skullLen * 0.17), crY + 40, 1);
  ellipse(t, sx(Math.trunc(skullLen * 0.55)), crY - 16, 22, 18, 0);
  tube(t, room, crY + 6, sx(Math.trunc(skullLen * 0.55)), crY - 16, 10, 0);
  tube(t, room + head * 20, crY + 14, sx(Math.trunc(skullLen * 0.6)), gy - 60, 12, 0);
  return seal(smooth(warp(t, 2, 18, seed + 2)));
}

/**
 * An ant farm: soil between two steel frame posts, a crust on top with anthills,
 * and under it a maze of narrow galleries dug as a random spanning tree over a
 * grid (with a few loops), some cells widened into chambers. Each anthill's hole
 * runs down into the maze.
 */
function antfarm(seed: number, W: number): Uint8Array {
  const g = rng(seed, 21);
  const t = new Uint8Array(W * H);
  const crust = new Int32Array(W);
  for (let x = 0; x < W; x++) crust[x] = 176 + wave(x, 160, 18, seed) + wave(x, 41, 5, seed + 1);
  const hills: number[] = [];
  const nHills = 2 + Math.trunc(W / 640);
  for (let k = 0; k < nHills; k++) {
    const cx = Math.trunc((W * (2 * k + 1)) / (2 * nHills)) + pick(g, -60, 60);
    const hw = pick(g, 70, 110);
    const hh = pick(g, 44, 74);
    const peak = crust[cx] - hh;
    for (let x = cx - hw; x <= cx + hw; x++) if (x >= 0 && x < W) crust[x] = Math.min(crust[x], peak + Math.trunc((Math.abs(x - cx) * hh) / hw));
    hills.push(cx);
  }
  for (let x = 16; x < W - 16; x++) column(t, x, crust[x], H - 1, 1);
  rect(t, 0, 110, 15, H - 1, GIRDER);
  rect(t, W - 16, 110, W - 1, H - 1, GIRDER);

  const cw = 78;
  const ch = 62;
  const cols = Math.trunc((W - 120) / cw);
  const rows = 5;
  const top0 = 262;
  const cx = (i: number) => 60 + Math.trunc((W - 120 - cols * cw) / 2) + i * cw + (cw >> 1) + ((hash(i, 1, seed) % 25) - 12);
  const cy = (j: number, i: number) => top0 + j * ch + (ch >> 1) + ((hash(i, j + 2, seed) % 17) - 8);
  // Chambers first, so the galleries dug after them cut through their floors.
  for (let c = 0; c < cols * rows; c++) {
    if (randInt(g, 100) >= 26) continue;
    const i = c % cols;
    const j = Math.trunc(c / cols);
    const rx = pick(g, 30, 46);
    ellipse(t, cx(i), cy(j, i), rx, 26, 0);
    rect(t, cx(i) - rx, cy(j, i) + 16, cx(i) + rx, cy(j, i) + 26, 1);
  }
  const seen = new Uint8Array(cols * rows);
  const stack = [randInt(g, cols * rows)];
  seen[stack[0]] = 1;
  const dig = (a: number, b: number) => {
    const ai = a % cols;
    const aj = Math.trunc(a / cols);
    const bi = b % cols;
    const bj = Math.trunc(b / cols);
    tube(t, cx(ai), cy(aj, ai), cx(bi), cy(bj, bi), 11, 0);
  };
  while (stack.length) {
    const c = stack[stack.length - 1];
    const i = c % cols;
    const j = Math.trunc(c / cols);
    const next = [i > 0 ? c - 1 : -1, i < cols - 1 ? c + 1 : -1, j > 0 ? c - cols : -1, j < rows - 1 ? c + cols : -1].filter((n) => n >= 0 && !seen[n]);
    if (!next.length) {
      stack.pop();
      // A dead end sometimes breaks through to a neighbour, so the maze has loops to flank through.
      const all = [i > 0 ? c - 1 : -1, i < cols - 1 ? c + 1 : -1, j < rows - 1 ? c + cols : -1].filter((n) => n >= 0);
      if (all.length && randInt(g, 100) < 18) dig(c, all[randInt(g, all.length)]);
      continue;
    }
    const n = next[randInt(g, next.length)];
    seen[n] = 1;
    dig(c, n);
    stack.push(n);
  }
  // The queen's chamber, big and low in the middle.
  const qi = cols >> 1;
  ellipse(t, cx(qi), cy(rows - 1, qi) + 10, 96, 36, 0);
  rect(t, cx(qi) - 96, cy(rows - 1, qi) + 30, cx(qi) + 96, cy(rows - 1, qi) + 46, 1);
  for (const hx of hills) {
    const i = Math.max(0, Math.min(cols - 1, Math.trunc((hx - 60) / cw)));
    tube(t, hx, crust[hx] - 10, cx(i), cy(0, i), 11, 0);
  }
  return seal(smooth(warp(t, 2, 18, seed + 2)));
}

/**
 * Two wooden ships bow to bow, their bowsprits crossed and a plank between the
 * forecastles. Each hull has a cabin under the raised stern, a gun deck and a hold
 * joined by hatches, all above the waterline; masts carry square sails on steel
 * yards and the tallest a crow's nest.
 */
function pirates(seed: number, W: number): Uint8Array {
  const g = rng(seed, 22);
  const t = new Uint8Array(W * H);
  const gap = pick(g, 44, 70);
  const L = Math.min(760, Math.trunc((W - 120 - gap) / 2));
  const half = W >> 1;
  const bows: number[] = [];
  for (const bowRight of [true, false]) {
    const x0 = bowRight ? half - (gap >> 1) - L : half + (gap >> 1);
    const at = (u: number) => (bowRight ? x0 + u : x0 + L - u);
    const deckY = pick(g, 462, 482);
    const keel = pick(g, 640, 660);
    const sternTop = deckY - pick(g, 64, 80);
    const foreTop = deckY - pick(g, 36, 48);
    const stern = Math.trunc((L * pick(g, 20, 26)) / 100);
    const fore = Math.trunc((L * pick(g, 80, 84)) / 100);
    const deck = (u: number) => deckY - Math.trunc(((u - (L >> 1)) * (u - (L >> 1)) * 24) / ((L >> 1) * (L >> 1)));
    for (let u = 0; u <= L; u++) {
      const toBow = Math.max(0, u - (L - 150));
      const toStern = Math.max(0, 50 - u);
      const bottom = keel - Math.trunc((toBow * toBow * (keel - deckY)) / (150 * 150)) - Math.trunc((toStern * toStern * 80) / 2500);
      const top = u < stern ? sternTop - Math.trunc(((stern - u) * 20) / stern) : u > fore ? foreTop : deck(u);
      if (bottom > top) column(t, at(u), top, bottom, 1);
    }
    // Below decks, all above the water: the cabin, the gun deck, the hold.
    const room = (a: number, b: number, y0: number, y1: number) => rect(t, Math.min(at(a), at(b)), y0, Math.max(at(a), at(b)), y1, 0);
    room(14, stern - 14, sternTop + 12, deck(stern) - 1);
    room(stern - 14, stern + 2, deck(stern) - 34, deck(stern) - 1);
    room(30, L - 170, deckY + 14, deckY + 60);
    room(60, L - 200, deckY + 74, WATER_START - 8);
    const hatch = (u: number, y0: number, y1: number) => room(u, u + 30, y0, y1);
    hatch(stern + 40, deck(stern + 40), deckY + 13);
    hatch(Math.trunc(L * 0.62), deck(Math.trunc(L * 0.62)), deckY + 13);
    hatch(Math.trunc(L * 0.45), deckY + 61, deckY + 73);
    room(fore + 10, L - 70, foreTop + 12, deckY - 4);
    room(fore - 2, fore + 12, deckY - 34, deckY - 1);
    // Gun ports along the gun deck: shots in and out, slugs not.
    for (let u = 70; u < L - 190; u += 56) room(u, u + 14, deckY + 30, deckY + 37);
    for (let u = 40; u < stern - 20; u += 34) room(u, u + 14, sternTop + 24, sternTop + 36);

    // Masts, sails and yards. The crow's nest is a cup open at the top.
    const masts = [Math.trunc(L * 0.36), Math.trunc(L * 0.6), Math.trunc(L * 0.8)];
    masts.forEach((u, k) => {
      const x = at(u);
      const top = k === 1 ? pick(g, 60, 90) : pick(g, 110, 150);
      const base = deck(u);
      rect(t, x - 5, top, x + 5, base, 1);
      const sw = Math.trunc((L * (k === 2 ? 6 : 8)) / 100);
      for (const [y0, h] of [[top + 40, pick(g, 60, 80)], [top + 150, pick(g, 80, 104)]]) {
        if (y0 + h > base - 50) continue;
        rect(t, x - sw - 6, y0 - 4, x + sw + 6, y0, GIRDER);
        for (let y = y0 + 6; y < y0 + h; y++) {
          const f = y - y0;
          const belly = Math.trunc((f * (h - f) * 40) / (h * h));
          const w = sw - Math.trunc((f * 10) / h);
          const shift = bowRight ? belly : -belly;
          rect(t, x - w + shift, y, x + w + shift, y, 1);
        }
      }
      if (k === 1) {
        rect(t, x - 24, top + 4, x + 24, top + 26, 1);
        rect(t, x - 18, top + 4, x + 18, top + 20, 0);
        rect(t, x + (bowRight ? -24 : 10), top - 22, x + (bowRight ? -10 : 24), top - 8, 1);
      }
    });
    const bx = at(L);
    tube(t, bx, foreTop - 2, bx + (bowRight ? 1 : -1) * pick(g, 70, 100), foreTop - pick(g, 50, 70), 5, 1);
    bows.push(foreTop);
  }
  // The plank between the forecastles, at the lower one's height.
  const py = Math.max(bows[0], bows[1]);
  rect(t, half - (gap >> 1) - 30, py - 8, half + (gap >> 1) + 30, py - 1, 1);
  // Rocks and a sandbank at the edges of a wide field, with a palm on the bank.
  for (const s of [-1, 1]) {
    const room = (W - 2 * L - gap) >> 1;
    if (room < 140) continue;
    const cx = s < 0 ? room >> 1 : W - 1 - (room >> 1);
    const hw = Math.min(260, (room >> 1) - 20);
    for (let x = cx - hw - 40; x <= cx + hw + 40; x++) {
      const d = Math.max(0, Math.abs(x - cx) - hw);
      column(t, x, 560 + wave(x, 60, 8, seed + 3) + Math.trunc((d * d) / 20), H - 1, 1);
    }
    if (hw < 120) continue;
    const top = surface(t, cx);
    tube(t, cx, top, cx + s * 30, top - 150, 7, 1);
    for (const f of [-1, 1]) ellipse(t, cx + s * 30 + f * 40, top - 150, 46, 12, 1);
  }
  return seal(t);
}

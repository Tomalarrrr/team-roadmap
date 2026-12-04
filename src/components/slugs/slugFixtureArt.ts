// The fixtures' pictures that are not land: a bridge's posts and ropes, a cord's gallows and end, a spring pad.
// A bridge's planks are land, painted by slugArt from the mask, so a crater's bite out of a deck is drawn exactly.

import { CORD_OUT, CORD_TIE } from '../../slugsGameLogic';
import { SLUG_COLOURS } from './slugArt';

const INK = SLUG_COLOURS.outline;
const TIMBER = { body: '#8a6236', light: '#a87c4a', dark: '#6b4a28' };
const HEMP = { body: '#b48a4f', dark: '#7d5a2e' };
const IRON = { body: '#7f878e', light: '#adb4ba', dark: '#4b5157' };

/** A rail's tie on its post above the deck's top at the lip, and the post's place behind the lip, px. */
export const RAIL_RISE = 12;
export const POST_BACK = 3;
/** A jetty's stay is tied this high on its taller post. */
export const STAY_RISE = 24;

function fillStroke(ctx: CanvasRenderingContext2D, fill: string, line: number, build: (p: Path2D) => void): void {
  const p = new Path2D();
  build(p);
  ctx.fillStyle = fill;
  ctx.fill(p);
  ctx.strokeStyle = INK;
  ctx.lineWidth = line;
  ctx.stroke(p);
}

/** A timber from (x0, y0) to (x1, y1), `w` px thick, lit along the side nearer the upper left. */
function beam(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number, w: number): void {
  const len = Math.hypot(x1 - x0, y1 - y0);
  ctx.save();
  ctx.translate(x0, y0);
  ctx.rotate(Math.atan2(y1 - y0, x1 - x0));
  fillStroke(ctx, TIMBER.body, 0.7, (p) => p.rect(0, -w / 2, len, w));
  // Which long side faces the light depends on the way the timber runs.
  const lit = x1 - x0 > Math.abs(y1 - y0) || y1 < y0 ? -1 : 1;
  ctx.fillStyle = TIMBER.light;
  ctx.fillRect(0.4, lit < 0 ? -w / 2 + 0.35 : w / 2 - 0.35 - w * 0.28, len - 0.8, w * 0.28);
  ctx.fillStyle = TIMBER.dark;
  ctx.fillRect(0.4, lit < 0 ? w / 2 - 0.35 - w * 0.25 : -w / 2 + 0.35, len - 0.8, w * 0.25);
  ctx.restore();
}

/** Two turns of rope round a timber at (x, y), `w` px across. */
function lashing(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  for (const dy of [-0.7, 0.7]) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x - w / 2, y + dy);
    ctx.lineTo(x + w / 2, y + dy);
    ctx.stroke();
    ctx.strokeStyle = HEMP.body;
    ctx.lineWidth = 0.6;
    ctx.stroke();
  }
}

/**
 * One run of thin rope from (x0, 0) to (x1, 0), for a bridge's rails, hangers and stays: under half
 * the weight of the rope a slug swings on, so a deck's rigging does not read as something to climb.
 */
export function drawRailRope(ctx: CanvasRenderingContext2D, x0: number, x1: number): void {
  ctx.save();
  ctx.lineCap = 'butt';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(x0, 0);
  ctx.lineTo(x1, 0);
  ctx.stroke();
  ctx.strokeStyle = HEMP.body;
  ctx.lineWidth = 0.55;
  ctx.stroke();
  ctx.strokeStyle = HEMP.dark;
  ctx.lineWidth = 0.25;
  ctx.beginPath();
  for (let d = x0 + 0.8; d < x1; d += 1.6) {
    ctx.moveTo(d - 0.3, 0.28);
    ctx.lineTo(d + 0.3, -0.28);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * A post at a deck's end, origin on the deck's top at the lip, the deck running off towards `toward`.
 * It stands POST_BACK behind the lip, sunk 3 px into the ledge, with the rope tied `rise` px up.
 */
export function drawBridgePost(ctx: CanvasRenderingContext2D, toward: 1 | -1, rise: number): void {
  ctx.save();
  ctx.lineJoin = 'round';
  const x = -toward * POST_BACK;
  fillStroke(ctx, TIMBER.body, 0.75, (p) => {
    p.moveTo(x - 1.6, 3);
    p.lineTo(x - 1.6, -rise - 1.6);
    p.lineTo(x, -rise - 3);
    p.lineTo(x + 1.6, -rise - 1.6);
    p.lineTo(x + 1.6, 3);
    p.closePath();
  });
  ctx.fillStyle = TIMBER.light;
  ctx.fillRect(x - 1.2, -rise - 1.4, 0.9, rise + 4);
  ctx.fillStyle = TIMBER.dark;
  ctx.fillRect(x + 0.5, -rise - 1.4, 0.7, rise + 4);
  lashing(ctx, x, -rise, 3.2);
  ctx.restore();
}

/**
 * The gallows a cord hangs from, origin on the ledge's top at its lip, the drop on side `side`: a post
 * behind the lip, an arm out over the edge to the tie at (side × CORD_OUT, -CORD_TIE), and a brace.
 */
export function drawCordGallows(ctx: CanvasRenderingContext2D, side: 1 | -1): void {
  ctx.save();
  ctx.lineJoin = 'round';
  const px0 = -side * 4;
  const top = -CORD_TIE - 1;
  const tip = side * (CORD_OUT + 1.5);
  beam(ctx, px0, top + 7, px0 + side * 6.5, top + 0.6, 1.6);
  beam(ctx, px0, 3, px0, top - 1.2, 3);
  beam(ctx, px0 - side * 1.6, top, tip, top, 2.4);
  lashing(ctx, side * CORD_OUT, top, 2.8);
  ctx.restore();
}

/** A cord's end, origin where the rope stops: a stopper knot and three frayed strands. */
export function drawCordEnd(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.lineCap = 'round';
  for (const [dx, len] of [[-1.1, 2.6], [0, 3.2], [1.1, 2.4]] as const) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(0, 0.6);
    ctx.lineTo(dx, 0.6 + len);
    ctx.stroke();
    ctx.strokeStyle = HEMP.body;
    ctx.lineWidth = 0.4;
    ctx.stroke();
  }
  fillStroke(ctx, HEMP.body, 0.6, (p) => p.ellipse(0, 0, 1.5, 1.2, 0, 0, Math.PI * 2));
  ctx.strokeStyle = HEMP.dark;
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  ctx.moveTo(-0.9, -0.3);
  ctx.lineTo(0.9, 0.4);
  ctx.stroke();
  ctx.restore();
}

/**
 * A spring pad, origin at its middle as the rules hold it, its foot on y = +3. `pop` is how far the
 * board has been thrown up, 0 at rest to 1 at the top of its travel.
 */
export function drawSpring(ctx: CanvasRenderingContext2D, pop: number): void {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const board = -1.4 - pop * 7;
  // The coil, seen side on: the wire's turns as a zigzag between the foot and the board.
  const turns = 4;
  const coil = new Path2D();
  for (let i = 0; i <= turns * 2; i++) {
    const y = 1.6 + ((board + 1.2 - 1.6) * i) / (turns * 2);
    const x = i === 0 || i === turns * 2 ? 0 : i % 2 ? -3.4 : 3.4;
    if (i === 0) coil.moveTo(x, y);
    else coil.lineTo(x, y);
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.5;
  ctx.stroke(coil);
  ctx.strokeStyle = IRON.light;
  ctx.lineWidth = 0.7;
  ctx.stroke(coil);
  fillStroke(ctx, IRON.dark, 0.7, (p) => p.roundRect(-5.5, 1.6, 11, 1.6, 0.4));
  fillStroke(ctx, TIMBER.light, 0.75, (p) => p.roundRect(-6.5, board - 1.6, 13, 2.8, 0.7));
  ctx.fillStyle = '#c79a63';
  ctx.fillRect(-5.8, board - 1.2, 11.6, 0.7);
  // Two chevrons on the board's edge: the way it sends whatever lands on it.
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.45;
  ctx.beginPath();
  for (const cx of [-2.4, 2.4]) {
    ctx.moveTo(cx - 1.1, board + 0.6);
    ctx.lineTo(cx, board - 0.4);
    ctx.lineTo(cx + 1.1, board + 0.6);
  }
  ctx.stroke();
  ctx.restore();
}

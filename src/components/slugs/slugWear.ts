// What a slug wears: the hats beyond slugArt's first eight, and the costume pieces that go on
// the eyes, face, neck, back and head. Painters only; who wears what is slugOutfits.ts.
//
// Everything here is drawn in the slug's own px with +x towards its face, as the hats in
// slugArt.ts are, and in one small set of colours (DYE) so a motley team still looks like one game.

import type { Hat, SlugAnim } from './slugArt';

const TAU = Math.PI * 2;

/**
 * The slug's own outline, SLUG_COLOURS.outline. Held here too because slugArt.ts imports this
 * file and its colours are not ready while this one loads; slugOutfits.test.ts holds the two equal.
 */
export const WEAR_INK = '#3a2814';

const DYE = {
  cream: '#f3ead6',
  creamShade: '#d2c4a4',
  straw: '#e2c47a',
  strawShade: '#b8964c',
  leather: '#8a5a2b',
  leatherDark: '#5e3a18',
  clay: '#c8763f',
  clayShade: '#9c5527',
  brick: '#c4533e',
  brickShade: '#9a3a2a',
  navy: '#3f5f96',
  navyShade: '#2c426c',
  moss: '#6aa64a',
  mossShade: '#3f7a2e',
  gold: '#e8b93a',
  goldShade: '#b0852a',
  steel: '#c3c9cd',
  steelShade: '#8a9299',
  soot: '#3a3538',
  sootShade: '#231f22',
  glass: '#a9d6e6',
  orange: '#e8842c',
  orangeShade: '#b85f17',
} as const;

function shape(ctx: CanvasRenderingContext2D, fill: string, build: (p: Path2D) => void, line = 0.7): void {
  const p = new Path2D();
  build(p);
  ctx.fillStyle = fill;
  ctx.fill(p);
  ctx.strokeStyle = WEAR_INK;
  ctx.lineWidth = line;
  ctx.stroke(p);
}

/** A shape lit as the slug's body is: its shade shows along the lower left, away from the face. */
function lit(ctx: CanvasRenderingContext2D, fill: string, shade: string, build: (p: Path2D) => void, line = 0.7): void {
  const p = new Path2D();
  build(p);
  ctx.fillStyle = shade;
  ctx.fill(p);
  ctx.save();
  ctx.clip(p);
  ctx.translate(0.55, -0.45);
  ctx.fillStyle = fill;
  ctx.fill(p);
  ctx.restore();
  ctx.strokeStyle = WEAR_INK;
  ctx.lineWidth = line;
  ctx.stroke(p);
}

/** A line with no outline of its own: a seam, a stripe, a fold. */
function seam(ctx: CanvasRenderingContext2D, colour: string, width: number, build: (p: Path2D) => void): void {
  const p = new Path2D();
  build(p);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke(p);
}

/** A cord, strap or stem: a coloured line over an ink one, so it reads against sky and body alike. */
function cord(ctx: CanvasRenderingContext2D, colour: string, width: number, build: (p: Path2D) => void): void {
  const p = new Path2D();
  build(p);
  ctx.strokeStyle = WEAR_INK;
  ctx.lineWidth = width + 0.9;
  ctx.stroke(p);
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.stroke(p);
}

const ball = (ctx: CanvasRenderingContext2D, fill: string, x: number, y: number, r: number, line = 0.5) =>
  shape(ctx, fill, (p) => p.arc(x, y, r, 0, TAU), line);

// Hats
//
// Drawn as slugArt's are, about the top of the head, then worn tipped back (see MORE_HATS): the two
// eye stalks rise from the front of the head and stood across the middle of every hat set level on it.

const PLAIN_HATS: Record<string, Hat> = {
  tricorn: {
    name: 'Pirate’s tricorn',
    draw(ctx) {
      lit(ctx, DYE.soot, DYE.sootShade, (p) => {
        p.moveTo(-2.7, 0.2);
        p.bezierCurveTo(-2.6, -4.2, 2.6, -4.2, 2.7, 0.2);
        p.closePath();
      });
      // The brim turned up along the front: a long dark lip with a gold edge is what says tricorn at any size.
      shape(ctx, DYE.soot, (p) => {
        p.moveTo(-5.2, -1.3);
        p.quadraticCurveTo(0, 0.4, 5.2, -1.1);
        p.quadraticCurveTo(4.6, 1.2, 0, 1.6);
        p.quadraticCurveTo(-4.6, 1.2, -5.2, -1.3);
      });
      seam(ctx, DYE.gold, 0.55, (p) => {
        p.moveTo(-4.6, -0.75);
        p.quadraticCurveTo(0, 0.75, 4.6, -0.6);
      });
      ball(ctx, DYE.cream, 0.3, -1.7, 0.75, 0.4);
    },
  },
  crown: {
    name: 'Crown',
    tall: true,
    draw(ctx) {
      lit(ctx, DYE.gold, DYE.goldShade, (p) => {
        p.moveTo(-3.1, 1.0);
        p.lineTo(-3.7, -3.4);
        p.lineTo(-1.8, -1.5);
        p.lineTo(0, -4.2);
        p.lineTo(1.8, -1.5);
        p.lineTo(3.7, -3.4);
        p.lineTo(3.1, 1.0);
        p.closePath();
      });
      for (const [x, y] of [[-3.7, -3.5], [0, -4.3], [3.7, -3.5]] as const) ball(ctx, DYE.gold, x, y, 0.6, 0.4);
      ball(ctx, DYE.brick, 0, -0.5, 0.75, 0.4);
      ctx.fillStyle = DYE.navy;
      for (const x of [-2, 2]) {
        ctx.beginPath();
        ctx.arc(x, -0.2, 0.42, 0, TAU);
        ctx.fill();
      }
    },
  },
  wizard: {
    name: 'Wizard’s hat',
    tall: true,
    draw(ctx, t) {
      const nod = Math.sin(t / 800) * 0.25;
      lit(ctx, DYE.navy, DYE.navyShade, (p) => {
        p.moveTo(-2.8, 0.4);
        p.quadraticCurveTo(-2.5, -3.3, -1.2, -4.9);
        // The tip has flopped over backwards, which also keeps it under the name label.
        p.quadraticCurveTo(-2.5, -6.0, -4.6 + nod, -5.6 + nod);
        p.quadraticCurveTo(-1.6, -7.6, 0.5, -5.4);
        p.quadraticCurveTo(2.3, -3.3, 2.8, 0.4);
        p.closePath();
      });
      shape(ctx, DYE.gold, (p) => {
        p.moveTo(-2.85, 0.0);
        p.lineTo(-2.6, -1.45);
        p.lineTo(2.55, -1.45);
        p.lineTo(2.85, 0.0);
        p.closePath();
      }, 0.45);
      shape(ctx, DYE.navy, (p) => p.ellipse(0, 0.6, 4.7, 1.05, 0, 0, TAU));
      seam(ctx, DYE.navyShade, 0.4, (p) => {
        p.moveTo(-3.6, 0.9);
        p.quadraticCurveTo(0, 1.6, 3.6, 0.9);
      });
    },
  },
  toque: {
    name: 'Chef’s toque',
    tall: true,
    draw(ctx) {
      lit(ctx, DYE.cream, DYE.creamShade, (p) => {
        p.moveTo(-2.5, -1.0);
        p.bezierCurveTo(-5.0, -1.9, -4.2, -5.8, -1.5, -5.0);
        p.bezierCurveTo(-0.9, -6.9, 1.5, -6.7, 1.8, -4.9);
        p.bezierCurveTo(4.3, -5.6, 4.8, -1.9, 2.5, -1.0);
        p.closePath();
      });
      seam(ctx, DYE.creamShade, 0.35, (p) => {
        p.moveTo(-1.2, -1.4);
        p.quadraticCurveTo(-1.7, -3.2, -1.5, -4.6);
        p.moveTo(1.1, -1.4);
        p.quadraticCurveTo(1.7, -3.1, 1.7, -4.5);
      });
      shape(ctx, DYE.cream, (p) => p.roundRect(-2.8, -1.5, 5.6, 2.4, 0.4));
    },
  },
  horns: {
    name: 'Horned helmet',
    draw(ctx) {
      for (const s of [-1, 1]) {
        shape(ctx, DYE.cream, (p) => {
          p.moveTo(s * 2.9, -0.4);
          p.quadraticCurveTo(s * 6.0, -0.9, s * 5.4, -4.6);
          p.quadraticCurveTo(s * 4.3, -2.6, s * 2.3, -2.5);
          p.closePath();
        }, 0.6);
      }
      lit(ctx, DYE.steel, DYE.steelShade, (p) => {
        p.moveTo(-3.7, 1.0);
        p.bezierCurveTo(-3.5, -3.9, 3.5, -3.9, 3.7, 1.0);
        p.closePath();
      });
      shape(ctx, DYE.leather, (p) => p.roundRect(-4.0, 0.1, 8.0, 1.1, 0.5), 0.55);
      shape(ctx, DYE.leather, (p) => p.roundRect(-0.5, -2.75, 1.0, 3.0, 0.3), 0.45);
    },
  },
  cowboy: {
    name: 'Wide-brimmed hat',
    draw(ctx) {
      lit(ctx, DYE.leather, DYE.leatherDark, (p) => {
        p.moveTo(-2.6, 0.5);
        p.lineTo(-2.3, -2.9);
        p.quadraticCurveTo(-1.2, -3.9, 0, -3.0);
        p.quadraticCurveTo(1.2, -3.9, 2.3, -2.9);
        p.lineTo(2.6, 0.5);
        p.closePath();
      });
      ctx.fillStyle = DYE.straw;
      ctx.fillRect(-2.55, -0.95, 5.1, 0.85);
      // Curled up at both ends: a flat brim read as a plate under the crown.
      shape(ctx, DYE.leather, (p) => {
        p.moveTo(-6.0, -1.5);
        p.quadraticCurveTo(-3.4, 0.2, 0, 0.1);
        p.quadraticCurveTo(3.4, 0.2, 6.0, -1.5);
        p.quadraticCurveTo(4.4, 1.7, 0, 1.6);
        p.quadraticCurveTo(-4.4, 1.7, -6.0, -1.5);
      });
    },
  },
  party: {
    name: 'Party cone',
    draw(ctx) {
      const cone = (p: Path2D) => {
        p.moveTo(-2.6, 0.9);
        p.lineTo(-3.4, -6.6);
        p.lineTo(2.5, 0.6);
        p.quadraticCurveTo(0, 1.5, -2.6, 0.9);
      };
      shape(ctx, DYE.brick, cone);
      // Worn tipped back, off the far eye. Stripes across it, cut to its outline.
      ctx.save();
      const clip = new Path2D();
      cone(clip);
      ctx.clip(clip);
      ctx.strokeStyle = DYE.cream;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      for (const k of [0.9, 3.0, 5.1]) {
        ctx.moveTo(-5 - k * 0.1, -k + 1.6);
        ctx.lineTo(4, -k - 1.6);
      }
      ctx.stroke();
      ctx.restore();
      seam(ctx, WEAR_INK, 0.7, cone);
      ball(ctx, DYE.gold, -3.45, -6.75, 1.0);
    },
  },
  propeller: {
    name: 'Propeller cap',
    tall: true,
    draw(ctx, t) {
      shape(ctx, DYE.navy, (p) => {
        p.moveTo(2.4, 0.0);
        p.quadraticCurveTo(5.2, 0.0, 5.5, 1.3);
        p.lineTo(2.8, 1.1);
        p.closePath();
      }, 0.6);
      const dome = (p: Path2D) => {
        p.moveTo(-3.4, 0.9);
        p.bezierCurveTo(-3.4, -3.6, 3.4, -3.6, 3.4, 0.9);
        p.closePath();
      };
      shape(ctx, DYE.gold, dome);
      // Panels in three colours, cut to the dome.
      ctx.save();
      const clip = new Path2D();
      dome(clip);
      ctx.clip(clip);
      ctx.fillStyle = DYE.brick;
      ctx.fillRect(-4, -4, 2.9, 5);
      ctx.fillStyle = DYE.navy;
      ctx.fillRect(1.1, -4, 3, 5);
      ctx.restore();
      seam(ctx, WEAR_INK, 0.7, dome);
      // The post stands at the back of the crown, clear of the eye stalks.
      cord(ctx, DYE.steel, 0.45, (p) => {
        p.moveTo(-1.3, -2.3);
        p.lineTo(-1.3, -4.9);
      });
      // Seen edge on, a turning pair of blades swings between full width and nothing.
      const reach = 1.2 + Math.abs(Math.cos(t / 55)) * 3.6;
      shape(ctx, DYE.brick, (p) => {
        for (const s of [-1, 1]) {
          p.moveTo(-1.3, -5.0);
          p.quadraticCurveTo(-1.3 + s * reach * 0.5, -6.6, -1.3 + s * reach, -5.8);
          p.quadraticCurveTo(-1.3 + s * reach * 1.05, -4.2, -1.3, -5.0);
        }
      }, 0.5);
      ball(ctx, DYE.gold, -1.3, -5.0, 0.75, 0.4);
    },
  },
  cone: {
    name: 'Traffic cone',
    tall: true,
    draw(ctx) {
      const cone = (p: Path2D) => {
        p.moveTo(-2.5, 0.3);
        p.lineTo(-0.85, -6.4);
        p.lineTo(0.85, -6.4);
        p.lineTo(2.5, 0.3);
        p.closePath();
      };
      shape(ctx, DYE.orange, cone);
      ctx.save();
      const clip = new Path2D();
      cone(clip);
      ctx.clip(clip);
      ctx.fillStyle = DYE.cream;
      ctx.fillRect(-3, -3.5, 6, 1.5);
      ctx.fillRect(-3, -5.9, 6, 0.9);
      ctx.fillStyle = 'rgba(58,40,20,0.2)';
      ctx.fillRect(-3, -7, 2.3, 8);
      ctx.restore();
      seam(ctx, WEAR_INK, 0.7, cone);
      lit(ctx, DYE.orange, DYE.orangeShade, (p) => p.roundRect(-3.7, 0.0, 7.4, 1.25, 0.35));
    },
  },
  flowerpot: {
    name: 'Flower pot',
    tall: true,
    draw(ctx, t) {
      const sway = Math.sin(t / 650) * 0.35;
      cord(ctx, DYE.moss, 0.45, (p) => {
        p.moveTo(-0.9, -3.4);
        p.quadraticCurveTo(-1.4, -4.8, -1.2 + sway, -6.0);
      });
      shape(ctx, DYE.moss, (p) => p.ellipse(-0.1, -4.4, 0.95, 0.42, -0.6, 0, TAU), 0.4);
      ctx.save();
      ctx.translate(-1.2 + sway, -6.3);
      for (let k = 0; k < 7; k++) {
        ctx.rotate(TAU / 7);
        shape(ctx, DYE.cream, (p) => p.ellipse(1.1, 0, 0.95, 0.6, 0, 0, TAU), 0.4);
      }
      ball(ctx, DYE.gold, 0, 0, 0.75, 0.4);
      ctx.restore();
      // Upside down, its rim round the head.
      lit(ctx, DYE.clay, DYE.clayShade, (p) => {
        p.moveTo(-2.9, -0.3);
        p.lineTo(-2.2, -3.6);
        p.lineTo(2.2, -3.6);
        p.lineTo(2.9, -0.3);
        p.closePath();
      });
      lit(ctx, DYE.clay, DYE.clayShade, (p) => p.roundRect(-3.5, -0.6, 7.0, 1.6, 0.4));
    },
  },
  saucepan: {
    name: 'Saucepan',
    draw(ctx) {
      shape(ctx, DYE.soot, (p) => p.roundRect(-8.0, -3.0, 5.6, 1.2, 0.6), 0.6);
      lit(ctx, DYE.steel, DYE.steelShade, (p) => {
        p.moveTo(-3.4, 1.0);
        p.lineTo(-3.1, -2.7);
        p.quadraticCurveTo(0, -3.6, 3.1, -2.7);
        p.lineTo(3.4, 1.0);
        p.closePath();
      });
      shape(ctx, DYE.steel, (p) => p.roundRect(-3.75, 0.2, 7.5, 0.95, 0.45), 0.55);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(1.3, -2.3, 0.7, 1.9);
    },
  },
  snorkel: {
    name: 'Snorkel and mask',
    draw(ctx) {
      cord(ctx, DYE.gold, 0.95, (p) => {
        p.moveTo(-3.6, 1.4);
        p.lineTo(-4.0, -4.9);
        p.quadraticCurveTo(-4.1, -6.5, -2.6, -6.5);
      });
      shape(ctx, DYE.orange, (p) => p.roundRect(-3.1, -7.25, 1.6, 1.5, 0.4), 0.5);
      shape(ctx, DYE.soot, (p) => {
        p.moveTo(-3.7, 0.3);
        p.quadraticCurveTo(0, -0.8, 3.9, 0.6);
        p.lineTo(3.8, 1.9);
        p.quadraticCurveTo(0, 0.6, -3.6, 1.7);
        p.closePath();
      }, 0.6);
      // Pushed up on the forehead, as a diver out of the water wears it.
      shape(ctx, DYE.soot, (p) => p.roundRect(-2.9, -3.1, 5.0, 3.7, 1.3), 0.6);
      shape(ctx, DYE.glass, (p) => p.roundRect(-2.15, -2.4, 3.5, 2.3, 0.85), 0.4);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.fillRect(-1.5, -1.95, 0.55, 1.1);
    },
  },
  boater: {
    name: 'Straw boater',
    draw(ctx) {
      lit(ctx, DYE.straw, DYE.strawShade, (p) => p.roundRect(-2.7, -2.6, 5.4, 3.1, 0.35));
      ctx.fillStyle = DYE.brick;
      ctx.fillRect(-2.65, -1.15, 5.3, 1.2);
      ctx.fillStyle = DYE.navy;
      ctx.fillRect(-2.65, -0.75, 5.3, 0.4);
      shape(ctx, DYE.straw, (p) => p.ellipse(0, 0.6, 5.0, 1.0, 0, 0, TAU));
      seam(ctx, DYE.strawShade, 0.35, (p) => {
        p.moveTo(-3.9, 0.85);
        p.quadraticCurveTo(0, 1.5, 3.9, 0.85);
      });
    },
  },
  jester: {
    name: 'Jester’s cap',
    tall: true,
    draw(ctx, t) {
      const jig = Math.sin(t / 240) * 0.35;
      const lobe = (s: number, fill: string, shade: string) => {
        lit(ctx, fill, shade, (p) => {
          p.moveTo(s * 3.2, 0.4);
          p.bezierCurveTo(s * 3.8, -3.6, s * 5.8, -4.4, s * 6.5, -1.7 + jig * s);
          p.bezierCurveTo(s * 5.0, -2.5, s * 3.4, -1.5, s * 0.4, 0.4);
          p.closePath();
        });
        ball(ctx, DYE.gold, s * 6.6, -1.2 + jig * s, 0.8, 0.45);
      };
      lobe(-1, DYE.brick, DYE.brickShade);
      lobe(1, DYE.moss, DYE.mossShade);
      lit(ctx, DYE.gold, DYE.goldShade, (p) => {
        p.moveTo(-1.9, 0.4);
        p.quadraticCurveTo(-1.6, -3.2, 0, -5.0);
        p.quadraticCurveTo(1.6, -3.2, 1.9, 0.4);
        p.closePath();
      });
      ball(ctx, DYE.gold, 0, -5.4, 0.8, 0.45);
      shape(ctx, DYE.cream, (p) => p.roundRect(-3.5, -0.1, 7.0, 1.3, 0.55), 0.6);
    },
  },
  nightcap: {
    name: 'Nightcap',
    tall: true,
    draw(ctx, t) {
      const swing = Math.sin(t / 500) * 0.4;
      const cap = (p: Path2D) => {
        p.moveTo(3.3, 0.7);
        p.bezierCurveTo(3.1, -3.2, -0.4, -4.9, -3.7, -3.8);
        p.bezierCurveTo(-6.0, -3.0, -6.9, -0.7, -6.5 + swing, 1.2);
        p.bezierCurveTo(-5.7, -0.5, -4.7, -1.5, -3.4, -1.2);
        p.lineTo(-3.3, 0.8);
        p.closePath();
      };
      shape(ctx, DYE.navy, cap);
      ctx.save();
      const clip = new Path2D();
      cap(clip);
      ctx.clip(clip);
      ctx.strokeStyle = DYE.cream;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      for (const x of [1.4, -0.9, -3.2, -5.2]) {
        ctx.moveTo(x + 0.9, -5.5);
        ctx.lineTo(x - 0.5, 1.5);
      }
      ctx.stroke();
      ctx.restore();
      seam(ctx, WEAR_INK, 0.7, cap);
      shape(ctx, DYE.cream, (p) => p.roundRect(-3.6, -0.2, 7.2, 1.4, 0.6), 0.6);
      ball(ctx, DYE.cream, -6.5 + swing, 1.9, 1.05);
    },
  },
  fez: {
    name: 'Tasselled cap',
    tall: true,
    draw(ctx, t) {
      lit(ctx, DYE.brick, DYE.brickShade, (p) => {
        p.moveTo(-2.9, 0.9);
        p.lineTo(-2.2, -3.6);
        p.quadraticCurveTo(0, -4.1, 2.2, -3.6);
        p.lineTo(2.9, 0.9);
        p.quadraticCurveTo(0, 1.5, -2.9, 0.9);
      });
      const swing = Math.sin(t / 380) * 0.5;
      // The tassel hangs clear behind the cap: against it, gold on red was lost.
      cord(ctx, DYE.gold, 0.4, (p) => {
        p.moveTo(0, -3.8);
        p.quadraticCurveTo(-3.6, -5.0, -4.3 + swing * 0.5, -2.4);
      });
      shape(ctx, DYE.gold, (p) => {
        p.moveTo(-4.3 + swing * 0.5, -2.8);
        p.lineTo(-5.3 + swing, 0.2);
        p.lineTo(-3.4 + swing, 0.2);
        p.closePath();
      }, 0.5);
    },
  },
  nest: {
    name: 'Bird’s nest',
    draw(ctx) {
      shape(ctx, DYE.glass, (p) => p.ellipse(-2.3, -1.6, 1.45, 1.9, -0.25, 0, TAU), 0.55);
      shape(ctx, DYE.cream, (p) => p.ellipse(0.2, -1.3, 1.4, 1.8, 0.3, 0, TAU), 0.55);
      ctx.fillStyle = DYE.leather;
      for (const [x, y] of [[-0.2, -2.0], [0.7, -1.4], [0.1, -1.0]] as const) {
        ctx.beginPath();
        ctx.arc(x, y, 0.2, 0, TAU);
        ctx.fill();
      }
      lit(ctx, DYE.leather, DYE.leatherDark, (p) => {
        p.moveTo(-4.2, -1.2);
        p.bezierCurveTo(-4.6, 1.5, -1.6, 1.7, 0, 1.6);
        p.bezierCurveTo(1.6, 1.7, 4.6, 1.5, 4.2, -1.2);
        p.bezierCurveTo(2.2, -0.2, -2.2, -0.2, -4.2, -1.2);
      });
      // A few straws poking out, or it is a brown bowl.
      seam(ctx, DYE.straw, 0.4, (p) => {
        p.moveTo(-3.2, 0.2);
        p.lineTo(-1.2, 0.9);
        p.moveTo(-0.4, 0.3);
        p.lineTo(1.8, 0.8);
        p.moveTo(2.2, 0.1);
        p.lineTo(3.4, -0.3);
      });
      cord(ctx, DYE.straw, 0.3, (p) => {
        p.moveTo(-4.0, -0.8);
        p.lineTo(-5.4, -1.9);
        p.moveTo(4.0, -0.6);
        p.lineTo(5.3, -1.4);
      });
    },
  },
  teapot: {
    name: 'Teapot',
    tall: true,
    draw(ctx) {
      // Spout to the back, where the eye stalks do not stand in front of it.
      cord(ctx, DYE.cream, 0.75, (p) => p.arc(3.0, -2.3, 1.45, Math.PI - 5.2, Math.PI - 0.9));
      shape(ctx, DYE.cream, (p) => {
        p.moveTo(-2.2, -1.0);
        p.quadraticCurveTo(-4.6, -1.3, -5.2, -4.2);
        p.lineTo(-3.9, -4.5);
        p.quadraticCurveTo(-3.7, -3.0, -2.0, -3.0);
        p.closePath();
      }, 0.6);
      lit(ctx, DYE.cream, DYE.creamShade, (p) => p.ellipse(0, -1.9, 3.1, 2.7, 0, 0, TAU));
      seam(ctx, DYE.navy, 0.75, (p) => {
        p.moveTo(-2.85, -1.2);
        p.quadraticCurveTo(0, -0.2, 2.85, -1.2);
      });
      shape(ctx, DYE.navy, (p) => p.ellipse(0, -4.5, 1.7, 0.6, 0, 0, TAU), 0.5);
      ball(ctx, DYE.navy, 0, -5.3, 0.6, 0.45);
    },
  },
  boat: {
    name: 'Paper boat',
    tall: true,
    draw(ctx) {
      lit(ctx, DYE.cream, DYE.creamShade, (p) => {
        p.moveTo(-2.5, -1.2);
        p.lineTo(0, -5.4);
        p.lineTo(2.5, -1.2);
        p.closePath();
      });
      seam(ctx, DYE.creamShade, 0.35, (p) => {
        p.moveTo(0, -5.2);
        p.lineTo(0, -1.4);
      });
      shape(ctx, DYE.cream, (p) => {
        p.moveTo(-5.2, -1.9);
        p.lineTo(-2.4, -1.3);
        p.lineTo(2.4, -1.3);
        p.lineTo(5.2, -1.9);
        p.lineTo(2.9, 1.1);
        p.lineTo(-2.9, 1.1);
        p.closePath();
      });
      seam(ctx, DYE.creamShade, 0.35, (p) => {
        p.moveTo(-3.6, 0.1);
        p.lineTo(3.6, 0.1);
      });
    },
  },
  eggshell: {
    name: 'Half an eggshell',
    draw(ctx) {
      lit(ctx, DYE.cream, DYE.creamShade, (p) => {
        p.moveTo(-3.5, 1.2);
        p.lineTo(-3.6, -0.5);
        p.bezierCurveTo(-3.4, -4.7, 3.4, -4.7, 3.6, -0.5);
        p.lineTo(3.5, 1.2);
        p.lineTo(2.4, 0.1);
        p.lineTo(1.3, 1.3);
        p.lineTo(0.2, 0.1);
        p.lineTo(-0.9, 1.3);
        p.lineTo(-2.0, 0.1);
        p.closePath();
      });
      seam(ctx, DYE.creamShade, 0.35, (p) => {
        p.moveTo(-1.6, -3.3);
        p.lineTo(-0.7, -2.4);
        p.lineTo(-1.3, -1.5);
      });
      ctx.fillStyle = DYE.strawShade;
      for (const [x, y] of [[1.4, -2.6], [2.2, -1.4], [0.5, -1.5]] as const) {
        ctx.beginPath();
        ctx.arc(x, y, 0.22, 0, TAU);
        ctx.fill();
      }
    },
  },
};

/**
 * Each of the hats above set on the back of the head, tipped back along its slope and a little
 * over life size: there most of a hat is clear of the eye stalks, and at a tiny slug's few px it
 * is the hat's colour and outline that have to say what it is.
 */
export const MORE_HATS: Record<string, Hat> = Object.fromEntries(Object.entries(PLAIN_HATS).map(([id, hat]) => [id, {
  ...hat,
  draw(ctx: CanvasRenderingContext2D, t: number) {
    ctx.translate(-1.6, 0.3);
    ctx.rotate(-0.24);
    ctx.scale(1.15, 1.15);
    hat.draw(ctx, t);
  },
}]));

// Costume pieces

type Pt = readonly [number, number];

/** Which way loose cloth streams from where it is tied, and how it flutters. */
export interface Trail {
  /** Unit vector, in the slug's own px: -x is behind it. */
  x: number;
  y: number;
  /** px the free end swings either side, once every `ms`. */
  wave: number;
  ms: number;
}

/** Where a pose has put the parts things are worn on, in the slug's own px. */
export interface Fit {
  /** The neck band's front end, on the body's outline. */
  collar: Pt;
  /** Where a scarf or a cape is tied. */
  knot: Pt;
  /** Just under the band at the front. */
  throat: Pt;
  /** On the back's outline, where the mantle is. */
  back: Pt;
  /** The team's colour, as the band wears it. */
  band: string | undefined;
  trail: Trail;
  /** y of the ground under a standing slug, which cloth lies on and not through; Infinity off the ground. */
  floor: number;
}

const TRAILS: Record<SlugAnim, Trail> = {
  idle: { x: -0.62, y: 0.78, wave: 0.3, ms: 560 },
  aim: { x: -0.62, y: 0.78, wave: 0.3, ms: 560 },
  crawl: { x: -0.92, y: 0.39, wave: 0.6, ms: 170 },
  jump: { x: -0.5, y: 0.87, wave: 0.6, ms: 120 },
  fall: { x: -0.26, y: -0.97, wave: 0.8, ms: 90 },
  hurt: { x: -0.71, y: -0.71, wave: 0.8, ms: 80 },
  win: { x: -0.8, y: 0.6, wave: 0.8, ms: 120 },
  dead: { x: -0.94, y: 0.34, wave: 0, ms: 1 },
  drown: { x: -0.5, y: -0.87, wave: 0.6, ms: 260 },
};

export const trailOf = (anim: SlugAnim): Trail => TRAILS[anim];

/**
 * Points along a strip of cloth `length` px long, streaming from `from` and rippling more toward its free end.
 * Nothing here holds the cloth inside the slug's picture (slugsScene's CELL, 13.7 px either side at the
 * largest build): the lengths asked for do, and slugOutfits.test.ts measures every pose to keep it so.
 */
function streamer(fit: Fit, from: Pt, length: number, t: number, phase: number, turn = 0): Pt[] {
  const { x, y, wave, ms } = fit.trail;
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const dx = x * c - y * s;
  const dy = x * s + y * c;
  const pts: Pt[] = [];
  for (let k = 0; k <= 4; k++) {
    const d = (length * k) / 4;
    const w = wave * (k / 4) * Math.sin(t / ms - k * 1.1 + phase);
    pts.push([from[0] + dx * d - dy * w, Math.min(fit.floor, from[1] + dy * d + dx * w)]);
  }
  return pts;
}

function through(p: Path2D, pts: readonly Pt[]): void {
  p.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < pts.length - 1; k++) {
    p.quadraticCurveTo(pts[k][0], pts[k][1], (pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2);
  }
  const last = pts[pts.length - 1];
  p.lineTo(last[0], last[1]);
}

export type WearSlot = 'eyes' | 'neck' | 'back';

export interface Wear {
  name: string;
  /** A slug wears one thing in each place at most. */
  slot: WearSlot;
  /** Drawn before the body, so only what hangs clear of it shows. */
  behind?(ctx: CanvasRenderingContext2D, fit: Fit, t: number): void;
  /** Drawn over the body, under the hat and the near eye stalk. */
  on?(ctx: CanvasRenderingContext2D, fit: Fit, t: number): void;
  /** Drawn over an eye of radius `r` once it is drawn; `near` is the stalk on this side of the head. */
  eye?(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, near: boolean, fit: Fit): void;
}

/** What a scarf or cape is dyed when the slug has no band to match. */
const UNBANDED = DYE.brick;

export const WEAR: Record<string, Wear> = {
  scarf: {
    name: 'Scarf',
    slot: 'neck',
    // In the band's own colour: it is the band, wound once more and left to trail, so the team reads from further off.
    on(ctx, fit, t) {
      const colour = fit.band ?? UNBANDED;
      const short = streamer(fit, fit.knot, 3.6, t, 1.9, 0.5);
      const long = streamer(fit, fit.knot, 6.2, t, 0);
      ctx.lineCap = 'butt';
      for (const pts of [short, long]) cord(ctx, colour, 1.7, (p) => through(p, pts));
      // A pale stripe near each end, which is what makes it knitting and not ribbon.
      for (const pts of [short, long]) {
        const [a, b] = [pts[3], pts[4]];
        seam(ctx, DYE.cream, 1.7, (p) => {
          p.moveTo(a[0] + (b[0] - a[0]) * 0.15, a[1] + (b[1] - a[1]) * 0.15);
          p.lineTo(a[0] + (b[0] - a[0]) * 0.6, a[1] + (b[1] - a[1]) * 0.6);
        });
      }
      ctx.lineCap = 'round';
      ball(ctx, colour, fit.knot[0], fit.knot[1], 1.15, 0.55);
    },
  },
  cape: {
    name: 'Cape',
    slot: 'back',
    behind(ctx, fit, t) {
      const [kx, ky] = fit.knot;
      // Spread from the shoulders: the upper edge streams flatter than the cloth hangs and the lower edge steeper.
      const top = streamer(fit, [kx + 0.8, ky - 1.3], 8.2, t, 0, 0.42);
      const low = streamer(fit, [kx + 0.8, ky + 1.3], 7.4, t, 0.9, -0.25);
      const hem = top[4];
      const foot = low[4];
      const cloth = new Path2D();
      through(cloth, top);
      // A scalloped hem: two dips between the corners.
      const mx = (hem[0] + foot[0]) / 2;
      const my = (hem[1] + foot[1]) / 2;
      cloth.quadraticCurveTo((hem[0] + mx) / 2 + 0.7, (hem[1] + my) / 2, mx, my);
      cloth.quadraticCurveTo((mx + foot[0]) / 2 + 0.7, (my + foot[1]) / 2, foot[0], foot[1]);
      for (let k = 3; k >= 0; k--) cloth.lineTo(low[k][0], low[k][1]);
      cloth.closePath();
      ctx.fillStyle = fit.band ?? UNBANDED;
      ctx.fill(cloth);
      // The lining: the lower half a shade darker, as the band's own lower edge is.
      ctx.save();
      ctx.clip(cloth);
      ctx.fillStyle = 'rgba(42,28,18,0.26)';
      ctx.beginPath();
      ctx.moveTo(kx + 0.8, ky);
      ctx.lineTo(mx, my);
      ctx.lineTo(foot[0], foot[1] + 2);
      ctx.lineTo(kx + 0.8, ky + 3);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = WEAR_INK;
      ctx.lineWidth = 0.7;
      ctx.stroke(cloth);
    },
    on(ctx, fit) {
      ball(ctx, DYE.gold, fit.collar[0] - 1.1, fit.collar[1] - 0.2, 0.8, 0.45);
    },
  },
  bowtie: {
    name: 'Bow tie',
    slot: 'neck',
    on(ctx, fit) {
      const [x, y] = fit.throat;
      shape(ctx, DYE.soot, (p) => {
        p.moveTo(x, y);
        p.lineTo(x - 2.5, y - 1.5);
        p.lineTo(x - 2.5, y + 1.5);
        p.closePath();
        p.moveTo(x, y);
        p.lineTo(x + 2.5, y - 1.5);
        p.lineTo(x + 2.5, y + 1.5);
        p.closePath();
      }, 0.5);
      ball(ctx, DYE.cream, x, y, 0.7, 0.4);
    },
  },
  backpack: {
    name: 'Backpack',
    slot: 'back',
    on(ctx, fit) {
      ctx.save();
      ctx.translate(fit.back[0], fit.back[1]);
      ctx.rotate(-0.1);
      shape(ctx, DYE.cream, (p) => p.roundRect(-3.9, -4.1, 4.2, 1.5, 0.75), 0.5);
      lit(ctx, DYE.moss, DYE.mossShade, (p) => p.roundRect(-4.3, -2.9, 5.0, 5.4, 1.2));
      shape(ctx, DYE.leather, (p) => p.roundRect(-4.4, -3.0, 5.2, 2.2, 0.9), 0.5);
      ball(ctx, DYE.gold, -1.8, -1.0, 0.5, 0.35);
      seam(ctx, DYE.mossShade, 0.4, (p) => p.roundRect(-3.5, 0.2, 3.2, 1.6, 0.5));
      ctx.restore();
    },
  },
  snailshell: {
    name: 'Snail disguise',
    slot: 'back',
    on(ctx, fit) {
      const x = fit.back[0] - 0.7;
      const y = fit.back[1] - 0.3;
      lit(ctx, DYE.straw, DYE.strawShade, (p) => p.arc(x, y, 3.6, 0, TAU));
      seam(ctx, DYE.leather, 0.55, (p) => {
        p.arc(x - 0.2, y + 0.3, 2.3, 0.4, 5.2);
        p.arc(x + 0.2, y + 0.1, 1.1, 5.2, 2.2, true);
      });
    },
  },
  glasses: {
    name: 'Round glasses',
    slot: 'eyes',
    eye(ctx, x, y, r) {
      ctx.fillStyle = 'rgba(169,214,230,0.3)';
      ctx.beginPath();
      ctx.arc(x, y, r + 0.5, 0, TAU);
      ctx.fill();
      seam(ctx, DYE.sootShade, 0.7, (p) => {
        p.arc(x, y, r + 0.55, 0, TAU);
        // The arm, back towards an ear a slug does not have.
        p.moveTo(x - r - 0.55, y);
        p.lineTo(x - r - 1.9, y + 0.6);
      });
    },
  },
  goggles: {
    name: 'Goggles',
    slot: 'eyes',
    eye(ctx, x, y, r) {
      cord(ctx, DYE.soot, 0.8, (p) => {
        p.moveTo(x - r - 0.3, y + 0.2);
        p.lineTo(x - r - 1.9, y + 1.0);
      });
      ctx.fillStyle = 'rgba(96,170,200,0.5)';
      ctx.beginPath();
      ctx.arc(x, y, r + 0.4, 0, TAU);
      ctx.fill();
      cord(ctx, DYE.orange, 0.75, (p) => p.arc(x, y, r + 0.65, 0, TAU));
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.beginPath();
      ctx.ellipse(x - r * 0.4, y - r * 0.5, 0.5, 0.25, -0.6, 0, TAU);
      ctx.fill();
    },
  },
  monocle: {
    name: 'Monocle',
    slot: 'eyes',
    eye(ctx, x, y, r, near, fit) {
      if (!near) return;
      // Its chain droops to the collar, so it follows the eye about.
      const [cx, cy] = fit.collar;
      seam(ctx, DYE.goldShade, 0.35, (p) => {
        p.moveTo(x - 0.3, y + r + 0.6);
        p.quadraticCurveTo(x - 2.6, (y + cy) / 2 + 2.2, cx - 2.6, cy - 0.9);
      });
      ctx.fillStyle = 'rgba(169,214,230,0.3)';
      ctx.beginPath();
      ctx.arc(x, y, r + 0.5, 0, TAU);
      ctx.fill();
      cord(ctx, DYE.gold, 0.6, (p) => p.arc(x, y, r + 0.65, 0, TAU));
    },
  },
  patch: {
    name: 'Eye patch',
    slot: 'eyes',
    eye(ctx, x, y, r, near) {
      if (!near) return;
      seam(ctx, DYE.sootShade, 0.5, (p) => {
        p.moveTo(x - r - 0.9, y - r * 0.9);
        p.lineTo(x + r + 0.6, y + r * 0.5);
      });
      shape(ctx, DYE.soot, (p) => {
        p.moveTo(x - r - 0.2, y - r * 0.75);
        p.lineTo(x + r + 0.2, y - r * 0.35);
        p.quadraticCurveTo(x + r * 0.9, y + r + 0.5, x, y + r + 0.4);
        p.quadraticCurveTo(x - r * 1.1, y + r + 0.3, x - r - 0.2, y - r * 0.75);
      }, 0.45);
    },
  },
};

export const WEAR_IDS = Object.keys(WEAR);

/** The pieces of one layer of a slug's costume. A name with no painter is a mistake in the dealing, and says so. */
export function drawWear(ctx: CanvasRenderingContext2D, ids: readonly string[], layer: 'behind' | 'on', fit: Fit, t: number): void {
  for (const id of ids) {
    const wear = WEAR[id];
    if (!wear) throw new Error(`No costume piece is called ${id}`);
    wear[layer]?.(ctx, fit, t);
  }
}

/** Called once drawWear has drawn the 'behind' layer, which is where a name with no painter is refused. */
export function drawEyeWear(ctx: CanvasRenderingContext2D, ids: readonly string[], x: number, y: number, r: number, near: boolean, fit: Fit): void {
  for (const id of ids) WEAR[id].eye?.(ctx, x, y, r, near, fit);
}

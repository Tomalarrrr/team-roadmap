// The worker that paints the land's finer tiles: see slugLandDetail.ts. It keeps its
// own copy of each land's mask and burns, brought up to date box by box as the match
// cuts the ground, so a tile is asked for with four numbers rather than the megabyte
// of mask it is painted from.

import { terrainPixels } from './slugArt';
import { DETAIL_K } from './slugLandDetail';
import type { FromWorker, ToWorker } from './slugLandDetail';
import type { ThemeId } from './slugThemes';

interface Land {
  mask: Uint8Array;
  scorch: Uint8Array;
  w: number;
  h: number;
  theme: ThemeId;
  seed: number;
}

/** World px round a tile that can put px into it: an overhang's roots from above, grass from below. */
const REACH = 24;

const lands = new Map<number, Land>();
const scope = self as unknown as { onmessage: ((e: MessageEvent<ToWorker>) => void) | null; postMessage(m: FromWorker, transfer: Transferable[]): void };

scope.onmessage = ({ data: m }) => {
  if (m.t === 'land') {
    lands.set(m.land, { mask: m.mask, scorch: m.scorch, w: m.w, h: m.h, theme: m.theme, seed: m.seed });
    return;
  }
  if (m.t === 'drop') {
    lands.delete(m.land);
    return;
  }
  const land = lands.get(m.land);
  // A land dropped while its tiles were queued: nothing is waiting for them.
  if (!land) return;
  if (m.t === 'patch') {
    const across = m.x1 - m.x0;
    for (let y = m.y0; y < m.y1; y++) {
      const from = (y - m.y0) * across;
      land.mask.set(m.mask.subarray(from, from + across), y * land.w + m.x0);
      land.scorch.set(m.scorch.subarray(from, from + across), y * land.w + m.x0);
    }
    return;
  }
  let any = false;
  for (let y = Math.max(0, m.y0 - REACH); y < Math.min(land.h, m.y1 + REACH) && !any; y++) {
    for (let x = Math.max(0, m.x0 - REACH); x < Math.min(land.w, m.x1 + REACH); x++) {
      if (land.mask[y * land.w + x] !== 0) {
        any = true;
        break;
      }
    }
  }
  if (!any) {
    scope.postMessage({ land: m.land, job: m.job, pixels: null }, []);
    return;
  }
  const pixels = terrainPixels(land.mask, land.w, land.h, land.theme, land.seed, m.x0, m.y0, m.x1, m.y1, land.scorch, DETAIL_K);
  scope.postMessage({ land: m.land, job: m.job, pixels }, [pixels.buffer]);
};

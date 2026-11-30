// A second connection to the same server, for when the first has died unnoticed.
//
// A browser sends every request to one origin down one HTTP/2 connection. When
// that dies without being closed, as a VPN's do, each request waits on it and so
// does each retry: aborting a request does not open another connection. In room
// 9NEB on 2026-11-30 the Vercel request log shows one player's writes missing
// nine times in 22 minutes, for 23.3 to 24.2 seconds each time, which is how long
// Windows takes to give such a connection up. Requests sent without credentials
// are kept on a connection of their own, so a request that gets no answer is sent
// again there. Checked in Chrome against a server whose first connection went
// silent: the same connection answered nothing for 15 seconds, the other in 3ms.

export type Lane = 'same-origin' | 'omit';

/** Longer than a write usually takes through the proxy, shorter than a player notices the other stop. */
export const HEDGE_MS = 1200;

/** The lane that last answered: a dead connection is not tried first again. */
let best: Lane = 'same-origin';

/**
 * `attempt` on the lane that last answered, and on the other as well if that
 * says nothing for `HEDGE_MS`. The first answer is the result. An attempt that
 * fails while the other is still out leaves it to the other.
 */
export function overLanes<T>(attempt: (lane: Lane) => Promise<T>): Promise<T> {
  const first = best;
  const second: Lane = first === 'omit' ? 'same-origin' : 'omit';
  return new Promise<T>((resolve, reject) => {
    let out = 1;
    const run = (lane: Lane) =>
      attempt(lane).then(
        (value) => {
          clearTimeout(timer);
          // A lane overtaken by the other says nothing about which to try first.
          if (out > 0) best = lane;
          out = -Infinity;
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          if (--out === 0) reject(err);
        }
      );
    const timer = setTimeout(() => {
      out++;
      void run(second);
    }, HEDGE_MS);
    void run(first);
  });
}

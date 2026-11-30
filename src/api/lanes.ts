// Other ways to the same room, for when the first stops answering unnoticed.
//
// On 2026-11-30 one player's requests went unanswered for 23 to 27 seconds at a
// time, in rooms 9NEB, ZA3W and S3ZM. A second connection to the same server
// ('omit': requests sent without credentials are kept on a connection of their
// own) did not cure it: in S3ZM the Vercel request log shows neither connection
// getting anything through. So a request with no answer also goes straight to
// the database, which shares nothing with the first two past the player's own
// network. The proxy exists because some company networks block the database
// (api/proxy.ts), so there this one fails too and the others are waited for.

export type Lane = 'same-origin' | 'omit' | 'direct';

/** Longer than a write usually takes through the proxy, shorter than a player notices the other stop. */
export const HEDGE_MS = 1200;

const STALLS_KEY = 'slugs-stalls';
const STALLS_KEPT = 60;

/** The database itself. Not in development, where the proxy may be pointed at another one. */
export function databaseUrl(): string | undefined {
  return import.meta.env.PROD ? import.meta.env.VITE_FIREBASE_DATABASE_URL?.replace(/\/$/, '') : undefined;
}

/** An answer that the same request would get on any lane. */
export class Refused extends Error {}

/**
 * Keep a line about the connection, in the console and in localStorage, as a
 * player whose game stalls reloads and the console goes with the page.
 */
export function noteStall(text: string): void {
  const line = `${new Date().toISOString()} ${text}, page ${document.visibilityState}, online ${navigator.onLine}`;
  console.warn(`[Slugs] ${line}`);
  try {
    const kept = JSON.parse(localStorage.getItem(STALLS_KEY) ?? '[]') as string[];
    localStorage.setItem(STALLS_KEY, JSON.stringify([...kept, line].slice(-STALLS_KEPT)));
  } catch (err) {
    console.warn('[Slugs] The line above could not be kept:', err);
  }
}

/** The lane that last answered: a stalled connection is not tried first again. */
let best: Lane = 'same-origin';

/**
 * `attempt` on the lane that last answered, and on the others as well once that
 * fails or has said nothing for `HEDGE_MS`. The first answer is the result, a
 * refusal included. A lane that fails leaves it to those still out.
 */
export function overLanes<T>(attempt: (lane: Lane) => Promise<T>): Promise<T> {
  const first = best;
  const rest = (['same-origin', 'omit', 'direct'] as const).filter((lane) => lane !== first && (lane !== 'direct' || databaseUrl()));
  const from = Date.now();
  const outcomes: string[] = [];
  let hedge = '';
  let out = 0;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const ended = (lane: Lane, what: string) => {
      outcomes.push(`${lane} ${what} after ${Date.now() - from} ms`);
      // Written once every lane has ended, so that it says what became of the slow ones.
      if (--out === 0 && hedge) noteStall(`${hedge}: ${outcomes.join(', ')}`);
    };
    const run = (lane: Lane) => {
      out++;
      attempt(lane).then(
        (value) => {
          clearTimeout(timer);
          // A lane overtaken by another says nothing about which to try first.
          if (!done) best = lane;
          done = true;
          resolve(value);
          ended(lane, 'answered');
        },
        (err: unknown) => {
          if (err instanceof Refused) {
            clearTimeout(timer);
            done = true;
            reject(err);
          } else if (!hedge) {
            clearTimeout(timer);
            runRest(`${lane} failed`);
          }
          if (out === 1) reject(err);
          ended(lane, err instanceof Refused ? 'refused' : `failed (${String(err)})`);
        }
      );
    };
    const runRest = (why: string) => {
      hedge = why;
      rest.forEach(run);
    };
    const timer = setTimeout(() => {
      // A page that was frozen or asleep wakes to timers long overdue, and its requests had not stalled.
      runRest(`No answer on ${first}, timer ${Date.now() - from - HEDGE_MS} ms late`);
    }, HEDGE_MS);
    run(first);
  });
}

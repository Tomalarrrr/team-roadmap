// fetch() that aborts after a timeout. Without this, a hung connection — very
// plausible behind a flaky corporate VPN — would stall a polling loop forever,
// since the next tick only schedules after the in-flight request settles.

export class TimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Request timed out after ${timeoutMs}ms`);
    this.name = 'TimeoutError';
  }
}

/** The headers arrived and the body did not. `response` is that answer, its body unread. */
export class StalledBody extends TimeoutError {
  readonly response: Response;
  constructor(timeoutMs: number, response: Response) {
    super(timeoutMs);
    this.response = response;
  }
}

const NO_BODY = new Set([101, 103, 204, 205, 304]);

export async function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = 12_000
): Promise<Response> {
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), timeoutMs);
  let answered: Response | null = null;
  try {
    const res = await fetch(input, { ...init, signal: controller.signal });
    answered = res;
    // Chrome gives a 204 or 304 an empty body, and a Response with those
    // statuses cannot be rebuilt with one.
    if (!res.body || NO_BODY.has(res.status)) return res;
    // The body is read here because a connection can stall after the headers.
    // Each piece restarts the clock, so a large answer on a slow line still lands.
    const reader = res.body.getReader();
    const pieces: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pieces.push(value);
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), timeoutMs);
    }
    const body = new Uint8Array(pieces.reduce((bytes, piece) => bytes + piece.length, 0));
    let at = 0;
    for (const piece of pieces) {
      body.set(piece, at);
      at += piece.length;
    }
    return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  } catch (err) {
    // Normalize the abort into a clearer error for callers/logs.
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw answered ? new StalledBody(timeoutMs, answered) : new TimeoutError(timeoutMs);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Resolves after `ms`. */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Apply ±`ratio` random jitter to a base delay so many clients don't retry or
 * poll in lockstep. e.g. jitter(1000, 0.2) → 800–1200ms.
 */
export function jitter(baseMs: number, ratio = 0.2): number {
  const delta = baseMs * ratio;
  return Math.round(baseMs - delta + Math.random() * 2 * delta);
}

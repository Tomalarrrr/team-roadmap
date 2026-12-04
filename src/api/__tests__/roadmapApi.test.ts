import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { batchUpdate, forceReconnect, saveRoadmap, subscribeToConnectionState, subscribeToRoadmap, updateProjectAtPath } from '../roadmapApi';

// The proxy as the page sees it: `answer` is asked once per request, in order.

type Sent = { method: string; etag: string | null; body?: string; keepalive?: boolean };
let sent: Sent[];
let answer: (n: number) => Promise<Response>;
let stop: () => void;
let shown: DocumentVisibilityState;

const tree = (title: string) => ({ projects: { p1: { id: 'p1', title, owner: 'Ann', startDate: '2026-11-20', endDate: '2026-12-20', statusColor: '#888', milestones: {} } } });
const board = (title: string) => new Response(JSON.stringify(tree(title)), { headers: { ETag: title } });
// Chrome gives a 304 an empty body, where `new Response` would give it none.
const unchanged = () => {
  const res = new Response(null, { status: 304 });
  Object.defineProperty(res, 'body', { value: new ReadableStream({ start: (out) => out.close() }) });
  return res;
};
const blocked = () => Promise.resolve(new Response('<h1>Blocked</h1>', { headers: { 'Content-Type': 'text/html' } }));

beforeEach(() => {
  vi.useFakeTimers();
  // Takes the ±20% spread out of every wait.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  shown = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => shown);
  sent = [];
  stop = () => {};
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
    sent.push({ method: init.method!, etag: new Headers(init.headers).get('If-None-Match'), body: init.body as string, keepalive: init.keepalive });
    return answer(sent.length);
  });
});

afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function subscribe(take: (title: string) => boolean = () => true) {
  const titles: string[] = [];
  const errors: Error[] = [];
  stop = await subscribeToRoadmap(
    (data) => { titles.push(data.projects[0].title); return take(data.projects[0].title); },
    (err) => errors.push(err)
  );
  await vi.advanceTimersByTimeAsync(1);
  return { titles, errors };
}

describe('a save', () => {
  it.each([
    ['a project', () => updateProjectAtPath('p1', { title: 'x' })],
    ['several paths', () => batchUpdate({ 'projects/p1/title': 'x' })],
    ['the whole board', () => saveRoadmap({ projects: [], teamMembers: [], dependencies: [], leaveBlocks: [], periodMarkers: [] })],
  ])('of %s is not saved when a filter answered 200 with its own page', async (_, save) => {
    answer = blocked;
    await expect(save()).rejects.toThrow('200, and the answer was not the database');
    answer = () => Promise.resolve(new Response('{}'));
    await expect(save()).resolves.toBeUndefined();
  });

  // The proxy answers a write only once the database has stored it.
  it.each([
    ['the proxy answered 200', 200, { 'X-Db-Proxy': '1' }, 'saved'],
    ['a 200 came from something else', 200, {}, 'Request timed out after 12000ms'],
    ['the proxy answered 500', 500, { 'X-Db-Proxy': '1' }, 'Request timed out after 12000ms'],
  ])('whose answer stalls after its headers is saved only if %s', async (_, status, headers, outcome) => {
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => Promise.resolve(new Response(new ReadableStream({
      start(out) { init.signal!.addEventListener('abort', () => out.error(new DOMException('aborted', 'AbortError'))); },
    }), { status, headers })));
    const saved = updateProjectAtPath('p1', { title: 'x' }).then(() => 'saved', (err: Error) => err.message);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await saved).toBe(outcome);
  });

  it('outlives its tab, unless it is too big for the browser to allow that', async () => {
    answer = () => Promise.resolve(new Response('{}'));
    await updateProjectAtPath('p1', { title: 'x' });
    await updateProjectAtPath('p1', { title: 'x'.repeat(20_000) });
    expect(sent.map((s) => s.keepalive)).toEqual([true, false]);
  });
});

describe('the subscription', () => {
  it('comes back by itself after an outage of ten minutes, within 36 seconds', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    const { titles, errors } = await subscribe();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(errors.length).toBeGreaterThan(15);
    expect(titles).toEqual([]);
    answer = () => Promise.resolve(board('After'));
    await vi.advanceTimersByTimeAsync(36_000);
    expect(titles[0]).toBe('After');
  });

  it('retries after 1 s, doubling to 30 s, and polls every 5 s again once it is answered', async () => {
    const at: number[] = [];
    const from = Date.now();
    answer = () => { at.push(Date.now() - from); return Promise.reject(new TypeError('Failed to fetch')); };
    await subscribe();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(at.map((t, i) => (i ? Math.round((t - at[i - 1]) / 1000) : 0)).slice(1)).toEqual([1, 2, 4, 8, 16, 30, 30, 30]);
    answer = () => Promise.resolve(board('After'));
    await vi.advanceTimersByTimeAsync(30_000);
    const n = sent.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent.length - n).toBe(2);
  });

  it('reads again at once when the browser is back online, and when the tab is shown', async () => {
    answer = () => Promise.reject(new TypeError('Failed to fetch'));
    await subscribe();
    await vi.advanceTimersByTimeAsync(65_000);
    for (const back of [() => window.dispatchEvent(new Event('online')), () => document.dispatchEvent(new Event('visibilitychange'))]) {
      const n = sent.length;
      back();
      await vi.advanceTimersByTimeAsync(1);
      expect(sent.length).toBe(n + 1);
    }
  });

  it('polls once a minute while the tab is hidden', async () => {
    answer = () => Promise.resolve(board('Before'));
    await subscribe();
    shown = 'hidden';
    await vi.advanceTimersByTimeAsync(5_000);
    const n = sent.length;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(sent.length).toBe(n);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sent.length).toBe(n + 1);
  });

  it('counts a filter\'s page as a failed poll, not an empty board', async () => {
    answer = blocked;
    const { titles, errors } = await subscribe();
    expect(titles).toEqual([]);
    expect(errors[0].message).toContain('not the database');
  });

  it('gives up on a body that stalls, and polls again', async () => {
    const bodies = vi.fn();
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      bodies();
      return Promise.resolve(new Response(new ReadableStream({
        start(out) { init.signal!.addEventListener('abort', () => out.error(new DOMException('aborted', 'AbortError'))); },
      })));
    });
    const { errors } = await subscribe();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(errors[0].message).toContain('timed out');
    expect(bodies).toHaveBeenCalledTimes(2);
  });

  it('stays connected, polling every 5 s, while the board is unchanged', async () => {
    answer = (n) => Promise.resolve(n === 1 ? board('Same') : unchanged());
    const { titles, errors } = await subscribe();
    const states: boolean[] = [];
    await subscribeToConnectionState((up) => states.push(up));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(errors).toEqual([]);
    expect(states).toEqual([true]);
    expect(sent.map((s) => s.etag)).toEqual([null, 'Same', 'Same', 'Same', 'Same']);
    expect(titles).toEqual(['Same']);
  });

  it('fetches a snapshot the caller turned away again, in full, until it is taken', async () => {
    let take = false;
    answer = (n) => Promise.resolve(sent[n - 1].etag === 'Mate' ? unchanged() : board('Mate'));
    const { titles } = await subscribe(() => take);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(titles).toEqual(['Mate', 'Mate']);
    take = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(titles).toEqual(['Mate', 'Mate', 'Mate']);
    expect(sent.map((s) => s.etag)).toEqual([null, null, null, 'Mate']);
  });

  it('asks in full on forceReconnect, after the poll already out has answered', async () => {
    let land: (res: Response) => void = () => {};
    answer = (n) => (n === 2 ? new Promise((done) => { land = done; }) : Promise.resolve(board(`v${n}`)));
    const { titles } = await subscribe();
    await vi.advanceTimersByTimeAsync(5_000);
    void forceReconnect();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.length).toBe(2);
    land(board('v2'));
    await vi.advanceTimersByTimeAsync(5);
    expect(sent.map((s) => s.etag)).toEqual([null, 'v1', null]);
    expect(titles).toEqual(['v1', 'v2', 'v3']);
  });

  it('listens to nothing once it is stopped', async () => {
    answer = () => Promise.resolve(board('Before'));
    for (const [target, type] of [[window, 'online'], [document, 'visibilitychange']] as const) {
      const on = vi.spyOn(target as EventTarget, 'addEventListener');
      const off = vi.spyOn(target as EventTarget, 'removeEventListener');
      await subscribe();
      const heard = on.mock.calls.find(([name]) => name === type)![1];
      stop();
      expect(off.mock.calls.filter(([name, fn]) => name === type && fn === heard).length).toBe(1);
    }
  });

  it('asks nothing more once it is stopped', async () => {
    answer = () => Promise.resolve(board('Before'));
    await subscribe();
    stop();
    const n = sent.length;
    window.dispatchEvent(new Event('online'));
    void forceReconnect();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent.length).toBe(n);
  });
});

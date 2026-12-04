import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchWithTimeout, StalledBody, TimeoutError, sleep, jitter } from '../fetchWithTimeout';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('jitter', () => {
  it('stays within ±ratio of the base', () => {
    for (let i = 0; i < 200; i++) {
      const v = jitter(1000, 0.2);
      expect(v).toBeGreaterThanOrEqual(800);
      expect(v).toBeLessThanOrEqual(1200);
    }
  });

  it('is roughly centered on the base over many samples', () => {
    const samples = Array.from({ length: 2000 }, () => jitter(1000, 0.2));
    const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
    expect(Math.abs(avg - 1000)).toBeLessThan(40);
  });
});

describe('sleep', () => {
  it('resolves after the delay', async () => {
    vi.useFakeTimers();
    const p = sleep(500);
    let done = false;
    p.then(() => { done = true; });
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    await p;
    expect(done).toBe(true);
  });
});

describe('fetchWithTimeout', () => {
  it('returns the response when fetch resolves in time', async () => {
    const res = new Response('ok', { status: 200 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res));
    const out = await fetchWithTimeout('https://x/api', {}, 1000);
    expect(out.status).toBe(200);
  });

  it('passes an AbortSignal to fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('ok'));
    vi.stubGlobal('fetch', fetchMock);
    await fetchWithTimeout('https://x/api', { method: 'GET' }, 1000);
    const passedInit = fetchMock.mock.calls[0][1];
    expect(passedInit.signal).toBeInstanceOf(AbortSignal);
    expect(passedInit.method).toBe('GET');
  });

  it('normalizes an AbortError into a TimeoutError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('aborted', 'AbortError')));
    await expect(fetchWithTimeout('https://x/api', {}, 50)).rejects.toBeInstanceOf(TimeoutError);
  });

  it('rethrows non-abort errors unchanged', async () => {
    const netErr = new TypeError('network down');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(netErr));
    await expect(fetchWithTimeout('https://x/api', {}, 1000)).rejects.toBe(netErr);
  });

  describe('a body that stalls', () => {
    /** Sends each piece after its wait, then the end; the last wait may be Infinity. */
    const sending = (waits: number[]) => vi.fn((_url: string, init: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        async start(out) {
          init.signal!.addEventListener('abort', () => out.error(new DOMException('aborted', 'AbortError')));
          for (const [i, ms] of waits.entries()) {
            if (ms === Infinity) return;
            await sleep(ms);
            if (init.signal!.aborted) return;
            out.enqueue(new TextEncoder().encode(`${i}`));
          }
          out.close();
        },
      });
      return Promise.resolve(new Response(body, { status: 206, headers: { ETag: 'tag' } }));
    });

    it('is given up on after the timeout', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('fetch', sending([10, Infinity]));
      let end: unknown;
      fetchWithTimeout('https://x/api', {}, 1000).catch((err) => { end = err; });
      await vi.advanceTimersByTimeAsync(900);
      expect(end).toBeUndefined();
      await vi.advanceTimersByTimeAsync(200);
      expect(end).toBeInstanceOf(TimeoutError);
    });

    it('says what the headers were', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('fetch', sending([10, Infinity]));
      const end = fetchWithTimeout('https://x/api', {}, 1000).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(1100);
      const err = (await end) as StalledBody;
      expect(err).toBeInstanceOf(StalledBody);
      expect(err).toBeInstanceOf(TimeoutError);
      expect([err.response.status, err.response.headers.get('ETag')]).toEqual([206, 'tag']);
    });

    it('is not one that is only slow: each piece restarts the clock', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('fetch', sending([800, 800, 800]));
      const landed = fetchWithTimeout('https://x/api', {}, 1000);
      await vi.advanceTimersByTimeAsync(2500);
      const res = await landed;
      expect(await res.text()).toBe('012');
      expect([res.status, res.headers.get('ETag')]).toEqual([206, 'tag']);
    });

    it('leaves no timer running once it has landed', async () => {
      vi.useFakeTimers();
      vi.stubGlobal('fetch', sending([1]));
      const landed = fetchWithTimeout('https://x/api', {}, 1000);
      await vi.advanceTimersByTimeAsync(5);
      await landed;
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it.each([204, 304])('passes on a %i, which Chrome gives an empty body', async (status) => {
    const res = new Response(null, { status, headers: { ETag: 'tag' } });
    Object.defineProperty(res, 'body', { value: new ReadableStream({ start: (out) => out.close() }) });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(res));
    const out = await fetchWithTimeout('https://x/api', {}, 1000);
    expect([out.status, out.headers.get('ETag')]).toEqual([status, 'tag']);
  });
});

// Runs the real public/sw-register.js in a simulated page and counts reloads. The
// roadmap relocks on a reload, so a file that fails after the page is up may only
// cost one when the server has a newer build than the tab.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { describe, it, expect } from 'vitest';

const SOURCE = readFileSync(resolve(process.cwd(), 'public/sw-register.js'), 'utf8');
const html = (entry: string) => `<!doctype html><script type="module" crossorigin src="/assets/${entry}.js"></script>`;

type Live = { status?: number; body?: string; fails?: boolean };

function page(live: Live, store: Record<string, string> = {}) {
  let reloads = 0;
  let checks = 0;
  const on: Record<string, (e: unknown) => void> = {};
  const swOn: Record<string, (e: unknown) => void> = {};
  const reg = { update: async () => {}, waiting: null, addEventListener: () => {} };
  const dataset: Record<string, string> = {};
  const sandbox = {
    window: { addEventListener: (t: string, f: (e: unknown) => void) => { on[t] = f; } } as Record<string, unknown>,
    navigator: {
      serviceWorker: {
        register: async () => reg,
        controller: {},
        getRegistrations: async () => [],
        addEventListener: (t: string, f: (e: unknown) => void) => { swOn[t] = f; },
      },
    },
    location: { hostname: 'roadmap.example', reload: () => { reloads++; } },
    document: { documentElement: { dataset }, querySelector: () => ({ getAttribute: () => '/assets/index-A.js' }) },
    sessionStorage: {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => { store[k] = v; },
      removeItem: (k: string) => { delete store[k]; },
    },
    caches: { keys: async () => [], delete: async () => true },
    fetch: async () => {
      checks++;
      if (live.fails) throw new Error('network down');
      const status = live.status ?? 200;
      return { ok: status < 400, text: async () => live.body ?? html('index-A') };
    },
    console: { warn: () => {} },
  };
  vm.runInNewContext(SOURCE, sandbox);
  const settle = () => new Promise((r) => setTimeout(r, 5));
  return {
    load: () => on.load({}),
    fail: async (tagName: string) => { on.error({ target: { tagName } }); await settle(); },
    message: async (type: string) => { swOn.message({ data: { type } }); await settle(); },
    unlock: () => { dataset.unlocked = 'true'; },
    lock: () => { dataset.unlocked = 'false'; on['roadmap-locked']({}); },
    deploy: () => swOn.controllerchange({}),
    reloads: () => reloads,
    checks: () => checks,
  };
}

describe('sw-register: a file that fails after the page is up', () => {
  it.each(['SCRIPT', 'LINK'])('a blocked %s does not reload when the tab is on the live build', async (tag) => {
    const p = page({});
    p.load();
    await p.fail(tag);
    expect(p.checks()).toBe(1);
    expect(p.reloads()).toBe(0);
  });

  it('reloads onto a newer build', async () => {
    const p = page({ body: html('index-B') });
    p.load();
    await p.fail('LINK');
    expect(p.reloads()).toBe(1);
  });

  it('does not reload when the page itself is blocked or unreachable', async () => {
    for (const live of [{ status: 403, body: html('index-B') }, { body: '<h1>Blocked</h1>' }, { fails: true }]) {
      const p = page(live);
      p.load();
      await p.fail('LINK');
      expect(p.checks()).toBe(1);
      expect(p.reloads()).toBe(0);
    }
  });

  it('reloads once when the newer build fails two files', async () => {
    const p = page({ body: html('index-B') });
    p.load();
    await Promise.all([p.fail('LINK'), p.fail('SCRIPT')]);
    expect(p.reloads()).toBe(1);
  });

  it('holds a 404 message from the service worker to the same rule', async () => {
    const same = page({});
    same.load();
    await same.message('CACHE_BUSTED');
    expect(same.reloads()).toBe(0);
    const old = page({ body: html('index-B') });
    old.load();
    await old.message('CACHE_BUSTED');
    expect(old.reloads()).toBe(1);
    const other = page({ body: html('index-B') });
    other.load();
    await other.message('OTHER');
    expect(other.reloads()).toBe(0);
  });

  it('ignores an image that fails', async () => {
    const p = page({ body: html('index-B') });
    p.load();
    await p.fail('IMG');
    expect(p.reloads()).toBe(0);
  });
});

describe('sw-register: a file that fails while the page is loading', () => {
  it('reloads without asking, up to twice in a row', async () => {
    const store: Record<string, string> = {};
    const counts = [];
    for (let i = 0; i < 3; i++) {
      const p = page({}, store);
      await p.fail('SCRIPT');
      expect(p.checks()).toBe(0);
      counts.push(p.reloads());
    }
    expect(counts).toEqual([1, 1, 0]);
  });
});

describe('sw-register: a new build taking over', () => {
  it('reloads a locked page at once', () => {
    const p = page({});
    p.deploy();
    expect(p.reloads()).toBe(1);
  });

  it('waits on an unlocked page until it is locked, then reloads once', () => {
    const p = page({});
    p.unlock();
    p.deploy();
    p.deploy();
    expect(p.reloads()).toBe(0);
    p.lock();
    expect(p.reloads()).toBe(1);
    p.lock();
    expect(p.reloads()).toBe(1);
  });

  it('does not reload a page that is locked with no new build waiting', () => {
    const p = page({});
    p.unlock();
    p.lock();
    expect(p.reloads()).toBe(0);
  });
});

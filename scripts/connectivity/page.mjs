// The built app in a real browser behind one front door, with a fault put in its way.
// Each case returns what it saw and `ok`. See README.md for the runs.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { ROOT, TMP, backend, browser as launch, finish, sleep } from './setup.mjs';

const { db, proxy } = await backend(9124);
const dist = join(TMP, 'dist');
execFileSync('npx', ['vite', 'build', '--outDir', dist, '--logLevel', 'error'], { cwd: ROOT, stdio: 'inherit' });
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const BLOCKED = '<h1>Blocked by web filter</h1>';
const browser = await launch();

const project = (title) => ({ id: 'p1', title, owner: 'Ann', startDate: '2026-11-20', endDate: '2026-12-20', statusColor: '#888', milestones: {} });
const seed = (title = 'Probe') => db.put('roadmap', { projects: { p1: project(title) }, teamMembers: { m1: { id: 'm1', name: 'Ann', jobTitle: 'x', order: 0 } } });
const startOf = async () => (await db.get('roadmap/projects/p1')).startDate;

/**
 * A front door. `block(path)` and `api(method, path, body)` name the fault now: a
 * status for a filter's page, or hang, reset, late 403 (one after 1.5 s), filter
 * stall (a filter's 200 headers and no body), or proxy stall (the proxy's answer,
 * the write made, with its body held back). `got` lists the proxy's answers.
 */
async function serve() {
  const st = { block: () => null, api: () => null, swTag: '', log: [], got: [] };
  const server = createServer(async (q, r) => {
    const path = new URL(q.url, 'http://x').pathname;
    let body = '';
    for await (const piece of q) body += piece;
    let fault = path.startsWith('/api/') ? st.api(q.method, path, body) : st.block(path);
    if (path.startsWith('/api/')) st.log.push(`${q.method} ${path} ${fault ?? ''}`);
    if (fault === 'hang') return;
    if (fault === 'reset') { q.socket.destroy(); return; }
    if (fault === 'late 403') { await sleep(1500); fault = '403'; }
    if (fault === 'filter stall') { r.writeHead(200, { 'content-type': 'text/html' }); r.flushHeaders(); return; }
    if (fault && fault !== 'proxy stall') { r.writeHead(Number(fault), { 'content-type': 'text/html' }); r.end(BLOCKED); return; }
    if (path.startsWith('/api/')) {
      const a = await proxy(q.method, path.replace('/api/db/', ''), q.headers, body);
      st.got.push(`${q.method} ${a.status}`);
      if (q.headers.accept?.includes('event-stream')) {
        r.writeHead(a.status, { 'content-type': 'text/event-stream' });
        const reader = a.body.getReader();
        r.on('close', () => reader.cancel().catch((err) => console.error('stream close', err.message)));
        for (let part; !(part = await reader.read()).done;) r.write(part.value);
        r.end();
        return;
      }
      r.writeHead(a.status, Object.fromEntries(a.headers));
      if (fault === 'proxy stall') { r.flushHeaders(); return; }
      r.end([204, 304].includes(a.status) ? undefined : await a.text());
      return;
    }
    const file = join(dist, path === '/' ? 'index.html' : path);
    if (!existsSync(file)) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    r.end(path === '/sw.js' ? readFileSync(file, 'utf8') + st.swTag : readFileSync(file));
  });
  await new Promise((up) => server.listen(0, '127.0.0.1', up));
  // A name, as a service worker is not registered on an address or plain localhost here.
  st.url = `http://roadmap.localhost:${server.address().port}`;
  st.close = () => { server.closeAllConnections(); server.close(); };
  return st;
}

async function open(st) {
  const ctx = await browser.newContext();
  await ctx.route((u) => u.hostname !== 'roadmap.localhost', (r) => r.abort());
  const page = await ctx.newPage();
  page.loads = 0;
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) page.loads++; });
  // Twice, so that the service worker is in charge of the second.
  for (let i = 0; i < 2; i++) { await page.goto(st.url, { waitUntil: 'load' }); await sleep(2500); }
  return page;
}
async function unlock(page) {
  await page.locator('button[aria-label*="nlock" i], button[title*="nlock" i]').first().click({ timeout: 5000 });
  await sleep(600);
  await page.keyboard.type('0002', { delay: 60 });
  await sleep(1500);
}
async function word(page, text) {
  await page.keyboard.press('Control+k');
  await sleep(300);
  await page.keyboard.type(text, { delay: 40 });
  await sleep(3500);
}
async function lobby() {
  const st = await serve(), page = await open(st);
  await unlock(page);
  await word(page, 'slugs');
  await page.getByText('Online', { exact: true }).last().click({ timeout: 4000 });
  await sleep(400);
  await page.getByRole('button', { name: 'Make or join a room' }).click({ timeout: 4000 });
  await sleep(1200);
  return { st, page, create: page.getByRole('button', { name: 'Create a room' }) };
}
/** An unlocked page with the one project selected, ready for `]` to move its dates. */
async function editing(title) {
  await seed(title);
  const st = await serve(), page = await open(st);
  await unlock(page);
  await page.locator('[aria-label^="Project: "]').first().click();
  await sleep(400);
  return { st, page };
}
const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const isLocked = (page) => page.evaluate(() => !!document.querySelector('button[aria-label^="Unlock" i], button[title^="Unlock" i]'));
const label = (page) => page.locator('[aria-label^="Project: "]').first().getAttribute('aria-label');
const checkForBuild = (page) => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
const writes = (st) => st.log.filter((l) => /^(PATCH|PUT) /.test(l)).length;
const PLAIN = 'Cannot reach the room. Check the connection and try again.';
const UNDONE = 'That change could not be saved, so it was undone.';

async function gameBlocked(file, fault) {
  const st = await serve(), page = await open(st);
  await unlock(page);
  // The service worker would answer a file it already holds.
  st.block = (p) => (file.test(p) ? fault : null);
  await word(page, 'slugs');
  const first = await text(page);
  const loads = page.loads;
  st.block = () => null;
  const told = first.includes('Slugs could not be loaded');
  if (told) await page.getByRole('button', { name: 'Close Slugs' }).click();
  await word(page, 'slugs');
  const opened = await page.getByText('Online', { exact: true }).count() > 0;
  // A sheet that failed can still be listed, with no rules in it.
  const rules = await page.evaluate(() => [...document.styleSheets].filter((s) => s.href?.includes('SlugsGame')).map((s) => s.cssRules.length));
  return { ok: told && opened && rules.some((n) => n > 0) && page.loads === loads && !(await isLocked(page)), told, opened, rules, reloads: page.loads - loads };
}

const CASES = {
  async 'deploy while unlocked: the page is left alone until it is locked'() {
    const st = await serve(), page = await open(st);
    await unlock(page);
    const n = page.loads;
    await checkForBuild(page);
    await sleep(3000);
    const noDeploy = page.loads - n;
    st.swTag = '\n// build 2';
    await checkForBuild(page);
    await sleep(3500);
    const unlocked = page.loads - n, lockedByIt = await isLocked(page);
    await page.locator('button[aria-label*="lock" i], button[title*="lock" i]').first().click();
    await sleep(3000);
    return { ok: noDeploy === 0 && unlocked === 0 && !lockedByIt && page.loads - n === 1, noDeploy, unlocked, lockedByIt, afterLock: page.loads - n };
  },
  async 'deploy while locked: the page takes it at once'() {
    const st = await serve(), page = await open(st), n = page.loads;
    st.swTag = '\n// build 2';
    await checkForBuild(page);
    await sleep(3500);
    return { ok: page.loads - n === 1, reloads: page.loads - n };
  },
  'game script blocked by a 403, then not': () => gameBlocked(/SlugsGame-.*js$/, '403'),
  'game script blocked by a 200 page, then not': () => gameBlocked(/SlugsGame-.*js$/, '200'),
  'game script reset, then not': () => gameBlocked(/SlugsGame-.*js$/, 'reset'),
  'game styles blocked by a 403, then not': () => gameBlocked(/SlugsGame-.*css$/, '403'),
  async 'game still downloading: it says so and can be closed'() {
    const st = await serve(), page = await open(st);
    await unlock(page);
    st.block = (p) => (/SlugsGame-.*js$/.test(p) ? 'hang' : null);
    await word(page, 'slugs');
    const says = (await text(page)).includes('Loading Slugs');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    await sleep(500);
    const after = (await text(page)).includes('Loading Slugs');
    return { ok: says && !after, says, after };
  },
  async 'block page on / is not kept as the offline copy'() {
    const st = await serve(), page = await open(st);
    const seen = [];
    for (const code of ['403', '200']) {
      st.block = (p) => (p === '/' ? code : null);
      await page.goto(st.url);
      await sleep(1000);
      const blocked = (await text(page)).includes('Blocked');
      // The door shut, not setOffline, which WebKit's service worker does not honour.
      st.block = () => 'reset';
      await page.reload();
      await sleep(2000);
      const root = await page.evaluate(() => !!document.getElementById('root'));
      seen.push({ code, blocked, root });
      st.block = () => null;
    }
    return { ok: seen.every((s) => s.blocked && s.root), seen };
  },
  async 'room: the write that makes it fails, and Create works again'() {
    const { st, page, create } = await lobby();
    let puts = 0;
    st.api = (m) => (m === 'PUT' && ++puts === 1 ? '502' : null);
    await create.click();
    await sleep(4000);
    const said = await page.locator('[role=alert]').allInnerTexts();
    await create.click();
    await sleep(4000);
    const t = await text(page);
    return { ok: said.join() === PLAIN && !(await create.count()) && !/Moving the room/.test(t), said, tail: t.slice(-200) };
  },
  async 'room: it is never left asking to be moved'() {
    const { st, page, create } = await lobby();
    let puts = 0;
    st.api = (m, p) => (m === 'PUT' && /\/m$/.test(p) && ++puts <= 2 ? '502' : null);
    await create.click();
    await sleep(6000);
    const t = await text(page);
    return { ok: !/Moving the room/.test(t) && /Start/.test(t), puts, tail: t.slice(-200) };
  },
  async 'room: made, then unreadable, then readable'() {
    const { st, page, create } = await lobby();
    let made = false;
    st.api = (m, p) => {
      if (m === 'PUT' && /\/slugs\/[A-Z0-9]{4}$/.test(p)) { made = true; return null; }
      return made && /slugs/.test(p) ? '403' : null;
    };
    await create.click();
    await sleep(9000);
    const says = (await text(page)).includes('Cannot reach the room. Retrying.');
    const leave = await page.getByRole('button', { name: 'Leave room' }).count();
    st.api = () => null;
    await sleep(8000);
    const opened = await page.getByRole('button', { name: /^Start/ }).count();
    return { ok: made && says && leave === 1 && opened > 0, made, says, leave, opened };
  },
  async 'room: every request answered by a 200 block page'() {
    const { st, page, create } = await lobby();
    st.api = () => '200';
    await create.click();
    await sleep(9000);
    const said = await page.locator('[role=alert]').allInnerTexts();
    return { ok: said.join() === PLAIN && await create.isEnabled(), said };
  },
  async 'room: every write hanging'() {
    const { st, page, create } = await lobby();
    st.api = (m) => (m === 'PUT' ? 'hang' : null);
    const from = Date.now();
    await create.click();
    await sleep(3000);
    const slow = (await text(page)).includes('Still connecting.');
    while (!(await page.locator('[role=alert]').count()) && Date.now() - from < 30_000) await sleep(200);
    const said = await page.locator('[role=alert]').allInnerTexts();
    return { ok: slow && said.join() === PLAIN, slow, toldAfterMs: Date.now() - from, said };
  },
  async 'Ctrl+K does not open search over a game'() {
    const st = await serve(), page = await open(st);
    await unlock(page);
    await page.keyboard.press('Control+k');
    await sleep(300);
    const control = await page.evaluate(() => document.activeElement.tagName);
    await page.keyboard.press('Escape');
    await sleep(300);
    await word(page, 'slugs');
    await page.keyboard.press('Control+k');
    await sleep(500);
    const over = await page.evaluate(() => document.activeElement.tagName);
    return { ok: control === 'INPUT' && over !== 'INPUT', control, over };
  },
  async 'tab closed or left inside the 400 ms before a save goes'() {
    const seen = {};
    for (const [how, leave] of [['close', (p) => p.close()], ['navigate', (p) => p.goto('about:blank')]]) {
      const { st, page } = await editing();
      await page.keyboard.press(']');
      await sleep(100);
      const early = writes(st);
      await leave(page);
      await sleep(2500);
      seen[how] = { early, start: await startOf() };
      st.close();
    }
    return { ok: Object.values(seen).every((s) => s.early === 0 && s.start !== '2026-11-20'), seen };
  },
  async 'roadmap save answered by a 403, a 401 or a 200 block page'() {
    const seen = {};
    for (const code of ['403', '401', '200']) {
      const { st, page } = await editing();
      const before = await label(page);
      st.api = (m) => (['PATCH', 'PUT'].includes(m) ? code : null);
      await page.keyboard.press(']');
      let told = false;
      for (let i = 0; i < 60 && !told; i++) { await sleep(150); told = (await text(page)).includes(UNDONE); }
      await sleep(300);
      seen[code] = { told, blocked: writes(st), server: await startOf(), undone: (await label(page)) === before };
      st.close();
    }
    return { ok: Object.values(seen).every((s) => s.told && s.blocked > 0 && s.undone && s.server === '2026-11-20'), seen };
  },
  async 'quiet board: the page says it is connected'() {
    await seed('Quiet');
    const st = await serve(), page = await open(st);
    const from = st.got.length;
    await sleep(21_000);
    const polls = st.got.slice(from).filter((g) => g.startsWith('GET'));
    const offline = (await text(page)).includes('Cannot reach the server');
    // At 5 s apart, 4 or 5; failed polls are asked again sooner.
    return { ok: !offline && polls.length >= 3 && polls.length <= 5 && polls.every((g) => g === 'GET 304'), offline, polls };
  },
  async 'roadmap save whose answer stalls after its headers'() {
    const seen = {};
    for (const how of ['proxy stall', 'filter stall']) {
      const { st, page } = await editing();
      const before = await label(page);
      st.api = (m) => (m === 'PATCH' ? how : null);
      await page.keyboard.press(']');
      // Past the 12 s a body is waited for, and, behind a filter, its three retries.
      let told = false;
      for (const from = Date.now(); !told && Date.now() - from < (how === 'proxy stall' ? 16_000 : 70_000);) {
        await sleep(500);
        told = (await text(page)).includes(UNDONE);
      }
      seen[how] = { told, server: await startOf(), kept: (await label(page)) !== before, writes: writes(st) };
      st.close();
    }
    const kept = seen['proxy stall'], undone = seen['filter stall'];
    return {
      ok: !kept.told && kept.kept && kept.server !== '2026-11-20' && kept.writes === 1 && undone.told && !undone.kept && undone.server === '2026-11-20',
      seen,
    };
  },
  async 'two saves that fail in a row leave the dates the server has'() {
    const { st, page } = await editing();
    const before = await label(page);
    st.api = (m) => (m === 'PATCH' ? 'late 403' : null);
    await page.keyboard.press(']');
    // The second edit starts while the first is still being sent.
    await sleep(800);
    await page.keyboard.press(']');
    await sleep(4500);
    const after = await label(page);
    return { ok: after === before && writes(st) === 2 && (await startOf()) === '2026-11-20', before, after, writes: writes(st) };
  },
  async 'roadmap comes back after an outage by itself'() {
    const seen = [];
    for (const secs of [0, 20, 75]) {
      await seed('Before');
      const st = await serve(), page = await open(st);
      const had = (await text(page)).includes('Before');
      st.api = () => (secs ? '502' : null);
      await sleep(secs * 1000);
      await seed('Afterwards');
      st.api = () => null;
      const from = Date.now();
      let back = null;
      while (back === null && Date.now() - from < 75_000) {
        if ((await text(page)).includes('Afterwards')) back = Date.now() - from;
        else await sleep(250);
      }
      seen.push({ secs, had, back });
      st.close();
    }
    return { ok: seen.every((s) => s.had && s.back !== null && s.back < 37_000), seen };
  },
  async 'a teammate\'s change arrives though my save is failing'() {
    const seen = [];
    for (const fail of [false, true]) {
      const { st, page } = await editing('Before');
      st.api = (m) => (m === 'PATCH' && fail ? 'hang' : null);
      await page.keyboard.press(']');
      await sleep(600);
      await db.put('roadmap/projects/p1/title', 'Matechange');
      const from = Date.now();
      let shown = null;
      while (shown === null && Date.now() - from < 90_000) {
        if ((await label(page)).includes('Matechange')) shown = Date.now() - from;
        else await sleep(500);
      }
      seen.push({ fail, shown });
      st.close();
    }
    return { ok: seen.every((s) => s.shown !== null), seen };
  },
};

const pick = new RegExp(process.argv[2] ?? '.');
let count = 0, failed = 0;
for (const [name, test] of Object.entries(CASES)) {
  if (!pick.test(name)) continue;
  count++;
  let seen;
  try { seen = await test(); } catch (err) { seen = { ok: false, rig: err.message.slice(0, 300) }; }
  if (!seen.ok) failed++;
  console.log(`${seen.ok ? 'ok  ' : 'FAIL'} ${name} ${JSON.stringify(seen)}`);
  for (const ctx of browser.contexts()) await ctx.close();
}
await browser.close();
finish(count, failed);

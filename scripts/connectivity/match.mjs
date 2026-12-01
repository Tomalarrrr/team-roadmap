// Two players in a real match, one behind a fault. See README.md for the runs.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createSecureServer } from 'node:http2';
import { join } from 'node:path';
import { TMP, backend, browser as launch, finish, sleep } from './setup.mjs';

const here = new URL('.', import.meta.url).pathname;
const { proxy } = await backend(9123);
// Browsers speak HTTP/2 only over TLS, and the live site is HTTP/2.
const KEY = join(TMP, 'k.pem'), CERT = join(TMP, 'c.pem');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', KEY, '-out', CERT, '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
async function bundle(directPort) {
  const out = await build({ entryPoints: [here + 'client.js'], bundle: true, format: 'iife', write: false, logLevel: 'error',
    define: { __SLUGS_RULES__: '1', 'import.meta.env': JSON.stringify({ PROD: true, VITE_FIREBASE_DATABASE_URL: `https://localhost:${directPort}` }) } });
  return out.outputFiles[0].text;
}
// One front door per client; `f.api(kind)` and `f.direct(kind)` name the fault now, kind = get | put | stream.
async function door(f, direct) {
  let code = '';
  const s = createSecureServer({ key: readFileSync(KEY), cert: readFileSync(CERT), allowHTTP1: true });
  s.on('sessionError', () => {}); s.on('error', () => {});
  const cache = new Map();
  s.on('request', async (q, r) => {
    q.on('error', () => {}); r.on('error', () => {}); r.stream?.on('error', () => {});
    const u = new URL(q.url, 'https://localhost');
    if (!direct && !u.pathname.startsWith('/api/db')) { r.setHeader('content-type', u.pathname === '/c.js' ? 'text/javascript' : 'text/html'); return r.end(u.pathname === '/c.js' ? code : '<!doctype html><script src=/c.js></script>'); }
    const cors = direct ? { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'ETag' } : {};
    if (q.method === 'OPTIONS') { r.writeHead(200, cors); return r.end(); }
    let body = ''; for await (const c of q) body += c;
    const stream = (q.headers.accept ?? '').includes('event-stream');
    const kind = stream ? 'stream' : q.method === 'GET' ? 'get' : 'put';
    let mode = f.mode(kind, direct);
    if (mode) f.hits++;
    const dead = () => { try { r.stream ? r.stream.close(2) : q.socket.destroy(); } catch {} };
    if (mode === 'hang') return; 
    if (mode === 'reset') return dead();
    if (/^\d/.test(mode ?? '')) { r.writeHead(+mode, { 'content-type': 'text/html', ...cors }); return r.end('<html><h1>Blocked by web filter</h1></html>'); }
    if (mode === 'redirect') { r.writeHead(302, { location: 'https://localhost:1/blocked' }); return r.end(); }
    if (mode === 'slow') await sleep(3000);
    if (mode === 'bodystall') { r.writeHead(200, { 'content-type': 'application/json', ...cors }); r.write(' '); return; }
    const key = u.pathname;
    if (mode === 'stale' && cache.has(key)) { const [st, h, b] = cache.get(key); r.writeHead(st, h); return r.end(b); }
    try {
      const path = direct ? u.pathname.slice(1).replace(/\.json$/, '') : u.pathname.replace(/^\/api\/db\//, '');
      const a = await proxy(q.method, path, q.headers, body);
      if (mode === 'lostreply') return dead();
      const head = { 'content-type': a.headers.get('content-type') ?? 'application/json', ...cors };
      if (a.headers.get('etag')) head.etag = a.headers.get('etag');
      if (!stream) { const t = await a.text(); if (kind === 'get') cache.set(key, [a.status, head, t]); r.writeHead(a.status, head); return r.end(t); }
      r.writeHead(a.status, head); const rd = a.body.getReader(); let held = [];
      r.on('close', () => rd.cancel().catch(() => {}));
      for (;;) {
        const { done, value } = await rd.read(); if (done) break;
        const m = f.mode('stream', direct);
        if (m === 'reset' || /^\d/.test(m ?? '')) { dead(); break; }
        held.push(value); if (m) { f.hits++; continue; }
        for (const v of held.splice(0)) r.write(v);
      }
      r.end();
    } catch { dead(); }
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { port: s.address().port, setCode: (c) => (code = c) };
}
const faulty = () => ({ hits: 0, rule: null, mode(k, d) { return this.rule ? this.rule(k, d) : null; } });
const A = (m) => (k, d) => (d ? 'reset' : m);          // work network: direct blocked all match
const only = (kind, m) => (k, d) => (d ? 'reset' : k === kind ? m : null);
const openD = (m) => (k, d) => (d ? null : m);         // home network: direct lane usable
const CASES = {
  control: null,
  'hang': A('hang'), 'reset': A('reset'), '403': A('403'), '401': A('401'), '407': A('407'), '502': A('502'), '429': A('429'),
  '200-html everything': A('200'), '200-html writes only': only('put', '200'), '200-html reads only': (k, d) => (d ? 'reset' : k === 'put' ? null : '200'),
  'body stalls, reads': (k, d) => (d ? 'reset' : k === 'get' ? 'bodystall' : k === 'stream' ? 'reset' : null),
  'body stalls, writes': only('put', 'bodystall'), 'redirect': A('redirect'), 'slow 3s': A('slow'),
  'write lands, reply lost': only('put', 'lostreply'), 'stale reads, no stream': (k, d) => (d ? 'reset' : k === 'get' ? 'stale' : k === 'stream' ? 'reset' : null),
  'stream blocked': only('stream', 'hang'), 'writes hang': only('put', 'hang'),
  '30% reset': (k, d) => (d ? 'reset' : Math.random() < .3 ? 'reset' : null), 'flap 1s': (k, d) => (d ? 'reset' : Date.now() % 2000 < 1000 ? 'hang' : null), 'flap 4s': (k, d) => (d ? 'reset' : Date.now() % 8000 < 4000 ? 'hang' : null),
  'hang, direct open': openD('hang'), '401, direct open': openD('401'), '403, direct open': openD('403'), '200-html writes, direct open': (k, d) => (!d && k === 'put' ? '200' : null), 'body stalls all, direct open': (k, d) => (d ? null : k === 'stream' ? 'reset' : 'bodystall'),
  'offline': 'offline',
};
const FAULT = +(process.env.FAULT ?? 15000), AFTER = +(process.env.AFTER ?? 20000);
const browser = await launch(['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']);
async function run(name, rule, on) {
  const cl = [];
  for (const id of ['A', 'B']) {
    const f = faulty(); const main = await door(f, false), dir = await door(f, true);
    main.setCode(await bundle(dir.port));
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true }); const page = await ctx.newPage();
    const warns = {}; page.on('console', (m) => { const t = m.text().replace(/\d+/g, '#').slice(0, 110); warns[t] = (warns[t] ?? 0) + 1; });
    page.on('pageerror', (e) => { warns['PAGEERROR ' + e.message] = 1; });
    await page.goto(`https://localhost:${main.port}/`); await page.waitForFunction('window.ready');
    cl.push({ id, f, ctx, page, warns });
  }
  const [a, b] = cl;
  const base = (k, d) => (d ? 'reset' : null); // direct blocked for the whole match unless the case opens it
  if (!/direct open/.test(name)) for (const c of cl) c.f.rule = base;
  const code = await a.page.evaluate(() => api.createRoom('sA', 'Ann', stamped('')));
  await b.page.evaluate(async (c) => { await api.joinRoom(c, 'sB', 'Bob'); await api.setReady(c, 'sB', true); }, code);
  await a.page.evaluate((c) => api.startMatch(c, 'sA', 4242), code);
  for (const c of cl) await c.page.evaluate(async ([k, s, salt]) => play(k, s, (await api.getRoom(k)).m, salt), [code, 's' + c.id, c.id === 'A' ? 11 : 99]);
  const now = (c) => c.page.evaluate('window.now');
  let act = null;
  for (let i = 0; i < 120 && !act; i++) { await sleep(250); const n = await now(a); if (n && n.tick > 150 && n.phase === 'turn') act = n.mine.includes(n.team) ? a : b; }
  if (!act) { const out = { name, on, bad: ['never reached a turn'], now: await now(a), nb: await now(b) }; for (const c of cl) await c.ctx.close(); return out; }
  await sleep(1500);
  const victim = on === 'active' ? act : act === a ? b : a;
  const before = await now(victim);
  const was = victim.f.rule; victim.f.hits = 0; const t0 = Date.now();
  if (rule === 'offline') await victim.ctx.setOffline(true); else if (rule) victim.f.rule = rule;
  const trace = []; let maxPing = 0;
  while (Date.now() - t0 < FAULT) { await sleep(250); const s = [await now(victim), await now(victim === a ? b : a)]; trace.push(s); }
  const mid = trace.at(-1);
  if (rule === 'offline') await victim.ctx.setOffline(false); else victim.f.rule = was;
  const t1 = Date.now(); const ref = mid[1].tick; let rec = null;
  while (Date.now() - t1 < AFTER) { await sleep(250); const s = [await now(victim), await now(victim === a ? b : a)]; trace.push(s);
    if (rec === null && s[0].tick > mid[0].tick + 25 && s[1].tick > Math.max(ref, mid[0].tick) + 25 && Math.abs(s[0].tick - s[1].tick) < 150 && !s[0].paused) rec = Date.now() - t1; }
  // stop pressing, let the last inputs through, then compare
  await sleep(1500);
  const seen = []; for (const c of cl) seen.push(await c.page.evaluate('window.seen'));
  let same = 0, diff = 0, firstDiff = null; for (const t in seen[0].hashes) if (t in seen[1].hashes) { if (seen[0].hashes[t] === seen[1].hashes[t]) same++; else { diff++; firstDiff ??= +t; } }
  let stall = 0, cur = 0; for (let i = 1; i < trace.length; i++) { cur = trace[i][1].tick === trace[i - 1][1].tick ? cur + 250 : 0; stall = Math.max(stall, cur); }
  const uniq = (xs) => [...new Set(xs)].filter(Boolean).join(' ');
  const end = trace.at(-1);
  const out = { name, on, hits: victim.f.hits, ranDuringFault: mid[0].tick - before.tick, recoverMs: rec, same, diff, firstDiff, reruns: seen.map((s) => s.reruns), otherFrozenMs: stall, paused: uniq(trace.map((s) => s[0].paused)), otherSaw: uniq(trace.map((s) => s[1].others)), link: uniq(trace.map((s) => s[0].link)), endTicks: end.map((s) => s.tick), result: end[0].result ?? end[1].result, errs: seen.map((s) => s.err).filter(Boolean), warns: Object.entries(victim.warns).sort((x, y) => y[1] - x[1]).slice(0, 4) };
  out.bad = []; if (diff) out.bad.push('DESYNC'); if (!same) out.bad.push('NO COMPARISON'); if (rec === null) out.bad.push('NO RECOVERY'); if (out.errs.length) out.bad.push('EXCEPTION'); if (out.result) out.bad.push('RESULT'); if (rule && !out.hits && rule !== 'offline') out.bad.push('FAULT NEVER HIT');
  for (const c of cl) await c.ctx.close(); return out;
}
const pick = process.argv[2] ? new RegExp(process.argv[2]) : /./;
const jobs = []; for (const [n, r] of Object.entries(CASES)) if (pick.test(n)) for (const on of ['active', 'waiting']) jobs.push([n, r, on]);
const all = []; const PAR = +(process.env.PAR ?? 3);
await Promise.all(Array.from({ length: PAR }, async () => { for (let j; (j = jobs.shift()); ) { let o; try { o = await run(...j); } catch (e) { o = { name: j[0], on: j[2], bad: ['RIG ' + e.message.slice(0, 200)] }; } all.push(o); console.log(`${(o.bad.join('+') || 'ok').padEnd(14)} | ${o.name} | ${o.on} | hits ${o.hits} ran ${o.ranDuringFault} rec ${o.recoverMs} same ${o.same} diff ${o.diff}@${o.firstDiff} reruns ${o.reruns} otherFrozen ${o.otherFrozenMs} paused[${o.paused}] saw[${o.otherSaw}] link[${o.link}] ticks ${o.endTicks}`); } }));
await browser.close();
finish(all.length, all.filter((o) => o.bad.length).length);

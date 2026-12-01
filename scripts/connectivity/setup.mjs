// What both rigs stand on: a browser, a local database under this repo's rules,
// and the real api/proxy.ts in front of it. Nothing reaches the live site.
import { build } from 'esbuild';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const ROOT = new URL('../..', import.meta.url).pathname;
export const TMP = mkdtempSync(join(tmpdir(), 'connectivity-'));
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const need = (name) => {
  if (!process.env[name]) throw new Error(`Set ${name}: see scripts/connectivity/README.md`);
  return process.env[name];
};

/** The database on `port`, and the proxy's handler talking to it. */
export async function backend(port) {
  const java = spawn(process.env.JAVA ?? 'java', ['-jar', need('EMULATOR_JAR'), '--host', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' });
  process.on('exit', () => java.kill());
  const url = (path) => `http://127.0.0.1:${port}/${path}.json?ns=t`;
  const net = globalThis.fetch;
  const owner = (path, method, value) => net(url(path), { method, headers: { Authorization: 'Bearer owner' }, body: JSON.stringify(value) });
  const db = {
    get: async (path) => (await net(url(path))).json(),
    put: (path, value) => owner(path, 'PUT', value),
  };
  for (let up = false, i = 0; !up; i++) {
    if (i === 60) throw new Error('The database emulator did not start');
    up = await db.get('').then(() => true, () => false);
    if (!up) await sleep(500);
  }
  const rules = await net(url('.settings/rules'), { method: 'PUT', headers: { Authorization: 'Bearer owner' }, body: readFileSync(`${ROOT}database.rules.json`) });
  if (!rules.ok) throw new Error(`The rules were not taken: ${rules.status}`);
  // Positive control: with no rules in force every write would pass.
  const bad = await net(url('slugs/QQQQ/s/a'), { method: 'PUT', body: '{"bad":1}' });
  if (bad.status !== 401) throw new Error(`The rules let a bad seat through: ${bad.status}`);

  // The proxy names no emulator namespace, so it is added on the way out.
  globalThis.fetch = (to, init) => {
    const at = new URL(to);
    if (at.port === String(port)) at.searchParams.set('ns', 't');
    return net(at, init);
  };
  process.env.FIREBASE_DATABASE_URL = `http://127.0.0.1:${port}`;
  const outfile = join(TMP, 'proxy.mjs');
  await build({ entryPoints: [`${ROOT}api/proxy.ts`], bundle: true, format: 'esm', platform: 'node', outfile, logLevel: 'error' });
  const { default: handler } = await import(outfile);
  const proxy = (method, path, from, body) => {
    const headers = {};
    for (const n of ['accept', 'if-match', 'if-none-match', 'x-firebase-etag', 'content-type']) if (from[n]) headers[n] = from[n];
    return handler(new Request(`https://x/api/proxy?dbpath=${path}`, { method, headers, body: ['GET', 'DELETE'].includes(method) ? undefined : body }));
  };
  return { db, proxy };
}

export function browser(args = []) {
  const name = process.env.BROWSER ?? 'chromium';
  const playwright = createRequire(join(need('PLAYWRIGHT'), 'package.json'))('playwright');
  return playwright[name].launch({ args: name === 'chromium' ? args : [] });
}

/** Ends the run: a case that failed, or no case at all, is a failed run. */
export function finish(count, failed) {
  console.log(`${count} run, ${failed} failed`);
  process.exit(count === 0 || failed ? 1 : 0);
}

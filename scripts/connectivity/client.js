// One player, bundled into a page: presses keys at random and hashes the state of
// every tick, for match.mjs to compare the two players' hashes.
import * as api from '../../src/api/slugsApi';
import { onlineDriver } from '../../src/components/slugs/onlineDriver';
import { stamped } from '../../src/components/slugs/slugsSync';
import { KEY } from '../../src/slugsGameLogic';
const w = window;
w.api = api; w.stamped = stamped;
const hash = (s) => {
  let h = 2166136261; const add = (n) => { h = Math.imul(h ^ n, 16777619); };
  const text = JSON.stringify(s, (k, v) => (k === 'events' || k === 'terrain' || k === 'opts' ? undefined : v));
  for (let i = 0; i < text.length; i++) add(text.charCodeAt(i));
  // Terrain sampled on a stride that is coprime with the width.
  for (let i = 0; i < s.terrain.length; i += 97) add(s.terrain[i]);
  return h >>> 0;
};
w.play = (code, sid, match, salt) => {
  const d = onlineDriver(code, sid, match);
  const seen = { hashes: {}, reruns: 0, err: null };
  let was = null, r = salt, keys = 0, until = 0;
  const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  w.now = null; w.seen = seen;
  setInterval(() => {
    try {
      const t = performance.now();
      if (t > until) { until = t + 150 + rnd() * 500; const n = rnd(); keys = n < .3 ? KEY.left : n < .6 ? KEY.right : n < .7 ? KEY.up : n < .78 ? KEY.fire : 0; }
      const act = rnd() < .004 ? { t: 'jump' } : undefined;
      const s = d.tick(t, { keys, act });
      if (was && s !== was) { seen.reruns++; seen.hashes = {}; }
      was = s;
      if (!(s.tick in seen.hashes)) seen.hashes[s.tick] = hash(s);
      const st = d.status();
      w.now = { tick: s.tick, phase: s.phase, team: s.activeTeam, left: s.timeLeft, paused: st.paused?.state ?? null, link: st.link, others: st.others.map((o) => o.state + (o.mayGo ? '+go' : '')).join(), result: st.result, mine: d.mine };
    } catch (e) { seen.err ??= String(e.stack); }
  }, 16);
};
w.ready = true;

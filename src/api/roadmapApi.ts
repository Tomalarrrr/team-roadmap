// Roadmap data access layer that talks to our Vercel API proxy instead of
// Firebase directly. Why: corporate proxies / VPNs (Imprivata, Zscaler, etc.)
// frequently break the persistent WebSocket and long-polling connections the
// Firebase JS SDK uses. By routing all roadmap reads/writes through
// `/api/db/*` on the same origin as the app, we look like normal first-party
// HTTPS traffic that any corporate proxy is forced to allow.
//
// Live updates: instead of a Firebase realtime subscription, we poll the
// proxy every `POLL_INTERVAL_MS`. The trade-off is ~5s latency on other
// users' edits; the user's own edits remain instant via optimistic UI.
//
// Mirrors the function names used by the original firebase.ts so the calling
// hooks need only swap imports.

import type {
  RoadmapData,
  Project,
  Milestone,
  Dependency,
  TeamMember,
  LeaveBlock,
} from '../types';
import {
  firebaseSnapshotToRoadmapData,
  roadmapDataToFirebaseFormat,
  arrayToKeyedObject,
  isLegacyArrayFormat,
} from '../utils/firebaseConversions';
import { markFirebaseActivity } from '../firebase';
import { answerOf } from './answer';
import { fetchWithTimeout, jitter, StalledBody } from '../utils/fetchWithTimeout';

export type Unsubscribe = () => void;

/** How often to poll for remote changes when the tab is visible. */
const POLL_INTERVAL_MS = 5_000;
/** Slow poll cadence used while the tab is hidden — keeps connection alive without burning battery. */
const HIDDEN_POLL_INTERVAL_MS = 60_000;
/** First wait after a failed poll, doubling with each one after it. */
const RETRY_POLL_MS = 1_000;
const MAX_RETRY_POLL_MS = 30_000;
/** Per-request timeout — a hung VPN connection must not stall the poll loop. */
const REQUEST_TIMEOUT_MS = 12_000;

const PROXY_BASE = '/api/db';

// ---------- Low-level fetch helpers ----------

// Browsers refuse a keepalive request over 64 KB, counted across all in flight.
const KEEPALIVE_MAX_CHARS = 20_000;

async function proxyWrite(method: 'PUT' | 'PATCH', path: string, value: unknown): Promise<void> {
  const url = `${PROXY_BASE}/${path.replace(/^\/+/, '')}`;
  const body = JSON.stringify(value);
  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method,
      body,
      // Lets a save finish after its tab is closed.
      keepalive: body.length < KEEPALIVE_MAX_CHARS,
      headers: { 'Content-Type': 'application/json' },
    }, REQUEST_TIMEOUT_MS);
  } catch (err) {
    // The proxy answers a write only once the database has stored it.
    if (err instanceof StalledBody && err.response.ok && err.response.headers.get('X-Db-Proxy') === '1') return;
    throw err;
  }
  await answerOf(response, `Proxy ${method} ${path}`);
}

/**
 * Conditional GET for the poll loop. Sends If-None-Match so the proxy can reply
 * 304 (no body) when the snapshot is unchanged — the common case on a 5s poll.
 * Returns `notModified` so the caller can skip the parse/convert/deliver work
 * entirely, and the fresh ETag to send on the next tick.
 */
async function proxyGetConditional(
  path: string,
  etag: string | null
): Promise<{ notModified: boolean; etag: string | null; raw: unknown }> {
  const url = `${PROXY_BASE}/${path.replace(/^\/+/, '')}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      // no-store so neither the browser HTTP cache nor a corporate proxy answers
      // the conditional request — we want our edge proxy to make the 304 call.
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        ...(etag ? { 'If-None-Match': etag } : {}),
      },
    },
    REQUEST_TIMEOUT_MS
  );
  if (res.status === 304) {
    return { notModified: true, etag, raw: null };
  }
  return { notModified: false, raw: await answerOf(res, `Proxy GET ${path}`), etag: res.headers.get('ETag') };
}

async function proxyPut(path: string, value: unknown): Promise<void> {
  await proxyWrite('PUT', path, value);
}

async function proxyPatch(path: string, value: unknown): Promise<void> {
  await proxyWrite('PATCH', path, value);
}

// ---------- Internal connection-state pub/sub ----------
//
// We derive online/offline from whether subscription polls are succeeding,
// rather than running a separate health-probe loop, so we only make one
// request per poll cycle. Two consecutive failures flips to offline to avoid
// flapping on transient errors.

let connectionState: boolean | null = null;
let consecutivePollFailures = 0;
const connectionListeners = new Set<(connected: boolean) => void>();

function reportPollResult(success: boolean) {
  if (success) {
    consecutivePollFailures = 0;
    setConnectionState(true);
  } else {
    consecutivePollFailures++;
    if (consecutivePollFailures >= 2) setConnectionState(false);
  }
}

function setConnectionState(next: boolean) {
  if (connectionState === next) return;
  connectionState = next;
  for (const listener of connectionListeners) listener(next);
}

// ---------- Public read API ----------

/** Set by the current subscription, for `forceReconnect`. */
let pollInFull: (() => void) | null = null;

/**
 * Polling-based replacement for Firebase's onValue subscription.
 *
 * Calls `onData` whenever a fetched snapshot differs from the last one it took,
 * and `onError` on each poll failure. It keeps polling until unsubscribed, so
 * the caller has nothing to restart. `onData` returns false to turn a snapshot
 * away, and the next poll then fetches and delivers it again. Polls slowly
 * while the tab is hidden to save bandwidth / Vercel invocations; resumes
 * immediately when the tab regains focus.
 */
export function subscribeToRoadmap(
  onData: (data: RoadmapData, askedAt: number) => boolean,
  onError?: (error: Error) => void
): Promise<Unsubscribe> {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let migrationChecked = false;
  // ETag of the last snapshot the proxy returned. Sent back as If-None-Match so
  // an unchanged poll comes back as a body-less 304 we can short-circuit.
  let etag: string | null = null;
  // Consecutive poll failures, used to back off so we don't hammer a flaky /
  // throttled VPN connection. Reset to 0 on any successful poll.
  let consecutiveFailures = 0;

  // One poll at a time: an older answer arriving after a newer one would put the
  // board back.
  let polling = false;
  let pollAgain = false;
  // Set apart from `etag` because an answer still on its way would set that again.
  let inFull = false;

  const tick = async () => {
    if (stopped) return;
    polling = true;
    const askedAt = Date.now();
    if (inFull) etag = null;
    inFull = false;
    try {
      const { notModified, etag: nextEtag, raw } = await proxyGetConditional('roadmap', etag);
      markFirebaseActivity();
      reportPollResult(true);
      consecutiveFailures = 0;
      etag = nextEtag;

      // 304 Not Modified: nothing changed since the last poll, so skip the
      // parse/convert/deliver work and the caller's diff entirely.
      if (notModified) return;

      const data = firebaseSnapshotToRoadmapData(raw);

      // One-time legacy-format migration: if the data is still in pre-keyed
      // array format, rewrite it via the proxy so subsequent granular updates
      // target stable keys.
      if (!migrationChecked && raw) {
        migrationChecked = true;
        if (isLegacyArrayFormat(raw)) {
          // Fire-and-forget; failures are non-fatal — next tick will retry.
          proxyPut('roadmap', roadmapDataToFirebaseFormat(data)).catch((err) =>
            console.error('[roadmapApi] Migration write failed:', err)
          );
        }
      }

      // De-dup is the caller's responsibility. A snapshot it could not use is
      // asked for again in full, as the ETag would otherwise make it a 304 and
      // a teammate's change would stay hidden until the next one.
      if (!onData(data, askedAt)) inFull = true;
    } catch (err) {
      reportPollResult(false);
      consecutiveFailures++;
      onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      polling = false;
      if (!stopped) {
        let wait = 0;
        if (pollAgain) {
          pollAgain = false;
        } else if (document.visibilityState === 'hidden') {
          wait = jitter(HIDDEN_POLL_INTERVAL_MS);
        } else if (consecutiveFailures > 0) {
          // Jitter so many clients don't poll the proxy in lockstep.
          wait = jitter(Math.min(RETRY_POLL_MS * 2 ** (consecutiveFailures - 1), MAX_RETRY_POLL_MS));
        } else {
          wait = jitter(POLL_INTERVAL_MS);
        }
        timer = setTimeout(tick, wait);
      }
    }
  };

  const pollNow = () => {
    if (polling) {
      pollAgain = true;
      return;
    }
    if (timer) clearTimeout(timer);
    void tick();
  };

  // Refresh immediately whenever the tab becomes visible — closes the
  // latency gap so returning users see other people's changes fast.
  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') pollNow();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('online', pollNow);

  pollInFull = () => {
    inFull = true;
    pollNow();
  };

  // Kick off the first poll on next tick so the caller has time to await
  // and bind the unsubscribe before the first onData fires.
  timer = setTimeout(tick, 0);

  const unsubscribe: Unsubscribe = () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('online', pollNow);
  };
  return Promise.resolve(unsubscribe);
}

/**
 * Synthetic replacement for Firebase's `.info/connected` subscription.
 * Driven by the subscription's own polls (see `reportPollResult`) so we
 * don't run a duplicate health-probe loop. The current state (if known)
 * is delivered synchronously on subscribe.
 */
export function subscribeToConnectionState(
  callback: (connected: boolean) => void
): Promise<Unsubscribe> {
  connectionListeners.add(callback);
  if (connectionState !== null) callback(connectionState);
  return Promise.resolve(() => {
    connectionListeners.delete(callback);
  });
}

// ---------- Public write API ----------

/** Overwrite the entire roadmap (used by full saves and rollback). */
export async function saveRoadmap(data: RoadmapData): Promise<void> {
  await proxyPut('roadmap', roadmapDataToFirebaseFormat(data));
}

// The granular updaters write only the *changed* fields via PATCH (Firebase's
// merge) rather than PUTting the whole record. This way two users editing
// different fields of the same project/milestone/etc. don't clobber each other:
// each write touches only the keys it actually changed. (Concurrent edits to
// the *same* field remain last-write-wins, which is unavoidable and fine.)

export async function updateProjectAtPath(projectId: string, updates: Partial<Project>): Promise<void> {
  // A `milestones` field only appears on whole-object writes (e.g. undo restore);
  // convert it to keyed-object form so the storage shape stays consistent.
  const patch: Record<string, unknown> = { ...updates };
  if (Array.isArray(patch.milestones)) {
    patch.milestones = arrayToKeyedObject(patch.milestones as Milestone[]);
  }
  await proxyPatch(`roadmap/projects/${encodeURIComponent(projectId)}`, patch);
}

export async function updateMilestoneAtPath(
  projectId: string,
  milestoneId: string,
  updates: Partial<Milestone>
): Promise<void> {
  await proxyPatch(
    `roadmap/projects/${encodeURIComponent(projectId)}/milestones/${encodeURIComponent(milestoneId)}`,
    { ...updates }
  );
}

export async function updateDependencyAtPath(depId: string, updates: Partial<Dependency>): Promise<void> {
  await proxyPatch(`roadmap/dependencies/${encodeURIComponent(depId)}`, { ...updates });
}

export async function updateTeamMemberAtPath(memberId: string, updates: Partial<TeamMember>): Promise<void> {
  await proxyPatch(`roadmap/teamMembers/${encodeURIComponent(memberId)}`, { ...updates });
}

export async function updateLeaveBlockAtPath(leaveId: string, updates: Partial<LeaveBlock>): Promise<void> {
  await proxyPatch(`roadmap/leaveBlocks/${encodeURIComponent(leaveId)}`, { ...updates });
}

/**
 * Mirrors Firebase's `update(ref, {pathA: valA, pathB: valB})` semantics
 * which merges multiple paths atomically. Firebase's REST API supports
 * PATCH with the same shape (with slash-delimited keys), so we forward
 * the updates object verbatim.
 */
export async function batchUpdate(updates: Record<string, unknown>): Promise<void> {
  await proxyPatch('roadmap', updates);
}

// ---------- Lifecycle stubs (no-ops in polling mode) ----------

/**
 * No-op in the polling model — there is no persistent socket to manage. Kept
 * for signature compatibility with the Firebase-direct code path.
 */
export function setupConnectionLifecycle(): () => void {
  return () => {};
}

/** Read the whole roadmap again now, whatever the last poll said. */
export async function forceReconnect(): Promise<void> {
  pollInFull?.();
}

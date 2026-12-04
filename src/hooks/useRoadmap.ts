import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
// Roadmap reads/writes go through our Vercel API proxy (src/api/roadmapApi.ts)
// rather than the Firebase SDK directly. This is the workaround for corporate
// VPNs / proxies (e.g. Imprivata, Zscaler) that block Firebase's WebSocket and
// long-polling endpoints. See api/db/[...path].ts.
import {
  subscribeToRoadmap,
  saveRoadmap,
  subscribeToConnectionState,
  updateProjectAtPath,
  updateMilestoneAtPath,
  updateDependencyAtPath,
  updateTeamMemberAtPath,
  updateLeaveBlockAtPath,
  batchUpdate,
  setupConnectionLifecycle,
  forceReconnect,
} from '../api/roadmapApi';
import { getLastFirebaseActivity } from '../firebase';
import { projectToFirebase } from '../utils/firebaseConversions';
import { createWriteCoalescer } from '../utils/writeCoalescer';
import { changedFields } from '../utils/objectDiff';
import { withEprAsTag } from '../utils/projectTags';
import { undoChange } from '../utils/undoChange';
import type { RoadmapData, Project, Milestone, TeamMember, Dependency, LeaveBlock, PeriodMarker } from '../types';
import { v4 as uuidv4 } from 'uuid';
import { format } from 'date-fns';
import { withRetry } from '../utils/retry';
import { analytics } from '../utils/analytics';
import { validateDependency } from '../utils/dependencyUtils';
import { safeValidateRoadmapData, formatValidationErrors } from '../schemas/roadmap';
import { classifyScore } from '../utils/scoring';
import { ownerRenamePaths, memberOrderPaths } from '../utils/teamMembers';

// Wrap saveRoadmap with retry logic
const saveWithRetry = (data: RoadmapData) =>
  withRetry(() => saveRoadmap(data), {
    maxRetries: 3,
    baseDelayMs: 500,
    onRetry: (error, attempt) => {
      console.warn(`Save failed, retry ${attempt}/3:`, error.message);
    }
  });

// Wrap a targeted multi-path PATCH (only the changed paths) with the same retry
// policy. Used by add/delete ops so they no longer re-upload the whole roadmap.
const batchWithRetry = (updates: Record<string, unknown>) =>
  withRetry(() => batchUpdate(updates), {
    maxRetries: 3,
    baseDelayMs: 500,
    onRetry: (error, attempt) => {
      console.warn(`Batch update failed, retry ${attempt}/3:`, error.message);
    }
  });

// Trailing debounce for the bursty project-edit write path (e.g. holding [ / ]
// to nudge dates). Long enough to coalesce a key-repeat burst, short enough
// that a single edit persists promptly. Optimistic UI is unaffected.
const WRITE_DEBOUNCE_MS = 400;

/** A change shown on the board and not yet saved: the board it started from, and what it made it. */
interface UnsavedChange {
  before: RoadmapData;
  after: RoadmapData;
}

const DEFAULT_DATA: RoadmapData = {
  projects: [],
  teamMembers: [],
  dependencies: [],
  leaveBlocks: [],
  periodMarkers: []
};

// The Capacity Scoring Matrix is the source of truth for a project's size: when
// a project carries its scoring answers, (re)derive size from the stored total
// so band changes in utils/scoring apply to existing projects on load — no data
// migration needed. Projects without scoring (legacy / manually-sized) keep
// their stored size.
export function deriveSizeFromScoring(projects: Project[]): Project[] {
  return projects.map(p =>
    typeof p.scoring?.total === 'number' && Number.isFinite(p.scoring.total)
      ? { ...p, size: classifyScore(p.scoring.total) }
      : p
  );
}

// Normalize data to ensure all required arrays exist and no undefined values
// Uses Zod schema validation for data integrity
function normalizeData(newData: Partial<RoadmapData>): RoadmapData {
  // Try Zod validation first for better type safety and normalization
  const result = safeValidateRoadmapData(newData);

  if (result.success) {
    return { ...result.data, projects: deriveSizeFromScoring(withEprAsTag(result.data.projects)) };
  }

  // Log validation errors in development
  if (import.meta.env.DEV) {
    console.warn('Data validation warnings:', formatValidationErrors(result.error));
  }

  // Fall back to manual normalization for backwards compatibility
  const projects = (newData.projects || []).map(p => ({
    ...p,
    milestones: (p.milestones || []).map(m => ({
      ...m,
      description: m.description ?? '',
      tags: m.tags || []
    }))
  }));
  return {
    projects: deriveSizeFromScoring(withEprAsTag(projects)),
    teamMembers: newData.teamMembers || [],
    dependencies: newData.dependencies || [],
    leaveBlocks: newData.leaveBlocks || [],
    periodMarkers: newData.periodMarkers || [],
    ...(newData.settings && { settings: newData.settings })
  };
}

// Remove undefined values recursively (Firebase rejects undefined but accepts null)
export function sanitizeForFirebase<T>(obj: T): T {
  if (obj === undefined) {
    return null as T;
  }
  if (obj === null) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeForFirebase(item)) as T;
  }
  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (value === undefined) continue; // Strip undefined keys entirely
      result[key] = sanitizeForFirebase(value);
    }
    return result as T;
  }
  return obj;
}

export function useRoadmap() {
  const [data, setData] = useState<RoadmapData>(DEFAULT_DATA);
  const [loading, setLoading] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSaved, setLastSaved] = useState<Date | null>(null);

  // Track newly created IDs for entrance animations
  const [newMilestoneIds, setNewMilestoneIds] = useState<Set<string>>(new Set());
  const [newDependencyIds, setNewDependencyIds] = useState<Set<string>>(new Set());

  // Ref to always access current data (fixes stale closure bug during rapid updates)
  const dataRef = useRef<RoadmapData>(data);
  dataRef.current = data;

  // Counter-based save tracking: prevents isSaving from flashing false between
  // concurrent saves. Increment on save start, decrement on save end.
  // Also drives remote-echo suppression for the polling sync model: while any
  // write is in flight (count > 0), incoming poll snapshots are ignored so they
  // can't clobber freshly-applied optimistic state. `lastSaveCompletedAtRef`
  // extends that protection for a short cooldown after the last write settles,
  // covering the read-after-write race where a poll request issued *before* our
  // write reached the server returns stale data *after* the write completes.
  const savingCountRef = useRef(0);
  const lastSaveCompletedAtRef = useRef(0);
  const startSaving = useCallback(() => {
    savingCountRef.current++;
    setIsSaving(true);
  }, []);
  const finishSaving = useCallback(() => {
    savingCountRef.current = Math.max(0, savingCountRef.current - 1);
    if (savingCountRef.current === 0) {
      setIsSaving(false);
      lastSaveCompletedAtRef.current = Date.now();
    }
  }, []);

  // Coalesces bursts of project edits into one trailing write. Bracketing each
  // burst with startSaving/finishSaving keeps the "saving" indicator on and —
  // crucially — keeps remote-echo poll suppression active for the whole window,
  // so an in-flight poll can't overwrite the optimistic edit before it persists.
  const writeCoalescer = useMemo(
    () => createWriteCoalescer(WRITE_DEBOUNCE_MS, { onBurstStart: startSaving, onBurstEnd: finishSaving }),
    [startSaving, finishSaving]
  );
  // The change each project's current burst is making, until its write goes.
  const burstRef = useRef<Map<string, UnsavedChange>>(new Map());
  // Every change not yet saved, oldest first. A change starts from a board that
  // may hold an earlier one still out; see undoUnsaved.
  const unsavedRef = useRef<UnsavedChange[]>([]);

  // Don't lose a debounced edit if the tab is hidden/closed or the hook unmounts
  // mid-window: flush any pending coalesced writes immediately.
  useEffect(() => {
    const flush = () => writeCoalescer.flushAll();
    // Phones close a hidden page without a pagehide.
    const flushIfHidden = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', flushIfHidden);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', flushIfHidden);
      writeCoalescer.flushAll();
    };
  }, [writeCoalescer]);

  // Serialized snapshot of the last remote data we applied — lets the poll
  // callback skip redundant setData() calls when nothing changed since the
  // previous poll (the proxy always delivers every tick).
  const lastSyncedRef = useRef<string | null>(null);
  // Debounce connection state to prevent rapid state flapping
  const connectionDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastConnectionStateRef = useRef<boolean>(true);
  // Track last successful data receive for stale connection detection
  const lastDataReceivedRef = useRef<number>(Date.now());
  const staleCheckIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Track animation cleanup timeouts for proper cleanup on unmount
  const animationTimeoutsRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    let unsubscribe: (() => void) | null = null;
    let unsubscribeConnection: (() => void) | null = null;
    let mounted = true;
    // Capture ref value at effect start for cleanup (avoids stale ref warning)
    const animationTimeouts = animationTimeoutsRef.current;

    // Set up visibility-based connection management
    const cleanupLifecycle = setupConnectionLifecycle();

    // Suppress remote snapshots while our own writes are in flight, and for a
    // short cooldown afterwards, so a stale poll can't overwrite optimistic
    // state during the read-after-write race.
    const POST_SAVE_COOLDOWN_MS = 1500;

    // A snapshot asked for before our last write settled may predate it too.
    const isSuppressing = (askedAt: number) =>
      savingCountRef.current > 0 ||
      askedAt < lastSaveCompletedAtRef.current ||
      Date.now() - lastSaveCompletedAtRef.current < POST_SAVE_COOLDOWN_MS;

    // Apply a snapshot to local state, de-duping against the last applied one
    // (the proxy delivers a snapshot every poll, so skip setState when nothing
    // actually changed).
    const applySnapshot = (newData: RoadmapData) => {
      const normalized = normalizeData(newData);
      const serialized = JSON.stringify(normalized);
      if (serialized === lastSyncedRef.current) {
        setLoading(false);
        return;
      }
      lastSyncedRef.current = serialized;
      setData(normalized);
      setLoading(false);
    };

    subscribeToRoadmap(
      (newData, askedAt) => {
        if (!mounted) return true;
        lastDataReceivedRef.current = Date.now();
        // Turned away, so it is fetched and delivered again: dropping it would
        // lose a teammate's concurrent change.
        if (isSuppressing(askedAt)) return false;
        applySnapshot(newData);
        return true;
      },
      (error) => {
        // The subscription retries for itself, however long it takes.
        console.error('[useRoadmap] Could not read the roadmap:', error);
      }
    ).then((unsub) => {
      if (mounted) {
        unsubscribe = unsub;
      } else {
        unsub();
      }
    }).catch((error) => {
      console.error('[useRoadmap] Failed to subscribe to roadmap:', error);
    });

    // Monitor connection state with debouncing to prevent flapping
    subscribeToConnectionState((connected) => {
      if (!mounted) return;

      if (connectionDebounceRef.current) {
        clearTimeout(connectionDebounceRef.current);
      }

      connectionDebounceRef.current = setTimeout(() => {
        if (lastConnectionStateRef.current !== connected) {
          const wasOffline = !lastConnectionStateRef.current;
          lastConnectionStateRef.current = connected;
          setIsOnline(connected);

          if (!connected) {
            console.warn('[Firebase] Connection lost.');
          } else if (wasOffline) {
            // Coming back online - reset data timestamp to avoid false stale detection
            lastDataReceivedRef.current = Date.now();
            console.info('[Firebase] Connection restored.');
          }
        }
      }, 500);
    }).then((unsub) => {
      if (mounted) {
        unsubscribeConnection = unsub;
      } else {
        unsub();
      }
    }).catch((error) => {
      console.warn('[useRoadmap] Failed to monitor connection state:', error);
    });

    // Stale connection detection: if we think we're online but haven't received
    // data in 5 minutes, force reconnect to recover from zombie WebSockets.
    // Uses a cooldown (not a one-shot) so it retries if the first reconnect
    // doesn't restore data flow, but doesn't spam reconnects.
    // Also checks global Firebase activity (game listeners, presence, etc.) so
    // we don't force-reconnect when the connection is alive but only the
    // roadmap path is quiet (e.g. user is playing a game).
    const STALE_THRESHOLD_MS = 5 * 60 * 1000;
    const STALE_RECONNECT_COOLDOWN_MS = 2 * 60 * 1000; // 2 min between retries
    let lastStaleReconnectTime = 0;
    staleCheckIntervalRef.current = setInterval(() => {
      if (!mounted) return;
      const now = Date.now();
      const timeSinceData = now - lastDataReceivedRef.current;

      // No action needed if we've received data recently on the roadmap path
      if (timeSinceData < STALE_THRESHOLD_MS) return;

      // Also skip if ANY Firebase listener received data recently (e.g. game in progress)
      const timeSinceAnyActivity = now - getLastFirebaseActivity();
      if (timeSinceAnyActivity < STALE_THRESHOLD_MS) return;

      // Skip if we know we're offline, or cooldown active
      if (!lastConnectionStateRef.current) return;
      if (now - lastStaleReconnectTime < STALE_RECONNECT_COOLDOWN_MS) return;

      lastStaleReconnectTime = now;
      console.warn(`[Firebase] No data received in ${Math.round(timeSinceData / 1000)}s while "connected". Force reconnecting...`);
      forceReconnect().catch(console.error);
    }, 60000); // Check every minute

    return () => {
      mounted = false;
      unsubscribe?.();
      unsubscribeConnection?.();
      cleanupLifecycle();
      if (connectionDebounceRef.current) {
        clearTimeout(connectionDebounceRef.current);
      }
      if (staleCheckIntervalRef.current) {
        clearInterval(staleCheckIntervalRef.current);
      }
      // Clean up animation timeouts (uses value captured at effect start)
      animationTimeouts.forEach(t => clearTimeout(t));
      animationTimeouts.clear();
    };
  }, []);

  const beginChange = useCallback((before: RoadmapData, after: RoadmapData): UnsavedChange => {
    const change = { before, after };
    unsavedRef.current.push(change);
    return change;
  }, []);
  const endChange = useCallback((change: UnsavedChange) => {
    unsavedRef.current = unsavedRef.current.filter((c) => c !== change);
  }, []);

  // Take back a change that was not saved, leaving other saves as they are. The
  // error returned is what to tell the person. The board is read again: a write whose
  // answer was lost may have landed.
  // A change started after this one may have been made on top of it, and would
  // put this one's value back if it failed too, so this one is taken out of theirs.
  const undoUnsaved = useCallback((change: UnsavedChange, error: unknown): Error => {
    console.error('Save failed, undoing it:', error);
    const { before, after } = change;
    dataRef.current = undoChange(dataRef.current, before, after);
    const changes = unsavedRef.current;
    for (const later of changes.slice(changes.indexOf(change) + 1)) {
      later.before = undoChange(later.before, before, after);
      later.after = undoChange(later.after, before, after);
    }
    setData(dataRef.current);
    const told = new Error('That change could not be saved, so it was undone. Check the connection and try again.', { cause: error });
    setSaveError(told.message);
    lastSyncedRef.current = null;
    void forceReconnect();
    return told;
  }, []);

  // Optimistic save: update UI immediately, save in background, rollback on failure.
  //
  // `write` lets the caller persist only the paths that actually changed via a
  // targeted PATCH instead of re-uploading the whole roadmap. This is both
  // cheaper (no full-tree payload) and safer for concurrent editing: a full PUT
  // overwrites the entire tree and can clobber another user's unrelated change,
  // whereas a PATCH touches only the given paths. When omitted we fall back to
  // the full-tree save (used for any whole-document rewrite).
  const optimisticSave = useCallback(async (
    newData: RoadmapData,
    write?: () => Promise<void>
  ) => {
    const before = dataRef.current;

    // Sanitize data to remove undefined values (Firebase rejects them)
    const sanitizedData = sanitizeForFirebase(normalizeData(newData));

    // Update both state and ref immediately (optimistic)
    dataRef.current = sanitizedData;
    setData(sanitizedData);
    setSaveError(null);
    startSaving();
    const change = beginChange(before, sanitizedData);

    try {
      await (write ? write() : saveWithRetry(sanitizedData));
      setLastSaved(new Date());
    } catch (error) {
      throw undoUnsaved(change, error);
    } finally {
      endChange(change);
      finishSaving();
    }
  }, [startSaving, finishSaving, beginChange, endChange, undoUnsaved]);

  const clearError = useCallback(() => setSaveError(null), []);

  const addTeamMember = useCallback(async (member: Omit<TeamMember, 'id'>) => {
    const currentData = dataRef.current;
    // Assign order explicitly (a full save would renumber by index, but a
    // targeted write won't, so append at the end of the current list).
    const newMember: TeamMember = { ...member, id: uuidv4(), order: currentData.teamMembers.length };
    await optimisticSave(
      { ...currentData, teamMembers: [...currentData.teamMembers, newMember] },
      () => batchWithRetry({ [`teamMembers/${newMember.id}`]: sanitizeForFirebase(newMember) })
    );
    analytics.memberAdded(newMember.id);
  }, [optimisticSave]);

  const updateTeamMember = useCallback(async (memberId: string, updates: Partial<TeamMember>) => {
    const currentData = dataRef.current;
    const existingMember = currentData.teamMembers.find(m => m.id === memberId);
    if (!existingMember) return;

    const updatedMember = { ...existingMember, ...updates };
    const ownerPaths = updates.name !== undefined && updates.name !== existingMember.name
      ? ownerRenamePaths(currentData.projects, existingMember.name, updates.name)
      : {};

    // Optimistic update
    const newMembers = currentData.teamMembers.map(m => m.id === memberId ? updatedMember : m);
    const newProjects = currentData.projects.map(p =>
      `projects/${p.id}/owner` in ownerPaths ? { ...p, owner: updatedMember.name } : p
    );
    const after = { ...currentData, teamMembers: newMembers, projects: newProjects };
    dataRef.current = after;
    setData(after);
    startSaving();
    const change = beginChange(currentData, after);

    try {
      // Granular Firebase update - only updates this specific team member by ID
      // Write only the changed fields (field-level merge), not the whole member.
      // A rename takes the member's projects with it in the same request, so
      // the board is never left with the name changed and the projects not.
      const fields = sanitizeForFirebase(updates);
      const write = Object.keys(ownerPaths).length === 0
        ? () => updateTeamMemberAtPath(memberId, fields)
        : () => batchUpdate({
            ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [`teamMembers/${memberId}/${key}`, value])),
            ...ownerPaths
          });
      await withRetry(write, {
        maxRetries: 3,
        baseDelayMs: 500
      });
      analytics.memberUpdated(memberId);
      setLastSaved(new Date());
    } catch (error) {
      throw undoUnsaved(change, error);
    } finally {
      endChange(change);
      finishSaving();
    }
  }, [startSaving, finishSaving, beginChange, endChange, undoUnsaved]);

  const deleteTeamMember = useCallback(async (memberId: string) => {
    const currentData = dataRef.current;
    const member = currentData.teamMembers.find(m => m.id === memberId);
    if (!member) return;

    // Collect IDs of projects being deleted (for dependency cleanup)
    const deletedProjectIds = new Set(
      currentData.projects.filter(p => p.owner === member.name).map(p => p.id)
    );
    const newProjects = currentData.projects.filter(p => p.owner !== member.name);
    const newMembers = currentData.teamMembers.filter(m => m.id !== memberId);
    // Clean up orphaned dependencies that reference the deleted projects
    const newDependencies = (currentData.dependencies || []).filter(
      d => !deletedProjectIds.has(d.fromProjectId) && !deletedProjectIds.has(d.toProjectId)
    );
    // Clean up orphaned leave blocks for this member
    const newLeaveBlocks = (currentData.leaveBlocks || []).filter(
      l => l.memberId !== memberId
    );
    // Delete exactly the affected paths (member + owned projects + orphaned
    // dependencies + orphaned leave blocks) in one atomic PATCH.
    const paths: Record<string, unknown> = { [`teamMembers/${memberId}`]: null };
    for (const id of deletedProjectIds) paths[`projects/${id}`] = null;
    for (const d of (currentData.dependencies || [])) {
      if (deletedProjectIds.has(d.fromProjectId) || deletedProjectIds.has(d.toProjectId)) {
        paths[`dependencies/${d.id}`] = null;
      }
    }
    for (const l of (currentData.leaveBlocks || [])) {
      if (l.memberId === memberId) paths[`leaveBlocks/${l.id}`] = null;
    }
    await optimisticSave(
      { ...currentData, projects: newProjects, teamMembers: newMembers, dependencies: newDependencies, leaveBlocks: newLeaveBlocks },
      () => batchWithRetry(paths)
    );
    analytics.memberDeleted(memberId);
  }, [optimisticSave]);

  const reorderTeamMembers = useCallback(async (fromIndex: number, toIndex: number) => {
    const currentData = dataRef.current;
    const newMembers = [...currentData.teamMembers];
    const [moved] = newMembers.splice(fromIndex, 1);
    newMembers.splice(toIndex, 0, moved);
    // Assign order fields based on new positions for ID-keyed Firebase storage
    const orderedMembers = newMembers.map((m, i) => ({ ...m, order: i }));
    const paths = memberOrderPaths(newMembers);
    await optimisticSave({ ...currentData, teamMembers: orderedMembers }, () => batchWithRetry(paths));
    analytics.memberReordered();
  }, [optimisticSave]);

  const addProject = useCallback(async (project: Omit<Project, 'id' | 'milestones'> | Project): Promise<Project> => {
    const currentData = dataRef.current;
    // If project already has an id (e.g., from undo restore), use it as-is
    const newProject: Project = 'id' in project && project.id ? {
      ...project,
      milestones: (project as Project).milestones || []
    } as Project : {
      ...project,
      id: uuidv4(),
      milestones: [],
      // A new project's first end date is its baseline, and its status was
      // chosen today. Both are set here so a copy or a paste gets its own
      // rather than inheriting the source project's.
      baselineEndDate: project.endDate,
      statusSetOn: format(new Date(), 'yyyy-MM-dd')
    };
    await optimisticSave(
      { ...currentData, projects: [...currentData.projects, newProject] },
      () => batchWithRetry({ [`projects/${newProject.id}`]: projectToFirebase(sanitizeForFirebase(newProject)) })
    );
    analytics.projectCreated(newProject.id);
    return newProject;
  }, [optimisticSave]);

  // The one hot, bursty write path: holding [ / ] to nudge a selected project's
  // dates fires this on every key-repeat. Each call applies the optimistic state
  // immediately, but the network write is coalesced (one trailing PUT per
  // project) so a burst is a single write rather than dozens. On failure the
  // optimistic state rolls back to the pre-burst snapshot and the error surfaces
  // via the global saveError toast (so we deliberately don't reject here — many
  // callers fire-and-forget, and an unhandled rejection would be noise).
  const updateProject = useCallback((projectId: string, updates: Partial<Project>): Promise<void> => {
    const currentData = dataRef.current;
    const existingProject = currentData.projects.find(p => p.id === projectId);
    if (!existingProject) return Promise.resolve();

    const updatedProject = { ...existingProject, ...updates };

    // Optimistic update (immediate, on every call)
    const newProjects = currentData.projects.map(p => p.id === projectId ? updatedProject : p);
    dataRef.current = { ...currentData, projects: newProjects };
    setData(dataRef.current);

    const key = `project:${projectId}`;
    // A burst is one change, from the board before its first edit. What it
    // changed is known when its write goes.
    if (!writeCoalescer.has(key)) burstRef.current.set(key, beginChange(currentData, currentData));

    writeCoalescer.schedule(key, async () => {
      const change = burstRef.current.get(key)!;
      burstRef.current.delete(key);
      // Diff the *accumulated* burst against the pre-burst snapshot, then write
      // only the changed fields. Reading from dataRef here (not the closed-over
      // value) captures every edit in the burst — polls are suppressed while
      // saving, so dataRef only reflects our own optimistic edits. This both
      // coalesces the burst into one write and avoids clobbering a concurrent
      // edit to other fields of the same project.
      const before = change.before.projects.find(p => p.id === projectId);
      const after = dataRef.current.projects.find(p => p.id === projectId);
      const patch = after ? changedFields(before, after) : {};
      // The old EPR flag loads as the EPR tag (normalizeData), so the
      // tags held here can have a tag the stored ones lack. Clearing the flag
      // writes the tags with it, or EPR would go too.
      if (before?.epr === true && after && after.epr !== true) patch.tags = after.tags;
      // Nothing to send if the project was deleted mid-burst or nothing changed.
      if (!before || !after || Object.keys(patch).length === 0) {
        endChange(change);
        return;
      }
      // Written as this edit alone: the rest of the board may have changed since.
      const alone = { ...before, ...Object.fromEntries(Object.keys(patch).map((k) => [k, after[k as keyof Project]])) };
      change.after = { ...change.before, projects: change.before.projects.map(p => p.id === projectId ? alone : p) };
      try {
        await withRetry(() => updateProjectAtPath(projectId, sanitizeForFirebase(patch)), {
          maxRetries: 3,
          baseDelayMs: 500
        });
        analytics.projectUpdated(projectId);
        setLastSaved(new Date());
      } catch (error) {
        undoUnsaved(change, error);
      } finally {
        endChange(change);
      }
    });

    // Resolve immediately: the optimistic update is already applied and the
    // persisted write is coalesced. Failures surface via saveError, not a reject.
    return Promise.resolve();
  }, [writeCoalescer, beginChange, endChange, undoUnsaved]);

  const deleteProject = useCallback(async (projectId: string) => {
    const currentData = dataRef.current;
    const newProjects = currentData.projects.filter(p => p.id !== projectId);
    // Clean up orphaned dependencies that reference this project
    const newDependencies = (currentData.dependencies || []).filter(
      d => d.fromProjectId !== projectId && d.toProjectId !== projectId
    );
    const paths: Record<string, unknown> = { [`projects/${projectId}`]: null };
    for (const d of (currentData.dependencies || [])) {
      if (d.fromProjectId === projectId || d.toProjectId === projectId) {
        paths[`dependencies/${d.id}`] = null;
      }
    }
    await optimisticSave(
      { ...currentData, projects: newProjects, dependencies: newDependencies },
      () => batchWithRetry(paths)
    );
    analytics.projectDeleted(projectId);
  }, [optimisticSave]);

  const addMilestone = useCallback(async (projectId: string, milestone: Omit<Milestone, 'id'>): Promise<Milestone> => {
    const currentData = dataRef.current;
    const newMilestone: Milestone = { ...milestone, id: uuidv4() };
    const newProjects = currentData.projects.map(p => {
      if (p.id === projectId) {
        // Guard against undefined milestones array
        return { ...p, milestones: [...(p.milestones || []), newMilestone] };
      }
      return p;
    });
    await optimisticSave(
      { ...currentData, projects: newProjects },
      () => batchWithRetry({ [`projects/${projectId}/milestones/${newMilestone.id}`]: sanitizeForFirebase(newMilestone) })
    );
    analytics.milestoneCreated(newMilestone.id);

    // Track new milestone for entrance animation
    setNewMilestoneIds(prev => new Set(prev).add(newMilestone.id));
    // Clear after animation duration
    const timer = setTimeout(() => {
      animationTimeoutsRef.current.delete(timer);
      setNewMilestoneIds(prev => {
        const next = new Set(prev);
        next.delete(newMilestone.id);
        return next;
      });
    }, 500);
    animationTimeoutsRef.current.add(timer);

    return newMilestone;
  }, [optimisticSave]);

  const updateMilestone = useCallback(async (
    projectId: string,
    milestoneId: string,
    updates: Partial<Milestone>
  ) => {
    const currentData = dataRef.current;
    const project = currentData.projects.find(p => p.id === projectId);
    if (!project) return;

    // Guard against undefined milestones array
    const milestones = project.milestones || [];
    const existingMilestone = milestones.find(m => m.id === milestoneId);
    if (!existingMilestone) return;

    const updatedMilestone = { ...existingMilestone, ...updates };

    // Optimistic update
    const newMilestones = milestones.map(m => m.id === milestoneId ? updatedMilestone : m);
    const newProjects = currentData.projects.map(p =>
      p.id === projectId ? { ...p, milestones: newMilestones } : p
    );
    const after = { ...currentData, projects: newProjects };
    dataRef.current = after;
    setData(after);
    startSaving();
    const change = beginChange(currentData, after);

    try {
      // Granular Firebase update - only updates this specific milestone by ID
      // Write only the changed fields (field-level merge), not the whole milestone.
      await withRetry(() => updateMilestoneAtPath(projectId, milestoneId, sanitizeForFirebase(updates)), {
        maxRetries: 3,
        baseDelayMs: 500
      });
      analytics.milestoneUpdated(milestoneId);
      setLastSaved(new Date());
    } catch (error) {
      throw undoUnsaved(change, error);
    } finally {
      endChange(change);
      finishSaving();
    }
  }, [startSaving, finishSaving, beginChange, endChange, undoUnsaved]);

  const deleteMilestone = useCallback(async (projectId: string, milestoneId: string) => {
    const currentData = dataRef.current;
    const newProjects = currentData.projects.map(p => {
      if (p.id === projectId) {
        // Guard against undefined milestones array
        return { ...p, milestones: (p.milestones || []).filter(m => m.id !== milestoneId) };
      }
      return p;
    });
    // Clean up orphaned dependencies that reference this milestone
    const newDependencies = (currentData.dependencies || []).filter(
      d => d.fromMilestoneId !== milestoneId && d.toMilestoneId !== milestoneId
    );
    const paths: Record<string, unknown> = { [`projects/${projectId}/milestones/${milestoneId}`]: null };
    for (const d of (currentData.dependencies || [])) {
      if (d.fromMilestoneId === milestoneId || d.toMilestoneId === milestoneId) {
        paths[`dependencies/${d.id}`] = null;
      }
    }
    await optimisticSave(
      { ...currentData, projects: newProjects, dependencies: newDependencies },
      () => batchWithRetry(paths)
    );
    analytics.milestoneDeleted(milestoneId);
  }, [optimisticSave]);

  const addDependency = useCallback(async (
    fromProjectId: string,
    toProjectId: string,
    fromMilestoneId?: string,
    toMilestoneId?: string,
    type: Dependency['type'] = 'finish-to-start'
  ) => {
    const currentData = dataRef.current;

    // Validate dependency before adding
    const validation = validateDependency(
      currentData.dependencies || [],
      fromProjectId,
      toProjectId,
      fromMilestoneId,
      toMilestoneId
    );

    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid dependency');
    }

    const newDependency: Dependency = {
      id: uuidv4(),
      fromProjectId,
      toProjectId,
      fromMilestoneId,
      toMilestoneId,
      type
    };
    const newDependencies = [...(currentData.dependencies || []), newDependency];
    await optimisticSave(
      { ...currentData, dependencies: newDependencies },
      () => batchWithRetry({ [`dependencies/${newDependency.id}`]: sanitizeForFirebase(newDependency) })
    );

    // Track new dependency for entrance animation
    setNewDependencyIds(prev => new Set(prev).add(newDependency.id));
    // Clear after animation duration
    const depTimer = setTimeout(() => {
      animationTimeoutsRef.current.delete(depTimer);
      setNewDependencyIds(prev => {
        const next = new Set(prev);
        next.delete(newDependency.id);
        return next;
      });
    }, 600);
    animationTimeoutsRef.current.add(depTimer);

    return newDependency;
  }, [optimisticSave]);

  const removeDependency = useCallback(async (dependencyId: string) => {
    const currentData = dataRef.current;
    const newDependencies = (currentData.dependencies || []).filter(d => d.id !== dependencyId);
    await optimisticSave(
      { ...currentData, dependencies: newDependencies },
      () => batchWithRetry({ [`dependencies/${dependencyId}`]: null })
    );
  }, [optimisticSave]);

  const updateDependency = useCallback(async (dependencyId: string, updates: Partial<Dependency>) => {
    const currentData = dataRef.current;
    const dependencies = currentData.dependencies || [];
    const existingDep = dependencies.find(d => d.id === dependencyId);
    if (!existingDep) return;

    const updatedDependency = { ...existingDep, ...updates };

    // Optimistic update
    const newDependencies = dependencies.map(d => d.id === dependencyId ? updatedDependency : d);
    const after = { ...currentData, dependencies: newDependencies };
    dataRef.current = after;
    setData(after);
    startSaving();
    const change = beginChange(currentData, after);

    try {
      // Granular Firebase update - only updates this specific dependency by ID
      // Write only the changed fields (field-level merge), not the whole dependency.
      await withRetry(() => updateDependencyAtPath(dependencyId, sanitizeForFirebase(updates)), {
        maxRetries: 3,
        baseDelayMs: 500
      });
      setLastSaved(new Date());
    } catch (error) {
      throw undoUnsaved(change, error);
    } finally {
      endChange(change);
      finishSaving();
    }
  }, [startSaving, finishSaving, beginChange, endChange, undoUnsaved]);

  // Leave block operations
  const addLeaveBlock = useCallback(async (leaveBlock: Omit<LeaveBlock, 'id'>) => {
    const currentData = dataRef.current;
    const newLeaveBlock: LeaveBlock = { ...leaveBlock, id: uuidv4() };
    const newLeaveBlocks = [...(currentData.leaveBlocks || []), newLeaveBlock];
    await optimisticSave(
      { ...currentData, leaveBlocks: newLeaveBlocks },
      () => batchWithRetry({ [`leaveBlocks/${newLeaveBlock.id}`]: sanitizeForFirebase(newLeaveBlock) })
    );
    return newLeaveBlock;
  }, [optimisticSave]);

  const updateLeaveBlock = useCallback(async (leaveId: string, updates: Partial<LeaveBlock>) => {
    const currentData = dataRef.current;
    const leaveBlocks = currentData.leaveBlocks || [];
    const existingLeave = leaveBlocks.find(l => l.id === leaveId);
    if (!existingLeave) return;

    const updatedLeaveBlock = { ...existingLeave, ...updates };

    // Optimistic update
    const newLeaveBlocks = leaveBlocks.map(l => l.id === leaveId ? updatedLeaveBlock : l);
    const after = { ...currentData, leaveBlocks: newLeaveBlocks };
    dataRef.current = after;
    setData(after);
    startSaving();
    const change = beginChange(currentData, after);

    try {
      // Granular Firebase update - only updates this specific leave block by ID
      // Write only the changed fields (field-level merge), not the whole leave block.
      await withRetry(() => updateLeaveBlockAtPath(leaveId, sanitizeForFirebase(updates)), {
        maxRetries: 3,
        baseDelayMs: 500
      });
      setLastSaved(new Date());
    } catch (error) {
      throw undoUnsaved(change, error);
    } finally {
      endChange(change);
      finishSaving();
    }
  }, [startSaving, finishSaving, beginChange, endChange, undoUnsaved]);

  const deleteLeaveBlock = useCallback(async (leaveId: string) => {
    const currentData = dataRef.current;
    const newLeaveBlocks = (currentData.leaveBlocks || []).filter(l => l.id !== leaveId);
    await optimisticSave(
      { ...currentData, leaveBlocks: newLeaveBlocks },
      () => batchWithRetry({ [`leaveBlocks/${leaveId}`]: null })
    );
  }, [optimisticSave]);

  // Period marker CRUD operations
  const addPeriodMarker = useCallback(async (marker: Omit<PeriodMarker, 'id'>) => {
    const currentData = dataRef.current;
    const newMarker: PeriodMarker = { ...marker, id: uuidv4() };
    const newMarkers = [...(currentData.periodMarkers || []), newMarker];
    await optimisticSave(
      { ...currentData, periodMarkers: newMarkers },
      () => batchWithRetry({ [`periodMarkers/${newMarker.id}`]: sanitizeForFirebase(newMarker) })
    );
    return newMarker;
  }, [optimisticSave]);

  const updatePeriodMarker = useCallback(async (markerId: string, updates: Partial<PeriodMarker>) => {
    const currentData = dataRef.current;
    const markers = currentData.periodMarkers || [];
    const markerIndex = markers.findIndex(m => m.id === markerId);
    if (markerIndex === -1) return;

    const updatedMarker = { ...markers[markerIndex], ...updates };
    const newMarkers = [...markers];
    newMarkers[markerIndex] = updatedMarker;
    // Field-level paths, so a colleague's edit to another field of the same
    // marker survives. changedFields turns a cleared field into a null, which
    // deletes that path.
    const patch = changedFields(markers[markerIndex], updatedMarker);
    if (Object.keys(patch).length === 0) return;
    const paths: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) paths[`periodMarkers/${markerId}/${key}`] = value;
    await optimisticSave(
      { ...currentData, periodMarkers: newMarkers },
      () => batchWithRetry(paths)
    );
  }, [optimisticSave]);

  const deletePeriodMarker = useCallback(async (markerId: string) => {
    const currentData = dataRef.current;
    const newMarkers = (currentData.periodMarkers || []).filter(m => m.id !== markerId);
    await optimisticSave(
      { ...currentData, periodMarkers: newMarkers },
      () => batchWithRetry({ [`periodMarkers/${markerId}`]: null })
    );
  }, [optimisticSave]);

  return {
    data,
    loading,
    saveError,
    isOnline,
    isSaving,
    lastSaved,
    newMilestoneIds,
    newDependencyIds,
    clearError,
    addTeamMember,
    updateTeamMember,
    deleteTeamMember,
    reorderTeamMembers,
    addProject,
    updateProject,
    deleteProject,
    addMilestone,
    updateMilestone,
    deleteMilestone,
    addDependency,
    removeDependency,
    updateDependency,
    addLeaveBlock,
    updateLeaveBlock,
    deleteLeaveBlock,
    addPeriodMarker,
    updatePeriodMarker,
    deletePeriodMarker
  };
}

import { act, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, RoadmapData } from '../../types';

// Saves and reads as they cross each other. A save's answer is held by the test.

let deliver: (data: RoadmapData, askedAt: number) => boolean;
vi.mock('../../api/roadmapApi', () => ({
  subscribeToRoadmap: vi.fn((onData: typeof deliver) => {
    deliver = onData;
    return Promise.resolve(() => {});
  }),
  subscribeToConnectionState: vi.fn(() => Promise.resolve(() => {})),
  setupConnectionLifecycle: () => () => {},
  forceReconnect: vi.fn(async () => {}),
  saveRoadmap: vi.fn(),
  updateProjectAtPath: vi.fn(),
  updateMilestoneAtPath: vi.fn(),
  updateDependencyAtPath: vi.fn(),
  updateTeamMemberAtPath: vi.fn(),
  updateLeaveBlockAtPath: vi.fn(),
  batchUpdate: vi.fn(),
}));

const api = await import('../../api/roadmapApi');
const { useRoadmap } = await import('../useRoadmap');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOLD = 'That change could not be saved, so it was undone. Check the connection and try again.';
// A 4xx is final, so the hook does not spend its retries on it.
const refused = () => new Error('Proxy PATCH failed: 403');
const project = (id: string, title = id) =>
  ({ id, title, owner: 'Ann', startDate: '2026-11-20', endDate: '2026-12-20', statusColor: '#888888', size: 'small', milestones: [] }) as Project;
const board = (a = 'a', b = 'b'): RoadmapData => ({
  projects: [project('a', a), project('b', b)],
  teamMembers: [{ id: 'm', name: 'Ann', jobTitle: 'x' }],
  dependencies: [],
  leaveBlocks: [],
  periodMarkers: [],
});

let hook: ReturnType<typeof useRoadmap>;
let root: Root;
const titles = () => hook.data.projects.map((p) => p.title);
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** A save whose answer the test gives. */
function held(call: (...args: never[]) => Promise<void>) {
  let done = () => {};
  let fail: (err: Error) => void = () => {};
  vi.mocked(call).mockReturnValueOnce(new Promise<void>((ok, no) => { done = ok; fail = no; }));
  return { done: () => done(), fail: () => fail(refused()) };
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  for (const save of [api.updateProjectAtPath, api.updateTeamMemberAtPath, api.batchUpdate]) vi.mocked(save).mockReset().mockResolvedValue();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  root = createRoot(document.createElement('div'));
  const Probe = () => {
    const live = useRoadmap();
    useEffect(() => { hook = live; });
    return null;
  };
  await act(async () => root.render(createElement(Probe)));
  await later(2_000);
  await act(async () => { deliver(board(), Date.now()); });
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('a save that fails', () => {
  it('undoes only its own change, and says so', async () => {
    const one = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    act(() => { void hook.updateProject('b', { title: 'b2' }); });
    await later(500);
    expect(titles()).toEqual(['a2', 'b2']);
    await act(async () => one.fail());
    expect(titles()).toEqual(['a', 'b2']);
    expect(hook.saveError).toBe(TOLD);
    expect(api.forceReconnect).toHaveBeenCalledTimes(1);
  });

  it('puts the same words to whoever asked for it', async () => {
    const one = held(api.updateTeamMemberAtPath);
    let err: unknown;
    act(() => { hook.updateTeamMember('m', { jobTitle: 'y' }).catch((e) => { err = e; }); });
    await act(async () => one.fail());
    expect((err as Error).message).toBe(TOLD);
    expect(hook.data.teamMembers[0].jobTitle).toBe('x');
  });

  it('lets the next snapshot in even when it equals the last one applied', async () => {
    const one = held(api.updateProjectAtPath);
    const two = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    act(() => { void hook.updateProject('a', { title: 'a3' }); });
    await later(500);
    await act(async () => one.fail());
    await act(async () => two.fail());
    expect(titles()).toEqual(['a', 'b']);
    await later(2_000);
    await act(async () => { expect(deliver(board(), Date.now())).toBe(true); });
    expect(titles()).toEqual(['a', 'b']);
  });

  it('control: one that succeeds is kept, with nothing said', async () => {
    const one = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    await act(async () => one.done());
    expect(titles()).toEqual(['a2', 'b']);
    expect(hook.saveError).toBeNull();
    expect(api.forceReconnect).not.toHaveBeenCalled();
  });
});

describe('saves that fail one after another', () => {
  const dates = () => [hook.data.projects[0].startDate, hook.data.projects[0].endDate];

  it('leave no title that never reached the server', async () => {
    const one = held(api.updateProjectAtPath);
    const two = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    act(() => { void hook.updateProject('a', { title: 'a3' }); });
    await later(500);
    await act(async () => one.fail());
    expect(titles()).toEqual(['a3', 'b']);
    await act(async () => two.fail());
    expect(titles()).toEqual(['a', 'b']);
  });

  it.each([
    ['before', false],
    ['after', true],
  ])('leave both dates as saved when the second edit is sent %s the first fails', async (_, sentFirst) => {
    const one = held(api.updateProjectAtPath);
    const two = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { startDate: '2026-11-21' }); });
    await later(500);
    act(() => { void hook.updateProject('a', { endDate: '2026-12-21' }); });
    if (sentFirst) await later(500);
    await act(async () => one.fail());
    if (!sentFirst) await later(500);
    expect(dates()).toEqual(['2026-11-20', '2026-12-21']);
    // Only what the second edit changed is sent.
    expect(vi.mocked(api.updateProjectAtPath).mock.calls[1][1]).toEqual({ endDate: '2026-12-21' });
    await act(async () => two.fail());
    expect(dates()).toEqual(['2026-11-20', '2026-12-20']);
  });

  it('bring back a deleted project as it was saved, not as an edit that failed', async () => {
    const one = held(api.updateProjectAtPath);
    const two = held(api.batchUpdate);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    let err: unknown;
    act(() => { hook.deleteProject('a').catch((e) => { err = e; }); });
    await act(async () => one.fail());
    await act(async () => two.fail());
    expect((err as Error).message).toBe(TOLD);
    expect(titles()).toEqual(['a', 'b']);
  });

  it('do not bring back a project deleted again since', async () => {
    const deleted = held(api.batchUpdate);
    const edited = held(api.updateProjectAtPath);
    let err: unknown;
    act(() => { hook.deleteProject('b').catch((e) => { err = e; }); });
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    await act(async () => deleted.fail());
    expect((err as Error).message).toBe(TOLD);
    expect(titles()).toEqual(['a2', 'b']);
    await act(async () => hook.deleteProject('b'));
    await act(async () => edited.fail());
    expect(titles()).toEqual(['a']);
  });

  it('do not touch a change made before the one that failed', async () => {
    const one = held(api.updateProjectAtPath);
    const two = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    act(() => { void hook.updateProject('a', { title: 'a' }); });
    await later(500);
    await act(async () => two.fail());
    expect(titles()).toEqual(['a2', 'b']);
    await act(async () => one.fail());
    expect(titles()).toEqual(['a', 'b']);
  });

  it('control: after one that saved, a failure goes back to what it saved', async () => {
    const one = held(api.updateProjectAtPath);
    const two = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    act(() => { void hook.updateProject('a', { title: 'a3' }); });
    await later(500);
    await act(async () => one.done());
    await act(async () => two.fail());
    expect(titles()).toEqual(['a2', 'b']);
  });
});

describe('a snapshot', () => {
  it('is turned away while a save is out and for 1.5 s after, then taken', async () => {
    const one = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    await act(async () => { expect(deliver(board('a', 'mate'), Date.now())).toBe(false); });
    expect(titles()).toEqual(['a2', 'b']);
    await act(async () => one.done());
    await later(1_400);
    await act(async () => { expect(deliver(board('a2', 'mate'), Date.now())).toBe(false); });
    await later(200);
    await act(async () => { expect(deliver(board('a2', 'mate'), Date.now())).toBe(true); });
    expect(titles()).toEqual(['a2', 'mate']);
  });

  it('asked for before the save settled is turned away however late it lands', async () => {
    const one = held(api.updateProjectAtPath);
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(500);
    const askedAt = Date.now();
    await later(100);
    await act(async () => one.done());
    await later(5_000);
    await act(async () => { expect(deliver(board(), askedAt)).toBe(false); });
    expect(titles()).toEqual(['a2', 'b']);
  });
});

describe('an edit still waiting to be sent', () => {
  it.each([
    ['closes', () => window.dispatchEvent(new Event('pagehide'))],
    ['is hidden', () => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    }],
  ])('goes at once when the page %s', async (_, leave) => {
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(50);
    expect(api.updateProjectAtPath).not.toHaveBeenCalled();
    await act(async () => { leave(); });
    expect(api.updateProjectAtPath).toHaveBeenCalledTimes(1);
  });

  it('waits its 400 ms when the page is shown', async () => {
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(api.updateProjectAtPath).not.toHaveBeenCalled();
    await later(450);
    expect(api.updateProjectAtPath).toHaveBeenCalledTimes(1);
  });
});

describe('a project stored with the old EPR flag', () => {
  beforeEach(async () => {
    const flagged = { ...project('a'), epr: true, tags: ['Clinical'] };
    await act(async () => { deliver({ ...board(), projects: [flagged, project('b')] }, Date.now()); });
  });

  it('loads carrying the EPR tag', () => {
    expect(hook.data.projects[0].tags).toEqual(['Clinical', 'EPR']);
  });

  it('loads carrying the EPR tag on a board that fails validation too', async () => {
    const invalid = { ...project('c'), startDate: '2027-01-01', epr: true, tags: ['Clinical'] };
    await act(async () => { deliver({ ...board(), projects: [invalid, project('b')] }, Date.now()); });
    expect(hook.data.projects[0].tags).toEqual(['Clinical', 'EPR']);
  });

  it('writes its tags in the same save that clears the flag', async () => {
    act(() => { void hook.updateProject('a', { epr: undefined }); });
    await later(450);
    expect(vi.mocked(api.updateProjectAtPath).mock.calls[0]).toEqual(['a', { epr: null, tags: ['Clinical', 'EPR'] }]);
  });

  it('loses EPR when the tag was removed in that save', async () => {
    act(() => { void hook.updateProject('a', { epr: undefined, tags: ['Clinical'] }); });
    await later(450);
    expect(vi.mocked(api.updateProjectAtPath).mock.calls[0]).toEqual(['a', { epr: null, tags: ['Clinical'] }]);
  });

  it('control: a save that leaves the flag alone does not write the tags', async () => {
    act(() => { void hook.updateProject('a', { title: 'a2' }); });
    await later(450);
    expect(vi.mocked(api.updateProjectAtPath).mock.calls[0]).toEqual(['a', { title: 'a2' }]);
  });
});

describe('a project stored with the old flag set to false', () => {
  it('clears it without rewriting its tags', async () => {
    const unflagged = { ...project('a'), epr: false, tags: ['Clinical'] };
    await act(async () => { deliver({ ...board(), projects: [unflagged, project('b')] }, Date.now()); });
    expect(hook.data.projects[0].tags).toEqual(['Clinical']);
    act(() => { void hook.updateProject('a', { epr: undefined }); });
    await later(450);
    expect(vi.mocked(api.updateProjectAtPath).mock.calls[0]).toEqual(['a', { epr: null }]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlugsMatch, SlugsRoom } from '../api/slugsApi';
import { choicesOf, DEFAULT_SETTINGS, encodeSettings, settingsOf, stamped } from '../components/slugs/slugsSync';

vi.mock('../api/slugsApi', async (actual) => ({
  ...(await actual<typeof import('../api/slugsApi')>()),
  joinRoom: vi.fn(async () => {}),
  getRoom: vi.fn(),
  putSeat: vi.fn(async () => {}),
  setSettings: vi.fn(async () => {}),
  setReady: vi.fn(async () => {}),
}));

// The lobby pictures every map: two dozen lands to build, seconds of work these tests are not about, on a canvas jsdom lacks.
vi.mock('../components/slugs/MapPicker', () => ({ MapPicker: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const lobby = (set?: string, status: SlugsMatch['status'] = 'waiting'): SlugsRoom => ({
  m: {
    status,
    createdAt: 0,
    seed: 0,
    game: 0,
    players: { a: { sessionId: 'session-a', name: 'Ann' }, b: { sessionId: 'session-b', name: 'Bob' } },
    ...(set !== undefined && { set }),
  },
});

const choices = { ...choicesOf(DEFAULT_SETTINGS), perTeam: 2 };
let close: (() => void) | null = null;

/** A page of its own: its modules are made again, as in another tab. */
async function page(room: SlugsRoom) {
  vi.resetModules();
  const { act, createElement } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const api = await import('../api/slugsApi');
  const { SlugsLobby } = await import('../components/slugs/SlugsLobby');
  for (const call of [api.joinRoom, api.setSettings, api.getRoom] as const) vi.mocked(call).mockClear();
  // Each read is a room of its own, as one parsed from an answer is.
  vi.mocked(api.getRoom).mockImplementation(async () => structuredClone(room));
  vi.mocked(api.setSettings).mockImplementation(async (_code, _session, set) => {
    room.m.set = set;
  });
  const box = document.body.appendChild(document.createElement('div'));
  const root = createRoot(box);
  close = () => {
    act(() => root.unmount());
    box.remove();
  };
  window.history.replaceState(null, '', '/?slugs=QX7Z');
  const show = () =>
    act(async () => root.render(createElement(SlugsLobby, { onStart: () => {}, onBack: () => {}, inviteCode: 'QX7Z', choices, onChoices: () => {} })));
  return { act, api, box, show };
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  close?.();
  close = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const go = async (act: typeof import('react').act, ms: number) => {
  for (let i = 0; i < 4; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(ms / 4)));
};

describe('a room whose first settings never landed', () => {
  const mine = stamped(encodeSettings(settingsOf(choices)));

  it('is given its host’s own setup', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-a');
    const { act, api, show } = await page(lobby());
    await show();
    await go(act, 40);
    expect(vi.mocked(api.setSettings).mock.calls).toEqual([['QX7Z', 'session-a', mine]]);
  });

  it('is given it again after a try that failed, and no more once it took', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-a');
    const { act, api, box, show } = await page(lobby());
    vi.mocked(api.setSettings).mockRejectedValueOnce(new Error('The room could not be reached.'));
    await show();
    await go(act, 40);
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    expect(box.textContent).toContain('The room could not be reached.');
    await go(act, 10_000);
    expect(vi.mocked(api.setSettings).mock.calls).toEqual([
      ['QX7Z', 'session-a', mine],
      ['QX7Z', 'session-a', mine],
    ]);
    await go(act, 20_000);
    expect(api.setSettings).toHaveBeenCalledTimes(2);
  });

  it('is not tried again when the lobby is closed before the next try', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-a');
    const { act, api, show } = await page(lobby());
    vi.mocked(api.setSettings).mockRejectedValueOnce(new Error('The room could not be reached.'));
    await show();
    await go(act, 40);
    close!();
    close = null;
    await go(act, 20_000);
    expect(api.setSettings).toHaveBeenCalledTimes(1);
  });

  it('is not tried again when a try fails after the lobby is closed', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-a');
    const { act, api, show } = await page(lobby());
    let fail: (err: Error) => void = () => {};
    vi.mocked(api.setSettings).mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await show();
    await go(act, 40);
    close!();
    close = null;
    fail(new Error('late'));
    await go(act, 20_000);
    expect(api.setSettings).toHaveBeenCalledTimes(1);
  });

  it('is left alone by its guest', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-b');
    const { act, api, show } = await page(lobby());
    await show();
    await go(act, 40);
    expect(api.setSettings).not.toHaveBeenCalled();
  });

  it('is left alone while a game is on in it', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-a');
    const { act, api, show } = await page(lobby(undefined, 'playing'));
    await show();
    await go(act, 40);
    expect(api.setSettings).not.toHaveBeenCalled();
  });
});

describe('who a page joins as', () => {
  const joinedAs = async () => {
    const { act, api, show } = await page(lobby(stamped('')));
    await show();
    await go(act, 40);
    const [, sessionId, name] = vi.mocked(api.joinRoom).mock.calls[0];
    close!();
    close = null;
    return { sessionId, name };
  };

  it('has a name the room can hold, however long the one the app keeps', async () => {
    sessionStorage.setItem('roadmap-user-id', 'session-b');
    sessionStorage.setItem('roadmap-user-name', 'N'.repeat(51));
    expect(await joinedAs()).toEqual({ sessionId: 'session-b', name: 'N'.repeat(16) });
  });

  it('is its own on each page with nothing stored', async () => {
    const [one, other] = [await joinedAs(), await joinedAs()];
    expect(one.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(one.sessionId).not.toBe(other.sessionId);
  });

  it('is its own on each page with storage blocked', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const [one, other] = [await joinedAs(), await joinedAs()];
    expect(one).toEqual({ sessionId: expect.stringMatching(/^[0-9a-f-]{36}$/), name: 'Player' });
    expect(one.sessionId).not.toBe(other.sessionId);
  });
});

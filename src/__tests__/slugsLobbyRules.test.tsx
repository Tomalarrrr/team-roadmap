import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlugsMatch, SlugsRoom } from '../api/slugsApi';

// A room set up on other rules than this client's cannot be played here. The
// host moves it onto their own, and a guest cannot be ready for it, so the host
// cannot start a game the two of them would play differently.

vi.mock('../api/slugsApi', async (actual) => ({
  ...(await actual<typeof import('../api/slugsApi')>()),
  createRoom: vi.fn(async () => 'QX7Z'),
  joinRoom: vi.fn(async () => {}),
  getRoom: vi.fn(),
  putSeat: vi.fn(async () => {}),
  setSettings: vi.fn(async () => {}),
  setReady: vi.fn(async () => {}),
  vacateSeat: vi.fn(async () => {}),
}));

// jsdom has no 2D canvas for the lobby's map pictures.
vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  paintMapThumb: () => {},
}));

const api = await import('../api/slugsApi');
const { AnswerError } = await import('../api/answer');
const { Refused } = await import('../api/lanes');
const { TimeoutError } = await import('../utils/fetchWithTimeout');
const { SlugsLobby } = await import('../components/slugs/SlugsLobby');
const { choicesOf, decodeSettings, DEFAULT_SETTINGS, RULES, sameRules, settingsOf, stamped } = await import('../components/slugs/slugsSync');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OTHER = (RULES % 9999) + 1;

const lobby = (set: string | undefined, ready = false): SlugsRoom => ({
  m: {
    status: 'waiting',
    createdAt: 0,
    seed: 0,
    game: 0,
    players: { a: { sessionId: 'session-a', name: 'Ann' }, b: { sessionId: 'session-b', name: 'Bob', ...(ready && { ready: true }) } },
    ...(set !== undefined && { set }),
  } satisfies SlugsMatch,
});

let box: HTMLDivElement;
let root: Root;

async function open(as: string, room: SlugsRoom, inviteCode: string | null = 'QX7Z', inLink = inviteCode !== null, answers = true) {
  sessionStorage.setItem('roadmap-user-id', as);
  // As SearchFilter does: the invite is read off the link it came in on.
  window.history.replaceState(null, '', inLink ? `/?slugs=${inviteCode}` : '/');
  if (answers) vi.mocked(api.getRoom).mockResolvedValue(room);
  box = document.createElement('div');
  document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => {
    root.render(createElement(SlugsLobby, {
      onStart: () => {},
      onBack: () => {},
      inviteCode,
      choices: choicesOf(DEFAULT_SETTINGS),
      onChoices: () => {},
    }));
  });
  // The join, then the first read of the room.
  await act(async () => {});
  await act(async () => {});
}

const button = (label: string) => [...box.querySelectorAll('button')].find((b) => b.textContent === label)!;

beforeEach(() => {
  vi.mocked(api.createRoom).mockClear();
  vi.mocked(api.setSettings).mockClear();
  vi.mocked(api.setReady).mockClear();
  vi.mocked(api.joinRoom).mockClear();
  sessionStorage.removeItem('slugs-room');
});

afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

describe('a new room', () => {
  it('is set up on this client’s rules', async () => {
    await open('session-a', lobby(undefined), null);
    await act(async () => button('Create a room').click());
    expect(api.createRoom).toHaveBeenCalledTimes(1);
    const set = vi.mocked(api.createRoom).mock.calls[0][2];
    expect(sameRules(set)).toBe(true);
    expect(decodeSettings(set)).toEqual(settingsOf(choicesOf(DEFAULT_SETTINGS)));
  });
});

describe('a room on other rules', () => {
  it('is moved onto the host’s rules by the host, keeping its settings', async () => {
    await open('session-a', lobby(`perTeam=2;rules=${OTHER}`, true));
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    expect(api.setSettings).toHaveBeenCalledWith('QX7Z', 'session-a', `perTeam=2;rules=${RULES}`);
    expect(button('Start').disabled).toBe(true);
  });

  it('is moved by the host when it is from before rooms carried their rules', async () => {
    await open('session-a', lobby('perTeam=2'));
    expect(api.setSettings).toHaveBeenCalledWith('QX7Z', 'session-a', `perTeam=2;rules=${RULES}`);
  });

  it('is moved by the host when its settings never landed', async () => {
    await open('session-a', lobby(undefined));
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    expect(sameRules(vi.mocked(api.setSettings).mock.calls[0][2])).toBe(true);
  });

  it('is asked to move again at each read of it until it has', async () => {
    vi.useFakeTimers();
    vi.mocked(api.setSettings).mockRejectedValueOnce(new AnswerError('PUT failed: 502'));
    // A fresh copy each time, as the database sends.
    vi.mocked(api.getRoom).mockImplementation(async () => lobby(`perTeam=2;rules=${OTHER}`));
    await open('session-a', lobby(`perTeam=2;rules=${OTHER}`), 'QX7Z', true, false);
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    expect(box.querySelector('[role=alert]')!.textContent).toBe('Cannot reach the room. Check the connection and try again.');
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(api.setSettings).toHaveBeenCalledTimes(2);
    expect(box.querySelector('[role=alert]')).toBeNull();
    vi.useRealTimers();
  });

  it('is asked to move once at a time', async () => {
    vi.useFakeTimers();
    vi.mocked(api.setSettings).mockReturnValueOnce(new Promise(() => {}));
    vi.mocked(api.getRoom).mockImplementation(async () => lobby(`rules=${OTHER}`));
    await open('session-a', lobby(`rules=${OTHER}`), 'QX7Z', true, false);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('is left alone, and can be started, when it is on the host’s own rules', async () => {
    await open('session-a', lobby(stamped('perTeam=2'), true));
    expect(api.setSettings).not.toHaveBeenCalled();
    expect(button('Start').disabled).toBe(false);
  });

  it('cannot be readied by a guest, who is told why', async () => {
    await open('session-b', lobby(`perTeam=2;rules=${OTHER}`));
    expect(button('Ready').disabled).toBe(true);
    expect(box.textContent).toContain('The host has a different version of Slugs. Both of you reload the page.');
    expect(api.setSettings).not.toHaveBeenCalled();
  });

  it('can be readied by a guest on the host’s rules', async () => {
    await open('session-b', lobby(stamped('perTeam=2')));
    expect(button('Ready').disabled).toBe(false);
  });

  it('takes back a guest’s Ready given before the rules changed', async () => {
    await open('session-b', lobby(`perTeam=2;rules=${OTHER}`, true));
    expect(api.setReady).toHaveBeenCalledTimes(1);
    expect(api.setReady).toHaveBeenCalledWith('QX7Z', 'session-b', false);
  });

  it('asks for that Ready back again at the next read when the write failed', async () => {
    vi.useFakeTimers();
    vi.mocked(api.setReady).mockRejectedValueOnce(new AnswerError('PUT failed: 502'));
    vi.mocked(api.getRoom).mockImplementation(async () => lobby(`rules=${OTHER}`, true));
    await open('session-b', lobby(`rules=${OTHER}`, true), 'QX7Z', true, false);
    expect(api.setReady).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(api.setReady).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('keeps a guest’s Ready on the host’s rules', async () => {
    await open('session-b', lobby(stamped('perTeam=2'), true));
    expect(api.setReady).not.toHaveBeenCalled();
  });
});

describe('an invite link', () => {
  it('is joined, then taken off the address so a reload does not join it again', async () => {
    await open('session-b', lobby(stamped('perTeam=2')));
    expect(api.joinRoom).toHaveBeenCalledWith('QX7Z', 'session-b', 'Player');
    expect(window.location.search).toBe('');
    expect(sessionStorage.getItem('slugs-room')).toBe('QX7Z');
  });

  it('gives way to the room this tab was last in once it is off the address', async () => {
    sessionStorage.setItem('slugs-room', 'K2PD');
    await open('session-b', lobby(stamped('perTeam=2')), 'QX7Z', false);
    expect(api.joinRoom).toHaveBeenCalledTimes(1);
    expect(api.joinRoom).toHaveBeenCalledWith('K2PD', 'session-b', 'Player');
  });
});

describe('a room that cannot be reached', () => {
  const alert = () => box.querySelector('[role=alert]')?.textContent;
  const status = () => box.querySelector('[role=status]')?.textContent;
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([
    ['a filter’s page', new AnswerError('PUT slugs/QX7Z failed: 200, and the answer was not the database’s'), 'Cannot reach the room. Check the connection and try again.'],
    ['no answer in time', new TimeoutError(6000), 'Cannot reach the room. Check the connection and try again.'],
    ['no connection', new TypeError('Failed to fetch'), 'Cannot reach the room. Check the connection and try again.'],
    ['the database’s refusal', new Refused('PUT slugs/QX7Z failed: 401 (Permission denied)'), 'The room did not accept that. Reload the page and try again.'],
    ['a refusal written for a person', new Error('That room is full.'), 'That room is full.'],
  ])('says so in plain words after %s', async (_, err, words) => {
    await open('session-a', lobby(undefined), null);
    vi.mocked(api.createRoom).mockRejectedValueOnce(err);
    await act(async () => button('Create a room').click());
    expect(alert()).toBe(words);
    expect(button('Create a room').disabled).toBe(false);
  });

  it('is said to be still connecting after two seconds, and no longer once it answers', async () => {
    await open('session-a', lobby(undefined), null);
    let fail: (err: Error) => void = () => {};
    vi.mocked(api.createRoom).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    await act(async () => button('Create a room').click());
    await wait(1_900);
    expect(status()).toBeUndefined();
    await wait(200);
    expect(status()).toBe('Still connecting.');
    await act(async () => fail(new TimeoutError(6000)));
    expect(status()).toBeUndefined();
  });

  it('shows its code, then that it is retrying, and can be left', async () => {
    vi.mocked(api.getRoom).mockRejectedValue(new AnswerError('GET failed: 403'));
    await open('session-a', lobby(undefined), null, false, false);
    await act(async () => button('Create a room').click());
    expect(box.textContent).toContain('QX7Z');
    expect(status()).toBe('Opening the room.');
    await wait(3_000);
    expect(status()).toBe('Cannot reach the room. Retrying.');
    await act(async () => button('Leave room').click());
    expect(button('Create a room').disabled).toBe(false);
    expect(status()).toBeUndefined();
    await act(async () => button('Create a room').click());
    expect(status()).toBe('Opening the room.');
  });

  it('opens once it can be read', async () => {
    vi.mocked(api.getRoom).mockRejectedValue(new AnswerError('GET failed: 403'));
    await open('session-a', lobby(undefined), null, false, false);
    await act(async () => button('Create a room').click());
    await wait(3_000);
    vi.mocked(api.getRoom).mockResolvedValue(lobby(stamped(''), true));
    await wait(1_000);
    expect(button('Start').disabled).toBe(false);
  });
});

describe('a seat silent for over 90 seconds, seen from the lobby', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(api.vacateSeat).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  const wait = () => act(async () => {
    await vi.advanceTimersByTimeAsync(95_000);
  });

  it('is freed between games', async () => {
    await open('session-a', lobby(stamped('')));
    await wait();
    expect(vi.mocked(api.vacateSeat).mock.calls[0].slice(0, 2)).toEqual(['QX7Z', 'b']);
  });

  it('is left alone while a match is on', async () => {
    const { m } = lobby(stamped(''));
    const players = { ...m.players, c: { sessionId: 'session-c', name: 'Cat' } };
    await open('session-a', { m: { ...m, status: 'playing', game: 1, players, out: { a: 5 } } });
    await wait();
    expect(api.vacateSeat).not.toHaveBeenCalled();
  });
});

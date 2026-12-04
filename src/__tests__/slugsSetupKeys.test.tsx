import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';

// jsdom has no 2D canvas for the icons, portraits and map thumbnails setup shows.
vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  iconOf: () => '',
  portraitOf: () => '',
  paintMapThumb: () => {},
}));

// Setup starts loading the engine early, and Phaser probes a 2D canvas as it loads, which jsdom lacks.
vi.mock('../components/slugs/slugsScene', () => ({}));

const { SlugsGame } = await import('../components/slugs/SlugsGame');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The roadmap behind listens on document: [ and ] move a project's dates, Cmd+Backspace deletes it.
let host: HTMLDivElement;
let root: Root;
let onClose: Mock<() => void>;
let reached: string[];
const roadmap = (e: KeyboardEvent) => reached.push(`${e.metaKey ? 'Meta+' : ''}${e.key}`);

const press = (key: string, init: KeyboardEventInit = {}) =>
  act(() => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
  });

beforeEach(() => {
  reached = [];
  onClose = vi.fn<() => void>();
  document.addEventListener('keydown', roadmap);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(SlugsGame, { onClose, isSearchOpen: false })));
});

afterEach(async () => {
  // Still loading when the file ends, the engine would be fetched with the mock above already dropped.
  await vi.dynamicImportSettled();
  act(() => root.unmount());
  host.remove();
  document.removeEventListener('keydown', roadmap);
});

describe('keys on the Slugs setup screen', () => {
  it('keeps the roadmap’s shortcuts from the roadmap behind it', () => {
    press('[');
    press(']');
    press('Backspace', { metaKey: true });
    press('?');
    expect(reached).toEqual([]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('lets Cmd+K through to open search', () => {
    press('k', { metaKey: true });
    expect(reached).toEqual(['Meta+k']);
  });

  it('closes on Escape', () => {
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lets every key through to search when search is open over it', () => {
    act(() => root.render(createElement(SlugsGame, { onClose, isSearchOpen: true })));
    press('[');
    press('Escape');
    expect(reached).toEqual(['[', 'Escape']);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('the weapons setup starts on', () => {
  /** The setup as it is saved once the screen has opened on `saved`. */
  const opened = async (saved?: { options: Record<string, unknown> }) => {
    await vi.dynamicImportSettled();
    act(() => root.unmount());
    if (saved) localStorage.setItem('slugs-setup', JSON.stringify(saved));
    else localStorage.removeItem('slugs-setup');
    root = createRoot(host);
    act(() => root.render(createElement(SlugsGame, { onClose, isSearchOpen: false })));
    return JSON.parse(localStorage.getItem('slugs-setup')!).options;
  };

  afterEach(() => localStorage.removeItem('slugs-setup'));

  it('are all of them for a first game', async () => {
    expect(await opened()).toMatchObject({ weapons: 'all', sizes: 'mixed' });
  });

  it('are all of them for a setup saved before sizes, which keeps the rest', async () => {
    expect(await opened({ options: { weapons: 'classic', startHp: 150 } })).toMatchObject({ weapons: 'all', startHp: 150, sizes: 'mixed' });
  });

  it('are the classic ones where they were chosen since', async () => {
    expect(await opened({ options: { weapons: 'classic', sizes: 'same' } })).toMatchObject({ weapons: 'classic', sizes: 'same' });
  });
});

describe('the team name boxes', () => {
  const box = (n: number) => host.querySelector<HTMLInputElement>(`input[aria-label="Team ${n} name"]`)!;
  /** Open the setup on saved team names, against the computer. */
  const openedOn = async (names: string[]) => {
    await vi.dynamicImportSettled();
    act(() => root.unmount());
    localStorage.setItem('slugs-setup', JSON.stringify({ mode: 'cpu', names }));
    root = createRoot(host);
    act(() => root.render(createElement(SlugsGame, { onClose, isSearchOpen: false })));
  };

  afterEach(() => localStorage.removeItem('slugs-setup'));

  it('show a computer still called by its colour under a dealt name, and the player under their own', async () => {
    const { TEAM_NAME_IDEAS } = await import('../components/slugs/teamNames');
    await openedOn(['Red', 'Blue', 'Green']);
    expect(box(1).value).toBe('Red');
    expect(TEAM_NAME_IDEAS).toContain(box(2).value);
    expect(TEAM_NAME_IDEAS).toContain(box(3).value);
    expect(box(2).value).not.toBe(box(3).value);
  });

  it('keep a name typed for a computer', async () => {
    await openedOn(['Red', 'Clankers']);
    expect(box(2).value).toBe('Clankers');
  });
});

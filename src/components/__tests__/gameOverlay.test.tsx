import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../snake/SnakeGame', () => ({ SnakeGame: () => createElement('p', null, 'the game') }));

import { GameOverlay } from '../GameOverlay';
import { SearchFilter } from '../SearchFilter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let box: HTMLDivElement;
let root: Root;
const text = () => document.body.textContent!;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  Element.prototype.scrollIntoView ??= () => {};
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.restoreAllMocks();
});

describe('a game opened over the board', () => {
  const Game = () => createElement('p', null, 'the game');
  const show = (load: () => Promise<typeof Game>, onClose = () => {}) =>
    act(async () => root.render(createElement(GameOverlay, { name: 'Snake', load, onClose, isSearchOpen: false })));

  it('says it is loading, and can be closed meanwhile', async () => {
    const onClose = vi.fn();
    let land: (game: typeof Game) => void = () => {};
    await show(() => new Promise((done) => { land = done; }), onClose);
    expect(box.querySelector('[role=status]')!.textContent).toContain('Loading Snake');
    act(() => button('Close').click());
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => land(Game));
    expect(text()).toContain('the game');
    expect(box.querySelector('[role=status]')).toBeNull();
  });

  it('says when its files did not arrive, and asks for them again when it is next opened', async () => {
    const load = vi.fn<() => Promise<typeof Game>>().mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'));
    load.mockResolvedValue(Game);
    await show(load);
    expect(text()).toContain('Snake could not be loaded');
    await act(async () => root.render(null));
    await show(load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(text()).toContain('the game');
  });

  describe('with a stylesheet that had not arrived', () => {
    const link = (href: string) => {
      const el = document.createElement('link');
      el.rel = 'stylesheet';
      el.href = href;
      return document.head.appendChild(el);
    };
    const now = (href: string) => document.querySelector<HTMLLinkElement>(`link[href="${href}"]`)!;
    afterEach(() => document.querySelectorAll('link').forEach((el) => el.remove()));

    it('asks for it again, and opens once it has', async () => {
      const old = link('/assets/SlugsGame-a1.css');
      await show(async () => Game);
      const again = now('/assets/SlugsGame-a1.css');
      expect(again).not.toBe(old);
      expect(text()).toContain('Loading Snake');
      await act(async () => { again.dispatchEvent(new Event('load')); });
      expect(text()).toContain('the game');
    });

    it('says the game could not be loaded if it still does not arrive', async () => {
      link('/assets/SlugsGame-a1.css');
      await show(async () => Game);
      await act(async () => { now('/assets/SlugsGame-a1.css').dispatchEvent(new Event('error')); });
      expect(text()).toContain('Snake could not be loaded');
    });

    it('control: leaves one that did arrive, and one from elsewhere', async () => {
      const here = link('/assets/index-a1.css');
      Object.defineProperty(here, 'sheet', { value: { cssRules: [{}] } });
      const away = link('https://fonts.example/a.css');
      await show(async () => Game);
      expect(text()).toContain('the game');
      expect([now('/assets/index-a1.css'), now('https://fonts.example/a.css')]).toEqual([here, away]);
      expect(here.isConnected && away.isConnected).toBe(true);
    });
  });

  it('does not blame the network when the game itself broke', async () => {
    await show(async () => () => { throw new Error('broke'); });
    expect(text()).toContain('Snake stopped working');
    expect(text()).not.toContain('could not be loaded');
  });
});

describe('Ctrl+K', () => {
  const ctrlK = () => {
    const e = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true });
    act(() => { document.dispatchEvent(e); });
    return e;
  };
  const search = () => document.querySelector<HTMLInputElement>('input');

  it('opens search, but not over a game', async () => {
    vi.useFakeTimers();
    const props = { projects: [], onSearchChange: () => {}, onProjectSelect: () => {}, isLocked: false };
    await act(async () => root.render(createElement(SearchFilter, props)));
    expect(search()).toBeNull();
    ctrlK();
    expect(search()).not.toBeNull();
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      set.call(search(), 'snake');
      search()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    vi.useRealTimers();
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(text()).toContain('the game');
    }, 10_000);
    expect(search()).toBeNull();
    const e = ctrlK();
    expect(search()).toBeNull();
    expect(e.defaultPrevented).toBe(true);
  });
});

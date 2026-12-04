import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAP_DESIGN_IDS, MAP_DESIGNS } from '../slugsMaps';

// jsdom has no 2D canvas for the thumbnails.
vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  paintMapThumb: () => {},
}));

const { MapPicker } = await import('../components/slugs/MapPicker');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What a screen reader reads for a control named by its content: its text, less anything hidden from it. */
function spoken(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent!.trim();
}

describe('the map picker', () => {
  afterEach(() => vi.useRealTimers());

  it('names every tile by its map and nothing else', () => {
    // The pictures are built a task at a time; held back, they play no part in the names.
    vi.useFakeTimers();
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const onPick = vi.fn();
    act(() => root.render(createElement(MapPicker, { value: 'random', seed: 1, field: 'regular', ground: 'map', onPick })));

    const radios = [...host.querySelectorAll('[role="radio"]')];
    expect(radios.map(spoken)).toEqual(['Random', ...MAP_DESIGN_IDS.map((id) => MAP_DESIGNS[id].name)]);
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['true', ...MAP_DESIGN_IDS.map(() => 'false')]);

    act(() => (radios[1 + MAP_DESIGN_IDS.indexOf('forts')] as HTMLButtonElement).click());
    expect(onPick.mock.calls).toEqual([['forts']]);

    act(() => root.unmount());
    host.remove();
  });
});

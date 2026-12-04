// What the Slugs screen tests stand in for: the engine, the drawn menu pictures, the room and the pointer.

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { vi } from 'vitest';
import type { Mock } from 'vitest';
import type { GameDriver } from '../components/slugs/driver';
import type { OnlineDriver, OnlineStatus } from '../components/slugs/onlineDriver';
import type { startBattlefield } from '../components/slugs/slugsScene';
import type { Act, Input, SlugsOptions, SlugsState, WeaponId } from '../slugsGameLogic';

type BattlefieldHooks = Parameters<typeof startBattlefield>[1];

/** The hooks the screen started its engine with. */
export const engine: { hooks: BattlefieldHooks | null } = { hooks: null };

/** jsdom has no 2D canvas to paint with. */
export const noPictures = { iconOf: () => '', portraitOf: () => '', paintMapThumb: () => {} };

/** What the fake room hands the screen next. */
export const room: { next: OnlineDriver | null } = { next: null };

let host: HTMLDivElement;
let root: Root;
let clock = 0;
let saw: SlugsState;
export let onClose: Mock<() => void>;

/** The kind of main pointer the device has. */
export let pointer: 'coarse' | 'fine' = 'fine';

function stubBrowser(kind: 'coarse' | 'fine') {
  pointer = kind;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  window.matchMedia = ((query: string) => ({ matches: query.includes(pointer), addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
  HTMLElement.prototype.setPointerCapture = () => {};
  // A match is seeded from it, and an unlucky map puts a wall in front of the shot under test.
  vi.spyOn(Math, 'random').mockReturnValue(0.3);
}

/** Loaded before the first test, which on a busy machine would run out of time doing it. */
export const load = () => Promise.all([import('../components/slugs/slugsScene'), import('../components/slugs/SlugsGame')]);

export async function render(saved: string, kind: 'coarse' | 'fine' = 'fine') {
  stubBrowser(kind);
  localStorage.setItem('slugs-setup', saved);
  engine.hooks = null;
  clock = 0;
  onClose = vi.fn<() => void>();
  const { SlugsGame } = await import('../components/slugs/SlugsGame');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(SlugsGame, { onClose, isSearchOpen: false })));
}

export function cleanUp() {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
}

export const text = () => host.textContent;
export const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
export const button = (name: RegExp) => {
  const found = [...host.querySelectorAll('button')].find((b) => name.test(b.textContent ?? '') || name.test(b.getAttribute('aria-label') ?? ''));
  if (!found) throw new Error(`No button ${name} in: ${host.textContent}`);
  return found;
};
export const has = (name: RegExp) =>
  [...host.querySelectorAll('button')].some((b) => name.test(b.textContent ?? '') || name.test(b.getAttribute('aria-label') ?? ''));
export const click = (name: RegExp) => act(() => button(name).click());

/** Wait, outside the match's clock, for what the screen does on its own timers. */
export const wait = (ms: number) => act(async () => {
  await new Promise((done) => setTimeout(done, ms));
});

async function engineStarts() {
  for (let i = 0; i < 1000 && !engine.hooks; i++) await wait(20);
  if (!engine.hooks) throw new Error(`The engine was never started: ${host.textContent}`);
}

export const HOTSEAT = { mode: 'local', names: ['Ann', 'Bob'], perTeam: 2 };

export async function startMatch(saved: object = HOTSEAT, kind: 'coarse' | 'fine' = 'fine') {
  await render(JSON.stringify(saved), kind);
  click(/^Start the match/);
  await engineStarts();
  return run(20);
}

/** Play the match on, frame by frame as the engine would, until `stop` says so. */
export function run(ms: number, stop?: (s: SlugsState) => boolean): SlugsState {
  act(() => {
    for (let i = 0; i < ms; i += 20) {
      const hooks = engine.hooks!;
      clock += 20;
      saw = hooks.driver.tick(clock, hooks.input());
      hooks.delivered();
      hooks.frame(saw);
      if (stop?.(saw)) return;
    }
  });
  return saw;
}

/** Play on with the screen not yet shown what came of it, as a match online is for a moment. */
export function runUnseen(ms: number): void {
  const hooks = engine.hooks!;
  const { frame } = hooks;
  // A copy: the local driver goes on changing the state the screen holds.
  act(() => frame(structuredClone(saw)));
  hooks.frame = () => {};
  run(ms);
  hooks.frame = frame;
}

export function runTo(phase: SlugsState['phase']) {
  const s = run(60000, (at) => at.phase === phase);
  if (s.phase !== phase) throw new Error(`Never reached ${phase}: at ${s.phase}`);
  return s;
}

export const send = (a: Act) => act(() => engine.hooks!.act(a));

export function press(key: string, init: KeyboardEventInit = {}, type = 'keydown') {
  const e = new KeyboardEvent(type, { key, bubbles: true, cancelable: true, ...init });
  act(() => {
    (document.activeElement ?? document.body).dispatchEvent(e);
  });
  return e;
}
export const again = (key: string) => press(key, { repeat: true });
export const letGo = (key: string) => press(key, {}, 'keyup');

export function point(el: HTMLElement, type: string, init: { pointerType?: string } = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0 });
  Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: init.pointerType ?? 'mouse' } });
  act(() => {
    el.dispatchEvent(e);
  });
}

/** The keys the rules would be handed now. */
export const keysNow = () => engine.hooks!.input().keys;

export function arm(s: SlugsState, w: WeaponId) {
  s.teams.forEach((t) => {
    t.ammo[w] = 5;
  });
  send({ t: 'weapon', w });
  return run(40);
}

/** A match shared online, with this screen's player first of two, played here without a room. */
export function onlineMatch(local: GameDriver) {
  const status: OnlineStatus = { link: 'connected', paused: null, others: [], result: null, next: false };
  const leave = vi.fn(async () => {});
  const goOnWithout = vi.fn(async () => true);
  const driver = { ...local, mine: [0], hold: undefined, status: () => ({ ...status }), leave, goOnWithout } as unknown as OnlineDriver;
  return { driver, status, leave, goOnWithout };
}

export async function startOnline(driver: OnlineDriver) {
  room.next = driver;
  await render(JSON.stringify({ mode: 'online', names: ['Me', 'Them'], perTeam: 2 }));
  click(/^Make or join/);
  await engineStarts();
  return run(20);
}

// --- The scene, without Phaser ---

interface SceneLike {
  hooks: BattlefieldHooks;
  game: { canvas: HTMLCanvasElement };
  scale: { width: number; height: number };
  zoom: number;
  cx: number;
  cy: number;
  worldCam: object;
  overlay: object;
  drawRopeLine(): void;
  crosshair(g: object, x: number, y: number): void;
  pointer: { x: number; y: number } | null;
  state: SlugsState;
  boomAt: { x: number; y: number; t: number; sx: number; sy: number };
  listen(): void;
  drawOverlay(): void;
  handleEvents(events: SlugsState['events'], now: number): void;
  cameraGoal(now: number): { x: number; y: number; fast: boolean };
}

const made: { scene: SceneLike | null } = { scene: null };

export const fakePhaser = {
  Scene: class {},
  Game: class {
    constructor(config: { scene: SceneLike }) {
      made.scene = config.scene;
      engine.hooks = config.scene.hooks;
    }
    destroy() {}
  },
  AUTO: 0,
  Renderer: { WebGL: { WebGLRenderer: class {} } },
};

export async function makeScene(options: Partial<SlugsOptions> = {}) {
  stubBrowser('fine');
  const { startBattlefield } = await import('../components/slugs/slugsScene');
  const { localDriver } = await import('../components/slugs/localDriver');
  const { THEME_IDS } = await import('../components/slugs/slugThemes');
  const driver = localDriver(5, [{ name: 'A', control: 'human' }, { name: 'B', control: 'human' }], 2, options);
  const acts: Act[] = [];
  const menu = vi.fn();
  startBattlefield(document.createElement('div'), {
    driver, theme: THEME_IDS[0], input: () => ({ keys: 0 }), delivered() {}, act: (a) => acts.push(a), menu,
    hudCover: () => ({ top: 0, bottom: 0 }), replays: () => false, frame() {},
  });
  const scene = made.scene!;
  const canvas = document.createElement('canvas');
  canvas.setPointerCapture = () => {};
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 500 }) as DOMRect;
  Object.assign(scene, {
    game: { canvas }, scale: { width: 1000, height: 500 }, zoom: 1, cx: 900, cy: 300, worldCam: { setZoom() {}, setScroll() {} },
    fx: { event() {} }, zips: { event() {} }, fixtures: { event() {} }, land: { upload() {} },
  });
  let now = 1000;
  const tick = (input: Input = { keys: 0 }) => {
    scene.state = driver.tick((now += 20), input);
    // Only the events the camera listens to: the rest draw.
    scene.handleEvents(scene.state.events.filter((e) => e.k === 'turn'), now);
    scene.cameraGoal(now);
    return scene.state;
  };
  tick();
  const runScene = (stop: (s: SlugsState) => boolean) => {
    for (let i = 0; i < 6000; i++) if (stop(tick())) return scene.state;
    throw new Error(`Never got there: at ${scene.state.phase}`);
  };
  const mouse = (type: string, x: number, y: number, init: MouseEventInit & { id?: number } = {}) => {
    const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true, ...init });
    Object.defineProperty(e, 'pointerId', { value: init.id ?? 1 });
    canvas.dispatchEvent(e);
  };
  scene.listen();
  const armed = (w: WeaponId) => {
    runScene((s) => s.phase === 'turn');
    scene.state.teams.forEach((t) => {
      t.ammo[w] = 9;
    });
    tick({ keys: 0, act: { t: 'weapon', w } });
    acts.length = 0;
  };
  return { scene, acts, menu, mine: driver.mine, mouse, tick, armed, runTo: (phase: SlugsState['phase']) => runScene((s) => s.phase === phase), now: () => now };
}

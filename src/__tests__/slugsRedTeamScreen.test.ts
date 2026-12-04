import { act } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { localDriver } from '../components/slugs/localDriver';
import { THEME_IDS } from '../components/slugs/slugThemes';
import type { OnlineDriver, OnlineStatus } from '../components/slugs/onlineDriver';
import type { Seat } from '../api/slugsApi';
import { KEY } from '../slugsGameLogic';
import {
  HOTSEAT, again, arm, button, cleanUp, click, engine, find, has, keysNow, letGo, load, onClose, onlineMatch, point, press, render, room, run, runTo, runUnseen, send,
  startMatch, startOnline, text, wait,
} from './slugsRedTeamHelp';

vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  ...(await import('./slugsRedTeamHelp')).noPictures,
}));
vi.mock('phaser', async () => (await import('./slugsRedTeamHelp')).fakePhaser);
vi.mock('../components/slugs/SlugsLobby', async () => {
  const { useEffect } = await import('react');
  const { room } = await import('./slugsRedTeamHelp');
  function SlugsLobby({ onStart }: { onStart: (driver: OnlineDriver, info: { theme: string }) => void }) {
    useEffect(() => {
      const next = room.next;
      room.next = null;
      if (next) onStart(next, { theme: THEME_IDS[0] });
    });
    return null;
  }
  return { SlugsLobby, default: SlugsLobby };
});

vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

beforeAll(async () => {
  await load();
});
afterEach(cleanUp);

const QUESTION = /Leave this match\?/;
const asked = () => QUESTION.test(text() ?? '');
const weaponsUp = () => find('[aria-label="Weapons"][role="dialog"]') !== null;
const bodyRows = () => [...document.querySelectorAll('table tbody tr')].map((r) => [...r.children].map((c) => c.textContent));

describe('a key held down', () => {
  beforeEach(async () => {
    await startMatch();
  });

  it('does not fire the weapon its own press picked', () => {
    arm(runTo('turn'), 'dynamite');
    press('Tab');
    press(' ');
    run(40);
    expect(weaponsUp()).toBe(false);
    again(' ');
    const s = run(60);
    expect(s.phase).toBe('turn');
    expect(s.projs).toEqual([]);
    letGo(' ');
    press(' ');
    expect(run(60).projs.map((p) => p.kind)).toEqual(['dynamite']);
  });

  it('opens the weapons once', () => {
    runTo('turn');
    press('Tab');
    expect(again('Tab').defaultPrevented).toBe(true);
    expect(weaponsUp()).toBe(true);
  });

  it('asks the leave question once', () => {
    runTo('turn');
    press('Escape');
    expect(asked()).toBe(true);
    again('Escape');
    expect(asked()).toBe(true);
    press('Escape');
    expect(asked()).toBe(false);
  });

  it('opens the controls once', () => {
    runTo('turn');
    press('?');
    again('?');
    expect(find('[aria-label="Controls"][role="dialog"]')).not.toBeNull();
  });

  it('does not answer the end card, nor close setup behind it', () => {
    runTo('turn');
    send({ t: 'surrender' });
    runTo('over');
    run(40);
    expect(again('Enter').defaultPrevented).toBe(true);
    again('Escape');
    expect(has(/^Rematch/)).toBe(true);
    press('Escape');
    expect(has(/^Start the match/)).toBe(true);
    again('Escape');
    expect(onClose).not.toHaveBeenCalled();
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('still runs the panel’s cursor along', () => {
    runTo('turn');
    press('Tab');
    const at = () => document.activeElement?.getAttribute('data-weapon');
    const from = at();
    again('ArrowRight');
    expect(at()).not.toBe(from);
  });
});

describe('keys the player did not let go of', () => {
  beforeEach(async () => {
    await startMatch();
  });

  it('are let go when Cmd goes down, as macOS never says they were', () => {
    runTo('turn');
    press('ArrowRight');
    expect(keysNow()).toBe(KEY.right);
    press('Meta', { metaKey: true });
    expect(keysNow()).toBe(0);
  });

  const charging = () => {
    arm(runTo('turn'), 'bazooka');
    press(' ');
    const s = run(200);
    expect(s.charging).toBe(true);
    return s;
  };
  const lowered = (power = 0) => {
    const s = run(60);
    expect(s.charging).toBe(false);
    expect(s.power).toBe(power);
    expect(s.phase).toBe('turn');
    expect(s.projs).toEqual([]);
    const left = s.timeLeft;
    expect(run(200).timeLeft).toBe(left - 10);
  };

  it('lower the charge when the window loses the keyboard, and the turn clock runs on', () => {
    charging();
    window.dispatchEvent(new Event('blur'));
    lowered();
  });

  it('lower the charge when Cmd goes down', () => {
    charging();
    press('Meta', { metaKey: true });
    lowered();
  });

  it('lower the charge when the Fire pad’s touch is taken away', () => {
    arm(runTo('turn'), 'bazooka');
    point(button(/^Fire$/), 'pointerdown', { pointerType: 'touch' });
    expect(run(200).charging).toBe(true);
    point(button(/^Fire$/), 'pointercancel', { pointerType: 'touch' });
    lowered();
  });

  it('lower the charge when the leave question comes up', () => {
    charging();
    press('Escape');
    run(200);
    letGo(' ');
    click(/^Keep playing/);
    lowered();
  });

  it('lower a charge this screen has not been shown yet', () => {
    arm(runTo('turn'), 'bazooka');
    press(' ');
    runUnseen(200);
    window.dispatchEvent(new Event('blur'));
    lowered();
  });

  it('fire as usual when they are let go', () => {
    charging();
    letGo(' ');
    expect(run(40).projs).toHaveLength(1);
  });

  it('do not start a turn when the window loses the keyboard before one', () => {
    press(' ');
    window.dispatchEvent(new Event('blur'));
    expect(run(60).phase).toBe('ready');
  });
});

describe('the leave question', () => {
  beforeEach(async () => {
    await startMatch();
    runTo('turn');
  });

  it('puts the panel away and takes nothing from the field, the pads or the keys', () => {
    press('Tab');
    expect(weaponsUp()).toBe(true);
    click(/^Close Slugs/);
    run(40);
    expect(asked()).toBe(true);
    expect(weaponsUp()).toBe(false);
    engine.hooks!.menu();
    send({ t: 'skip' });
    point(button(/^Fire$/), 'pointerdown', { pointerType: 'touch' });
    click(/^Jump$/);
    expect(keysNow()).toBe(0);
    click(/^Keep playing/);
    const s = run(40);
    expect(s.phase).toBe('turn');
    expect(s.slugs[s.active].mode).toBe('stand');
    expect(s.charging).toBe(false);
    expect(weaponsUp()).toBe(true);
  });

  it('puts the controls away', () => {
    press('?');
    click(/^Close Slugs/);
    expect(asked()).toBe(true);
    expect(find('[aria-label="Controls"][role="dialog"]')).toBeNull();
  });

  it('takes the field’s acts again once answered', () => {
    press('Escape');
    click(/^Keep playing/);
    send({ t: 'skip' });
    expect(run(40).phase).toBe('settle');
  });

  it('takes no jump still waiting on a second press', async () => {
    press('Enter');
    press('Escape');
    await wait(300);
    click(/^Keep playing/);
    const s = run(40);
    expect(s.slugs[s.active].mode).toBe('stand');
  });
});

describe('the end card', () => {
  it('counts a surrendered team as gone once its slugs have popped', async () => {
    await startMatch({ mode: 'cpu', names: ['You', 'Cpu'], perTeam: 4, level: 1 });
    run(60000, (s) => s.phase === 'turn' && s.activeTeam === 0);
    send({ t: 'surrender' });
    run(40);
    runTo('over');
    run(20);
    expect(bodyRows()[0][3]).toBe('0 of 4');
  });

  it('counts a slug that pops with its health already gone', async () => {
    await startMatch({ ...HOTSEAT, perTeam: 4 });
    runTo('turn');
    send({ t: 'surrender' });
    const s = structuredClone(runTo('over'));
    const winner = s.winner!;
    const [slug] = s.teams[winner].slugs;
    const shown = (alive: boolean) => {
      act(() => engine.hooks!.frame({ ...s, events: [], slugs: s.slugs.map((x) => (x.id === slug ? { ...x, hp: 0, alive } : x)) }));
      return bodyRows()[winner][3];
    };
    expect(shown(true)).toBe('4 of 4');
    expect(shown(false)).toBe('3 of 4');
  });

  it('counts attacks, not the tools used on the way', async () => {
    await startMatch();
    const s = runTo('turn');
    const team = s.activeTeam;
    arm(s, 'jetpack');
    press(' ');
    run(40);
    letGo(' ');
    expect(run(100, (at) => at.slugs[at.active].mode === 'jet').slugs[s.active].mode).toBe('jet');
    press(' ');
    run(40);
    letGo(' ');
    run(2000, (at) => at.slugs[at.active].mode === 'stand');
    arm(s, 'bazooka');
    press(' ');
    run(100);
    letGo(' ');
    expect(run(40).projs.map((p) => p.kind)).toEqual(['shell']);
    run(60000, (at) => at.phase === 'turn' && at.activeTeam !== team);
    send({ t: 'surrender' });
    runTo('over');
    run(40);
    expect(bodyRows()[team][1]).toBe('1');
  });
});

describe('an online match', () => {
  const twoPlayers = (seed: number) =>
    onlineMatch(localDriver(seed, [{ name: 'Me', control: 'human' }, { name: 'Them', control: 'human' }], 2, {}));

  it('that ends with the leave question up shows its end card and gives up no seat', async () => {
    const m = twoPlayers(5);
    await startOnline(m.driver);
    const s = runTo('turn');
    press('Escape');
    expect(asked()).toBe(true);
    s.teams[0].slugs.forEach((id) => {
      s.slugs[id].hp = 0;
    });
    s.timeLeft = 1;
    runTo('over');
    run(40);
    expect(m.leave).not.toHaveBeenCalled();
    expect(asked()).toBe(false);
    expect(text()).toMatch(/Them wins/);
  });

  it('that is over leaves without a question', async () => {
    const m = twoPlayers(5);
    await startOnline(m.driver);
    runTo('turn');
    run(60000, (s) => s.phase === 'turn' && s.activeTeam === 0);
    send({ t: 'surrender' });
    runTo('over');
    run(40);
    click(/^Close Slugs/);
    expect(m.leave).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asked to go on without a stalled seat, takes nothing from the field, the pads or the keys', async () => {
    const m = twoPlayers(5);
    await startOnline(m.driver);
    runTo('turn');
    Object.assign(m.status, { others: [{ seat: 'b', name: 'Them', state: 'stalled', waited: true, mayGo: true }] });
    await wait(700);
    press('e');
    expect(find('[role="alertdialog"]')?.textContent).toMatch(/^End the match\?/);
    engine.hooks!.menu();
    send({ t: 'skip' });
    point(button(/^Fire$/), 'pointerdown', { pointerType: 'touch' });
    click(/^Jump$/);
    expect(keysNow()).toBe(0);
    expect(weaponsUp()).toBe(false);
    click(/^Keep waiting/);
    expect(find('[role="alertdialog"]')).toBeNull();
    const s = run(40);
    expect([s.phase, s.slugs[s.active].mode, s.charging]).toEqual(['turn', 'stand', false]);
    press('e');
    click(/^End the match$/);
    await wait(50);
    expect(m.goOnWithout.mock.calls).toEqual([['b']]);
  });

  const told = async (news: Partial<OnlineStatus>) => {
    const m = twoPlayers(5);
    await startOnline(m.driver);
    runTo('turn');
    Object.assign(m.status, news);
    await wait(700);
    return [...document.querySelectorAll('[class*="netNote"]')].map((n) => n.textContent);
  };
  const them = (state: 'here' | 'left', seat: Seat = 'b', name = 'Them') => ({ seat, name, state, waited: false, mayGo: false });

  it('says nothing about the room while all is well', async () => {
    expect(await told({ closed: false, away: false, others: [them('here')] })).toEqual([]);
  });

  it('says so when the room has closed, rather than that it is trying again', async () => {
    expect(await told({ closed: true, link: 'lost' })).toEqual(['The room has closed: this match cannot go on']);
  });

  it('says so when its own team was given to the computer', async () => {
    expect(await told({ away: true, others: [them('here')] })).toEqual(['You were away: the computer plays your team']);
  });

  it.each([
    ['they left', 'a', [them('left')], 'Them left the match: you win'],
    ['nobody left and they won', 'b', [them('here')], 'The match is over: Them wins'],
    ['nobody left and this player won', 'a', [them('here')], 'The match is over: you win'],
    ['nobody left and nobody won', 'draw', [them('here')], 'The match is over: a draw'],
    ['one of two left earlier and the other won', 'c', [them('left'), them('here', 'c', 'Third')], 'The match is over: Third wins'],
  ] as const)('decided away from this screen, when %s, says only what is so', async (_, winner, others, title) => {
    await told({ others: [...others], result: { winner, forfeit: true, ended: false, mine: winner === 'a' } });
    expect(find('[aria-label="Match over"] span')!.textContent).toBe(title);
  });

  it('starts without the question that was up in the one before', async () => {
    const m = twoPlayers(5);
    await startOnline(m.driver);
    runTo('turn');
    press('Escape');
    const second = twoPlayers(9);
    room.next = second.driver;
    m.status.next = true;
    await wait(700);
    await wait(100);
    run(20);
    expect(engine.hooks!.driver).toBe(second.driver);
    expect(asked()).toBe(false);
  });
});

describe('without a mouse', () => {
  const toFoot = () => {
    for (let i = 0; i < 12 && !document.activeElement?.closest('[data-foot]'); i++) press('ArrowDown');
    return document.activeElement;
  };

  it('Down past the last weapon reaches Skip and Right goes on to Surrender, which answer Enter and Space', async () => {
    await startMatch();
    runTo('turn');
    press('Tab');
    expect(toFoot()).toBe(button(/^Skip this turn/));
    expect(press('Enter').defaultPrevented).toBe(false);
    press('ArrowRight');
    expect(document.activeElement).toBe(button(/^Surrender/));
    expect(press(' ').defaultPrevented).toBe(false);
    expect(keysNow()).toBe(0);
    expect(press('ArrowLeft').defaultPrevented).toBe(true);
    (document.activeElement as HTMLElement).click();
    expect(run(60).phase).toBe('settle');
  });

  it('Up goes back from them to the weapon it came from', async () => {
    await startMatch();
    runTo('turn');
    press('Tab');
    let cell: Element | null = null;
    for (let i = 0; i < 12 && !document.activeElement?.closest('[data-foot]'); i++) {
      cell = document.activeElement;
      press('ArrowDown');
    }
    press('ArrowUp');
    expect(document.activeElement?.getAttribute('data-weapon')).toBe(cell!.getAttribute('data-weapon'));
  });

  it('Enter takes the automatic place, and the button says so', async () => {
    await startMatch({ ...HOTSEAT, options: { placing: 'players' } });
    const s = run(20);
    const first = s.placing.length;
    expect(has(/^Place it for me \(Enter\)$/)).toBe(true);
    press('Enter');
    expect(run(20).placing.length).toBe(first - 1);
  });
});

describe('placing', () => {
  it('has its own line in the weapons panel, and the clock it runs out on', async () => {
    await startMatch({ ...HOTSEAT, options: { placing: 'players' } });
    press('Tab');
    expect(find('[aria-label="Weapons"] p')!.textContent).toBe('Slugs are still being placed. Pick once your first turn starts.');
    expect(find('[aria-label$="seconds left in the turn"]')!.textContent).toBe('45');
    run(1000);
    expect(find('[aria-label$="seconds left in the turn"]')!.textContent).toBe('44');
  });

  it('marks no weapon as in hand, and the turn after marks one', async () => {
    await startMatch({ ...HOTSEAT, options: { placing: 'players' } });
    press('Tab');
    expect(find('[class*="weaponOn"]')).toBeNull();
    press('Tab');
    for (let i = 0; i < 12 && run(40).phase === 'place'; i++) press('Enter');
    expect(run(20).phase).toBe('ready');
    press('Tab');
    expect(find('[class*="weaponOn"]')!.getAttribute('data-weapon')).toBe('bazooka');
  });

  it('names no key on a touch screen', async () => {
    await startMatch({ ...HOTSEAT, options: { placing: 'players' } }, 'coarse');
    expect(has(/^Place it for me$/)).toBe(true);
  });
});

describe('touch', () => {
  const pads = () => find('[data-touch]') !== null;

  it('shows the pads from the start where a finger is the main pointer', async () => {
    await startMatch(HOTSEAT, 'coarse');
    expect(pads()).toBe(true);
  });

  it('shows the pads beside a mouse once a finger has been used, and not before', async () => {
    await startMatch();
    point(find('canvas') ?? find('[class*="field"]')!, 'pointerdown');
    expect(pads()).toBe(false);
    point(find('[class*="field"]')!, 'pointerdown', { pointerType: 'touch' });
    expect(pads()).toBe(true);
  });

  it('hops on Hop, and flips on two', async () => {
    await startMatch(HOTSEAT, 'coarse');
    runTo('turn');
    const sent = () => engine.hooks!.input().act;
    click(/^Hop$/);
    expect(sent()).toBeUndefined();
    await wait(300);
    expect(sent()).toEqual({ t: 'hop' });
    click(/^Hop$/);
    click(/^Hop$/);
    expect(sent()).toEqual({ t: 'flip' });
  });

  it('adds fine to an aim pad while Fine is on, and to nothing else', async () => {
    await startMatch(HOTSEAT, 'coarse');
    runTo('turn');
    click(/^Fine aim$/);
    expect(keysNow()).toBe(0);
    point(button(/^Aim up$/), 'pointerdown', { pointerType: 'touch' });
    expect(keysNow()).toBe(KEY.up | KEY.fine);
    point(button(/^Aim up$/), 'pointerup', { pointerType: 'touch' });
    run(20);
    point(button(/^Crawl left$/), 'pointerdown', { pointerType: 'touch' });
    expect(keysNow()).toBe(KEY.left);
    point(button(/^Crawl left$/), 'pointerup', { pointerType: 'touch' });
    run(20);
    click(/^Fine aim$/);
    point(button(/^Aim up$/), 'pointerdown', { pointerType: 'touch' });
    expect(keysNow()).toBe(KEY.up);
  });

  it('has no Controls button beside a keyboard, whose ? shows the keys', async () => {
    await startMatch();
    runTo('turn');
    press('Tab');
    expect(has(/^Controls$/)).toBe(false);
    press('?');
    expect(find('[aria-label="Controls"][role="dialog"]')!.textContent).not.toContain('tap twice');
  });

  it('opens its own controls from the weapons panel', async () => {
    await startMatch(HOTSEAT, 'coarse');
    runTo('turn');
    click(/^Weapons$/);
    click(/^Controls$/);
    expect(weaponsUp()).toBe(false);
    expect(find('[aria-label="Controls"][role="dialog"]')!.textContent).toContain('tap twice, backflip');
    click(/^Close$/);
    expect(find('[aria-label="Controls"][role="dialog"]')).toBeNull();
  });
});

describe('the browser’s own shortcuts', () => {
  beforeEach(async () => {
    await startMatch();
  });

  it('do not go back a page on Alt+Left, and still get Alt with other keys', () => {
    expect(press('ArrowLeft', { altKey: true }).defaultPrevented).toBe(true);
    expect(press('b', { altKey: true }).defaultPrevented).toBe(false);
  });

  it.each(['topBar', 'bottomBar'])('open no menu over the %s', (bar) => {
    const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    find(`[class*="${bar}"]`)!.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
  });
});

describe('setup', () => {
  it('opens on a saved null as if nothing were saved', async () => {
    await render('null');
    expect(has(/^Start the match/)).toBe(true);
  });
});

import { describe, expect, it, vi } from 'vitest';

// jsdom has no 2D canvas for the weapon icons the module draws on load.
vi.mock('../components/slugs/menuArt', async (actual) => ({
  ...(await actual<typeof import('../components/slugs/menuArt')>()),
  iconOf: () => '',
}));

const { withoutTeam } = await import('../components/slugs/SlugsGame');
const { computerTeamNames, dealTeamNames, TEAM_NAME_IDEAS } = await import('../components/slugs/teamNames');
const { setupsOf } = await import('../components/slugs/slugsSync');

describe('removing a team in setup', () => {
  it('renames the teams after it to the colours they now wear', () => {
    expect(withoutTeam(['Red', 'Blue', 'Green'], 1)).toEqual(['Red', 'Blue']);
    expect(withoutTeam(['Red', 'Blue', 'Green', 'Yellow'], 0)).toEqual(['Red', 'Blue', 'Green']);
  });

  it('keeps a name someone typed', () => {
    expect(withoutTeam(['Red', 'Blue', 'Slimers', 'Yellow'], 1)).toEqual(['Red', 'Slimers', 'Green']);
  });

  it('leaves the teams before the removed one alone', () => {
    expect(withoutTeam(['Red', 'Blue', 'Green'], 2)).toEqual(['Red', 'Blue']);
  });
});

describe('dealing team names', () => {
  it('gives every team a different name that fits the name box', () => {
    for (let seed = 1; seed <= 20; seed++) {
      let n = seed;
      const dealt = dealTeamNames(6, (left) => (n = (n * 16807) % 2147483647) % left);
      expect(new Set(dealt).size).toBe(6);
      for (const name of dealt) expect(TEAM_NAME_IDEAS).toContain(name);
    }
    expect(Math.max(...TEAM_NAME_IDEAS.map((name) => name.length))).toBeLessThanOrEqual(16);
    expect(new Set(TEAM_NAME_IDEAS).size).toBe(TEAM_NAME_IDEAS.length);
  });

  it('deals the idea the number lands on, and never one already dealt', () => {
    expect(dealTeamNames(3, () => 0)).toEqual(TEAM_NAME_IDEAS.slice(0, 3));
    expect(dealTeamNames(2, (left) => left - 1)).toEqual([TEAM_NAME_IDEAS[TEAM_NAME_IDEAS.length - 1], TEAM_NAME_IDEAS[TEAM_NAME_IDEAS.length - 2]]);
  });

  it('keeps a dealt name when a team is removed, as it does a typed one', () => {
    expect(withoutTeam(['Rot Squad', 'Blue', 'Moss Bosses'], 1)).toEqual(['Rot Squad', 'Moss Bosses']);
  });
});

describe('a computer’s team name', () => {
  it('is the same for a seed on every screen, differs between the computers of one match, and changes with the seed', () => {
    expect(computerTeamNames(12345, 6)).toEqual(computerTeamNames(12345, 6));
    expect(new Set(computerTeamNames(12345, 6)).size).toBe(6);
    const firsts = new Set(Array.from({ length: 40 }, (_, seed) => computerTeamNames(seed * 7919 + 1, 1)[0]));
    expect(firsts.size).toBeGreaterThan(15);
  });

  it('names the computers of an online match from its seed and leaves the players their own names', () => {
    const match = { seed: 99, players: { a: { sessionId: 's', name: 'Ann' } }, cpu: 'bc' };
    const teams = setupsOf(match, 3);
    const dealt = computerTeamNames(99, 3);
    expect(teams.map((t) => t.name)).toEqual(['Ann', dealt[1], dealt[2]]);
    expect(teams.map((t) => t.control)).toEqual(['human', 3, 3]);
    expect(setupsOf({ ...match, seed: 100 }, 3)[1].name).toBe(computerTeamNames(100, 3)[1]);
  });
});

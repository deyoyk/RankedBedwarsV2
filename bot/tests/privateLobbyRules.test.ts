import {
  assignTeam,
  balanceByElo,
  fillRandomly,
  fittingMaps,
  startingTeams,
  unplaced,
  type LobbyMap,
} from '../src/services/privateLobbyRules';

const aquarium: LobbyMap = { name: 'Aquarium', teams: ['RED', 'BLUE'], teamSize: 4 };
const archway: LobbyMap = { name: 'Archway', teams: ['RED', 'BLUE', 'GREEN', 'YELLOW'], teamSize: 4 };

describe('fittingMaps', () => {
  it('lists maps that hold everyone and leaves out broken or unknown ones', () => {
    const maps = fittingMaps([
      { name: 'Lighthouse', teams: ['RED', 'BLUE', 'GREEN', 'YELLOW', 'AQUA', 'WHITE', 'PINK', 'GRAY'], team_size: 2 },
      { name: 'Aquarium', teams: ['RED', 'BLUE'], team_size: 4 },
      { name: 'Tiny', teams: ['RED', 'BLUE'], team_size: 1 },
      { name: 'Broken', teams: ['RED', 'BLUE'], team_size: 4, missing_bed: true },
      { name: 'OldServer' },
    ], 8);
    expect(maps.map(m => m.name)).toEqual(['Aquarium', 'Lighthouse']);
    expect(maps[1].teamSize).toBe(2);
  });
});

describe('startingTeams', () => {
  const members = ['a', 'b', 'c', 'd'];

  it('spreads everyone evenly across the teams', () => {
    expect(startingTeams(members, aquarium)).toEqual([['a', 'c'], ['b', 'd']]);
  });

  it('reuses last time\'s teams when the same people play again', () => {
    expect(startingTeams(members, aquarium, { members: ['d', 'c', 'b', 'a'], teams: [['a', 'b'], ['c', 'd']] }))
      .toEqual([['a', 'b'], ['c', 'd']]);
  });

  it('ignores last time\'s teams once someone new is in the party', () => {
    expect(startingTeams(members, aquarium, { members: ['a', 'b', 'c', 'x'], teams: [['a', 'b'], ['c', 'x']] }))
      .toEqual([['a', 'c'], ['b', 'd']]);
  });

  it('ignores last time\'s teams when they don\'t fit this map', () => {
    expect(startingTeams(members, { name: 'Duo', teams: ['RED', 'BLUE'], teamSize: 1 },
      { members, teams: [['a', 'b'], ['c', 'd']] })).toEqual([['a'], ['b']]);
  });
});

describe('assignTeam', () => {
  it('moves the ticked players onto the team and off any other', () => {
    const teams = assignTeam([['a', 'b'], ['c', 'd']], 0, ['a', 'c'], 4);
    expect(teams).toEqual([['a', 'c'], ['d']]);
  });

  it('unticking someone leaves them unplaced', () => {
    const teams = assignTeam([['a', 'b'], ['c', 'd']], 0, ['a'], 4);
    expect(teams).toEqual([['a'], ['c', 'd']]);
    expect(unplaced(['a', 'b', 'c', 'd'], teams)).toEqual(['b']);
  });

  it('never fills a team past its size', () => {
    expect(assignTeam([[], []], 0, ['a', 'b', 'c'], 2)).toEqual([['a', 'b'], []]);
  });
});

describe('balanceByElo', () => {
  it('snake-drafts by Elo so the teams end up close', () => {
    const teams = balanceByElo([
      { id: 'a', elo: 1500 }, { id: 'b', elo: 1400 }, { id: 'c', elo: 1300 }, { id: 'd', elo: 1200 },
    ], 2, 4);
    expect(teams).toEqual([['a', 'd'], ['b', 'c']]);
  });

  it('spreads across every team of a bigger map', () => {
    const teams = balanceByElo([1, 2, 3, 4].map(n => ({ id: String(n), elo: n })), archway.teams.length, 4);
    expect(teams.map(t => t.length)).toEqual([1, 1, 1, 1]);
  });
});

describe('fillRandomly', () => {
  it('puts everyone unplaced onto the emptiest teams', () => {
    const teams = fillRandomly([['a'], []], ['a', 'b', 'c'], 4, () => 0);
    expect(unplaced(['a', 'b', 'c'], teams)).toEqual([]);
    expect(teams.map(t => t.length).sort()).toEqual([1, 2]);
  });
});

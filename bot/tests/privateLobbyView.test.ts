import { MessageFlags } from 'discord.js';
import { view, type Lobby } from '../src/services/PrivateLobby';

jest.mock('../src/models/Party', () => ({ __esModule: true, default: { updateOne: jest.fn() } }));
jest.mock('../src/models/User', () => ({ __esModule: true, default: { find: jest.fn() } }));

const lighthouse = {
  name: 'Lighthouse',
  teams: ['RED', 'BLUE', 'GREEN', 'YELLOW', 'AQUA', 'WHITE', 'PINK', 'GRAY'],
  teamSize: 2,
};

function lobby(overrides: Partial<Lobby> = {}): Lobby {
  const members = Array.from({ length: 16 }, (_, i) => ({ id: `u${i}`, ign: `player${i}`, elo: 1000 + i * 10 }));
  return {
    id: 'abc',
    leaderId: 'u0',
    partyId: 'p1',
    members,
    maps: [lighthouse, { name: 'Aquarium', teams: ['RED', 'BLUE'], teamSize: 8 }],
    teams: [],
    step: 'map',
    missing: [],
    results: [],
    createdAt: 0,
    ...overrides,
  };
}

type Json = { type?: number; custom_id?: string; components?: Json[]; accessory?: Json; disabled?: boolean; label?: string };

function flatten(node: Json): Json[] {
  const kids = [...(node.components ?? []), ...(node.accessory ? [node.accessory] : [])];
  return [node, ...kids.flatMap(flatten)];
}

function render(l: Lobby) {
  const v = view(l);
  const all = v.components.flatMap(c => flatten(c.toJSON() as Json));
  return { flags: v.flags, all, ids: all.map(c => c.custom_id).filter(Boolean) as string[] };
}

describe('private game box', () => {
  it('is a Components V2 message', () => {
    expect(render(lobby()).flags).toBe(MessageFlags.IsComponentsV2);
  });

  it('starts on the map step with the map dropdown and its buttons', () => {
    const { ids } = render(lobby());
    expect(ids).toEqual(['pvt:abc:map', 'pvt:abc:same', 'pvt:abc:random', 'pvt:abc:cancel']);
  });

  it('fits an 8-team map inside Discord\'s 40-component limit, one dropdown per team', () => {
    const teams = lighthouse.teams.map((_, i) => [`u${i * 2}`, `u${i * 2 + 1}`]);
    const { all, ids } = render(lobby({ step: 'teams', map: lighthouse, teams }));
    expect(all.length).toBeLessThanOrEqual(40);
    expect(ids.filter(id => id.startsWith('pvt:abc:team:'))).toHaveLength(8);
    expect(ids).toContain('pvt:abc:start');
  });

  it('won\'t start until two teams have players', () => {
    const teams = lighthouse.teams.map(() => [] as string[]);
    teams[0] = ['u0'];
    const start = render(lobby({ step: 'teams', map: lighthouse, teams })).all.find(c => c.custom_id === 'pvt:abc:start');
    expect(start?.disabled).toBe(true);
  });

  it('shows rematch buttons on the results and nothing to click while the game runs', () => {
    const map = { name: 'Aquarium', teams: ['RED', 'BLUE'], teamSize: 8 };
    const teams = [['u0'], ['u1']];
    expect(render(lobby({ step: 'started', map, teams })).ids).toEqual([]);
    const ended = render(lobby({
      step: 'ended', map, teams, winner: 0, seconds: 849,
      results: [{ ign: 'player0', team: 0, kills: 9, finals: 3, beds: 1 }, { ign: 'player1', team: 1, kills: 2, finals: 0, beds: 0 }],
    }));
    expect(ended.ids).toEqual(['pvt:abc:rematch', 'pvt:abc:swap', 'pvt:abc:back']);
  });

  it('offers to try again after a cancel', () => {
    const map = { name: 'Aquarium', teams: ['RED', 'BLUE'], teamSize: 8 };
    expect(render(lobby({ step: 'cancelled', map, teams: [['u0'], ['u1']], reason: 'u1 left.' })).ids)
      .toEqual(['pvt:abc:again', 'pvt:abc:back']);
  });
});

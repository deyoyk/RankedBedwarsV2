jest.mock('../src/services/PartyService', () => ({
  __esModule: true,
  PartyService: { validatePartyAccess: jest.fn() },
}));
jest.mock('../src/services/PrivateGameService', () => ({
  __esModule: true,
  PrivateGameService: { startDuel: jest.fn() },
}));
jest.mock('../src/models/User', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../src/models/Party', () => ({ __esModule: true, default: { findOne: jest.fn() } }));

import { party } from '../src/commands/queue/party';
import { duelMaps, RANDOM_MAP } from '../src/services/PartyDuel';
import { PartyService } from '../src/services/PartyService';
import { PrivateGameService } from '../src/services/PrivateGameService';
import User from '../src/models/User';
import Party from '../src/models/Party';

const validatePartyAccess = PartyService.validatePartyAccess as jest.Mock;
const startDuel = PrivateGameService.startDuel as jest.Mock;
const userFindOne = (User as unknown as { findOne: jest.Mock }).findOne;
const partyFindOne = (Party as unknown as { findOne: jest.Mock }).findOne;

const ME = 'leader-a';
const RIVAL = 'leader-b';
const MAPS = [
  { name: 'Aquarium', teams: ['RED', 'BLUE'], team_size: 2 },
  { name: 'Solo', teams: ['RED', 'BLUE', 'GREEN', 'YELLOW'], team_size: 1 },
  { name: 'Broken', teams: ['RED', 'BLUE'], team_size: 4, missing_bed: true },
];

function setUp(theirMembers = [RIVAL, 'y']) {
  validatePartyAccess.mockResolvedValue({ isValid: true, party: { partyId: 'A', leader: ME, members: [ME, 'x'] } });
  userFindOne.mockReturnValue({
    collation: () => ({ select: () => ({ lean: () => Promise.resolve({ discordId: 'y', ign: 'Bee', partyId: 'B' }) }) }),
  });
  partyFindOne.mockReturnValue({ lean: () => Promise.resolve({ partyId: 'B', leader: RIVAL, members: theirMembers }) });
}

function command() {
  const handlers: Record<string, (i: any) => Promise<void>> = {};
  const message = {
    createMessageComponentCollector: jest.fn(() => ({
      on: (event: string, fn: (i: any) => Promise<void>) => { handlers[event] = fn; },
      stop: jest.fn(),
    })),
    edit: jest.fn().mockResolvedValue({}),
  };
  const interaction = {
    user: { id: ME },
    guild: { id: 'g' },
    options: { getSubcommand: () => 'duel', getString: () => 'bee', getUser: () => null },
    reply: jest.fn().mockResolvedValue(message),
  } as any;
  return { interaction, message, handlers };
}

function component(customId: string, userId: string, values?: string[]) {
  return {
    customId, values, user: { id: userId },
    isStringSelectMenu: () => values !== undefined,
    update: jest.fn().mockResolvedValue({}),
    reply: jest.fn().mockResolvedValue({}),
  } as any;
}

const ws = { getAllMaps: () => MAPS } as any;
const text = (x: unknown) => JSON.stringify(x);

describe('/party duel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('offers only maps where each party fits on one team', () => {
    expect(duelMaps(MAPS as any, 2, 2).map(m => m.name)).toEqual(['Aquarium']);
    expect(duelMaps(MAPS as any, 1, 1).map(m => m.name)).toEqual(['Aquarium', 'Solo']);
  });

  it('lets the challenger pick the map, then starts the duel there when the other leader accepts', async () => {
    setUp();
    startDuel.mockResolvedValue({ success: true, map: 'Aquarium' });
    const { interaction, message, handlers } = command();

    await party(interaction, ws);
    expect(text(interaction.reply.mock.calls[0][0].components.map((c: any) => c.toJSON()))).toContain('Aquarium');

    const pick = component('duel_map', ME, ['Aquarium']);
    await handlers.collect(pick);
    expect(text(pick.update.mock.calls[0][0].embeds.map((e: any) => e.toJSON()))).toContain('duel on **Aquarium**');

    await handlers.collect(component('duel_accept', RIVAL));
    expect(startDuel).toHaveBeenCalledWith('A', 'B', ws, { map: 'Aquarium' });
    expect(text(message.edit.mock.calls[0][0].embeds.map((e: any) => e.toJSON()))).toContain('is starting');
  });

  it('a random pick leaves the map to the server', async () => {
    setUp();
    startDuel.mockResolvedValue({ success: true, map: 'Solo' });
    const { interaction, handlers } = command();
    await party(interaction, ws);

    await handlers.collect(component('duel_map', ME, [RANDOM_MAP]));
    await handlers.collect(component('duel_accept', RIVAL));

    expect(startDuel).toHaveBeenCalledWith('A', 'B', ws, {});
  });

  it('only the challenged leader can accept, and only the challenger picks the map', async () => {
    setUp();
    const { interaction, handlers } = command();
    await party(interaction, ws);

    const wrongPicker = component('duel_map', 'x', ['Aquarium']);
    await handlers.collect(wrongPicker);
    expect(wrongPicker.update).not.toHaveBeenCalled();

    await handlers.collect(component('duel_map', ME, ['Aquarium']));
    const stranger = component('duel_accept', 'x');
    await handlers.collect(stranger);
    expect(stranger.update).not.toHaveBeenCalled();
    expect(text(stranger.reply.mock.calls)).toContain('can answer this duel');
    expect(startDuel).not.toHaveBeenCalled();
  });

  it('a decline ends the request without starting anything', async () => {
    setUp();
    const { interaction, handlers } = command();
    await party(interaction, ws);
    await handlers.collect(component('duel_map', ME, ['Aquarium']));

    const no = component('duel_decline', RIVAL);
    await handlers.collect(no);

    expect(startDuel).not.toHaveBeenCalled();
    expect(text(no.update.mock.calls[0][0].embeds.map((e: any) => e.toJSON()))).toContain('declined');
  });

  it('refuses parties of different sizes before showing any maps', async () => {
    setUp([RIVAL, 'y', 'z']);
    const { interaction } = command();

    await party(interaction, ws);

    expect(text(interaction.reply.mock.calls)).toContain('different sizes (2 vs 3)');
    expect(interaction.reply.mock.calls[0][0].components ?? []).toHaveLength(0);
  });
});

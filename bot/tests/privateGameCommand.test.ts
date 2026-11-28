jest.mock('../src/services/PartyService', () => ({
  __esModule: true,
  PartyService: {
    INVITE_TIMEOUT: 300000,
    createParty: jest.fn(),
    inviteToParty: jest.fn(),
    leaveParty: jest.fn(),
    getPartyInfo: jest.fn(),
    disbandParty: jest.fn(),
    kickFromParty: jest.fn(),
    promoteToLeader: jest.fn(),
    updatePartySettings: jest.fn(),
    listPublicParties: jest.fn(),
    joinParty: jest.fn(),
    validatePartyAccess: jest.fn(),
  },
}));
jest.mock('../src/services/PrivateGameService', () => ({
  __esModule: true,
  PrivateGameService: {
    startPrivateGame: jest.fn(),
    cancelPrivateGame: jest.fn(),
  },
}));

jest.mock('../src/models/User', () => ({
  __esModule: true,
  default: {
    find: jest.fn(() => ({
      select: () => ({
        lean: () => Promise.resolve([
          { discordId: '123456789012345678', ign: 'Leader', elo: 1500 },
          { discordId: 'b', ign: 'Bee', elo: 1400 },
          { discordId: 'c', ign: 'Cee', elo: 1300 },
          { discordId: 'd', ign: 'Dee', elo: 1200 },
        ]),
      }),
    })),
  },
}));
jest.mock('../src/models/Party', () => ({ __esModule: true, default: { updateOne: jest.fn().mockResolvedValue({}) } }));

import { MessageFlags } from 'discord.js';
import { party } from '../src/commands/queue/party';
import { handlePrivateLobbyInteraction } from '../src/services/PrivateLobby';
import Party from '../src/models/Party';
import { PartyService } from '../src/services/PartyService';
import { PrivateGameService } from '../src/services/PrivateGameService';

const validatePartyAccess = PartyService.validatePartyAccess as jest.Mock;
const startPrivateGame = PrivateGameService.startPrivateGame as jest.Mock;
const cancelPrivateGame = PrivateGameService.cancelPrivateGame as jest.Mock;

const UID = '123456789012345678';
const PartyModel = Party as unknown as { updateOne: jest.Mock };

function partyDocument() {
  return {
    partyId: 'PARTY1',
    leader: UID,
    members: [UID, 'b', 'c', 'd'],
    maxMembers: 8,
    isPrivate: false,
  } as any;
}

function fakeCollector() {
  const handlers: Record<string, (...args: any[]) => Promise<void> | void> = {};
  return {
    handlers,
    on: jest.fn((event: string, handler: (...args: any[]) => Promise<void> | void) => {
      handlers[event] = handler;
    }),
    stop: jest.fn(),
  };
}

function interaction(action = 'private', argsString?: string) {
  const collector = fakeCollector();
  const message = {
    createMessageComponentCollector: jest.fn(() => collector),
    edit: jest.fn().mockResolvedValue({}),
  };
  return {
    collector,
    message,
    target: {
      id: `interaction-${action}`,
      guild: { id: 'guild-1' },
      user: { id: UID },
      channelId: 'channel-1',
      client: { users: { cache: { get: jest.fn() } } },
      options: {
        getSubcommand: () => action,
        getString: (name: string) => {
          if (name === 'map') return argsString ?? null;
          if (name === 'party_id') return null;
          return null;
        },
        getUser: () => null,
      },
      reply: jest.fn().mockResolvedValue(message),
      fetchReply: jest.fn().mockResolvedValue({ channelId: 'channel-1', id: 'message-1' }),
    } as any,
  };
}

function ws() {
  return {
    getGameManager: jest.fn(),
    getAllMaps: jest.fn(() => [{ name: 'Aquarium', teams: ['RED', 'BLUE'], team_size: 4 }]),
    setGlobalHandler: jest.fn(),
    hostPrivateGame: jest.fn().mockResolvedValue({ ok: true, requestId: 'pg_1', message: 'ok', players: [], missing: [] }),
  } as any;
}

function customIds(target: any): string[] {
  const json = JSON.stringify(target.reply.mock.calls[0][0].components.map((c: any) => c.toJSON()));
  return [...json.matchAll(/"custom_id":"([^"]+)"/g)].map(m => m[1]);
}

function select(customId: string, values: string[]) {
  return { ...click(customId), values } as any;
}

function replyText(target: any): string {
  return JSON.stringify(target.reply.mock.calls);
}

function click(customId: string, userId = UID) {
  return {
    user: { id: userId },
    customId,
    update: jest.fn().mockResolvedValue({}),
    editReply: jest.fn().mockResolvedValue({}),
    reply: jest.fn().mockResolvedValue({}),
  } as any;
}

describe('party private game command', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    validatePartyAccess.mockResolvedValue({ isValid: true, party: partyDocument() });
  });

  it('opens the private game box on the map step instead of starting straight away', async () => {
    const { target } = interaction();

    await party(target, ws());

    expect(startPrivateGame).not.toHaveBeenCalled();
    const sent = target.reply.mock.calls[0][0];
    expect(sent.flags).toBe(MessageFlags.IsComponentsV2);
    expect(JSON.stringify(sent.components.map((c: any) => c.toJSON()))).toContain('pick a map');
  });

  it('sends the picked teams with fixed teams on Start and remembers them for next time', async () => {
    const { target } = interaction();
    const manager = ws();
    await party(target, manager);
    const boxId = customIds(target)[0].split(':')[1];

    await handlePrivateLobbyInteraction(select(`pvt:${boxId}:map`, ['Aquarium']));
    const start = click(`pvt:${boxId}:start`);
    await handlePrivateLobbyInteraction(start);

    expect(manager.hostPrivateGame).toHaveBeenCalledWith({
      map: 'Aquarium', teams: [['Leader', 'Cee'], ['Bee', 'Dee']], fixedTeams: true,
    });
    expect(PartyModel.updateOne).toHaveBeenCalledWith({ partyId: 'PARTY1' }, expect.objectContaining({
      $set: { lastPrivate: { members: [UID, 'b', 'c', 'd'], map: 'Aquarium', teams: [[UID, 'c'], ['b', 'd']] } },
    }));
    expect(JSON.stringify(start.editReply.mock.calls[0][0].components.map((c: any) => c.toJSON()))).toContain('getting everyone in');
  });

  it('only lets the party leader click', async () => {
    const { target } = interaction();
    await party(target, ws());
    const boxId = customIds(target)[0].split(':')[1];

    const stranger = click(`pvt:${boxId}:random`, 'someone-else');
    await handlePrivateLobbyInteraction(stranger);

    expect(stranger.update).not.toHaveBeenCalled();
    expect(JSON.stringify(stranger.reply.mock.calls)).toContain('Only the party leader');
  });

  it('says so when no map on the server holds the party', async () => {
    const { target } = interaction();
    const manager = ws();
    manager.getAllMaps.mockReturnValue([{ name: 'Duo', teams: ['RED', 'BLUE'], team_size: 1 }]);

    await party(target, manager);

    expect(replyText(target)).toContain('No map on the server has room for 4 players');
  });


  it('requires the game service to be available', async () => {
    const { target } = interaction();

    await party(target, undefined);

    expect(startPrivateGame).not.toHaveBeenCalled();
    expect(replyText(target)).toContain('game service is not ready');
  });

  it('cancels the active private game', async () => {
    cancelPrivateGame.mockResolvedValue({ success: true, gameId: 7 });
    const target = interaction('cancel').target;
    const manager = ws();

    await party(target, manager);

    expect(cancelPrivateGame).toHaveBeenCalledWith(UID, manager);
    expect(replyText(target)).toContain('Private game #7 has been cancelled');
  });

  it('surfaces cancellation failures', async () => {
    cancelPrivateGame.mockResolvedValue({ success: false, message: 'Your party does not have an active private game' });
    const target = interaction('cancel').target;

    await party(target, ws());

    expect(replyText(target)).toContain('does not have an active private game');
  });
});

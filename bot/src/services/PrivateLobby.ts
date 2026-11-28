import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MessageFlags,
  SeparatorBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextDisplayBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Client,
  type StringSelectMenuInteraction,
} from 'discord.js';
import Party from '../models/Party';
import User from '../models/User';
import type { WebSocketManager } from '../websocket/WebSocketManager';
import { PartyService } from './PartyService';
import {
  assignTeam,
  balanceByElo,
  fillRandomly,
  fittingMaps,
  startingTeams,
  unplaced,
  type LastTeams,
  type LobbyMap,
  type ServerMap,
} from './privateLobbyRules';

/**
 * /party private: one Components V2 box the bot keeps editing, from picking the map and teams to the
 * game starting and its results. Only the party leader can click. The server hosts the game with the
 * teams as picked and reports back through private_game_update.
 */

type Step = 'map' | 'teams' | 'waiting' | 'started' | 'ended' | 'cancelled';

interface Member {
  id: string;
  ign: string;
  elo: number;
}

interface ResultLine {
  ign: string;
  team: number;
  kills: number;
  finals: number;
  beds: number;
}

export interface Lobby {
  id: string;
  leaderId: string;
  partyId: string;
  members: Member[];
  maps: LobbyMap[];
  last?: LastTeams & { map: string };
  map?: LobbyMap;
  teams: string[][];
  step: Step;
  channelId?: string;
  messageId?: string;
  requestId?: string;
  note?: string;
  missing: string[];
  winner?: number;
  seconds?: number;
  results: ResultLine[];
  reason?: string;
  createdAt: number;
}

interface PrivateGameUpdate {
  type: 'private_game_update';
  request_id?: string;
  state?: string;
  map?: string;
  winner_team?: number;
  duration_seconds?: number;
  reason?: string;
  players?: Array<{ ign?: string; team?: number; kills?: number; final_kills?: number; beds?: number }>;
}

const PREFIX = 'pvt:';
const MAX_AGE_MS = 12 * 60 * 60 * 1000;
const lobbies = new Map<string, Lobby>();
const byRequest = new Map<string, string>();
let ws: WebSocketManager | undefined;
let client: Client | undefined;
let listening = false;

const TEAM_LOOK: Record<string, { emoji: string; name: string; colour: number }> = {
  RED: { emoji: '🟥', name: 'Red', colour: 0xE24B4A },
  BLUE: { emoji: '🟦', name: 'Blue', colour: 0x378ADD },
  GREEN: { emoji: '🟩', name: 'Green', colour: 0x639922 },
  YELLOW: { emoji: '🟨', name: 'Yellow', colour: 0xEF9F27 },
  AQUA: { emoji: '🩵', name: 'Aqua', colour: 0x1D9E75 },
  WHITE: { emoji: '⬜', name: 'White', colour: 0xF1EFE8 },
  PINK: { emoji: '🩷', name: 'Pink', colour: 0xD4537E },
  GRAY: { emoji: '⬛', name: 'Gray', colour: 0x888780 },
};

function look(colour: string) {
  return TEAM_LOOK[colour] ?? { emoji: '▫️', name: colour.charAt(0) + colour.slice(1).toLowerCase(), colour: 0x5865F2 };
}

function member(lobby: Lobby, id: string): Member | undefined {
  return lobby.members.find(m => m.id === id);
}

function names(lobby: Lobby, ids: string[]): string {
  return ids.map(id => member(lobby, id)?.ign ?? '?').join(', ');
}

function averageElo(lobby: Lobby, ids: string[]): number {
  if (!ids.length) return 0;
  return Math.round(ids.reduce((sum, id) => sum + (member(lobby, id)?.elo ?? 0), 0) / ids.length);
}

function button(lobby: Lobby, action: string, label: string, style = ButtonStyle.Secondary, disabled = false): ButtonBuilder {
  return new ButtonBuilder().setCustomId(`${PREFIX}${lobby.id}:${action}`).setLabel(label).setStyle(style).setDisabled(disabled);
}

function text(content: string): TextDisplayBuilder {
  return new TextDisplayBuilder().setContent(content);
}

function teamLines(lobby: Lobby): string {
  const map = lobby.map!;
  return lobby.teams
    .map((ids, i) => ({ ids, i }))
    .filter(t => t.ids.length)
    .map(t => `${look(map.teams[t.i]).emoji} **${look(map.teams[t.i]).name}** ${names(lobby, t.ids)}`)
    .join('\n');
}

function accent(lobby: Lobby): number {
  switch (lobby.step) {
    case 'waiting': return 0xEF9F27;
    case 'started': return 0x378ADD;
    case 'ended': return lobby.winner !== undefined && lobby.map ? look(lobby.map.teams[lobby.winner]).colour : 0x888780;
    case 'cancelled': return 0x888780;
    default: return 0x5865F2;
  }
}

/** The message as Discord should show it now. */
export function view(lobby: Lobby): { components: ContainerBuilder[]; flags: MessageFlags.IsComponentsV2 } {
  const box = new ContainerBuilder().setAccentColor(accent(lobby));
  const host = `<@${lobby.leaderId}>`;
  const count = lobby.members.length;

  if (lobby.step === 'map') {
    box.addTextDisplayComponents(text(`### Private game · pick a map\nHost: ${host} · ${count} players · maps that fit ${count}`));
    box.addSeparatorComponents(new SeparatorBuilder());
    const select = new StringSelectMenuBuilder().setCustomId(`${PREFIX}${lobby.id}:map`).setPlaceholder('Pick a map…')
      .addOptions(lobby.maps.slice(0, 25).map(m => new StringSelectMenuOptionBuilder()
        .setLabel(m.name)
        .setValue(m.name)
        .setDescription(`${m.teams.length} teams of ${m.teamSize}${lobby.last?.map === m.name ? ' · last time' : ''}`)));
    box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    box.addSeparatorComponents(new SeparatorBuilder());
    const lastFits = Boolean(lobby.last && lobby.maps.some(m => m.name === lobby.last!.map));
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      button(lobby, 'same', 'Same as last time', ButtonStyle.Secondary, !lastFits),
      button(lobby, 'random', 'Random map'),
      button(lobby, 'cancel', 'Cancel', ButtonStyle.Danger),
    ));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  const map = lobby.map!;

  if (lobby.step === 'teams') {
    const left = unplaced(lobby.members.map(m => m.id), lobby.teams);
    const placed = count - left.length;
    box.addTextDisplayComponents(text(`### Private game · ${map.name}\n${map.teams.length} teams of ${map.teamSize} · ${placed} of ${count} placed`));
    box.addSeparatorComponents(new SeparatorBuilder());
    lobby.teams.forEach((ids, i) => {
      const team = look(map.teams[i]);
      box.addTextDisplayComponents(text(`${team.emoji} **${team.name}** · ${ids.length}/${map.teamSize}${ids.length ? ` · avg ${averageElo(lobby, ids)}` : ''}`));
      const select = new StringSelectMenuBuilder()
        .setCustomId(`${PREFIX}${lobby.id}:team:${i}`)
        .setPlaceholder(`${team.name}'s players…`)
        .setMinValues(0)
        .setMaxValues(Math.min(map.teamSize, lobby.members.length))
        .addOptions(lobby.members.map(m => {
          const on = lobby.teams.findIndex(t => t.includes(m.id));
          return new StringSelectMenuOptionBuilder()
            .setLabel(m.ign)
            .setValue(m.id)
            .setDescription(on < 0 ? 'not placed' : on === i ? `on ${team.name}` : `on ${look(map.teams[on]).name}, picking moves them`)
            .setDefault(on === i);
        }));
      box.addActionRowComponents(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select));
    });
    const footer = [left.length ? `Not placed: ${names(lobby, left)}` : '', lobby.note ?? ''].filter(Boolean).join('\n');
    if (footer) box.addTextDisplayComponents(text(footer));
    box.addSeparatorComponents(new SeparatorBuilder());
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      button(lobby, 'back', '‹ Map'),
      button(lobby, 'last', 'Last teams', ButtonStyle.Secondary, !lobby.last),
      button(lobby, 'balance', 'Balance by Elo'),
      button(lobby, 'fill', 'Fill randomly'),
      button(lobby, 'start', 'Start game', ButtonStyle.Success, placedTeams(lobby) < 2),
    ));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  if (lobby.step === 'waiting') {
    const missing = lobby.missing.length ? `\nNot on the server: ${lobby.missing.join(', ')}` : '';
    box.addTextDisplayComponents(text(`### ${map.name} · getting everyone in\nThe countdown is running on the server.${missing}`));
    box.addSeparatorComponents(new SeparatorBuilder());
    box.addTextDisplayComponents(text(teamLines(lobby)));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  if (lobby.step === 'started') {
    box.addTextDisplayComponents(text(`### ${map.name} game started\nPrivate game · ${map.teams.length} teams of ${map.teamSize}`));
    box.addSeparatorComponents(new SeparatorBuilder());
    box.addTextDisplayComponents(text(teamLines(lobby)));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  if (lobby.step === 'ended') {
    const minutes = Math.floor((lobby.seconds ?? 0) / 60);
    const seconds = String((lobby.seconds ?? 0) % 60).padStart(2, '0');
    const title = lobby.winner === undefined ? `Draw on ${map.name}` : `${look(map.teams[lobby.winner]).name} wins on ${map.name}`;
    const mvp = [...lobby.results].sort((a, b) => (b.finals * 3 + b.kills + b.beds * 2) - (a.finals * 3 + a.kills + a.beds * 2))[0];
    box.addTextDisplayComponents(text(`### ${title} · ${minutes}:${seconds}${mvp ? `\nMVP: ${mvp.ign}` : ''}`));
    box.addSeparatorComponents(new SeparatorBuilder());
    const rows = [...lobby.results]
      .sort((a, b) => a.team - b.team || b.kills - a.kills)
      .map(r => `${look(map.teams[r.team] ?? '').emoji} **${r.ign}** · ${r.kills} kills · ${r.finals} finals · ${r.beds} beds`);
    box.addTextDisplayComponents(text(rows.join('\n') || 'No stats.'));
    box.addSeparatorComponents(new SeparatorBuilder());
    box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
      button(lobby, 'rematch', 'Rematch', ButtonStyle.Success),
      button(lobby, 'swap', 'Swap teams', ButtonStyle.Secondary, lobby.teams.filter(t => t.length).length !== 2),
      button(lobby, 'back', 'New map'),
    ));
    return { components: [box], flags: MessageFlags.IsComponentsV2 };
  }

  box.addTextDisplayComponents(text(`### ${map.name} game cancelled\n${lobby.reason ?? 'It was cancelled before it started.'}`));
  box.addSeparatorComponents(new SeparatorBuilder());
  box.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
    button(lobby, 'again', 'Try again', ButtonStyle.Success),
    button(lobby, 'back', 'New map'),
  ));
  return { components: [box], flags: MessageFlags.IsComponentsV2 };
}

function placedTeams(lobby: Lobby): number {
  return lobby.teams.filter(t => t.length).length;
}

function chooseMap(lobby: Lobby, map: LobbyMap): void {
  lobby.map = map;
  const ids = lobby.members.map(m => m.id);
  const keep = lobby.teams.length ? { members: ids, teams: lobby.teams } : lobby.last;
  lobby.teams = startingTeams(ids, map, keep);
  lobby.note = undefined;
  lobby.step = 'teams';
}

async function saveLast(lobby: Lobby): Promise<void> {
  const last = { members: lobby.members.map(m => m.id), map: lobby.map!.name, teams: lobby.teams };
  lobby.last = last;
  try {
    await Party.updateOne({ partyId: lobby.partyId }, { $set: { lastPrivate: last } });
  } catch (error) {
    console.error('[PrivateLobby] Could not save the party\'s last teams:', error);
  }
}

/** Sends the game to the server; returns why it couldn't start, or undefined once it's waiting there. */
async function start(lobby: Lobby): Promise<string | undefined> {
  if (!ws) return 'The game service is not ready yet.';
  let teams = lobby.teams.map(ids => ids.map(id => member(lobby, id)!.ign));
  while (teams.length && !teams[teams.length - 1].length) teams = teams.slice(0, -1);
  const result = await ws.hostPrivateGame({ map: lobby.map!.name, teams, fixedTeams: true });
  if (!result.ok) return result.message || 'The Minecraft server could not start the game.';
  if (lobby.requestId) byRequest.delete(lobby.requestId);
  lobby.requestId = result.requestId;
  if (result.requestId) byRequest.set(result.requestId, lobby.id);
  lobby.missing = result.missing;
  lobby.results = [];
  lobby.winner = undefined;
  lobby.reason = undefined;
  lobby.note = undefined;
  lobby.step = 'waiting';
  await saveLast(lobby);
  return undefined;
}

async function redraw(lobby: Lobby): Promise<void> {
  if (!client || !lobby.channelId || !lobby.messageId) return;
  try {
    const channel = await client.channels.fetch(lobby.channelId);
    if (!channel || !channel.isTextBased()) return;
    const message = await channel.messages.fetch(lobby.messageId);
    await message.edit(view(lobby));
  } catch (error) {
    console.error('[PrivateLobby] Could not update the private game box:', error);
  }
}

function onUpdate(raw: unknown): void {
  const msg = raw as PrivateGameUpdate;
  const id = typeof msg.request_id === 'string' ? byRequest.get(msg.request_id) : undefined;
  const lobby = id ? lobbies.get(id) : undefined;
  if (!lobby) return;
  if (msg.state === 'started') {
    lobby.step = 'started';
  } else if (msg.state === 'ended') {
    lobby.step = 'ended';
    lobby.winner = typeof msg.winner_team === 'number' ? msg.winner_team : undefined;
    lobby.seconds = typeof msg.duration_seconds === 'number' ? msg.duration_seconds : 0;
    lobby.results = (msg.players ?? []).map(p => ({
      ign: p.ign ?? '?',
      team: typeof p.team === 'number' ? p.team : -1,
      kills: p.kills ?? 0,
      finals: p.final_kills ?? 0,
      beds: p.beds ?? 0,
    }));
  } else if (msg.state === 'cancelled') {
    lobby.step = 'cancelled';
    lobby.reason = msg.reason ? `${msg.reason}.` : undefined;
  } else {
    return;
  }
  void redraw(lobby);
}

function listen(wsManager: WebSocketManager, discord: Client): void {
  ws = wsManager;
  client = discord;
  if (!listening) {
    wsManager.setGlobalHandler('private_game_update', onUpdate);
    listening = true;
  }
}

function prune(now: number): void {
  for (const [id, lobby] of lobbies) {
    if (now - lobby.createdAt > MAX_AGE_MS) {
      lobbies.delete(id);
      if (lobby.requestId) byRequest.delete(lobby.requestId);
    }
  }
}

/** /party private [map]: posts the box for the leader's party. */
export async function openPrivateLobby(interaction: ChatInputCommandInteraction, wsManager: WebSocketManager, mapName?: string): Promise<string | undefined> {
  const access = await PartyService.validatePartyAccess(interaction.user.id, true);
  if (!access.isValid || !access.party) return access.error || 'Not in a party';
  const party = access.party;
  const users = await User.find({ discordId: { $in: party.members } }).select('discordId ign elo isBanned isFrozen').lean() as
    Array<{ discordId: string; ign?: string; elo?: number; isBanned?: boolean; isFrozen?: boolean }>;
  const byId = new Map(users.map(u => [u.discordId, u]));
  const unregistered = party.members.filter(id => !byId.get(id)?.ign);
  if (unregistered.length) return `Some party members aren't registered: ${unregistered.map(id => `<@${id}>`).join(', ')}`;
  const blocked = users.filter(u => u.isBanned || u.isFrozen);
  if (blocked.length) return `Banned or frozen party members: ${blocked.map(u => u.ign).join(', ')}`;
  const members = party.members.map(id => ({ id, ign: byId.get(id)!.ign!, elo: byId.get(id)!.elo ?? 0 }));
  if (members.length < 2) return 'A private game needs at least 2 players.';
  const maps = fittingMaps(wsManager.getAllMaps() as ServerMap[], members.length);
  if (!maps.length) return `No map on the server has room for ${members.length} players.`;

  listen(wsManager, interaction.client);
  const now = Date.now();
  prune(now);
  const saved = (party as { lastPrivate?: { members?: string[]; map?: string; teams?: string[][] } }).lastPrivate;
  const lobby: Lobby = {
    id: now.toString(36) + Math.random().toString(36).slice(2, 6),
    leaderId: party.leader,
    partyId: party.partyId,
    members,
    maps,
    last: saved?.map && saved.members && saved.teams ? { members: saved.members, map: saved.map, teams: saved.teams } : undefined,
    teams: [],
    step: 'map',
    missing: [],
    results: [],
    createdAt: now,
  };
  const asked = mapName ? maps.find(m => m.name.toLowerCase() === mapName.trim().toLowerCase()) : undefined;
  if (mapName && !asked) return `${mapName} isn't a ready map with room for ${members.length} players.`;
  if (asked) chooseMap(lobby, asked);
  lobbies.set(lobby.id, lobby);

  await interaction.reply(view(lobby));
  const reply = await interaction.fetchReply();
  lobby.channelId = reply.channelId;
  lobby.messageId = reply.id;
  return undefined;
}

export function isPrivateLobbyInteraction(customId: string): boolean {
  return customId.startsWith(PREFIX);
}

export async function handlePrivateLobbyInteraction(interaction: ButtonInteraction | StringSelectMenuInteraction): Promise<void> {
  const [, id, action, arg] = interaction.customId.split(':');
  const lobby = lobbies.get(id);
  if (!lobby) {
    await interaction.reply({ content: 'This private game box expired. Run /party private again.', flags: MessageFlags.Ephemeral });
    return;
  }
  if (interaction.user.id !== lobby.leaderId) {
    await interaction.reply({ content: 'Only the party leader can change this.', flags: MessageFlags.Ephemeral });
    return;
  }
  const ids = lobby.members.map(m => m.id);

  switch (action) {
    case 'map': {
      const chosen = lobby.maps.find(m => m.name === (interaction as StringSelectMenuInteraction).values?.[0]);
      if (chosen) chooseMap(lobby, chosen);
      break;
    }
    case 'same': {
      const last = lobby.maps.find(m => m.name === lobby.last?.map);
      if (last) {
        lobby.teams = [];
        chooseMap(lobby, last);
      }
      break;
    }
    case 'random':
      chooseMap(lobby, lobby.maps[Math.floor(Math.random() * lobby.maps.length)]);
      break;
    case 'cancel':
      lobbies.delete(lobby.id);
      await interaction.update({ components: [new ContainerBuilder().setAccentColor(0x888780)
        .addTextDisplayComponents(text('### Private game cancelled'))], flags: MessageFlags.IsComponentsV2 });
      return;
    case 'team': {
      const index = Number(arg);
      if (lobby.map && Number.isInteger(index)) {
        lobby.teams = assignTeam(lobby.teams, index, (interaction as StringSelectMenuInteraction).values, lobby.map.teamSize);
      }
      break;
    }
    case 'last':
      if (lobby.last && lobby.map) lobby.teams = startingTeams(ids, lobby.map, lobby.last);
      break;
    case 'balance':
      if (lobby.map) lobby.teams = balanceByElo(lobby.members, lobby.map.teams.length, lobby.map.teamSize);
      break;
    case 'fill':
      if (lobby.map) lobby.teams = fillRandomly(lobby.teams, ids, lobby.map.teamSize);
      break;
    case 'back':
      lobby.step = 'map';
      break;
    case 'again':
      lobby.step = 'teams';
      break;
    case 'swap':
      if (lobby.map) {
        const filled = lobby.teams.map((t, i) => ({ t, i })).filter(x => x.t.length);
        if (filled.length === 2) {
          const swapped = lobby.teams.map(t => [...t]);
          swapped[filled[0].i] = filled[1].t;
          swapped[filled[1].i] = filled[0].t;
          lobby.teams = swapped;
        }
        lobby.step = 'teams';
      }
      break;
    case 'start':
    case 'rematch': {
      lobby.note = 'Sending the game to the server…';
      lobby.step = 'teams';
      await interaction.update(view(lobby));
      const problem = await start(lobby);
      if (problem) lobby.note = `Couldn't start: ${problem}`;
      await interaction.editReply(view(lobby));
      return;
    }
    default:
      return;
  }
  await interaction.update(view(lobby));
}

import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChatInputCommandInteraction,
  Message,
  MessageComponentInteraction,
  MessageFlags,
  StringSelectMenuBuilder,
} from 'discord.js';
import type { WebSocketManager } from '../websocket/WebSocketManager';
import Party from '../models/Party';
import User from '../models/User';
import { embedsFor } from '../utils/betterembed';
import { PartyService } from './PartyService';
import { PrivateGameService } from './PrivateGameService';
import { fittingMaps, type LobbyMap, type ServerMap } from './privateLobbyRules';

const { betterEmbed, errorEmbed, successEmbed } = embedsFor('Party');

export const DUEL_TIMEOUT_MS = 2 * 60 * 1000;
export const RANDOM_MAP = '__random__';
const MENU_LIMIT = 25;

export function duelMaps(maps: ServerMap[], mySize: number, theirSize: number): LobbyMap[] {
  return fittingMaps(maps, mySize + theirSize).filter(m => m.teamSize >= Math.max(mySize, theirSize));
}

function mapMenu(maps: LobbyMap[]) {
  const menu = new StringSelectMenuBuilder()
    .setCustomId('duel_map')
    .setPlaceholder('Pick the map for the duel')
    .addOptions(
      { label: 'Random map', value: RANDOM_MAP },
      ...maps.slice(0, MENU_LIMIT - 1).map(m => ({ label: m.name, value: m.name, description: `${m.teams.length} teams of ${m.teamSize}` })),
    );
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
}

function answerButtons() {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId('duel_accept').setLabel('Accept').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId('duel_decline').setLabel('Decline').setStyle(ButtonStyle.Danger),
  );
}

/** /party duel <ign>: the leader picks a map, then the other party's leader accepts or declines. */
export async function openDuel(interaction: ChatInputCommandInteraction, ws: WebSocketManager, ign: string): Promise<string | undefined> {
  const access = await PartyService.validatePartyAccess(interaction.user.id, true);
  if (!access.isValid || !access.party) return access.error || 'Not in a party';
  const mine = access.party;

  const target = await User.findOne({ ign: ign.trim() }).collation({ locale: 'en', strength: 2 })
    .select('discordId ign partyId').lean() as { discordId: string; ign: string; partyId?: string } | null;
  if (!target) return `No registered player is called ${ign}.`;
  const theirs = target.partyId ? await Party.findOne({ partyId: target.partyId }).lean() : null;
  if (!theirs) return `${target.ign} isn't in a party.`;
  if (theirs.partyId === mine.partyId) return "That's your own party.";
  if (theirs.members.length !== mine.members.length) {
    return `Your parties are different sizes (${mine.members.length} vs ${theirs.members.length}).`;
  }
  const maps = duelMaps(ws.getAllMaps() as ServerMap[], mine.members.length, theirs.members.length);
  if (!maps.length) return `No map on the server fits two teams of ${mine.members.length}.`;

  const challenger = interaction.user.id;
  const rival = theirs.leader;
  const message = await interaction.reply({
    embeds: [betterEmbed(`Pick the map for your duel against <@${rival}>'s party.`, 'info', 'Party Duel').builder],
    components: [mapMenu(maps)],
    fetchReply: true,
  }) as unknown as Message;

  let map: string | undefined;
  let done = false;
  const collector = message.createMessageComponentCollector({ time: DUEL_TIMEOUT_MS * 2 });

  collector.on('collect', async (i: MessageComponentInteraction) => {
    if (i.customId === 'duel_map') {
      if (i.user.id !== challenger) {
        await i.reply({ embeds: [errorEmbed('Only the challenging leader picks the map.', 'Party Duel').builder], flags: MessageFlags.Ephemeral });
        return;
      }
      const picked = i.isStringSelectMenu() ? i.values[0] : RANDOM_MAP;
      map = picked === RANDOM_MAP ? undefined : picked;
      await i.update({
        content: `<@${rival}>`,
        embeds: [betterEmbed(`<@${challenger}>'s party challenged yours to a duel on **${map ?? 'a random map'}**.`, 'warning', 'Duel Request').builder],
        components: [answerButtons()],
        allowedMentions: { users: [rival] },
      });
      return;
    }
    if (i.user.id !== rival) {
      await i.reply({ embeds: [errorEmbed(`Only <@${rival}> can answer this duel.`, 'Party Duel').builder], flags: MessageFlags.Ephemeral });
      return;
    }
    done = true;
    collector.stop();
    if (i.customId === 'duel_decline') {
      await i.update({ content: '', embeds: [betterEmbed(`<@${rival}> declined the duel.`, 'info', 'Duel Declined').builder], components: [] });
      return;
    }
    await i.update({ content: '', embeds: [betterEmbed(`Starting the duel on **${map ?? 'a random map'}**…`, 'info', 'Duel Accepted').builder], components: [] });
    const result = await PrivateGameService.startDuel(mine.partyId, theirs.partyId, ws, map ? { map } : {});
    await message.edit({
      embeds: [result.success
        ? successEmbed(`Duel accepted! The game on **${result.map || map || 'a random map'}** is starting.`, 'Duel Accepted').builder
        : errorEmbed(result.message || 'Could not start the duel.', 'Duel Failed').builder],
    }).catch(() => undefined);
  });

  collector.on('end', async () => {
    if (done) return;
    await message.edit({ content: '', embeds: [errorEmbed('This duel request expired.', 'Duel Expired').builder], components: [] }).catch(() => undefined);
  });
  return undefined;
}

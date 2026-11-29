import { wipeeveryone } from '../commands/account/wipeeveryone';
import { wipe } from '../commands/account/wipe';
import { resetdb } from '../commands/account/resetdb';
import { gamescount } from '../commands/scoring/gamescount';
import { ranks } from '../commands/general/ranks';
import { bonus } from '../commands/general/bonus';
import { embedsFor } from '../utils/betterembed';
import config from '../config/config';
import { type ApplicationCommandDataResolvable, type ApplicationCommandOptionData, ButtonInteraction, Client, Collection, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { link } from '../commands/account/link';
import { addqueue } from '../commands/queue/addqueue';
import { addelo } from '../commands/account/addelo';
import { forceregister } from '../commands/account/forceregister';
import { forcerename } from '../commands/account/forcerename';
import { party } from '../commands/queue/party';
import { handlePrivateLobbyInteraction, isPrivateLobbyInteraction } from '../services/PrivateLobby';
import { score } from '../commands/scoring/score';
import { voidGame } from '../commands/scoring/void';
import { getMaxBedBreakersPerGame, getMaxMvpsPerGame } from '../utils/scoringLimits';
import { retry } from '../commands/queue/retry';
import { recentgames } from '../commands/stats/recentgames';
import { maps } from '../commands/general/maps';
import { ban } from '../commands/moderation/ban';
import { preset, presetAutocomplete } from '../commands/moderation/preset';
import { mute } from '../commands/moderation/mute';
import { unmute } from '../commands/moderation/unmute';
import { strike } from '../commands/moderation/strike';
import { unstrike } from '../commands/moderation/unstrike';
import { unban } from '../commands/moderation/unban';
import { games } from '../commands/general/games';
import { CommandHandler } from '../handlers/CommandHandler';
import { WebSocketManager } from '../websocket/WebSocketManager';
import type { BotCommandFn } from '../types/commands';
import { strikerequest } from '../commands/scoring/strikerequest';
import { voidrequest } from '../commands/scoring/voidrequest';
import { stats } from '../commands/stats/stats';
import { call, handleCallVote } from '../commands/queue/call';
import { nick } from '../commands/account/nick';
import { settings } from '../commands/account/settings';
import { forcevoid } from '../commands/scoring/forcevoid';
import { refresh } from '../commands/account/refresh';
import { gameinfo, handleGameInfoButton, handleGameInfoVoidModal } from '../commands/general/gameinfo';
import { rbwconfig, rbwconfigData } from '../commands/general/rbwconfig';
import { pgtourney } from '../commands/general/pgtourney';
import { sstoggle } from '../commands/moderation/sstoggle';
import { handlePunishmentDetails, handlePunishmentIssuer } from '../utils/punishmentEmbed';
import { queues } from '../commands/general/queues';
import { win } from '../commands/scoring/win';
import { lose } from '../commands/scoring/lose';
import { unregister } from '../commands/account/unregister';
import { handleHelpMenu, handleHelpPagination, help } from '../commands/help';
import { leaderboard } from '../commands/stats/leaderboard';
import { removequeue } from '../commands/queue/removequeue';
import { removeelo } from '../commands/account/removeelo';
import { edit } from '../commands/scoring/edit';
import { queue } from '../commands/queue/queue';
import { history } from '../commands/moderation/history';
import { punishment } from '../commands/moderation/punishment';
import { screenshare } from '../commands/moderation/screenshare';
import { ssclose } from '../commands/moderation/ssclose';
import { handleScreenshareFreeze } from '../interactions/screenshareFreezeHandler';
import { handleScreenshareClaim } from '../interactions/screenshareClaimHandler';
import { ScreenshareService } from '../services/ScreenshareService';
import { fixall } from '../commands/account/fixall';
import { startseason } from '../commands/season/startseason';
import { endseason } from '../commands/season/endseason';
import { listseasons } from '../commands/season/listseasons';
import { level } from '../commands/stats/level';
import { seasoninfo } from '../commands/season/seasoninfo';
import { statreset } from '../commands/account/statreset';
import { claimelo } from '../commands/account/claimelo';
import { queuecontrol, queueControlData } from '../commands/queue/queuecontrol';
import { audit } from '../commands/general/audit';

const { errorEmbed, successEmbed } = embedsFor('Command');

interface Command {
  name: string;
  description: string;
  options?: ApplicationCommandOptionData[];
  apiData?: ReturnType<SlashCommandBuilder['toJSON']>;
  defaultMemberPermissions?: string;
  execute: BotCommandFn;
}

export class CommandManager {
  private client: Client;
  private commands: Collection<string, Command>;

  private commandHandler: CommandHandler;

  constructor(client: Client, wsManager: WebSocketManager) {
    this.client = client;
    this.commands = new Collection();
    this.commandHandler = new CommandHandler(client, wsManager);
    this.registerCommands();


    for (const [name, command] of this.commands) {
      this.commandHandler.registerCommand(name, command.execute);
    }

    client.on('interactionCreate', async (interaction) => {
      try {

        if (interaction.isChatInputCommand()) {
          await this.commandHandler.handleInteraction(interaction);
          return;
        }

        if (interaction.isAutocomplete()) {
          if (interaction.options.getFocused(true).name === 'preset' || interaction.commandName === 'preset') {
            await presetAutocomplete(interaction);
          }
          return;
        }


        if ((interaction.isButton() || interaction.isStringSelectMenu()) && isPrivateLobbyInteraction(interaction.customId)) {
          await handlePrivateLobbyInteraction(interaction);
          return;
        }

        if (interaction.isStringSelectMenu() && interaction.customId.startsWith('help_category')) {
          await handleHelpMenu(interaction);
          return;
        }


        if (interaction.isButton() &&
          (interaction.customId.startsWith('help_prev') || interaction.customId.startsWith('help_next'))) {
          await handleHelpPagination(interaction);
          return;
        }

        if (interaction.isButton() && interaction.customId.startsWith('ss_freeze_')) {
          await handleScreenshareFreeze(interaction);
          return;
        }

        if (interaction.isButton() && (interaction.customId.startsWith('ss_claim_') || interaction.customId.startsWith('ss_take_'))) {
          await handleScreenshareClaim(interaction);
          return;
        }

        if (interaction.isButton() && interaction.customId.startsWith('ss_cancel_')) {
          await this.handleScreenshareCancel(interaction);
          return;
        }

        if (interaction.isButton() && interaction.customId.startsWith('gameinfo:')) {
          await handleGameInfoButton(interaction);
          return;
        }

        if (interaction.isModalSubmit() && interaction.customId.startsWith('gameinfo:voidmodal:')) {
          await handleGameInfoVoidModal(interaction);
          return;
        }

        if (interaction.isButton() && interaction.customId.startsWith('punishment:details:')) {
          await handlePunishmentDetails(interaction);
          return;
        }

        if (interaction.isButton() && interaction.customId.startsWith('call:vote:')) {
          await handleCallVote(interaction);
          return;
        }

        if (interaction.isButton() && interaction.customId.startsWith('punishment:issuer:')) {
          await handlePunishmentIssuer(interaction);
          return;
        }
      } catch (error) {
        console.error('Error handling interaction:', error);


        try {
          if (interaction.isRepliable()) {
            const embed = errorEmbed('An error occurred while processing your request.', 'Command Error').builder;
            if (!interaction.replied && !interaction.deferred) {
              await interaction.reply({
                embeds: [embed],
                flags: 64 
              }).catch(() => { });
            } else if (interaction.deferred) {
              await interaction.editReply({
                embeds: [embed]
              }).catch(() => { });
            } else if (interaction.replied) {
              await interaction.followUp({
                embeds: [embed],
                flags: 64 
              }).catch(() => { });
            }
          }
        } catch (replyError) {
          console.error('Failed to reply with error message:', replyError);
        }
      }
    });
  }

  private reg(name: string, description: string, execute: Command['execute'], options: ApplicationCommandOptionData[] = [], apiData?: Command['apiData']) {
    this.commands.set(name, { name, description, options, apiData, execute });
  }

  private async handleScreenshareCancel(interaction: ButtonInteraction): Promise<void> {
    try {
      if (!interaction.guild) {
        await interaction.reply({ content: 'This can only be used in a server.', flags: MessageFlags.Ephemeral });
        return;
      }

      const sessionId = interaction.customId.replace('ss_cancel_', '');
      if (!sessionId) {
        await interaction.reply(errorEmbed('Invalid session ID.', 'Screenshare Error', true));
        return;
      }

      const session = await ScreenshareService.getSessionById(sessionId);
      if (!session) {
        await interaction.reply(errorEmbed('Screenshare session not found or already closed.', 'Screenshare Error', true));
        return;
      }

      if (session.status !== 'pending') {
        await interaction.reply(errorEmbed(`This screenshare session is already ${session.status}.`, 'Screenshare Error', true));
        return;
      }

      if (session.requesterId !== interaction.user.id) {
        await interaction.reply(errorEmbed('Only the requester can cancel this screenshare request.', 'Screenshare Error', true));
        return;
      }

      const result = await ScreenshareService.closeSession(
        interaction.guild,
        sessionId,
        interaction.user.id,
        'Request cancelled by requester'
      );

      if (!result.success) {
        await interaction.reply(errorEmbed(result.error || 'Failed to cancel the screenshare request.', 'Screenshare Error', true));
        return;
      }

      await interaction.reply(successEmbed('Screenshare request cancelled.', 'Screenshare Cancelled', true));
    } catch (error) {
      console.error('[CommandManager] Error handling screenshare cancel:', error);
      if (!interaction.replied && !interaction.deferred) {
        await interaction.reply(errorEmbed('There was an error cancelling the screenshare request.', 'Screenshare Error', true)).catch(() => {});
      }
    }
  }

  private registerCommands() {
    this.registerGeneralCommands();
    this.registerQueueCommands();
    this.registerScoringCommands();
    this.registerModerationCommands();
    this.registerAccountCommands();
    this.registerStatsCommands();
    this.registerSeasonCommands();
  }

  private registerGeneralCommands() {
    this.reg('queues', 'Show a list of queues', queues, [
      { name: 'page', description: 'Page number', type: 4, required: false }
    ]);
    this.reg('games', 'Show a list of games', games, [
      { name: 'page', description: 'Page number', type: 4, required: false },
      { name: 'user', description: 'Only show games this player was in', type: 6, required: false }
    ]);
    this.reg('gameinfo', 'Show detailed info for a game by game ID', gameinfo, [
      { name: 'game_id', description: 'The ID of the game', type: 4, required: true }
    ]);
    this.reg('maps', 'Show available maps and select mode', maps);
    this.reg('ranks', 'Show the list of ELO ranks', ranks);
    this.reg('bonus', 'Show all available ELO bonuses', bonus);
    this.reg('help', 'Show help menu', help);
    this.reg('rbwconfig', 'Command permissions and strike rules', rbwconfig, [], rbwconfigData);
    this.reg('audit', 'View the staff audit log', audit, [
      { name: 'actor', description: 'Filter by who performed the action', type: 6, required: false },
      { name: 'target', description: 'Filter by who the action was performed on', type: 6, required: false },
      { name: 'action', description: 'Filter by action, for example punishment.ban or stats.edit', type: 3, required: false },
      { name: 'category', description: 'Filter by category', type: 3, required: false, choices: [
        { name: 'Command', value: 'command' },
        { name: 'Stats', value: 'stats' },
        { name: 'Scoring', value: 'scoring' },
        { name: 'Moderation', value: 'moderation' },
        { name: 'Account', value: 'account' },
        { name: 'Queue', value: 'queue' },
        { name: 'Season', value: 'season' },
        { name: 'Config', value: 'config' },
        { name: 'Screenshare', value: 'screenshare' },
        { name: 'System', value: 'system' }
      ]},
      { name: 'result', description: 'Filter by result', type: 3, required: false, choices: [
        { name: 'Success', value: 'success' }, { name: 'Failure', value: 'failure' }
      ]},
      { name: 'limit', description: 'Entries per page (default 10, max 25)', type: 4, required: false },
      { name: 'page', description: 'Page number (default 1)', type: 4, required: false }
    ]);
    this.reg('resetdb', 'Debug: wipe one player or everyone from the bot (account, punishments and roles; Discord only)', resetdb, [
      { name: 'user', description: 'One player to wipe (asks to confirm)', type: 6, required: false },
      { name: 'global', description: 'Wipe every player (asks to confirm)', type: 5, required: false }
    ]);
    this.reg('sstoggle', 'Turn screensharing on or off for everyone, on Discord and in game', sstoggle, [
      { name: 'mode', description: 'Turn it on or off; leave out to see whether it is on', type: 3, required: false, choices: [
        { name: 'On', value: 'on' }, { name: 'Off', value: 'off' }
      ]}
    ]);
    this.reg('pgtourney', 'Tourney mode for private games: no spectating while it is on', pgtourney, [
      { name: 'mode', description: 'Turn it on or off; leave out to see whether it is on', type: 3, required: false, choices: [
        { name: 'On', value: 'on' }, { name: 'Off', value: 'off' }
      ]}
    ]);
  }

  private registerQueueCommands() {
    this.reg('queuecontrol', 'Enable or disable queues by type or specific queue', queuecontrol, [], queueControlData.toJSON());
    this.reg('queue', 'Show information about players in the current queue', queue);
    const sub = (name: string, description: string, options: ApplicationCommandOptionData[] = []) =>
      ({ name, description, type: 1, options }) as unknown as ApplicationCommandOptionData;
    const userOpt = (description: string, required = true) =>
      ({ name: 'user', description, type: 6, required }) as ApplicationCommandOptionData;
    this.reg('party', 'Party management', party, [
      sub('create', 'Create a party'),
      sub('invite', 'Invite a player (creates a party if you have none)', [userOpt('Player to invite')]),
      sub('list', 'Show the players in your party', [userOpt("Show another player's party instead", false)]),
      sub('leave', 'Leave your party'),
      sub('disband', 'Disband your party (leader only)'),
      sub('kick', 'Kick a player from your party', [userOpt('Player to kick')]),
      sub('promote', 'Make a player the party leader', [userOpt('Player to promote')]),
      sub('join', 'Join a public party', [
        { name: 'party', description: 'Party ID', type: 3, required: true } as ApplicationCommandOptionData
      ]),
      sub('settings', 'View or change party settings', [
        { name: 'setting', description: 'Setting to change (leave empty to view all)', type: 3, required: false, choices: [
          { name: 'Max members', value: 'maxmembers' }, { name: 'Private', value: 'private' }, { name: 'Description', value: 'description' }
        ]} as ApplicationCommandOptionData,
        { name: 'value', description: 'New value', type: 3, required: false } as ApplicationCommandOptionData
      ]),
      sub('private', 'Start an unranked private game with your party', [
        { name: 'map', description: 'Map to play (leave empty for a random one)', type: 3, required: false } as ApplicationCommandOptionData
      ]),
      sub('duel', 'Challenge another party to a private game on a map you pick', [
        { name: 'ign', description: 'A player in the party to challenge', type: 3, required: true } as ApplicationCommandOptionData
      ]),
      sub('cancel', 'Cancel your party\'s private game')
    ]);
    this.reg('call', 'Let people into your game voice channel, or open and close it', call, [
      { name: 'add', description: 'Let someone into your game voice channel', type: 1, options: [
        { name: 'user', description: 'Who to let in', type: 6, required: true },
        { name: 'mute', description: 'They can listen but not talk', type: 5, required: false }
      ]},
      { name: 'remove', description: 'Lock someone out of your game voice channel and move them out', type: 1, options: [
        { name: 'user', description: 'Who to lock out', type: 6, required: true }
      ]},
      { name: 'mute', description: 'Stop someone in your game voice channel talking', type: 1, options: [
        { name: 'user', description: 'Who to mute', type: 6, required: true }
      ]},
      { name: 'unmute', description: 'Ask your team to let someone talk again', type: 1, options: [
        { name: 'user', description: 'Who can talk now', type: 6, required: true }
      ]},
      { name: 'request', description: "Ask a player's team to let you into their voice channel", type: 1, options: [
        { name: 'user', description: 'A player on that team', type: 6, required: true }
      ]},
      { name: 'open', description: 'Ask your team to open your team voice channel to a group', type: 1, options: [
        { name: 'to', description: 'Who can join (default everyone)', type: 3, required: false, choices: [
          { name: 'Pups (with Pugs Trial, Pugs and Premium)', value: 'pups' },
          { name: 'Pugs (with Premium)', value: 'pugs' },
          { name: 'Premium', value: 'premium' },
          { name: 'Everyone', value: 'everyone' }
        ]}
      ]},
      { name: 'close', description: 'Ask your team to close your voice channel and move out non-team members', type: 1 }
    ]);
    this.reg('retry', 'Retry a game', retry);
    this.reg('addqueue', 'Create a new queue', addqueue, [
      { name: 'channel_id', description: 'Voice channel ID for the queue', type: 3, required: true },
      { name: 'max_players', description: 'Maximum number of players', type: 4, required: true },
      { name: 'min_elo', description: 'Minimum ELO required', type: 4, required: true },
      { name: 'max_elo', description: 'Maximum ELO allowed', type: 4, required: true },
      { name: 'is_ranked', description: 'Whether this is a ranked queue', type: 5, required: true },
      { name: 'is_picking', description: 'Whether team picking is enabled', type: 5, required: true },
      { name: 'bypass_roles', description: 'Role IDs that can bypass restrictions (comma-separated)', type: 3, required: false },
      { name: 'ruleset', description: 'Rules for its games on the server (default normal)', type: 3, required: false,
        choices: [{ name: 'normal', value: 'normal' }, { name: 'ppp', value: 'ppp' }] },
      { name: 'map', description: 'Only use maps of this size (default: maps matching max players)', type: 4, required: false,
        choices: [{ name: '1v1', value: 1 }, { name: '2v2', value: 2 }, { name: '3v3', value: 3 }, { name: '4v4', value: 4 }] }
    ]);
    this.reg('removequeue', 'Remove a queue by channel ID', removequeue, [
      { name: 'channel_id', description: 'Channel ID of the queue to remove', type: 3, required: true }
    ]);
  }

  private registerScoringCommands() {
    this.reg('score', 'Report game score', score, [
      { name: 'game_id', description: 'Game ID', type: 4, required: true },
      { name: 'winning_team', description: 'Winning Team (1 or 2)', type: 4, required: true },
      { name: 'mvps', description: `MVP players (max ${getMaxMvpsPerGame()}, comma-separated IGNs)`, type: 3, required: false },
      { name: 'bedbreaks', description: `Players who broke beds (max ${getMaxBedBreakersPerGame()}, comma-separated IGNs)`, type: 3, required: false },
      { name: 'reason', description: 'Reason for the game result', type: 3, required: false }
    ]);
    this.reg('win', 'Give a win to a user', win, [
      { name: 'user', description: 'User to give win to', type: 6, required: true }
    ]);
    this.reg('lose', 'Give a loss to a user', lose, [
      { name: 'user', description: 'User to give loss to', type: 6, required: true }
    ]);
    this.reg('void', 'Void a game', voidGame, [
      { name: 'game_id', description: 'Game ID', type: 4, required: true },
      { name: 'reason', description: 'Reason for voiding the game', type: 3, required: true }
    ]);
    this.reg('forcevoid', 'Force void the game associated with this channel', forcevoid);
    this.reg('edit', 'Edit user statistics', edit, [
      { name: 'user', description: 'User to edit', type: 6, required: true },
      { name: 'stat', description: 'Statistic to edit', type: 3, required: true, choices: [
        { name: 'ELO', value: 'elo' }, { name: 'Wins', value: 'wins' },
        { name: 'Losses', value: 'losses' }, { name: 'Games', value: 'games' }, { name: 'MVPs', value: 'mvps' },
        { name: 'Kills', value: 'kills' }, { name: 'Deaths', value: 'deaths' }, { name: 'Bed Broken', value: 'bedBroken' },
        { name: 'Final Kills', value: 'finalKills' }, { name: 'Diamonds', value: 'diamonds' }, { name: 'Irons', value: 'irons' },
        { name: 'Gold', value: 'gold' }, { name: 'Emeralds', value: 'emeralds' }, { name: 'Blocks Placed', value: 'blocksPlaced' },
        { name: 'Win Streak', value: 'winStreak' }, { name: 'Lose Streak', value: 'loseStreak' },
        { name: 'KDR', value: 'kdr' }, { name: 'WLR', value: 'wlr' }
      ]},
      { name: 'value', description: 'New value for the statistic', type: 3, required: true }
    ]);
    this.reg('gamescount', 'Show a chart of games count by day and state', gamescount);
    this.reg('strikerequest', 'Request a strike against a player.', strikerequest, [
      { name: 'game_id', type: 3, description: 'The ID of the game.', required: true },
      { name: 'target', type: 6, description: 'The target user to strike.', required: true },
      { name: 'reason', type: 3, description: 'The reason for the strike.', required: true }
    ]);
    this.reg('voidrequest', 'Request to void a game.', voidrequest, [
      { name: 'game_id', type: 3, description: 'The ID of the game.', required: true },
      { name: 'reason', description: 'The reason for voiding the game.', type: 3, required: true }
    ]);
  }

  private registerModerationCommands() {
    this.reg('ban', 'Ban a user from ranked play', ban, [
      { name: 'user', description: 'User to ban (ID or mention)', type: 6, required: true },
      { name: 'preset', description: 'A ban preset (/preset list); fills in the duration and reason', type: 3, required: false, autocomplete: true },
      { name: 'duration', description: 'Ban duration (e.g. 1d, 1h, perm); overrides the preset', type: 3, required: false },
      { name: 'reason', description: 'Reason for ban; overrides the preset', type: 3, required: false }
    ]);
    this.reg('preset', 'Punishment presets for /ban and /mute, here and in game', preset, [
      { name: 'add', description: 'Add or change a preset', type: 1, options: [
        { name: 'name', description: 'Its name, like cheating', type: 3, required: true },
        { name: 'type', description: 'Ban, mute or strike', type: 3, required: true, choices: [
          { name: 'Ban', value: 'ban' }, { name: 'Mute', value: 'mute' }, { name: 'Strike', value: 'strike' }
        ]},
        { name: 'reason', description: 'The reason given', type: 3, required: true },
        { name: 'durations', description: 'Bans and mutes: one per offence, like 1d, 7d, 30d, perm (a step can add :its own reason)', type: 3, required: false },
        { name: 'strikes', description: 'Strike presets: how many strikes it gives (default 1)', type: 4, required: false, minValue: 1, maxValue: 10 }
      ]},
      { name: 'remove', description: 'Remove a preset', type: 1, options: [
        { name: 'name', description: 'The preset', type: 3, required: true, autocomplete: true }
      ]},
      { name: 'list', description: 'Every preset and its steps', type: 1 },
      { name: 'import', description: 'Add presets (and strike rules) from a JSON file; replaces presets with the same names', type: 1, options: [
        { name: 'file', description: 'A .json file with a presets list and optional strikeRules', type: 11, required: true }
      ]}
    ]);
    this.commands.get('preset')!.defaultMemberPermissions = PermissionFlagsBits.Administrator.toString();
    this.reg('unban', 'Remove a rank-ban from a user', unban, [
      { name: 'user', description: 'User to unban (ID or mention)', type: 6, required: true },
      { name: 'reason', description: 'Reason for unban', type: 3, required: false }
    ]);
    this.reg('mute', 'Mute a user in the server', mute, [
      { name: 'user', description: 'User to mute (ID or mention)', type: 6, required: true },
      { name: 'preset', description: 'A mute preset (/preset list); fills in the duration and reason', type: 3, required: false, autocomplete: true },
      { name: 'duration', description: 'Mute duration (e.g. 1d, 1h); overrides the preset', type: 3, required: false },
      { name: 'reason', description: 'Reason for mute; overrides the preset', type: 3, required: false }
    ]);
    this.reg('unmute', 'Unmute a user in the server', unmute, [
      { name: 'user_id', description: 'User ID to unmute', type: 3, required: true }
    ]);
    this.reg('strike', 'Issue a strike to a user', strike, [
      { name: 'user', description: 'User to strike (ID or mention)', type: 6, required: true },
      { name: 'preset', description: 'A strike preset (/preset list); fills in the reason', type: 3, required: false, autocomplete: true },
      { name: 'reason', description: 'Reason for strike; overrides the preset', type: 3, required: false }
    ]);
    this.reg('unstrike', 'Remove a strike from a user', unstrike, [
      { name: 'user', description: 'User to remove strike from (ID or mention)', type: 6, required: true },
      { name: 'reason', description: 'Reason for removing strike', type: 3, required: false }
    ]);
    this.reg('history', 'View a user history of bans, mutes, or strikes', history, [
      { name: 'user_id', description: 'The Discord ID of the user', type: 3, required: true },
      { name: 'type', description: 'The type of history to view (ban, mute, strike)', type: 3, required: true, choices: [
        { name: 'Ban', value: 'ban' }, { name: 'Mute', value: 'mute' }, { name: 'Strike', value: 'strike' }
      ]}
    ]);
    this.reg('punishment', 'See your own punishments', punishment, [
      { name: 'view', description: 'See your current ban, mute and strikes (only you can see it)', type: 1 } as unknown as ApplicationCommandOptionData
    ]);
    this.reg('screenshare', 'Request a screenshare on a user', screenshare, [
      { name: 'user', description: 'User to screenshare', type: 6, required: true },
      { name: 'reason', description: 'Reason for the screenshare', type: 3, required: true },
      { name: 'image', description: 'Proof image attachment', type: 11, required: false }
    ]);
    this.reg('ssclose', 'Close a screenshare session', ssclose, [
      { name: 'reason', description: 'Reason for closing the session', type: 3, required: true }
    ]);
  }

  private registerAccountCommands() {
    this.reg('link', 'Link your Minecraft account with the code from /link in game', link, [
      { name: 'code', description: 'The code /link gave you in game', type: 3, required: true }
    ]);
    this.reg('forceregister', 'Force register a user with an IGN', forceregister, [
      { name: 'user', description: 'User to force register', type: 6, required: true },
      { name: 'ign', description: 'In-game name to register', type: 3, required: true }
    ]);
    this.reg('forcerename', 'Force rename a registered user IGN', forcerename, [
      { name: 'user', description: 'User to force rename', type: 6, required: true },
      { name: 'new_ign', description: 'New in-game name', type: 3, required: true }
    ]);
    this.reg('unregister', 'Unregister a user from the bot', unregister, [
      { name: 'user', description: 'User to unregister', type: 6, required: true }
    ]);
    this.reg('nick', 'Set or remove your nickname', nick, [
      { name: 'action', description: 'set or remove', type: 3, required: true, choices: [
        { name: 'set', value: 'set' }, { name: 'remove', value: 'remove' }
      ]},
      { name: 'nickname', description: 'The nickname to set (only for set action)', type: 3, required: false }
    ]);
    this.reg('refresh', 'Refresh your nickname and roles', refresh);
    this.reg('settings', 'Edit your user settings', settings);
    this.reg('fixall', 'Fix roles and nicknames for all users in the database', fixall);
    this.reg('addelo', 'Add an ELO rank', addelo, [
      { name: 'role_id', description: 'Role ID for this rank', type: 3, required: true },
      { name: 'start_elo', description: 'Starting ELO for this rank', type: 4, required: true },
      { name: 'end_elo', description: 'Ending ELO for this rank', type: 4, required: true },
      { name: 'win_elo', description: 'ELO gained for a win', type: 4, required: true },
      { name: 'lose_elo', description: 'ELO lost for a loss', type: 4, required: true },
      { name: 'mvp_elo', description: 'MVP ELO bonus for this rank', type: 4, required: true },
      { name: 'bed_elo', description: 'ELO gained for breaking a bed', type: 4, required: false }
    ]);
    this.reg('removeelo', 'Remove an ELO rank by role ID', removeelo, [
      { name: 'role_id', description: 'Role ID of the ELO rank to remove', type: 3, required: true }
    ]);
    this.reg('wipe', 'Wipe all stats for a user (except bans, mutes, strikes)', wipe, [
      { name: 'user', description: 'User to wipe stats for', type: 6, required: true }
    ]);
    this.reg('wipeeveryone', 'Wipe all stats for every user (except bans, mutes, strikes)', wipeeveryone);
    this.reg('statreset', 'Reset your own stats (limited by donator role)', statreset);
    this.reg('claimelo', 'Claim your role-based starting ELO (once per season)', claimelo);
  }

  private registerStatsCommands() {
    this.reg('stats', 'Show a player\'s stats card', stats, [
      { name: 'user', description: 'Player to show (you if empty)', type: 6, required: false }
    ]);
    this.reg('leaderboard', 'Show the leaderboard for a stat', leaderboard, [
      { name: 'mode', description: 'Stat to rank by', type: 3, required: false, choices: [
        { name: 'Elo', value: 'elo' }, { name: 'Wins', value: 'wins' }, { name: 'Losses', value: 'losses' },
        { name: 'Games', value: 'games' }, { name: 'MVPs', value: 'mvps' }, { name: 'Kills', value: 'kills' },
        { name: 'Deaths', value: 'deaths' }, { name: 'Beds Broken', value: 'bedBroken' }, { name: 'Final Kills', value: 'finalKills' },
        { name: 'Diamonds', value: 'diamonds' }, { name: 'Irons', value: 'irons' }, { name: 'Gold', value: 'gold' },
        { name: 'Emeralds', value: 'emeralds' }, { name: 'Blocks Placed', value: 'blocksPlaced' },
        { name: 'Winstreak', value: 'winStreak' }, { name: 'Losestreak', value: 'loseStreak' },
        { name: 'KDR', value: 'kdr' }, { name: 'WLR', value: 'wlr' }, { name: 'Level', value: 'level' },
        { name: 'Experience', value: 'experience' }, { name: 'Damage Dealt', value: 'damageDealt' },
        { name: 'Damage Taken', value: 'damageTaken' }, { name: 'Assists', value: 'assists' },
        { name: 'Best Streak', value: 'bestStreak' }, { name: 'First Bloods', value: 'firstBloods' }
      ]},
      { name: 'page', description: 'Page number', type: 4, required: false }
    ]);
    this.reg('recentgames', 'View recent games', recentgames, [
      { name: 'page', description: 'Page number', type: 4, required: false },
      { name: 'user', description: 'Filter by user (Discord ID, username, or mention)', type: 3, required: false }
    ]);
    this.reg('level', 'View level and experience information', level, [
      { name: 'user', description: 'User to view level for (leave empty for yourself)', type: 6, required: false }
    ]);
  }

  private registerSeasonCommands() {
    this.reg('startseason', 'Start a new season', startseason, [
      { name: 'season', description: 'Season number', type: 4, required: true },
      { name: 'chapter', description: 'Chapter number', type: 4, required: true },
      { name: 'name', description: 'Name of the new season', type: 3, required: true },
      { name: 'description', description: 'Description of the new season', type: 3, required: false }
    ]);
    this.reg('endseason', 'End the current active season and migrate data', endseason);
    this.reg('listseasons', 'List all seasons', listseasons);
    this.reg('seasoninfo', 'Show current season information and allowed items', seasoninfo, [
      { name: 'rules', description: 'Which rules to show', type: 3, required: false, choices: [
        { name: 'Season Rules', value: 'season' }, { name: 'PPP Rules', value: 'ppp' }
      ]}
    ]);
  }

  public async registerSlashCommands() {
    try {
      const commands: ApplicationCommandDataResolvable[] = Array.from(this.commands.values()).map((cmd, cmdIndex) => {
        console.log(`[Command Manager] Processing command ${cmdIndex}: ${cmd.name}`);

        const printableOptions = cmd.options ?? cmd.apiData?.options ?? [];
        if (printableOptions.length > 0) {
          printableOptions.forEach((option, index) => {
            if (!option.type) {
              console.error(`[Command Manager] Command "${cmd.name}" (index ${cmdIndex}) option at index ${index} is missing type field:`, JSON.stringify(option, null, 2));
            } else {
              console.log(`[Command Manager] Command "${cmd.name}" option ${index}: type=${option.type}, name=${option.name}`);
            }
          });
        } else {
          console.log(`[Command Manager] Command "${cmd.name}" has no options`);
        }

        if (cmd.apiData) {
          return cmd.apiData;
        }

        return {
          name: cmd.name,
          description: cmd.description,
          options: cmd.options,
          ...(cmd.defaultMemberPermissions ? { defaultMemberPermissions: BigInt(cmd.defaultMemberPermissions) } : {})
        };
      });

      console.log(`[Command Manager] Registering ${commands.length} commands`);


      const guildIds = new Set<string>(this.client.guilds?.cache?.keys() ?? []);
      if (config.guildId) guildIds.add(config.guildId);
      let registered = 0;
      for (const id of guildIds) {
        try {
          const guild = this.client.guilds?.cache?.get(id) ?? await this.client.guilds.fetch(id);
          await guild.commands.set(commands);
          registered++;
          console.log(`[Command Manager] Slash commands registered for ${guild.name} (${id})`);
        } catch (guildError) {
          console.warn(`[Command Manager] Could not register slash commands for guild ${id}:`, guildError instanceof Error ? guildError.message : guildError);
        }
      }
      if (registered > 0) {
        await this.client.application?.commands.set([]);
        console.log('[Command Manager] Cleared global slash commands (server commands are in use)');
      } else {
        await this.client.application?.commands.set(commands);
        console.log('[Command Manager] Slash commands registered globally (no server could be registered)');
      }
    } catch (error) {
      console.error('[Command Manager] Error registering slash commands:', error);

      
      const rawErrors = error instanceof Error
        ? (error as Error & { rawError?: { errors?: unknown } }).rawError
        : undefined;
      if (rawErrors?.errors) {
        console.error('[Command Manager] Detailed error info:', JSON.stringify(rawErrors.errors, null, 2));
      }
    }
  }


}



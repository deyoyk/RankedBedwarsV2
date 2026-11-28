import { handleIngamePunish, IngamePunishPayload } from './ingamePunish';
import { PunishmentPresets } from '../services/PunishmentPresets';
import { SeasonRulesService } from '../services/SeasonRulesService';
import { TourneyService, wire as tourneyWire } from '../services/TourneyService';
import { RawData, WebSocket, WebSocketServer } from 'ws';
import { PresenceService } from '../services/PresenceService';
import { MapInfo, MapsJsonPayload } from '../types/MapInfoMemory';
import type { RankProgress } from '../utils/rankInfo';
import { queuePlayers } from '../types/queuePlayersMemory';
import { GameResult, PlayerData } from '../types/GameTypes';
import { limitBedBreakers, limitMvps } from '../utils/scoringLimits';
import * as http from 'http';
import express from 'express';
import { Client, GuildMember } from 'discord.js';
import config from '../config/config';
import { maxPartySizeForQueue } from '../utils/partyQueue';
import { recentQueueId } from '../utils/lastQueue';
import { getPlayerIgns } from '../utils/playerDirectory';
import { lookupDiscordNames } from '../utils/discordLookup';
import { isValidIgn } from '../utils/inputValidation';
import { LINK_CODE_TTL, linkCodes } from '../services/LinkCodes';
import { settleAbandonedPregame } from '../Matchmaking/pregameStrikes';

const activeScreenshareThreads: {
  [ign: string]: {
    sessionId: string;
    threadId: string;
    expiresAt: number;
  }
} = {};

type MapEntry = MapsJsonPayload['reserved'][number];

type StoredMap = Partial<MapInfo> & { name: string; maxplayers?: number; max_players?: number };

interface WarpTeam {
  players: string[];
}

interface RawPlayerStats {
  kills?: number;
  deaths?: number;
  final_kills?: number;
  finalkills?: number;
  final_deaths?: number;
  finaldeaths?: number;
  beds?: number;
  diamonds?: number;
  irons?: number;
  gold?: number;
  emeralds?: number;
  blocks_placed?: number;
  blocksplaced?: number;
  damage_dealt?: number;
  damagedealt?: number;
  damage_taken?: number;
  damagetaken?: number;
  assists?: number;
  max_streak?: number;
  maxstreak?: number;
  first_blood?: boolean;
  firstblood?: boolean;
  fights?: unknown;
}

interface BuiltPlayerData extends PlayerData {
  finalDeaths?: number;
}

interface QueueStatusEntry {
  min_elo: number;
  max_elo: number;
  current_players: number;
  max_players: number;
  is_ranked: boolean;
  is_picking: boolean;
  players: string[];
}

interface FightRowRaw {
  kills?: unknown;
  damage_dealt?: unknown;
  damageDealt?: unknown;
  damage?: unknown;
}

interface TimelineEvent {
  type: string;
  timestamp: number;
  detail?: string;
  [key: string]: unknown;
}

interface AuthIncomingPayload {
  type: 'auth';
  auth_key: string;
}

interface GameManagerLike {
  scoreGame(gameResult: GameResult, recovery?: boolean, auditSource?: 'discord' | 'minecraft' | 'api' | 'system'): Promise<unknown>;
  voidGame(gameId: number, reason: string, recovery?: boolean, force?: boolean, auditSource?: 'discord' | 'minecraft' | 'api' | 'system'): Promise<unknown>;
  strikePregameLeavers(igns: string[]): Promise<string[]>;
  retryWarp(gameId: number): Promise<{ attempts: number; maxAttempts: number }>;
  createPrivateGame(options: {
    partyId: string;
    map: string;
    team1: string[];
    team2: string[];
  }): Promise<{ gameId: number }>;
  initiateGameWarp(gameId: number): Promise<void>;
  abortGame(gameId: number, reason: string): Promise<void>;
  resumePendingWarps?(): Promise<void>;
}
 


interface WarpPlayersPayload {
  type: 'warp_players';
  game_id: string;
  map: string;
  is_ranked: boolean;
  team1: WarpTeam;
  team2: WarpTeam;
}

interface LinkRequestPayload {
  type: 'link_request';
  uuid: string;
  ign: string;
}

interface CheckPlayerPayload {
  type: 'check_player';
  ign: string;
}

interface ScoringPayload {
  type: 'scoring';
  game_id: string;
  gameid?: string;
  winning_team_number?: number;
  winningTeamNumber?: number;
  winning_team_ign_list?: string[];
  winningteamignlist?: string[];
  mvps: string[];
  beds_broken: string[];
  bedsbroken?: string[];
  players: Record<string, RawPlayerStats>;
  timeline?: unknown;
}

interface PingPayload {
  type: 'ping';
  ping_id?: string;
  timestamp?: number;
}

interface PongPayload {
  type: 'pong';
  ping_id?: string;
  timestamp: number;
  server_online?: number;
  server_max?: number;
  server_tps?: number;
}

interface CallCommandPayload {
  type: 'callcmd';
  call_id: string;
  callId?: string;
  requester: string;
  target: string;
}

interface QueueFromInGamePayload {
  type: 'queuefromingame';
  ign: string;
  uuid: string;
}

interface QueueStatusPayload {
  type: 'queuestatus';
  queues: Record<string, QueueStatusEntry>;
  timestamp: number;
}

interface AutoSSPayload {
  type: 'autoss';
  targetign: string;
  requestign: string;
  uuid: string;
  reason?: string;
  loggedoff?: boolean;
  untilgameend?: boolean;
}

interface AutoSSGameEndPayload {
  type: 'autoss_game_end';
  targetigns: string[];
}

interface PlayerStatusUpdatePayload {
  type: 'player_status_update';
  ign: string;
  online: boolean;
  original_ign_case?: string;
}

interface ScreenShareDontLogPayload {
  type: 'screensharedontlog';
  ign: string;
  uuid: string;
}

interface ScreenShareDontLogSuccessPayload {
  type: 'screensharedontlog_success';
  uuid: string;
}

interface ScreenShareDontLogFailurePayload {
  type: 'screensharedontlog_failure';
  uuid: string;
}

interface CallSuccessPayload {
  type: 'callsuccess';
  call_id: string;
  callId?: string;
}

interface CallFailurePayload {
  type: 'callfailure';
  call_id: string;
  callId?: string;
  reason: string;
}

interface QueueFromInGameSuccessPayload {
  type: 'queuefromingame_success';
  uuid: string;
}

interface QueueFromInGameFailurePayload {
  type: 'queuefromingame_fail';
  reason: string;
  uuid: string;
}

interface PrivateFromInGamePayload {
  type: 'privatefromingame';
  ign: string;
  uuid: string;
  map?: string;
}

interface PrivateFromInGameSuccessPayload {
  type: 'privatefromingame_success';
  uuid: string;
  game_id?: number;
  map: string;
}

interface PrivateFromInGameFailurePayload {
  type: 'privatefromingame_fail';
  reason: string;
  uuid: string;
}

interface AutoSSSuccessPayload {
  type: 'autoss_success';
  uuid: string;
}

interface AutoSSFailurePayload {
  type: 'autoss_fail';
  uuid: string;
  error: string;
}

interface BotBanPayload {
  type: 'botban';
  ign: string;
  reason: string;
  duration?: number;
}

interface BotMutePayload {
  type: 'botmute';
  ign: string;
  reason: string;
  duration?: number;
}

interface BotUnbanPayload {
  type: 'botunban';
  ign: string;
  reason: string;
}

interface BotUnmutePayload {
  type: 'botunmute';
  ign: string;
  reason: string;
}

interface ScoringSuccessPayload {
  type: 'scoringsuccess';
  game_id: number;
  gameid?: number;
  players: string[];
  elo?: Array<{ ign: string; before: number; after: number; rank: RankProgress | null }>;
}

interface ScoringSettledPayload {
  type: 'scoringsettled';
  game_id: number;
}

interface GameVoidedPayload {
  type: 'gamevoided';
  game_id: number;
  gameid?: number;
  reason: string;
  players: string[];
}

interface GameStartPayload {
  type: 'game_start';
  game_id: string;
  gameid?: string;
  arena: string;
  timestamp?: number;
}

interface MapsInfoPayload {
  type: 'maps_info';
  reserved: MapEntry[];
  locked: MapEntry[];
  disabled: MapEntry[];
}

interface SeasonRulesPayload {
  type: 'season_rules';
  season?: unknown;
  ppp?: unknown;
}

interface PlayerStatusPayload {
  type: 'player_status';
  ign: string;
  online: boolean;
  original_ign_case?: string;
}

interface HostPrivateGameResultPayload {
  type: 'host_private_game_result';
  request_id?: string;
  ok?: boolean;
  message?: string;
  map?: string;
  players?: string[];
  missing?: string[];
}

export interface HostPrivateGameRequest {
  map?: string;
  players?: string[];
  teams?: string[][];
  /** Teams picked on Discord: the server puts the n-th team on the map's n-th colour, with no team selector. */
  fixedTeams?: boolean;
}

export interface HostPrivateGameResult {
  ok: boolean;
  /** Matches the private_game_update messages the server sends for this game. */
  requestId?: string;
  message: string;
  map?: string;
  players: string[];
  missing: string[];
}

interface BedwarsPlayersStatusPayload {
  type: 'bedwars_players_status';
  request_id?: string;
  players?: Record<string, boolean>;
  online?: Record<string, boolean>;
}

interface LeaderboardRequestPayload {
  type: 'leaderboard_request';
  request_id?: string;
  mode?: string;
  page?: number;
}

interface DiscordLookupPayload {
  type: 'discord_lookup';
  request_id?: string;
  igns?: unknown[];
}

interface StatsRequestPayload {
  type: 'stats_request';
  request_id?: string;
  ign?: string;
}

interface PermissionPayload {
  type: 'permission';
  [command: string]: string[] | 'permission';
}

interface PregameAbandonedPayload {
  type: 'pregame_abandoned';
  game_id: string;
  left_players?: unknown[];
}

interface VoidingPayload {
  type: 'voiding';
  game_id: string;
  gameid?: string;
  reason: string;
}

interface TourneySetPayload {
  type: 'pg_tourney_set';
  enabled?: unknown;
  by?: unknown;
}

type IncomingPayload =
  | TourneySetPayload
  | IngamePunishPayload
  | WarpPlayersPayload
  | LinkRequestPayload
  | CheckPlayerPayload
  | ScoringPayload
  | PingPayload
  | PongPayload
  | CallCommandPayload
  | QueueFromInGamePayload
  | QueueStatusPayload
  | PrivateFromInGamePayload
  | AutoSSPayload
  | AutoSSGameEndPayload
  | PlayerStatusUpdatePayload
  | ScreenShareDontLogPayload
  | ScreenShareDontLogSuccessPayload
  | ScreenShareDontLogFailurePayload
  | CallSuccessPayload
  | CallFailurePayload
  | QueueFromInGameSuccessPayload
  | QueueFromInGameFailurePayload
  | PrivateFromInGameSuccessPayload
  | PrivateFromInGameFailurePayload
  | AutoSSSuccessPayload
  | AutoSSFailurePayload
  | BotBanPayload
  | BotMutePayload
  | BotUnbanPayload
  | BotUnmutePayload
  | ScoringSuccessPayload
  | ScoringSettledPayload
  | GameVoidedPayload
  | GameStartPayload
  | MapsInfoPayload
  | SeasonRulesPayload
  | PlayerStatusPayload
  | BedwarsPlayersStatusPayload
  | HostPrivateGameResultPayload
  | LeaderboardRequestPayload
  | StatsRequestPayload
  | PermissionPayload
  | VoidingPayload
  | DiscordLookupPayload
  | PregameAbandonedPayload
  | AuthIncomingPayload;

export class WebSocketManager {
  
  private async handleAutoSSGameEnd(msg: AutoSSGameEndPayload) {
    const guild = this.discordClient?.guilds.cache.first();
    if (!guild || !Array.isArray(msg.targetigns)) return;
    const { ScreenshareService } = await import('../services/ScreenshareService');
    await ScreenshareService.startAfterGame(guild, msg.targetigns);
  }

  private async handleAutoSS(msg: AutoSSPayload) {
    const { targetign, requestign, uuid } = msg;
    const fail = (error: string) => this.send({ type: 'autoss_fail', uuid, error });
    if (!targetign || !requestign || !uuid) {
      fail('Missing target, requester or request id');
      return;
    }
    try {
      const User = (await import('../models/User')).default;
      const [targetUser, requesterUser] = await Promise.all([
        User.findOne({ ign: targetign }).collation({ locale: 'en', strength: 2 }).select('discordId').lean(),
        User.findOne({ ign: requestign }).collation({ locale: 'en', strength: 2 }).select('discordId').lean()
      ]);

      if (!targetUser) {
        fail(`${targetign} is not registered`);
        return;
      }
      if (!requesterUser) {
        fail('You are not registered');
        return;
      }

      const guild = this.discordClient?.guilds.cache.first();
      if (!guild) {
        fail('Discord server is not available');
        return;
      }

      const reason = (typeof msg.reason === 'string' ? msg.reason.trim() : '') || 'Requested in-game';
      const { ScreenshareService } = await import('../services/ScreenshareService');
      const result = await ScreenshareService.createSession(
        guild,
        targetUser.discordId,
        requesterUser.discordId,
        reason,
        '',
        { fromGame: true, untilGameEnd: msg.untilgameend === true }
      );
      if (!result.success) {
        fail(result.error ?? 'Failed to create screenshare session');
        return;
      }

      const session = result.session!;
      const posted = await ScreenshareService.postRequest(guild, session, {
        targetName: session.targetIgn,
        dontlogResult: result.dontlogResult,
        loggedOff: msg.loggedoff === true
      });
      if (!posted.success) {
        fail(posted.error ?? 'Failed to post screenshare request');
        return;
      }

      this.send({ type: 'autoss_success', uuid });

      if (!session.waitingForGame) {
        const frozen = await ScreenshareService.freezeSession(guild, session, 'system');
        if (!frozen.success) {
          console.warn(`[WebSocketManager] Could not freeze ${session.targetIgn} for an in-game screenshare: ${frozen.error}`);
        }
      }
    } catch (e) {
      console.error('[WebSocketManager] autoss error:', e);
      fail('Internal error while creating the screenshare request');
    }
  }
  private wss: WebSocketServer;
  private client: WebSocket | null = null;
  private allMaps: StoredMap[] = [];
  private reservedMaps: StoredMap[] = [];
  private lockedMaps: StoredMap[] = [];
  private disabledMaps: StoredMap[] = [];
  
  
  
  private checkPlayerCallbacks: Map<string, Set<(online: boolean, original_ign_case?: string) => void>> = new Map();
  private bedwarsCheckCallbacks: Map<string, (players: Record<string, boolean>, online: Record<string, boolean>) => void> = new Map();
  private hostPrivateCallbacks: Map<string, (result: HostPrivateGameResult) => void> = new Map();
  private listeners: { [type: string]: Set<(msg: IncomingPayload) => void> } = {};
  private globalHandlers: { [type: string]: ((msg: IncomingPayload) => void) | undefined } = {};
  private queueFromInGameLocks: Map<string, Promise<void>> = new Map();
  private gameManager: GameManagerLike | null = null;
  private queueStatusInterval: NodeJS.Timeout | null = null;
  private heartbeatInterval: NodeJS.Timeout | null = null;
  private lastQueueStatusHash: string | null = null;
  private lastPingMs: number | null = null;
  private lastPingAt = 0;
  private lastServerOnline: number | null = null;
  private lastServerMax: number | null = null;
  private lastServerTps: number | null = null;
  private lastServerStatsAt = 0;

  public getLastPing(maxAgeMs = 45000): number | null {
    if (this.lastPingMs === null) return null;
    if (Date.now() - this.lastPingAt > maxAgeMs) return null;
    return this.lastPingMs;
  }

  public getServerStats(maxAgeMs = 90000): { online: number; max: number | null; tps: number | null } | null {
    if (this.lastServerOnline === null) return null;
    if (Date.now() - this.lastServerStatsAt > maxAgeMs) return null;
    return { online: this.lastServerOnline, max: this.lastServerMax, tps: this.lastServerTps };
  }

  private recordServerStats(msg: PongPayload): void {
    if (typeof msg.server_online !== 'number') return;
    this.lastServerOnline = msg.server_online;
    this.lastServerMax = typeof msg.server_max === 'number' ? msg.server_max : null;
    this.lastServerTps = typeof msg.server_tps === 'number' ? msg.server_tps : null;
    this.lastServerStatsAt = Date.now();
  }
  private dontLogCallbacks: Map<string, (result: { online: boolean; dontlog: boolean }) => void> = new Map();

  public async requestDontLog(ign: string, uuid: string): Promise<{ online: boolean; dontlog: boolean }> {
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.dontLogCallbacks.delete(uuid);
        resolve({ online: false, dontlog: false });
      }, 10000);

      this.dontLogCallbacks.set(uuid, (result) => {
        clearTimeout(timeout);
        this.dontLogCallbacks.delete(uuid);
        resolve(result);
      });
      this.send({ type: 'screensharedontlog', ign, uuid });
    });
  }

  public registerScreenshareThread(info: { ign: string; sessionId: string; threadId: string; expiresAt: number }): void {
    const now = Date.now();
    for (const key of Object.keys(activeScreenshareThreads)) {
      if (activeScreenshareThreads[key].expiresAt <= now) {
        delete activeScreenshareThreads[key];
      }
    }
    activeScreenshareThreads[info.ign.toLowerCase()] = info;
  }

  public unregisterScreenshareThread(ign: string): void {
    delete activeScreenshareThreads[String(ign).toLowerCase()];
  }
  
  public server: http.Server;
  public app: express.Application;

  public setGlobalHandler(type: string, handler: (msg: IncomingPayload) => void) {
    this.globalHandlers[type] = handler;
  }
  private discordClient: Client | undefined;

  constructor(port: number, discordClient?: Client, path?: string) {
    this.app = express();
    this.server = http.createServer(this.app);
    
    this.wss = new WebSocketServer({ 
      server: this.server,
      path: path
    });
    
    this.discordClient = discordClient;
    
    global._wsManager = this;
    PunishmentPresets.onChange(presets => this.send({ type: 'punish_presets', presets }));
    TourneyService.onChange(state => this.send(tourneyWire(state)));
    
    this.wss.on('connection', (ws, _req) => {
      console.log('[WebSocketManager] New WebSocket connection established');
      
      let isAuthenticated = false;

      ws.on('error', (error) => {
        console.error('[WebSocketManager] WebSocket connection error:', error.message || error);
        try {
          ws.close();
        } catch {
        }
      });

      ws.on('message', (data) => {
        if (!isAuthenticated) {
          let msg;
          try {
            msg = JSON.parse(data.toString());
          } catch {
            console.error('[WebSocketManager] Invalid JSON in auth message:', data.toString());
            ws.send(JSON.stringify({ type: 'auth_failure', message: 'Invalid JSON format' }));
            ws.close();
            return;
          }
          
          if (msg.type === 'auth' && process.env.AUTH_KEY && msg.auth_key === process.env.AUTH_KEY) {
            isAuthenticated = true;
            if (this.client && this.client !== ws) {
              console.warn('[WebSocketManager] Replacing existing authenticated client with new connection');
              try {
                this.client.removeAllListeners('close');
                this.client.close();
              } catch (oldClientError) {
                console.warn('[WebSocketManager] Failed to close previous client:', oldClientError instanceof Error ? oldClientError.message : oldClientError);
              }
            }
            this.client = ws; 
            this.lastQueueStatusHash = null;
            this.startQueueStatusBroadcast();
            PresenceService.setConnected(true);
            console.log('[WebSocketManager] Client authenticated successfully');
            ws.send(JSON.stringify({ type: 'auth_success', message: 'Authentication successful' }));
            void this.sendPresets();
            void this.gameManager?.resumePendingWarps?.();
          } else {
            console.error('[WebSocketManager] Authentication failed for new connection');
            ws.send(JSON.stringify({ type: 'auth_failure', message: 'Invalid authentication key' }));
            ws.close();
            return;
          }
        } else {
          this.handleMessage(data.toString());
        }
      });
      
      ws.on('close', () => {
        if (this.client === ws) {
          this.client = null;
          this.stopQueueStatusBroadcast();
          this.bedwarsCheckCallbacks.clear();
          this.failHostPrivateRequests();
          PresenceService.setConnected(false);
        }
      });
    });
    
    
    this.startServer(port, path);
    this.startQueueStatusBroadcast();
    this.startHeartbeat();
  }
  
  private startHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
    }
    this.heartbeatInterval = setInterval(async () => {
      const client = this.client;
      if (!client || client.readyState !== client.OPEN) return;
      const ping = await this.getPing().catch(() => null);
      if (ping === null && this.client === client) {
        console.warn('[WebSocketManager] Client heartbeat failed, closing dead connection');
        this.client = null;
        this.bedwarsCheckCallbacks.clear();
        this.failHostPrivateRequests();
        PresenceService.setConnected(false);
        try {
          client.removeAllListeners('close');
          client.close();
        } catch {
        }
        this.stopQueueStatusBroadcast();
      }
    }, 30000);
    this.heartbeatInterval.unref?.();
  }
  
  private startServer(port: number, path?: string): void {
    this.server.on('error', (e: Error) => {
      if ('code' in e && (e as NodeJS.ErrnoException).code === 'EADDRINUSE') {
        console.error(`[WebSocketManager] Port ${port} is already in use. Cannot start WebSocket server.`);
      } else {
        console.error('[WebSocketManager] Server error:', e);
      }
    });
    
    this.server.listen(port, () => {
      console.log(`[WebSocketManager] Listening on port ${port}${path ? ` with path ${path}` : ''}`);
    });
  }

  private async handleMessage(data: string) {
    let msg: IncomingPayload;
    try {
      msg = JSON.parse(data);
    } catch {
      console.error('[WebSocketManager] Invalid JSON:', data);
      return;
    }
    
    if (msg.type === 'auth') {
      const authMsg = msg;
      if (process.env.AUTH_KEY && authMsg.auth_key === process.env.AUTH_KEY) {
        this.lastQueueStatusHash = null;
        this.send({ type: 'auth_success', message: 'Authentication successful' });
        void this.sendPresets();
        console.log('[WebSocketManager] Authentication successful');
        void this.getPing().catch(() => null);
        const resumeTimer = setTimeout(() => {
          void this.gameManager?.resumePendingWarps?.();
        }, 3000);
        resumeTimer.unref?.();
      } else {
        this.send({ type: 'auth_failure', message: 'Invalid authentication key' });
        console.error('[WebSocketManager] Authentication failed');
        if (this.client) {
          this.client.close();
        }
      }
      return;
    }
    
    if (!msg.type) {
      console.error('[WebSocketManager] Message missing type:', msg);
      return;
    }
    
    if (msg.type && this.globalHandlers[msg.type]) {
      this.globalHandlers[msg.type]?.(msg);
      return;
    }

    switch (msg.type) {
      case 'autoss':
        await this.handleAutoSS(msg);
        break;
      case 'autoss_game_end':
        await this.handleAutoSSGameEnd(msg);
        break;
      case 'player_status_update':
        await this.handlePlayerStatusUpdate(msg);
        break;
      case 'screensharedontlog_success':
        this.handleDontLogCallback(msg, true);
        break;
      case 'screensharedontlog_failure':
        this.handleDontLogCallback(msg, false);
        break;
      case 'ping':
        this.send({ type: 'pong', ping_id: msg.ping_id, timestamp: Date.now() });
        break;
      case 'pong':
        this.recordServerStats(msg);
        break;
      case 'callcmd':
        this.handleCallCommand(msg);
        break;
      case 'queuefromingame':
        this.handleQueueFromInGame(msg);
        break;
      case 'link_request':
        void this.handleLinkRequest(msg);
        break;
      case 'privatefromingame':
        this.handlePrivateFromInGame(msg);
        break;
      case 'game_start':
        this.handleGameStart(msg);
        break;
      case 'maps_info':
        this.handleMapsInfo(msg);
        break;
      case 'season_rules':
        await this.handleSeasonRules(msg);
        break;
      case 'player_status':
        this.handlePlayerStatus(msg);
        break;
      case 'bedwars_players_status':
        this.handleBedwarsPlayersStatus(msg);
        break;
      case 'host_private_game_result':
        this.handleHostPrivateGameResult(msg);
        break;
      case 'leaderboard_request':
        await this.handleLeaderboardRequest(msg);
        break;
      case 'stats_request':
        await this.handleStatsRequest(msg);
        break;
      case 'discord_lookup':
        await this.handleDiscordLookup(msg);
        break;
      case 'ingame_punish':
        await this.handleIngamePunish(msg);
        break;
      case 'pg_tourney_set':
        await this.handleTourneySet(msg);
        break;
      case 'permission':
        this.handlePermission(msg);
        break;
      case 'scoring':
        this.handleScoring(msg);
        break;
      case 'voiding':
        this.handleVoiding(msg);
        break;
      case 'pregame_abandoned':
        this.handlePregameAbandoned(msg);
        break;
      default:
        if (msg.type && this.listeners[msg.type]) {
          for (const cb of this.listeners[msg.type]) {
            cb(msg);
          }
        }
        break;
    }
  }

  private async handlePlayerStatusUpdate(msg: PlayerStatusUpdatePayload) {
    if (typeof msg.online === 'boolean') {
      PresenceService.ingest(msg.ign, msg.online);
    }
    const ignKey = msg.ign?.toLowerCase();
    const threadInfo = ignKey ? activeScreenshareThreads[ignKey] : undefined;
    if (ignKey && threadInfo && Date.now() >= threadInfo.expiresAt) {
      delete activeScreenshareThreads[ignKey];
      return;
    }
    if (threadInfo && Date.now() < threadInfo.expiresAt) {
      try {
        const guild = this.discordClient?.guilds.cache.first();
        if (guild) {
          const thread = guild.channels.cache.get(threadInfo.threadId) ?? await guild.channels.fetch(threadInfo.threadId).catch(() => null);
          if (thread && thread.isTextBased()) {
            const statusMsg = msg.online
              ? `**${msg.original_ign_case || msg.ign}** joined the server.`
              : `**${msg.original_ign_case || msg.ign}** left the server.`;
            await thread.send(statusMsg);
          }
        }
      } catch (e) {
        console.error('[WebSocketManager] Failed to send player status update to thread:', e);
      }
    }
  }

  private handleDontLogCallback(msg: ScreenShareDontLogSuccessPayload | ScreenShareDontLogFailurePayload, success: boolean) {
    if (msg.uuid && this.dontLogCallbacks.has(msg.uuid)) {
      this.dontLogCallbacks.get(msg.uuid)!({ online: success, dontlog: success });
      this.dontLogCallbacks.delete(msg.uuid);
    }
  }

  private handleGameStart(msg: GameStartPayload) {
    (async () => {
      try {
        const gameIdRaw = msg.game_id || msg.gameid;
        const gameId = gameIdRaw;

        const Game = (await import('../models/Game')).default;
        const game = await Game.findOne({ gameId: parseInt(String(gameId)) }).select('gameId channels.text').lean();
        if (!game) return;
        await Game.updateOne(
          { gameId: parseInt(String(gameId)), state: 'pending' },
          { $set: { state: 'active' } },
        ).catch(() => undefined);
        const guild = this.discordClient?.guilds.cache.first();
        if (!guild) return;

        let channel;
        try {
          channel = guild.channels.cache.get(game.channels.text) ?? await guild.channels.fetch(game.channels.text);
        } catch (err) {
          if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 10003) {
            console.warn(`[WebSocketManager] Channel ${game.channels.text} not found (may have been deleted).`);
            return;
          } else {
            throw err;
          }
        }
        if (!channel || !channel.isTextBased()) return;

        const { successEmbed } = (await import('../utils/betterembed')).embedsFor('Game');
        const embed = successEmbed(
          `Game started in arena: \`${msg.arena || 'Unknown'}\`\nStart time: <t:${Math.floor((msg.timestamp || Date.now())/1000)}:F>`,
          'Game Started!'
        ).builder;
        embed.setTimestamp(new Date(msg.timestamp || Date.now()));
        await channel.send({ embeds: [embed] });
      } catch (err) {
        console.error('[WebSocketManager] Error handling game_start:', err);
      }
    })();
  }

  private async handleSeasonRules(msg: SeasonRulesPayload) {
    try {
      await SeasonRulesService.save(msg.season, msg.ppp);
    } catch (error) {
      console.error('[WebSocketManager] Could not save the season rules:', error instanceof Error ? error.message : error);
    }
  }

  private handleMapsInfo(payload: MapsJsonPayload) {
    const reservedMapsArr = Array.isArray(payload.reserved) ? payload.reserved : [];
    const lockedMapsArr = Array.isArray(payload.locked) ? payload.locked : [];
    const disabledMapsArr = Array.isArray(payload.disabled) ? payload.disabled : [];
    const allMapsMap = new Map<string, StoredMap>();
    for (const m of [...reservedMapsArr, ...lockedMapsArr, ...disabledMapsArr]) {
      allMapsMap.set(m.name, {
        ...m,
        maxplayers: m.maxplayers ?? m.max_players,
        max_players: m.max_players ?? m.maxplayers
      });
    }
    this.allMaps = Array.from(allMapsMap.values());
    this.reservedMaps = reservedMapsArr.map((m: MapEntry) => ({
      ...m,
      maxplayers: m.maxplayers ?? m.max_players,
      max_players: m.max_players ?? m.maxplayers
    }));
    this.lockedMaps = lockedMapsArr.map((m: MapEntry) => ({
      ...m,
      maxplayers: m.maxplayers ?? m.max_players,
      max_players: m.max_players ?? m.maxplayers
    }));
    this.disabledMaps = disabledMapsArr.map((m: MapEntry) => ({
      ...m,
      maxplayers: m.maxplayers ?? m.max_players,
      max_players: m.max_players ?? m.maxplayers
    }));
    console.log(`[WebSocketManager] Received map data: ${this.allMaps.length} map(s) (${reservedMapsArr.length} available, ${lockedMapsArr.length} locked, ${disabledMapsArr.length} disabled)`);
  }

  private handlePlayerStatus(msg: PlayerStatusPayload) {
    const ign = typeof msg.ign === 'string' ? msg.ign.toLowerCase() : '';
    const callbacks = this.checkPlayerCallbacks.get(ign);
    if (callbacks && callbacks.size > 0) {
      for (const cb of Array.from(callbacks)) {
        cb(msg.online, msg.original_ign_case);
      }
      this.checkPlayerCallbacks.delete(ign);
    }
  }

  private handleBedwarsPlayersStatus(msg: BedwarsPlayersStatusPayload) {
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    if (!requestId) return;
    const callback = this.bedwarsCheckCallbacks.get(requestId);
    if (!callback) return;
    this.bedwarsCheckCallbacks.delete(requestId);
    callback(
      msg.players && typeof msg.players === 'object' ? msg.players : {},
      msg.online && typeof msg.online === 'object' ? msg.online : {}
    );
  }

  private async handleLeaderboardRequest(msg: LeaderboardRequestPayload) {
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    if (!requestId) return;
    const mode = typeof msg.mode === 'string' ? msg.mode : 'elo';
    const validModes = new Set([
      'elo', 'kills', 'deaths', 'wins', 'losses', 'games', 'winStreak', 'loseStreak',
      'kdr', 'wlr', 'finalKills', 'finalDeaths', 'bedBroken', 'mvps', 'diamonds', 'irons',
      'gold', 'emeralds', 'blocksPlaced', 'level', 'experience', 'playtimeSeconds',
      'peakElo', 'damageDealt', 'damageTaken', 'assists', 'bestStreak', 'firstBloods'
    ]);
    const entries: Record<string, { ign: string; value: number | string }> = {};
    if (validModes.has(mode)) {
      const page = Math.max(1, Math.min(100, Number(msg.page) || 1));
      const skip = (page - 1) * 10;
      try {
        const User = (await import('../models/User')).default;
        const users = await User.find()
          .sort({ [mode]: -1 })
          .skip(skip)
          .limit(10)
          .select(`ign ${mode}`)
          .lean();
        users.forEach((user, index) => {
          const rawValue = (user as Record<string, unknown>)[mode];
          entries[String(skip + index + 1)] = {
            ign: typeof user.ign === 'string' ? user.ign : '',
            value: typeof rawValue === 'number' || typeof rawValue === 'string' ? rawValue : 0
          };
        });
      } catch (error) {
        console.error('[WebSocketManager] Leaderboard request failed:', error);
      }
    }
    this.send({ type: 'leaderboard_data', request_id: requestId, entries });
  }

  private async handleIngamePunish(msg: IngamePunishPayload) {
    const User = (await import('../models/User')).default;
    const result = await handleIngamePunish(msg, {
      findUser: async (ign) => await User.findOne({ ign }).collation({ locale: 'en', strength: 2 })
        .select('discordId').lean() as { discordId: string } | null,
      guild: () => this.discordClient?.guilds.cache.first() ?? null,
      botId: () => this.discordClient?.user?.id ?? 'minecraft',
      notifier: this
    });
    this.send(result);
  }

  private async handleTourneySet(msg: TourneySetPayload) {
    const by = typeof msg.by === 'string' && msg.by.trim() ? msg.by.trim() : 'Console';
    try {
      if (typeof msg.enabled === 'boolean' && msg.enabled !== TourneyService.current().enabled) {
        await TourneyService.set(msg.enabled, by, 'minecraft');
        return;
      }
    } catch (error) {
      console.warn('[WebSocketManager] Could not change tourney mode:', error instanceof Error ? error.message : error);
    }
    this.send(tourneyWire(TourneyService.current()));
  }

  private async sendPresets(): Promise<void> {
    this.send(tourneyWire(TourneyService.current()));
    try {
      this.send({ type: 'punish_presets', presets: await PunishmentPresets.wire() });
    } catch (error) {
      console.warn('[WebSocketManager] Could not send the punishment presets:', error instanceof Error ? error.message : error);
    }
  }

  private async handleDiscordLookup(msg: DiscordLookupPayload) {
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    if (!requestId) return;
    const igns = Array.isArray(msg.igns) ? msg.igns.filter((n): n is string => typeof n === 'string' && n.trim() !== '') : [];
    const User = (await import('../models/User')).default;
    const results = await lookupDiscordNames(igns, {
      discordIdOf: async (ign) => {
        const user = await User.findOne({ ign }).collation({ locale: 'en', strength: 2 }).select('discordId').lean() as { discordId?: string } | null;
        return user?.discordId ?? null;
      },
      usernameOf: async (discordId) => {
        const fetched = await this.discordClient?.users.fetch(discordId).catch(() => null);
        return fetched?.username ?? null;
      }
    });
    this.send({ type: 'discord_lookup_data', request_id: requestId, results });
  }

  private async handleStatsRequest(msg: StatsRequestPayload) {
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    const ign = typeof msg.ign === 'string' ? msg.ign.trim() : '';
    if (!requestId || !ign) return;
    let data: Record<string, unknown> | null = null;
    try {
      const User = (await import('../models/User')).default;
      const user = await User.findOne({ ign })
        .collation({ locale: 'en', strength: 2 })
        .lean() as Record<string, unknown> | null;
      if (user) {
        const copy = { ...user };
        delete copy._id;
        delete copy.__v;
        delete copy.recentGames;
        delete copy.dailyElo;
        const { dailyStats, lifetimeStats } = await import('../utils/periodStats');
        copy.daily = dailyStats(user.recentGames as Parameters<typeof dailyStats>[0]);
        try {
          const SeasonStats = (await import('../models/SeasonStats')).default;
          const past = await SeasonStats.find({ discordId: user.discordId }).lean() as unknown as Record<string, unknown>[];
          copy.lifetime = lifetimeStats(user, past);
        } catch (error) {
          console.error('[WebSocketManager] Past seasons for lifetime stats failed:', error);
        }
        try {
          const EloRank = (await import('../models/EloRank')).default;
          const { rankProgressFor } = await import('../utils/rankInfo');
          const ranks = await EloRank.find().lean();
          copy.rank = rankProgressFor(Number(copy.elo) || 0, ranks, this.discordClient?.guilds.cache.first());
        } catch (error) {
          console.error('[WebSocketManager] Rank lookup for stats failed:', error);
        }
        data = copy;
      }
    } catch (error) {
      console.error('[WebSocketManager] Stats request failed:', error);
    }
    this.send({ type: 'stats_data', request_id: requestId, data });
  }

  private handlePermission(_msg: PermissionPayload) {
    console.log('[WebSocketManager] Ignored command permissions from the plugin; they are set with /rbwconfig');
  }

  private determineWinningTeam(msg: ScoringPayload): number | undefined {
    const winningNumber = msg.winning_team_number ?? msg.winningTeamNumber;
    if (winningNumber != null && winningNumber !== 0) return winningNumber;
    const ignList = msg.winning_team_ign_list ?? msg.winningteamignlist;
    if (ignList && Array.isArray(ignList)) {
      console.log(`[WebSocketManager] Winning team determined from IGNs: ${ignList.join(', ')}`);
      return undefined;
    }
    console.error('[WebSocketManager] No winning team information provided');
    return undefined;
  }

  private calculateMvpsFromStats(players: Record<string, RawPlayerStats> | undefined, msgMvps?: string[]): string[] {
    if (msgMvps && msgMvps.length > 0) return limitMvps(msgMvps);
    let maxKills = -1;
    let mvps: string[] = [];
    for (const [ign, stats] of Object.entries(players || {})) {
      const kills = stats.kills ?? 0;
      if (kills > maxKills) {
        maxKills = kills;
        mvps = [ign];
      } else if (kills === maxKills) {
        mvps.push(ign);
      }
    }
    return limitMvps(mvps);
  }

  private buildPlayerData(players: Record<string, RawPlayerStats> | undefined, bedbreaks: string[]): Record<string, BuiltPlayerData> {
    const playerData: Record<string, BuiltPlayerData> = {};
    for (const [ign, stats] of Object.entries(players || {})) {
      const beds = typeof stats.beds === 'number' && stats.beds >= 0
        ? stats.beds
        : (bedbreaks.includes(ign) ? 1 : 0);
      playerData[ign] = {
        kills: stats.kills ?? 0,
        deaths: stats.deaths ?? 0,
        bedBroken: beds,
        finalKills: stats.final_kills ?? stats.finalkills ?? 0,
        finalDeaths: stats.final_deaths ?? stats.finaldeaths ?? 0,
        diamonds: stats.diamonds ?? 0,
        irons: stats.irons ?? 0,
        gold: stats.gold ?? 0,
        emeralds: stats.emeralds ?? 0,
        blocksPlaced: stats.blocks_placed ?? stats.blocksplaced ?? 0,
        damageDealt: stats.damage_dealt ?? stats.damagedealt ?? 0,
        damageTaken: stats.damage_taken ?? stats.damagetaken ?? 0,
        assists: stats.assists ?? 0,
        maxStreak: stats.max_streak ?? stats.maxstreak ?? 0,
        firstBlood: (stats.first_blood ?? stats.firstblood) === true,
        fights: this.buildFights(stats.fights)
      };
    }
    return playerData;
  }

  private buildFights(fightsRaw: unknown): Record<string, { kills: number; damageDealt: number }> {
    const fights: Record<string, { kills: number; damageDealt: number }> = {};
    if (!fightsRaw || typeof fightsRaw !== 'object') return fights;
    let count = 0;
    for (const [opponent, rowRaw] of Object.entries(fightsRaw)) {
      if (typeof opponent !== 'string' || !opponent || opponent.length > 32) continue;
      if (opponent === '__proto__' || opponent === 'constructor' || opponent === 'prototype') continue;
      const row: FightRowRaw = typeof rowRaw === 'object' && rowRaw !== null ? rowRaw as FightRowRaw : {};
      const kills = typeof row.kills === 'number' && row.kills >= 0 ? Math.floor(row.kills) : 0;
      const damageDealt = typeof row.damage_dealt === 'number' && row.damage_dealt >= 0 ? row.damage_dealt
        : typeof row.damageDealt === 'number' && row.damageDealt >= 0 ? row.damageDealt
        : typeof row.damage === 'number' && row.damage >= 0 ? row.damage : 0;
      if (kills === 0 && damageDealt === 0) continue;
      fights[opponent] = { kills, damageDealt };
      if (++count >= 16) break;
    }
    return fights;
  }

  private handleScoring(msg: ScoringPayload) {
    const gameIdRaw = msg.game_id ?? msg.gameid;
    console.log(`[WebSocketManager] Received scoring message for game ${gameIdRaw}`);
    
    if (!this.gameManager) {
      console.error('[WebSocketManager] GameManager not available for scoring');
      return;
    }
    
    const { players, mvps: msgMvps } = msg;
    const winningteamignlist = msg.winning_team_ign_list ?? msg.winningteamignlist;
    const msgBedsbroken = msg.beds_broken ?? msg.bedsbroken;
    const gameid = String(gameIdRaw ?? '');
    const gameIdNum = parseInt(gameid, 10);
    if (isNaN(gameIdNum) || gameIdNum <= 0) {
      console.error('[WebSocketManager] Invalid game ID in scoring message:', gameid);
      return;
    }

    const winningTeam = this.determineWinningTeam(msg);
    const mvps = this.calculateMvpsFromStats(players, msgMvps);
    const bedbreaks: string[] = limitBedBreakers(Array.isArray(msgBedsbroken) ? msgBedsbroken : []);
    const playerData = this.buildPlayerData(players, bedbreaks);
    const rawTimeline: unknown = msg.timeline;
    const timeline: TimelineEvent[] = (Array.isArray(rawTimeline) ? rawTimeline : [])
      .filter((e: unknown): e is TimelineEvent => typeof e === 'object' && e !== null && typeof (e as { type?: unknown }).type === 'string' && typeof (e as { timestamp?: unknown }).timestamp === 'number')
      .slice(0, 5000);

    (async () => {
      try {
        await this.gameManager!.scoreGame({
          gameId: gameIdNum,
          winningTeam,
          winningTeamIGNs: Array.isArray(winningteamignlist) ? winningteamignlist : [],
          mvps,
          bedbreaks,
          playerData,
          timeline,
          reason: 'Game completed'
        }, false, 'minecraft');
        console.log(`[WebSocketManager] Successfully scored game ${gameid} via GameManager`);
      } catch (error) {
        console.error(`[WebSocketManager] Error scoring game ${gameid} via GameManager:`, error);
        const message = error instanceof Error ? error.message : String(error);
        if (/already settled/i.test(message)) {
          this.send({ type: 'scoringsettled', game_id: gameIdNum } as ScoringSettledPayload);
        }
      }
    })();
  }

  private handlePregameAbandoned(msg: PregameAbandonedPayload) {
    if (!this.gameManager) {
      console.error('[WebSocketManager] GameManager not available for pregame_abandoned');
      return;
    }
    const left = Array.isArray(msg.left_players) ? msg.left_players.filter((n): n is string => typeof n === 'string') : [];
    const gameId = parseInt(String(msg.game_id), 10);
    const reason = 'A player left before the game started';
    (async () => {
      try {
        await settleAbandonedPregame(left, {
          voidGame: () => this.gameManager!.voidGame(gameId, reason),
          strike: (players) => this.gameManager!.strikePregameLeavers(players),
          ackAlreadySettled: () => this.send({ type: 'gamevoided', game_id: gameId, reason, players: [] } as GameVoidedPayload)
        });
      } catch (error) {
        console.error(`[WebSocketManager] Settling abandoned pregame ${gameId} failed:`, error);
      }
    })();
  }

  private handleVoiding(msg: VoidingPayload) {
    if (!this.gameManager) {
      console.error('[WebSocketManager] GameManager not available for voiding');
      return;
    }
    const gameid = msg.game_id ?? msg.gameid;
    const { reason } = msg;
    (async () => {
      try {
        await this.gameManager!.voidGame(parseInt(String(gameid)), reason || 'Voided via WebSocket', false, false, 'minecraft');
        console.log(`[WebSocketManager] Successfully voided game ${gameid} via GameManager`);
      } catch (error) {
        console.error(`[WebSocketManager] Error voiding game ${gameid} via GameManager:`, error);
        const message = error instanceof Error ? error.message : String(error);
        if (/already settled/i.test(message)) {
          this.send({
            type: 'gamevoided',
            game_id: parseInt(String(gameid), 10),
            reason: reason || 'Already settled',
            players: [],
          } as GameVoidedPayload);
        }
      }
    })();
  }

  public getAllMaps(): MapInfo[] {
    return this.allMaps as MapInfo[];
  }

  public requestMaps(): void {
    this.send({ type: 'request_maps' });
  }

  public getReservedMaps(): MapInfo[] {
    return this.reservedMaps as MapInfo[];
  }

  public getLockedMaps(): MapInfo[] {
    return this.lockedMaps as MapInfo[];
  }

  public getDisabledMaps(): MapInfo[] {
    return this.disabledMaps as MapInfo[];
  }

  
  

  private handleHostPrivateGameResult(msg: HostPrivateGameResultPayload) {
    const requestId = typeof msg.request_id === 'string' ? msg.request_id : '';
    const callback = requestId ? this.hostPrivateCallbacks.get(requestId) : undefined;
    if (!callback) return;
    this.hostPrivateCallbacks.delete(requestId);
    const names = (list: unknown) => Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string') : [];
    callback({
      ok: msg.ok === true,
      requestId,
      message: typeof msg.message === 'string' ? msg.message : '',
      map: typeof msg.map === 'string' && msg.map ? msg.map : undefined,
      players: names(msg.players),
      missing: names(msg.missing),
    });
  }

  private failHostPrivateRequests() {
    const pending = [...this.hostPrivateCallbacks.values()];
    this.hostPrivateCallbacks.clear();
    for (const callback of pending) {
      callback({ ok: false, message: 'The Minecraft server disconnected.', players: [], missing: [] });
    }
  }

  /** Private games are hosted by the Minecraft server itself: no game number, no VCs, no scoring. */
  public hostPrivateGame(request: HostPrivateGameRequest, timeoutMs = 15000): Promise<HostPrivateGameResult> {
    if (!this.isConnected()) {
      return Promise.resolve({ ok: false, message: 'The Minecraft server is offline.', players: [], missing: [] });
    }
    const requestId = `pg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.hostPrivateCallbacks.delete(requestId);
        resolve({ ok: false, message: "The Minecraft server didn't answer. Try again.", players: [], missing: [] });
      }, timeoutMs);
      timeout.unref?.();
      this.hostPrivateCallbacks.set(requestId, (result) => {
        clearTimeout(timeout);
        resolve(result);
      });
      this.send({
        type: 'host_private_game',
        request_id: requestId,
        map: request.map?.trim() || 'random',
        ...(request.teams ? { teams: request.teams } : { players: request.players ?? [] }),
        ...(request.fixedTeams ? { fixed_teams: true } : {}),
      });
    });
  }

  public send(payload: object) {
    if (this.client && this.client.readyState === this.client.OPEN) {
      try {
        this.client.send(JSON.stringify(payload));
      } catch (error) {
        console.error('[WebSocketManager] Failed to send message:', error instanceof Error ? error.message : error);
      }
    }
  }
  public isConnected(): boolean {
    return !!this.client && this.client.readyState === this.client.OPEN;
  }

  public async checkPlayerOnline(
    ign: string,
    timeoutMs: number = 3000
  ): Promise<{ online: boolean | null; original_ign_case?: string }> {
    if (!this.isConnected()) {
      return { online: null };
    }
    return new Promise((resolve) => {
      const normalizedIgn = ign.toLowerCase();
      let callbacks = this.checkPlayerCallbacks.get(normalizedIgn);
      const isNew = !callbacks;
      if (!callbacks) {
        if (this.checkPlayerCallbacks.size >= 2000) {
          resolve({ online: null });
          return;
        }
        callbacks = new Set();
        this.checkPlayerCallbacks.set(normalizedIgn, callbacks);
      }

      const cb = (online: boolean, original_ign_case?: string) => {
        clearTimeout(timeout);
        callbacks.delete(cb);
        if (callbacks.size === 0) {
          this.checkPlayerCallbacks.delete(normalizedIgn);
        }
        resolve({ online, original_ign_case });
      };

      const timeout = setTimeout(() => {
        callbacks.delete(cb);
        if (callbacks.size === 0) {
          this.checkPlayerCallbacks.delete(normalizedIgn);
        }
        resolve({ online: null });
      }, timeoutMs);

      callbacks.add(cb);
      if (isNew) {
        this.send({ type: 'check_player', ign });
      }
    });
  }

  public async checkPlayers(
    igns: string[],
    timeoutMs: number = 3000
  ): Promise<Map<string, { online: boolean | null; inGame: boolean }>> {
    const unique = [...new Set(igns.map(ign => (ign ?? '').trim()).filter(Boolean))];
    const result = new Map<string, { online: boolean | null; inGame: boolean }>();
    if (unique.length === 0 || !this.isConnected()) return result;

    const batches: string[][] = [];
    for (let offset = 0; offset < unique.length; offset += 250) {
      batches.push(unique.slice(offset, offset + 250));
    }
    for (let offset = 0; offset < batches.length; offset += 4) {
      const group = batches.slice(offset, offset + 4);
      const responses = await Promise.all(group.map(batch => this.requestBedwarsBatch(batch, timeoutMs)));
      for (const response of responses) {
        for (const ign of response.inGame.keys()) {
          result.set(ign, {
            inGame: response.inGame.get(ign) === true,
            online: response.online.get(ign) ?? null
          });
        }
      }
    }
    return result;
  }

  public async checkBedwarsPlayers(igns: string[], timeoutMs: number = 3000): Promise<Map<string, boolean>> {
    const statuses = await this.checkPlayers(igns, timeoutMs);
    const result = new Map<string, boolean>();
    for (const [ign, status] of statuses) result.set(ign, status.inGame);
    return result;
  }

  private requestBedwarsBatch(
    batch: string[],
    timeoutMs: number
  ): Promise<{ inGame: Map<string, boolean>; online: Map<string, boolean | null> }> {
    const requestId = `bedwars_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        this.bedwarsCheckCallbacks.delete(requestId);
        resolve({ inGame: new Map(), online: new Map() });
      }, timeoutMs);

      this.bedwarsCheckCallbacks.set(requestId, (players, online) => {
        clearTimeout(timeout);
        const inGameResult = new Map<string, boolean>();
        const onlineResult = new Map<string, boolean | null>();
        for (const ign of batch) {
          const key = ign.toLowerCase();
          const inGameEntry = players[ign] ?? players[key] ?? players[ign.toUpperCase()];
          const onlineEntry = online[ign] ?? online[key] ?? online[ign.toUpperCase()];
          inGameResult.set(key, inGameEntry === true);
          onlineResult.set(key, typeof onlineEntry === 'boolean' ? onlineEntry : null);
        }
        resolve({ inGame: inGameResult, online: onlineResult });
      });

      this.send({ type: 'check_bedwars_players', request_id: requestId, igns: batch });
    });
  }

  public async getPing(): Promise<number | null> {
    const client = this.client;
    if (!client || client.readyState !== client.OPEN) return null;
    return new Promise((resolve) => {
      const localTimestamp = Date.now();
      const parseData = (data: RawData): IncomingPayload | null => {
        try {
          if (typeof data === 'string') return JSON.parse(data) as IncomingPayload;
          if (Buffer.isBuffer(data)) return JSON.parse(data.toString('utf8')) as IncomingPayload;
          if (data instanceof ArrayBuffer) return JSON.parse(Buffer.from(data).toString('utf8')) as IncomingPayload;
          return null;
        } catch {
          return null;
        }
      };
      const pongHandler = (data: RawData) => {
        const msg = parseData(data);
        if (msg && msg.type === 'pong') {
          client.off('message', pongHandler);
          const ms = Date.now() - localTimestamp;
          this.lastPingMs = ms;
          this.lastPingAt = Date.now();
          resolve(ms);
        }
      };
      client.on('message', pongHandler);
      this.send({ type: 'ping', timestamp: localTimestamp });
      setTimeout(() => {
        client.off('message', pongHandler);
        resolve(null);
      }, 2000);
    });
  }

  private async handleCallCommand(msg: CallCommandPayload): Promise<void> {
    try {
      console.log(`[WebSocketManager] Handling call command: ${JSON.stringify(msg)}`);
      const callId = msg.call_id ?? msg.callId;
      const { requester, target } = msg;
      
      if (!callId || !requester || !target) {
        console.error('[WebSocketManager] Invalid call command payload:', msg);
        this.send({
          type: 'callfailure',
          call_id: callId || '',
          reason: 'Missing required fields in payload'
        } as CallFailurePayload);
        return;
      }

      
      const User = (await import('../models/User')).default;

      const [requesterUser, targetUser] = await Promise.all([
        User.findOne({ ign: requester }).collation({ locale: 'en', strength: 2 }).select('discordId').lean(),
        User.findOne({ ign: target }).collation({ locale: 'en', strength: 2 }).select('discordId').lean()
      ]);
      if (!requesterUser) {
        console.warn(`[WebSocketManager] Requester ${requester} is not registered`);
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Requester not found in database'
        } as CallFailurePayload);
        return;
      }

      
      if (!targetUser) {
        console.warn(`[WebSocketManager] Target ${target} is not registered`);
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Target player not found in database'
        } as CallFailurePayload);
        return;
      }

      
      const guild = this.discordClient?.guilds.cache.first();
      if (!guild) {
        console.error('[WebSocketManager] Guild not found');
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Discord guild not available'
        } as CallFailurePayload);
        return;
      }

      
      let requesterMember;
      try {
        requesterMember = guild.members.cache.get(requesterUser.discordId) ?? await guild.members.fetch(requesterUser.discordId);
      } catch (error) {
        console.error(`[WebSocketManager] Could not fetch requester member: ${error}`);
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Requester is not in the Discord server'
        } as CallFailurePayload);
        return;
      }

      const requesterVoiceState = requesterMember.voice;
      if (!requesterVoiceState?.channel) {
        console.error(`[WebSocketManager] Requester ${requester} is not in a voice channel`);
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Requester is not in a voice channel'
        } as CallFailurePayload);
        return;
      }

      const voiceChannel = requesterVoiceState.channel;
      
      
      const Game = (await import('../models/Game')).default;
      const game = await Game.findOne({
        $or: [
          { 'channels.team1Voice': voiceChannel.id },
          { 'channels.team2Voice': voiceChannel.id },
          { 'channels.picking': voiceChannel.id }
        ]
      }).select('gameId channels.text').lean();

      if (!game) {
        console.error(`[WebSocketManager] Voice channel ${voiceChannel.id} is not associated with a game`);
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Must be in a game voice channel to use call command'
        } as CallFailurePayload);
        return;
      }

      try {
        
        await voiceChannel.permissionOverwrites.create(targetUser.discordId, {
          ViewChannel: true,
          Connect: true,
          Speak: true,
          Stream: true,
          UseVAD: true
        });

        console.log(`[WebSocketManager] Successfully granted call access to ${target} for channel ${voiceChannel.name}`);
        
        
        this.send({
          type: 'callsuccess',
          call_id: callId
        } as CallSuccessPayload);
        
        
        try {
          const { successEmbed } = (await import('../utils/betterembed')).embedsFor('VC Access');
          const gameChannel = guild.channels.cache.get(game.channels.text) ?? await guild.channels.fetch(game.channels.text).catch(() => null);
          
          if (gameChannel && gameChannel.isTextBased()) {
            const embedObj = successEmbed(
              `${target} has been granted access to join and speak in ${voiceChannel.name}.`,
              'Call Access Granted'
            );
            embedObj.builder.addFields(
              { name: 'Voice Channel', value: `<#${voiceChannel.id}>`, inline: true },
              { name: 'Game ID', value: `#${game.gameId}`, inline: true },
              { name: 'Granted by', value: `${requester}`, inline: true }
            );
            
            await gameChannel.send({ embeds: [embedObj.builder] });
          }
        } catch (notifyError) {
          console.error(`[WebSocketManager] Error sending call notification: ${notifyError}`);
          
        }
        
      } catch (permError) {
        console.error(`[WebSocketManager] Error granting voice permissions: ${permError}`);
        this.send({
          type: 'callfailure',
          call_id: callId,
          reason: 'Failed to grant voice channel permissions'
        } as CallFailurePayload);
      }
      
    } catch (error) {
      console.error('[WebSocketManager] Error handling call command:', error);
      this.send({
        type: 'callfailure',
        call_id: msg.call_id ?? msg.callId ?? '',
        reason: 'Internal server error'
      } as CallFailurePayload);
    }
  }

  public async handleLinkRequest(msg: LinkRequestPayload): Promise<void> {
    const { uuid, ign } = msg;
    if (!uuid || !isValidIgn(ign)) {
      this.send({ type: 'link_code_fail', uuid, reason: 'That name can\'t be linked.' });
      return;
    }
    try {
      const User = (await import('../models/User')).default;
      const owner = await User.findOne({ ign }).collation({ locale: 'en', strength: 2 }).select('_id').lean();
      if (owner) {
        this.send({ type: 'link_code_fail', uuid, reason: 'This account is already linked to a Discord account. Ask staff if that\'s wrong.' });
        return;
      }
      this.send({ type: 'link_code', uuid, ign, code: linkCodes.create(ign), expires_in: LINK_CODE_TTL / 1000 });
    } catch (error) {
      console.error(`[WebSocketManager] Couldn't make a link code for ${ign}:`, error);
      this.send({ type: 'link_code_fail', uuid, reason: 'Something went wrong. Try again in a minute.' });
    }
  }

  public async handleQueueFromInGame(msg: QueueFromInGamePayload): Promise<void> {
    const key = (msg?.ign || '').toLowerCase();
    if (!key) {
      await this.processQueueFromInGame(msg);
      return;
    }
    const previous = this.queueFromInGameLocks.get(key) ?? Promise.resolve();
    let release: () => void = () => {};
    const current = new Promise<void>(resolve => { release = resolve; });
    const chain = previous.then(() => current, () => current);
    this.queueFromInGameLocks.set(key, chain);
    try {
      await previous;
    } catch {
      console.warn(`[WebSocketManager] Recovered a poisoned queue lock for ${key}`);
    }
    try {
      await this.processQueueFromInGame(msg);
    } finally {
      release();
      void chain.then(() => {
        if (this.queueFromInGameLocks.get(key) === chain) {
          this.queueFromInGameLocks.delete(key);
        }
      });
    }
  }

  private async handlePrivateFromInGame(msg: PrivateFromInGamePayload): Promise<void> {
    const { ign, uuid } = msg;
    const fail = (reason: string) => {
      this.send({ type: 'privatefromingame_fail', reason, uuid } as PrivateFromInGameFailurePayload);
    };

    try {
      console.log(`[WebSocketManager] Handling private game request from in game: ${JSON.stringify(msg)}`);
      if (!ign) {
        fail('Missing IGN in payload');
        return;
      }
      if (!uuid) {
        fail('Missing request id in payload');
        return;
      }

      const User = (await import('../models/User')).default;
      const user = await User.findOne({ ign })
        .collation({ locale: 'en', strength: 2 })
        .select('discordId ign')
        .lean();
      if (!user) {
        fail('User not found in database');
        return;
      }

      const { PrivateGameService } = await import('../services/PrivateGameService');
      const map = typeof msg.map === 'string' ? msg.map.trim() : '';
      const result = await PrivateGameService.startPrivateGame(user.discordId, this, {
        ...(map ? { map } : {}),
      });

      if (!result.success) {
        fail(result.message || 'Could not create the private game');
        return;
      }

      this.send({
        type: 'privatefromingame_success',
        uuid,
        map: result.map || '',
      } as PrivateFromInGameSuccessPayload);
    } catch (error) {
      console.error('[WebSocketManager] Error handling private game request:', error);
      fail('Internal server error');
    }
  }

  private async resolveQueueMembers(user: {
    discordId: string;
    ign?: string;
    elo?: number;
    partyId?: string | null;
  }): Promise<{ members: Array<{ discordId: string; ign: string; elo: number }>; error?: string }> {
    const fallbackIgn = user.ign || user.discordId;
    if (!user.partyId) {
      return { members: [{ discordId: user.discordId, ign: fallbackIgn, elo: user.elo ?? 0 }] };
    }

    const Party = (await import('../models/Party')).default;
    const party = await Party.findOne({ partyId: user.partyId }).select('partyId members').lean();
    if (!party || !Array.isArray(party.members) || party.members.length === 0) {
      return { members: [], error: 'Party not found' };
    }

    const memberIds = [...new Set(party.members)];
    if (!memberIds.includes(user.discordId)) {
      return { members: [], error: 'You are not a member of that party' };
    }

    const User = (await import('../models/User')).default;
    const docs = await User.find({ discordId: { $in: memberIds } })
      .select('discordId ign elo isBanned isFrozen')
      .lean();

    if (docs.length !== memberIds.length) {
      return { members: [], error: 'Some party members are not registered' };
    }

    const members: Array<{ discordId: string; ign: string; elo: number }> = [];
    for (const member of docs) {
      if (!member.ign) {
        return { members: [], error: 'Some party members do not have a valid IGN' };
      }
      if (member.isBanned || member.isFrozen) {
        return { members: [], error: `${member.ign} is banned or frozen` };
      }
      members.push({
        discordId: member.discordId,
        ign: member.ign,
        elo: typeof member.elo === 'number' ? member.elo : 0,
      });
    }

    return { members };
  }

  private getPartyRoleSizes(members: GuildMember[]): number[] {
    const roles: Record<string, number> = {
      [config.roles.partyof2Queue]: 2,
      [config.roles.partyof3Queue]: 3,
      [config.roles.partyof4Queue]: 4,
    };
    const sizes: number[] = [];
    for (const member of members) {
      for (const [roleId, size] of Object.entries(roles)) {
        if (roleId && member.roles.cache.has(roleId)) sizes.push(size);
      }
    }
    return sizes;
  }

  private async processQueueFromInGame(msg: QueueFromInGamePayload): Promise<void> {
    const { ign, uuid } = msg;
    const fail = (reason: string) => {
      this.send({ type: 'queuefromingame_fail', reason, uuid } as QueueFromInGameFailurePayload);
    };

    try {
      console.log(`[WebSocketManager] Handling queue from in game: ${JSON.stringify(msg)}`);
      if (!ign) {
        console.error('[WebSocketManager] Invalid queuefromingame payload - missing ign');
        fail('Missing IGN in payload');
        return;
      }

      const User = (await import('../models/User')).default;
      const user = await User.findOne({ ign })
        .collation({ locale: 'en', strength: 2 })
        .select('discordId elo ign partyId lastQueueChannelId lastQueueAt')
        .lean();
      if (!user) {
        console.warn(`[WebSocketManager] User ${ign} is not registered on the bot`);
        fail('User not found in database');
        return;
      }

      const lastQueueId = recentQueueId(user);
      if (!lastQueueId) {
        fail("You haven't been in a queue in the last 24 hours. Join one on Discord first.");
        return;
      }

      const resolved = await this.resolveQueueMembers(user);
      if (resolved.error) {
        fail(resolved.error);
        return;
      }
      const members = resolved.members;
      const memberIds = members.map((member) => member.discordId);

      const Game = (await import('../models/Game')).default;
      let activeGame: { gameId: number } | null = null;
      try {
        activeGame = await Game.findOne({
          $or: [
            { team1: { $in: memberIds } },
            { team2: { $in: memberIds } },
          ],
          state: { $in: ['pending', 'active', 'scoring'] }
        }).select('gameId').lean();
      } catch (error) {
        console.error(`[WebSocketManager] Error checking active game for ${ign}:`, error);
      }
      if (activeGame) {
        fail(`A party member is already in game #${activeGame.gameId}`);
        return;
      }

      const guild = this.discordClient?.guilds.cache.first();
      if (!guild) {
        console.error('[WebSocketManager] Guild not found');
        fail('Discord guild not available');
        return;
      }

      const guildMembers = await Promise.all(members.map(async (member) => {
        const cached = guild.members.cache.get(member.discordId);
        if (cached) return cached;
        return guild.members.fetch(member.discordId).catch(() => null);
      }));

      const missingMembers = members
        .filter((_, index) => !guildMembers[index])
        .map((member) => member.ign);
      if (missingMembers.length > 0) {
        fail(`Not in the Discord server: ${missingMembers.join(', ')}`);
        return;
      }

      const presentMembers = guildMembers as GuildMember[];
      const missingVoice = members
        .filter((_, index) => !presentMembers[index]?.voice?.channel)
        .map((member) => member.ign);
      if (missingVoice.length > 0) {
        fail(`Not in a voice channel: ${missingVoice.join(', ')}`);
        return;
      }

      const Queue = (await import('../models/Queue')).default;
      const allQueues = await Queue.find({ isActive: true })
        .select('channelId minElo maxElo maxPlayers isRanked isPicking')
        .lean();
      const roleSizes = this.getPartyRoleSizes(presentMembers);
      const targetQueue = allQueues.find((queue) => queue.channelId === lastQueueId);
      if (!targetQueue) {
        fail('Your last queue is closed right now.');
        return;
      }
      if (!members.every((member) => member.elo >= targetQueue.minElo && member.elo <= targetQueue.maxElo)) {
        fail(members.length > 1
          ? `Someone in your party is outside your last queue's ELO range (${targetQueue.minElo}-${targetQueue.maxElo})`
          : `Your ELO is outside your last queue's range (${targetQueue.minElo}-${targetQueue.maxElo})`);
        return;
      }
      if (members.length > Math.floor(targetQueue.maxPlayers / 2) || members.length > maxPartySizeForQueue(targetQueue, roleSizes)) {
        fail(`Your last queue doesn't allow a party of ${members.length} players`);
        return;
      }

      const { queuePlayers } = await import('../types/queuePlayersMemory');
      const listed = queuePlayers.get(targetQueue.channelId) || [];
      if (members.every((member) => listed.includes(member.discordId))) {
        console.log(`[WebSocketManager] Party ${ign} is already queued, skipping move`);
        this.send({ type: 'queuefromingame_success', uuid } as QueueFromInGameSuccessPayload);
        return;
      }

      let queueVoiceChannel;
      try {
        queueVoiceChannel = guild.channels.cache.get(targetQueue.channelId)
          ?? await guild.channels.fetch(targetQueue.channelId);
      } catch (error) {
        console.error(`[WebSocketManager] Could not fetch queue voice channel: ${error}`);
        fail('Queue voice channel not found');
        return;
      }
      if (!queueVoiceChannel || !queueVoiceChannel.isVoiceBased()) {
        console.error(`[WebSocketManager] Queue channel ${targetQueue.channelId} is not a voice channel`);
        fail('Queue channel is not a voice channel');
        return;
      }

      const moved: Array<{ member: GuildMember; previousChannelId: string | null }> = [];
      try {
        for (const member of presentMembers) {
          if (member.voice.channelId === queueVoiceChannel.id) continue;
          const previousChannelId = member.voice.channelId ?? null;
          await member.voice.setChannel(queueVoiceChannel);
          moved.push({ member, previousChannelId });
        }
      } catch (moveError) {
        console.error(`[WebSocketManager] Error moving party to queue: ${moveError}`);
        for (const entry of moved.reverse()) {
          if (entry.previousChannelId) {
            await entry.member.voice.setChannel(entry.previousChannelId).catch(() => undefined);
          }
        }
        fail('Failed to move the party to the queue voice channel');
        return;
      }

      for (const [channelId, listed] of queuePlayers) {
        if (channelId === targetQueue.channelId) continue;
        const filtered = listed.filter((id) => !memberIds.includes(id));
        if (filtered.length !== listed.length) queuePlayers.set(channelId, filtered);
      }
      const currentPlayers = queuePlayers.get(targetQueue.channelId) || [];
      for (const memberId of memberIds) {
        if (!currentPlayers.includes(memberId)) currentPlayers.push(memberId);
      }
      queuePlayers.set(targetQueue.channelId, currentPlayers);

      console.log(`[WebSocketManager] Successfully moved ${members.length} player(s) to queue ${queueVoiceChannel.name}`);
      this.send({ type: 'queuefromingame_success', uuid } as QueueFromInGameSuccessPayload);
    } catch (error) {
      console.error('[WebSocketManager] Error handling queuefromingame:', error);
      fail('Internal server error');
    }
  }

  private startQueueStatusBroadcast(): void {
    if (this.queueStatusInterval) {
      return;
    }
    
    this.queueStatusInterval = setInterval(async () => {
      try {
        await this.broadcastQueueStatus();
      } catch (error) {
        console.error('[WebSocketManager] Error broadcasting queue status:', error);
      }
    }, 1000);
    this.queueStatusInterval.unref?.();

    console.log('[WebSocketManager] Queue status broadcast started');
  }

  private async broadcastQueueStatus(): Promise<void> {
    
    if (!this.client || this.client.readyState !== this.client.OPEN) {
      return;
    }

    try {
      
      const Queue = (await import('../models/Queue')).default;

      
      const queues = await Queue.find().sort({ channelId: 1 }).select('channelId minElo maxElo maxPlayers isRanked isPicking ispicking').lean();
      
      const queueStatus: Record<string, QueueStatusEntry> = {};

      const allQueuedIds = new Set<string>();
      for (const queue of queues) {
        for (const playerId of queuePlayers.get(queue.channelId) || []) {
          allQueuedIds.add(playerId);
        }
      }

      const userMap = await getPlayerIgns([...allQueuedIds]);

      for (const queue of queues) {
        const playerIds = [...new Set(queuePlayers.get(queue.channelId) || [])];
        const playersInQueue = playerIds
          .map(playerId => userMap.get(playerId))
          .filter((ign): ign is string => Boolean(ign));

        queueStatus[queue.channelId] = {
          min_elo: queue.minElo,
          max_elo: queue.maxElo,
          current_players: playerIds.length,
          max_players: queue.maxPlayers,
          is_ranked: queue.isRanked,
          is_picking: queue.isPicking ?? (queue as unknown as { ispicking?: boolean }).ispicking,
          players: playersInQueue
        };
      }

      const queueStatusMessage = {
        type: 'queuestatus',
        queues: queueStatus,
        timestamp: Date.now()
      };

      const hash = JSON.stringify(queueStatus);
      if (hash === this.lastQueueStatusHash) {
        return;
      }
      this.lastQueueStatusHash = hash;
      this.send(queueStatusMessage);


    } catch (error) {
      console.error('[WebSocketManager] Error in broadcastQueueStatus:', error);
    }
  }

  private stopQueueStatusBroadcast(): void {
    if (this.queueStatusInterval) {
      clearInterval(this.queueStatusInterval);
      this.queueStatusInterval = null;
      console.log('[WebSocketManager] Queue status broadcast stopped');
    }
  }

  public shutdown(): void {
    this.stopQueueStatusBroadcast();
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    try {
      this.wss?.close();
    } catch {
    }
    try {
      this.server?.close();
    } catch {
    }
    try {
      this.client?.close();
    } catch {
    }
    this.client = null;
    this.bedwarsCheckCallbacks.clear();
    PresenceService.setConnected(false);
    if ((global as unknown as { _wsManager?: WebSocketManager })._wsManager === this) {
      (global as unknown as { _wsManager?: WebSocketManager })._wsManager = undefined;
    }
  }

  public setGameManager(gameManager: GameManagerLike): void {
    this.gameManager = gameManager;
  }

  public getGameManager(): GameManagerLike | null {
    return this.gameManager;
  }
}
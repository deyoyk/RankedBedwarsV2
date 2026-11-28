
 


export interface MapInfo {
  name: string;
  physical_name?: string;
  heightlimit: number;
  maxplayers: number;
  locked?: boolean;
  reserved?: boolean;
  /** The map's team colours in the order the server fills them (sent by newer servers). */
  teams?: string[];
  team_size?: number;
  /** A ranked or private game found a team's bed missing on this map. */
  missing_bed?: boolean;
}

export interface MapsJsonPayload {
  type: 'maps_info';
  reserved: Array<Partial<MapInfo> & { name: string; maxplayers?: number; max_players?: number; }>;
  locked: Array<Partial<MapInfo> & { name: string; maxplayers?: number; max_players?: number; }>;
  disabled: Array<Partial<MapInfo> & { name: string; maxplayers?: number; max_players?: number; }>;
  all?: Array<Partial<MapInfo> & { name: string; maxplayers?: number; max_players?: number; }>;
}
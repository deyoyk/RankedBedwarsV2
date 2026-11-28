/** The team and map rules behind the Discord private game box, kept free of Discord so they can be tested. */

export interface LobbyMap {
  name: string;
  /** The map's team colours in the order the server fills them (RED, BLUE, ...). */
  teams: string[];
  teamSize: number;
}

export interface ServerMap {
  name: string;
  teams?: string[];
  team_size?: number;
  missing_bed?: boolean;
}

export interface LastTeams {
  members: string[];
  teams: string[][];
}

export interface Rated {
  id: string;
  elo: number;
}

export function fittingMaps(maps: ServerMap[], players: number): LobbyMap[] {
  return maps
    .filter(m => Array.isArray(m.teams) && m.teams.length >= 2 && typeof m.team_size === 'number' && !m.missing_bed)
    .map(m => ({ name: m.name, teams: m.teams as string[], teamSize: m.team_size as number }))
    .filter(m => m.teams.length * m.teamSize >= players)
    .sort((a, b) => a.name.localeCompare(b.name));
}

function sameMembers(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every(id => set.has(id));
}

export function startingTeams(members: string[], map: LobbyMap, last?: LastTeams): string[][] {
  if (last && sameMembers(members, last.members) && last.teams.length <= map.teams.length
    && last.teams.every(t => t.length <= map.teamSize)) {
    return map.teams.map((_, i) => [...(last.teams[i] ?? [])]);
  }
  const teams: string[][] = map.teams.map(() => []);
  members.forEach((id, i) => {
    const team = teams[i % teams.length];
    if (team.length < map.teamSize) team.push(id);
  });
  return teams;
}

export function unplaced(members: string[], teams: string[][]): string[] {
  const placed = new Set(teams.flat());
  return members.filter(id => !placed.has(id));
}

/** The ticked players become exactly this team's players: they leave any other team, and anyone unticked is unplaced. */
export function assignTeam(teams: string[][], index: number, chosen: string[], teamSize: number): string[][] {
  const kept = chosen.slice(0, teamSize);
  return teams.map((team, i) => (i === index ? kept : team.filter(id => !kept.includes(id))));
}

/** A snake draft from the highest Elo down, so each team gets a mix and the averages end up close. */
export function balanceByElo(players: Rated[], teamCount: number, teamSize: number): string[][] {
  const teams: string[][] = Array.from({ length: teamCount }, () => []);
  const order = [...players].sort((a, b) => b.elo - a.elo);
  let round = 0;
  while (order.length) {
    const indexes = Array.from({ length: teamCount }, (_, i) => (round % 2 === 0 ? i : teamCount - 1 - i));
    for (const i of indexes) {
      if (!order.length) break;
      if (teams[i].length < teamSize) teams[i].push(order.shift()!.id);
    }
    if (teams.every(t => t.length >= teamSize)) break;
    round++;
  }
  return teams;
}

export function fillRandomly(teams: string[][], members: string[], teamSize: number, random: () => number = Math.random): string[][] {
  const out = teams.map(t => [...t]);
  const left = unplaced(members, out);
  for (let i = left.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [left[i], left[j]] = [left[j], left[i]];
  }
  for (const id of left) {
    let best = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i].length < teamSize && (best < 0 || out[i].length < out[best].length)) best = i;
    }
    if (best < 0) break;
    out[best].push(id);
  }
  return out;
}

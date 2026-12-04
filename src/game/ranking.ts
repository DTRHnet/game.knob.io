/**
 * Ranking board logic (plan §6): pure functions over the server's
 * append-only record of finished matches. A rating exists only because
 * the authoritative sim produced a result the server recorded — nothing
 * here ever trusts a client-reported number, and the board is a pure
 * derivation from the recorded match log, so it can be rebuilt (and
 * audited) at any time.
 */
import { computeRankTier } from './physics';
import type { GameMode, RankTier } from './types';

/** Ranked matches a player must finish before appearing on the board. */
export const PLACEMENT_MATCHES = 5;

export const DEFAULT_SEASON = 'Season 1';

export interface RecordedMatchEntry {
  handle: string;
  won: boolean;
  knockouts: number;
  deaths: number;
  /** MMR before/after this match; null when MMR was not at stake. */
  mmrBefore: number | null;
  mmrAfter: number | null;
}

export interface RecordedMatch {
  id: string;
  roomCode: string;
  mapName: string;
  mode: GameMode;
  ranked: boolean;
  /** True when MMR moved in this match: a ranked room with >= 2 humans
   *  (plan §6 — farming a full-bot room never counts). */
  rated: boolean;
  season: string;
  /** ISO 8601 finish time. */
  playedAt: string;
  entries: RecordedMatchEntry[];
}

export interface LeaderboardEntry {
  rank: number;
  handle: string;
  mmr: number;
  tier: RankTier;
  wins: number;
  losses: number;
  knockouts: number;
  ratedMatches: number;
}

export interface WeeklyBoardEntry {
  rank: number;
  handle: string;
  wins: number;
  knockouts: number;
  matches: number;
}

export interface HandleSummary {
  handle: string;
  ratedMatches: number;
  wins: number;
  losses: number;
  knockouts: number;
  /** MMR after the player's latest rated match; null until one exists. */
  mmr: number | null;
  placed: boolean;
  matchesToPlacement: number;
  /** 1-based rank on the global board, or null when not placed. */
  rank: number | null;
}

interface Aggregate {
  handle: string;
  ratedMatches: number;
  wins: number;
  knockouts: number;
  mmr: number | null;
}

function aggregateRated(
  matches: RecordedMatch[],
  season: string
): Map<string, Aggregate> {
  const byHandle = new Map<string, Aggregate>();
  const ordered = [...matches].sort((a, b) =>
    a.playedAt.localeCompare(b.playedAt)
  );
  for (const match of ordered) {
    if (!match.rated || match.season !== season) continue;
    for (const entry of match.entries) {
      const agg = byHandle.get(entry.handle) ?? {
        handle: entry.handle,
        ratedMatches: 0,
        wins: 0,
        knockouts: 0,
        mmr: null,
      };
      agg.ratedMatches += 1;
      agg.wins += entry.won ? 1 : 0;
      agg.knockouts += entry.knockouts;
      if (entry.mmrAfter !== null) agg.mmr = entry.mmrAfter;
      byHandle.set(entry.handle, agg);
    }
  }
  return byHandle;
}

/**
 * The global board for a season: players who finished at least
 * PLACEMENT_MATCHES rated matches, sorted by MMR, ties broken by wins,
 * then knockouts, then handle (plan §6).
 */
export function buildGlobalBoard(
  matches: RecordedMatch[],
  season: string
): LeaderboardEntry[] {
  const placed = [...aggregateRated(matches, season).values()].filter(
    (a) => a.ratedMatches >= PLACEMENT_MATCHES && a.mmr !== null
  );
  placed.sort(
    (a, b) =>
      (b.mmr ?? 0) - (a.mmr ?? 0) ||
      b.wins - a.wins ||
      b.knockouts - a.knockouts ||
      a.handle.localeCompare(b.handle)
  );
  return placed.map((a, i) => ({
    rank: i + 1,
    handle: a.handle,
    mmr: a.mmr as number,
    tier: computeRankTier(a.mmr as number),
    wins: a.wins,
    losses: a.ratedMatches - a.wins,
    knockouts: a.knockouts,
    ratedMatches: a.ratedMatches,
  }));
}

/**
 * Week bucket key, mirroring the seed formula in maps.ts
 * (getWeeklyRankedMap) so board weeks and map weeks agree.
 */
export function weekKey(d: Date): string {
  const startOfYear = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(
    ((d.getTime() - startOfYear.getTime()) / 86400000 +
      startOfYear.getUTCDay() +
      1) /
      7
  );
  return `${d.getUTCFullYear()}-W${week}`;
}

/**
 * The weekly-seed board: best rated results on this week's ranked map
 * (plan §6). No placement gate — it is a charm board, not the ladder.
 */
export function buildWeeklyBoard(
  matches: RecordedMatch[],
  weeklyMapName: string,
  now: Date = new Date()
): WeeklyBoardEntry[] {
  const key = weekKey(now);
  const byHandle = new Map<
    string,
    { wins: number; knockouts: number; matches: number }
  >();
  for (const match of matches) {
    if (!match.rated) continue;
    if (match.mapName !== weeklyMapName) continue;
    if (weekKey(new Date(match.playedAt)) !== key) continue;
    for (const entry of match.entries) {
      const agg = byHandle.get(entry.handle) ?? {
        wins: 0,
        knockouts: 0,
        matches: 0,
      };
      agg.matches += 1;
      agg.wins += entry.won ? 1 : 0;
      agg.knockouts += entry.knockouts;
      byHandle.set(entry.handle, agg);
    }
  }
  const rows = [...byHandle.entries()].map(([handle, a]) => ({
    handle,
    wins: a.wins,
    knockouts: a.knockouts,
    matches: a.matches,
  }));
  rows.sort(
    (a, b) =>
      b.wins - a.wins ||
      b.knockouts - a.knockouts ||
      a.handle.localeCompare(b.handle)
  );
  return rows.map((r, i) => ({ rank: i + 1, ...r }));
}

/** One player's standing in a season, placed or still placing. */
export function summarizeHandle(
  matches: RecordedMatch[],
  season: string,
  handle: string
): HandleSummary {
  const agg = aggregateRated(matches, season).get(handle);
  const ratedMatches = agg?.ratedMatches ?? 0;
  const placed = ratedMatches >= PLACEMENT_MATCHES;
  const board = placed ? buildGlobalBoard(matches, season) : [];
  const rank = placed
    ? (board.find((e) => e.handle === handle)?.rank ?? null)
    : null;
  return {
    handle,
    ratedMatches,
    wins: agg?.wins ?? 0,
    losses: ratedMatches - (agg?.wins ?? 0),
    knockouts: agg?.knockouts ?? 0,
    mmr: agg?.mmr ?? null,
    placed,
    matchesToPlacement: Math.max(0, PLACEMENT_MATCHES - ratedMatches),
    rank,
  };
}

/** Season rollover soft reset: halfway back toward the 1200 start. */
export function softResetMmr(mmr: number): number {
  return 1200 + Math.round((mmr - 1200) / 2);
}

export interface MatchOutcomeForRecord {
  name: string;
  won: boolean;
  knockouts: number;
  deaths: number;
}

/**
 * Assemble the append-only record for one finished server match. MMR
 * before/after are attached only when the match was rated; unrated
 * entries carry nulls so the log never implies a rating moved when the
 * server decided it did not.
 */
export function buildRecordedMatch(args: {
  id: string;
  roomCode: string;
  mapName: string;
  mode: GameMode;
  ranked: boolean;
  rated: boolean;
  season: string;
  playedAt: string;
  results: MatchOutcomeForRecord[];
  mmrBeforeByHandle: Record<string, number>;
  mmrAfterByHandle: Record<string, number>;
}): RecordedMatch {
  return {
    id: args.id,
    roomCode: args.roomCode,
    mapName: args.mapName,
    mode: args.mode,
    ranked: args.ranked,
    rated: args.rated,
    season: args.season,
    playedAt: args.playedAt,
    entries: args.results.map((r) => ({
      handle: r.name,
      won: r.won,
      knockouts: r.knockouts,
      deaths: r.deaths,
      mmrBefore: args.rated
        ? (args.mmrBeforeByHandle[r.name] ?? null)
        : null,
      mmrAfter: args.rated ? (args.mmrAfterByHandle[r.name] ?? null) : null,
    })),
  };
}

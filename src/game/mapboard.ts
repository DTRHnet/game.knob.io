/**
 * Per-map boards (F3 · Per-map boards; design §4.6, CrazyGames spec
 * §3.3–§3.4, plan F3).
 *
 * A per-map board is a pure derivation from the server's append-only
 * match log — the same log the headline board derives from — so it
 * can be rebuilt and audited at any time, and there is no parallel
 * competitive table to drift. A match feeds a map's board when:
 *
 *   - it was played on that map, in the board's season;
 *   - at least two humans played it. The log records human results
 *     only (bots never get a row — matchroom builds results from the
 *     human seats), so the entry count IS the human count. Solo and
 *     bot-filled matches feed personal mapStats, never a board;
 *   - ranked or unranked makes no difference: these are records
 *     boards, not ratings, and modes aggregate (the log carries the
 *     mode, so a mode slice stays a later filter, not a backfill).
 *
 * A player appears when they are CLAIMED and have at least
 * MAP_PLACEMENT_MATCHES qualifying matches on the map. Headline sort
 * is wins, then knockouts, then handle — the weekly board's order.
 */
import type { RecordedMatch } from './ranking';

/** Qualifying matches on one map a claimed player needs to appear. */
export const MAP_PLACEMENT_MATCHES = 10;

/** Page-size cap for board reads (CrazyGames spec §3.3). */
export const MAP_BOARD_PAGE_CAP = 100;

/** Neighbours shown on each side of a placed player's own row. */
export const MAP_BOARD_AROUND = 5;

export interface MapBoardEntry {
  rank: number;
  handle: string;
  wins: number;
  losses: number;
  matches: number;
  /** wins / matches, 0 when nothing played. */
  winRate: number;
  knockouts: number;
  falls: number;
  /** knockouts per fall; falls of 0 divide by 1 (a flawless record
   *  reads as its raw KO count, never Infinity) — the Your-maps
   *  convention. */
  kd: number;
}

/** One handle's raw per-map record, before the claim/placement gates. */
export interface MapRecordAggregate {
  handle: string;
  matches: number;
  wins: number;
  knockouts: number;
  falls: number;
}

/**
 * Sum the qualifying record per handle for one map + season. Every
 * entry of a qualifying match counts — the gates that decide who
 * APPEARS (claim, placement) live in buildMapBoard, not here, so this
 * aggregate is also the cross-check surface against the per-profile
 * mapStats derivation (deriveMapStatsFromLog): over a log of
 * ≥2-human matches the two must agree exactly.
 */
export function aggregateMapRecords(
  matches: RecordedMatch[],
  season: string,
  mapName: string
): Map<string, MapRecordAggregate> {
  const byHandle = new Map<string, MapRecordAggregate>();
  for (const match of matches) {
    if (match.season !== season) continue;
    if (match.mapName !== mapName) continue;
    if (match.entries.length < 2) continue;
    for (const entry of match.entries) {
      const agg = byHandle.get(entry.handle) ?? {
        handle: entry.handle,
        matches: 0,
        wins: 0,
        knockouts: 0,
        falls: 0,
      };
      agg.matches += 1;
      agg.wins += entry.won ? 1 : 0;
      agg.knockouts += entry.knockouts;
      agg.falls += entry.deaths;
      byHandle.set(entry.handle, agg);
    }
  }
  return byHandle;
}

/**
 * The board for one map: claimed handles with at least
 * MAP_PLACEMENT_MATCHES qualifying matches, headline-sorted by wins.
 */
export function buildMapBoard(
  matches: RecordedMatch[],
  season: string,
  mapName: string,
  claimedHandles: ReadonlySet<string>
): MapBoardEntry[] {
  const placed = [...aggregateMapRecords(matches, season, mapName).values()]
    .filter(
      (a) => a.matches >= MAP_PLACEMENT_MATCHES && claimedHandles.has(a.handle)
    );
  placed.sort(
    (a, b) =>
      b.wins - a.wins ||
      b.knockouts - a.knockouts ||
      a.handle.localeCompare(b.handle)
  );
  return placed.map((a, i) => ({
    rank: i + 1,
    handle: a.handle,
    wins: a.wins,
    losses: a.matches - a.wins,
    matches: a.matches,
    winRate: a.matches > 0 ? a.wins / a.matches : 0,
    knockouts: a.knockouts,
    falls: a.falls,
    kd: a.knockouts / Math.max(a.falls, 1),
  }));
}

/**
 * One stable page of a board (CrazyGames spec §3.3): limit/offset are
 * additive and defensive — a missing or invalid limit reads the whole
 * board, a limit above the cap is clamped to it, and an offset past
 * the end returns an empty page with the true total.
 */
export function paginateMapBoard(
  board: MapBoardEntry[],
  limit?: number | null,
  offset?: number | null
): { total: number; entries: MapBoardEntry[] } {
  const total = board.length;
  const off =
    typeof offset === 'number' && Number.isFinite(offset) && offset > 0
      ? Math.floor(offset)
      : 0;
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) {
    return { total, entries: board.slice(off) };
  }
  const lim = Math.min(Math.floor(limit), MAP_BOARD_PAGE_CAP);
  return { total, entries: board.slice(off, off + lim) };
}

export interface MapBoardSelf {
  handle: string;
  /** False for guests and unclaimed names: they can view a board but
   *  can never appear on one. */
  claimed: boolean;
  placed: boolean;
  /** Qualifying matches on this map, claimed or not. */
  matches: number;
  matchesToPlacement: number;
  /** 1-based rank on the board, or null when not placed. */
  rank: number | null;
  /** The player's own board row when placed, else null. */
  entry: MapBoardEntry | null;
  /** Up to MAP_BOARD_AROUND rows above and below the player's own
   *  row (the row itself is `entry`), clipped at the board's edges;
   *  empty when not placed (CrazyGames spec §3.3). */
  around: MapBoardEntry[];
}

/** One player's standing on one map's board, placed or still placing. */
export function mapBoardSelf(
  board: MapBoardEntry[],
  aggregate: Map<string, MapRecordAggregate>,
  claimedHandles: ReadonlySet<string>,
  handle: string
): MapBoardSelf {
  const claimed = claimedHandles.has(handle);
  const matches = aggregate.get(handle)?.matches ?? 0;
  const idx = claimed ? board.findIndex((e) => e.handle === handle) : -1;
  const entry = idx >= 0 ? board[idx] : null;
  const around = entry
    ? [
        ...board.slice(Math.max(0, idx - MAP_BOARD_AROUND), idx),
        ...board.slice(idx + 1, idx + 1 + MAP_BOARD_AROUND),
      ]
    : [];
  return {
    handle,
    claimed,
    placed: entry !== null,
    matches,
    matchesToPlacement: Math.max(0, MAP_PLACEMENT_MATCHES - matches),
    rank: entry ? entry.rank : null,
    entry,
    around,
  };
}

/** Small stable string fingerprint (FNV-1a) for cache keys. */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * The derivation memo (CrazyGames spec §3.4): a cache of the pure
 * derivation above, never a second source of truth. Keyed by
 * (season, map) and invalidated by the match log's own high-water
 * mark — the first read after a new match lands recomputes, every
 * other read serves the memo. The claimed set is fingerprinted into
 * the key as well: a fresh claim can place a player whose qualifying
 * matches were recorded earlier, so a claim must invalidate too.
 */
export class MapBoardCache {
  private memo = new Map<string, { key: string; board: MapBoardEntry[] }>();

  boardFor(
    matches: RecordedMatch[],
    season: string,
    mapName: string,
    claimedHandles: ReadonlySet<string>
  ): MapBoardEntry[] {
    const last = matches.length > 0 ? matches[matches.length - 1] : null;
    const watermark = `${matches.length}:${last ? last.id : ''}`;
    const claims = `${claimedHandles.size}:${fingerprint(
      [...claimedHandles].sort().join(',')
    )}`;
    const key = `${watermark}|${claims}`;
    const slot = `${season}::${mapName}`;
    const hit = this.memo.get(slot);
    if (hit && hit.key === key) return hit.board;
    const board = buildMapBoard(matches, season, mapName, claimedHandles);
    this.memo.set(slot, { key, board });
    return board;
  }

  clear(): void {
    this.memo.clear();
  }
}

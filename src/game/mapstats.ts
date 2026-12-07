/**
 * Per-map records (F2 · Records completion; design §4.5).
 *
 * A profile's `mapStats` used to be keyed by map DISPLAY NAME with
 * `{played, wins, knockouts}` rows. Names are not identity: the day a
 * map is renamed, name-keying silently splits its history in two.
 * F2 keys the record by the map's stable id, carries the display
 * name inside the row, and adds `falls` (deaths) — the sim has always
 * reported deaths per match result; the server just never summed
 * them per map.
 *
 * This module is the pure, testable half: the fold that migrates
 * stored profiles, the one place a finished match is applied to a
 * profile, the derivation of the same numbers from the append-only
 * match log (the cross-check that the two never drift), and the
 * "Your maps" view model the profile surface renders.
 */

import { BUILTIN_MAPS } from './maps';
import type { RecordedMatch } from './ranking';
import type { ArenaMap, MapStatRecord, PlayerProfile } from './types';

export interface MapIdentity {
  id: string;
  name: string;
}

/** display name → stable id for every map the server knows:
 *  built-ins plus any supplied (community) maps. */
export function buildNameToId(extra: ArenaMap[] = []): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of [...BUILTIN_MAPS, ...extra]) out.set(m.name, m.id);
  return out;
}

/** stable id → current display name for the same map set. */
export function buildIdToName(extra: ArenaMap[] = []): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of [...BUILTIN_MAPS, ...extra]) out.set(m.id, m.name);
  return out;
}

export function emptyMapStat(name: string): MapStatRecord {
  return { name, played: 0, wins: 0, knockouts: 0, falls: 0 };
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function normalizeMapStat(raw: unknown, fallbackName: string): MapStatRecord {
  const src = (raw ?? {}) as Partial<MapStatRecord>;
  return {
    name: typeof src.name === 'string' && src.name ? src.name : fallbackName,
    played: num(src.played),
    wins: num(src.wins),
    knockouts: num(src.knockouts),
    falls: num(src.falls),
  };
}

/**
 * One-time fold of name-keyed rows to id keys. Idempotent: folding an
 * already-folded record changes nothing.
 *
 * - A row keyed by a known map id passes through (normalized).
 * - A row keyed by a known display name folds into that map's id
 *   row, summing with whatever is already there — a profile holding
 *   both the name key and the id key reconciles to ONE row, once.
 * - A row keyed by anything else (a map the server no longer knows)
 *   keeps its key, so legacy history stays auditable instead of
 *   vanishing.
 * - `falls` the legacy shape never stored starts at 0. No historical
 *   falls are fabricated.
 */
export function foldMapStats(
  stats: Record<string, MapStatRecord>,
  nameToId: Map<string, string>,
  idToName: Map<string, string>
): Record<string, MapStatRecord> {
  const out: Record<string, MapStatRecord> = {};
  for (const [key, raw] of Object.entries(stats ?? {})) {
    const isIdKey = idToName.has(key);
    const foldedId = isIdKey ? key : nameToId.get(key);
    const targetKey = foldedId ?? key;
    const fallbackName = foldedId
      ? (idToName.get(foldedId) ?? key)
      : key;
    const row = normalizeMapStat(raw, fallbackName);
    // A stored row's own carried name wins over the registry's when
    // the row was keyed by name (the name it was recorded under).
    if (!foldedId && typeof (raw as Partial<MapStatRecord>)?.name !== 'string') {
      row.name = key;
    }
    const existing = out[targetKey];
    if (existing) {
      existing.played += row.played;
      existing.wins += row.wins;
      existing.knockouts += row.knockouts;
      existing.falls += row.falls;
    } else {
      out[targetKey] = row;
    }
  }
  return out;
}

/**
 * Apply one finished-match result to a profile's mapStats, keyed by
 * the map's stable id. This is the ONLY writer of per-map rows at
 * match end (server.ts finishRoomMatch); match recording stays
 * server-owned and happens exactly once per finished match, which is
 * what keeps this non-idempotent sum safe.
 */
export function applyMatchToMapStats(
  stats: Record<string, MapStatRecord>,
  map: MapIdentity,
  result: { won: boolean; knockouts: number; deaths: number }
): void {
  const row = stats[map.id] ?? emptyMapStat(map.name);
  row.name = map.name;
  row.played += 1;
  row.wins += result.won ? 1 : 0;
  row.knockouts += result.knockouts;
  row.falls += result.deaths;
  stats[map.id] = row;
}

/**
 * Derive per-handle mapStats from the append-only match log. The log
 * carries display names, so rows fold through the same name→id map
 * the profile fold uses. For matches recorded since F2 this must
 * equal what applyMatchToMapStats accumulated — the records tests
 * pin that equivalence so the stored summary and the log can never
 * quietly drift apart (F3's boards derive from the log alone).
 */
export function deriveMapStatsFromLog(
  matches: RecordedMatch[],
  nameToId: Map<string, string>,
  idToName: Map<string, string>
): Record<string, Record<string, MapStatRecord>> {
  const perHandle: Record<string, Record<string, MapStatRecord>> = {};
  for (const match of matches) {
    const mapId = nameToId.get(match.mapName) ?? match.mapName;
    const mapName = idToName.get(mapId) ?? match.mapName;
    for (const entry of match.entries) {
      const stats = (perHandle[entry.handle] ??= {});
      const row = stats[mapId] ?? emptyMapStat(mapName);
      row.name = mapName;
      row.played += 1;
      row.wins += entry.won ? 1 : 0;
      row.knockouts += entry.knockouts;
      row.falls += entry.deaths;
      stats[mapId] = row;
    }
  }
  return perHandle;
}

export interface YourMapRow {
  mapId: string;
  name: string;
  played: number;
  wins: number;
  /** wins / played, 0 when nothing played. */
  winRate: number;
  knockouts: number;
  falls: number;
  /** knockouts per fall; falls of 0 divide by 1 (a flawless record
   *  reads as its raw KO count, never Infinity). */
  kd: number;
}

/**
 * The "Your maps" view model: one row per map the player has a
 * record on, most-played first. Pure derivation from the profile
 * payload — the surface renders exactly these numbers, so what the
 * player sees is what the server holds.
 */
export function yourMapRows(
  profile: Pick<PlayerProfile, 'mapStats'>
): YourMapRow[] {
  return Object.entries(profile.mapStats ?? {})
    .map(([mapId, st]) => ({
      mapId,
      name: st.name || mapId,
      played: st.played,
      wins: st.wins,
      winRate: st.played > 0 ? st.wins / st.played : 0,
      knockouts: st.knockouts,
      falls: st.falls,
      kd: st.knockouts / Math.max(st.falls, 1),
    }))
    .sort((a, b) => b.played - a.played || a.name.localeCompare(b.name));
}

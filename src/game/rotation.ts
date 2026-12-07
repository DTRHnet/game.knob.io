/**
 * Queue map rotation (build plan Phase Rot).
 *
 * Until Rot, the public queue fabricated variety it did not have:
 * ranked groups always played Glacier Spire and casual groups
 * always played Factory Belts, even though the arena pool already
 * carried four ranked and two casual maps. This module is the draw
 * that replaces the hardcode:
 *
 * - Ranked queue: draws from the ranked pool (built-in maps tagged
 *   `ranked` that support the queue's classic mode). Glacier Spire
 *   is weighted as the session opener — when any member of a
 *   forming group is in a fresh session, the starter map carries
 *   SESSION_STARTER_WEIGHT against 1 for every other candidate —
 *   then the draw is uniform.
 * - Casual queue: draws from the casual pool (built-in `casual`
 *   maps that support the queue's arcade mode) plus the daily
 *   procedural map as a guest slot. The weekly procedural stays
 *   out of every queue until it has survived casual play (it is
 *   not in either pool here).
 * - No player repeats a map back-to-back: the last map each group
 *   member played in a queue match is excluded from the draw
 *   whenever the pool still has an alternative. If every pool map
 *   is someone's last map, the full pool is used — a repeat is
 *   better than no match.
 *
 * State is per player, keyed by handle (the same key profiles
 * use), and held in memory like the queue itself: a server
 * restart makes everyone session-fresh again, which is exactly
 * the starter-weighting case. A "session" is the player's
 * browser session — a pick is session-fresh when the player has
 * no recorded state, or presents a session id different from the
 * one recorded. Lobby rooms never consult this module: the host's
 * chosen map is exact, and no rotation state leaks into them.
 */
import { BUILTIN_MAPS, getDailyChallengeMap } from './maps';
import type { ArenaMap, GameMode } from './types';

/** The ranked starter map: weighted opener of a fresh session. */
export const RANKED_STARTER_MAP_ID = 'glacier-spire';
/** Draw weight of the starter map when a group member is fresh. */
export const SESSION_STARTER_WEIGHT = 4;

export interface RotationPlayerRef {
  /** Stable per-player key — the queue entry's handle. */
  key: string;
  /** Browser session id, when the client presented one. */
  sessionId?: string;
}

interface PlayerRotationState {
  lastMapId: string | null;
  sessionId: string | null;
}

/** Built-in maps eligible for a queue pool playing `mode`. */
export function queuePoolMaps(
  pool: 'ranked' | 'casual',
  mode: GameMode
): ArenaMap[] {
  return BUILTIN_MAPS.filter(
    (m) => m.pool === pool && m.supportedModes.includes(mode)
  );
}

/** Ranked rotation pool: ranked maps that play classic. */
export function rankedRotationPool(): ArenaMap[] {
  return queuePoolMaps('ranked', 'classic');
}

/**
 * Casual rotation pool: casual maps that play arcade, plus the
 * daily procedural map as a guest slot. The daily map is resolved
 * per call so the slot tracks the current day.
 */
export function casualRotationPool(
  daily: ArenaMap = getDailyChallengeMap()
): ArenaMap[] {
  return [...queuePoolMaps('casual', 'arcade'), daily];
}

export class QueueRotation {
  private readonly state = new Map<string, PlayerRotationState>();

  constructor(private readonly rng: () => number = Math.random) {}

  /**
   * True when a queue pick would be this player's first of a new
   * session: no recorded state, or a browser session id different
   * from the recorded one.
   */
  isSessionFresh(player: RotationPlayerRef): boolean {
    const s = this.state.get(player.key);
    if (!s) return true;
    return Boolean(
      player.sessionId && s.sessionId && player.sessionId !== s.sessionId
    );
  }

  /** The map this player last played in a queue match, if any. */
  lastMapFor(key: string): string | null {
    return this.state.get(key)?.lastMapId ?? null;
  }

  /**
   * Draw the arena for a forming queue group and record it as
   * every member's last-played map. One draw serves the whole
   * group: members share the match, so they share the map, and
   * the no-repeat rule excludes every member's last map.
   */
  pickForGroup(ranked: boolean, players: RotationPlayerRef[]): ArenaMap {
    const pool = ranked ? rankedRotationPool() : casualRotationPool();
    const lastMaps = new Set<string>();
    for (const p of players) {
      const last = this.state.get(p.key)?.lastMapId;
      if (last) lastMaps.add(last);
    }
    let candidates = pool.filter((m) => !lastMaps.has(m.id));
    if (candidates.length === 0) candidates = pool;

    const starterWeighted =
      ranked && players.some((p) => this.isSessionFresh(p));
    let total = 0;
    const weights = candidates.map((m) => {
      const w =
        starterWeighted && m.id === RANKED_STARTER_MAP_ID
          ? SESSION_STARTER_WEIGHT
          : 1;
      total += w;
      return w;
    });

    let roll = this.rng() * total;
    let picked = candidates[candidates.length - 1];
    for (let i = 0; i < candidates.length; i++) {
      roll -= weights[i];
      if (roll < 0) {
        picked = candidates[i];
        break;
      }
    }

    for (const p of players) {
      const prev = this.state.get(p.key);
      this.state.set(p.key, {
        lastMapId: picked.id,
        sessionId: p.sessionId ?? prev?.sessionId ?? null,
      });
    }
    return picked;
  }
}

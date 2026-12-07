/**
 * Public matchmaking queue (plan §7-P3): the real queue that replaces
 * the old POST /api/matchmake stub, which "matched" instantly into a
 * fabricated room and never put two waiting players together.
 *
 * This module is deliberately transport-free and clock-injected: the
 * server owns the WebSockets and a 1 s tick, tests drive poll(now)
 * directly. Two pools, one per ranked flag:
 *
 * - Ranked: forms only with >= 2 humans (a 1-human "ranked" match can
 *   never be rated — plan §6 — so the queue never starts one). The
 *   anchor is the longest-waiting entry; partners must be within its
 *   MMR window, which starts at ±200 and widens the longer the anchor
 *   has waited, capped at ±600. Up to 4 per match, longest-waiting
 *   first.
 * - Casual: forms with >= 2 immediately (MMR ignored). A lone casual
 *   entry that has waited CASUAL_SOLO_WAIT_MS forms a solo match —
 *   bots backfill the seats, which is the quick-play promise.
 *
 * Region deliberately does NOT partition the pools: there is one
 * server (plan §7-P3 region honesty), so region is a label the formed
 * room inherits from its anchor, never a matching constraint.
 */
export interface QueueEntry {
  /** Id of the WebSocket connection that queued (the seat id if formed). */
  connId: string;
  handle: string;
  /** Display name at queue time (suffixing happens when the room
   *  forms — design §4.3). */
  displayName?: string;
  /** True when the handle is a claimed (token-verified) profile. */
  claimed?: boolean;
  /** Browser session of a guest entry (rebind proof). */
  sessionId?: string;
  /** Server-attested staff flag (design A.1). */
  staff?: boolean;
  /** Server-attested staff-skin flag (F1c). */
  staffSkin?: boolean;
  /** Server-attested CrazyGames display identity (CG-A). */
  cgUsername?: string;
  cgAvatarUrl?: string;
  color: string;
  /** Server-side MMR at join time (never client-reported). */
  mmr: number;
  ranked: boolean;
  region: string;
  joinedAt: number;
}

export const RANKED_BASE_WINDOW = 200;
export const RANKED_MAX_WINDOW = 600;
/** Window growth per second of anchor wait: +25 per 5 s. */
export const RANKED_WINDOW_PER_SEC = 5;
export const CASUAL_SOLO_WAIT_MS = 20_000;
export const QUEUE_MAX_GROUP = 4;

/** MMR window for a ranked anchor that has waited `waitedMs`. */
export function rankedWindow(waitedMs: number): number {
  const grown =
    RANKED_BASE_WINDOW + RANKED_WINDOW_PER_SEC * (Math.max(0, waitedMs) / 1000);
  return Math.min(RANKED_MAX_WINDOW, grown);
}

export class MatchmakingQueue {
  private pool: QueueEntry[] = [];

  /** Join (or re-join: a second join from the same connection replaces
   *  the old entry, so a client can switch pools without duplicating). */
  join(entry: QueueEntry): void {
    this.pool = this.pool.filter((e) => e.connId !== entry.connId);
    this.pool.push(entry);
  }

  /** Remove a connection from the queue. Returns true when it was in. */
  leave(connId: string): boolean {
    const before = this.pool.length;
    this.pool = this.pool.filter((e) => e.connId !== connId);
    return this.pool.length !== before;
  }

  has(connId: string): boolean {
    return this.pool.some((e) => e.connId === connId);
  }

  /** The queued entry for a connection, or undefined when not queued. */
  entryOf(connId: string): QueueEntry | undefined {
    return this.pool.find((e) => e.connId === connId);
  }

  /**
   * The "start with bots" escape hatch: when a connection is the ONLY
   * entry in its pool, take it out as a one-human group so the server
   * can form an immediate bot-filled match (bots backfill the seats,
   * as in P1; a one-human match is never rated — plan §6 — so this is
   * safe even for the ranked pool). Returns null when the connection
   * is not queued or its pool has other waiters: with company present,
   * normal pairing owns the outcome, not the hatch.
   */
  takeSolo(connId: string): QueueEntry[] | null {
    const entry = this.entryOf(connId);
    if (!entry) return null;
    if (this.poolSize(entry.ranked) !== 1) return null;
    this.removeGroup([entry]);
    return [entry];
  }

  poolSize(ranked: boolean): number {
    return this.pool.filter((e) => e.ranked === ranked).length;
  }

  /** 1-based position within the entry's own pool, longest-waiting
   *  first; 0 when the connection is not queued. */
  positionOf(connId: string): number {
    const entry = this.pool.find((e) => e.connId === connId);
    if (!entry) return 0;
    const sorted = this.sortedPool(entry.ranked);
    return sorted.findIndex((e) => e.connId === connId) + 1;
  }

  /** Snapshot of everyone waiting (either pool), longest-waiting first. */
  entries(): QueueEntry[] {
    return [...this.pool].sort((a, b) => a.joinedAt - b.joinedAt);
  }

  private sortedPool(ranked: boolean): QueueEntry[] {
    return this.pool
      .filter((e) => e.ranked === ranked)
      .sort((a, b) => a.joinedAt - b.joinedAt);
  }

  private removeGroup(group: QueueEntry[]): void {
    const ids = new Set(group.map((e) => e.connId));
    this.pool = this.pool.filter((e) => !ids.has(e.connId));
  }

  /**
   * Form every match the pools can currently make at time `now`.
   * Returns the formed groups (each a non-empty array of entries,
   * longest-waiting first); formed entries leave the pool.
   */
  poll(now: number): QueueEntry[][] {
    const groups: QueueEntry[][] = [];

    // Ranked: anchor on the longest-waiting entry; if even the anchor
    // cannot find a partner inside its (widening) window, nobody behind
    // it jumps the queue this tick — fairness over throughput.
    let ranked = this.sortedPool(true);
    while (ranked.length >= 2) {
      const anchor = ranked[0];
      const window = rankedWindow(now - anchor.joinedAt);
      const inWindow = ranked.filter(
        (e) => Math.abs(e.mmr - anchor.mmr) <= window
      );
      if (inWindow.length < 2) break;
      const group = inWindow.slice(0, QUEUE_MAX_GROUP);
      groups.push(group);
      this.removeGroup(group);
      ranked = this.sortedPool(true);
    }

    // Casual: MMR-blind, FIFO; a lone waiter eventually goes solo.
    let casual = this.sortedPool(false);
    while (casual.length >= 2) {
      const group = casual.slice(0, QUEUE_MAX_GROUP);
      groups.push(group);
      this.removeGroup(group);
      casual = this.sortedPool(false);
    }
    if (
      casual.length === 1 &&
      now - casual[0].joinedAt >= CASUAL_SOLO_WAIT_MS
    ) {
      groups.push([casual[0]]);
      this.removeGroup([casual[0]]);
    }

    return groups;
  }
}

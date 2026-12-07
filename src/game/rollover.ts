/**
 * F4 — the season rollover core. One implementation, three callers:
 * the operator endpoint (manual override), the operator script
 * (fixture/emergency use against a named DB file), and the
 * calendar sync in server.ts (the normal path — when the calendar
 * crosses a boundary, ordinary traffic rolls the season over).
 *
 * Exactly-once is structural: a rollover only runs when the
 * store's current season IS the finished season it claims to
 * close. After it advances the store, the same call refuses —
 * it cannot archive twice or reset twice. The archive write is
 * INSERT OR REPLACE on (season, handle), so even a crash-and-
 * retry cannot duplicate a standing.
 *
 * History is never rewritten: recorded matches keep the season
 * they were stamped with; the archive is a snapshot of the
 * finished season's derived standings, readable via
 * RankingDb.listArchived.
 */

import { timingSafeEqual } from 'node:crypto';
import {
  softResetMmr,
  summarizeHandle,
  type RecordedMatch,
} from './ranking';
import { computeRankTier } from './physics';
import type { ArchivedStanding, RankingDb } from './rankingdb';
import type { PlayerProfile } from './types';
import { parseSeasonNumber } from './seasons';

export interface RolloverOk {
  ok: true;
  finishedSeason: string;
  season: string;
  /** Standings rows written to the archive. */
  archived: number;
  /** Profiles whose MMR was soft-reset and season advanced. */
  profilesReset: number;
}

export interface RolloverRefusal {
  ok: false;
  reason: string;
}

export type RolloverResult = RolloverOk | RolloverRefusal;

interface RolloverArgs {
  db: RankingDb;
  profiles: Record<string, PlayerProfile>;
  finishedSeason: string;
  nextSeason: string;
}

function validateTransition(
  db: RankingDb,
  finishedSeason: string,
  nextSeason: string
): string | null {
  const finishedNumber = parseSeasonNumber(finishedSeason);
  const nextNumber = parseSeasonNumber(nextSeason);
  if (finishedNumber === null || nextNumber === null) {
    return `Season names must be canonical ("Season 2"); got "${finishedSeason}" -> "${nextSeason}"`;
  }
  if (nextNumber <= finishedNumber) {
    return `${nextSeason} is not later than ${finishedSeason}`;
  }
  const current = db.currentSeason();
  if (current !== finishedSeason) {
    return `Store is on ${current}, not ${finishedSeason} — this transition has already run or never applied`;
  }
  return null;
}

/** The finished season's standings, derived from its match log. */
export function computeSeasonStandings(
  matches: RecordedMatch[],
  season: string
): ArchivedStanding[] {
  const ratedHandles = new Set<string>();
  for (const m of matches) {
    if (m.rated) for (const e of m.entries) ratedHandles.add(e.handle);
  }
  return [...ratedHandles].map((h) => {
    const s = summarizeHandle(matches, season, h);
    return {
      handle: h,
      mmr: s.mmr ?? 1200,
      wins: s.wins,
      losses: s.losses,
      knockouts: s.knockouts,
      ratedMatches: s.ratedMatches,
    };
  });
}

/** Counts a rollover WOULD produce, mutating nothing. */
export function previewRollover(args: RolloverArgs): RolloverResult {
  const problem = validateTransition(
    args.db,
    args.finishedSeason,
    args.nextSeason
  );
  if (problem) return { ok: false, reason: problem };
  const standings = computeSeasonStandings(
    args.db.listMatches(args.finishedSeason),
    args.finishedSeason
  );
  return {
    ok: true,
    finishedSeason: args.finishedSeason,
    season: args.nextSeason,
    archived: standings.length,
    profilesReset: Object.keys(args.profiles).length,
  };
}

/**
 * Archive the finished season's standings, soft-reset every
 * profile's MMR halfway toward 1200, advance every profile's
 * season and the store's current season. Refuses (mutating
 * nothing) when the transition is invalid or already applied.
 */
export function performRollover(
  args: RolloverArgs & {
    saveProfile: (handle: string) => void;
    now: Date;
  }
): RolloverResult {
  const problem = validateTransition(
    args.db,
    args.finishedSeason,
    args.nextSeason
  );
  if (problem) return { ok: false, reason: problem };
  const standings = computeSeasonStandings(
    args.db.listMatches(args.finishedSeason),
    args.finishedSeason
  );
  args.db.archiveStandings(
    args.finishedSeason,
    standings,
    args.now.toISOString()
  );
  let reset = 0;
  for (const p of Object.values(args.profiles)) {
    p.mmr = softResetMmr(p.mmr);
    p.tier = computeRankTier(p.mmr);
    p.season = args.nextSeason;
    args.saveProfile(p.handle);
    reset += 1;
  }
  args.db.setSeason(args.nextSeason);
  return {
    ok: true,
    finishedSeason: args.finishedSeason,
    season: args.nextSeason,
    archived: standings.length,
    profilesReset: reset,
  };
}

export type AdminAuthState = 'unconfigured' | 'denied' | 'ok';

/**
 * The rollover endpoint's gate. The configured token is only
 * ever compared (timing-safe) — never logged, never returned.
 */
export function adminAuthState(
  configuredToken: string | undefined,
  presented: string | null
): AdminAuthState {
  if (!configuredToken) return 'unconfigured';
  if (!presented) return 'denied';
  const a = Buffer.from(presented);
  const b = Buffer.from(configuredToken);
  if (a.length !== b.length) return 'denied';
  return timingSafeEqual(a, b) ? 'ok' : 'denied';
}

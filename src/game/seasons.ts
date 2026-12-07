/**
 * F4 — the season calendar. Pure date logic, no I/O: the current
 * season is a function of the calendar, never of an operator
 * remembering to call an endpoint.
 *
 * Kev's decision (2026-12-06): quarterly seasons; Season 1 ends
 * March 31, 2027; quarterly cadence after that (Season 2 ends
 * June 30, 2027, and so on). All boundaries are UTC: Season 1 is
 * everything before 2027-04-01T00:00:00Z, and each later season
 * is one calendar quarter (Apr–Jun, Jul–Sep, Oct–Dec, Jan–Mar).
 *
 * A season window is [startedAt, endsAt] where endsAt is the
 * season's final millisecond, so the next season starts exactly
 * 1 ms later — no gap, no overlap — and "ends March 31" is the
 * literal date a reader sees in endsAt.
 */

export interface SeasonMeta {
  number: number;
  name: string;
  /** ISO 8601, inclusive first instant of the season. */
  startedAt: string;
  /** ISO 8601, inclusive final millisecond of the season. */
  endsAt: string;
}

/** Ranking went live 2026-12-04 (P2); Season 1 runs from then. */
export const SEASON_ONE_STARTED_AT = '2026-12-04T00:00:00.000Z';
/** First instant of Season 2; Season 1's last day is 2027-03-31. */
export const SEASON_TWO_STARTS_AT = '2027-04-01T00:00:00.000Z';

const SEASON_NAME_RE = /^Season ([1-9]\d*)$/;

export function seasonName(number: number): string {
  return `Season ${number}`;
}

/** Canonical season names only ("Season 3"); anything else is null. */
export function parseSeasonNumber(name: string): number | null {
  const m = SEASON_NAME_RE.exec(name);
  return m ? Number(m[1]) : null;
}

export function isValidSeasonName(name: string): boolean {
  return parseSeasonNumber(name) !== null;
}

function quarterStart(anchorMs: number, quarters: number): number {
  const d = new Date(anchorMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + quarters * 3, 1);
}

export function seasonWindow(number: number): SeasonMeta {
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`Invalid season number: ${number}`);
  }
  if (number === 1) {
    return {
      number,
      name: seasonName(1),
      startedAt: SEASON_ONE_STARTED_AT,
      endsAt: new Date(Date.parse(SEASON_TWO_STARTS_AT) - 1).toISOString(),
    };
  }
  const anchor = Date.parse(SEASON_TWO_STARTS_AT);
  const startMs = quarterStart(anchor, number - 2);
  const endMs = quarterStart(anchor, number - 1);
  return {
    number,
    name: seasonName(number),
    startedAt: new Date(startMs).toISOString(),
    endsAt: new Date(endMs - 1).toISOString(),
  };
}

export function seasonNumberForDate(date: Date): number {
  const t = date.getTime();
  if (Number.isNaN(t)) {
    throw new Error('Invalid date');
  }
  const anchor = Date.parse(SEASON_TWO_STARTS_AT);
  if (t < anchor) return 1;
  const d = new Date(t);
  const months = (d.getUTCFullYear() - 2027) * 12 + (d.getUTCMonth() - 3);
  return 2 + Math.floor(months / 3);
}

export function seasonForDate(date: Date): SeasonMeta {
  return seasonWindow(seasonNumberForDate(date));
}

/** Metadata for a stored season name; null for non-canonical names. */
export function seasonMetaForName(name: string): SeasonMeta | null {
  const n = parseSeasonNumber(name);
  return n === null ? null : seasonWindow(n);
}

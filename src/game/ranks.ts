/**
 * Rank tiers and MMR bands (UI honesty pass, 2026-12-06).
 *
 * The thresholds are the ones computeRankTier (physics.ts) has always
 * used — this module is the *display* table for them: which band a
 * given MMR sits in, how to write that band down, and the one-line
 * legend that explains MMR wherever the UI prints a tier. ranks.test.ts
 * pins this table against computeRankTier over the whole range, so the
 * two can never drift apart: if a threshold ever moves in the sim, the
 * test fails until this table follows.
 *
 * Why a brand-new player is "Gold (1200 MMR)": every profile starts at
 * 1200 (the server's getOrCreateProfile default), and 1200 is the
 * bottom edge of Gold — the starting line, not a reward.
 */
import type { RankTier } from './types';

/** MMR every new profile starts at (server profile default). */
export const RANK_START_MMR = 1200;

/** updateMmr never lets a rating fall below this (physics.ts). */
export const RANK_MMR_FLOOR = 600;

export interface RankTierBand {
  tier: RankTier;
  /** Lowest MMR in the band (inclusive). */
  min: number;
  /** Highest MMR in the band (inclusive), or null for the open top band. */
  max: number | null;
}

/**
 * Bands in ascending order. Bronze is open at the bottom in
 * computeRankTier (anything under 950); its `min` here is the rating
 * floor updateMmr enforces, and its label is written "Below 950".
 */
export const RANK_TIER_BANDS: readonly RankTierBand[] = [
  { tier: 'Bronze', min: RANK_MMR_FLOOR, max: 949 },
  { tier: 'Silver', min: 950, max: 1199 },
  { tier: 'Gold', min: 1200, max: 1449 },
  { tier: 'Platinum', min: 1450, max: 1749 },
  { tier: 'Diamond', min: 1750, max: 2099 },
  { tier: 'Grand Knob', min: 2100, max: null },
];

/** The band a rating sits in (below-floor values land in Bronze). */
export function rankBandForMmr(mmr: number): RankTierBand {
  for (const band of RANK_TIER_BANDS) {
    if (mmr >= band.min && (band.max === null || mmr <= band.max)) return band;
  }
  return RANK_TIER_BANDS[0];
}

/** "1200–1449" for a closed band, "2100+" for the top band,
 *  "Below 950" for Bronze. */
export function formatBandRange(band: RankTierBand): string {
  if (band.max === null) return `${band.min}+`;
  if (band.tier === 'Bronze') return `Below ${band.max + 1}`;
  return `${band.min}–${band.max}`;
}

/** The band a rating sits in, written out: formatRankBand(1234) is
 *  "1200–1449". */
export function formatRankBand(mmr: number): string {
  return formatBandRange(rankBandForMmr(mmr));
}

/** One-line explanation shown wherever the UI prints a tier + MMR. */
export const RANK_LEGEND_LINE =
  'MMR is your matchmaking rating — wins raise it, losses lower it; everyone starts at 1200.';

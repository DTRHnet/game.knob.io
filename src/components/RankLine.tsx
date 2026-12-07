import React from 'react';
import { RANK_LEGEND_LINE, formatRankBand } from '../game/ranks';

/**
 * The rank, written so it explains itself (UI honesty pass,
 * 2026-12-06): tier, the MMR band that tier covers, and the player's
 * own MMR — "Gold · 1200–1449 · 1234 MMR" instead of the bare
 * "Gold (1234 MMR)" that left a new player asking what Gold means.
 */
export const RankSummary: React.FC<{
  tier: string;
  mmr: number;
  className?: string;
}> = ({ tier, mmr, className }) => (
  <span className={className}>
    {tier} · {formatRankBand(mmr)} ·{' '}
    <span className="tabular-nums">{mmr} MMR</span>
  </span>
);

/** The one-line MMR legend, printed under the rank wherever it shows. */
export const RankLegend: React.FC<{ className?: string }> = ({ className }) => (
  <p data-testid="rank-legend" className={className}>
    {RANK_LEGEND_LINE}
  </p>
);

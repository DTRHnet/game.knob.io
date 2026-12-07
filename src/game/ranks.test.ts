/**
 * Rank tier bands (UI honesty pass, 2026-12-06): the display table in
 * ranks.ts must agree with computeRankTier (physics.ts) everywhere —
 * the UI prints bands from the table, the game awards tiers from the
 * function, and a drift between them would make the rank display lie.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RANK_LEGEND_LINE,
  RANK_START_MMR,
  RANK_TIER_BANDS,
  formatBandRange,
  formatRankBand,
  rankBandForMmr,
} from './ranks';
import { computeRankTier } from './physics';

test('band table matches computeRankTier at every boundary', () => {
  const points = [
    0, 599, 600, 700, 949, 950, 1000, 1199, 1200, 1300, 1449, 1450, 1600,
    1749, 1750, 2000, 2099, 2100, 2600,
  ];
  for (const mmr of points) {
    assert.equal(rankBandForMmr(mmr).tier, computeRankTier(mmr), `mmr ${mmr}`);
  }
});

test('band table matches computeRankTier across a dense sweep', () => {
  for (let mmr = 0; mmr <= 2400; mmr += 7) {
    assert.equal(rankBandForMmr(mmr).tier, computeRankTier(mmr), `mmr ${mmr}`);
  }
});

test('bands are contiguous and ascending', () => {
  for (let i = 1; i < RANK_TIER_BANDS.length; i++) {
    const prev = RANK_TIER_BANDS[i - 1];
    const cur = RANK_TIER_BANDS[i];
    assert.equal(cur.min, (prev.max ?? prev.min) + 1, `${prev.tier} -> ${cur.tier}`);
  }
  assert.equal(RANK_TIER_BANDS[RANK_TIER_BANDS.length - 1].max, null);
});

test('a new player starts at 1200, the bottom edge of Gold', () => {
  assert.equal(RANK_START_MMR, 1200);
  assert.equal(rankBandForMmr(RANK_START_MMR).tier, 'Gold');
  assert.equal(RANK_TIER_BANDS[2].min, RANK_START_MMR);
  assert.equal(formatRankBand(1200), '1200–1449');
});

test('formatRankBand writes the open and bottom bands honestly', () => {
  assert.equal(formatRankBand(2100), '2100+');
  assert.equal(formatRankBand(700), 'Below 950');
  assert.equal(formatRankBand(950), '950–1199');
  assert.equal(formatRankBand(1750), '1750–2099');
  assert.equal(formatBandRange(RANK_TIER_BANDS[0]), 'Below 950');
  assert.equal(formatBandRange(RANK_TIER_BANDS[5]), '2100+');
});

test('the legend explains MMR and the 1200 start', () => {
  assert.match(RANK_LEGEND_LINE, /matchmaking rating/);
  assert.match(RANK_LEGEND_LINE, /wins raise it, losses lower it/);
  assert.match(RANK_LEGEND_LINE, /starts at 1200/);
});

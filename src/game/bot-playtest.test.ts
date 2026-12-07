/**
 * Bot self-play harness (§3.3): determinism, metric consistency, and
 * gate verdicts that name the failing metric. The full gate runs live
 * in scripts/run-bot-playtest.ts (too slow for the unit suite); these
 * tests run a small playtest (2 mixed + 4 symmetry matches).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GATES,
  evaluateTwoSeedPromotion,
  gatePlaytest,
  PROMOTION_SEED_BASES,
  promotedOnAllSeeds,
  hasRecoveryTools,
  heatmapCell,
  heatmapKey,
  maxDisplacement,
  median,
  runBotMatch,
  runPlaytest,
  runTwoSeedPromotion,
  type PlaytestReport,
} from './bot-playtest';
import { BUILTIN_MAPS } from './maps';
import type { ArenaMap } from './types';

const GLACIER = BUILTIN_MAPS.find((m) => m.id === 'glacier-spire')!;
const TINY: PlaytestReport = runPlaytest(GLACIER, { mixedMatches: 2, symmetryMatches: 4, seedBase: 4242 });

test('harness is deterministic under a fixed seed', () => {
  const a = runPlaytest(GLACIER, { mixedMatches: 2, symmetryMatches: 4, seedBase: 4242 });
  const b = runPlaytest(GLACIER, { mixedMatches: 2, symmetryMatches: 4, seedBase: 4242 });
  // simSpeed / generatedAt are wall-clock; everything else must match.
  const strip = (r: PlaytestReport) => {
    const { generatedAt: _g, simSpeed: _s, ...rest } = r;
    return rest;
  };
  assert.deepEqual(strip(a), strip(b));
});

test('small playtest metrics are internally consistent', () => {
  assert.equal(TINY.mapId, 'glacier-spire');
  assert.equal(TINY.duration.durationsSec.length, 2);
  assert.ok(TINY.duration.medianSec > 0);
  const kos = TINY.heatmap.totalRingOuts;
  assert.equal(
    TINY.heatmap.topCells.reduce((s, c) => s + c.count, 0) <= kos,
    true,
    'top cells are a subset of all ring-outs',
  );
  assert.ok(kos > 0, 'bots ring each other out');
  // Occupancy shares sum to ~1 over contact ticks; unattributed is
  // the separate share of ticks spent touching no platform.
  const occSum = TINY.occupancy.perPlatform.reduce((s, p) => s + p.share, 0);
  assert.ok(Math.abs(occSum - 1) < 0.01, `occupancy sums to 1, got ${occSum}`);
  assert.ok(TINY.occupancy.unattributedShare >= 0 && TINY.occupancy.unattributedShare <= 1);
  assert.equal(TINY.occupancy.perPlatform.length, GLACIER.platforms.length);
  assert.equal(TINY.symmetry.matches, 4);
  assert.equal(TINY.symmetry.team1Wins + TINY.symmetry.team2Wins, 4);
  assert.equal(TINY.symmetry.decided, 4);
  assert.equal(TINY.unfinished.mixed, 0);
  assert.equal(TINY.unfinished.symmetry, 0);
  assert.equal(TINY.seats.winsBySeat.reduce((s, w) => s + w, 0), 4);
  // Every verdict names its metric and carries a threshold.
  for (const v of TINY.verdicts) {
    assert.ok(v.metric.length > 0);
    assert.ok(v.threshold.length > 0);
    assert.ok(v.detail.length > 0);
  }
  assert.ok(TINY.simSpeed.stepsPerSec > 120, `sim runs faster than real time (${TINY.simSpeed.stepsPerSec} steps/s)`);
});

test('a single bot match reports the §3.3 per-match fields', () => {
  const m = runBotMatch(GLACIER, { seed: 99 });
  assert.ok(m.finished, 'match finishes');
  assert.ok(m.durationSec > 0 && m.durationSec <= 120);
  assert.ok(m.winnerId !== null);
  assert.ok(m.totalSpawns >= 4);
  assert.ok(m.ringOuts.length > 0);
  assert.equal(m.firstStockLoserId !== null, m.ringOuts.length > 0);
  assert.ok(m.totalGroundedTicks > 0);
  for (const ko of m.ringOuts) {
    const { cx, cy } = heatmapCell(ko.x, ko.y);
    assert.equal(ko.cell, heatmapKey(cx, cy));
  }
});

test('mirrorSeats changes the seat assignment (other orientation)', () => {
  const a = runBotMatch(GLACIER, { seed: 7, mirrorSeats: false });
  const b = runBotMatch(GLACIER, { seed: 7, mirrorSeats: true });
  // Same cast, reversed seats: at least the winner seat or the
  // first-stock loser usually differs; determinism is the hard check.
  const a2 = runBotMatch(GLACIER, { seed: 7, mirrorSeats: false });
  assert.deepEqual(
    { w: a.winnerSeat, d: a.durationSec, kos: a.ringOuts.length },
    { w: a2.winnerSeat, d: a2.durationSec, kos: a2.ringOuts.length },
  );
  assert.notDeepEqual(
    { w: a.winnerSeat, kos: a.ringOuts.map((k) => k.playerId) },
    { w: b.winnerSeat, kos: b.ringOuts.map((k) => k.playerId) },
  );
});

test('gate verdicts name the failing metric', () => {
  const impossible = gatePlaytest(TINY, { ...DEFAULT_GATES, durationMedianMinSec: 1000, durationMedianMaxSec: 2000, occupancyMinShare: 0.99 });
  const dur = impossible.find((v) => v.metric === 'duration-median')!;
  assert.equal(dur.status, 'fail');
  assert.match(dur.detail, /median match/);
  const occ = impossible.find((v) => v.metric === 'occupancy')!;
  assert.equal(occ.status, 'fail');
  assert.match(occ.detail, /occupancy: .* — dead geometry/);
});

test('symmetry / seat gates skip when too few same-skill matches', () => {
  const sym = TINY.verdicts.find((v) => v.metric === 'symmetry')!;
  assert.equal(sym.status, 'skip');
  assert.match(sym.detail, /only 4 decided same-skill matches/);
  const seat = TINY.verdicts.find((v) => v.metric === 'seat-advantage')!;
  assert.equal(seat.status, 'skip');
});

test('hasRecoveryTools derives from map data', () => {
  assert.equal(hasRecoveryTools(GLACIER), true, 'glacier: super_bounce + boost + updrafts');
  const bare: ArenaMap = {
    ...GLACIER,
    id: 'bare-test',
    platforms: [{ id: 'only', x: 640, y: 540, w: 540, h: 34, angle: 0, material: 'standard', active: true }],
    zones: [],
    bumpers: [],
  };
  assert.equal(hasRecoveryTools(bare), false, 'one standard platform, no zones');
  const gate = gatePlaytest({ ...TINY, hasRecoveryTools: false, recovery: { attempts: 0, successes: 0, rate: null } }, DEFAULT_GATES);
  assert.equal(gate.find((v) => v.metric === 'recovery')!.status, 'skip');
});

test('hasRecoveryTools: wings above the floor do not count', () => {
  // gen2-g2 shape: boost satellites above the floor + a gate-switch
  // updraft that exists to fire a trigger. Neither can save a bot
  // that is already below the floor, so the map declares no recovery
  // tools and the recovery gate is skipped, like gen2-g1.
  const duelFloor: ArenaMap = {
    ...GLACIER,
    id: 'wings-test',
    platforms: [
      { id: 'floor-l', x: 436, y: 556, w: 313, h: 32, angle: 0, material: 'standard', active: true },
      { id: 'floor-r', x: 844, y: 556, w: 313, h: 32, angle: 0, material: 'standard', active: true },
      { id: 'sat-l', x: 280, y: 411, w: 195, h: 22, angle: 0, material: 'boost', active: true },
      { id: 'sat-r', x: 1000, y: 411, w: 195, h: 22, angle: 0, material: 'boost', active: true },
    ],
    zones: [
      { id: 'gen-switch', type: 'wind', x: 640, y: 500, w: 140, h: 90, fx: 0, fy: -420, strength: 1, active: true, tag: 'gen-switch' },
    ],
    triggers: [
      { id: 'gen-trig-1', name: 'Gate Switch', event: 'enter_zone', sourceTag: 'gen-switch', action: 'toggle_platform', targetTag: 'gen-bridge', cooldownSec: 2.5 },
    ],
    bumpers: [],
  };
  assert.equal(hasRecoveryTools(duelFloor), false, 'boost wings + trigger updraft are not recovery tools');
  // A sticky horizontal wing is the same story: it can never meet a
  // bot falling below the floor.
  const stickyWing: ArenaMap = {
    ...duelFloor,
    id: 'sticky-wing-test',
    platforms: duelFloor.platforms.map((p) =>
      p.id === 'sat-l' || p.id === 'sat-r' ? { ...p, material: 'sticky' as const } : p,
    ),
  };
  assert.equal(hasRecoveryTools(stickyWing), false, 'sticky wings above the floor are not recovery tools');
});

test('hasRecoveryTools: nets below the line and sticky walls count', () => {
  // A rescue jet below the fall line is a genuine net (air-lanes).
  const jet: ArenaMap = {
    ...GLACIER,
    id: 'jet-test',
    platforms: [
      { id: 'floor', x: 640, y: 565, w: 640, h: 28, angle: 0, material: 'standard', active: true },
    ],
    zones: [
      { id: 'gen-jet', type: 'wind', x: 640, y: 660, w: 1000, h: 120, fx: 0, fy: -1400, strength: 1, active: true, tag: 'recovery-lift' },
    ],
    triggers: [],
    bumpers: [],
  };
  assert.equal(hasRecoveryTools(jet), true, 'rescue jet below the fall line counts');
  // A vertical sticky wall counts wherever it stands: a side hit
  // clings, refreshes the air jump and damps vy (Factory Belts).
  const factory = BUILTIN_MAPS.find((m) => m.id === 'factory-belts')!;
  assert.equal(hasRecoveryTools(factory), true, 'factory: sticky walls count');
  assert.equal(hasRecoveryTools(GLACIER), true, 'glacier: side updrafts count');
  // A plain updraft that is NOT a trigger source still counts.
  const updraft: ArenaMap = {
    ...jet,
    id: 'updraft-test',
    zones: [
      { id: 'gen-up', type: 'wind', x: 140, y: 360, w: 130, h: 360, fx: 0, fy: -460, strength: 1, active: true, tag: 'gen-up-l' },
    ],
  };
  assert.equal(hasRecoveryTools(updraft), true, 'side updraft counts');
});

test('two-seed promotion rule: pass on both seeds only', () => {
  assert.deepEqual([...PROMOTION_SEED_BASES], [7001, 9001]);
  const pass = { ...TINY, passed: true };
  const fail = { ...TINY, passed: false };
  assert.equal(promotedOnAllSeeds([pass, pass]), true, 'passes at 7001 and 9001: promoted');
  assert.equal(promotedOnAllSeeds([pass, fail]), false, 'fails at 9001: not promoted');
  assert.equal(promotedOnAllSeeds([fail, pass]), false, 'fails at 7001: not promoted');
  assert.equal(promotedOnAllSeeds([pass, null]), false, 'missing seed run never promotes');
  assert.equal(promotedOnAllSeeds([]), false, 'no seed runs: not promoted');
});

test('maxDisplacement and median helpers behave', () => {
  assert.equal(maxDisplacement([{ x: 0, y: 0 }]), 0);
  assert.equal(maxDisplacement([{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: 1, y: 1 }]), 5);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), 0);
});

/** Minimal fake gate report for promotion-rule tests. */
function fakeReport(seedBase: number, passed: boolean, failing: string[]): PlaytestReport {
  return {
    mapId: 'fake-map',
    mapName: 'Fake Map',
    seedBase,
    passed,
    verdicts: failing.map((metric) => ({
      metric,
      status: 'fail' as const,
      detail: '',
      value: '',
      threshold: '',
    })),
  } as unknown as PlaytestReport;
}

test('two-seed promotion: a pass at one seed only does NOT promote', () => {
  const promo = evaluateTwoSeedPromotion([
    fakeReport(7001, true, []),
    fakeReport(9001, false, ['duration-timeout-rate']),
  ]);
  assert.equal(promo.promoted, false);
  assert.deepEqual(promo.seedBases, [7001, 9001]);
  assert.deepEqual(promo.perSeed, [
    { seedBase: 7001, passed: true, failingMetrics: [] },
    { seedBase: 9001, passed: false, failingMetrics: ['duration-timeout-rate'] },
  ]);
  // The reverse direction fails the same way.
  const promo2 = evaluateTwoSeedPromotion([
    fakeReport(7001, false, ['stuck']),
    fakeReport(9001, true, []),
  ]);
  assert.equal(promo2.promoted, false);
  assert.deepEqual(promo2.perSeed[0].failingMetrics, ['stuck']);
});

test('two-seed promotion: a pass at both seeds promotes', () => {
  const promo = evaluateTwoSeedPromotion([
    fakeReport(7001, true, []),
    fakeReport(9001, true, []),
  ]);
  assert.equal(promo.promoted, true);
  assert.deepEqual(
    promo.perSeed.map((s) => s.failingMetrics),
    [[], []],
  );
});

test('two-seed promotion: a seed never run counts as a failure', () => {
  const promo = evaluateTwoSeedPromotion([fakeReport(7001, true, [])]);
  assert.equal(promo.promoted, false);
  assert.equal(promo.perSeed[1].passed, false);
  assert.deepEqual(promo.perSeed[1].failingMetrics, ['gate not run']);
  assert.equal(evaluateTwoSeedPromotion([]).promoted, false);
});

test('runTwoSeedPromotion runs the full gate at both seed bases', () => {
  const { reports, promotion } = runTwoSeedPromotion(GLACIER, {
    mixedMatches: 2,
    symmetryMatches: 4,
  });
  assert.equal(reports.length, 2);
  assert.deepEqual(
    reports.map((r) => r.seedBase),
    [7001, 9001],
  );
  assert.equal(promotion.mapId, 'glacier-spire');
  assert.equal(promotion.promoted, reports.every((r) => r.passed));
});

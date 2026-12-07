/**
 * Batch bot-playtest runner (§3.3 gate): plays N bot matches per map
 * headlessly and writes a JSON report.
 *
 *   npx tsx scripts/run-bot-playtest.ts --maps glacier-spire,factory-belts \
 *     --mixed 24 --symmetry 40 --seed-base 7001 \
 *     --out docs/bot-playtest-results-2026-12-07.json
 *
 * Batch runs are heavy: run them alone, respecting Pi load discipline
 * (check `uptime` first; 1-min load > 6 means wait). A full gate run
 * (24 mixed + 40 symmetry) takes ~1–2 min per map on the Pi.
 * Exit code is 0 in report mode; pass --strict to exit 1 if any map fails.
 */
import { writeFileSync } from 'node:fs';
import { DEFAULT_GATES, heatmapKey, runPlaytest, type PlaytestOptions, type PlaytestReport } from '../src/game/bot-playtest';
import { BUILTIN_MAPS } from '../src/game/maps';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

/** Declared-hazard heatmap cells per map (the §3.3 exemption). */
function declaredHazardCells(mapId: string): string[] {
  if (mapId === 'the-pit') {
    // The Pit's centre well: deaths funnel to the bottom-centre cells
    // (x 560–720, bottom rows) by design — that is the map's hazard.
    const cells: string[] = [];
    for (let cx = 43; cx <= 56; cx++) {
      for (let cy = 97; cy <= 99; cy++) cells.push(heatmapKey(cx, cy));
    }
    return cells;
  }
  return [];
}

const mapIds = arg('maps', 'glacier-spire,factory-belts').split(',').map((s) => s.trim()).filter(Boolean);
const mixed = Number(arg('mixed', '24'));
const symmetry = Number(arg('symmetry', '40'));
const seedBase = Number(arg('seed-base', '7001'));
const out = arg('out', '');
const strict = process.argv.includes('--strict');

const results: PlaytestReport[] = [];
for (const mapId of mapIds) {
  const map = BUILTIN_MAPS.find((m) => m.id === mapId);
  if (!map) {
    console.error(`unknown map: ${mapId}`);
    process.exit(2);
  }
  const opts: PlaytestOptions = {
    mixedMatches: mixed,
    symmetryMatches: symmetry,
    seedBase,
    declaredHazardCells: declaredHazardCells(mapId),
  };
  const t0 = Date.now();
  const report = runPlaytest(map, opts, DEFAULT_GATES);
  results.push(report);
  console.log(`\n== ${report.mapName} (${report.mapId}) — ${report.passed ? 'PASS' : 'FAIL'} in ${((Date.now() - t0) / 1000).toFixed(1)}s wall ==`);
  console.log(`  sim: ${report.simSpeed.stepsPerSec} steps/s (${report.simSpeed.realtimeFactor}x real-time), ${report.simSpeed.totalSteps} steps`);
  console.log(`  duration: median ${report.duration.medianSec}s, timeout ${report.duration.timeoutRate * 100}%, sub-30s ${report.duration.sub30Rate * 100}%`);
  console.log(`  heatmap: ${report.heatmap.totalRingOuts} ring-outs, hottest ${report.heatmap.maxCell} at ${(report.heatmap.maxCellShare * 100).toFixed(1)}%`);
  console.log(`  occupancy: min ${report.occupancy.minPlatformId} ${(report.occupancy.minShare * 100).toFixed(1)}% (unattributed ${(report.occupancy.unattributedShare * 100).toFixed(1)}%)`);
  console.log(`  spawn safety: ${report.spawnSafety.unsafeSpawns}/${report.spawnSafety.totalSpawns} unsafe (${(report.spawnSafety.unsafeRate * 100).toFixed(1)}%)`);
  console.log(`  recovery: ${report.recovery.successes}/${report.recovery.attempts} (${report.recovery.rate === null ? 'n/a' : `${(report.recovery.rate * 100).toFixed(1)}%`}) tools=${report.hasRecoveryTools}`);
  console.log(`  symmetry: team1 ${report.symmetry.team1Wins}/${report.symmetry.decided} decided of ${report.symmetry.matches} (${(report.symmetry.team1Share * 100).toFixed(1)}%), seats ${report.seats.winsBySeat.join('/')} (max ${(report.seats.maxShare * 100).toFixed(1)}%), unfinished mixed/sym ${report.unfinished.mixed}/${report.unfinished.symmetry}`);
  console.log(`  stuck: ${report.stuck.incidents} incidents`);
  console.log(`  first-stock-loser: ${report.firstStockLoser.wins}/${report.firstStockLoser.matches} wins (${report.firstStockLoser.rate === null ? 'n/a' : `${(report.firstStockLoser.rate * 100).toFixed(1)}%`})`);
  for (const v of report.verdicts) {
    console.log(`  [${v.status.toUpperCase()}] ${v.metric}: ${v.detail} (threshold: ${v.threshold})`);
  }
}

if (out) {
  const payload = { generatedAt: new Date().toISOString(), gates: DEFAULT_GATES, mixed, symmetry, seedBase, results };
  writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`\nwrote ${out}`);
}
const failed = results.filter((r) => !r.passed).length;
console.log(`\n${results.length - failed}/${results.length} maps pass`);
if (strict && failed > 0) process.exit(1);

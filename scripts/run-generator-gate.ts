/**
 * Batch bot-playtest gate for Generator v2 candidates (§3.3 over §3.1).
 *
 * Generates each candidate from a fixed seed (archetype grammar,
 * src/game/generator.ts), validates it structurally, then runs the
 * §3.3 harness (runPlaytest, calibrated DEFAULT_GATES) over it.
 * A candidate that fails the gate is REPORTED as failing — it is not
 * shipped, promoted, or silently re-rolled.
 *
 *   npx tsx scripts/run-generator-gate.ts \
 *     --candidates duel-floor:gen2-g1,air-lanes:gen2-g3,pinball:gen2-g7:advanced \
 *     --mixed 24 --symmetry 40 --seed-base 7001 \
 *     --out docs/generator-v2-gate-2026-12-07.json
 *
 * Candidate spec: archetype:seed[:advanced] — the :advanced flag
 * generates with advancedPhysics (explosive bumpers, joints).
 * Default set: 9 candidates across all 6 archetypes.
 *
 * Batch runs are heavy: run them alone, respecting Pi load discipline
 * (check `uptime` first; 1-min load > 6 means wait). A full gate run
 * (24 mixed + 40 symmetry) takes ~1–2 min per candidate on the Pi.
 * Exit code is 0 in report mode; pass --strict to exit 1 if any
 * candidate fails or is invalid.
 */
import { writeFileSync } from 'node:fs';
import {
  DEFAULT_GATES,
  heatmapKey,
  runPlaytest,
  type PlaytestOptions,
  type PlaytestReport,
} from '../src/game/bot-playtest';
import {
  generateCandidate,
  validateGeneratedMap,
  type GeneratorArchetypeId,
} from '../src/game/generator';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback;
}

const DEFAULT_CANDIDATES =
  'duel-floor:gen2-g1,duel-floor:gen2-g2,air-lanes:gen2-g3,air-lanes:gen2-g4,' +
  'tower:gen2-g5,tower:gen2-g6,pinball:gen2-g7:advanced,pit:gen2-g8,terraces:gen2-g9';

/** Declared-hazard heatmap cells for pit-archetype candidates (the §3.3 exemption). */
function declaredHazardCells(archetype: GeneratorArchetypeId): string[] {
  if (archetype === 'pit') {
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

interface CandidateResult {
  archetype: GeneratorArchetypeId;
  seed: string;
  advancedPhysics: boolean;
  theme: string;
  secondary: string | null;
  trigger: string | null;
  valid: boolean;
  validationIssues: Array<{ rule: string; detail: string }>;
  report: PlaytestReport | null;
}

const specs = arg('candidates', DEFAULT_CANDIDATES)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const mixed = Number(arg('mixed', '24'));
const symmetry = Number(arg('symmetry', '40'));
const seedBase = Number(arg('seed-base', '7001'));
const out = arg('out', '');
const strict = process.argv.includes('--strict');

const results: CandidateResult[] = [];
for (const spec of specs) {
  const [archetype, seed, flag] = spec.split(':');
  if (!archetype || !seed) {
    console.error(`bad candidate spec: ${spec} (want archetype:seed[:advanced])`);
    process.exit(2);
  }
  const advancedPhysics = flag === 'advanced';
  const cand = generateCandidate(seed, {
    archetype: archetype as GeneratorArchetypeId,
    advancedPhysics,
  });
  const issues = validateGeneratedMap(cand.map);
  const entry: CandidateResult = {
    archetype: archetype as GeneratorArchetypeId,
    seed,
    advancedPhysics,
    theme: cand.meta.theme,
    secondary: cand.meta.secondary,
    trigger: cand.meta.trigger,
    valid: issues.length === 0,
    validationIssues: issues,
    report: null,
  };
  results.push(entry);
  if (issues.length > 0) {
    console.log(`\n== ${archetype}:${seed} — INVALID, harness skipped ==`);
    for (const i of issues) console.log(`  [${i.rule}] ${i.detail}`);
    continue;
  }
  const opts: PlaytestOptions = {
    mixedMatches: mixed,
    symmetryMatches: symmetry,
    seedBase,
    declaredHazardCells: declaredHazardCells(archetype as GeneratorArchetypeId),
  };
  const t0 = Date.now();
  const report = runPlaytest(cand.map, opts, DEFAULT_GATES);
  entry.report = report;
  console.log(
    `\n== ${report.mapName} (${report.mapId}) — ${report.passed ? 'PASS' : 'FAIL'} ` +
      `in ${((Date.now() - t0) / 1000).toFixed(1)}s wall ==`,
  );
  console.log(`  archetype ${archetype} · theme ${cand.meta.theme} · secondary ${cand.meta.secondary ?? 'none'} · trigger ${cand.meta.trigger ?? 'none'}${advancedPhysics ? ' · advanced' : ''}`);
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
const passed = results.filter((r) => r.valid && r.report?.passed).length;
console.log(`\n${passed}/${results.length} candidates pass`);
if (strict && passed !== results.length) process.exit(1);

/**
 * Batch bot-playtest gate for Generator v2 candidates (§3.3 over §3.1).
 *
 * Generates each candidate from a fixed seed (archetype grammar,
 * src/game/generator.ts), validates it structurally, then runs the
 * §3.3 harness (runPlaytest, calibrated DEFAULT_GATES) over it.
 * A candidate that fails the gate is REPORTED as failing — it is not
 * shipped, promoted, or silently re-rolled.
 *
 * Two-seed promotion rule (Kev, chat 2026-12-07 07:00 EST — "Two seed
 * rule"): a candidate is PROMOTED only if it passes the gate on TWO
 * distinct seed sets (7001 AND 9001). A single-seed pass is not a
 * promotion signal — round 6 showed 4 of 9 verdicts flip across
 * seeds. The default run is the two-seed promotion run; pass
 * --seed-base <n> for a single-seed quick check (its pass does NOT
 * promote), or --seed-bases <a,b,...> for an explicit seed list.
 *
 *   npx tsx scripts/run-generator-gate.ts \
 *     --candidates duel-floor:gen2-g1,air-lanes:gen2-g3,pinball:gen2-g7:advanced \
 *     --mixed 24 --symmetry 40 --seed-bases 7001,9001 \
 *     --out docs/generator-v2-gate-two-seed-2026-12-07.json
 *
 * Candidate spec: archetype:seed[:advanced] — the :advanced flag
 * generates with advancedPhysics (explosive bumpers, joints).
 * Default set: 9 candidates across all 6 archetypes.
 *
 * Batch runs are heavy: run them alone, respecting Pi load discipline
 * (check `uptime` first; 1-min load > 6 means wait). A full gate run
 * (24 mixed + 40 symmetry) takes ~1–2 min per candidate per seed on
 * the Pi, so the default two-seed run takes roughly twice that.
 * Exit code is 0 in report mode; pass --strict to exit 1 if any
 * candidate is not promoted.
 */
import { writeFileSync } from 'node:fs';
import {
  DEFAULT_GATES,
  PROMOTION_SEED_BASES,
  heatmapKey,
  promotedOnAllSeeds,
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
  /** First seed's report — kept so single-seed JSON readers keep working. */
  report: PlaytestReport | null;
  /** One report per seedBase, in seedBases order. */
  seedReports: Array<{ seedBase: number; report: PlaytestReport }>;
  /** Two-seed promotion rule: valid AND passes on every seedBase. */
  promoted: boolean;
}

function logReport(
  report: PlaytestReport,
  archetype: string,
  theme: string,
  secondary: string | null,
  trigger: string | null,
  advancedPhysics: boolean,
  wallSec: number,
): void {
  console.log(
    `\n== ${report.mapName} (${report.mapId}) — seedBase ${report.seedBase} — ${report.passed ? 'PASS' : 'FAIL'} ` +
      `in ${wallSec.toFixed(1)}s wall ==`,
  );
  console.log(`  archetype ${archetype} · theme ${theme} · secondary ${secondary ?? 'none'} · trigger ${trigger ?? 'none'}${advancedPhysics ? ' · advanced' : ''}`);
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

const specs = arg('candidates', DEFAULT_CANDIDATES)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const mixed = Number(arg('mixed', '24'));
const symmetry = Number(arg('symmetry', '40'));
// Seed sets: --seed-bases wins; else a single --seed-base (quick check);
// else the two-seed promotion rule's seed bases (7001 AND 9001).
const seedBasesArg = arg('seed-bases', '');
const seedBaseArg = arg('seed-base', '');
const seedBases: number[] = seedBasesArg
  ? [...new Set(seedBasesArg.split(',').map((s) => Number(s.trim())))]
  : seedBaseArg
    ? [Number(seedBaseArg)]
    : [...PROMOTION_SEED_BASES];
if (seedBases.length === 0 || seedBases.some((n) => !Number.isFinite(n))) {
  console.error(`bad seed bases: ${seedBasesArg || seedBaseArg} (want e.g. --seed-bases 7001,9001)`);
  process.exit(2);
}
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
    seedReports: [],
    promoted: false,
  };
  results.push(entry);
  if (issues.length > 0) {
    console.log(`\n== ${archetype}:${seed} — INVALID, harness skipped ==`);
    for (const i of issues) console.log(`  [${i.rule}] ${i.detail}`);
    continue;
  }
  for (const seedBase of seedBases) {
    const opts: PlaytestOptions = {
      mixedMatches: mixed,
      symmetryMatches: symmetry,
      seedBase,
      declaredHazardCells: declaredHazardCells(archetype as GeneratorArchetypeId),
    };
    const t0 = Date.now();
    const report = runPlaytest(cand.map, opts, DEFAULT_GATES);
    entry.seedReports.push({ seedBase, report });
    if (entry.report === null) entry.report = report;
    logReport(report, archetype, cand.meta.theme, cand.meta.secondary, cand.meta.trigger, advancedPhysics, (Date.now() - t0) / 1000);
  }
  entry.promoted =
    entry.valid && promotedOnAllSeeds(entry.seedReports.map((sr) => sr.report));
  if (entry.promoted) {
    console.log(`  => PROMOTED (passes on every seedBase: ${seedBases.join(', ')})`);
  } else {
    const failing = entry.seedReports.filter((sr) => !sr.report.passed).map((sr) => sr.seedBase);
    console.log(`  => NOT PROMOTED — fails at seedBase ${failing.join(', ')}`);
  }
}

if (out) {
  const payload = {
    generatedAt: new Date().toISOString(),
    gates: DEFAULT_GATES,
    mixed,
    symmetry,
    seedBase: seedBases[0],
    seedBases,
    promotionRule: 'promoted only if the candidate passes the §3.3 gate on every seedBase',
    promotionSeedBases: [...PROMOTION_SEED_BASES],
    results,
  };
  writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`\nwrote ${out}`);
}
const promoted = results.filter((r) => r.promoted).length;
const passedFirstSeed = results.filter((r) => r.valid && r.report?.passed).length;
console.log(`\n${promoted}/${results.length} candidates promoted (pass on every seedBase: ${seedBases.join(', ')})`);
if (seedBases.length > 1) {
  console.log(`${passedFirstSeed}/${results.length} pass at seedBase ${seedBases[0]} alone — a single-seed pass is not promotion`);
}
if (strict && promoted !== results.length) process.exit(1);

/**
 * Bot self-play harness (§3.3 of the maps extension plan,
 * knob-maps-extension-plan-2026-12-06.md): a batch runner that plays N
 * headless bot matches per candidate map over the real sim
 * (createMatchState + stepMatchFixed + BotBrain, the same pieces the
 * live matchroom drives) and reports the §3.3 metrics with pass/fail
 * gate verdicts.
 *
 * A gate verdict is a report, not a vibe: a failing candidate comes
 * back with the failing metric named (e.g. "occupancy: top-left wing
 * 0.8% — dead geometry"), which is also the fix instruction. Passing
 * the bot gate makes a map *eligible*; ranked admission still needs
 * the human promotion in §3.2 of the plan.
 *
 * Determinism: every match derives its cast and brains from the
 * caller-supplied seed (drawBotCast / makePersonality are seeded;
 * the sim itself uses no Math.random). The same seedBase therefore
 * reproduces the same metrics; wall-clock timing (simSpeed) is the
 * only non-deterministic field in a report.
 *
 * Dev/test tool only: nothing here ships to players or touches the
 * live service. Batch runs are heavy — run them alone, respecting Pi
 * load discipline (see scripts/run-bot-playtest.ts).
 */
import {
  BOT_ARCHETYPES,
  BOT_LOADOUTS,
  BotBrain,
  drawBotCast,
  makePersonality,
  mulberry32,
  type BotPersonality,
} from './bots';
import { ARENA_HEIGHT, ARENA_WIDTH } from './maps';
import {
  FIXED_PHYSICS_DT,
  createMatchState,
  stepMatchFixed,
  type PlayerSeed,
} from './physics';
import type {
  ArenaMap,
  MatchConfig,
  MatchState,
  PlayerInput,
  PlayerState,
} from './types';

/** §3.3 gate thresholds. Proposals from the plan, calibrated against
 *  the shipped maps (see docs/bot-playtest-harness-2026-12-07.md). */
export interface PlaytestGates {
  durationMedianMinSec: number;
  durationMedianMaxSec: number;
  timeoutRateMax: number;
  sub30RateMax: number;
  heatmapMaxCellShare: number;
  occupancyMinShare: number;
  spawnUnsafeRateMax: number;
  recoveryRateMin: number;
  symmetryShareMin: number;
  symmetryShareMax: number;
  symmetryMinMatches: number;
  seatMaxShare: number;
  seatMinMatches: number;
  stuckMaxIncidents: number;
  /** First-stock-loser win rate must be strictly greater than this. */
  firstStockLoserWinRateMin: number;
}

export const DEFAULT_GATES: PlaytestGates = {
  // Calibrated 2026-12-07 against Glacier Spire + Factory Belts
  // (24 mixed + 40 symmetry, seedBase 7001): bot 3-stock FFA ends
  // far faster than the plan's human-paced guess — medians 20.7s /
  // 23.7s, sub-30s 75% / 96% — so the median band is set around bot
  // reality and the sub-30 gate only fires on total wipeout (100%).
  durationMedianMinSec: 12,
  durationMedianMaxSec: 60,
  timeoutRateMax: 0.25,
  sub30RateMax: 1.0,
  heatmapMaxCellShare: 0.35,
  // Least-used platform on known-good maps: gs-top 2.4%, fb-wall-r
  // 3.5% (contact ticks). 1.5% keeps margin while a ~0% platform
  // still fails clearly.
  occupancyMinShare: 0.015,
  // Glacier 6.0% of spawns ring out within 2s; Factory 2.7%.
  spawnUnsafeRateMax: 0.08,
  // Glacier 27.1% / Factory 45.6% recovery success.
  recoveryRateMin: 0.2,
  // 30–70% over 40 matches is ~a p<0.01 binomial test for a fair
  // map; the plan's 45–55% band false-fails a fair coin ~27% of the
  // time at n=40.
  symmetryShareMin: 0.3,
  symmetryShareMax: 0.7,
  symmetryMinMatches: 40,
  seatMaxShare: 0.7,
  seatMinMatches: 20,
  stuckMaxIncidents: 0,
  firstStockLoserWinRateMin: 0,
};

/** Ring-out heatmap resolution: 100×100 cells over the arena. */
export const HEATMAP_CELLS = 100;

export function heatmapCell(x: number, y: number): { cx: number; cy: number } {
  const cx = Math.min(
    HEATMAP_CELLS - 1,
    Math.max(0, Math.floor((x / ARENA_WIDTH) * HEATMAP_CELLS)),
  );
  const cy = Math.min(
    HEATMAP_CELLS - 1,
    Math.max(0, Math.floor((y / ARENA_HEIGHT) * HEATMAP_CELLS)),
  );
  return { cx, cy };
}

export function heatmapKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

/**
 * Does the map declare recovery tools — something a bot knocked below
 * the lowest platform can use to come back? A map with none must
 * declare "no-recovery" deliberately; the recovery gate is then not
 * applicable instead of failing.
 *
 * A tool counts only if it can meet a bot that is falling below the
 * lowest platform (the fall line is the same one the recovery metric
 * uses: the lowest platform's centre y + 24). The old derivation
 * counted any bouncy / boost / sticky platform anywhere, which
 * over-claimed: a boost satellite above the floor, or a sticky wing,
 * can never save a bot that is already beneath it — gen2-g2 read
 * 13.6% recovery, indistinguishable from gen2-g1's 14.7% no-tool
 * baseline on the same archetype. A 6-match diagnostic (2026-12-07)
 * confirmed it: 0 of g2's below-line entries passed through the
 * switch zone, and its entries were side falls the wings never touch.
 *
 * Per-tool rules (each follows from what the physics can do):
 * - Platforms: a horizontal bouncy / super_bounce / boost / sticky
 *   platform counts only if its lowest point hangs below the fall
 *   line — a genuine net. A vertical sticky wall (h > w) counts
 *   wherever it stands: a side hit clings, refreshes the air jump
 *   and damps vy, and the refreshed jump is what saves below-line
 *   falls (Factory Belts' walls are the calibration case, 47%).
 * - Wind fy < 0: counts unless the zone exists to fire a trigger
 *   (its tag is a trigger's sourceTag). A gate-switch updraft's lift
 *   is incidental to toggling its platform; it covers only the
 *   centre gap, where falls are rare. A plain reach test would also
 *   exclude Glacier Spire's side updrafts (they end 24 px above the
 *   fall line) — and Glacier recovers 26.9%, so the reach test is
 *   wrong for updrafts, which brake falls above the line.
 * - Magnet zones: unchanged (any magnet zone counts).
 */
export function hasRecoveryTools(map: ArenaMap): boolean {
  const active = map.platforms.filter((p) => p.active !== false);
  const lowestY =
    active.length > 0 ? Math.max(...active.map((p) => p.y)) : 0;
  // The fall line the recovery metric uses (see runBotMatch).
  const fallLineY = lowestY + 24;
  const triggerSources = new Set(
    (map.triggers ?? []).map((t) => t.sourceTag),
  );
  const platformRecovery = active.some((p) => {
    if (
      p.material !== 'super_bounce' &&
      p.material !== 'bouncy' &&
      p.material !== 'boost' &&
      p.material !== 'sticky'
    ) {
      return false;
    }
    // A vertical sticky wall is a cling surface at fight height.
    if (p.material === 'sticky' && p.h > p.w) return true;
    // Otherwise the platform must hang below the fall line, where a
    // falling bot can actually meet it. Tilt drops the lowest point.
    const angle = Math.abs(p.angle ?? 0);
    const lowestPoint =
      p.y +
      (angle > 0
        ? (p.w / 2) * Math.sin(angle) + (p.h / 2) * Math.cos(angle)
        : p.h / 2);
    return lowestPoint > fallLineY;
  });
  const zoneRecovery = map.zones.some((z) => {
    if (z.active === false) return false;
    if (z.type === 'wind' && z.fy < 0) {
      // A zone that exists to fire a trigger is a trigger, not a net.
      if (z.tag !== undefined && triggerSources.has(z.tag)) return false;
      return true;
    }
    return z.type === 'magnet';
  });
  return platformRecovery || zoneRecovery;
}

/** Max displacement (px) across a list of sampled positions. Pure. */
export function maxDisplacement(
  samples: Array<{ x: number; y: number }>,
): number {
  let max = 0;
  for (let i = 1; i < samples.length; i++) {
    const d = Math.hypot(samples[i].x - samples[0].x, samples[i].y - samples[0].y);
    if (d > max) max = d;
  }
  return max;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface BotMatchOptions {
  seed: number;
  /** Players per match. Default 4. */
  players?: number;
  /** Stocks per player. Default 3. */
  stocks?: number;
  /** Match clock. Default 120. */
  timeLimitSec?: number;
  /**
   * When set, every bot plays at this skill (same-skill self-play for
   * the symmetry audit / seat advantage). Default null: a mixed cast
   * from drawBotCast, spanning the skill bands.
   */
  sameSkill?: number | null;
  /** Reverse the cast's seat order (the other symmetry orientation). */
  mirrorSeats?: boolean;
  /** No-progress window for stuck detection. Default 6 s. */
  stuckWindowSec?: number;
  /** Displacement under which a bot counts as making no progress. Default 12 px. */
  stuckEpsilonPx?: number;
  /** Sampling stride for stuck / occupancy tracking, in 120 Hz steps. Default 6 (20 Hz). */
  sampleStrideSteps?: number;
}

export interface StuckIncident {
  playerId: string;
  seat: number;
  atSec: number;
  x: number;
  y: number;
}

export interface RingOutEvent {
  playerId: string;
  seat: number;
  atSec: number;
  /** Last in-bounds position before the ring-out (clamped to the arena). */
  x: number;
  y: number;
  cell: string;
  sinceSpawnSec: number;
  /** The bot was below the lowest platform when it rang out. */
  belowLowest: boolean;
}

export interface BotMatchResult {
  seed: number;
  mapId: string;
  durationSec: number;
  finished: boolean;
  /** True when the step cap stopped the match before the clock did. */
  unfinished: boolean;
  winnerId: string | null;
  winnerSeat: number;
  winnerTeam: 0 | 1 | 2;
  winReason: string | null;
  timedOut: boolean;
  steps: number;
  wallMs: number;
  ringOuts: RingOutEvent[];
  totalSpawns: number;
  unsafeSpawns: number;
  recoveryAttempts: number;
  recoverySuccesses: number;
  stuckIncidents: StuckIncident[];
  /** Contact ticks per platform id (every 120 Hz step a bot touches it). */
  occupancyTicks: Record<string, number>;
  unattributedGroundedTicks: number;
  totalGroundedTicks: number;
  /** Victim of the match's first ring-out, if any. */
  firstStockLoserId: string | null;
  firstStockLoserWon: boolean;
}

/** The platform a grounded player is standing on, if any. */
function platformUnder(
  state: MatchState,
  p: PlayerState,
): { id: string } | null {
  const footY = p.y + p.radius;
  let best: { id: string; gap: number } | null = null;
  for (const plat of state.platforms) {
    if (!plat.currentActive) continue;
    const yAtX = plat.y + Math.tan(plat.angle) * (p.x - plat.x);
    const gap = Math.abs(footY - yAtX);
    if (Math.abs(p.x - plat.x) <= plat.w / 2 + 14 && gap <= 18) {
      if (!best || gap < best.gap) best = { id: plat.id, gap };
    }
  }
  if (best) return best;
  // Wall cling / pass-through: overlap the platform's expanded rect.
  // (A vertical sticky wall is never "grounded", but a bot sliding on
  // it is still using that geometry.)
  let overlap: { id: string; dist: number } | null = null;
  for (const plat of state.platforms) {
    if (!plat.currentActive) continue;
    if (
      Math.abs(p.x - plat.x) <= plat.w / 2 + p.radius + 4 &&
      Math.abs(p.y - plat.y) <= plat.h / 2 + p.radius + 4
    ) {
      const dist = Math.hypot(p.x - plat.x, p.y - plat.y);
      if (!overlap || dist < overlap.dist) overlap = { id: plat.id, dist };
    }
  }
  return overlap;
}

interface PlayerTracker {
  lastPos: { x: number; y: number };
  lastSpawnSec: number;
  alive: boolean;
  belowLowest: boolean;
  stuckSamples: Array<{ step: number; x: number; y: number }>;
  stuckActive: boolean;
}

/**
 * One headless bot match over the real sim. Bots drive the match via
 * BotBrain (the same class the matchroom uses); inputs are computed
 * once per 120 Hz fixed step and fed through stepMatchFixed.
 */
export function runBotMatch(map: ArenaMap, opts: BotMatchOptions): BotMatchResult {
  const players = opts.players ?? 4;
  const stocks = opts.stocks ?? 3;
  const timeLimitSec = opts.timeLimitSec ?? 120;
  const stuckWindowSec = opts.stuckWindowSec ?? 6;
  const stuckEpsilonPx = opts.stuckEpsilonPx ?? 12;
  const sampleStride = opts.sampleStrideSteps ?? 6;

  let cast: BotPersonality[];
  if (opts.sameSkill != null) {
    // Same skill everywhere; archetypes are shuffled per match with
    // the match seed, so no archetype is confounded with a seat
    // across matches. (A fixed rotation + alternating mirrorSeats
    // accidentally dealt seat 0 only two of the four archetypes and
    // seat 3 the other two, which read as a 35/65 "symmetry" skew on
    // known-good maps — calibration 2026-12-07.)
    const rng = mulberry32(opts.seed);
    const ordered = [...BOT_ARCHETYPES];
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ordered[i], ordered[j]] = [ordered[j], ordered[i]];
    }
    cast = Array.from({ length: players }, (_, i) =>
      makePersonality(
        `Sym-${i}`,
        ordered[i % ordered.length],
        opts.sameSkill as number,
        BOT_LOADOUTS[i % BOT_LOADOUTS.length],
        (opts.seed ^ Math.imul(i + 1, 0x9e3779b9)) >>> 0,
      ),
    );
  } else {
    cast = drawBotCast(opts.seed, players);
  }
  if (opts.mirrorSeats) cast = [...cast].reverse();

  // Seats alternate teams 1, 2, 1, 2, so the two sides of a mirrored
  // map are the two teams; spawns s1/s3 are team 1, s2/s4 team 2.
  const seeds: PlayerSeed[] = cast.map((p, i) => ({
    id: `bot-${i}`,
    name: p.name,
    isHuman: false,
    aiPolicy: p.policy,
    team: (i % 2 === 0 ? 1 : 2) as 1 | 2,
    loadout: p.loadout,
  }));
  const config: MatchConfig = {
    mode: 'classic',
    advancedPhysics: false,
    arcadeModifier: 'none',
    physicsPreset: 'map_default',
    ranked: false,
    stocks,
    timeLimitSec,
    region: 'NA-East',
  };
  const state = createMatchState(map, config, seeds);
  const brains = new Map(seeds.map((s, i) => [s.id, new BotBrain(cast[i])]));
  const acc = { current: 0 };
  const dtMs = FIXED_PHYSICS_DT * 1000;
  // Hitstop freezes the match clock (stepMatch returns early without
  // advancing timeElapsed), so a 120 s clock can take far more than
  // 14400 fixed steps on hit-heavy maps (Pinball Cathedral needed
  // ~1.9x). 3x headroom; hitting it means the match never ends.
  const maxSteps = Math.ceil((timeLimitSec * 3) / FIXED_PHYSICS_DT);

  const activePlatforms = map.platforms.filter((p) => p.active !== false);
  const lowestY = Math.max(...activePlatforms.map((p) => p.y));

  const seatOf = (id: string): number => seeds.findIndex((s) => s.id === id);
  const trackers = new Map<string, PlayerTracker>();
  for (const p of state.players) {
    trackers.set(p.id, {
      lastPos: { x: p.x, y: p.y },
      lastSpawnSec: 0,
      alive: true,
      belowLowest: false,
      stuckSamples: [],
      stuckActive: false,
    });
  }

  const ringOuts: RingOutEvent[] = [];
  const stuckIncidents: StuckIncident[] = [];
  const occupancyTicks: Record<string, number> = {};
  let totalGroundedTicks = 0;
  let unattributedGroundedTicks = 0;
  let totalSpawns = players;
  let unsafeSpawns = 0;
  let recoveryAttempts = 0;
  let recoverySuccesses = 0;
  let firstStockLoserId: string | null = null;

  const t0 = Date.now();
  let steps = 0;
  while (!state.finished && steps < maxSteps) {
    // Pre-step positions: the last known position of each alive player,
    // used to attribute a ring-out to where it actually left the arena.
    for (const p of state.players) {
      const tr = trackers.get(p.id);
      if (tr && p.alive) tr.lastPos = { x: p.x, y: p.y };
    }
    const inputs: Record<string, PlayerInput> = {};
    for (const p of state.players) {
      inputs[p.id] = brains.get(p.id)?.think(state, p, dtMs) ?? {
        left: false, right: false, up: false, down: false, heavy: false, emote: false,
      };
    }
    const events = stepMatchFixed(state, FIXED_PHYSICS_DT, inputs, acc);
    steps++;
    const nowSec = state.timeElapsed;

    for (const ko of events.koEvents) {
      const tr = trackers.get(ko.victimId);
      if (!tr) continue;
      const pos = tr.lastPos;
      const { cx, cy } = heatmapCell(pos.x, pos.y);
      const sinceSpawn = nowSec - tr.lastSpawnSec;
      ringOuts.push({
        playerId: ko.victimId,
        seat: seatOf(ko.victimId),
        atSec: +nowSec.toFixed(2),
        x: Math.round(Math.max(0, Math.min(ARENA_WIDTH - 1, pos.x))),
        y: Math.round(Math.max(0, Math.min(ARENA_HEIGHT - 1, pos.y))),
        cell: heatmapKey(cx, cy),
        sinceSpawnSec: +sinceSpawn.toFixed(2),
        belowLowest: tr.belowLowest,
      });
      if (sinceSpawn < 2) unsafeSpawns++;
      if (tr.belowLowest) {
        // Knocked below the lowest platform and rang out: failed recovery.
        recoveryAttempts++;
        tr.belowLowest = false;
      }
      if (firstStockLoserId === null) firstStockLoserId = ko.victimId;
    }

    for (const p of state.players) {
      const tr = trackers.get(p.id);
      if (!tr) continue;
      if (p.alive && !tr.alive) {
        tr.lastSpawnSec = nowSec;
        totalSpawns++;
      }
      tr.alive = p.alive;
      if (!p.alive) {
        tr.stuckSamples = [];
        tr.stuckActive = false;
        continue;
      }
      // Recovery zone: below the lowest platform's top.
      const below = p.y > lowestY + 24;
      if (below && !tr.belowLowest) tr.belowLowest = true;
      else if (!below && tr.belowLowest) {
        recoverySuccesses++;
        recoveryAttempts++;
        tr.belowLowest = false;
      }
      // Occupancy: contact with a platform, sampled every step. A
      // spring you bounce on is used even though you never stand on
      // it; a wall you cling to is used even though you're never
      // "grounded" on it. Ticks with no platform contact count as
      // unattributed (airborne) time.
      const plat = platformUnder(state, p);
      if (plat) {
        totalGroundedTicks++;
        occupancyTicks[plat.id] = (occupancyTicks[plat.id] ?? 0) + 1;
      } else {
        unattributedGroundedTicks++;
      }
      if (steps % sampleStride !== 0) continue;
      // Stuck: no progress over a rolling window while alive.
      tr.stuckSamples.push({ step: steps, x: p.x, y: p.y });
      const windowSamples = Math.round((stuckWindowSec * 120) / sampleStride);
      while (tr.stuckSamples.length > windowSamples) tr.stuckSamples.shift();
      if (tr.stuckSamples.length >= windowSamples) {
        const disp = maxDisplacement(tr.stuckSamples);
        if (disp < stuckEpsilonPx && !tr.stuckActive) {
          tr.stuckActive = true;
          stuckIncidents.push({
            playerId: p.id,
            seat: seatOf(p.id),
            atSec: +nowSec.toFixed(2),
            x: Math.round(p.x),
            y: Math.round(p.y),
          });
        } else if (disp >= stuckEpsilonPx) {
          tr.stuckActive = false;
        }
      }
    }
  }
  const wallMs = Date.now() - t0;

  const winner = state.winnerId
    ? state.players.find((p) => p.id === state.winnerId)
    : undefined;
  return {
    seed: opts.seed,
    mapId: map.id,
    durationSec: +state.timeElapsed.toFixed(2),
    finished: state.finished,
    unfinished: !state.finished,
    winnerId: state.winnerId,
    winnerSeat: state.winnerId !== null ? seatOf(state.winnerId) : -1,
    winnerTeam: winner?.team ?? 0,
    winReason: state.winReason,
    timedOut: state.winReason === 'Time Expired',
    steps,
    wallMs,
    ringOuts,
    totalSpawns,
    unsafeSpawns,
    recoveryAttempts,
    recoverySuccesses,
    stuckIncidents,
    occupancyTicks,
    unattributedGroundedTicks,
    totalGroundedTicks,
    firstStockLoserId,
    firstStockLoserWon:
      firstStockLoserId !== null && firstStockLoserId === state.winnerId,
  };
}

export interface PlaytestOptions {
  /** Mixed-skill-band matches. Default 24. */
  mixedMatches?: number;
  /** Same-skill matches for the symmetry audit / seat advantage. Default 40. */
  symmetryMatches?: number;
  /** Base seed; every match derives its own seed from it. Default 7001. */
  seedBase?: number;
  stocks?: number;
  timeLimitSec?: number;
  /**
   * Heatmap cells exempt from the 35% cap: the map's declared hazard
   * (e.g. The Pit's centre — "cx,cy" keys from heatmapKey).
   */
  declaredHazardCells?: string[];
  /** Override the recovery-tools derivation ('tools' | 'none'). */
  recoveryOverride?: 'tools' | 'none';
}

export interface GateVerdict {
  metric: string;
  status: 'pass' | 'fail' | 'skip';
  /** Plain words: the failing metric named, or why the gate is skipped. */
  detail: string;
  value: string;
  threshold: string;
}

export interface PlaytestReport {
  mapId: string;
  mapName: string;
  generatedAt: string;
  seedBase: number;
  mixedMatches: number;
  symmetryMatches: number;
  hasRecoveryTools: boolean;
  /** Wall-clock sim speed: the 120 Hz load check rides on this. */
  simSpeed: { stepsPerSec: number; realtimeFactor: number; wallMs: number; totalSteps: number };
  duration: { medianSec: number; timeoutRate: number; sub30Rate: number; durationsSec: number[] };
  heatmap: { totalRingOuts: number; maxCellShare: number; maxCell: string; topCells: Array<{ cell: string; count: number; share: number }> };
  occupancy: { perPlatform: Array<{ id: string; share: number; ticks: number }>; minShare: number; minPlatformId: string; unattributedShare: number };
  spawnSafety: { totalSpawns: number; unsafeSpawns: number; unsafeRate: number };
  recovery: { attempts: number; successes: number; rate: number | null };
  symmetry: { matches: number; decided: number; team1Wins: number; team2Wins: number; team1Share: number };
  unfinished: { mixed: number; symmetry: number };
  seats: { winsBySeat: number[]; maxShare: number; maxSeat: number };
  stuck: { incidents: number; first: StuckIncident | null };
  firstStockLoser: { matches: number; wins: number; rate: number | null };
  verdicts: GateVerdict[];
  passed: boolean;
}

const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;

/**
 * Run the full §3.3 gate over one map: mixed-skill matches (every
 * metric) plus same-skill matches (symmetry audit + seat advantage),
 * alternating seat orientation so both symmetry orientations are
 * covered where the map has them.
 */
export function runPlaytest(
  map: ArenaMap,
  opts: PlaytestOptions = {},
  gates: PlaytestGates = DEFAULT_GATES,
): PlaytestReport {
  const mixedN = opts.mixedMatches ?? 24;
  const symN = opts.symmetryMatches ?? 40;
  const seedBase = opts.seedBase ?? 7001;
  const t0 = Date.now();
  let totalSteps = 0;

  const mixed: BotMatchResult[] = [];
  for (let i = 0; i < mixedN; i++) {
    const r = runBotMatch(map, {
      seed: seedBase + i * 7919,
      mirrorSeats: i % 2 === 1,
      stocks: opts.stocks,
      timeLimitSec: opts.timeLimitSec,
    });
    totalSteps += r.steps;
    mixed.push(r);
  }
  const sym: BotMatchResult[] = [];
  for (let i = 0; i < symN; i++) {
    const r = runBotMatch(map, {
      seed: seedBase + 500000 + i * 104729,
      sameSkill: 0.5,
      mirrorSeats: i % 2 === 1,
      stocks: opts.stocks,
      timeLimitSec: opts.timeLimitSec,
    });
    totalSteps += r.steps;
    sym.push(r);
  }
  const wallMs = Date.now() - t0;
  const stepsPerSec = totalSteps / Math.max(1, wallMs) * 1000;

  const all = [...mixed, ...sym];
  const finishedMixed = mixed.filter((m) => m.finished);
  const unfinishedMixed = mixed.length - finishedMixed.length;
  const decidedSym = sym.filter((m) => m.winnerId !== null);
  const unfinishedSym = sym.length - decidedSym.length;
  const durations = finishedMixed.map((m) => m.durationSec);
  const medianSec = median(durations);
  const timeoutRate = finishedMixed.filter((m) => m.timedOut).length / Math.max(1, finishedMixed.length);
  const sub30Rate = durations.filter((d) => d < 30).length / Math.max(1, finishedMixed.length);

  const cellCounts = new Map<string, number>();
  let totalRingOuts = 0;
  for (const m of all) {
    for (const ko of m.ringOuts) {
      totalRingOuts++;
      cellCounts.set(ko.cell, (cellCounts.get(ko.cell) ?? 0) + 1);
    }
  }
  const topCells = [...cellCounts.entries()]
    .map(([cell, count]) => ({ cell, count, share: totalRingOuts > 0 ? count / totalRingOuts : 0 }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const maxCell = topCells[0] ?? { cell: '—', count: 0, share: 0 };

  const ticksByPlatform = new Map<string, number>();
  let totalGrounded = 0;
  let unattributed = 0;
  for (const m of all) {
    totalGrounded += m.totalGroundedTicks;
    unattributed += m.unattributedGroundedTicks;
    for (const [id, ticks] of Object.entries(m.occupancyTicks)) {
      ticksByPlatform.set(id, (ticksByPlatform.get(id) ?? 0) + ticks);
    }
  }
  const perPlatform = map.platforms
    .filter((p) => p.active !== false)
    .map((p) => ({
      id: p.id,
      ticks: ticksByPlatform.get(p.id) ?? 0,
      share: totalGrounded > 0 ? (ticksByPlatform.get(p.id) ?? 0) / totalGrounded : 0,
    }))
    .sort((a, b) => a.share - b.share);
  const minPlatform = perPlatform[0] ?? { id: '—', share: 0, ticks: 0 };

  const totalSpawns = all.reduce((s, m) => s + m.totalSpawns, 0);
  const unsafeSpawns = all.reduce((s, m) => s + m.unsafeSpawns, 0);
  const recoveryAttempts = all.reduce((s, m) => s + m.recoveryAttempts, 0);
  const recoverySuccesses = all.reduce((s, m) => s + m.recoverySuccesses, 0);

  const team1Wins = decidedSym.filter((m) => m.winnerTeam === 1).length;
  const team2Wins = decidedSym.filter((m) => m.winnerTeam === 2).length;
  const winsBySeat = [0, 1, 2, 3].map(
    (seat) => decidedSym.filter((m) => m.winnerSeat === seat).length,
  );
  const maxSeatWins = Math.max(...winsBySeat);
  const maxSeat = winsBySeat.indexOf(maxSeatWins);

  const stuckIncidents = all.flatMap((m) => m.stuckIncidents);
  const fslMatches = finishedMixed.filter((m) => m.firstStockLoserId !== null);
  const fslWins = fslMatches.filter((m) => m.firstStockLoserWon).length;

  const tools =
    opts.recoveryOverride === 'tools'
      ? true
      : opts.recoveryOverride === 'none'
        ? false
        : hasRecoveryTools(map);

  const report: PlaytestReport = {
    mapId: map.id,
    mapName: map.name,
    generatedAt: new Date().toISOString(),
    seedBase,
    mixedMatches: mixedN,
    symmetryMatches: symN,
    hasRecoveryTools: tools,
    simSpeed: {
      stepsPerSec: Math.round(stepsPerSec),
      realtimeFactor: +(stepsPerSec / 120).toFixed(1),
      wallMs,
      totalSteps,
    },
    duration: { medianSec: +medianSec.toFixed(1), timeoutRate: +timeoutRate.toFixed(3), sub30Rate: +sub30Rate.toFixed(3), durationsSec: durations },
    heatmap: { totalRingOuts, maxCellShare: +maxCell.share.toFixed(3), maxCell: maxCell.cell, topCells },
    occupancy: {
      perPlatform,
      minShare: +minPlatform.share.toFixed(3),
      minPlatformId: minPlatform.id,
      unattributedShare: totalGrounded + unattributed > 0 ? +(unattributed / (totalGrounded + unattributed)).toFixed(3) : 0,
    },
    spawnSafety: { totalSpawns, unsafeSpawns, unsafeRate: totalSpawns > 0 ? +(unsafeSpawns / totalSpawns).toFixed(3) : 0 },
    recovery: {
      attempts: recoveryAttempts,
      successes: recoverySuccesses,
      rate: recoveryAttempts > 0 ? +(recoverySuccesses / recoveryAttempts).toFixed(3) : null,
    },
    symmetry: {
      matches: symN,
      decided: decidedSym.length,
      team1Wins,
      team2Wins,
      team1Share: decidedSym.length > 0 ? +(team1Wins / decidedSym.length).toFixed(3) : 0,
    },
    unfinished: { mixed: unfinishedMixed, symmetry: unfinishedSym },
    seats: {
      winsBySeat,
      maxShare: decidedSym.length > 0 ? +(maxSeatWins / decidedSym.length).toFixed(3) : 0,
      maxSeat,
    },
    stuck: { incidents: stuckIncidents.length, first: stuckIncidents[0] ?? null },
    firstStockLoser: {
      matches: fslMatches.length,
      wins: fslWins,
      rate: fslMatches.length > 0 ? +(fslWins / fslMatches.length).toFixed(3) : null,
    },
    verdicts: [],
    passed: false,
  };
  report.verdicts = gatePlaytest(report, gates, opts);
  report.passed = report.verdicts.every((v) => v.status !== 'fail');
  return report;
}

/**
 * Two-seed promotion rule (Kev, chat 2026-12-07 07:00 EST \u2014 "Two seed rule"):
 * a generated candidate is promoted only if it passes the \u00a73.3 gate on
 * TWO distinct seed sets (the promotion seed bases, 7001 AND 9001). A
 * single-seed pass is not a promotion signal: round 6 showed 4 of 9
 * verdicts flip across seeds, so one seed's pass can be a knife-edge.
 * A null report (candidate invalid / harness skipped) never promotes.
 */
export const PROMOTION_SEED_BASES = [7001, 9001] as const;

export function promotedOnAllSeeds(reports: Array<PlaytestReport | null>): boolean {
  return reports.length > 0 && reports.every((r) => r !== null && r.passed);
}

/** Apply the §3.3 gates to an aggregated report. */
export function gatePlaytest(
  report: PlaytestReport,
  gates: PlaytestGates = DEFAULT_GATES,
  opts: PlaytestOptions = {},
): GateVerdict[] {
  const verdicts: GateVerdict[] = [];
  const d = report.duration;
  verdicts.push({
    metric: 'duration-median',
    status: d.medianSec >= gates.durationMedianMinSec && d.medianSec <= gates.durationMedianMaxSec ? 'pass' : 'fail',
    detail: `median match ${d.medianSec}s`,
    value: `${d.medianSec}s`,
    threshold: `${gates.durationMedianMinSec}–${gates.durationMedianMaxSec}s`,
  });
  verdicts.push({
    metric: 'duration-timeout-rate',
    status: d.timeoutRate < gates.timeoutRateMax ? 'pass' : 'fail',
    detail: `timeout rate ${pct(d.timeoutRate)}`,
    value: pct(d.timeoutRate),
    threshold: `< ${pct(gates.timeoutRateMax)}`,
  });
  verdicts.push({
    metric: 'duration-sub30-rate',
    status: d.sub30Rate < gates.sub30RateMax ? 'pass' : 'fail',
    detail: `sub-30s wipeout rate ${pct(d.sub30Rate)}`,
    value: pct(d.sub30Rate),
    threshold: `< ${pct(gates.sub30RateMax)}`,
  });

  const declared = new Set(opts.declaredHazardCells ?? []);
  const overCap = report.heatmap.topCells.filter(
    (c) => c.share > gates.heatmapMaxCellShare && !declared.has(c.cell),
  );
  verdicts.push({
    metric: 'heatmap',
    status: overCap.length === 0 ? 'pass' : 'fail',
    detail:
      overCap.length === 0
        ? `hottest cell ${report.heatmap.maxCell} at ${pct(report.heatmap.maxCellShare)} of ${report.heatmap.totalRingOuts} ring-outs`
        : `heatmap: cell ${overCap[0].cell} holds ${pct(overCap[0].share)} of ring-outs — kill funnel`,
    value: pct(report.heatmap.maxCellShare),
    threshold: `no cell > ${pct(gates.heatmapMaxCellShare)} unless declared hazard`,
  });

  verdicts.push({
    metric: 'occupancy',
    status: report.occupancy.minShare >= gates.occupancyMinShare ? 'pass' : 'fail',
    detail:
      report.occupancy.minShare >= gates.occupancyMinShare
        ? `least-used platform ${report.occupancy.minPlatformId} at ${pct(report.occupancy.minShare)} of grounded time`
        : `occupancy: ${report.occupancy.minPlatformId} ${pct(report.occupancy.minShare)} — dead geometry`,
    value: pct(report.occupancy.minShare),
    threshold: `every platform ≥ ${pct(gates.occupancyMinShare)} of grounded time`,
  });

  verdicts.push({
    metric: 'spawn-safety',
    status: report.spawnSafety.unsafeRate < gates.spawnUnsafeRateMax ? 'pass' : 'fail',
    detail: `${report.spawnSafety.unsafeSpawns} of ${report.spawnSafety.totalSpawns} spawns rang out within 2s`,
    value: pct(report.spawnSafety.unsafeRate),
    threshold: `< ${pct(gates.spawnUnsafeRateMax)}`,
  });

  if (!report.hasRecoveryTools) {
    verdicts.push({
      metric: 'recovery',
      status: 'skip',
      detail: 'map declares no recovery tools — recovery gate not applicable',
      value: 'n/a',
      threshold: `≥ ${pct(gates.recoveryRateMin)} where recovery tools exist`,
    });
  } else if (report.recovery.rate === null) {
    verdicts.push({
      metric: 'recovery',
      status: 'skip',
      detail: 'no bot was knocked below the lowest platform — no recovery incidents observed',
      value: 'n/a',
      threshold: `≥ ${pct(gates.recoveryRateMin)}`,
    });
  } else {
    verdicts.push({
      metric: 'recovery',
      status: report.recovery.rate >= gates.recoveryRateMin ? 'pass' : 'fail',
      detail: `recovery ${report.recovery.successes}/${report.recovery.attempts} (${pct(report.recovery.rate)})`,
      value: pct(report.recovery.rate),
      threshold: `≥ ${pct(gates.recoveryRateMin)}`,
    });
  }

  if (report.symmetry.decided < gates.symmetryMinMatches) {
    verdicts.push({
      metric: 'symmetry',
      status: 'skip',
      detail: `only ${report.symmetry.decided} decided same-skill matches of ${report.symmetry.matches} — need ≥ ${gates.symmetryMinMatches}`,
      value: 'n/a',
      threshold: `team win share ${pct(gates.symmetryShareMin)}–${pct(gates.symmetryShareMax)}`,
    });
  } else {
    const s = report.symmetry.team1Share;
    verdicts.push({
      metric: 'symmetry',
      status: s >= gates.symmetryShareMin && s <= gates.symmetryShareMax ? 'pass' : 'fail',
      detail: `team 1 won ${report.symmetry.team1Wins}/${report.symmetry.matches} same-skill matches (${pct(s)})`,
      value: pct(s),
      threshold: `${pct(gates.symmetryShareMin)}–${pct(gates.symmetryShareMax)}`,
    });
  }

  if (report.symmetry.decided < gates.seatMinMatches) {
    verdicts.push({
      metric: 'seat-advantage',
      status: 'skip',
      detail: `only ${report.symmetry.decided} decided same-skill matches of ${report.symmetry.matches} — need ≥ ${gates.seatMinMatches}`,
      value: 'n/a',
      threshold: `no seat > ${pct(gates.seatMaxShare)}`,
    });
  } else {
    verdicts.push({
      metric: 'seat-advantage',
      status: report.seats.maxShare <= gates.seatMaxShare ? 'pass' : 'fail',
      detail: `seat ${report.seats.maxSeat} won ${pct(report.seats.maxShare)} of same-skill matches (wins by seat: ${report.seats.winsBySeat.join('/')})`,
      value: pct(report.seats.maxShare),
      threshold: `no seat > ${pct(gates.seatMaxShare)}`,
    });
  }

  verdicts.push({
    metric: 'stuck',
    status: report.stuck.incidents <= gates.stuckMaxIncidents ? 'pass' : 'fail',
    detail:
      report.stuck.incidents === 0
        ? 'no no-progress state over 6s observed'
        : `stuck: ${report.stuck.incidents} no-progress states > 6s` +
          (report.stuck.first
            ? `, first at seat ${report.stuck.first.seat} (${report.stuck.first.x},${report.stuck.first.y}) at ${report.stuck.first.atSec}s`
            : ''),
    value: `${report.stuck.incidents}`,
    threshold: `≤ ${gates.stuckMaxIncidents} incidents`,
  });

  verdicts.push({
    metric: 'match-completion',
    status: report.unfinished.mixed === 0 ? 'pass' : 'fail',
    detail:
      report.unfinished.mixed === 0
        ? 'every mixed match ended inside the clock (hitstop headroom unused)'
        : `match-completion: ${report.unfinished.mixed} mixed match(es) never ended — the clock froze under endless hitstop`,
    value: `${report.unfinished.mixed} unfinished`,
    threshold: '0 unfinished mixed matches',
  });

  if (report.firstStockLoser.rate === null) {
    verdicts.push({
      metric: 'first-stock-loser',
      status: 'skip',
      detail: 'no match produced a first-stock loser — no data',
      value: 'n/a',
      threshold: `win rate > ${pct(gates.firstStockLoserWinRateMin)}`,
    });
  } else {
    verdicts.push({
      metric: 'first-stock-loser',
      status: report.firstStockLoser.rate > gates.firstStockLoserWinRateMin ? 'pass' : 'fail',
      detail:
        report.firstStockLoser.rate > gates.firstStockLoserWinRateMin
          ? `first player scored on won ${report.firstStockLoser.wins}/${report.firstStockLoser.matches} matches`
          : 'first-stock-loser: the first player scored on never wins — the map snowballs',
      value: pct(report.firstStockLoser.rate),
      threshold: `win rate > ${pct(gates.firstStockLoserWinRateMin)}`,
    });
  }

  return verdicts;
}

/**
 * Two-seed promotion rule (Kev's decision, 2026-12-07 07:00 EST —
 * "Two seed rule"): a generated map candidate is promoted only if it
 * passes the full §3.3 gate on TWO distinct seed sets (seedBase 7001
 * AND 9001). A single-seed pass is not a promotion signal: round 6
 * showed 4 of 9 verdicts flip across the two seeds (g3 timeout,
 * g5/g8 stuck, g7 median, g8 recovery). Single-seed gate behaviour
 * (runPlaytest / gatePlaytest) is unchanged — this only combines
 * per-seed reports into a promotion verdict. PROMOTION_SEED_BASES is
 * defined above (round 6) alongside promotedOnAllSeeds; this builds
 * the per-seed verdicts on top of it.
 */
export interface SeedPromotionVerdict {
  seedBase: number;
  passed: boolean;
  /** Metrics that failed at this seed; ['gate not run'] when no report exists. */
  failingMetrics: string[];
}

export interface TwoSeedPromotion {
  mapId: string;
  mapName: string;
  seedBases: number[];
  perSeed: SeedPromotionVerdict[];
  /** True only when the gate passes at BOTH seed bases. */
  promoted: boolean;
}

/**
 * Pure evaluation: combine per-seed gate reports into one promotion
 * verdict. A candidate passing one seed only does NOT promote, and a
 * seed with no report counts as a failure at that seed.
 */
export function evaluateTwoSeedPromotion(
  reports: PlaytestReport[],
  seedBases: readonly number[] = PROMOTION_SEED_BASES,
): TwoSeedPromotion {
  const first = reports[0];
  const perSeed: SeedPromotionVerdict[] = seedBases.map((seedBase) => {
    const report = reports.find((r) => r.seedBase === seedBase);
    if (!report) {
      return { seedBase, passed: false, failingMetrics: ['gate not run'] };
    }
    return {
      seedBase,
      passed: report.passed,
      failingMetrics: report.verdicts
        .filter((v) => v.status === 'fail')
        .map((v) => v.metric),
    };
  });
  return {
    mapId: first?.mapId ?? '—',
    mapName: first?.mapName ?? '—',
    seedBases: [...seedBases],
    perSeed,
    promoted: perSeed.every((s) => s.passed),
  };
}

/**
 * Run the full §3.3 gate at both promotion seed bases for one map and
 * report the per-seed verdicts plus the combined promoted yes/no.
 */
export function runTwoSeedPromotion(
  map: ArenaMap,
  opts: PlaytestOptions = {},
  gates: PlaytestGates = DEFAULT_GATES,
): { reports: PlaytestReport[]; promotion: TwoSeedPromotion } {
  const reports = PROMOTION_SEED_BASES.map((seedBase) =>
    runPlaytest(map, { ...opts, seedBase }, gates),
  );
  return { reports, promotion: evaluateTwoSeedPromotion(reports) };
}

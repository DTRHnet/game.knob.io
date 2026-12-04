/**
 * Network snapshot model for server-authoritative matches (plan §5).
 *
 * The server runs the one true simulation and broadcasts compact snapshots
 * at 30 Hz. A snapshot carries everything a client needs to render the
 * match and to reconcile its local prediction: player kinematics + match
 * bookkeeping fields + the dynamic parts of platforms/zones + the step
 * events accumulated since the previous snapshot (KOs, captures, …) so
 * clients can fire sound/FX deterministically. Cosmetic-only state
 * (particles, trails, squash) is deliberately NOT shipped — clients
 * regenerate it locally from the shared physics module.
 */
import type { StepEvents } from './physics';
import type { MatchState, PlayerInput, ReplayFrame } from './types';

export interface NetPlayerSnapshot {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  knobAngle: number;
  knobAngVel: number;
  stocks: number;
  alive: boolean;
  respawnTimer: number;
  isHeavy: boolean;
  grounded: boolean;
  bounceChain: number;
  knockouts: number;
  deaths: number;
  damageDealt: number;
  objectiveScore: number;
  hasFlag: boolean;
  calloutText: string | null;
  /** Last input the server applied for this player (drives client-side
   *  extrapolation of remote players between snapshots). */
  input: PlayerInput;
}

export interface NetPlatformSnapshot {
  id: string;
  x: number;
  y: number;
  hp: number;
  currentActive: boolean;
  respawnTimer: number;
}

export interface NetSnapshot {
  tick: number;
  timeElapsed: number;
  timeRemaining: number;
  survivalRadius: number;
  hazardRiseY: number;
  flagX: number;
  flagY: number;
  flagCarrierId: string | null;
  kothX: number;
  kothY: number;
  kothRadius: number;
  kothOwnerId: string | null;
  finished: boolean;
  winnerId: string | null;
  winnerName: string | null;
  winReason: string | null;
  players: NetPlayerSnapshot[];
  platforms: NetPlatformSnapshot[];
  zones: Array<{ id: string; currentActive: boolean }>;
  events: StepEvents;
}

export function emptyStepEvents(): StepEvents {
  return {
    koEvents: [],
    collisions: [],
    jumps: 0,
    bounceBoosts: 0,
    shatters: 0,
    captures: 0,
    triggersFired: 0,
    emotesFired: 0,
  };
}

export function mergeStepEvents(into: StepEvents, from: StepEvents): void {
  into.koEvents.push(...from.koEvents);
  into.collisions.push(...from.collisions);
  into.jumps += from.jumps;
  into.bounceBoosts += from.bounceBoosts;
  into.shatters += from.shatters;
  into.captures += from.captures;
  into.triggersFired += from.triggersFired;
  into.emotesFired += from.emotesFired;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export function buildSnapshot(
  state: MatchState,
  tick: number,
  events: StepEvents,
  lastInputs: Record<string, PlayerInput>
): NetSnapshot {
  return {
    tick,
    timeElapsed: r2(state.timeElapsed),
    timeRemaining: r2(state.timeRemaining),
    survivalRadius: r2(state.survivalRadius),
    hazardRiseY: r2(state.hazardRiseY),
    flagX: r2(state.flagX),
    flagY: r2(state.flagY),
    flagCarrierId: state.flagCarrierId,
    kothX: r2(state.kothX),
    kothY: r2(state.kothY),
    kothRadius: r2(state.kothRadius),
    kothOwnerId: state.kothOwnerId,
    finished: state.finished,
    winnerId: state.winnerId,
    winnerName: state.winnerName,
    winReason: state.winReason,
    players: state.players.map((p) => ({
      id: p.id,
      x: r2(p.x),
      y: r2(p.y),
      vx: r2(p.vx),
      vy: r2(p.vy),
      angle: r2(p.angle),
      knobAngle: r2(p.knobAngle),
      knobAngVel: r2(p.knobAngVel),
      stocks: p.stocks,
      alive: p.alive,
      respawnTimer: r2(p.respawnTimer),
      isHeavy: p.isHeavy,
      grounded: p.grounded,
      bounceChain: p.bounceChain,
      knockouts: p.knockouts,
      deaths: p.deaths,
      damageDealt: r2(p.damageDealt),
      objectiveScore: r2(p.objectiveScore),
      hasFlag: p.hasFlag,
      calloutText: p.calloutText,
      input: lastInputs[p.id] ?? {
        left: false,
        right: false,
        up: false,
        down: false,
        heavy: false,
        emote: false,
      },
    })),
    platforms: state.platforms.map((p) => ({
      id: p.id,
      x: r2(p.x),
      y: r2(p.y),
      hp: p.hp,
      currentActive: p.currentActive,
      respawnTimer: r2(p.respawnTimer),
    })),
    zones: state.zones.map((z) => ({ id: z.id, currentActive: z.currentActive })),
    events,
  };
}

/**
 * Sample one ReplayFrame from an authoritative state — the server-side
 * twin of the sampling the client recorder does in App.tsx, with the
 * same fields and rounding, so a server replay and a client clip are
 * interchangeable in the replay viewer (plan §7-P3). The server samples
 * its own sim, which is what makes these replays trustworthy: no client
 * was involved in producing them.
 */
export function buildReplayFrame(state: MatchState): ReplayFrame {
  return {
    time: state.timeElapsed,
    hazardLevel: state.hazardRiseY,
    survivalRadius: state.survivalRadius,
    flagX: state.flagX,
    flagY: state.flagY,
    players: state.players.map((pl) => ({
      id: pl.id,
      x: Math.round(pl.x),
      y: Math.round(pl.y),
      vx: Math.round(pl.vx),
      vy: Math.round(pl.vy),
      isHeavy: pl.isHeavy,
      alive: pl.alive,
      stocks: pl.stocks,
      angle: Number(pl.angle.toFixed(2)),
      knobAngle: Number(pl.knobAngle.toFixed(2)),
      objectiveScore: Number(pl.objectiveScore.toFixed(1)),
      hasFlag: pl.hasFlag,
      calloutText: pl.calloutText,
    })),
  };
}

/**
 * Write a snapshot's authoritative fields into a local MatchState (used by
 * clients to rebase their render/prediction state). Fields the snapshot
 * does not carry (particles, trails, timers internal to the sim) are left
 * alone — the local sim regenerates them.
 */
export function applySnapshot(state: MatchState, snap: NetSnapshot): void {
  state.timeElapsed = snap.timeElapsed;
  state.timeRemaining = snap.timeRemaining;
  state.survivalRadius = snap.survivalRadius;
  state.hazardRiseY = snap.hazardRiseY;
  state.flagX = snap.flagX;
  state.flagY = snap.flagY;
  state.flagCarrierId = snap.flagCarrierId;
  state.kothX = snap.kothX;
  state.kothY = snap.kothY;
  state.kothRadius = snap.kothRadius;
  state.kothOwnerId = snap.kothOwnerId;
  state.finished = snap.finished;
  state.winnerId = snap.winnerId;
  state.winnerName = snap.winnerName;
  state.winReason = snap.winReason;

  const byId = new Map(snap.players.map((p) => [p.id, p]));
  for (const p of state.players) {
    const s = byId.get(p.id);
    if (!s) continue;
    p.x = s.x;
    p.y = s.y;
    p.vx = s.vx;
    p.vy = s.vy;
    p.angle = s.angle;
    p.knobAngle = s.knobAngle;
    p.knobAngVel = s.knobAngVel;
    p.stocks = s.stocks;
    p.alive = s.alive;
    p.respawnTimer = s.respawnTimer;
    p.isHeavy = s.isHeavy;
    p.grounded = s.grounded;
    p.bounceChain = s.bounceChain;
    p.knockouts = s.knockouts;
    p.deaths = s.deaths;
    p.damageDealt = s.damageDealt;
    p.objectiveScore = s.objectiveScore;
    p.hasFlag = s.hasFlag;
    p.calloutText = s.calloutText;
  }

  const platById = new Map(snap.platforms.map((p) => [p.id, p]));
  for (const p of state.platforms) {
    const s = platById.get(p.id);
    if (!s) continue;
    p.x = s.x;
    p.y = s.y;
    p.hp = s.hp;
    p.currentActive = s.currentActive;
    p.respawnTimer = s.respawnTimer;
  }

  const zoneById = new Map(snap.zones.map((z) => [z.id, z]));
  for (const z of state.zones) {
    const s = zoneById.get(z.id);
    if (s) z.currentActive = s.currentActive;
  }
}

/**
 * Validate an untrusted client input payload into a plain PlayerInput.
 * Anything that is not exactly the expected shape degrades to neutral —
 * inputs are the only thing a client is trusted to say, and even those
 * are only booleans and one bounded analog value (plan §5 abuse basics).
 */
export function sanitizeInput(raw: unknown): PlayerInput {
  const o = (raw ?? {}) as Record<string, unknown>;
  const bool = (v: unknown): boolean => v === true;
  const aim =
    typeof o.aimAngle === 'number' && Number.isFinite(o.aimAngle) ? o.aimAngle : null;
  let moveX: number | undefined;
  if (typeof o.moveX === 'number' && Number.isFinite(o.moveX)) {
    moveX = Math.max(-1, Math.min(1, o.moveX));
  }
  return {
    left: bool(o.left),
    right: bool(o.right),
    up: bool(o.up),
    down: bool(o.down),
    heavy: bool(o.heavy),
    emote: bool(o.emote),
    spinLeft: bool(o.spinLeft),
    spinRight: bool(o.spinRight),
    aimAngle: aim,
    moveX,
  };
}

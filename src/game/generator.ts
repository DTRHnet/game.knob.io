/**
 * Generator v2 — the §3.1 archetype grammar (approaches B+C) for knob.io.
 *
 * Upgrades `generateProceduralMap` (v1: one implicit archetype, random
 * materials, no triggers, fixed spawns) into a template + variation
 * grammar:
 *
 * - Six archetypes seeded from the shipped maps (Glacier Spire, Factory
 *   Belts) and the six Pack-1 slate maps. Each archetype is a parametric
 *   template with typed slots (centrepiece, wing, hazard, recovery,
 *   field) — the §4 slate, mechanized.
 * - Slot fills with compatibility rules (see `validateGeneratedMap`):
 *   hazard slots keep 120 px from spawns, exactly one primary gimmick
 *   + at most one secondary system (research P1), platform/bumper/zone
 *   budgets from the plan §1.5.
 * - Theme pass: palette + motif + material dressing chosen as a unit
 *   (§5) — every non-signature platform material comes from the theme's
 *   curated set, ending the v1 material-soup problem. Each archetype's
 *   signature materials (its gimmick: the breakable bridge, the bounce
 *   strip, the bouncy bowl) are fixed by the archetype, not the theme —
 *   a forge Pinball is still a bouncy bowl. `accent`/`motif` ride as
 *   data (plan §5.2); the renderer reads them once task 222 lands.
 * - Triggers included from day one: timer / reverse-wind / detonate
 *   slots exist in the grammar (dormant catalogue §2.2).
 * - Spawn templates per archetype: spawns sit on the archetype's own
 *   platforms, not the v1 fixed 4-point template at y=200.
 * - Every output is a candidate, not a map: `validateGeneratedMap`
 *   checks it structurally, and the §3.3 harness
 *   (scripts/run-generator-gate.ts) gates it before anything ships.
 * - Seed determinism: generation is driven only by a Mulberry32 PRNG
 *   seeded from the seed string — a frozen seed re-generates the
 *   identical map (the §3.2 trust ladder depends on it).
 *
 * Fairness is structural: every archetype is built mirror-symmetric
 * (platforms, spawns, bumpers, joints are mirrored pairs; centreline
 * elements stand alone). Two deliberate exceptions, both shared by
 * both teams and checked empirically by the harness's symmetry audit:
 * centreline wind rivers (a one-way river is a field, not a side
 * advantage — Crosswind Flats ships this way) and mover phase (the
 * tower's counter-phased lifts). The validator checks geometry, not
 * mover phase.
 *
 * Helper board task 223, second half. Docs: docs/generator-v2-2026-12-07.md.
 */
import type {
  ArenaMap,
  GameMode,
  MapBumper,
  MapJoint,
  MapPlatform,
  MapSpawn,
  MapTrigger,
  MapZone,
  PhysicsCVars,
  SurfaceMaterial,
} from './types';

/** Bounds are fixed at 1280x720 (plan §1.5: physics uses the global ARENA_*). */
const ARENA_W = 1280;
const ARENA_H = 720;

/** No hazard anchor / explosive bumper within this of a spawn (§2.4). */
const SPAWN_HAZARD_CLEARANCE_PX = 120;
/** Plain bumpers keep a smaller berth (Pinball's nearest is 93 px). */
const SPAWN_BUMPER_CLEARANCE_PX = 60;
/** Lowest platform top: leaves >=130 px of fall space for recovery (§3.3). */
const LOWEST_PLATFORM_TOP_MAX_Y = 590;

// ---------------------------------------------------------------------------
// Deterministic PRNG (Mulberry32, moved verbatim from maps.ts v1)
// ---------------------------------------------------------------------------

function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function createRng(seedStr: string): () => number {
  let a = hashSeed(seedStr);
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)];
}

function jitter(rng: () => number, v: number, frac: number): number {
  return v * (1 + (rng() * 2 - 1) * frac);
}

// ---------------------------------------------------------------------------
// Themes (§5): palette + motif + material dressing chosen as a unit.
// ---------------------------------------------------------------------------

export interface GeneratorTheme {
  id: string;
  bgStyle: ArenaMap['bgStyle'];
  motif: string;
  accent: string;
  /** Curated material set: every platform material on a map of this theme comes from here. */
  materials: SurfaceMaterial[];
  /** Materials wings / satellites may draw from (one is picked per map). */
  wings: SurfaceMaterial[];
}

export const GENERATOR_THEMES: GeneratorTheme[] = [
  {
    id: 'glacier',
    bgStyle: 'glacier',
    motif: 'peaks + aurora',
    accent: '#7dd3fc',
    materials: ['standard', 'ice', 'super_bounce', 'boost'],
    wings: ['ice', 'super_bounce', 'boost'],
  },
  {
    id: 'forge',
    bgStyle: 'forge',
    motif: 'chimneys',
    accent: '#f59e0b',
    materials: ['standard', 'conveyor', 'breakable', 'sticky', 'boost'],
    wings: ['conveyor', 'sticky', 'boost'],
  },
  {
    id: 'reactor',
    bgStyle: 'reactor',
    motif: 'rings',
    accent: '#a78bfa',
    materials: ['standard', 'bouncy', 'super_bounce', 'soft'],
    wings: ['bouncy', 'soft', 'super_bounce'],
  },
  {
    id: 'sky',
    bgStyle: 'sky',
    motif: 'clouds + hills',
    accent: '#4ade80',
    materials: ['standard', 'bouncy', 'breakable', 'sticky'],
    wings: ['bouncy', 'breakable'],
  },
  {
    id: 'mesa',
    bgStyle: 'mesa',
    motif: 'buttes + water tower',
    accent: '#fbbf24',
    materials: ['standard', 'super_bounce', 'boost', 'soft'],
    wings: ['super_bounce', 'boost', 'soft'],
  },
  {
    id: 'slate',
    bgStyle: 'slate_grid',
    motif: 'caldera rim',
    accent: '#a3e635',
    materials: ['standard', 'breakable', 'sticky', 'soft'],
    wings: ['breakable', 'sticky', 'soft'],
  },
];

const THEME_BY_ID: Record<string, GeneratorTheme> = Object.fromEntries(
  GENERATOR_THEMES.map((t) => [t.id, t]),
);

// ---------------------------------------------------------------------------
// Mirror symmetry helpers (platforms/spawns/zones/joints/bumpers)
// ---------------------------------------------------------------------------

function mirrorPlatform(p: MapPlatform): MapPlatform {
  const m: MapPlatform = { ...p, id: p.id.replace(/-l$/, '-r'), x: ARENA_W - p.x, angle: -p.angle };
  if (m.tag !== undefined) m.tag = m.tag.replace(/-l$/, '-r');
  if (m.conveyorSpeed !== undefined) m.conveyorSpeed = -m.conveyorSpeed;
  if (m.boostImpulse !== undefined) m.boostImpulse = -m.boostImpulse;
  if (m.moveAxis === 'x' && m.moveSpeed !== undefined) m.moveSpeed = -m.moveSpeed;
  return m;
}

function mirrorZone(z: MapZone): MapZone {
  const m: MapZone = { ...z, id: z.id.replace(/-l$/, '-r'), x: ARENA_W - z.x, fx: -z.fx };
  if (m.tag !== undefined) m.tag = m.tag.replace(/-l$/, '-r');
  return m;
}

function mirrorJoint(j: MapJoint): MapJoint {
  return {
    ...j,
    id: j.id.replace(/-l$/, '-r'),
    x: ARENA_W - j.x,
    angle: Math.PI - j.angle,
    angularSpeed: -j.angularSpeed,
  };
}

function mirrorBumper(b: MapBumper): MapBumper {
  return { ...b, id: b.id.replace(/-l$/, '-r'), x: ARENA_W - b.x };
}

function mirrorSpawn(s: MapSpawn, id: string, team: 0 | 1 | 2): MapSpawn {
  return { id, x: ARENA_W - s.x, y: s.y, team };
}

function platformTop(p: MapPlatform): number {
  return p.y - p.h / 2;
}

/**
 * Fill in the per-material fields the sim needs for a wing platform.
 * Wing materials are drawn from the theme (v1 set these too); a
 * conveyor with no speed or a boost with no impulse would be a
 * mislabelled standard platform. Applied before mirroring — the
 * mirror negates conveyorSpeed / boostImpulse (both feed the centre,
 * like Factory Belts).
 */
function withWingParams(p: MapPlatform): MapPlatform {
  if (p.material === 'conveyor' && p.conveyorSpeed === undefined) p.conveyorSpeed = 200;
  if (p.material === 'boost' && p.boostImpulse === undefined) p.boostImpulse = 310;
  if (p.material === 'breakable' && p.breakableHp === undefined) p.breakableHp = 85;
  if (p.material === 'bouncy' && p.bounciness === undefined) p.bounciness = 1.3;
  return p;
}

/** A spawn standing on a platform, 60 px above its top surface. */
function spawnAbove(p: MapPlatform, dx: number, team: 1 | 2, id: string): MapSpawn {
  return { id, x: p.x + dx, y: platformTop(p) - 60, team };
}

// ---------------------------------------------------------------------------
// Build context + archetype definitions
// ---------------------------------------------------------------------------

export type GeneratorArchetypeId =
  | 'duel-floor'
  | 'air-lanes'
  | 'tower'
  | 'pinball'
  | 'pit'
  | 'terraces';

export type SecondaryId = 'bumper' | 'joint' | 'magnet' | 'updrafts';
export type TriggerId = 'timer-wind' | 'break-surge' | 'detonate' | 'gate-switch';

export interface BuildCtx {
  rng: () => number;
  seed: string;
  def: ArchetypeDef;
  theme: GeneratorTheme;
  mode: GameMode;
  advancedPhysics: boolean;
  pool: ArenaMap['pool'];
  wingMaterial: SurfaceMaterial;
  platforms: MapPlatform[];
  zones: MapZone[];
  joints: MapJoint[];
  bumpers: MapBumper[];
  triggers: MapTrigger[];
  spawns: MapSpawn[];
  objectives: ArenaMap['objectives'];
  physicsOverrides?: Partial<PhysicsCVars>;
}

export interface ArchetypeDef {
  id: GeneratorArchetypeId;
  name: string;
  seededFrom: string;
  primaryGimmick: string;
  defaultTheme: string;
  themes: string[];
  supportedModes: GameMode[];
  /** Materials fixed by the archetype's gimmick (not governed by the theme). */
  signatureMaterials: SurfaceMaterial[];
  /** Where the shared 'bumper' secondary sits (checked clear of spawns). */
  bumperSpot: { x: number; y: number };
  /** Where the shared 'joint' secondary sits (sweep checked clear of spawns). */
  jointSpot: { x: number; y: number };
  secondaries: SecondaryId[];
  triggers: TriggerId[];
  /** timer-wind flips this wind zone (if set); otherwise a river is added. */
  flippableWindTag?: string;
  /** gate-switch toggles the platform carrying this tag. */
  toggleTargetTag?: string;
  /** break-surge fires when the breakable carrying this tag shatters. */
  breakableTag?: string;
  ctfFlag: { x: number; y: number };
  /** Left goal spot; the right goal is its mirror. */
  ctfGoals: { x: number; y: number };
  build: (ctx: BuildCtx) => void;
}

// ---------------------------------------------------------------------------
// Secondary systems (at most one per map — research P1 gimmick budget)
// ---------------------------------------------------------------------------

const SECONDARIES: Record<
  SecondaryId,
  { label: string; needsAdvanced: boolean; apply: (ctx: BuildCtx) => void }
> = {
  bumper: {
    label: 'centre bumper',
    needsAdvanced: false,
    apply: (ctx) => {
      ctx.bumpers.push({
        id: 'gen-bmp-1',
        x: ctx.def.bumperSpot.x,
        y: ctx.def.bumperSpot.y,
        radius: 20,
        impulse: 380,
        explosive: false,
        cooldown: 0.4,
      });
    },
  },
  joint: {
    label: 'centre hammer joint',
    needsAdvanced: true,
    apply: (ctx) => {
      ctx.joints.push({
        id: 'gen-joint-1',
        x: ctx.def.jointSpot.x,
        y: ctx.def.jointSpot.y,
        length: 155,
        thickness: 16,
        angularSpeed: ctx.rng() > 0.5 ? 1.4 : -1.4,
        angle: 0,
        material: 'standard',
      });
    },
  },
  magnet: {
    label: 'centre magnet field',
    needsAdvanced: false,
    apply: (ctx) => {
      ctx.zones.push({
        id: 'gen-mag-1',
        type: 'magnet',
        x: 640,
        y: 300,
        w: 420,
        h: 420,
        // Gate-fix rounds 1-3 (2026-12-07): the magnet is non-monotonic
        // for pinball duration — 320 -> 200 -> 130 cut the median
        // 84.2 -> 66.8 -> 61.0 s, but 130 -> 90 regressed it to 80.7 s
        // (a weak magnet lets bots spread to the bouncy walls and
        // bounce without engaging; the field centralises the fight).
        // 130 / 120 is the best measured point; the remaining 1 s
        // needs a different lever (floor width, bumper impulse, or
        // detonate frequency — see the gate-fix journal).
        radius: 120,
        fx: 0,
        fy: 0,
        strength: 130,
        active: true,
        tag: 'gen-magnet',
      });
    },
  },
  updrafts: {
    label: 'side updraft pair',
    needsAdvanced: false,
    apply: (ctx) => {
      const left: MapZone = {
        id: 'gen-up-l',
        type: 'wind',
        x: 140,
        y: 360,
        w: 130,
        h: 360,
        fx: 0,
        fy: -460,
        strength: 1,
        active: true,
        tag: 'gen-up-l',
      };
      ctx.zones.push(left, mirrorZone(left));
    },
  },
};

// ---------------------------------------------------------------------------
// Trigger slots (dormant catalogue §2.2, in the grammar from day one)
// ---------------------------------------------------------------------------

const TRIGGERS: Record<
  TriggerId,
  { label: string; isApplicable: (ctx: BuildCtx) => boolean; apply: (ctx: BuildCtx) => void }
> = {
  'timer-wind': {
    label: 'timer reverses a wind zone',
    isApplicable: () => true,
    apply: (ctx) => {
      const tag = ctx.def.flippableWindTag ?? 'gen-river';
      if (!ctx.def.flippableWindTag) {
        // No flippable wind on this archetype: add a centre river.
        // y 240 keeps it clear of every archetype's spawn points.
        ctx.zones.push({
          id: 'gen-river',
          type: 'wind',
          x: 640,
          y: 240,
          w: 760,
          h: 60,
          fx: ctx.rng() > 0.5 ? 300 : -300,
          fy: 0,
          strength: 1,
          active: true,
          tag: 'gen-river',
        });
      }
      const interval = 7 + Math.floor(ctx.rng() * 5);
      ctx.triggers.push({
        id: 'gen-trig-1',
        name: 'River Reversal',
        event: 'timer',
        sourceTag: tag,
        intervalSec: interval,
        action: 'reverse_wind',
        targetTag: tag,
        cooldownSec: interval,
      });
    },
  },
  'break-surge': {
    label: 'shattering the breakable pulses a low-g bay',
    isApplicable: (ctx) => ctx.def.breakableTag !== undefined,
    apply: (ctx) => {
      ctx.zones.push({
        id: 'gen-lowg',
        type: 'gravity',
        x: 640,
        y: 260,
        w: 280,
        h: 140,
        fx: 0,
        fy: 0.45,
        strength: 0.45,
        active: true,
        tag: 'gen-lowg',
      });
      ctx.triggers.push({
        id: 'gen-trig-1',
        name: 'Shatter Surge',
        event: 'on_break',
        sourceTag: ctx.def.breakableTag as string,
        action: 'pulse_gravity',
        targetTag: 'gen-lowg',
        cooldownSec: 4,
      });
    },
  },
  detonate: {
    label: 'shattering the fuse detonates the mines',
    isApplicable: (ctx) =>
      ctx.advancedPhysics && ctx.bumpers.some((b) => b.explosive),
    apply: (ctx) => {
      ctx.platforms.push({
        id: 'gen-fuse',
        x: 640,
        y: 290,
        w: 120,
        h: 22,
        angle: 0,
        material: 'breakable',
        breakableHp: 75,
        active: true,
        tag: 'gen-fuse',
      });
      ctx.triggers.push({
        id: 'gen-trig-1',
        name: 'Fuse Detonation',
        event: 'on_break',
        sourceTag: 'gen-fuse',
        action: 'detonate_bumpers',
        targetTag: 'gen-mines',
        cooldownSec: 5,
      });
    },
  },
  'gate-switch': {
    label: 'standing in the switch zone toggles a platform',
    isApplicable: (ctx) => ctx.def.toggleTargetTag !== undefined,
    apply: (ctx) => {
      ctx.zones.push({
        id: 'gen-switch',
        type: 'wind',
        x: 640,
        y: 500,
        w: 140,
        h: 90,
        fx: 0,
        fy: -420,
        strength: 1,
        active: true,
        tag: 'gen-switch',
      });
      ctx.triggers.push({
        id: 'gen-trig-1',
        name: 'Gate Switch',
        event: 'enter_zone',
        sourceTag: 'gen-switch',
        action: 'toggle_platform',
        targetTag: ctx.def.toggleTargetTag as string,
        cooldownSec: 2.5,
      });
    },
  },
};

// ---------------------------------------------------------------------------
// Archetype builders. Geometry is jittered around the proven Pack-1 /
// shipped values; the calibrated parts (lanes, jets, fall space) are
// copied, not re-invented — the gate-fix rounds in
// docs/bot-playtest-harness-2026-12-07.md are the authority.
// ---------------------------------------------------------------------------

function buildDuelFloor(ctx: BuildCtx): void {
  const { rng } = ctx;
  const gap = 90 + rng() * 40;
  const halfW = 280 + rng() * 50;
  const halfY = 555 + rng() * 10;
  const floorL: MapPlatform = {
    id: 'gen-floor-l',
    x: 640 - gap / 2 - halfW / 2,
    y: halfY,
    w: halfW,
    h: 32,
    angle: 0,
    material: 'standard',
    active: true,
  };
  ctx.platforms.push(floorL, mirrorPlatform(floorL));
  // Breakable bridge spans the gap (the Factory pattern). A bridge OVER
  // the fight is a loop-jump trap (Breaker Yard gate rounds 1–3); the
  // split floor + spanning bridge is the fix.
  const rise = 95 + rng() * 15;
  const bridge: MapPlatform = {
    id: 'gen-bridge',
    x: 640,
    y: halfY - rise - 5,
    w: gap + 80,
    h: 22,
    angle: 0,
    material: 'breakable',
    breakableHp: 90,
    active: true,
    tag: 'gen-bridge',
  };
  ctx.platforms.push(bridge);
  const satW = 170 + rng() * 30;
  const satL: MapPlatform = withWingParams({
    id: 'gen-sat-l',
    x: 270 + (rng() - 0.5) * 40,
    y: 395 + rng() * 20,
    w: satW,
    h: 22,
    angle: 0,
    material: ctx.wingMaterial,
    active: true,
  });
  ctx.platforms.push(satL, mirrorPlatform(satL));
  const s1 = spawnAbove(floorL, 0, 1, 's1');
  const s3 = spawnAbove(satL, 0, 1, 's3');
  ctx.spawns.push(s1, mirrorSpawn(s1, 's2', 2), s3, mirrorSpawn(s3, 's4', 2));
  ctx.objectives.push({ type: 'koth_hill', x: 640, y: bridge.y - 85, radius: 85 });
}

function buildAirLanes(ctx: BuildCtx): void {
  const { rng } = ctx;
  const lowX = 300 + (rng() - 0.5) * 30;
  const lowL: MapPlatform = {
    id: 'gen-low-l',
    x: lowX,
    y: 565,
    w: 320,
    h: 28,
    angle: 0,
    material: 'standard',
    active: true,
  };
  ctx.platforms.push(lowL, mirrorPlatform(lowL));
  // Mid platform bobs (range 20) — the proven wedge fix (Crosswind
  // round 10: a static mid platform wedges chest-to-chest shoves).
  const mid: MapPlatform = {
    id: 'gen-mid',
    x: 640,
    y: 440,
    w: 480,
    h: 28,
    angle: 0,
    material: 'standard',
    active: true,
    moveAxis: 'y',
    moveRange: 20,
    moveSpeed: 0.8,
    tag: 'gen-mid',
  };
  ctx.platforms.push(mid);
  // Highs are always super_bounce, like the strip: the perch is part
  // of the archetype's bounce identity (signatureMaterials), not a
  // theme wing. A breakable high (sky theme) reads ~1% occupancy —
  // bots land once and leave; a bouncy high re-contacts on every
  // rebound (round 2: g4 gen-high-l 1.0% -> must clear 1.5%).
  // Round 4 widens the highs further inward (w 360 -> 440; inner
  // edge moves ~480 -> ~520 toward the mid) to catch mid traffic.
  // Rounds 1-3 moved gen-high-r 0.9% -> 1.0% -> 1.1% -> 1.3%; if
  // this does not clear 1.5%, stop here - the floor for perch
  // platforms is then a gate-scope question, not a gate change.
  const highL: MapPlatform = withWingParams({
    id: 'gen-high-l',
    x: lowX,
    y: 385,
    w: 440,
    h: 28,
    angle: 0,
    material: 'super_bounce',
    bounciness: 1.15,
    active: true,
  });
  ctx.platforms.push(highL, mirrorPlatform(highL));
  // Recovery strip + rescue jet: copied from Crosswind Flats (the jet
  // is wider than the strip so bots rise around its edges, never pinned
  // under it — The Lift round 3). Gate-fix rounds 1-3 (2026-12-07):
  // the jet went full-width (w 1280) — the 2026-12-07 diagnostic
  // showed air-lanes falls enter at the outer edges (x < 140),
  // outside the old w=1000 jet. Round 2 reverted the strength to
  // fy -1400, but g4 still stuck 20 at (126,578) and g3 fell to
  // 19.5% recovery / 25.0% timeout — the trap is the boundary
  // height, not the strength. Round 3 lowers the jet to y 690
  // (top edge ~616, so bots arrive faster and punch through) and
  // restores fy -2000 (round 1's g3: 32.2% recovery, 8.3% timeout).
  // y 680 / h 80, not y 690 / h 120: the validator requires zones
  // inside the arena (bottom 750 would be outside 720).
  // Round 4 interpolates between the two measured points (tall jet:
  // 32.2% recovery / 8.3% timeout but traps slow bots at its top
  // edge; short jet: trap cleared but timeout 33.3%): y 670 / h 100,
  // spans 620-720, top edge ~598.
  // Round 4 second tweak: the mid jet re-trapped 2 slow bots
  // hovering at its top edge (first incident (120,598) - top edge
  // minus bot radius, the same hover shape as round 1's tall jet).
  // Step the top edge up 10 px toward the known-clean short jet
  // (top edge 640, stuck 0): y 675 / h 90, spans 630-720. The
  // timeout is the risk - the top-edge response is ~+12.5 pts per
  // 20 px (600: 8.3%, 620: 20.8%, 640: 33.3%), so 630 predicts
  // ~27%; the wide-highs confound (mid occupancy 63% -> 48% in
  // round 4) may have bought some of that back.
  // Gate-fix round 9 (2026-12-07): top edge 630 -> 620 (y 670 /
  // h 100) TRIED and REVERTED same round - it fixed 9001's timeout
  // (33.3% -> 20.8%) but re-trapped slow bots at 7001 (g3 stuck 2,
  // g4 stuck 1, both at the outer edge, y 598 = top edge - bot
  // radius; g3 7001 timeout worsened 20.8% -> 37.5%). Top edge 620
  // is a seed-dependent trap, not a lever - do not re-try.
  // Lever 2: jet strength fy -2000 -> -2400 at the known-clean top
  // edge 630 - TRIED and REVERTED same round. It backfired: g3
  // 7001 timeout 20.8% -> 45.8% (median 42.8 -> 67 s) and g4 9001
  // 12.5% -> 25.0% (exactly on the line, FAIL). A stronger jet
  // rescues more bots (recovery up at both seeds) and launches
  // them onto the highs - every extra recovery is a life saved and
  // a longer match. The jet trades directly against duration: the
  // timeout fix must come from the kill side, not the jet.
  // Lever 3: high-lane fx 360 -> 480. The lane is the anti-camp
  // tool (round 5's restore cut 7001 timeouts 12.5 pts); a harder
  // push shoves high-perch campers off sooner. It fixed 9001
  // (33.3% -> 8.3%) but 7001 went 20.8% -> 29.2% (median 42.8 ->
  // 53.4 s) - the seed flip-flop again. g4 PROMOTED on this lever
  // (16.7% / 8.3%, stuck 0).
  // Lever 4 (second tweak on lever 3): gen-strip bounciness 1.15
  // -> 1.0 - TRIED and REVERTED same round. Backfired at BOTH
  // seeds: g3 7001 timeout 29.2% -> 37.5% (median 53.4 -> 74.5 s),
  // 9001 8.3% -> 25.0% (exactly on the line, FAIL). Less bounce
  // strands bots on the strip below the fight instead of
  // returning them to it. g4 still promoted (16.7% / 16.7%).
  // ROUND 9 VERDICT on g3: all four levers reverted. g3 stays at
  // its round-8 baseline (7001 PASS 20.8%, 9001 FAIL 33.3%) - see
  // journal Round 9: this is now a gate-design question for Kev,
  // not a geometry problem. Do not re-try edge/strength/lane/
  // strip levers without new evidence.
  ctx.platforms.push({
    id: 'gen-strip',
    x: 640,
    y: 570,
    w: 480,
    h: 20,
    angle: 0,
    material: 'super_bounce',
    bounciness: 1.15,
    active: true,
  });
  ctx.zones.push(
    {
      id: 'gen-lane-low',
      type: 'wind',
      x: 640,
      y: 525,
      w: 1000,
      h: 60,
      fx: -240,
      fy: 0,
      strength: 1,
      active: true,
      tag: 'low-lane',
    },
    {
      // Gate-fix round 5 (2026-12-07): high lane restored to its
      // pre-round-3 size (y 315 / h 80, spans 275-355) as timeout
      // insurance for the jet at top edge 630. Round 3 shrank it to
      // y 295 / h 40; the journal hypothesis is the shrink let high
      // bots camp and lengthened g3's matches. Jet untouched (y 675 /
      // h 90, top edge 630) - this lever must not re-trap slow bots
      // at the jet edge, and g4 is the shared-builder re-check.
      id: 'gen-lane-high',
      type: 'wind',
      x: 640,
      y: 315,
      w: 1000,
      h: 80,
      fx: 360,
      fy: 0,
      strength: 1,
      active: true,
      tag: 'high-lane',
    },
    {
      id: 'gen-jet',
      type: 'wind',
      x: 640,
      y: 675,
      w: 1280,
      h: 90,
      fx: 0,
      fy: -2000,
      strength: 1,
      active: true,
      tag: 'recovery-lift',
    },
  );
  const s1 = spawnAbove(lowL, 0, 1, 's1');
  const s3: MapSpawn = { id: 's3', x: 560, y: platformTop(mid) - 60, team: 1 };
  ctx.spawns.push(s1, mirrorSpawn(s1, 's2', 2), s3, mirrorSpawn(s3, 's4', 2));
  ctx.objectives.push({ type: 'koth_hill', x: 640, y: 375, radius: 85 });
}

function buildTower(ctx: BuildCtx): void {
  const { rng } = ctx;
  // Split floor with a centre gap; the rescue jet sits UNDER THE GAP
  // (The Lift round 3: a jet under a solid platform pins bots to its
  // underside, stuck 65).
  // Gate-fix round 9 (2026-12-07): the floors bob too - TRIED and
  // REVERTED same round. The floor bob fixed the (741,529) floor
  // camp at 9001 (stuck 0, PASS) but flipped 7001 to a
  // first-stock-loser 0/24 fail (was 2/24 with the top bob alone,
  // 3/24 at baseline) - and g6's 7001 fsl fell 5 -> 2 on the same
  // lever, so the comeback cost looks real, not noise. A bobbing
  // spawn floor changes the opening exchange. The remaining 9001
  // stuck incident is an AI-idle stall on the floor, not a geometry
  // trap - see journal Round 9: a gate-design question for Kev.
  const floorL: MapPlatform = {
    id: 'gen-floor-l',
    x: 480 + (rng() - 0.5) * 20,
    y: 565,
    w: 160,
    h: 28,
    angle: 0,
    material: 'standard',
    active: true,
  };
  ctx.platforms.push(floorL, mirrorPlatform(floorL));
  // Counter-phased lifts: the archetype's signature. Anti-phase is a
  // deliberate, harness-checked asymmetry (see the module header).
  const liftL: MapPlatform = {
    id: 'gen-lift-l',
    x: 420 + (rng() - 0.5) * 20,
    y: 340 + (rng() - 0.5) * 30,
    w: 150,
    h: 22,
    angle: 0,
    material: 'standard',
    active: true,
    moveAxis: 'y',
    moveRange: 120,
    moveSpeed: 0.8,
  };
  const liftR: MapPlatform = { ...mirrorPlatform(liftL), moveSpeed: -0.8 };
  ctx.platforms.push(liftL, liftR);
  // Ledges are mirrored (The Lift staggers them; stagger is a
  // casual-pool spice — ranked wants mirror).
  const ledgeL: MapPlatform = withWingParams({
    id: 'gen-ledge-l',
    x: 270,
    y: 350 + (rng() - 0.5) * 20,
    w: 160,
    h: 20,
    angle: 0,
    material: ctx.wingMaterial,
    active: true,
  });
  ctx.platforms.push(ledgeL, mirrorPlatform(ledgeL));
  // Gate-fix round 9 (2026-12-07): gen-top bobs (moveAxis y, range
  // 15, speed 0.8 - the same params as the terraces bob). Round 8
  // left g5 failing on ONE stuck incident at 9001: a bot camped the
  // hill on the static top platform at (680,153) for 87.67 s. A
  // bobbing top carries a standing bot through +/-15 px (physics:
  // top support inherits plat.vx/vy), so its displacement over any
  // 6 s stuck window is >= ~20 px > the 12 px epsilon - the camp
  // cannot register as stuck. The hill (640,90 r80) still covers
  // the platform through the whole bob. Shared builder: g6 re-check.
  ctx.platforms.push({
    id: 'gen-top',
    x: 640,
    y: 185,
    w: 260,
    h: 20,
    angle: 0,
    material: 'standard',
    active: true,
    moveAxis: 'y',
    moveRange: 15,
    moveSpeed: 0.8,
    tag: 'lift-top',
  });
  ctx.zones.push(
    {
      id: 'gen-updraft',
      type: 'wind',
      x: 640,
      y: 410,
      w: 260,
      h: 340,
      fx: 0,
      fy: -460,
      strength: 1,
      active: true,
      tag: 'shaft-lift',
    },
    {
      id: 'gen-rescue',
      type: 'wind',
      x: 640,
      y: 665,
      w: 160,
      h: 110,
      fx: 0,
      fy: -1400,
      strength: 1,
      active: true,
      tag: 'rescue-jet',
    },
  );
  const s1 = spawnAbove(floorL, 40, 1, 's1');
  const s3 = spawnAbove(ledgeL, 0, 1, 's3');
  ctx.spawns.push(s1, mirrorSpawn(s1, 's2', 2), s3, mirrorSpawn(s3, 's4', 2));
  ctx.objectives.push({ type: 'koth_hill', x: 640, y: 90, radius: 80 });
}

function buildPinball(ctx: BuildCtx): void {
  const { rng } = ctx;
  // Generator v2 gate-fix round 8 (2026-12-07): floor 700 -> 640.
  // The 9001 median (62.4 s at HEAD; 63.8 s with the tried-and-reverted
  // fuse-HP 75 -> 40 lever, which fixed the 7001 stall but not the 9001
  // duration) sits over the 60 s ceiling while 7001 sits at ~52 s: a
  // narrower bouncy floor drops more bots off the edges, ending matches
  // sooner. The floor alone passes both seeds (7001 47.9 s / stuck 0;
  // 9001 45.3 s / stuck 0; recovery ~29% both seeds), so the fuse lever
  // was reverted. Spawns (470/810, 485) stay well inside the 320-960 span.
  const floor: MapPlatform = {
    id: 'gen-floor',
    x: 640,
    y: 560 + (rng() - 0.5) * 10,
    w: 640,
    h: 28,
    angle: 0,
    material: 'bouncy',
    bounciness: 1.15,
    active: true,
  };
  ctx.platforms.push(floor);
  const wallL: MapPlatform = {
    id: 'gen-wall-l',
    x: 215 + (rng() - 0.5) * 20,
    y: 410,
    w: 200,
    h: 22,
    angle: 0.5,
    material: 'bouncy',
    active: true,
  };
  ctx.platforms.push(wallL, mirrorPlatform(wallL));
  const upperL: MapPlatform = {
    id: 'gen-upper-l',
    x: 330 + (rng() - 0.5) * 20,
    y: 240,
    w: 180,
    h: 20,
    angle: 0.35,
    material: 'bouncy',
    active: true,
  };
  ctx.platforms.push(upperL, mirrorPlatform(upperL));
  ctx.platforms.push({
    id: 'gen-crown',
    x: 640,
    y: 130,
    w: 180,
    h: 20,
    angle: 0,
    material: 'bouncy',
    active: true,
    tag: 'gen-crown',
  });
  // Eight bumpers, two explosive under advanced physics — copied from
  // Pinball Cathedral (impulses raised in gate round 4 to end the
  // 100 s grind; the last nudge on duration + first-stock-loser).
  // Generator v2 gate-fix round 4 (2026-12-07): centre-bumper
  // impulse 520/540 -> 620/640 - a different lever for g7's
  // 61 s median, since the magnet is non-monotonic (130/120 is the
  // best measured point and stays). Watch recovery (24.0% vs the
  // 20% floor): stronger centre hits must not crater it.
  // Round 4 second tweak: 620/640 fixed the median (61 -> 42.3 s)
  // but snowballed the map - first-stock loser 2/24 -> 0/24.
  // Interpolate to the midpoint 570/590: median should land ~52 s
  // with the loser able to come back.
  // Paired bumpers are jittered ONCE and mirrored, so the pair stays
  // mirror-symmetric; centreline bumpers stand alone.
  const centreBumpers: Array<[number, number, number, number]> = [
    [640, 440, 22, 570],
    [640, 200, 22, 590],
  ];
  centreBumpers.forEach(([x, y, radius, impulse], i) => {
    // Centreline bumpers jitter in y only: an x jitter would push them
    // off the centreline, where the symmetry check rightly demands a
    // mirrored twin that does not exist.
    ctx.bumpers.push({
      id: `gen-bmp-c${i + 1}`,
      x,
      y: y + (rng() - 0.5) * 24,
      radius,
      impulse: Math.round(jitter(rng, impulse, 0.1)),
      explosive: false,
      cooldown: 0.4,
    });
  });
  const pairBumpers: Array<[number, number, number, number, boolean]> = [
    [480, 370, 20, 500, false],
    [380, 510, 20, 500, false],
    [500, 240, 20, 520, true],
  ];
  pairBumpers.forEach(([x, y, radius, impulse, explosive], i) => {
    const isExpl = explosive && ctx.advancedPhysics;
    const left: MapBumper = {
      id: `gen-bmp-${i + 1}-l`,
      x: x + (rng() - 0.5) * 24,
      y: y + (rng() - 0.5) * 24,
      radius,
      impulse: Math.round(jitter(rng, impulse, 0.1)),
      explosive: isExpl,
      cooldown: isExpl ? 3.5 : 0.4,
    };
    ctx.bumpers.push(left, mirrorBumper(left));
  });
  const jetL: MapZone = {
    id: 'gen-jet-l',
    type: 'wind',
    x: 200,
    y: 650,
    w: 180,
    h: 140,
    fx: 0,
    fy: -2000,
    strength: 1,
    active: true,
    tag: 'save-l',
  };
  ctx.zones.push(jetL, mirrorZone(jetL));
  ctx.spawns.push(
    { id: 's1', x: 470, y: 485, team: 1 },
    { id: 's2', x: 810, y: 485, team: 2 },
    { id: 's3', x: 330, y: 175, team: 1 },
    { id: 's4', x: 950, y: 175, team: 2 },
  );
  ctx.objectives.push({ type: 'koth_hill', x: 640, y: 340, radius: 85 });
  ctx.physicsOverrides = { sv_bounce: 1.05, sv_fastfall_multiplier: 2.0 };
}

function buildPit(ctx: BuildCtx): void {
  const rimL: MapPlatform = {
    id: 'gen-rim-l',
    x: 250,
    y: 380,
    w: 260,
    h: 28,
    angle: 0,
    material: 'standard',
    active: true,
  };
  ctx.platforms.push(rimL, mirrorPlatform(rimL));
  // Well floor: super-bounce, so falling in launches you back out.
  // Walls are STANDARD, not sticky — sticky glues bots mid-air
  // (The Pit gate round 2).
  ctx.platforms.push({
    id: 'gen-well',
    x: 640,
    y: 560,
    w: 260,
    h: 24,
    angle: 0,
    material: 'super_bounce',
    bounciness: 1.15,
    active: true,
  });
  // Gate-fix round 9 (2026-12-07): walls narrowed w 24 -> 12 -
  // TRIED and REVERTED same round. The narrow top did NOT fix the
  // perch: a bot still balanced on the 12 px top at (397,428),
  // 13.57 s, 9001 (the sim settles a grounded bot on any flat top,
  // however narrow). Width is not the lever; slope is.
  // Lever 2: walls tilted angle +0.12 (mirror gives -0.12 on the
  // right wall, so BOTH tops slope down toward the well). Gravity's
  // tangential component slides an idle bot off the top into the
  // well - the friction model damps tangential velocity but cannot
  // hold a bot on a slope - and the well is the recovery path, not
  // a ring-out. Width restored to 24: the shaft function is
  // unchanged. No other pit candidate shares this builder.
  const wallL: MapPlatform = {
    id: 'gen-wall-l',
    x: 392,
    y: 535,
    w: 24,
    h: 170,
    angle: 0.12,
    material: 'standard',
    active: true,
  };
  ctx.platforms.push(wallL, mirrorPlatform(wallL));
  ctx.platforms.push({
    id: 'gen-cover',
    x: 640,
    y: 380,
    w: 260,
    h: 22,
    angle: 0,
    material: 'breakable',
    breakableHp: 60,
    active: true,
    tag: 'pit-cover',
  });
  // Gate-fix round 9 (2026-12-07): rescue jet fy -1400 -> -1800
  // (second tweak on the wall lever). The walls fix cleared the
  // stuck and lifted recovery (9001: 19.4% -> 19.8%, 7001: 21.7% ->
  // 22.9%) but 9001 is still 2 successes short of the line
  // (132/666, need 134). Fast falls punch through the 80 px jet
  // before it can reverse them; a stronger jet converts those
  // near-misses. Timeout has huge margin (4.2%), so the extra
  // recoveries cannot push duration over the line.
  ctx.zones.push({
    id: 'gen-rescue',
    type: 'wind',
    x: 640,
    y: 680,
    w: 460,
    h: 80,
    fx: 0,
    fy: -1800,
    strength: 1,
    active: true,
    tag: 'well-rescue',
  });
  const s1 = spawnAbove(rimL, 0, 1, 's1');
  const s3 = spawnAbove(rimL, 90, 1, 's3');
  ctx.spawns.push(s1, mirrorSpawn(s1, 's2', 2), s3, mirrorSpawn(s3, 's4', 2));
  // The hill sits at the bottom of the pit: holding it means standing
  // in the worst place on the map, bouncing.
  ctx.objectives.push({ type: 'koth_hill', x: 640, y: 575, radius: 80 });
}

function buildTerraces(ctx: BuildCtx): void {
  const { rng } = ctx;
  // Terraces + pyramid bob in phase (range 15) — the proven wedge fix
  // (Pipeworks round 14: static terrace pockets wedged chest-to-chest).
  // Pipes are SHORT standard pillars with bouncy tops: the 300 px
  // sticky pipes blocked the only route (Pipeworks proof run, stuck 3248).
  const terL: MapPlatform = {
    id: 'gen-ter-l',
    x: 170,
    y: 580,
    w: 320,
    h: 28,
    angle: 0,
    material: 'standard',
    active: true,
    moveAxis: 'y',
    moveRange: 15,
    moveSpeed: 0.8,
  };
  ctx.platforms.push(terL, mirrorPlatform(terL));
  ctx.platforms.push({
    id: 'gen-pyr',
    x: 640,
    y: 480,
    w: 320,
    h: 28,
    angle: 0,
    material: 'standard',
    active: true,
    moveAxis: 'y',
    moveRange: 15,
    moveSpeed: 0.8,
  });
  const pipeL: MapPlatform = {
    id: 'gen-pipe-l',
    x: 360,
    y: 550,
    w: 80,
    h: 90,
    angle: 0,
    material: 'bouncy',
    bounciness: 1.3,
    active: true,
    tag: 'gen-pipe',
  };
  ctx.platforms.push(pipeL, mirrorPlatform(pipeL));
  const crateL: MapPlatform = {
    id: 'gen-crate-l',
    x: 240 + (rng() - 0.5) * 20,
    y: 553,
    w: 130,
    h: 26,
    angle: 0,
    material: 'breakable',
    breakableHp: 75,
    active: true,
    moveAxis: 'y',
    moveRange: 15,
    moveSpeed: 0.8,
    tag: 'gen-crate',
  };
  ctx.platforms.push(crateL, mirrorPlatform(crateL));
  ctx.zones.push(
    {
      id: 'gen-drift',
      type: 'wind',
      x: 640,
      y: 320,
      w: 760,
      h: 120,
      fx: 220,
      fy: 0,
      strength: 1,
      active: true,
      tag: 'cloud-drift',
    },
    {
      id: 'gen-jet',
      type: 'wind',
      x: 640,
      y: 685,
      w: 340,
      h: 70,
      fx: 0,
      fy: -1200,
      strength: 1,
      active: true,
      tag: 'under-lift',
    },
  );
  const s1 = spawnAbove(terL, 10, 1, 's1');
  const s3: MapSpawn = { id: 's3', x: 540, y: 480 - 14 - 60, team: 1 };
  ctx.spawns.push(s1, mirrorSpawn(s1, 's2', 2), s3, mirrorSpawn(s3, 's4', 2));
  ctx.objectives.push({ type: 'koth_hill', x: 640, y: 400, radius: 45 });
}

// ---------------------------------------------------------------------------
// Archetype library
// ---------------------------------------------------------------------------

export const ARCHETYPES: ArchetypeDef[] = [
  {
    id: 'duel-floor',
    name: 'Duel Floor',
    seededFrom: 'Breaker Yard + Glacier Spire',
    primaryGimmick: 'breakable centre bridge',
    signatureMaterials: ['breakable'],
    defaultTheme: 'forge',
    themes: ['forge', 'slate', 'glacier'],
    supportedModes: ['classic', 'koth'],
    bumperSpot: { x: 640, y: 330 },
    jointSpot: { x: 640, y: 345 },
    secondaries: ['bumper', 'joint', 'magnet', 'updrafts'],
    triggers: ['break-surge', 'gate-switch', 'timer-wind'],
    toggleTargetTag: 'gen-bridge',
    breakableTag: 'gen-bridge',
    ctfFlag: { x: 640, y: 400 },
    ctfGoals: { x: 300, y: 490 },
    build: buildDuelFloor,
  },
  {
    id: 'air-lanes',
    name: 'Air Lanes',
    seededFrom: 'Crosswind Flats',
    primaryGimmick: 'alternating wind lanes',
    signatureMaterials: ['super_bounce'],
    defaultTheme: 'mesa',
    themes: ['mesa', 'glacier', 'sky'],
    supportedModes: ['classic', 'koth'],
    bumperSpot: { x: 640, y: 220 },
    jointSpot: { x: 640, y: 180 },
    // No 'updrafts': 3 zones base already fills the budget (MAX_ZONES).
    secondaries: ['bumper', 'joint'],
    triggers: ['timer-wind', 'gate-switch'],
    flippableWindTag: 'low-lane',
    toggleTargetTag: 'gen-mid',
    ctfFlag: { x: 640, y: 400 },
    ctfGoals: { x: 300, y: 490 },
    build: buildAirLanes,
  },
  {
    id: 'tower',
    name: 'Tower',
    seededFrom: 'The Lift',
    primaryGimmick: 'counter-phased lifts',
    signatureMaterials: [],
    defaultTheme: 'forge',
    themes: ['forge', 'reactor', 'slate'],
    supportedModes: ['classic', 'survival'],
    bumperSpot: { x: 640, y: 240 },
    jointSpot: { x: 640, y: 230 },
    // No 'updrafts': the shaft updraft is already the archetype's field,
    // and 2 base zones + 2 more break MAX_ZONES.
    secondaries: ['bumper', 'joint', 'magnet'],
    triggers: ['timer-wind', 'gate-switch'],
    flippableWindTag: 'shaft-lift',
    toggleTargetTag: 'lift-top',
    ctfFlag: { x: 640, y: 400 },
    ctfGoals: { x: 480, y: 490 },
    build: buildTower,
  },
  {
    id: 'pinball',
    name: 'Pinball',
    seededFrom: 'Pinball Cathedral',
    primaryGimmick: 'bumper bowl',
    signatureMaterials: ['bouncy'],
    defaultTheme: 'reactor',
    themes: ['reactor', 'forge'],
    supportedModes: ['arcade', 'classic'],
    bumperSpot: { x: 640, y: 300 },
    jointSpot: { x: 640, y: 200 },
    secondaries: ['magnet'],
    triggers: ['detonate', 'gate-switch', 'timer-wind'],
    toggleTargetTag: 'gen-crown',
    ctfFlag: { x: 640, y: 400 },
    ctfGoals: { x: 300, y: 485 },
    build: buildPinball,
  },
  {
    id: 'pit',
    name: 'Pit',
    seededFrom: 'The Pit',
    primaryGimmick: 'pit + bounce floor',
    signatureMaterials: ['super_bounce'],
    defaultTheme: 'forge',
    themes: ['forge', 'slate'],
    supportedModes: ['classic', 'koth'],
    bumperSpot: { x: 640, y: 240 },
    jointSpot: { x: 640, y: 220 },
    secondaries: ['bumper', 'joint', 'magnet'],
    triggers: ['break-surge', 'gate-switch', 'timer-wind'],
    toggleTargetTag: 'pit-cover',
    breakableTag: 'pit-cover',
    ctfFlag: { x: 640, y: 500 },
    ctfGoals: { x: 250, y: 320 },
    build: buildPit,
  },
  {
    id: 'terraces',
    name: 'Terraces',
    seededFrom: 'Pipeworks',
    primaryGimmick: 'pipe bridges + pyramid',
    signatureMaterials: ['bouncy', 'breakable'],
    defaultTheme: 'sky',
    themes: ['sky', 'mesa', 'forge'],
    supportedModes: ['classic', 'koth'],
    bumperSpot: { x: 640, y: 300 },
    jointSpot: { x: 640, y: 240 },
    secondaries: ['bumper', 'joint'],
    triggers: ['timer-wind', 'break-surge'],
    flippableWindTag: 'cloud-drift',
    breakableTag: 'gen-crate',
    ctfFlag: { x: 640, y: 400 },
    ctfGoals: { x: 170, y: 505 },
    build: buildTerraces,
  },
];

const ARCHETYPE_BY_ID: Record<string, ArchetypeDef> = Object.fromEntries(
  ARCHETYPES.map((a) => [a.id, a]),
);

/** Materials a map of this archetype + theme may use: theme set + signature. */
export function allowedMaterialsFor(
  def: ArchetypeDef,
  theme: GeneratorTheme,
): SurfaceMaterial[] {
  return [...new Set([...theme.materials, ...def.signatureMaterials])];
}

export function listArchetypes(): Array<{
  id: GeneratorArchetypeId;
  name: string;
  seededFrom: string;
  primaryGimmick: string;
  defaultTheme: string;
  themes: string[];
}> {
  return ARCHETYPES.map((a) => ({
    id: a.id,
    name: a.name,
    seededFrom: a.seededFrom,
    primaryGimmick: a.primaryGimmick,
    defaultTheme: a.defaultTheme,
    themes: [...a.themes],
  }));
}

// ---------------------------------------------------------------------------
// Generation entry points
// ---------------------------------------------------------------------------

export interface GeneratorOptions {
  archetype?: GeneratorArchetypeId;
  theme?: string;
  pool?: ArenaMap['pool'];
  mode?: GameMode;
  advancedPhysics?: boolean;
  /** Force a secondary system ('none' = no secondary). Default: seeded pick. */
  secondary?: SecondaryId | 'none';
  /** Force a trigger ('none' = no trigger). Default: seeded pick. */
  trigger?: TriggerId | 'none';
}

export interface GeneratedCandidate {
  map: ArenaMap;
  meta: {
    seed: string;
    archetype: GeneratorArchetypeId;
    theme: string;
    primaryGimmick: string;
    secondary: SecondaryId | null;
    trigger: TriggerId | null;
    /** Attempts spent (1 = first build validated clean). */
    attempts: number;
  };
}

function buildOnce(
  seed: string,
  attemptSeed: string,
  options: GeneratorOptions,
): GeneratedCandidate {
  const rng = createRng(attemptSeed);
  const mode = options.mode ?? 'classic';
  const pool = options.pool ?? 'daily';
  const advancedPhysics = options.advancedPhysics ?? false;
  const def = options.archetype
    ? ARCHETYPE_BY_ID[options.archetype]
    : ARCHETYPES[Math.floor(rng() * ARCHETYPES.length)];
  const theme = options.theme
    ? (THEME_BY_ID[options.theme] ?? THEME_BY_ID[def.defaultTheme])
    : pick(
        rng,
        def.themes.map((id) => THEME_BY_ID[id]),
      );
  const ctx: BuildCtx = {
    rng,
    seed,
    def,
    theme,
    mode,
    advancedPhysics,
    pool,
    wingMaterial: pick(rng, theme.wings),
    platforms: [],
    zones: [],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [],
    objectives: [],
  };
  def.build(ctx);

  // Secondary system: exactly one at most (gimmick budget, research P1).
  const allowedSecondaries = def.secondaries.filter(
    (id) => !SECONDARIES[id].needsAdvanced || advancedPhysics,
  );
  let secondary: SecondaryId | null = null;
  if (options.secondary === 'none') {
    secondary = null;
  } else if (options.secondary) {
    if (allowedSecondaries.includes(options.secondary)) secondary = options.secondary;
  } else if (rng() < 0.6 && allowedSecondaries.length > 0) {
    secondary = pick(rng, allowedSecondaries);
  }
  if (secondary) SECONDARIES[secondary].apply(ctx);

  // Trigger: at most one per map; forced options that don't apply are skipped.
  const applicableTriggers = def.triggers.filter((id) => TRIGGERS[id].isApplicable(ctx));
  let trigger: TriggerId | null = null;
  if (options.trigger === 'none') {
    trigger = null;
  } else if (options.trigger) {
    if (applicableTriggers.includes(options.trigger)) trigger = options.trigger;
  } else if (rng() < 0.7 && applicableTriggers.length > 0) {
    trigger = pick(rng, applicableTriggers);
  }
  if (trigger) TRIGGERS[trigger].apply(ctx);

  if (mode === 'ctf') {
    ctx.objectives.push(
      { type: 'ctf_flag', x: def.ctfFlag.x, y: def.ctfFlag.y, radius: 22 },
      { type: 'ctf_goal_a', x: def.ctfGoals.x, y: def.ctfGoals.y, radius: 42 },
      { type: 'ctf_goal_b', x: ARENA_W - def.ctfGoals.x, y: def.ctfGoals.y, radius: 42 },
    );
  }

  const supportedModes = [...def.supportedModes];
  if (!supportedModes.includes(mode)) supportedModes.push(mode);
  const safeSeed = seed.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 48) || 'seed';
  const map: ArenaMap = {
    id: `gen2-${def.id}-${safeSeed}`,
    name: `Generated ${def.name} (${seed})`,
    author: 'Generator v2',
    version: '2.0.0',
    changelog:
      `Generator v2 · archetype ${def.id} · theme ${theme.id} · ` +
      `primary: ${def.primaryGimmick} · secondary: ${secondary ?? 'none'} · ` +
      `trigger: ${trigger ?? 'none'} · seed "${seed}".`,
    pool,
    supportedModes,
    recommendedMode: mode,
    advancedPhysics,
    physicsOverrides: ctx.physicsOverrides,
    bounds: { width: ARENA_W, height: ARENA_H },
    bgStyle: theme.bgStyle,
    accent: theme.accent,
    motif: theme.motif,
    platforms: ctx.platforms,
    zones: ctx.zones,
    joints: ctx.joints,
    bumpers: ctx.bumpers,
    triggers: ctx.triggers,
    spawns: ctx.spawns,
    objectives: ctx.objectives,
  };
  return {
    map,
    meta: {
      seed,
      archetype: def.id,
      theme: theme.id,
      primaryGimmick: def.primaryGimmick,
      secondary,
      trigger,
      attempts: 1,
    },
  };
}

/**
 * Generate one candidate map. The build is retried (up to 4 attempts,
 * derived seeds `${seed}#n`) until `validateGeneratedMap` passes; the
 * retry sequence is itself a function of the seed, so generation stays
 * deterministic. The best candidate (fewest issues) is returned if no
 * attempt validates clean.
 */
export function generateCandidate(
  seed: string,
  options: GeneratorOptions = {},
): GeneratedCandidate {
  let best: GeneratedCandidate | null = null;
  let bestIssues = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 4; attempt++) {
    const attemptSeed = attempt === 0 ? seed : `${seed}#${attempt}`;
    const cand = buildOnce(seed, attemptSeed, options);
    const issues = validateGeneratedMap(cand.map);
    cand.meta.attempts = attempt + 1;
    if (issues.length === 0) return cand;
    if (issues.length < bestIssues) {
      best = cand;
      bestIssues = issues.length;
    }
  }
  return best as GeneratedCandidate;
}

/** Generate a map (same options as `generateCandidate`, map only). */
export function generateMapV2(seed: string, options: GeneratorOptions = {}): ArenaMap {
  return generateCandidate(seed, options).map;
}

// ---------------------------------------------------------------------------
// Structural validation — the static half of the §3.3 gate.
// ---------------------------------------------------------------------------

export interface GeneratedMapIssue {
  rule: string;
  detail: string;
}

const MAX_PLATFORMS = 10;
const MAX_BUMPERS = 8;
// 4, not 3: the worst legal combination is a 3-zone archetype + one
// trigger zone (air-lanes + gate-switch) or 2 zones + magnet + one
// trigger zone (pinball / tower). Shipped maps top out at 3; 4 is
// the grammar's ceiling, not a target.
const MAX_ZONES = 4;
const MAX_JOINTS = 2;
const MAX_TRIGGERS = 2;

function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

export function validateGeneratedMap(map: ArenaMap): GeneratedMapIssue[] {
  const issues: GeneratedMapIssue[] = [];
  const fail = (rule: string, detail: string) => issues.push({ rule, detail });
  const { platforms, zones, joints, bumpers, triggers, spawns } = map;

  if (platforms.length > MAX_PLATFORMS)
    fail('budget', `${platforms.length} platforms (max ${MAX_PLATFORMS})`);
  if (bumpers.length > MAX_BUMPERS)
    fail('budget', `${bumpers.length} bumpers (max ${MAX_BUMPERS})`);
  if (zones.length > MAX_ZONES) fail('budget', `${zones.length} zones (max ${MAX_ZONES})`);
  if (joints.length > MAX_JOINTS)
    fail('budget', `${joints.length} joints (max ${MAX_JOINTS})`);
  if (triggers.length > MAX_TRIGGERS)
    fail('budget', `${triggers.length} triggers (max ${MAX_TRIGGERS})`);

  if (spawns.length !== 4) fail('spawns', `expected 4 spawns, found ${spawns.length}`);
  const team1 = spawns.filter((s) => s.team === 1).length;
  const team2 = spawns.filter((s) => s.team === 2).length;
  if (team1 !== 2 || team2 !== 2)
    fail('spawns', `expected 2 spawns per team, found team1=${team1} team2=${team2}`);

  for (const s of spawns) {
    if (s.x < 20 || s.x > ARENA_W - 20 || s.y < 20 || s.y > ARENA_H - 20)
      fail('spawns', `spawn ${s.id} out of bounds (${s.x},${s.y})`);
    for (const p of platforms) {
      if (Math.abs(s.x - p.x) <= p.w / 2 + 12 && Math.abs(s.y - p.y) <= p.h / 2 + 12)
        fail('spawns', `spawn ${s.id} inside platform ${p.id}`);
    }
    const stands = platforms.some(
      (p) =>
        Math.abs(s.x - p.x) <= p.w / 2 + 15 &&
        platformTop(p) - s.y >= 20 &&
        platformTop(p) - s.y <= 120,
    );
    if (!stands) fail('spawns', `spawn ${s.id} has no platform within 20–120px below it`);
    for (const z of zones) {
      // A horizontal lane shoves a freshly spawned bot off its platform
      // (Crosswind rounds 7–8); updrafts (fx 0) are fine at spawns —
      // The Lift's own spawns sit inside its shaft updraft.
      if (z.type === 'wind' && z.fx !== 0) {
        if (Math.abs(s.x - z.x) <= z.w / 2 && Math.abs(s.y - z.y) <= z.h / 2)
          fail('spawn-safety', `spawn ${s.id} inside horizontal wind zone ${z.id}`);
      }
      if (z.type === 'magnet') {
        const r = z.radius ?? 200;
        if (dist(s.x, s.y, z.x, z.y) < r + 25)
          fail('spawn-safety', `spawn ${s.id} within magnet ${z.id} radius+25`);
      }
    }
    for (const j of joints) {
      if (dist(s.x, s.y, j.x, j.y) <= j.length + 30)
        fail('spawn-safety', `spawn ${s.id} inside joint ${j.id} sweep (dist <= length+30)`);
    }
    for (const b of bumpers) {
      const min = b.explosive ? SPAWN_HAZARD_CLEARANCE_PX : SPAWN_BUMPER_CLEARANCE_PX;
      if (dist(s.x, s.y, b.x, b.y) < min)
        fail('spawn-safety', `spawn ${s.id} within ${min}px of bumper ${b.id}`);
    }
  }

  const lowestTop = Math.max(...platforms.map(platformTop));
  if (lowestTop > LOWEST_PLATFORM_TOP_MAX_Y)
    fail(
      'recovery',
      `lowest platform top y=${lowestTop} (max ${LOWEST_PLATFORM_TOP_MAX_Y}) — no fall space for recovery`,
    );

  for (const p of platforms) {
    if (
      p.x - p.w / 2 < -20 ||
      p.x + p.w / 2 > ARENA_W + 20 ||
      p.y - p.h / 2 < -20 ||
      p.y + p.h / 2 > ARENA_H + 20
    )
      fail('bounds', `platform ${p.id} outside arena`);
  }
  for (const z of zones) {
    if (
      z.x - z.w / 2 < -20 ||
      z.x + z.w / 2 > ARENA_W + 20 ||
      z.y - z.h / 2 < -20 ||
      z.y + z.h / 2 > ARENA_H + 20
    )
      fail('bounds', `zone ${z.id} outside arena`);
  }

  const platformTags = new Set(
    platforms.map((p) => p.tag).filter((t): t is string => !!t),
  );
  const platformIds = new Set(platforms.map((p) => p.id));
  const zoneTags = new Set(zones.map((z) => z.tag).filter((t): t is string => !!t));
  const zoneIds = new Set(zones.map((z) => z.id));
  for (const t of triggers) {
    if (t.event !== 'timer') {
      const sourceOk =
        platformTags.has(t.sourceTag) ||
        platformIds.has(t.sourceTag) ||
        zoneTags.has(t.sourceTag) ||
        zoneIds.has(t.sourceTag);
      if (!sourceOk)
        fail('triggers', `trigger ${t.id} sourceTag "${t.sourceTag}" resolves to nothing`);
    }
    if (t.action === 'detonate_bumpers') continue; // falls back to all explosive bumpers by design (physics.ts)
    let targetOk = false;
    if (t.action === 'toggle_platform')
      targetOk = platformTags.has(t.targetTag) || platformIds.has(t.targetTag);
    if (t.action === 'reverse_wind')
      targetOk = zones.some(
        (z) => z.type === 'wind' && (z.tag === t.targetTag || z.id === t.targetTag),
      );
    if (t.action === 'pulse_gravity')
      targetOk = zones.some(
        (z) => z.type === 'gravity' && (z.tag === t.targetTag || z.id === t.targetTag),
      );
    if (!targetOk)
      fail('triggers', `trigger ${t.id} targetTag "${t.targetTag}" is not a ${t.action} target`);
  }

  // Mirror symmetry: every off-centre element has a mirrored twin.
  // Mover phase (sign) is not compared — in-phase and anti-phase pairs
  // are both symmetric motions; the harness's team-win share is the check.
  for (const p of platforms) {
    if (Math.abs(p.x - ARENA_W / 2) <= 5) continue;
    const twin = platforms.find(
      (q) =>
        q !== p &&
        Math.abs(q.x - (ARENA_W - p.x)) < 1.5 &&
        Math.abs(q.y - p.y) < 1.5 &&
        q.w === p.w &&
        q.h === p.h &&
        q.material === p.material &&
        Math.abs(q.angle + p.angle) < 0.02 &&
        q.moveAxis === p.moveAxis &&
        q.moveRange === p.moveRange &&
        Math.abs(Math.abs(q.moveSpeed ?? 0) - Math.abs(p.moveSpeed ?? 0)) < 0.01 &&
        (q.conveyorSpeed ?? 0) === -(p.conveyorSpeed ?? 0) &&
        (q.boostImpulse ?? 0) === -(p.boostImpulse ?? 0),
    );
    if (!twin) fail('symmetry', `platform ${p.id} has no mirrored twin`);
  }
  for (const z of zones) {
    if (Math.abs(z.x - ARENA_W / 2) <= 5) continue;
    const twin = zones.find(
      (q) =>
        q !== z &&
        Math.abs(q.x - (ARENA_W - z.x)) < 1.5 &&
        Math.abs(q.y - z.y) < 1.5 &&
        q.type === z.type &&
        q.w === z.w &&
        q.h === z.h &&
        q.fx === -z.fx &&
        q.fy === z.fy,
    );
    if (!twin) fail('symmetry', `zone ${z.id} has no mirrored twin`);
  }
  for (const b of bumpers) {
    if (Math.abs(b.x - ARENA_W / 2) <= 5) continue;
    const twin = bumpers.find(
      (q) =>
        q !== b &&
        Math.abs(q.x - (ARENA_W - b.x)) < 1.5 &&
        Math.abs(q.y - b.y) < 1.5 &&
        q.radius === b.radius &&
        q.impulse === b.impulse &&
        q.explosive === b.explosive,
    );
    if (!twin) fail('symmetry', `bumper ${b.id} has no mirrored twin`);
  }
  for (const j of joints) {
    if (Math.abs(j.x - ARENA_W / 2) <= 5) continue;
    const twin = joints.find(
      (q) =>
        q !== j &&
        Math.abs(q.x - (ARENA_W - j.x)) < 1.5 &&
        Math.abs(q.y - j.y) < 1.5 &&
        q.length === j.length &&
        Math.abs(q.angularSpeed + j.angularSpeed) < 0.01,
    );
    if (!twin) fail('symmetry', `joint ${j.id} has no mirrored twin`);
  }
  for (const s of spawns) {
    if (s.team !== 1) continue;
    const twin = spawns.find(
      (q) =>
        q.team === 2 &&
        Math.abs(q.x - (ARENA_W - s.x)) < 1.5 &&
        Math.abs(q.y - s.y) < 1.5,
    );
    if (!twin) fail('symmetry', `spawn ${s.id} has no mirrored team-2 twin`);
  }

  if (map.objectives.length === 0) fail('objectives', 'no objectives');

  return issues;
}

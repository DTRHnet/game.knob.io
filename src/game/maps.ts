import { ArenaMap, GameMode } from './types';
import { generateMapV2 } from './generator';

export const ARENA_WIDTH = 1280;
export const ARENA_HEIGHT = 720;

export const BUILTIN_MAPS: ArenaMap[] = [
  {
    id: 'glacier-spire',
    name: 'Glacier Spire',
    author: 'KnobCore',
    version: '1.2.0',
    changelog: 'Added side updraft wind columns and central bouncy recovery core.',
    pool: 'ranked',
    supportedModes: ['classic', 'koth', 'arcade'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    physicsOverrides: {
      sv_gravity: 480,
      sv_bounce: 0.68,
      sv_fastfall_multiplier: 1.9,
    },
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'glacier',
    platforms: [
      { id: 'gs-main', x: 640, y: 540, w: 540, h: 34, angle: 0, material: 'ice', friction: 0.02, active: true, tag: 'center' },
      { id: 'gs-bounce', x: 640, y: 468, w: 110, h: 20, angle: 0, material: 'super_bounce', bounciness: 1.15, active: true, tag: 'spring' },
      { id: 'gs-left', x: 280, y: 410, w: 210, h: 24, angle: -0.14, material: 'boost', boostImpulse: 310, active: true },
      { id: 'gs-right', x: 1000, y: 410, w: 210, h: 24, angle: 0.14, material: 'boost', boostImpulse: -310, active: true },
      { id: 'gs-top', x: 640, y: 245, w: 260, h: 22, angle: 0, material: 'ice', active: true, moveAxis: 'x', moveRange: 85, moveSpeed: 0.75 },
    ],
    zones: [
      { id: 'gs-wind-l', type: 'wind', x: 140, y: 360, w: 130, h: 360, fx: 0, fy: -460, strength: 1, active: true, tag: 'updraft-l' },
      { id: 'gs-wind-r', type: 'wind', x: 1140, y: 360, w: 130, h: 360, fx: 0, fy: -460, strength: 1, active: true, tag: 'updraft-r' },
    ],
    joints: [],
    bumpers: [
      { id: 'gs-bmp-1', x: 640, y: 345, radius: 22, impulse: 360, explosive: false, cooldown: 0.45 },
    ],
    triggers: [],
    spawns: [
      { id: 's1', x: 470, y: 470, team: 1 },
      { id: 's2', x: 810, y: 470, team: 2 },
      { id: 's3', x: 280, y: 330, team: 1 },
      { id: 's4', x: 1000, y: 330, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 200, radius: 90 },
    ],
  },
  {
    id: 'factory-belts',
    name: 'Factory Belts',
    author: 'KnobCore',
    version: '1.1.0',
    changelog: 'Added breakable upper bridge and sticky safety pillars.',
    pool: 'ranked',
    supportedModes: ['classic', 'ctf', 'koth', 'arcade'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'forge',
    platforms: [
      { id: 'fb-belt-l', x: 370, y: 515, w: 280, h: 28, angle: 0, material: 'conveyor', conveyorSpeed: 230, active: true },
      { id: 'fb-belt-r', x: 910, y: 515, w: 280, h: 28, angle: 0, material: 'conveyor', conveyorSpeed: -230, active: true },
      { id: 'fb-bridge', x: 640, y: 420, w: 220, h: 22, angle: 0, material: 'breakable', breakableHp: 90, active: true, tag: 'mid-bridge' },
      { id: 'fb-wall-l', x: 210, y: 330, w: 26, h: 170, angle: 0, material: 'sticky', active: true },
      { id: 'fb-wall-r', x: 1070, y: 330, w: 26, h: 170, angle: 0, material: 'sticky', active: true },
      { id: 'fb-upper', x: 640, y: 245, w: 340, h: 24, angle: 0, material: 'standard', active: true },
    ],
    zones: [
      { id: 'fb-grav', type: 'gravity', x: 640, y: 260, w: 280, h: 140, fx: 0, fy: 0.45, strength: 0.45, active: true, tag: 'low-g-bay' },
    ],
    joints: [],
    bumpers: [],
    triggers: [
      {
        id: 'fb-trig-1',
        name: 'Bridge Shatter Surge',
        event: 'on_break',
        sourceTag: 'mid-bridge',
        action: 'pulse_gravity',
        targetTag: 'low-g-bay',
        cooldownSec: 4,
      },
    ],
    spawns: [
      { id: 's1', x: 320, y: 450, team: 1 },
      { id: 's2', x: 960, y: 450, team: 2 },
      { id: 's3', x: 560, y: 185, team: 1 },
      { id: 's4', x: 720, y: 185, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 195, radius: 85 },
      { type: 'ctf_flag', x: 640, y: 375, radius: 22 },
      { type: 'ctf_goal_a', x: 280, y: 470, radius: 42 },
      { type: 'ctf_goal_b', x: 1000, y: 470, radius: 42 },
    ],
  },
  {
    id: 'magnet-orbit',
    name: 'Magnet Orbit',
    author: 'KnobCore',
    version: '1.0.4',
    changelog: 'Balanced radial magnet pull and added soft trampoline spans.',
    pool: 'ranked',
    supportedModes: ['classic', 'koth', 'arcade'],
    recommendedMode: 'koth',
    advancedPhysics: false,
    physicsOverrides: {
      sv_gravity: 240,
      sv_jump_impulse: 265,
      sv_bounce: 0.62,
      sv_air_control: 0.72,
    },
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'reactor',
    platforms: [
      { id: 'mo-soft-l', x: 370, y: 500, w: 230, h: 24, angle: 0.08, material: 'soft', active: true },
      { id: 'mo-soft-r', x: 910, y: 500, w: 230, h: 24, angle: -0.08, material: 'soft', active: true },
      { id: 'mo-core-plat', x: 640, y: 575, w: 220, h: 26, angle: 0, material: 'bouncy', bounciness: 1.18, active: true },
      { id: 'mo-sky-l', x: 340, y: 265, w: 180, h: 22, angle: 0, material: 'standard', active: true },
      { id: 'mo-sky-r', x: 940, y: 265, w: 180, h: 22, angle: 0, material: 'standard', active: true },
      { id: 'mo-crown', x: 640, y: 185, w: 190, h: 20, angle: 0, material: 'ice', active: true },
    ],
    zones: [
      { id: 'mo-mag', type: 'magnet', x: 640, y: 360, w: 420, h: 420, radius: 215, fx: 0, fy: 0, strength: 320, active: true, tag: 'core-magnet' },
    ],
    joints: [],
    bumpers: [
      { id: 'mo-b1', x: 640, y: 360, radius: 26, impulse: 380, explosive: false, cooldown: 0.35 },
    ],
    triggers: [],
    spawns: [
      { id: 's1', x: 340, y: 210, team: 1 },
      { id: 's2', x: 940, y: 210, team: 2 },
      { id: 's3', x: 370, y: 440, team: 1 },
      { id: 's4', x: 910, y: 440, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 360, radius: 95 },
    ],
  },
  {
    id: 'pendulum-forge',
    name: 'Pendulum Forge',
    author: 'KnobCore',
    version: '2.0.0',
    changelog: 'Motorized twin hammer joints, chain-reaction bumper mines, and scripted gate.',
    pool: 'casual',
    supportedModes: ['classic', 'arcade', 'koth'],
    recommendedMode: 'arcade',
    advancedPhysics: true,
    physicsOverrides: {
      sv_gravity: 660,
      sv_jump_impulse: 410,
      sv_bounce: 0.65,
      sv_fastfall_multiplier: 2.1,
      sv_max_speed: 580,
    },
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'forge',
    platforms: [
      { id: 'pf-floor', x: 640, y: 560, w: 660, h: 32, angle: 0, material: 'standard', active: true },
      { id: 'pf-gate', x: 640, y: 365, w: 240, h: 22, angle: 0, material: 'bouncy', active: true, tag: 'forge-gate' },
      { id: 'pf-l', x: 250, y: 390, w: 180, h: 24, angle: 0, material: 'conveyor', conveyorSpeed: 190, active: true },
      { id: 'pf-r', x: 1030, y: 390, w: 180, h: 24, angle: 0, material: 'conveyor', conveyorSpeed: -190, active: true },
      { id: 'pf-brk-1', x: 430, y: 250, w: 150, h: 22, angle: 0, material: 'breakable', breakableHp: 75, active: true },
      { id: 'pf-brk-2', x: 850, y: 250, w: 150, h: 22, angle: 0, material: 'breakable', breakableHp: 75, active: true },
    ],
    zones: [
      { id: 'pf-switch', type: 'wind', x: 640, y: 500, w: 140, h: 90, fx: 0, fy: -420, strength: 1, active: true, tag: 'gate-switch' },
    ],
    joints: [
      { id: 'pf-j1', x: 460, y: 390, length: 145, thickness: 18, angularSpeed: 1.55, angle: 0, material: 'standard' },
      { id: 'pf-j2', x: 820, y: 390, length: 145, thickness: 18, angularSpeed: -1.55, angle: Math.PI / 2, material: 'standard' },
    ],
    bumpers: [
      { id: 'pf-mine-1', x: 640, y: 230, radius: 22, impulse: 440, explosive: true, cooldown: 3.5 },
      { id: 'pf-mine-2', x: 560, y: 280, radius: 18, impulse: 400, explosive: true, cooldown: 3.5 },
      { id: 'pf-mine-3', x: 720, y: 280, radius: 18, impulse: 400, explosive: true, cooldown: 3.5 },
    ],
    triggers: [
      {
        id: 'pf-trig-gate',
        name: 'Switch Toggles Center Bridge',
        event: 'enter_zone',
        sourceTag: 'gate-switch',
        action: 'toggle_platform',
        targetTag: 'forge-gate',
        cooldownSec: 2.5,
      },
    ],
    spawns: [
      { id: 's1', x: 380, y: 495, team: 1 },
      { id: 's2', x: 900, y: 495, team: 2 },
      { id: 's3', x: 250, y: 330, team: 1 },
      { id: 's4', x: 1030, y: 330, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 320, radius: 85 },
    ],
  },
  {
    id: 'acid-caldera',
    name: 'Acid Caldera',
    author: 'KnobCore',
    version: '1.0.2',
    changelog: 'Designed for Survival shrinking zones and rising caldera hazards.',
    pool: 'casual',
    supportedModes: ['survival', 'classic', 'arcade'],
    recommendedMode: 'survival',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'slate_grid',
    platforms: [
      { id: 'ac-base-l', x: 370, y: 530, w: 220, h: 24, angle: 0, material: 'breakable', breakableHp: 110, active: true },
      { id: 'ac-base-r', x: 910, y: 530, w: 220, h: 24, angle: 0, material: 'breakable', breakableHp: 110, active: true },
      { id: 'ac-mid', x: 640, y: 430, w: 280, h: 26, angle: 0, material: 'standard', active: true },
      { id: 'ac-stk-l', x: 300, y: 310, w: 26, h: 150, angle: 0, material: 'sticky', active: true },
      { id: 'ac-stk-r', x: 980, y: 310, w: 26, h: 150, angle: 0, material: 'sticky', active: true },
      { id: 'ac-peak', x: 640, y: 225, w: 240, h: 22, angle: 0, material: 'soft', active: true },
    ],
    zones: [],
    joints: [],
    bumpers: [
      { id: 'ac-b1', x: 640, y: 335, radius: 20, impulse: 360, explosive: false, cooldown: 0.4 },
    ],
    triggers: [],
    spawns: [
      { id: 's1', x: 540, y: 365, team: 1 },
      { id: 's2', x: 740, y: 365, team: 2 },
      { id: 's3', x: 370, y: 465, team: 1 },
      { id: 's4', x: 910, y: 465, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 175, radius: 80 },
    ],
  },
  {
    id: 'prism-relay',
    name: 'Prism Relay',
    author: 'KnobCore',
    version: '1.1.0',
    changelog: 'Dual-base CTF arena with soft mid-bridges and ice side lanes.',
    pool: 'ranked',
    supportedModes: ['ctf', 'classic', 'koth'],
    recommendedMode: 'ctf',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'reactor',
    platforms: [
      { id: 'pr-base-a', x: 240, y: 490, w: 260, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'pr-base-b', x: 1040, y: 490, w: 260, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'pr-mid-soft', x: 640, y: 465, w: 280, h: 24, angle: 0, material: 'soft', active: true },
      { id: 'pr-lane-a', x: 410, y: 325, w: 200, h: 22, angle: -0.1, material: 'ice', active: true },
      { id: 'pr-lane-b', x: 870, y: 325, w: 200, h: 22, angle: 0.1, material: 'ice', active: true },
      { id: 'pr-top-bounce', x: 640, y: 230, w: 160, h: 20, angle: 0, material: 'bouncy', bounciness: 1.4, active: true },
    ],
    zones: [
      { id: 'pr-wind', type: 'wind', x: 640, y: 340, w: 220, h: 160, fx: 0, fy: -520, strength: 1, active: true, tag: 'center-lift' },
    ],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [
      { id: 's1', x: 185, y: 430, team: 1 },
      { id: 's2', x: 1095, y: 430, team: 2 },
      { id: 's3', x: 290, y: 430, team: 1 },
      { id: 's4', x: 990, y: 430, team: 2 },
    ],
    objectives: [
      { type: 'ctf_flag', x: 640, y: 415, radius: 22 },
      { type: 'ctf_goal_a', x: 170, y: 445, radius: 44 },
      { type: 'ctf_goal_b', x: 1110, y: 445, radius: 44 },
      { type: 'koth_hill', x: 640, y: 405, radius: 85 },
    ],
  },
  {
    id: 'breaker-yard',
    name: 'Breaker Yard',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Wide duel floor with a breakable centre bridge that respawns. Gate fix 2026-12-07: bridge lowered to single-jump reach (was 135px above the main floor — bots loop-jumped under it, 15 stuck). Round 2: that made it a lower ceiling (stuck 22) — bridge raised to y 350 + narrowed to 180 so bots jump clear underneath and double-jump onto it. Round 3: still stuck 13 — a bridge over the fight is a loop-jump trap at any height. Main floor split; bridge now spans the gap (Factory pattern). Round 4: stuck 0, but spawn-safety broke — halves widened to 300px, spawns moved inward.',
    pool: 'ranked',
    supportedModes: ['classic'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'forge',
    platforms: [
      // Gate fix round 3: split the main floor — the bridge spans the 200px gap
      // (the Factory pattern), not the fight. Bots under a centre bridge loop-jump
      // into its underside forever (stuck 13 at (703,522)). Jump on from a half's
      // inner edge: 105px rise, 10px gap.
      { id: 'by-main-l', x: 440, y: 560, w: 300, h: 32, angle: 0, material: 'standard', active: true },
      { id: 'by-main-r', x: 840, y: 560, w: 300, h: 32, angle: 0, material: 'standard', active: true },
      { id: 'by-sat-l', x: 270, y: 400, w: 180, h: 22, angle: 0, material: 'standard', active: true },
      { id: 'by-sat-r', x: 1010, y: 400, w: 180, h: 22, angle: 0, material: 'standard', active: true },
      { id: 'by-bridge', x: 640, y: 450, w: 180, h: 22, angle: 0, material: 'breakable', breakableHp: 90, active: true, tag: 'yard-bridge' },
    ],
    zones: [],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [
      { id: 's1', x: 440, y: 485, team: 1 },
      { id: 's2', x: 840, y: 485, team: 2 },
      { id: 's3', x: 270, y: 330, team: 1 },
      { id: 's4', x: 1010, y: 330, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 365, radius: 85 },
    ],
  },
  {
    id: 'crosswind-flats',
    name: 'Crosswind Flats',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Staircase arena with alternating wind lanes and a super-bounce recovery strip. Gate fix 2026-12-07: strip raised + widened, high platform lowered to jump reach, recovery updraft added below the strip (recovery was 0.9%, stuck 4). Round 2: stuck fixed (0), recovery still 2.8% — the -460 lift barely cancels gravity, so it is now a -1400 rescue jet. Round 3: recovery still 3% — the jet was too narrow (falls off the outer platforms missed it). Widened to 1000px. Round 4: recovery 12% — the jet works but the fall space is only 76px. Strip raised to 570 (126px space); low lane narrowed clear of it. Round 5: recovery 16% — jet made taller (y 600-720) for more deceleration distance. Round 6: recovery 20.7% PASSED but symmetry broke to 85% team 1 — the taller jet saves more bots and they rise into the left-pushing low lane, drifting onto team 1 home turf. Low lane weakened (-360 -> -240), high lane strengthened (360 -> 480). (Lanes were already equal strength — the skew is positional, not a strength gap.) Round 7: symmetry fixed but spawn-safety broke (10.1%) — cf-mid standing bots sit inside the high lane reach, so the +480 lane shoves them off cf-mid edge within 2s of spawning. Lane lifted off cf-mid (y 315, h 80) — airborne bots still pushed, grounded bots no longer shoved. Round 8: spawn-safety barely moved (9.4%) and stuck 7 appeared on cf-mid — the symmetry fix came from narrowing the lane, not its strength, so the +480 is reverted to +360 (gentler shove, same narrow lane). Round 9: stuck 11 on cf-mid is the only fail left - the fight pins bots against the platform edges while contesting the hill. cf-mid widened 320 -> 480 so a shoved bot has room to slide instead of pinning. Round 10: widening fixed symmetry (65% -> 52.5%) and spawn-safety (7.2% -> 5.3%) but stuck barely moved (11 -> 10, still at cf-mid centre) - the wedge is a chest-to-chest shove, not edge-pinning. cf-mid is now a gentle Y-mover (range 20, speed 0.8) so the bobbing platform breaks the static wedge.',
    pool: 'ranked',
    supportedModes: ['classic', 'koth'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'mesa',
    platforms: [
      { id: 'cf-low', x: 300, y: 565, w: 320, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'cf-mid', x: 640, y: 440, w: 480, h: 28, angle: 0, material: 'standard', active: true, moveAxis: 'y', moveRange: 20, moveSpeed: 0.8 },
      { id: 'cf-high', x: 980, y: 345, w: 320, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'cf-strip', x: 640, y: 570, w: 480, h: 20, angle: 0, material: 'super_bounce', bounciness: 1.15, active: true },
    ],
    zones: [
      { id: 'cf-wind-low', type: 'wind', x: 640, y: 525, w: 1000, h: 60, fx: -240, fy: 0, strength: 1, active: true, tag: 'low-lane' },
      { id: 'cf-wind-high', type: 'wind', x: 640, y: 315, w: 1000, h: 80, fx: 360, fy: 0, strength: 1, active: true, tag: 'high-lane' },
      // Gate fix 2026-12-07: recovery lift under the strip — the strip is the lowest
      // platform, so anything falling past it had no way back (recovery was 0.9%).
      { id: 'cf-updraft', type: 'wind', x: 640, y: 660, w: 1000, h: 120, fx: 0, fy: -1400, strength: 1, active: true, tag: 'recovery-lift' },
    ],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [
      { id: 's1', x: 300, y: 490, team: 1 },
      { id: 's2', x: 980, y: 270, team: 2 },
      { id: 's3', x: 560, y: 365, team: 1 },
      { id: 's4', x: 720, y: 365, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 375, radius: 85 },
    ],
  },
  {
    id: 'the-lift',
    name: 'The Lift',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Freight-elevator shaft with counter-phased lifts and a centre updraft. Gate fix 2026-12-07: updraft widened + extended below the floor (was 270-590, floor at 625 — recovery was 0.0%). Round 2: recovery 2.3% — the -460 lift cannot reverse a fall, so a -1400 rescue jet now sits below the floor. Round 3: recovery 0% — falls off the ledges/lifts miss the 260px jet. Widened to 1000px. Round 4: the wide jet pins bots under the floor (stuck 65, median 120s) — jet removed; whole map shifted up 60px instead (131px fall space, like Pinball). Round 5: duration fixed (28.7s) but recovery only 7.5% — the gentle shaft lift cannot reverse a fast fall from the ledges. Floor split with a centre gap + a jet under the gap (never under a solid platform).',
    pool: 'casual',
    supportedModes: ['classic', 'survival'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'forge',
    platforms: [
      { id: 'tl-floor-l', x: 480, y: 565, w: 160, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'tl-floor-r', x: 800, y: 565, w: 160, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'tl-lift-l', x: 420, y: 340, w: 150, h: 22, angle: 0, material: 'standard', active: true, moveAxis: 'y', moveRange: 120, moveSpeed: 0.8 },
      // Negative moveSpeed = exact anti-phase: sin is odd, so -0.8 mirrors +0.8 (physics.ts mover step).
      { id: 'tl-lift-r', x: 860, y: 340, w: 150, h: 22, angle: 0, material: 'standard', active: true, moveAxis: 'y', moveRange: 120, moveSpeed: -0.8 },
      { id: 'tl-ledge-l', x: 270, y: 420, w: 160, h: 20, angle: 0, material: 'standard', active: true },
      { id: 'tl-ledge-r', x: 1010, y: 280, w: 160, h: 20, angle: 0, material: 'standard', active: true },
      { id: 'tl-ledge-top', x: 640, y: 140, w: 200, h: 20, angle: 0, material: 'standard', active: true },
    ],
    zones: [
      { id: 'tl-updraft', type: 'wind', x: 640, y: 410, w: 260, h: 340, fx: 0, fy: -460, strength: 1, active: true, tag: 'shaft-lift' },
      // Gate fix round 5: rescue jet under the floor's centre GAP (x 560-720).
      // A jet under a solid platform pins bots against its underside (round 3:
      // stuck 65); under a gap it blasts them back up through it.
      { id: 'tl-rescue', type: 'wind', x: 640, y: 665, w: 160, h: 110, fx: 0, fy: -1400, strength: 1, active: true, tag: 'rescue-jet' },
    ],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [
      { id: 's1', x: 520, y: 490, team: 1 },
      { id: 's2', x: 760, y: 490, team: 2 },
      { id: 's3', x: 270, y: 350, team: 1 },
      { id: 's4', x: 1010, y: 210, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 90, radius: 80 },
    ],
  },
  {
    id: 'pinball-cathedral',
    name: 'Pinball Cathedral',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Pinball bowl of angled bouncy platforms with eight bumpers, two of them explosive. Gate fix 2026-12-07: bounce tamed (sv_bounce 1.05->0.9, floor 1.15->1.05, bumper impulses down) + side save-updrafts (median was 101.7s, timeout 45.8%, recovery 2.6%). Round 2: taming backfired (median 120s, timeout 67%) and the updrafts saved bots above the line, cutting KOs — reverted: bounce restored, bumpers raised past the original (480/460/500, explosives 480), save-updrafts removed, whole bowl lifted 60px for 136px of recovery space below the floor. Round 3: median 79.9s, recovery 17% — side rescue jets added below the floor for the last 3 points. Round 4: median 62s, recovery 19%, first-stock-loser 0/24 — bumpers +10% for the last nudge on all three. Round 5: median 51.2s, fsl 5/24 — only recovery left (18.9%, 1.1 short). Side jets strengthened to -2000 (they already reach y 580, just below the floor, so height cannot grow).',
    pool: 'casual',
    supportedModes: ['arcade', 'classic'],
    recommendedMode: 'arcade',
    advancedPhysics: true,
    physicsOverrides: {
      sv_bounce: 1.05,
      sv_fastfall_multiplier: 2.0,
    },
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'reactor',
    platforms: [
      { id: 'pc-floor', x: 640, y: 560, w: 700, h: 28, angle: 0, material: 'bouncy', bounciness: 1.15, active: true },
      { id: 'pc-wall-l', x: 215, y: 410, w: 200, h: 22, angle: 0.5, material: 'bouncy', active: true },
      { id: 'pc-wall-r', x: 1065, y: 410, w: 200, h: 22, angle: -0.5, material: 'bouncy', active: true },
      { id: 'pc-upper-l', x: 330, y: 240, w: 180, h: 20, angle: 0.35, material: 'bouncy', active: true },
      { id: 'pc-upper-r', x: 950, y: 240, w: 180, h: 20, angle: -0.35, material: 'bouncy', active: true },
      { id: 'pc-crown', x: 640, y: 130, w: 180, h: 20, angle: 0, material: 'bouncy', active: true },
    ],
    zones: [
      // Gate fix round 3: side rescue jets below the floor — the floor raise got
      // recovery to 17%, the jets catch falls off the floor edges (needs 20%).
      { id: 'pc-jet-l', type: 'wind', x: 200, y: 650, w: 180, h: 140, fx: 0, fy: -2000, strength: 1, active: true, tag: 'save-l' },
      { id: 'pc-jet-r', type: 'wind', x: 1080, y: 650, w: 180, h: 140, fx: 0, fy: -2000, strength: 1, active: true, tag: 'save-r' },
    ],
    joints: [],
    bumpers: [
      { id: 'pc-bmp-1', x: 640, y: 440, radius: 22, impulse: 520, explosive: false, cooldown: 0.4 },
      { id: 'pc-bmp-2', x: 480, y: 370, radius: 20, impulse: 500, explosive: false, cooldown: 0.4 },
      { id: 'pc-bmp-3', x: 800, y: 370, radius: 20, impulse: 500, explosive: false, cooldown: 0.4 },
      { id: 'pc-bmp-4', x: 380, y: 510, radius: 20, impulse: 500, explosive: false, cooldown: 0.4 },
      { id: 'pc-bmp-5', x: 900, y: 510, radius: 20, impulse: 500, explosive: false, cooldown: 0.4 },
      { id: 'pc-bmp-6', x: 640, y: 200, radius: 22, impulse: 540, explosive: false, cooldown: 0.4 },
      { id: 'pc-bmp-7', x: 500, y: 240, radius: 20, impulse: 520, explosive: true, cooldown: 3.5 },
      { id: 'pc-bmp-8', x: 780, y: 240, radius: 20, impulse: 520, explosive: true, cooldown: 3.5 },
    ],
    triggers: [],
    spawns: [
      { id: 's1', x: 470, y: 485, team: 1 },
      { id: 's2', x: 810, y: 485, team: 2 },
      { id: 's3', x: 330, y: 175, team: 1 },
      { id: 's4', x: 950, y: 175, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 340, radius: 85 },
    ],
  },
  {
    id: 'the-pit',
    name: 'The Pit',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Sunken arena with a breakable cover over a super-bounce pit floor. Gate fix 2026-12-07: walls shortened (clear gap under the rims — bots wedged at the wall-top corner, stuck 9), floor raised + widened + tamed, cover HP 90->60, well lift added (duration was 83s, recovery 7.8%). Round 2: that made it worse (median 120s, stuck 57, recovery 3.5%) — walls go standard (sticky glues bots mid-air: 100ms coyote + friction 0.92), floor narrower (260) + back to 1.15 so more falls miss it, well lift removed (it saved bots above the line). Round 3: median 27.2s, stuck 0 — duration + stuck fixed. Recovery still 3%: rescue jet added in the well gaps. Round 4: recovery 8% — the jet works but the fall space is 96px. Floor raised to 560 (136px space).',
    pool: 'casual',
    supportedModes: ['classic', 'koth'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'forge',
    platforms: [
      { id: 'tp-rim-l', x: 250, y: 380, w: 260, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'tp-rim-r', x: 1030, y: 380, w: 260, h: 28, angle: 0, material: 'standard', active: true },
      { id: 'tp-well-floor', x: 640, y: 560, w: 260, h: 24, angle: 0, material: 'super_bounce', bounciness: 1.15, active: true },
      { id: 'tp-wall-l', x: 392, y: 535, w: 24, h: 170, angle: 0, material: 'standard', active: true },
      { id: 'tp-wall-r', x: 888, y: 535, w: 24, h: 170, angle: 0, material: 'standard', active: true },
      { id: 'tp-cover', x: 640, y: 380, w: 260, h: 22, angle: 0, material: 'breakable', breakableHp: 60, active: true, tag: 'pit-cover' },
    ],
    zones: [
      // Gate fix round 3: rescue jet in the well — bots that miss the narrow
      // floor fall through the gaps (recovery 3%); the jet blasts them back up.
      { id: 'tp-rescue', type: 'wind', x: 640, y: 680, w: 460, h: 80, fx: 0, fy: -1400, strength: 1, active: true, tag: 'well-rescue' },
    ],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [
      { id: 's1', x: 250, y: 305, team: 1 },
      { id: 's2', x: 1030, y: 305, team: 2 },
      { id: 's3', x: 340, y: 305, team: 1 },
      { id: 's4', x: 940, y: 305, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 575, radius: 80 },
    ],
  },
  {
    id: 'pipeworks',
    name: 'Pipeworks',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Bright pipe-and-brick terraces with climbable pipes and a windy summit. Gate fix 2026-12-07: pipes shortened to jumpable pillars + stepped route added (the 300px pipes blocked the only terrace->pyramid route — stuck 3248), rims moved down to cap the pipes, crates enlarged (were 0.4% occupancy), centre under-lift added. Tall-pipe silhouette moves to the §5 motif pass (task 222). Round 2: the steps hung 2px over bot heads (stuck 575) and sticky glues mid-air bots — steps removed, pipes go standard and shorter (rim step is a 79px rise), under-lift is now a -1400 rescue jet. Round 3: median 36.6s, stuck 111 — pyr-2 was a 110px ceiling over pyr-1 (lowered to a 90px rise); pipes widened to bridge the terrace->pyramid gap (were 0.7% occupancy); side rescue jets added. Round 4: recovery 52% PASSED, but stuck exploded to 1671 — pyr-2 is a ceiling over the fight at any height, so it is out (hill down onto pyr-1; the stepped look moves to the §5 motif). Terraces moved out so the pipes are the mandatory bridge; rims merged into bouncy pipe tops. Round 5: stuck 1671 -> 30 and recovery 52% -> 10.5% — the terrace move left gap falls outside the centre jet. Jet widened to cover the gaps; hill shrunk 85 -> 60 (stuck first at the hill). Round 6: identical timeout/stuck — the jet/hill changes did not touch the dynamics; the fight is wedged on pyr-1 (72% occupancy, bots shoving in the hill). Pyr-1 narrowed 400 -> 320 to spread the fight; centre jet taller (top just below the terrace bottoms). Round 7: stuck 30 -> 7 and recovery 11.5% -> 73.8%, but the map got too safe (median 120s, timeout 54.2% — bots cannot die). Centre jet weakened to -1200 so fast falls die and matches end. Round 8: weakening did nothing (recovery 71.5%, timeout 62.5%) — the over-saving is the jet WIDTH, not its strength. Jet narrowed 680 -> 560 so gap-edge falls die. Round 9: median 120s, timeout 54.2%, stuck 6 - the map over-saves (recovery 68.8%) and the opening fight wedges on pyr-1. Side rescue jets removed, centre jet narrowed 560 -> 420, s3/s4 moved off pyr-1 onto the terraces so the opening fight spreads, hill shrunk 60 -> 45. Round 10: the terrace spawns backfired (stuck 6 -> 24, timeout 54.2% -> 70.8%) - two same-team bots per terrace wedge at the terrace edge. s3/s4 back on pyr-1. Jet width did nothing to recovery (68.8% unchanged) - the sensitive knob is jet HEIGHT (round 6 proved taller explodes recovery), so the centre jet top is raised 570 -> 620 to shrink the rescue window. Round 11: recovery ROSE to 87.9% (attempts tripled to 2755) - the 100px jet still saves gravity falls from pyr-1 (entry about 367px/s vs the 379px/s cutoff, just inside). Jet shortened to 80px (cutoff 340px/s) so pyramid falls die and terrace falls are saved. pyr-1 is now a gentle Y-mover (range 15, speed 0.8) - the same bob that fixed Crosswind stuck 10 -> 0 - to break the static wedge on the pyramid. Round 12: median 119.4 -> 63s and timeout 50% -> 20.8% PASSED, but median is 3s over the 60s cap and stuck 7 remains - a probe showed 5 of the 7 are two bots hovering at the jet top edge (629/675, y 618, feet on the jet boundary) in one match, plus 2 at the ter-l edge (113,544) in another. Jet shortened 80 -> 70px, one more step on the lever that halved the median. Round 13: crates moved 40px inward each (outer terrace pockets 125 -> 165px) to clear the terrace-edge pin at (1167,544); 15px clearance kept to the pipes. Round 14: both terrace assemblies now bob (Y-mover range 15, speed 0.8, same params as pyr-1 so terrace and crate stay aligned) to break the static pocket wedge - all 14 round 13 stuck incidents were the same chest-to-chest shove at (153,544)/(1127,544) against the crate faces; movers are the proven wedge fix (cf-mid 10 -> 0, pyr-1 halved stuck).',
    pool: 'casual',
    supportedModes: ['classic', 'koth'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'sky',
    platforms: [
      { id: 'pw-ter-l', x: 170, y: 580, w: 320, h: 28, angle: 0, material: 'standard', active: true, moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      { id: 'pw-ter-r', x: 1110, y: 580, w: 320, h: 28, angle: 0, material: 'standard', active: true, moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      { id: 'pw-pyr-1', x: 640, y: 480, w: 320, h: 28, angle: 0, material: 'standard', active: true, moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      { id: 'pw-pipe-l', x: 360, y: 550, w: 80, h: 90, angle: 0, material: 'bouncy', bounciness: 1.3, active: true },
      { id: 'pw-pipe-r', x: 920, y: 550, w: 80, h: 90, angle: 0, material: 'bouncy', bounciness: 1.3, active: true },
      { id: 'pw-crate-l', x: 240, y: 553, w: 130, h: 26, angle: 0, material: 'breakable', breakableHp: 75, active: true, moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      { id: 'pw-crate-r', x: 1040, y: 553, w: 130, h: 26, angle: 0, material: 'breakable', breakableHp: 75, active: true, moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
    ],
    zones: [
      { id: 'pw-drift', type: 'wind', x: 640, y: 320, w: 760, h: 120, fx: 220, fy: 0, strength: 1, active: true, tag: 'cloud-drift' },
      // Gate fix 2026-12-07: under-lift catches falls through the centre gap
      // (recovery was 6.4% — and the map timed out 100% while bots were wedged).
      { id: 'pw-lift-c', type: 'wind', x: 640, y: 685, w: 420, h: 70, fx: 0, fy: -1200, strength: 1, active: true, tag: 'under-lift' },
    ],
    joints: [],
    bumpers: [],
    triggers: [],
    spawns: [
      { id: 's1', x: 180, y: 505, team: 1 },
      { id: 's2', x: 1100, y: 505, team: 2 },
      { id: 's3', x: 540, y: 405, team: 1 },
      { id: 's4', x: 740, y: 405, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 400, radius: 45 },
    ],
  },
  {
    id: 'twin-docks',
    name: 'Twin Docks',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'Mirror-image dockyards with a breakable mid-bridge and a centre wind river that reverses on an 8 second timer. Gate fix 2026-12-07: bridge bobs (Y-mover 15/0.8) to break the static bridge wedge (round 1 stuck 1 at (676,437)); first-stock-loser 0/24 under watch.',
    pool: 'casual',
    supportedModes: ['ctf', 'classic'],
    recommendedMode: 'ctf',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'slate_grid',
    platforms: [
      { id: 'td-dock-l', x: 300, y: 560, w: 320, h: 32, angle: 0, material: 'standard', active: true },
      { id: 'td-dock-r', x: 980, y: 560, w: 320, h: 32, angle: 0, material: 'standard', active: true },
      // Breakable mid-bridge spanning the gap (the Breaker Yard pattern: a
      // bridge over a gap, jumped on from a dock inner edge, not a ceiling
      // over the fight). Meets both dock edges: 85px rise, no horizontal gap.
      // Gate fix round 2: the bridge bobs (Y-mover 15/0.8) to break the static
      // bridge wedge (stuck 1 at (676,437) in round 1). Movers are the proven
      // wedge fix (cf-mid 10 -> 0, pyr-1 halved stuck, terraces 14 -> 0).
      { id: 'td-bridge', x: 640, y: 470, w: 360, h: 22, angle: 0, material: 'breakable', breakableHp: 90, active: true, tag: 'mid-bridge', moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      { id: 'td-ledge-l', x: 300, y: 420, w: 180, h: 22, angle: 0, material: 'standard', active: true },
      { id: 'td-ledge-r', x: 980, y: 420, w: 180, h: 22, angle: 0, material: 'standard', active: true },
    ],
    zones: [
      // The river: a horizontal wind lane across the centre gap. It sits below
      // the bridge (bottom 481) and above the rescue jet, so it never shoves a
      // bot standing on either. Reversed by the timer trigger below.
      { id: 'td-river', type: 'wind', x: 640, y: 545, w: 360, h: 110, fx: 320, fy: 0, strength: 1, active: true, tag: 'river' },
      // Rescue jet under the centre gap (never under a solid platform: a jet
      // under a floor pins bots against its underside). Blasted bots rise
      // through the gap; the exit speed tops out just below the bridge.
      { id: 'td-rescue', type: 'wind', x: 640, y: 680, w: 300, h: 80, fx: 0, fy: -1400, strength: 1, active: true, tag: 'dock-rescue' },
    ],
    joints: [],
    bumpers: [],
    triggers: [
      // Debut of the dormant timer + reverse_wind primitives (plan 2.2).
      // Both exist wired in the engine (physics.ts timer branch +
      // executeTriggerAction reverse_wind); no engine change was needed.
      // Note: a timer trigger fires once at t=0 (cooldown starts at 0),
      // then every intervalSec after that.
      {
        id: 'td-trig-1',
        name: 'River Reversal',
        event: 'timer',
        sourceTag: 'river',
        intervalSec: 8,
        action: 'reverse_wind',
        targetTag: 'river',
        cooldownSec: 8,
      },
    ],
    spawns: [
      { id: 's1', x: 250, y: 483, team: 1 },
      { id: 's2', x: 1030, y: 483, team: 2 },
      { id: 's3', x: 390, y: 483, team: 1 },
      { id: 's4', x: 890, y: 483, team: 2 },
    ],
    objectives: [
      { type: 'ctf_flag', x: 640, y: 415, radius: 22 },
      { type: 'ctf_goal_a', x: 300, y: 500, radius: 42 },
      { type: 'ctf_goal_b', x: 980, y: 500, radius: 42 },
    ],
  },
  {
    id: 'the-crucible',
    name: 'The Crucible',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'A small ring of breakable platforms around one central bumper over the rise, with faster survival shrink and rise for 60 second brawls. Gate fix 2026-12-07: spawns reassigned to rotational symmetry (team 1 top + bottom, team 2 mid + mid; round 1 read 77.5% team 1) and platforms widened with a tamer bumper (round 1 median 14.2s, 100% sub-30s wipeouts). Round 3: ring goes near-continuous (10-20px gaps) and bumper tamed to 320; round 2 median was still 15.2s with 100% sub-30s. Round 4: ring rescales wider and flatter, knob hits softened to 1.15; round 3 median was still 15.5s with a 20.8s max. Round 5: cr-top bobs to break the top-platform shove (round 4 stuck 3, first at (640,346)) and spawns reorder so the gate pairs top+bottom against mid+mid (seat 2 won 17/40 in rounds 2-4 from mid-right while seat 3 won 3-4 from the bottom). Round 6: knob hits softened to 1.0 and bumper tamed to 280 (round 5 fixed stuck 0 and symmetry 70.0% but the bob broke the one 30s+ match: sub30 back to 100%, max 18.5s). Round 7: ring hp 100 -> 500 and mids/bottom widened (probe: hp 100 shattered the whole ring in 2-7s, 6 shatters in a 20s match; hp 500 alone stretched the probe match 15.7s -> 22.9s; the vanishing floor was the KO engine, not knob hits or the bumper). Bumper centred at ring height 490.',
    pool: 'casual',
    supportedModes: ['survival', 'classic'],
    recommendedMode: 'survival',
    advancedPhysics: false,
    // Round 4: knob hits softened 1.45 -> 1.15. Rounds 1-3 proved the kills
    // are bot-vs-bot knockback off a small ring, not gap falls; softer hits
    // stretch the brawl so the median clears 30s.
    // Round 6: softened again to 1.0 (round 5 fixed stuck but the bob broke
    // the one 30s+ match; the brawl needs still softer hits to last).
    physicsOverrides: { sv_knob_hit_mult: 1.0 },
    // Per-map survival tuning (plan 2.3): shrink 10 px/s reaches the 195px
    // minimum at ~48s, rise 6.5 px/s reaches the 480px ceiling at ~42s, so a
    // 60 second brawl compresses bottom (dead ~27s) then mids (~38s) onto
    // the top platform. Defaults 7.2 / 4.5 apply to maps without these fields.
    survivalShrinkRate: 10,
    survivalRiseRate: 6.5,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'forge',
    platforms: [
      // Gate fix round 2: platforms widened (top 240, mids 220, bottom 260)
      // and the bumper tamed 380 -> 340: round 1 was a meat-grinder (median
      // 14.2s, 100% sub-30s wipeouts) with nowhere to land after a bumper hit.
      // Round 5: cr-top bobs (Y-mover 15/0.8, the bridge/leaf pattern) to break
      // the chest-to-chest shove on the top platform (round 4 stuck 3, first
      // at (640,346)).
      { id: 'cr-top', x: 640, y: 380, w: 280, h: 24, angle: 0, material: 'breakable', breakableHp: 500, active: true, moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      // Gate fix round 3: the ring goes near-continuous (mids 260, bottom 300;
      // gaps 10-20px) so bumper hits land on a neighbour platform instead of
      // the void. Round 2 widening alone moved the median only 14.2s -> 15.2s.
      // Round 7: mids 280 -> 320, bottom 320 -> 360 for more safe floor, and
      // ring hp 100 -> 500 (probe: hp 100 shattered the whole ring in 2-7s).
      { id: 'cr-mid-l', x: 320, y: 480, w: 320, h: 24, angle: 0, material: 'breakable', breakableHp: 500, active: true },
      { id: 'cr-mid-r', x: 960, y: 480, w: 320, h: 24, angle: 0, material: 'breakable', breakableHp: 500, active: true },
      { id: 'cr-bottom', x: 640, y: 600, w: 360, h: 24, angle: 0, material: 'breakable', breakableHp: 500, active: true },
    ],
    zones: [],
    joints: [],
    // Round 6: bumper tamed 320 -> 280, the second half of the round-5
    // sub30 fix (softer hits alone moved the tail once before).
    // Round 7: bumper centred at ring height 490 (was 460, 80px from the
    // top platform and 140px from the bottom).
    bumpers: [
      { id: 'cr-bump', x: 640, y: 490, radius: 26, impulse: 280, explosive: false, cooldown: 0.4 },
    ],
    triggers: [],
    spawns: [
      // Round 5: spawn order pairs top+bottom against mid+mid. The gate
      // harness seats alternate teams (s1/s3 one team, s2/s4 the other),
      // so the old order paired top+mid-right against mid-left+bottom and
      // read 75% team 1 in round 4. Team fields stay with their positions.
      { id: 's1', x: 640, y: 307, team: 1 },
      { id: 's2', x: 320, y: 407, team: 2 },
      { id: 's3', x: 640, y: 527, team: 1 },
      { id: 's4', x: 960, y: 407, team: 2 },
    ],
    objectives: [],
  },
  {
    id: 'night-shift',
    name: 'Night Shift',
    author: 'KnobCore',
    version: '1.0.0',
    changelog: 'After-hours office arena: a split boardroom table, desk-height platforms, partition walls, and water-cooler bumpers over the centre gap. Gate fix 2026-12-07: coolers mirrored (round 1 single cooler skewed the fight 76.1% onto table-r, symmetry 72.5%), leaf bobs to break the leaf wedge (stuck 3), partitions moved to the inner desk ends (occupancy 0.1%), tables narrowed and jet narrowed (median 120s, timeout 58.3%). Round 3: partitions go standard (sticky at the inner ends glued bots: stuck 375) and jet widened to 170 (recovery 12.9%). Round 4: partitions (ns-part-l/r) removed outright (standard at the inner ends still wedged bots: stuck 11) and the rescue jet removed (it could not reach the desk and table-end falls; the map declares no recovery tools like Breaker Yard).',
    pool: 'casual',
    supportedModes: ['classic', 'koth'],
    recommendedMode: 'classic',
    advancedPhysics: false,
    bounds: { width: ARENA_WIDTH, height: ARENA_HEIGHT },
    bgStyle: 'slate_grid',
    platforms: [
      // Gate fix round 2: tables narrowed 280 -> 240 from the outer ends
      // (round 1 median 120s, timeout 58.3%: too much safe floor, edge KOs rare).
      { id: 'ns-table-l', x: 420, y: 560, w: 240, h: 30, angle: 0, material: 'standard', active: true },
      { id: 'ns-table-r', x: 860, y: 560, w: 240, h: 30, angle: 0, material: 'standard', active: true },
      // Breakable table leaf spanning the gap (the Breaker Yard pattern).
      // Gate fix round 2: the leaf bobs (Y-mover 15/0.8) to break the static
      // leaf wedge (round 1 stuck 3, first at (672,437)).
      { id: 'ns-leaf', x: 640, y: 470, w: 200, h: 22, angle: 0, material: 'breakable', breakableHp: 90, active: true, tag: 'table-leaf', moveAxis: 'y', moveRange: 15, moveSpeed: 0.8 },
      { id: 'ns-desk-l', x: 330, y: 440, w: 200, h: 22, angle: 0, material: 'standard', active: true },
      { id: 'ns-desk-r', x: 950, y: 440, w: 200, h: 22, angle: 0, material: 'standard', active: true },
      // Round 4: partitions removed outright. They failed in every form:
      // sticky + outer dead (0.1% occupancy), sticky + inner a glue trap
      // (stuck 375), standard + inner still wedged bots (stuck 11 at
      // (383,407), the bot AI steering straight at the opponent).
    ],
    // Round 4: no rescue jet. The centre jet could not reach the desk and
    // table-end falls, so recovery stayed below the floor; the map declares
    // no recovery tools, like Breaker Yard.
    zones: [],
    joints: [],
    bumpers: [
      // Gate fix round 2: TWO water coolers, mirrored (round 1 had one cooler
      // on team 2s table: the fight sat 76.1% on table-r and symmetry read
      // 72.5% team 1). One cooler per side, same impulse.
      { id: 'ns-cooler-l', x: 460, y: 500, radius: 22, impulse: 380, explosive: false, cooldown: 0.4 },
      { id: 'ns-cooler-r', x: 820, y: 500, radius: 22, impulse: 380, explosive: false, cooldown: 0.4 },
    ],
    triggers: [],
    spawns: [
      { id: 's1', x: 400, y: 484, team: 1 },
      { id: 's2', x: 880, y: 484, team: 2 },
      { id: 's3', x: 330, y: 374, team: 1 },
      { id: 's4', x: 950, y: 374, team: 2 },
    ],
    objectives: [
      { type: 'koth_hill', x: 640, y: 415, radius: 60 },
    ],
  },
];

// Generator v2 (Helper board task 223): the archetype grammar lives in
// src/game/generator.ts. This keeps the v1 signature so the Daily /
// Weekly / lobby callers work unchanged — the layout they get is now a
// v2 candidate (archetype picked from the seed).
export function generateProceduralMap(
  seed: string,
  pool: 'daily' | 'weekly' | 'community' = 'daily',
  mode: GameMode = 'classic',
  advancedPhysics = false,
): ArenaMap {
  return generateMapV2(seed, { pool, mode, advancedPhysics });
}

export function getDailyChallengeMap(): ArenaMap {
  const today = new Date().toISOString().slice(0, 10);
  return generateProceduralMap(today, 'daily', 'classic', false);
}

export function getWeeklyRankedMap(): ArenaMap {
  const now = new Date();
  const startOfYear = new Date(now.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((now.getTime() - startOfYear.getTime()) / 86400000 + startOfYear.getUTCDay() + 1) / 7);
  return generateProceduralMap(`${now.getUTCFullYear()}-W${week}`, 'weekly', 'koth', true);
}

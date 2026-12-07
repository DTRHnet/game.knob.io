/**
 * Launch Map Pack (Helper board task 221): the six new maps from the
 * maps extension plan §4.3 — Breaker Yard, Crosswind Flats, The Lift,
 * Pinball Cathedral, The Pit, Pipeworks. Structural checks + a light
 * headless bot smoke per map. The §3.3 bot-playtest gate lives in
 * bot-playtest.ts (task 223); these tests prove the maps load, are
 * well-formed, and run — not that they are fun. Gate fixes 2026-12-07 are
 * encoded here where they change structure (Pipeworks steps, Crosswind
 * updraft, Pinball tamed bounce).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_HEIGHT, ARENA_WIDTH, BUILTIN_MAPS } from './maps';
import { createMatchState, stepMatchFixed } from './physics';
import { computeAiInput } from './ai';
import type {
  ArenaMap,
  CosmeticLoadout,
  MatchConfig,
  PlayerInput,
} from './types';

const LAUNCH_PACK: Array<{
  id: string;
  name: string;
  prefix: string;
  pool: ArenaMap['pool'];
  supportedModes: ArenaMap['supportedModes'];
  recommendedMode: ArenaMap['recommendedMode'];
  bgStyle: ArenaMap['bgStyle'];
  platforms: number;
  bumpers: number;
}> = [
  { id: 'breaker-yard', name: 'Breaker Yard', prefix: 'by-', pool: 'ranked', supportedModes: ['classic'], recommendedMode: 'classic', bgStyle: 'forge', platforms: 5, bumpers: 0 },
  { id: 'crosswind-flats', name: 'Crosswind Flats', prefix: 'cf-', pool: 'ranked', supportedModes: ['classic', 'koth'], recommendedMode: 'classic', bgStyle: 'mesa', platforms: 4, bumpers: 0 },
  { id: 'the-lift', name: 'The Lift', prefix: 'tl-', pool: 'casual', supportedModes: ['classic', 'survival'], recommendedMode: 'classic', bgStyle: 'forge', platforms: 7, bumpers: 0 },
  { id: 'pinball-cathedral', name: 'Pinball Cathedral', prefix: 'pc-', pool: 'casual', supportedModes: ['arcade', 'classic'], recommendedMode: 'arcade', bgStyle: 'reactor', platforms: 6, bumpers: 8 },
  { id: 'the-pit', name: 'The Pit', prefix: 'tp-', pool: 'casual', supportedModes: ['classic', 'koth'], recommendedMode: 'classic', bgStyle: 'forge', platforms: 6, bumpers: 0 },
  { id: 'pipeworks', name: 'Pipeworks', prefix: 'pw-', pool: 'casual', supportedModes: ['classic', 'koth'], recommendedMode: 'classic', bgStyle: 'sky', platforms: 7, bumpers: 0 },
];

const LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

function launchMaps(): ArenaMap[] {
  return LAUNCH_PACK.map((spec) => {
    const map = BUILTIN_MAPS.find((m) => m.id === spec.id);
    assert.ok(map, `launch map ${spec.id} must be in BUILTIN_MAPS`);
    return map;
  });
}

/** Top surface y of a platform at a given x (angle-aware, base position). */
function platformTopAt(p: ArenaMap['platforms'][number], x: number): number {
  return p.y - p.h / 2 - Math.tan(p.angle) * (x - p.x);
}

test('launch pack: all six maps load with unique ids and names', () => {
  const maps = launchMaps();
  assert.equal(maps.length, 6);
  const ids = new Set(BUILTIN_MAPS.map((m) => m.id));
  assert.equal(ids.size, BUILTIN_MAPS.length, 'builtin map ids must be unique');
  const names = new Set(BUILTIN_MAPS.map((m) => m.name));
  assert.equal(names.size, BUILTIN_MAPS.length, 'builtin map names must be unique');
  for (const [i, map] of maps.entries()) {
    const spec = LAUNCH_PACK[i];
    assert.equal(map.name, spec.name);
    assert.equal(map.author, 'KnobCore');
    assert.equal(map.version, '1.0.0');
    assert.ok(map.changelog.trim().length > 0, `${map.id} needs a changelog`);
    assert.deepEqual(map.bounds, { width: ARENA_WIDTH, height: ARENA_HEIGHT });
  }
});

test('launch pack: pool, modes and bgStyle match the plan slate', () => {
  const validBg: ArenaMap['bgStyle'][] = ['slate_grid', 'glacier', 'forge', 'reactor', 'sky', 'mesa'];
  for (const [i, map] of launchMaps().entries()) {
    const spec = LAUNCH_PACK[i];
    assert.equal(map.pool, spec.pool, `${map.id} pool`);
    assert.deepEqual(map.supportedModes, spec.supportedModes, `${map.id} supportedModes`);
    assert.equal(map.recommendedMode, spec.recommendedMode, `${map.id} recommendedMode`);
    assert.equal(map.bgStyle, spec.bgStyle, `${map.id} bgStyle`);
    assert.ok(validBg.includes(map.bgStyle), `${map.id} bgStyle must be a known style`);
    assert.ok(map.supportedModes.includes(map.recommendedMode), `${map.id} recommendedMode must be supported`);
  }
});

test('launch pack: platform/bumper budgets and per-map id prefixes', () => {
  for (const [i, map] of launchMaps().entries()) {
    const spec = LAUNCH_PACK[i];
    assert.ok(map.platforms.length <= 10, `${map.id} has ${map.platforms.length} platforms (cap ~10)`);
    assert.ok(map.bumpers.length <= 8, `${map.id} has ${map.bumpers.length} bumpers (cap ~8)`);
    assert.equal(map.platforms.length, spec.platforms, `${map.id} platform count`);
    assert.equal(map.bumpers.length, spec.bumpers, `${map.id} bumper count`);
    const ids = [
      ...map.platforms.map((p) => p.id),
      ...map.zones.map((z) => z.id),
      ...map.joints.map((j) => j.id),
      ...map.bumpers.map((b) => b.id),
      ...map.triggers.map((t) => t.id),
    ];
    assert.equal(new Set(ids).size, ids.length, `${map.id} element ids must be unique`);
    for (const id of ids) assert.ok(id.startsWith(spec.prefix), `${map.id} element ${id} must use prefix ${spec.prefix}`);
    for (const p of map.platforms) {
      assert.ok(p.x - p.w / 2 >= 0 && p.x + p.w / 2 <= ARENA_WIDTH, `${map.id} platform ${p.id} x-range`);
      assert.ok(p.y - p.h / 2 >= 0 && p.y + p.h / 2 <= ARENA_HEIGHT, `${map.id} platform ${p.id} y-range`);
    }
  }
});

test('launch pack: every spawn is in bounds and stands on a platform', () => {
  for (const map of launchMaps()) {
    assert.equal(map.spawns.length, 4, `${map.id} needs 4 spawns`);
    assert.equal(map.spawns.filter((s) => s.team === 1).length, 2, `${map.id} needs 2 team-1 spawns`);
    assert.equal(map.spawns.filter((s) => s.team === 2).length, 2, `${map.id} needs 2 team-2 spawns`);
    for (const s of map.spawns) {
      assert.ok(s.x >= 0 && s.x <= ARENA_WIDTH && s.y >= 0 && s.y <= ARENA_HEIGHT, `${map.id} spawn ${s.id} in bounds`);
      const standing = map.platforms.some((p) => {
        if (Math.abs(s.x - p.x) > p.w / 2 + 5) return false;
        const top = platformTopAt(p, s.x);
        return s.y <= top && s.y >= top - 90;
      });
      assert.ok(standing, `${map.id} spawn ${s.id} (${s.x},${s.y}) must stand on/just above a platform`);
    }
  }
});

test('launch pack: every objective is in bounds and near a platform', () => {
  for (const map of launchMaps()) {
    for (const o of map.objectives) {
      assert.ok(o.x >= 0 && o.x <= ARENA_WIDTH && o.y >= 0 && o.y <= ARENA_HEIGHT, `${map.id} objective ${o.type} in bounds`);
      const near = map.platforms.some((p) => Math.hypot(p.x - o.x, p.y - o.y) <= 250);
      assert.ok(near, `${map.id} objective ${o.type} must sit near a platform`);
    }
  }
});

test('launch pack: per-map mechanics match the plan', () => {
  const byId = (id: string): ArenaMap => {
    const map = launchMaps().find((m) => m.id === id);
    assert.ok(map, `launch map ${id} must exist`);
    return map;
  };

  // N1: one breakable bridge, nothing else.
  const yard = byId('breaker-yard');
  assert.equal(yard.platforms.filter((p) => p.material === 'breakable').length, 1);
  assert.equal(yard.zones.length, 0);
  assert.equal(yard.bumpers.length, 0);
  assert.equal(yard.joints.length, 0);

  // N2: two horizontal wind lanes, opposite directions; super-bounce strip;
  // recovery updraft below the strip (gate fix 2026-12-07 — the strip alone
  // left bots no way back once below it: recovery was 0.9%).
  const flats = byId('crosswind-flats');
  const winds = flats.zones.filter((z) => z.type === 'wind');
  const lanes = winds.filter((z) => z.fy === 0);
  assert.equal(lanes.length, 2);
  assert.ok(lanes[0].fx * lanes[1].fx < 0, 'wind lanes push opposite ways');
  assert.ok(winds.some((z) => z.fy < 0), 'recovery updraft below the strip');
  assert.ok(flats.platforms.some((p) => p.material === 'super_bounce'));

  // N3: two Y movers on opposite phases (negative moveSpeed = anti-phase).
  const lift = byId('the-lift');
  const movers = lift.platforms.filter((p) => p.moveAxis === 'y');
  assert.equal(movers.length, 2);
  assert.ok(movers[0].moveSpeed !== undefined && movers[1].moveSpeed !== undefined);
  assert.ok((movers[0].moveSpeed as number) * (movers[1].moveSpeed as number) < 0, 'lifts run anti-phase');
  assert.ok(lift.zones.some((z) => z.type === 'wind' && z.fy < 0), 'centre updraft');

  // N4: arcade chaos — advanced physics, 8 bumpers, exactly 2 explosive, hyper bounce
  // (gate fix round 2: taming sv_bounce to 0.9 backfired — median 101.7s -> 120s.
  // The bumpers ARE the KO pressure; launch goes up, not down.)
  const pinball = byId('pinball-cathedral');
  assert.equal(pinball.advancedPhysics, true);
  assert.equal(pinball.bumpers.filter((b) => b.explosive).length, 2);
  assert.ok((pinball.physicsOverrides?.sv_bounce ?? 0) > 1, 'hyper-bounce sv_bounce override');

  // N5: super-bounce well floor, standard walls (sticky glues bots mid-air — the
  // 100ms coyote window expires while clinging, so a bot can never jump off;
  // the climb is human-only and the floor bounce is the bot exit), breakable
  // cover, hill at the bottom.
  const pit = byId('the-pit');
  assert.ok(pit.platforms.some((p) => p.material === 'super_bounce'));
  assert.equal(pit.platforms.filter((p) => p.material === 'sticky').length, 0);
  assert.equal(pit.platforms.filter((p) => p.material === 'breakable').length, 1);
  const hill = pit.objectives.find((o) => o.type === 'koth_hill');
  assert.ok(hill, 'The Pit needs a KotH hill');
  const rimTop = Math.min(...pit.platforms.filter((p) => p.id.startsWith('tp-rim')).map((p) => p.y - p.h / 2));
  assert.ok(hill.y > rimTop, 'KotH hill sits below rim level, at the bottom of the pit');

  // N6: bouncy pipe columns (the rim merged into the pipe top — the pipes are the
  // mandatory terrace->pyramid bridge), breakable crates, top-tier drift.
  const pipes = byId('pipeworks');
  assert.equal(pipes.platforms.filter((p) => p.material === 'sticky').length, 0);
  assert.equal(pipes.platforms.filter((p) => p.material === 'breakable').length, 2);
  assert.ok(pipes.platforms.some((p) => p.material === 'bouncy'));
  assert.ok(pipes.zones.some((z) => z.type === 'wind' && z.fy === 0), 'gentle sideways drift');
});

test('launch pack: headless bot smoke — 2 bots, 6 seconds, no throw, players stay sane', () => {
  for (const map of launchMaps()) {
    const config: MatchConfig = {
      mode: map.recommendedMode,
      advancedPhysics: map.advancedPhysics,
      arcadeModifier: 'none',
      physicsPreset: 'map_default',
      ranked: false,
      stocks: 3,
      timeLimitSec: 120,
      region: 'NA-East',
    };
    const state = createMatchState(map, config, [
      { id: 'b1', name: 'B1', isHuman: false, aiPolicy: 'brawler', team: 0, loadout: LOADOUT },
      { id: 'b2', name: 'B2', isHuman: false, aiPolicy: 'acrobat', team: 0, loadout: LOADOUT },
    ]);
    const acc = { current: 0 };
    for (let tick = 0; tick < 360; tick++) {
      const inputs: Record<string, PlayerInput> = {};
      for (const pl of state.players) inputs[pl.id] = computeAiInput(state, pl);
      stepMatchFixed(state, 1 / 60, inputs, acc);
    }
    assert.equal(state.players.length, 2, `${map.id} keeps both players`);
    for (const pl of state.players) {
      assert.ok(Number.isFinite(pl.x) && Number.isFinite(pl.y), `${map.id} player position must stay finite`);
      assert.ok(pl.x >= -200 && pl.x <= ARENA_WIDTH + 200, `${map.id} player x ${pl.x} roughly in bounds`);
      assert.ok(pl.y >= -300 && pl.y <= ARENA_HEIGHT + 300, `${map.id} player y ${pl.y} roughly in bounds`);
    }
  }
});

/**
 * Map Pack 2 (Helper board task 224): the three maps from the maps
 * extension plan §4.4 — Twin Docks, The Crucible, Night Shift.
 * Structural checks + a light headless bot smoke per map, following the
 * Launch Pack test pattern. The §3.3 bot-playtest gate lives in
 * bot-playtest.ts (task 223); these tests prove the maps load, are
 * well-formed, and run — not that they are fun. Also covers the
 * per-map survival tuning (§2.3): two optional fields replacing the
 * hardcoded shrink/rise rates at physics.ts:961-962.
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

const MAP_PACK_2: Array<{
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
  { id: 'twin-docks', name: 'Twin Docks', prefix: 'td-', pool: 'casual', supportedModes: ['ctf', 'classic'], recommendedMode: 'ctf', bgStyle: 'slate_grid', platforms: 5, bumpers: 0 },
  { id: 'the-crucible', name: 'The Crucible', prefix: 'cr-', pool: 'casual', supportedModes: ['survival', 'classic'], recommendedMode: 'survival', bgStyle: 'forge', platforms: 4, bumpers: 1 },
  { id: 'night-shift', name: 'Night Shift', prefix: 'ns-', pool: 'casual', supportedModes: ['classic', 'koth'], recommendedMode: 'classic', bgStyle: 'slate_grid', platforms: 5, bumpers: 2 },
];

const LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

function packMaps(): ArenaMap[] {
  return MAP_PACK_2.map((spec) => {
    const map = BUILTIN_MAPS.find((m) => m.id === spec.id);
    assert.ok(map, `pack 2 map ${spec.id} must be in BUILTIN_MAPS`);
    return map;
  });
}

/** Top surface y of a platform at a given x (angle-aware, base position). */
function platformTopAt(p: ArenaMap['platforms'][number], x: number): number {
  return p.y - p.h / 2 - Math.tan(p.angle) * (x - p.x);
}

test('map pack 2: all three maps load with unique ids and names', () => {
  const maps = packMaps();
  assert.equal(maps.length, 3);
  const ids = new Set(BUILTIN_MAPS.map((m) => m.id));
  assert.equal(ids.size, BUILTIN_MAPS.length, 'builtin map ids must be unique');
  const names = new Set(BUILTIN_MAPS.map((m) => m.name));
  assert.equal(names.size, BUILTIN_MAPS.length, 'builtin map names must be unique');
  for (const [i, map] of maps.entries()) {
    const spec = MAP_PACK_2[i];
    assert.equal(map.name, spec.name);
    assert.equal(map.author, 'KnobCore');
    assert.equal(map.version, '1.0.0');
    assert.ok(map.changelog.trim().length > 0, `${map.id} needs a changelog`);
    assert.deepEqual(map.bounds, { width: ARENA_WIDTH, height: ARENA_HEIGHT });
  }
});

test('map pack 2: pool, modes and bgStyle match the plan slate', () => {
  const validBg: ArenaMap['bgStyle'][] = ['slate_grid', 'glacier', 'forge', 'reactor', 'sky', 'mesa'];
  for (const [i, map] of packMaps().entries()) {
    const spec = MAP_PACK_2[i];
    assert.equal(map.pool, spec.pool, `${map.id} pool`);
    assert.deepEqual(map.supportedModes, spec.supportedModes, `${map.id} supportedModes`);
    assert.equal(map.recommendedMode, spec.recommendedMode, `${map.id} recommendedMode`);
    assert.equal(map.bgStyle, spec.bgStyle, `${map.id} bgStyle`);
    assert.ok(validBg.includes(map.bgStyle), `${map.id} bgStyle must be a known style`);
    assert.ok(map.supportedModes.includes(map.recommendedMode), `${map.id} recommendedMode must be supported`);
  }
});

test('map pack 2: platform/bumper budgets and per-map id prefixes', () => {
  for (const [i, map] of packMaps().entries()) {
    const spec = MAP_PACK_2[i];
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

test('map pack 2: every spawn is in bounds and stands on a platform', () => {
  for (const map of packMaps()) {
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

test('map pack 2: every objective is in bounds and near a platform', () => {
  for (const map of packMaps()) {
    for (const o of map.objectives) {
      assert.ok(o.x >= 0 && o.x <= ARENA_WIDTH && o.y >= 0 && o.y <= ARENA_HEIGHT, `${map.id} objective ${o.type} in bounds`);
      const near = map.platforms.some((p) => Math.hypot(p.x - o.x, p.y - o.y) <= 250);
      assert.ok(near, `${map.id} objective ${o.type} must sit near a platform`);
    }
  }
});

test('map pack 2: per-map mechanics match the plan', () => {
  const byId = (id: string): ArenaMap => {
    const map = packMaps().find((m) => m.id === id);
    assert.ok(map, `pack 2 map ${id} must exist`);
    return map;
  };

  // Twin Docks: mirror docks, one breakable mid-bridge, centre river that
  // reverses on a timer trigger (the dormant timer + reverse_wind
  // primitives, first use), rescue jet under the gap.
  const docks = byId('twin-docks');
  assert.equal(docks.platforms.filter((p) => p.material === 'breakable').length, 1);
  const bridge = docks.platforms.find((p) => p.tag === 'mid-bridge');
  assert.ok(bridge, 'Twin Docks needs the mid-bridge');
  assert.equal(bridge.material, 'breakable');
  assert.equal(bridge.moveAxis, 'y', 'bridge bobs to break the static wedge');
  const river = docks.zones.find((z) => z.tag === 'river');
  assert.ok(river, 'Twin Docks needs the river zone');
  assert.equal(river.type, 'wind');
  assert.ok(river.fx !== 0 && river.fy === 0, 'river pushes horizontally only');
  const jet = docks.zones.find((z) => z.tag === 'dock-rescue');
  assert.ok(jet && jet.fy <= -1400, 'rescue jet under the gap');
  assert.equal(docks.triggers.length, 1);
  const trig = docks.triggers[0];
  assert.equal(trig.event, 'timer');
  assert.equal(trig.action, 'reverse_wind');
  assert.equal(trig.targetTag, 'river');
  assert.equal(trig.intervalSec, 8);
  // Mirror symmetry: docks and ledges mirror across x=640.
  const dockL = docks.platforms.find((p) => p.id === 'td-dock-l');
  const dockR = docks.platforms.find((p) => p.id === 'td-dock-r');
  assert.ok(dockL && dockR);
  assert.equal(dockL.x + dockR.x, 1280, 'docks mirror across the centre line');
  assert.equal(dockL.y, dockR.y);
  const flag = docks.objectives.find((o) => o.type === 'ctf_flag');
  assert.ok(flag, 'Twin Docks needs a centre CTF flag');
  assert.equal(flag.x, 640);
  assert.equal(docks.objectives.filter((o) => o.type === 'ctf_goal_a').length, 1);
  assert.equal(docks.objectives.filter((o) => o.type === 'ctf_goal_b').length, 1);

  // The Crucible: a ring of breakable platforms around one central bumper,
  // no zones, per-map survival tuning. No recovery tools by design, so the
  // §3.3 recovery gate is skipped for this map (breakable ring + bumper).
  const crucible = byId('the-crucible');
  assert.equal(crucible.platforms.filter((p) => p.material === 'breakable').length, 4);
  assert.equal(crucible.zones.length, 0);
  assert.equal(crucible.bumpers.length, 1);
  assert.equal(crucible.bumpers[0].x, 640);
  assert.equal(crucible.survivalShrinkRate, 10);
  assert.equal(crucible.survivalRiseRate, 6.5);
  assert.equal(crucible.physicsOverrides?.sv_knob_hit_mult, 1.0, 'softer knob hits for longer brawls');
  assert.equal(crucible.bumpers[0].impulse, 280, 'tamer bumper for longer brawls');
  assert.equal(crucible.bumpers[0].y, 490, 'bumper sits at the ring centre');
  for (const p of crucible.platforms) assert.equal(p.breakableHp, 500, 'ring hp 500 so the floor survives the brawl');
  const mids = crucible.platforms.filter((p) => p.id.startsWith('cr-mid'));
  assert.equal(mids.length, 2);
  for (const m of mids) assert.equal(m.w, 320, 'wide mids for more safe floor');
  assert.equal(crucible.platforms.find((p) => p.id === 'cr-bottom')?.w, 360, 'wide bottom for more safe floor');
  const top = crucible.platforms.find((p) => p.id === 'cr-top');
  assert.ok(top, 'The Crucible needs the top platform');
  assert.equal(top.moveAxis, 'y', 'top platform bobs to break the chest-to-chest shove');
  assert.deepEqual(crucible.spawns.map((s) => s.team), [1, 2, 1, 2], 'spawn order pairs top+bottom vs mid+mid');

  // Night Shift: split boardroom table + breakable leaf over the gap,
  // desk-height platforms, water-cooler bumpers. Round 4: no partitions
  // and no rescue jet - the map declares no recovery tools.
  const shift = byId('night-shift');
  const tables = shift.platforms.filter((p) => p.id.startsWith('ns-table'));
  assert.equal(tables.length, 2);
  const leaf = shift.platforms.find((p) => p.tag === 'table-leaf');
  assert.ok(leaf && leaf.material === 'breakable', 'Night Shift needs the breakable table leaf');
  const desks = shift.platforms.filter((p) => p.id.startsWith('ns-desk'));
  assert.equal(desks.length, 2);
  assert.equal(shift.platforms.filter((p) => p.id.startsWith('ns-part')).length, 0, 'partitions removed round 4');
  assert.equal(shift.zones.length, 0, 'no rescue jet: the map declares no recovery tools');
  const coolers = shift.bumpers.filter((b) => b.id.startsWith('ns-cooler'));
  assert.equal(coolers.length, 2, 'Night Shift needs two mirrored water-cooler bumpers');
  assert.equal(coolers[0].x + coolers[1].x, 1280, 'coolers mirror across the centre line');
  const hill = shift.objectives.find((o) => o.type === 'koth_hill');
  assert.ok(hill, 'Night Shift needs a KotH hill over the leaf');
});

/** Step a match for `seconds` at 60 Hz with 2 bots driving. */
function stepSeconds(map: ArenaMap, mode: ArenaMap['recommendedMode'], seconds: number) {
  const config: MatchConfig = {
    mode,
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
  for (let tick = 0; tick < seconds * 60; tick++) {
    const inputs: Record<string, PlayerInput> = {};
    for (const pl of state.players) inputs[pl.id] = computeAiInput(state, pl);
    stepMatchFixed(state, 1 / 60, inputs, acc);
  }
  return state;
}

test('map pack 2: per-map survival tuning drives the shrink and rise', () => {
  const crucible = packMaps().find((m) => m.id === 'the-crucible');
  assert.ok(crucible);
  const state = stepSeconds(crucible, 'survival', 10);
  // timeElapsed trails wall ticks (hitstop freezes the match clock), so
  // assert the implied rates from the state's own clock, not wall time:
  // radius 680 - elapsed*10, rise 755 - elapsed*6.5.
  assert.ok(state.timeElapsed > 1, 'survival clock must advance');
  assert.ok(Math.abs((680 - state.survivalRadius) / state.timeElapsed - 10) < 0.05, `crucible shrink rate should be 10, got ${(680 - state.survivalRadius) / state.timeElapsed}`);
  assert.ok(Math.abs((ARENA_HEIGHT + 35 - state.hazardRiseY) / state.timeElapsed - 6.5) < 0.05, `crucible rise rate should be 6.5, got ${(ARENA_HEIGHT + 35 - state.hazardRiseY) / state.timeElapsed}`);
});

test('map pack 2: maps without survival tuning keep the default rates', () => {
  const caldera = BUILTIN_MAPS.find((m) => m.id === 'acid-caldera');
  assert.ok(caldera);
  assert.equal(caldera.survivalShrinkRate, undefined);
  const state = stepSeconds(caldera, 'survival', 10);
  // Same implied-rate check at the defaults: radius 680 - elapsed*7.2,
  // rise 755 - elapsed*4.5.
  assert.ok(state.timeElapsed > 1, 'survival clock must advance');
  assert.ok(Math.abs((680 - state.survivalRadius) / state.timeElapsed - 7.2) < 0.05, `caldera shrink rate should be 7.2, got ${(680 - state.survivalRadius) / state.timeElapsed}`);
  assert.ok(Math.abs((ARENA_HEIGHT + 35 - state.hazardRiseY) / state.timeElapsed - 4.5) < 0.05, `caldera rise rate should be 4.5, got ${(ARENA_HEIGHT + 35 - state.hazardRiseY) / state.timeElapsed}`);
});

test('map pack 2: headless bot smoke — 2 bots, 6 seconds, no throw, players stay sane', () => {
  for (const map of packMaps()) {
    const state = stepSeconds(map, map.recommendedMode, 6);
    assert.equal(state.players.length, 2, `${map.id} keeps both players`);
    for (const pl of state.players) {
      assert.ok(Number.isFinite(pl.x) && Number.isFinite(pl.y), `${map.id} player position must stay finite`);
      assert.ok(pl.x >= -200 && pl.x <= ARENA_WIDTH + 200, `${map.id} player x ${pl.x} roughly in bounds`);
      assert.ok(pl.y >= -300 && pl.y <= ARENA_HEIGHT + 300, `${map.id} player y ${pl.y} roughly in bounds`);
    }
  }
});

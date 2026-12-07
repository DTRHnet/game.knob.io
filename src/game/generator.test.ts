/**
 * Generator v2 tests (Helper board task 223, second half — plan §3.1).
 *
 * The grammar: archetype/slot/compatibility/theme/spawn-template
 * behaviour, seed determinism, and the structural validator. The §3.3
 * bot-playtest gate over generated candidates lives in
 * scripts/run-generator-gate.ts (docs/generator-v2-2026-12-07.md) —
 * these tests prove candidates are well-formed; the harness proves
 * they are playable.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ARENA_HEIGHT, ARENA_WIDTH, generateProceduralMap } from './maps';
import {
  ARCHETYPES,
  GENERATOR_THEMES,
  allowedMaterialsFor,
  generateCandidate,
  generateMapV2,
  listArchetypes,
  validateGeneratedMap,
  type GeneratorArchetypeId,
} from './generator';
import { createMatchState, stepMatchFixed } from './physics';
import { computeAiInput } from './ai';
import type {
  CosmeticLoadout,
  MatchConfig,
  PlayerInput,
  SurfaceMaterial,
} from './types';

const ARCHETYPE_IDS = ARCHETYPES.map((a) => a.id);
const SEEDS = ['gen2-t1', 'gen2-t2', 'gen2-t3'];

const LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

test('generator is deterministic: same seed re-generates the identical map', () => {
  for (const id of ARCHETYPE_IDS) {
    const a = generateMapV2('gen2-det-1', { archetype: id });
    const b = generateMapV2('gen2-det-1', { archetype: id });
    assert.deepEqual(a, b, `${id} must be deterministic`);
    const c = generateCandidate('gen2-det-1', { archetype: id });
    const d = generateCandidate('gen2-det-1', { archetype: id });
    assert.equal(c.meta.archetype, d.meta.archetype);
    assert.equal(c.meta.theme, d.meta.theme);
    assert.equal(c.meta.secondary, d.meta.secondary);
    assert.equal(c.meta.trigger, d.meta.trigger);
  }
  const other = generateMapV2('gen2-det-2', { archetype: 'duel-floor' });
  const base = generateMapV2('gen2-det-1', { archetype: 'duel-floor' });
  assert.notEqual(other.id, base.id);
  assert.notDeepEqual(other.platforms, base.platforms);
});

test('every archetype validates clean across seeds, modes and physics', () => {
  for (const id of ARCHETYPE_IDS) {
    for (const seed of SEEDS) {
      for (const opts of [
        {},
        { advancedPhysics: true },
        { mode: 'ctf' as const },
        { mode: 'koth' as const, advancedPhysics: true },
      ]) {
        const cand = generateCandidate(seed, { archetype: id, ...opts });
        const issues = validateGeneratedMap(cand.map);
        assert.deepEqual(issues, [], `${id} seed ${seed} ${JSON.stringify(opts)}: ${JSON.stringify(issues)}`);
        assert.equal(cand.meta.attempts, 1, `${id} should validate on the first attempt`);
      }
    }
  }
});

test('generateProceduralMap keeps its v1 signature and now returns a v2 candidate', () => {
  const a = generateProceduralMap('2026-11-12', 'daily', 'classic', true);
  const b = generateProceduralMap('2026-11-12', 'daily', 'classic', true);
  assert.deepEqual(a.platforms, b.platforms);
  assert.ok(a.id.startsWith('gen2-'), `id ${a.id} must be a v2 id`);
  assert.equal(a.bounds.width, ARENA_WIDTH);
  assert.equal(a.bounds.height, ARENA_HEIGHT);
  assert.deepEqual(validateGeneratedMap(a), []);
  const weekly = generateProceduralMap('2026-W50', 'weekly', 'koth', true);
  assert.deepEqual(validateGeneratedMap(weekly), []);
});

test('archetype pick from the seed covers the whole library', () => {
  const seen = new Set<GeneratorArchetypeId>();
  for (let i = 1; i <= 48; i++) {
    seen.add(generateCandidate(`gen2-cov-${i}`).meta.archetype);
  }
  assert.deepEqual([...seen].sort(), [...ARCHETYPE_IDS].sort());
});

test('theme pass: one palette + motif + curated materials per map, no soup', () => {
  const allMaterials: SurfaceMaterial[] = [
    'standard', 'ice', 'bouncy', 'super_bounce', 'sticky',
    'boost', 'conveyor', 'breakable', 'soft',
  ];
  for (const theme of GENERATOR_THEMES) {
    assert.ok(allMaterials.includes(theme.materials[0]));
    for (const m of theme.materials) assert.ok(allMaterials.includes(m));
    for (const w of theme.wings) assert.ok(theme.materials.includes(w), `${theme.id} wing ${w} must be in its materials`);
  }
  for (const id of ARCHETYPE_IDS) {
    for (const seed of SEEDS) {
      const cand = generateCandidate(seed, { archetype: id });
      const theme = GENERATOR_THEMES.find((t) => t.id === cand.meta.theme);
      assert.ok(theme, `candidate theme ${cand.meta.theme} must exist`);
      assert.equal(cand.map.bgStyle, theme.bgStyle);
      assert.equal(cand.map.accent, theme.accent);
      assert.equal(cand.map.motif, theme.motif);
      const def = ARCHETYPES.find((a) => a.id === id);
      assert.ok(def);
      const allowed = allowedMaterialsFor(def, theme);
      const used = new Set(cand.map.platforms.map((p) => p.material));
      for (const m of used) {
        assert.ok(allowed.includes(m), `${id} uses ${m}, outside theme ${theme.id} + signature`);
      }
      assert.ok(used.size <= 4, `${id} uses ${used.size} materials (max 4 for a coherent theme)`);
      // Wing materials carry their per-material fields (no mislabelled slabs).
      for (const p of cand.map.platforms) {
        if (p.material === 'conveyor') assert.ok(p.conveyorSpeed !== undefined, `${id} conveyor wing needs a speed`);
        if (p.material === 'boost') assert.ok(p.boostImpulse !== undefined, `${id} boost wing needs an impulse`);
        if (p.material === 'breakable') assert.ok(p.breakableHp !== undefined, `${id} breakable wing needs HP`);
      }
    }
  }
});

test('gimmick budget: one primary + at most one secondary, at most one trigger', () => {
  for (const id of ARCHETYPE_IDS) {
    for (let i = 1; i <= 6; i++) {
      const cand = generateCandidate(`gen2-budget-${i}`, { archetype: id });
      // Builders add no joints; a joint means the joint secondary fired.
      assert.ok(cand.map.joints.length <= 1, `${id}: at most one joint`);
      assert.ok(cand.map.triggers.length <= 1, `${id}: at most one trigger`);
      if (cand.meta.secondary === null) {
        assert.equal(cand.map.joints.length, 0, `${id}: no secondary, no joint`);
        assert.ok(!cand.map.zones.some((z) => z.tag === 'gen-magnet'), `${id}: no secondary, no magnet`);
        assert.ok(!cand.map.bumpers.some((b) => b.id === 'gen-bmp-1'), `${id}: no secondary, no centre bumper`);
        assert.ok(!cand.map.zones.some((z) => z.id === 'gen-up-l'), `${id}: no secondary, no updrafts`);
      }
      if (cand.meta.trigger === null) {
        assert.equal(cand.map.triggers.length, 0, `${id}: no trigger, no trigger rows`);
      }
      assert.ok(
        cand.map.changelog.includes(`secondary: ${cand.meta.secondary ?? 'none'}`),
        'changelog records the secondary',
      );
    }
  }
});

test('trigger slots: dormant catalogue primitives fire with resolving tags', () => {
  // timer -> reverse_wind (duel-floor adds a river; air-lanes flips its low lane)
  const river = generateCandidate('gen2-trig-1', { archetype: 'duel-floor', trigger: 'timer-wind' });
  assert.equal(river.meta.trigger, 'timer-wind');
  assert.equal(river.map.triggers.length, 1);
  assert.equal(river.map.triggers[0].event, 'timer');
  assert.equal(river.map.triggers[0].action, 'reverse_wind');
  assert.ok(river.map.zones.some((z) => z.tag === 'gen-river' && z.type === 'wind'));

  const lanes = generateCandidate('gen2-trig-1', { archetype: 'air-lanes', trigger: 'timer-wind' });
  assert.equal(lanes.map.triggers[0].targetTag, 'low-lane');

  // on_break -> pulse_gravity (breakable + low-g bay)
  for (const id of ['duel-floor', 'pit', 'terraces'] as GeneratorArchetypeId[]) {
    const cand = generateCandidate('gen2-trig-1', { archetype: id, trigger: 'break-surge' });
    assert.equal(cand.meta.trigger, 'break-surge', id);
    assert.equal(cand.map.triggers[0].event, 'on_break');
    assert.equal(cand.map.triggers[0].action, 'pulse_gravity');
    assert.ok(cand.map.zones.some((z) => z.type === 'gravity' && z.tag === 'gen-lowg'), `${id} needs the low-g bay`);
    assert.deepEqual(validateGeneratedMap(cand.map), []);
  }

  // on_break -> detonate_bumpers (advanced pinball only)
  const mines = generateCandidate('gen2-trig-1', {
    archetype: 'pinball',
    trigger: 'detonate',
    advancedPhysics: true,
  });
  assert.equal(mines.meta.trigger, 'detonate');
  assert.equal(mines.map.triggers[0].action, 'detonate_bumpers');
  assert.ok(mines.map.platforms.some((p) => p.tag === 'gen-fuse'));
  assert.ok(mines.map.bumpers.some((b) => b.explosive));
  assert.deepEqual(validateGeneratedMap(mines.map), []);

  const noMines = generateCandidate('gen2-trig-1', {
    archetype: 'pinball',
    trigger: 'detonate',
    advancedPhysics: false,
  });
  assert.equal(noMines.meta.trigger, null, 'detonate needs advanced physics');
  assert.equal(noMines.map.triggers.length, 0);

  // enter_zone -> toggle_platform (tower top ledge)
  const gate = generateCandidate('gen2-trig-1', { archetype: 'tower', trigger: 'gate-switch' });
  assert.equal(gate.map.triggers[0].event, 'enter_zone');
  assert.equal(gate.map.triggers[0].action, 'toggle_platform');
  assert.equal(gate.map.triggers[0].targetTag, 'lift-top');

  // 'none' really means none
  const plain = generateCandidate('gen2-trig-1', {
    archetype: 'duel-floor',
    trigger: 'none',
    secondary: 'none',
  });
  assert.equal(plain.map.triggers.length, 0);
  assert.equal(plain.map.joints.length, 0);
});

test('secondary slots: joint needs advanced physics, magnet keeps spawn clearance', () => {
  const plain = generateCandidate('gen2-sec-1', { archetype: 'duel-floor', secondary: 'joint' });
  assert.equal(plain.meta.secondary, null, 'joint without advanced physics is skipped');
  assert.equal(plain.map.joints.length, 0);

  const hammer = generateCandidate('gen2-sec-1', {
    archetype: 'duel-floor',
    secondary: 'joint',
    advancedPhysics: true,
  });
  assert.equal(hammer.meta.secondary, 'joint');
  assert.equal(hammer.map.joints.length, 1);
  assert.deepEqual(validateGeneratedMap(hammer.map), []);

  const magnet = generateCandidate('gen2-sec-1', { archetype: 'tower', secondary: 'magnet' });
  assert.equal(magnet.meta.secondary, 'magnet');
  assert.ok(magnet.map.zones.some((z) => z.type === 'magnet'));
  assert.deepEqual(validateGeneratedMap(magnet.map), []);
});

test('every secondary x trigger combination stays in budget and validates', () => {
  // Regression: tower/air-lanes + side updrafts once built 4–5 zones
  // against a MAX_ZONES of 3 and only passed after retries — and the
  // retries silently replaced pinball candidates, so pinball never
  // appeared in the seed-coverage test. The cap is now 4 (see
  // MAX_ZONES) and the matrix below pins every combination to it.
  const secondaries = ['bumper', 'joint', 'magnet', 'updrafts', 'none'] as const;
  const triggers = ['timer-wind', 'break-surge', 'detonate', 'gate-switch', 'none'] as const;
  for (const def of ARCHETYPES) {
    for (const secondary of secondaries) {
      for (const trigger of triggers) {
        const cand = generateCandidate('gen2-matrix-1', {
          archetype: def.id,
          secondary,
          trigger,
          advancedPhysics: true,
        });
        assert.ok(cand.map.zones.length <= 4, `${def.id} ${secondary}/${trigger}: ${cand.map.zones.length} zones`);
        assert.deepEqual(validateGeneratedMap(cand.map), [], `${def.id} ${secondary}/${trigger}`);
        assert.equal(cand.meta.attempts, 1, `${def.id} ${secondary}/${trigger} should validate first try`);
      }
    }
  }
});

test('spawn templates: spawns sit on their archetype platforms, 2 per team', () => {
  for (const id of ARCHETYPE_IDS) {
    for (const seed of SEEDS) {
      const map = generateMapV2(seed, { archetype: id });
      assert.equal(map.spawns.filter((s) => s.team === 1).length, 2, `${id} team 1`);
      assert.equal(map.spawns.filter((s) => s.team === 2).length, 2, `${id} team 2`);
      for (const s of map.spawns) {
        const top = map.platforms
          .filter((p) => Math.abs(s.x - p.x) <= p.w / 2 + 15)
          .map((p) => p.y - p.h / 2);
        const below = top.filter((t) => t - s.y >= 20 && t - s.y <= 120);
        assert.ok(below.length > 0, `${id} spawn ${s.id} stands on a platform`);
      }
      // No spawn at the v1 fixed y=200 template: spawns follow the platforms.
      assert.ok(map.spawns.every((s) => s.y !== 200), `${id} spawns must not use the fixed y=200 template`);
    }
  }
});

test('mirror symmetry: every off-centre spawn has a team-swapped twin', () => {
  for (const id of ARCHETYPE_IDS) {
    const map = generateMapV2('gen2-sym-1', { archetype: id });
    for (const s of map.spawns.filter((x) => x.team === 1)) {
      const twin = map.spawns.find(
        (q) => q.team === 2 && Math.abs(q.x - (ARENA_WIDTH - s.x)) < 1.5 && Math.abs(q.y - s.y) < 1.5,
      );
      assert.ok(twin, `${id} spawn ${s.id} needs a mirrored team-2 twin`);
    }
  }
});

test('ctf mode adds flag + both goals and still validates', () => {
  const map = generateMapV2('gen2-ctf-1', { mode: 'ctf', archetype: 'duel-floor' });
  assert.ok(map.objectives.some((o) => o.type === 'ctf_flag'), 'ctf flag present');
  assert.ok(map.objectives.some((o) => o.type === 'ctf_goal_a'), 'goal A present');
  assert.ok(map.objectives.some((o) => o.type === 'ctf_goal_b'), 'goal B present');
  assert.ok(map.supportedModes.includes('ctf'));
  assert.deepEqual(validateGeneratedMap(map), []);
});

test('validator catches the structural breaks it is supposed to catch', () => {
  const good = generateMapV2('gen2-val-1', { archetype: 'duel-floor' });
  assert.deepEqual(validateGeneratedMap(good), []);

  const noSpawnPlatform = structuredClone(good);
  noSpawnPlatform.spawns[0] = { ...noSpawnPlatform.spawns[0], x: 640, y: 100 };
  assert.ok(
    validateGeneratedMap(noSpawnPlatform).some((i) => i.rule === 'spawns'),
    'a spawn floating in mid-air must fail',
  );

  const hazardSpawn = structuredClone(good);
  hazardSpawn.bumpers.push({
    id: 'val-bmp',
    x: hazardSpawn.spawns[0].x,
    y: hazardSpawn.spawns[0].y,
    radius: 20,
    impulse: 400,
    explosive: true,
    cooldown: 3.5,
  });
  assert.ok(
    validateGeneratedMap(hazardSpawn).some((i) => i.rule === 'spawn-safety'),
    'an explosive bumper on a spawn must fail',
  );

  const brokenTrigger = structuredClone(good);
  brokenTrigger.triggers.push({
    id: 'val-trig',
    name: 'Broken',
    event: 'on_break',
    sourceTag: 'no-such-tag',
    action: 'pulse_gravity',
    targetTag: 'also-no-such-tag',
    cooldownSec: 4,
  });
  assert.ok(
    validateGeneratedMap(brokenTrigger).some((i) => i.rule === 'triggers'),
    'an unresolvable trigger must fail',
  );

  const tooManyPlatforms = structuredClone(good);
  while (tooManyPlatforms.platforms.length <= 10) {
    tooManyPlatforms.platforms.push({ ...tooManyPlatforms.platforms[0], id: `val-p${tooManyPlatforms.platforms.length}` });
  }
  assert.ok(
    validateGeneratedMap(tooManyPlatforms).some((i) => i.rule === 'budget'),
    'over the platform budget must fail',
  );
});

test('library + theme tables are well-formed', () => {
  assert.equal(ARCHETYPES.length, 6);
  assert.equal(listArchetypes().length, 6);
  assert.deepEqual(
    listArchetypes().map((a) => a.id).sort(),
    ['air-lanes', 'duel-floor', 'pinball', 'pit', 'terraces', 'tower'],
  );
  assert.equal(GENERATOR_THEMES.length, 6);
  for (const a of ARCHETYPES) {
    assert.ok(a.themes.includes(a.defaultTheme), `${a.id} default theme must be allowed`);
    assert.ok(a.supportedModes.length > 0, `${a.id} needs supported modes`);
  }
  for (const map of [generateMapV2('gen2-bounds-1', { archetype: 'pit' })]) {
    assert.equal(map.bounds.width, ARENA_WIDTH);
    assert.equal(map.bounds.height, ARENA_HEIGHT);
  }
});

test('generated maps run headless bot matches without throwing', () => {
  for (const id of ['duel-floor', 'pinball'] as GeneratorArchetypeId[]) {
    const map = generateMapV2('gen2-smoke-1', { archetype: id, advancedPhysics: true });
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
      for (const p of state.players) inputs[p.id] = computeAiInput(state, p);
      stepMatchFixed(state, 1 / 60, inputs, acc);
    }
    assert.ok(state.players.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), `${id} players stay finite`);
  }
});

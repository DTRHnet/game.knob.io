/**
 * Bot variety (game/bots): fun distinct names, stratified randomized
 * skill, archetype levers — and a BotBrain that perceives late,
 * re-plans slowly, and fumbles in proportion to its (lack of) skill.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAiInput } from './ai';
import {
  BOT_ARCHETYPES,
  BOT_LOADOUTS,
  BOT_NAMES,
  BotBrain,
  drawBotCast,
  leversFor,
  makePersonality,
  type BotPersonality,
} from './bots';
import { BUILTIN_MAPS } from './maps';
import { RoomMatch } from './matchroom';
import { createMatchState, type PlayerSeed } from './physics';
import type {
  LobbyRoomSummary,
  MatchState,
  PlayerInput,
  PlayerState,
} from './types';

const MAP = BUILTIN_MAPS.find((m) => m.id === 'glacier-spire') ?? BUILTIN_MAPS[0];
const DT_MS = 1000 / 120;

function makeState(bots: BotPersonality[]): MatchState {
  const seeds: PlayerSeed[] = [
    {
      id: 'human-1',
      name: 'Tester',
      isHuman: true,
      aiPolicy: 'brawler',
      team: 0,
      loadout: BOT_LOADOUTS[0],
    },
    ...bots.map((p) => ({
      id: `bot-${p.archetype}`,
      name: p.name,
      isHuman: false,
      aiPolicy: p.policy,
      team: 0 as const,
      loadout: p.loadout,
    })),
  ];
  return createMatchState(
    MAP,
    {
      mode: 'classic',
      advancedPhysics: false,
      arcadeModifier: 'none',
      physicsPreset: 'map_default',
      ranked: false,
      stocks: 3,
      timeLimitSec: 120,
      region: 'NA-East',
    },
    seeds
  );
}

function botOf(state: MatchState): PlayerState {
  return state.players.find((p) => !p.isHuman) ?? state.players[1];
}

function sameInput(a: PlayerInput, b: PlayerInput): boolean {
  return (
    a.left === b.left &&
    a.right === b.right &&
    a.up === b.up &&
    a.down === b.down &&
    a.heavy === b.heavy &&
    a.emote === b.emote &&
    a.spinLeft === b.spinLeft &&
    a.spinRight === b.spinRight &&
    a.aimAngle === b.aimAngle
  );
}

/** A personality with every lever neutralised, for exact comparisons. */
function neutralPersonality(over: Partial<BotPersonality>): BotPersonality {
  return {
    ...makePersonality('Neutral', 'duelist', 0.5, BOT_LOADOUTS[0], 5),
    reactionMs: 0,
    decisionMs: 0,
    noise: 0,
    aimJitterRad: 0,
    ...over,
  };
}

test('name pool is generous, unique and non-empty', () => {
  assert.ok(BOT_NAMES.length >= 60, `pool has ${BOT_NAMES.length} names`);
  assert.equal(new Set(BOT_NAMES).size, BOT_NAMES.length);
  for (const n of BOT_NAMES) assert.ok(n.trim().length >= 3, `name "${n}"`);
});

test('cast draw is deterministic per seed', () => {
  const a = drawBotCast(42, 3);
  const b = drawBotCast(42, 3);
  assert.deepEqual(
    a.map((p) => [p.name, p.archetype, p.skill]),
    b.map((p) => [p.name, p.archetype, p.skill])
  );
  const c = drawBotCast(43, 3);
  assert.notDeepEqual(
    a.map((p) => p.name),
    c.map((p) => p.name)
  );
});

test('cast names are distinct and never steal a human name', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const cast = drawBotCast(seed, 4, ['Ham Solo', 'Tester']);
    const names = cast.map((p) => p.name);
    assert.equal(new Set(names).size, names.length, `seed ${seed}`);
    assert.ok(!names.includes('Ham Solo'), `seed ${seed}`);
    assert.ok(!names.includes('Tester'), `seed ${seed}`);
  }
});

test('cast archetypes are distinct while seats allow', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const three = drawBotCast(seed, 3).map((p) => p.archetype);
    assert.equal(new Set(three).size, 3, `seed ${seed}`);
    const four = drawBotCast(seed, 4).map((p) => p.archetype);
    assert.equal(new Set(four).size, 4, `seed ${seed}`);
    for (const a of four) assert.ok(BOT_ARCHETYPES.includes(a));
  }
});

test('skill draw is stratified: every cast spans weak to strong', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const cast = drawBotCast(seed, 3);
    const skills = cast.map((p) => p.skill);
    for (const s of skills) assert.ok(s >= 0.03 && s <= 0.99, `seed ${seed}: ${s}`);
    const lo = Math.min(...skills);
    const hi = Math.max(...skills);
    assert.ok(lo < 0.45, `seed ${seed}: weakest ${lo}`);
    assert.ok(hi > 0.55, `seed ${seed}: strongest ${hi}`);
    assert.ok(hi - lo >= 0.18, `seed ${seed}: spread ${hi - lo}`);
  }
});

test('cast loadouts are distinct within a match', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const cast = drawBotCast(seed, 3);
    const keys = cast.map(
      (p) => `${p.loadout.color}|${p.loadout.skin}|${p.loadout.emote}`
    );
    assert.equal(new Set(keys).size, keys.length, `seed ${seed}`);
  }
});

test('levers tighten monotonically with skill and stay in bounds', () => {
  for (const archetype of BOT_ARCHETYPES) {
    const weak = leversFor(0.08, archetype);
    const strong = leversFor(0.95, archetype);
    assert.ok(strong.reactionMs < weak.reactionMs, archetype);
    assert.ok(strong.decisionMs < weak.decisionMs, archetype);
    assert.ok(strong.noise < weak.noise, archetype);
    assert.ok(strong.aimJitterRad < weak.aimJitterRad, archetype);
    for (let s = 0; s <= 1.001; s += 0.05) {
      const l = leversFor(s, archetype);
      assert.ok(l.reactionMs >= 40 && l.reactionMs <= 500);
      assert.ok(l.decisionMs >= 35 && l.decisionMs <= 300);
      assert.ok(l.noise >= 0 && l.noise <= 0.6);
      assert.ok(l.aimJitterRad >= 0 && l.aimJitterRad <= 0.8);
    }
  }
  // The duelist is the precision archetype at equal skill.
  assert.ok(
    leversFor(0.5, 'duelist').aimJitterRad < leversFor(0.5, 'trickster').aimJitterRad
  );
  assert.ok(leversFor(0.5, 'duelist').noise < leversFor(0.5, 'rusher').noise);
});

test('brain holds its input between decisions', () => {
  const pers = makePersonality('Holdy', 'duelist', 0.5, BOT_LOADOUTS[0], 123);
  assert.ok(pers.decisionMs > 100, 'fixture needs a slow decision clock');
  const state = makeState([pers]);
  const self = botOf(state);
  const brain = new BotBrain(pers);
  const first = brain.think(state, self, DT_MS);
  const second = brain.think(state, self, DT_MS);
  assert.strictEqual(second, first, 'input is held, not recomputed');
  let later = second;
  for (let i = 0; i < 40 && later === first; i++) {
    later = brain.think(state, self, DT_MS);
  }
  assert.notStrictEqual(later, first, 'a new decision eventually lands');
});

test('a lever-free brain reproduces the raw policy output exactly', () => {
  const pers = neutralPersonality({});
  const state = makeState([pers]);
  const self = botOf(state);
  const brain = new BotBrain(pers);
  const viaBrain = brain.think(state, self, DT_MS);
  const raw = computeAiInput(state, self);
  assert.ok(sameInput(viaBrain, raw), 'no levers, no difference');
});

test('reaction delay: a slow bot chases where the opponent was', () => {
  const fast = neutralPersonality({ name: 'Fast' });
  const slow = neutralPersonality({ name: 'Slow', reactionMs: 300 });
  const state = makeState([fast]);
  const self = botOf(state);
  const human = state.players[0];
  self.x = 300;
  self.y = 300;
  human.x = 900;
  human.y = 300;

  const fastBrain = new BotBrain(fast);
  const slowBrain = new BotBrain(slow);
  // Half a second of perception history with the human on the right.
  for (let i = 0; i < 60; i++) {
    fastBrain.think(state, self, DT_MS);
    slowBrain.think(state, self, DT_MS);
  }
  // The human teleports to the left.
  human.x = 100;
  const fastNow = fastBrain.think(state, self, DT_MS);
  const slowNow = slowBrain.think(state, self, DT_MS);
  assert.equal(fastNow.left, true, 'fast bot reacts to the new position');
  assert.equal(fastNow.right, false);
  assert.equal(slowNow.right, true, 'slow bot still chases the old position');
  assert.equal(slowNow.left, false);
});

test('maximal noise visibly corrupts decisions', () => {
  const pers = neutralPersonality({
    name: 'Noisy',
    noise: 1,
    seed: 99,
  });
  const state = makeState([pers]);
  const self = botOf(state);
  const human = state.players[0];
  self.x = 300;
  self.y = 400;
  self.grounded = true;
  human.x = 360;
  human.y = 400;
  const brain = new BotBrain(pers);
  let differs = 0;
  for (let i = 0; i < 200; i++) {
    const raw = computeAiInput(state, self);
    const out = brain.think(state, self, DT_MS);
    if (!sameInput(out, raw)) differs++;
  }
  assert.ok(differs >= 5, `expected frequent corruption, saw ${differs}/200`);
});

test('RoomMatch fields the drawn cast: distinct names, recorded cast', () => {
  const room: LobbyRoomSummary = {
    code: 'KNOB-CAST',
    name: 'Cast Room',
    host: 'Alice',
    region: 'NA-West',
    skillRange: 'Open / Casual',
    mode: 'classic',
    mapId: MAP.id,
    mapName: MAP.name,
    advancedPhysics: false,
    ranked: false,
    playerCount: 1,
    maxPlayers: 4,
    isPrivate: true,
    players: [{ id: 'conn-a', name: 'Alice', color: '#F59E0B', ready: true }],
    chat: [],
  };
  const a = new RoomMatch(room, MAP, new Set(['conn-a']), { botSeed: 777 });
  assert.equal(a.botCast.length, 3);
  const botNames = a.seeds.filter((s) => !s.isHuman).map((s) => s.name);
  assert.deepEqual(botNames, a.botCast.map((p) => p.name));
  assert.equal(new Set(botNames).size, 3);
  assert.ok(!botNames.includes('Alice'));
  // The cast is visible in the live state, where the HUD reads it.
  const stateNames = a.state.players.filter((p) => !p.isHuman).map((p) => p.name);
  assert.deepEqual(stateNames, botNames);

  const b = new RoomMatch(room, MAP, new Set(['conn-a']), { botSeed: 777 });
  assert.deepEqual(
    b.botCast.map((p) => [p.name, p.archetype, p.skill]),
    a.botCast.map((p) => [p.name, p.archetype, p.skill]),
    'same seed, same cast'
  );

  // A bot-filled match actually plays: advance two seconds of sim.
  for (let i = 0; i < 240; i++) a.advance(1 / 120, i * (1000 / 120));
  const snap = a.takeSnapshot();
  assert.equal(snap.players.length, 4);
});

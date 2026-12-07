import test from 'node:test';
import assert from 'node:assert/strict';
import { BUILTIN_MAPS } from './maps';
import { RoomMatch } from './matchroom';
import {
  applySnapshot,
  buildSnapshot,
  emptyStepEvents,
  sanitizeInput,
} from './netmatch';
import { createMatchState, stepMatch, type PlayerSeed } from './physics';
import { mergeClientProfilePost, SERVER_REGION } from './profile';
import type {
  LobbyRoomSummary,
  MatchConfig,
  PlayerInput,
  PlayerProfile,
} from './types';

const MAP = BUILTIN_MAPS.find((m) => m.id === 'glacier-spire') ?? BUILTIN_MAPS[0];

const CONFIG: MatchConfig = {
  mode: 'classic',
  advancedPhysics: false,
  arcadeModifier: 'none',
  physicsPreset: 'map_default',
  ranked: false,
  stocks: 3,
  timeLimitSec: 120,
  region: 'NA-West',
};

const NEUTRAL: PlayerInput = {
  left: false,
  right: false,
  up: false,
  down: false,
  heavy: false,
  emote: false,
};

function makeRoom(): LobbyRoomSummary {
  return {
    code: 'KNOB-TEST',
    name: 'Test Room',
    host: 'Alice',
    region: 'NA-West',
    skillRange: 'Open / Casual',
    mode: 'classic',
    mapId: MAP.id,
    mapName: MAP.name,
    advancedPhysics: false,
    ranked: false,
    playerCount: 2,
    maxPlayers: 4,
    isPrivate: true,
    players: [
      { id: 'conn-a', name: 'Alice', color: '#F59E0B', ready: true },
      { id: 'conn-b', name: 'Bob', color: '#06B6D4', ready: true },
    ],
    chat: [],
  };
}

test('sanitizeInput keeps only well-formed fields', () => {
  const clean = sanitizeInput({
    left: true,
    right: 'yes',
    up: 1,
    down: false,
    heavy: true,
    emote: null,
    spinLeft: true,
    aimAngle: 1.25,
    moveX: 7,
  });
  assert.equal(clean.left, true);
  assert.equal(clean.right, false);
  assert.equal(clean.up, false);
  assert.equal(clean.heavy, true);
  assert.equal(clean.spinLeft, true);
  assert.equal(clean.aimAngle, 1.25);
  assert.equal(clean.moveX, 1); // clamped
  assert.deepEqual(sanitizeInput(null), {
    left: false,
    right: false,
    up: false,
    down: false,
    heavy: false,
    emote: false,
    spinLeft: false,
    spinRight: false,
    aimAngle: null,
    moveX: undefined,
  });
  assert.equal(sanitizeInput({ aimAngle: Number.NaN }).aimAngle, null);
});

test('snapshot roundtrip: build then apply reproduces player state', () => {
  const loadout = {
    color: '#fff',
    skin: 'ring',
    trail: 'ribbon',
    impactFx: 'shockwave',
    deathFx: 'pixel',
    emote: 'BONK!',
  } as PlayerSeed['loadout'];
  const seeds: PlayerSeed[] = [
    { id: 'a', name: 'Alice', isHuman: true, aiPolicy: 'brawler', team: 0, loadout },
    { id: 'b', name: 'Bob', isHuman: true, aiPolicy: 'brawler', team: 0, loadout },
  ];
  const source = createMatchState(MAP, CONFIG, seeds);
  const inputs: Record<string, PlayerInput> = {
    a: { ...NEUTRAL, right: true },
    b: NEUTRAL,
  };
  for (let i = 0; i < 30; i++) stepMatch(source, 1 / 120, inputs);

  const snap = buildSnapshot(source, 30, emptyStepEvents(), inputs);
  const target = createMatchState(MAP, CONFIG, seeds);
  applySnapshot(target, snap);

  for (const sp of source.players) {
    const tp = target.players.find((p) => p.id === sp.id);
    assert.ok(tp);
    assert.equal(tp.x, Math.round(sp.x * 100) / 100);
    assert.equal(tp.y, Math.round(sp.y * 100) / 100);
    assert.equal(tp.stocks, sp.stocks);
    assert.equal(tp.alive, sp.alive);
  }
  assert.equal(target.timeElapsed, Math.round(source.timeElapsed * 100) / 100);
  assert.equal(snap.players[0].input.right, true);
});

test('RoomMatch: two humans + bot backfill, inputs move players, snapshots tick', () => {
  const match = new RoomMatch(makeRoom(), MAP, new Set(['conn-a', 'conn-b']));
  assert.equal(match.state.players.length, 4); // 2 humans + 2 bots
  assert.equal(match.seats.length, 2);

  const alice = match.state.players.find((p) => p.id === 'conn-a');
  assert.ok(alice);
  const spawnX = alice.x;

  assert.equal(match.setInput('conn-a', { ...NEUTRAL, right: true }, 1), true);
  assert.equal(match.setInput('conn-b', NEUTRAL, 1), true);
  // A stale sequence number must not rewind the input.
  assert.equal(match.setInput('conn-a', { ...NEUTRAL, right: true }, 2), true);
  assert.equal(match.setInput('conn-a', NEUTRAL, 1), false);
  assert.equal(match.seats[0].lastInput.right, true);

  let maxVx = 0;
  for (let i = 0; i < 60; i++) {
    match.advance(1 / 30);
    maxVx = Math.max(maxVx, Math.abs(alice.vx));
  }
  assert.ok(match.tick >= 230, `tick advanced (${match.tick})`);
  assert.ok(maxVx > 50, `alice gained speed (${maxVx})`);
  assert.ok(alice.x > spawnX + 10, `alice moved right (${spawnX} -> ${alice.x})`);

  const snap1 = match.takeSnapshot();
  assert.equal(snap1.tick, match.tick);
  assert.equal(snap1.players.length, 4);
  const snap2 = match.takeSnapshot();
  assert.equal(snap2.events.koEvents.length, 0); // events were drained
});

test('RoomMatch: disconnected seat falls to AI after the grace period', () => {
  const match = new RoomMatch(makeRoom(), MAP, new Set(['conn-a', 'conn-b']));
  const bob = match.state.players.find((p) => p.id === 'conn-b');
  assert.ok(bob);
  const t0 = 1_000_000;
  match.setConnected('conn-b', false, t0);
  // Within grace: Bob holds his (neutral) input and stays put-ish.
  match.advance(0.5, t0 + 1000);
  const xAfterGrace = bob.x;
  // Long after grace: the AI is driving Bob, so he leaves his spawn area.
  for (let i = 0; i < 90; i++) match.advance(1 / 30, t0 + 60_000);
  const moved = Math.abs(bob.x - xAfterGrace) + Math.abs(bob.vx);
  assert.ok(moved > 5, `AI took over Bob (moved=${moved})`);

  // Rejoining under the same name reclaims the seat.
  const seat = match.rebindSeat('Bob', 'conn-b2');
  assert.ok(seat);
  assert.equal(seat.stateId, 'conn-b');
  assert.equal(match.setInput('conn-b2', { ...NEUTRAL, left: true }, 5), true);
});

test('RoomMatch: match finishes and produces per-human results', () => {
  const match = new RoomMatch(makeRoom(), MAP, new Set(['conn-a', 'conn-b']), {
    configOverrides: { timeLimitSec: 1 },
  });
  for (let i = 0; i < 90 && !match.state.finished; i++) match.advance(1 / 30);
  assert.equal(match.state.finished, true);
  assert.ok(match.results);
  assert.equal(match.results.length, 2);
  const wins = match.results.filter((r) => r.won).length;
  assert.ok(wins === 0 || wins === 1, `at most one winner (${wins})`);
  // Advancing a finished match is a no-op.
  const tick = match.tick;
  match.advance(1 / 30);
  assert.equal(match.tick, tick);
});

test('mergeClientProfilePost: forged MMR, stats and region are ignored, cosmetics apply', () => {
  const current: PlayerProfile = {
    id: 'usr-alice',
    handle: 'Alice',
    region: 'NA-West',
    mmr: 1500,
    tier: 'Gold',
    season: 'Season 1',
    matchesPlayed: 10,
    wins: 4,
    totalKnockouts: 30,
    comebackWins: 1,
    trailblazes: 0,
    rankedWins: 3,
    casualWins: 1,
    loadout: {
      color: '#F59E0B',
      skin: 'ring',
      trail: 'ribbon',
      impactFx: 'shockwave',
      deathFx: 'pixel',
      emote: 'BONK!',
    },
    mapStats: { 'glacier-spire': { name: 'Glacier Spire', played: 2, wins: 1, knockouts: 5, falls: 3 } },
  };
  const forged = {
    handle: 'Alice',
    mmr: 9999,
    wins: 999,
    totalKnockouts: 999,
    mapStats: {},
    region: 'EU-Central',
    loadout: { ...current.loadout, color: '#123456' },
  } as unknown as Partial<PlayerProfile>;

  const merged = mergeClientProfilePost(current, forged);
  assert.equal(merged.mmr, 1500);
  assert.equal(merged.wins, 4);
  assert.equal(merged.totalKnockouts, 30);
  assert.equal(merged.tier, 'Gold');
  assert.deepEqual(merged.mapStats, current.mapStats);
  assert.equal(merged.region, SERVER_REGION);
  assert.equal(merged.loadout.color, '#123456');
});

/**
 * Net-play debug overlay (plan §4.7): the stats the overlay shows —
 * server/client tick, RTT from ping/pong, and the reconciliation
 * correction size — come from the NetClient, so they are unit-tested
 * here without a browser or a live server.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_INPUT } from './input';
import { BUILTIN_MAPS } from './maps';
import { NetClient } from './netclient';
import { buildSnapshot, emptyStepEvents } from './netmatch';
import { createMatchState, type PlayerSeed } from './physics';
import type { CosmeticLoadout, MatchConfig } from './types';

const DEFAULT_LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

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

const SEEDS: PlayerSeed[] = [
  { id: 'p1', name: 'P1', isHuman: true, aiPolicy: 'brawler', team: 0, loadout: DEFAULT_LOADOUT },
  { id: 'p2', name: 'P2', isHuman: false, aiPolicy: 'acrobat', team: 0, loadout: DEFAULT_LOADOUT },
];

const NEUTRAL = EMPTY_INPUT;

function makeClient() {
  const state = createMatchState(MAP, CONFIG, SEEDS);
  const client = new NetClient('p1');
  return { state, client };
}

test('stats start empty: no tick, no RTT, no correction', () => {
  const { client } = makeClient();
  const stats = client.getNetStats();
  assert.equal(stats.serverTick, 0);
  assert.equal(stats.clientTick, 0);
  assert.equal(stats.tickLag, 0);
  assert.equal(stats.rttMs, null);
  assert.equal(stats.lastCorrectionPx, 0);
  assert.equal(stats.maxCorrectionPx, 0);
  assert.equal(stats.snapIntervalMs, 33);
});

test('recordPong measures RTT and ignores garbage', () => {
  const { client } = makeClient();
  client.recordPong(1000, 1042);
  assert.equal(client.getNetStats().rttMs, 42);
  // NaN, negative, and absurd RTTs never overwrite a good reading.
  client.recordPong(Number.NaN, 100);
  client.recordPong(5000, 4000);
  client.recordPong(0, 20000);
  assert.equal(client.getNetStats().rttMs, 42);
});

test('snapshot advances the server tick and measures the snap interval', () => {
  const { state, client } = makeClient();
  client.pushSnapshot(buildSnapshot(state, 120, emptyStepEvents(), {}), 1000);
  client.update(state, 0.016, NEUTRAL, 1000);
  assert.equal(client.getNetStats().serverTick, 120);
  client.pushSnapshot(buildSnapshot(state, 124, emptyStepEvents(), {}), 1033);
  client.update(state, 0.016, NEUTRAL, 1033);
  assert.equal(client.getNetStats().serverTick, 124);
  assert.equal(client.getNetStats().snapIntervalMs, 33);
});

test('rebase correction is recorded and clamped at 160 px', () => {
  const { state, client } = makeClient();
  const snap = buildSnapshot(state, 120, emptyStepEvents(), {});
  // Prediction drifted 200 px from the authoritative position.
  state.players[0].x += 200;
  client.pushSnapshot(snap, 1000);
  client.update(state, 0.016, NEUTRAL, 1000);
  const stats = client.getNetStats();
  assert.equal(stats.lastCorrectionPx, 160);
  assert.equal(stats.maxCorrectionPx, 160);
});

test('max correction keeps the session max across smaller rebases', () => {
  const { state, client } = makeClient();
  const snap1 = buildSnapshot(state, 120, emptyStepEvents(), {});
  state.players[0].x += 200;
  client.pushSnapshot(snap1, 1000);
  client.update(state, 0.016, NEUTRAL, 1000);
  assert.equal(client.getNetStats().maxCorrectionPx, 160);

  // Let the 160 px reconciliation offset decay to ~0 first: update()
  // undoes the live offset before measuring the next correction, so a
  // still-decaying offset would pollute the small rebase below.
  for (let i = 0; i < 4; i++) {
    client.update(state, 0.25, NEUTRAL, 1100 + i * 250);
  }
  assert.ok(client.getNetStats().maxCorrectionPx === 160);

  const snap2 = buildSnapshot(state, 300, emptyStepEvents(), {});
  const snapX = snap2.players[0].x;
  state.players[0].x = snapX + 30;
  client.pushSnapshot(snap2, 2100);
  client.update(state, 0.016, NEUTRAL, 2100);
  const stats = client.getNetStats();
  assert.ok(Math.abs(stats.lastCorrectionPx - 30) < 0.5);
  assert.equal(stats.maxCorrectionPx, 160);
});

test('tick lag is the client prediction ahead of the last snapshot', () => {
  const { state, client } = makeClient();
  client.pushSnapshot(buildSnapshot(state, 120, emptyStepEvents(), {}), 1000);
  client.update(state, 0.016, NEUTRAL, 1000);
  // No new snapshot: one max-frame step (0.25 s, 30 ticks at 120 Hz)
  // of prediction runs ahead of the server tick.
  client.update(state, 0.25, NEUTRAL, 1250);
  const stats = client.getNetStats();
  assert.equal(stats.serverTick, 120);
  assert.equal(stats.clientTick, 151);
  assert.equal(stats.tickLag, 31);
});

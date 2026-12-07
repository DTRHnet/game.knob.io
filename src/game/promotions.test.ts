/**
 * Trust-ladder promotion tests (plan §3.2, Helper board task 223).
 *
 * The registry starts empty and stays empty until a named human
 * promotes a frozen seed; the resolvers never invent a ranked map,
 * and lobby resolution regenerates the frozen seed's layout — the
 * Weekly map in a lobby plays the Weekly map, not the Daily one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PROMOTED_MAPS,
  getPromotion,
  isPromoted,
  parseGeneratedMapId,
  resolveGeneratedLobbyMap,
  resolvePromotedMap,
  type Promotion,
} from './promotions';
import { getDailyChallengeMap, getWeeklyRankedMap } from './maps';

test('registry starts empty: no generated seed is promoted', () => {
  assert.equal(PROMOTED_MAPS.length, 0);
  assert.equal(isPromoted('2026-12-07'), false);
  assert.equal(getPromotion('2026-12-07'), undefined);
});

test('resolvePromotedMap returns null for unpromoted seeds', () => {
  assert.equal(resolvePromotedMap('2026-12-07'), null);
  assert.equal(resolvePromotedMap('2026-W50', 'koth', true), null);
});

test('a promoted seed resolves deterministically (test-local promotion)', () => {
  // Test-local only: the object lives in this test, never in the
  // shipped registry. It is removed again before the test ends.
  const promo: Promotion = {
    seed: '2099-06-15',
    mode: 'classic',
    advancedPhysics: false,
    promotedBy: 'Test Human',
    promotedAt: '2026-12-07T00:00:00Z',
    gateProof: 'docs/test-gate-proof.json',
  };
  PROMOTED_MAPS.push(promo);
  try {
    assert.equal(isPromoted(promo.seed), true);
    assert.equal(getPromotion(promo.seed), promo);
    const first = resolvePromotedMap(promo.seed);
    const second = resolvePromotedMap(promo.seed);
    assert.ok(first);
    assert.deepEqual(first, second);
    assert.equal(first.pool, 'ranked');
    assert.ok(
      first.name.includes(promo.seed),
      `name carries the seed: ${first.name}`,
    );
    assert.equal(first.recommendedMode, 'classic');
    assert.equal(first.advancedPhysics, false);
  } finally {
    const i = PROMOTED_MAPS.indexOf(promo);
    if (i >= 0) PROMOTED_MAPS.splice(i, 1);
  }
  assert.equal(PROMOTED_MAPS.length, 0);
});

test('parseGeneratedMapId parses daily and weekly ids to their seeds', () => {
  const today = new Date().toISOString().slice(0, 10);
  const daily = getDailyChallengeMap();
  assert.deepEqual(parseGeneratedMapId(daily.id), { seed: today });

  const weekly = getWeeklyRankedMap();
  const parsedWeekly = parseGeneratedMapId(weekly.id);
  assert.ok(parsedWeekly);
  assert.match(parsedWeekly.seed, /^\d{4}-W\d{1,2}$/);
  // The seed in the id is the seed in the map's name.
  assert.ok(weekly.name.endsWith(`(${parsedWeekly.seed})`));
});

test('parseGeneratedMapId returns null for builtin and malformed ids', () => {
  for (const id of [
    'glacier-spire',
    'factory-belts',
    'custom-1234567890',
    'gen2-',
    'gen2-pit-',
    'gen2-unknown-2026-12-07',
    'gen2-pit',
    'GEN2-pit-2026-12-07',
    '',
  ]) {
    assert.equal(parseGeneratedMapId(id), null, id);
  }
});

test('resolveGeneratedLobbyMap regenerates the daily map (same frozen layout)', () => {
  const daily = getDailyChallengeMap();
  const resolved = resolveGeneratedLobbyMap(daily.id, 'classic', false);
  assert.ok(resolved);
  assert.equal(resolved.id, daily.id);
  // The lobby instance carries pool 'community' by design; every other
  // field is the frozen Daily layout.
  assert.equal(resolved.pool, 'community');
  assert.deepEqual({ ...resolved, pool: daily.pool }, daily);
});

test('resolveGeneratedLobbyMap regenerates the weekly map (weekly-lobby regression)', () => {
  const weekly = getWeeklyRankedMap();
  const resolved = resolveGeneratedLobbyMap(weekly.id, 'koth', true);
  assert.ok(resolved);
  assert.equal(resolved.id, weekly.id);
  assert.equal(resolved.pool, 'community');
  assert.deepEqual({ ...resolved, pool: weekly.pool }, weekly);
  // The bug this pins: before the trust-ladder wiring, picking the
  // Weekly map in a lobby silently played the Daily map.
  assert.notEqual(resolved.id, getDailyChallengeMap().id);
});

test('resolveGeneratedLobbyMap returns null for builtin ids (resolution order preserved)', () => {
  assert.equal(
    resolveGeneratedLobbyMap('glacier-spire', 'classic', false),
    null,
  );
  assert.equal(
    resolveGeneratedLobbyMap('factory-belts', 'classic', false),
    null,
  );
  assert.equal(resolveGeneratedLobbyMap('not-a-map', 'classic', false), null);
});

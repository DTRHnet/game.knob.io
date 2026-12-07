/**
 * Phase Rot — queue map rotation, unit level.
 *
 * Pins the build plan's gating rules: ranked/casual pool
 * separation, Glacier Spire weighted as a fresh session's opener
 * (and only then), per-player no-repeat with a full-pool fallback,
 * a uniform draw over a seeded fixture, and the daily procedural
 * map as a casual-only guest slot.
 *
 * Pool note (merge 2026-12-07): the pools are read off the live
 * BUILTIN_MAPS, so the Launch Map Pack's six maps are in them —
 * Breaker Yard and Crosswind Flats are ranked/classic, Pinball
 * Cathedral is casual/arcade (The Lift, The Pit and Pipeworks are
 * casual but not arcade, so they stay out of the casual queue
 * pool). The ranked pool is six maps, the casual pool is three
 * built-ins plus the daily guest slot. The daily id is whatever
 * the current generator issues (gen2-… since Generator v2), so
 * the tests pin the daily by identity, not by id prefix.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QueueRotation,
  casualRotationPool,
  rankedRotationPool,
} from './rotation';
import { BUILTIN_MAPS, getDailyChallengeMap } from './maps';

/** Mulberry32 — the maps.ts PRNG family, local to the tests. */
function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RANKED_IDS = [
  'breaker-yard',
  'crosswind-flats',
  'factory-belts',
  'glacier-spire',
  'magnet-orbit',
  'prism-relay',
];

test('pools are separated and mode-filtered', () => {
  const ranked = rankedRotationPool();
  assert.deepEqual(
    ranked.map((m) => m.id).sort(),
    RANKED_IDS,
    'ranked pool = the six ranked maps that play classic'
  );
  for (const m of ranked) {
    assert.equal(m.pool, 'ranked');
    assert.ok(m.supportedModes.includes('classic'));
  }

  const daily = getDailyChallengeMap();
  const casual = casualRotationPool(daily);
  assert.deepEqual(
    casual.map((m) => m.id),
    ['pendulum-forge', 'acid-caldera', 'pinball-cathedral', daily.id],
    'casual pool = the three casual arcade maps + the daily guest slot'
  );
  for (const m of casual.slice(0, 3)) {
    assert.equal(m.pool, 'casual');
    assert.ok(m.supportedModes.includes('arcade'));
  }
  assert.ok(
    !BUILTIN_MAPS.some((m) => m.id === daily.id),
    'the daily guest slot is a generated map, not a built-in'
  );
});

test('session freshness follows recorded state and session ids', () => {
  const rot = new QueueRotation(seededRng(7));
  const guest = { key: 'Fresco' };
  assert.equal(rot.isSessionFresh(guest), true, 'no state = fresh');
  rot.pickForGroup(true, [guest]);
  assert.equal(rot.isSessionFresh(guest), false, 'recorded = not fresh');

  const claimed = { key: 'Veteran', sessionId: 'sess-1' };
  assert.equal(rot.isSessionFresh(claimed), true);
  rot.pickForGroup(true, [claimed]);
  assert.equal(
    rot.isSessionFresh({ key: 'Veteran', sessionId: 'sess-1' }),
    false,
    'same browser session = not fresh'
  );
  assert.equal(
    rot.isSessionFresh({ key: 'Veteran', sessionId: 'sess-2' }),
    true,
    'a new browser session = fresh again'
  );
});

test('a fresh session weights Glacier Spire as the opener', () => {
  // rng 0.4: weighted [4,1,1,1,1,1] (total 9, roll 3.6) lands on
  // Glacier; a uniform draw over the same six (roll 2.4) would
  // land on Magnet Orbit. Glacier proves the weighting applied.
  const rot = new QueueRotation(() => 0.4);
  const picked = rot.pickForGroup(true, [
    { key: 'NewA', sessionId: 'a1' },
    { key: 'NewB', sessionId: 'b1' },
  ]);
  assert.equal(picked.id, 'glacier-spire');
});

test('a returning session draws unweighted', () => {
  const rot = new QueueRotation(() => 0.4);
  const players = [
    { key: 'RetA', sessionId: 'a1' },
    { key: 'RetB', sessionId: 'b1' },
  ];
  // First pick records state for both (fresh, weighted: glacier).
  assert.equal(rot.pickForGroup(true, players).id, 'glacier-spire');
  // Second pick, same sessions: glacier is excluded as both
  // players' last map; candidates [factory, magnet, prism,
  // breaker, crosswind] at weight 1, roll 2.0 -> prism.
  assert.equal(rot.pickForGroup(true, players).id, 'prism-relay');
  // Third pick: prism excluded; candidates [glacier, factory,
  // magnet, breaker, crosswind] at weight 1, roll 2.0 -> magnet.
  // Had the starter weighting leaked into a returning session,
  // glacier would weigh 4 (total 8, roll 3.2) and win instead.
  assert.equal(rot.pickForGroup(true, players).id, 'magnet-orbit');
});

test('no player repeats a map back-to-back', () => {
  const rot = new QueueRotation(seededRng(42));
  const solo = [{ key: 'Looper' }];
  let prev: string | null = null;
  const counts = new Map<string, number>();
  for (let i = 0; i < 600; i++) {
    const picked = rot.pickForGroup(true, solo);
    assert.notEqual(picked.id, prev, `pick ${i} repeated ${prev}`);
    counts.set(picked.id, (counts.get(picked.id) ?? 0) + 1);
    prev = picked.id;
  }
  for (const id of RANKED_IDS) {
    const n = counts.get(id) ?? 0;
    assert.ok(n >= 60 && n <= 180, `${id} dealt ${n}/600 times`);
  }
});

test("a group draw excludes every member's last map", () => {
  // Per-pick rng control via a mutable roll: with fresh-session
  // weights [4,1,1,1,1,1], roll 0 lands glacier and roll 0.5 lands
  // factory (see the opener test for the arithmetic).
  let roll = 0;
  const rot = new QueueRotation(() => roll);
  roll = 0;
  assert.equal(rot.pickForGroup(true, [{ key: 'A' }]).id, 'glacier-spire');
  roll = 0.5;
  assert.equal(rot.pickForGroup(true, [{ key: 'B' }]).id, 'factory-belts');
  // Group [A, B]: glacier and factory are both excluded as last
  // maps, so roll 0 must take the first remaining candidate.
  roll = 0;
  const groupPick = rot.pickForGroup(true, [{ key: 'A' }, { key: 'B' }]);
  assert.equal(groupPick.id, 'magnet-orbit');
  // The group pick is recorded against every member.
  assert.equal(rot.lastMapFor('A'), 'magnet-orbit');
  assert.equal(rot.lastMapFor('B'), 'magnet-orbit');
});

test('when every pool map is someone’s last map, the draw falls back to the full pool', () => {
  let roll = 0;
  const rot = new QueueRotation(() => roll);
  roll = 0;
  assert.equal(rot.pickForGroup(true, [{ key: 'P1' }]).id, 'glacier-spire');
  roll = 0.5; // fresh weights [4,1,1,1,1,1]: roll 4.5 -> factory
  assert.equal(rot.pickForGroup(true, [{ key: 'P2' }]).id, 'factory-belts');
  roll = 0.6; // fresh weights: roll 5.4 -> magnet
  assert.equal(rot.pickForGroup(true, [{ key: 'P3' }]).id, 'magnet-orbit');
  roll = 0.7; // fresh weights: roll 6.3 -> prism
  assert.equal(rot.pickForGroup(true, [{ key: 'P4' }]).id, 'prism-relay');
  roll = 0.8; // fresh weights: roll 7.2 -> breaker
  assert.equal(rot.pickForGroup(true, [{ key: 'P5' }]).id, 'breaker-yard');
  roll = 0.9; // fresh weights: roll 8.1 -> crosswind
  assert.equal(rot.pickForGroup(true, [{ key: 'P6' }]).id, 'crosswind-flats');
  roll = 0.3;
  const fallback = rot.pickForGroup(true, [
    { key: 'P1' },
    { key: 'P2' },
    { key: 'P3' },
    { key: 'P4' },
    { key: 'P5' },
    { key: 'P6' },
  ]);
  assert.ok(
    RANKED_IDS.includes(fallback.id),
    `fallback drew a ranked map (${fallback.id}) instead of failing`
  );
});

test('uniform draw over a seeded fixture for a returning player', () => {
  const rot = new QueueRotation(seededRng(20261206));
  const solo = [{ key: 'Fixture' }];
  rot.pickForGroup(true, solo); // opener; the player is returning now
  const counts = new Map<string, number>();
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const picked = rot.pickForGroup(true, solo);
    counts.set(picked.id, (counts.get(picked.id) ?? 0) + 1);
  }
  for (const id of RANKED_IDS) {
    const share = (counts.get(id) ?? 0) / N;
    assert.ok(
      share >= 0.12 && share <= 0.22,
      `${id} share ${(share * 100).toFixed(1)}% of ${N} draws`
    );
  }
});

test('casual rotation deals the daily guest slot and never repeats back-to-back', () => {
  const rot = new QueueRotation(seededRng(99));
  const solo = [{ key: 'Casual' }];
  const daily = getDailyChallengeMap();
  let prev: string | null = null;
  let dailyCount = 0;
  for (let i = 0; i < 300; i++) {
    const picked = rot.pickForGroup(false, solo);
    assert.notEqual(picked.id, prev, `casual pick ${i} repeated ${prev}`);
    if (picked.id === daily.id) dailyCount++;
    prev = picked.id;
  }
  assert.ok(dailyCount > 30, `daily dealt ${dailyCount}/300 times`);
});

test('ranked rotation never deals a procedural map', () => {
  const rot = new QueueRotation(seededRng(1234));
  const solo = [{ key: 'RankedOnly' }];
  for (let i = 0; i < 500; i++) {
    const picked = rot.pickForGroup(true, solo);
    assert.ok(
      RANKED_IDS.includes(picked.id),
      `ranked dealt ${picked.id} on pick ${i}`
    );
  }
});

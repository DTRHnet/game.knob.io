/**
 * Phase Rot — queue map rotation, unit level.
 *
 * Pins the build plan's gating rules: ranked/casual pool
 * separation, Glacier Spire weighted as a fresh session's opener
 * (and only then), per-player no-repeat with a full-pool fallback,
 * a uniform draw over a seeded fixture, and the daily procedural
 * map as a casual-only guest slot.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QueueRotation,
  casualRotationPool,
  rankedRotationPool,
} from './rotation';
import { getDailyChallengeMap } from './maps';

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
    'ranked pool = the four ranked maps that play classic'
  );
  for (const m of ranked) {
    assert.equal(m.pool, 'ranked');
    assert.ok(m.supportedModes.includes('classic'));
  }

  const daily = getDailyChallengeMap();
  const casual = casualRotationPool(daily);
  assert.deepEqual(
    casual.map((m) => m.id),
    ['pendulum-forge', 'acid-caldera', daily.id],
    'casual pool = the two casual arcade maps + the daily guest slot'
  );
  for (const m of casual.slice(0, 2)) {
    assert.equal(m.pool, 'casual');
    assert.ok(m.supportedModes.includes('arcade'));
  }
  assert.ok(daily.id.startsWith('proc-daily-'));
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
  // rng 0.5: weighted [4,1,1,1] (total 7, roll 3.5) lands on
  // Glacier; a uniform draw over the same four (roll 2.0) would
  // land on Magnet Orbit. Glacier proves the weighting applied.
  const rot = new QueueRotation(() => 0.5);
  const picked = rot.pickForGroup(true, [
    { key: 'NewA', sessionId: 'a1' },
    { key: 'NewB', sessionId: 'b1' },
  ]);
  assert.equal(picked.id, 'glacier-spire');
});

test('a returning session draws unweighted', () => {
  const rot = new QueueRotation(() => 0.5);
  const players = [
    { key: 'RetA', sessionId: 'a1' },
    { key: 'RetB', sessionId: 'b1' },
  ];
  // First pick records state for both (fresh, weighted: glacier).
  assert.equal(rot.pickForGroup(true, players).id, 'glacier-spire');
  // Second pick, same sessions: glacier is excluded as both
  // players' last map; candidates [factory, magnet, prism] at
  // weight 1, roll 1.5 -> magnet.
  assert.equal(rot.pickForGroup(true, players).id, 'magnet-orbit');
  // Third pick: magnet excluded; candidates [glacier, factory,
  // prism] at weight 1, roll 1.5 -> factory. Had the starter
  // weighting leaked into a returning session, glacier would
  // weigh 4 (total 6, roll 3.0) and win instead.
  assert.equal(rot.pickForGroup(true, players).id, 'factory-belts');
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
    assert.ok(n >= 90 && n <= 210, `${id} dealt ${n}/600 times`);
  }
});

test("a group draw excludes every member's last map", () => {
  // Per-pick rng control via a mutable roll: with fresh-session
  // weights [4,1,1,1], roll 0 lands glacier and roll 0.6 lands
  // factory (see the opener test for the arithmetic).
  let roll = 0;
  const rot = new QueueRotation(() => roll);
  roll = 0;
  assert.equal(rot.pickForGroup(true, [{ key: 'A' }]).id, 'glacier-spire');
  roll = 0.6;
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

test('when every pool map is someone\u2019s last map, the draw falls back to the full pool', () => {
  let roll = 0;
  const rot = new QueueRotation(() => roll);
  roll = 0;
  assert.equal(rot.pickForGroup(true, [{ key: 'P1' }]).id, 'glacier-spire');
  roll = 0.6;
  assert.equal(rot.pickForGroup(true, [{ key: 'P2' }]).id, 'factory-belts');
  roll = 0.75; // fresh weights [4,1,1,1]: roll 5.25 -> magnet
  assert.equal(rot.pickForGroup(true, [{ key: 'P3' }]).id, 'magnet-orbit');
  roll = 0.99; // fresh weights: roll 6.93 -> prism
  assert.equal(rot.pickForGroup(true, [{ key: 'P4' }]).id, 'prism-relay');
  roll = 0.3;
  const fallback = rot.pickForGroup(true, [
    { key: 'P1' },
    { key: 'P2' },
    { key: 'P3' },
    { key: 'P4' },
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
      share >= 0.19 && share <= 0.31,
      `${id} share ${(share * 100).toFixed(1)}% of ${N} draws`
    );
  }
});

test('casual rotation deals the daily guest slot and never repeats back-to-back', () => {
  const rot = new QueueRotation(seededRng(99));
  const solo = [{ key: 'Casual' }];
  let prev: string | null = null;
  let dailyCount = 0;
  for (let i = 0; i < 300; i++) {
    const picked = rot.pickForGroup(false, solo);
    assert.notEqual(picked.id, prev, `casual pick ${i} repeated ${prev}`);
    if (picked.id.startsWith('proc-daily-')) dailyCount++;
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

/**
 * "Your maps" surface (F2 · Records completion; plan F2 gate).
 *
 * The profile view renders yourMapRows(profile) and nothing else, so
 * these tests pin the payload-to-view contract: the numbers on the
 * surface are the numbers in the server payload, win rate and K/D
 * survive their zero-division edges, and an empty record is an
 * empty list (the surface shows its empty state).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { yourMapRows } from './mapstats';
import type { PlayerProfile } from './types';

function profileWith(mapStats: PlayerProfile['mapStats']): PlayerProfile {
  return {
    id: 'usr-nova',
    handle: 'Nova',
    region: 'NA-East',
    mmr: 1200,
    tier: 'Bronze',
    season: 'Season 1',
    matchesPlayed: 0,
    wins: 0,
    totalKnockouts: 0,
    comebackWins: 0,
    trailblazes: 0,
    rankedWins: 0,
    casualWins: 0,
    loadout: {
      color: '#F59E0B',
      skin: 'ring',
      trail: 'ribbon',
      impactFx: 'shockwave',
      deathFx: 'pixel',
      emote: 'BONK!',
    },
    mapStats,
  } as PlayerProfile;
}

test('rows carry the payload numbers, most-played first', () => {
  const rows = yourMapRows(
    profileWith({
      'glacier-spire': {
        name: 'Glacier Spire',
        played: 4,
        wins: 2,
        knockouts: 9,
        falls: 6,
      },
      'factory-belts': {
        name: 'Factory Belts',
        played: 10,
        wins: 3,
        knockouts: 20,
        falls: 10,
      },
    })
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[0].mapId, 'factory-belts');
  assert.equal(rows[0].winRate, 0.3);
  assert.equal(rows[0].kd, 2);
  assert.equal(rows[1].mapId, 'glacier-spire');
  assert.equal(rows[1].winRate, 0.5);
  assert.equal(rows[1].kd, 1.5);
});

test('zero falls read as the raw KO count, never Infinity', () => {
  const rows = yourMapRows(
    profileWith({
      'magnet-orbit': {
        name: 'Magnet Orbit',
        played: 2,
        wins: 2,
        knockouts: 7,
        falls: 0,
      },
    })
  );
  assert.equal(rows[0].kd, 7);
  assert.equal(rows[0].winRate, 1);
});

test('a zero-played row yields 0 win rate and 0 K/D', () => {
  const rows = yourMapRows(
    profileWith({
      'acid-caldera': {
        name: 'Acid Caldera',
        played: 0,
        wins: 0,
        knockouts: 0,
        falls: 0,
      },
    })
  );
  assert.equal(rows[0].winRate, 0);
  assert.equal(rows[0].kd, 0);
});

test('empty record is an empty list', () => {
  assert.deepEqual(yourMapRows(profileWith({})), []);
});

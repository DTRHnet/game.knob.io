/**
 * mapStats migration (F2 · Records completion; plan F2 gate).
 *
 * Pre-F2 profiles key per-map rows by DISPLAY NAME in the legacy
 * shape `{played, wins, knockouts}` — no falls (never stored), no
 * carried name. The fold must move those rows to stable map-id keys
 * with every count intact, reconcile a profile holding BOTH the name
 * key and the id key into one row exactly once, keep rows for maps
 * the server no longer knows auditable under their own key, and be
 * idempotent — it runs at every boot.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildIdToName,
  buildNameToId,
  foldMapStats,
} from './mapstats';
import type { MapStatRecord } from './types';

type LegacyStats = Record<
  string,
  { played: number; wins: number; knockouts: number }
>;

const nameToId = buildNameToId();
const idToName = buildIdToName();
const fold = (s: unknown) =>
  foldMapStats(s as Record<string, MapStatRecord>, nameToId, idToName);

test('name-keyed legacy rows fold to id keys with counts intact, falls honestly 0', () => {
  const legacy: LegacyStats = {
    'Glacier Spire': { played: 3, wins: 2, knockouts: 7 },
    'Factory Belts': { played: 1, wins: 0, knockouts: 2 },
  };
  const out = fold(legacy);
  assert.deepEqual(out, {
    'glacier-spire': {
      name: 'Glacier Spire',
      played: 3,
      wins: 2,
      knockouts: 7,
      falls: 0,
    },
    'factory-belts': {
      name: 'Factory Belts',
      played: 1,
      wins: 0,
      knockouts: 2,
      falls: 0,
    },
  });
});

test('a profile holding both the name key and the id key reconciles once', () => {
  const mixed = {
    'Glacier Spire': { played: 2, wins: 1, knockouts: 4 },
    'glacier-spire': {
      name: 'Glacier Spire',
      played: 1,
      wins: 1,
      knockouts: 3,
      falls: 2,
    },
  };
  const out = fold(mixed);
  assert.deepEqual(Object.keys(out), ['glacier-spire']);
  assert.deepEqual(out['glacier-spire'], {
    name: 'Glacier Spire',
    played: 3,
    wins: 2,
    knockouts: 7,
    falls: 2,
  });
});

test('unknown legacy map names stay auditable under their own key', () => {
  const legacy: LegacyStats = {
    'Forgotten Arena': { played: 5, wins: 5, knockouts: 11 },
  };
  const out = fold(legacy);
  assert.deepEqual(out, {
    'Forgotten Arena': {
      name: 'Forgotten Arena',
      played: 5,
      wins: 5,
      knockouts: 11,
      falls: 0,
    },
  });
});

test('already-folded rows pass through untouched (idempotent fold)', () => {
  const folded = {
    'glacier-spire': {
      name: 'Glacier Spire',
      played: 4,
      wins: 2,
      knockouts: 9,
      falls: 6,
    },
    'proc-daily-2026-12-06': {
      name: 'Daily Challenge (2026-12-06)',
      played: 1,
      wins: 0,
      knockouts: 1,
      falls: 3,
    },
  };
  assert.deepEqual(fold(folded), folded);
  assert.deepEqual(fold(fold(folded)), folded);
});

test('folding twice never double-counts the legacy rows', () => {
  const legacy: LegacyStats = {
    'Glacier Spire': { played: 3, wins: 2, knockouts: 7 },
  };
  const once = fold(legacy);
  const twice = fold(once);
  assert.equal(twice['glacier-spire'].played, 3);
  assert.deepEqual(twice, once);
});

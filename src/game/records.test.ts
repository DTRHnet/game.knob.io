/**
 * Records (F2 · Records completion; design §4.5, plan F2 gate).
 *
 * The load-bearing properties: a finished match lands on exactly the
 * correct map-id row once — falls included; maps stay separate; the
 * append-only log (recordMatch) refuses a second delivery of the
 * same match; and the stats derived from that log equal the stats
 * the recording path accumulated, so the stored summary and the log
 * can never quietly drift apart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyMatchToMapStats,
  buildIdToName,
  buildNameToId,
  deriveMapStatsFromLog,
} from './mapstats';
import { buildRecordedMatch, type RecordedMatch } from './ranking';
import { RankingDb } from './rankingdb';
import type { MapStatRecord } from './types';

const GLACIER = { id: 'glacier-spire', name: 'Glacier Spire' };
const FACTORY = { id: 'factory-belts', name: 'Factory Belts' };

test('a finished match increments exactly its own map row, falls included', () => {
  const stats: Record<string, MapStatRecord> = {};
  applyMatchToMapStats(stats, GLACIER, { won: true, knockouts: 3, deaths: 1 });
  applyMatchToMapStats(stats, GLACIER, { won: false, knockouts: 2, deaths: 4 });
  assert.deepEqual(stats, {
    'glacier-spire': {
      name: 'Glacier Spire',
      played: 2,
      wins: 1,
      knockouts: 5,
      falls: 5,
    },
  });
});

test('multi-map results stay separate and key on id, not name', () => {
  const stats: Record<string, MapStatRecord> = {};
  applyMatchToMapStats(stats, GLACIER, { won: true, knockouts: 1, deaths: 0 });
  applyMatchToMapStats(stats, FACTORY, { won: false, knockouts: 6, deaths: 2 });
  assert.deepEqual(Object.keys(stats).sort(), ['factory-belts', 'glacier-spire']);
  assert.equal(stats['factory-belts'].played, 1);
  assert.equal(stats['factory-belts'].falls, 2);
  assert.equal(stats['glacier-spire'].knockouts, 1);
});

test('recordMatch is idempotent: a re-delivered match records once', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-records-'));
  const db = new RankingDb(path.join(dir, 'ranking.sqlite'));
  const match: RecordedMatch = {
    id: 'm-once',
    roomCode: 'KNOB-7',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: false,
    rated: false,
    season: 'Season 1',
    playedAt: '2026-12-06T12:00:00.000Z',
    entries: [
      { handle: 'Nova', won: true, knockouts: 2, deaths: 1, mmrBefore: null, mmrAfter: null },
    ],
  };
  assert.equal(db.recordMatch(match), true);
  assert.equal(db.recordMatch(match), false);
  assert.equal(db.listMatches().length, 1);
});

test('log derivation equals the recording path for the same matches', () => {
  // Two scripted matches: Nova + Rook on Glacier, then Nova alone
  // recorded against Factory (results as the server would report).
  const scripted = [
    {
      map: GLACIER,
      results: [
        { name: 'Nova', won: true, knockouts: 3, deaths: 1 },
        { name: 'Rook', won: false, knockouts: 2, deaths: 3 },
      ],
    },
    {
      map: FACTORY,
      results: [{ name: 'Nova', won: false, knockouts: 4, deaths: 2 }],
    },
  ];

  const applied: Record<string, Record<string, MapStatRecord>> = {};
  const recorded: RecordedMatch[] = [];
  scripted.forEach((m, i) => {
    for (const r of m.results) {
      applied[r.name] ??= {};
      applyMatchToMapStats(applied[r.name], m.map, r);
    }
    recorded.push(
      buildRecordedMatch({
        id: `m-${i}`,
        roomCode: 'KNOB-9',
        mapName: m.map.name,
        mode: 'classic',
        ranked: false,
        rated: false,
        season: 'Season 1',
        playedAt: '2026-12-06T12:00:00.000Z',
        results: m.results,
        mmrBeforeByHandle: {},
        mmrAfterByHandle: {},
      })
    );
  });

  const derived = deriveMapStatsFromLog(
    recorded,
    buildNameToId(),
    buildIdToName()
  );
  assert.deepEqual(derived, applied);
  assert.equal(derived['Nova']['glacier-spire'].falls, 1);
  assert.equal(derived['Nova']['factory-belts'].played, 1);
  assert.equal(derived['Rook']['glacier-spire'].wins, 0);
});

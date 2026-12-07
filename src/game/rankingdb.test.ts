/**
 * Ranking store (plan §6): SQLite persistence for profiles, claim
 * secrets and the append-only match record. The load-bearing property
 * is idempotency — recording the same match twice must not double a
 * rating — plus plain round-trips for everything else. Mode coverage
 * lives here too: every mode records distinctly, and a store created
 * before the mode column existed is migrated with its rows
 * backfilled 'classic'.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { RankingDb } from './rankingdb';
import {
  buildGlobalBoard,
  type RecordedMatch,
} from './ranking';
import type { PlayerProfile } from './types';

function tmpDb(): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-rankingdb-'));
  return { dir, file: path.join(dir, 'ranking.sqlite') };
}

function sampleMatch(id: string): RecordedMatch {
  return {
    id,
    roomCode: 'KNOB-42',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: true,
    rated: true,
    season: 'Season 1',
    playedAt: '2026-01-05T12:00:00.000Z',
    entries: [
      {
        handle: 'Nova',
        won: true,
        knockouts: 2,
        deaths: 0,
        mmrBefore: 1200,
        mmrAfter: 1232,
      },
      {
        handle: 'Vex',
        won: false,
        knockouts: 1,
        deaths: 3,
        mmrBefore: 1200,
        mmrAfter: 1184,
      },
    ],
  };
}

function sampleProfile(handle: string): PlayerProfile {
  return {
    id: `usr-${handle.toLowerCase()}`,
    handle,
    region: 'NA-West',
    mmr: 1232,
    tier: 'Gold',
    season: 'Season 1',
    matchesPlayed: 3,
    wins: 2,
    totalKnockouts: 7,
    comebackWins: 0,
    trailblazes: 0,
    rankedWins: 1,
    casualWins: 1,
    loadout: {
      color: '#F59E0B',
      skin: 'ring',
      trail: 'ribbon',
      impactFx: 'shockwave',
      deathFx: 'pixel',
      emote: 'BONK!',
    },
    mapStats: { 'glacier-spire': { name: 'Glacier Spire', played: 3, wins: 2, knockouts: 7, falls: 4 } },
  };
}

test('recordMatch is idempotent: the same match id records once', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    assert.equal(db.recordMatch(sampleMatch('m-1')), true);
    assert.equal(db.recordMatch(sampleMatch('m-1')), false);
    assert.equal(db.countMatches(), 1);
    assert.equal(db.hasMatch('m-1'), true);
    assert.equal(db.hasMatch('m-nope'), false);

    const matches = db.listMatches();
    assert.equal(matches.length, 1);
    assert.deepEqual(matches[0], sampleMatch('m-1'));

    // Five copies of one recorded win must not place anyone: the
    // board derives from the log, and the log holds the match once.
    for (let i = 0; i < 4; i++) db.recordMatch(sampleMatch('m-1'));
    assert.equal(buildGlobalBoard(db.listMatches(), 'Season 1').length, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('profiles and secrets round-trip, and survive a reopen', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  db.saveProfile(sampleProfile('Nova'));
  db.saveProfile(sampleProfile('Vex'));
  db.saveSecret('Nova', ['deadbeef']);
  assert.equal(db.countProfiles(), 2);
  db.close();

  const reopened = new RankingDb(file);
  try {
    const profiles = reopened.loadProfiles();
    assert.deepEqual(profiles['Nova'], sampleProfile('Nova'));
    assert.deepEqual(profiles['Vex'], sampleProfile('Vex'));
    assert.deepEqual(reopened.loadSecrets(), { Nova: ['deadbeef'] });

    // Upsert moves the stored profile.
    const moved = { ...sampleProfile('Nova'), mmr: 1400 };
    reopened.saveProfile(moved);
    assert.equal(reopened.loadProfiles()['Nova'].mmr, 1400);
    assert.equal(reopened.countProfiles(), 2);
  } finally {
    reopened.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('season meta defaults to Season 1 and persists', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  assert.equal(db.currentSeason(), 'Season 1');
  db.setSeason('Season 2');
  db.close();

  const reopened = new RankingDb(file);
  try {
    assert.equal(reopened.currentSeason(), 'Season 2');
  } finally {
    reopened.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('season archive stores and returns standings', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    db.archiveStandings(
      'Season 1',
      [
        {
          handle: 'Nova',
          mmr: 1500,
          wins: 9,
          losses: 2,
          knockouts: 30,
          ratedMatches: 11,
        },
        {
          handle: 'Vex',
          mmr: 1350,
          wins: 6,
          losses: 5,
          knockouts: 18,
          ratedMatches: 11,
        },
      ],
      '2026-02-01T00:00:00.000Z'
    );
    const archived = db.listArchived('Season 1');
    assert.equal(archived.length, 2);
    assert.equal(archived[0].handle, 'Nova');
    assert.equal(archived[0].mmr, 1500);
    assert.equal(archived[1].ratedMatches, 11);
    assert.equal(db.listArchived('Season 2').length, 0);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('recordMatch records each mode distinctly', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    // Per-mode boards are deferred, but the mode has to be in the
    // record from the day the match is played — it cannot be
    // reconstructed later. Every mode must round-trip as itself,
    // not collapse into the classic fixture's value.
    const modes = ['classic', 'survival', 'koth', 'ctf', 'arcade'] as const;
    for (const mode of modes) {
      assert.equal(
        db.recordMatch({ ...sampleMatch(`m-${mode}`), mode }),
        true
      );
    }
    const matches = db.listMatches();
    assert.deepEqual(
      matches.map((m) => m.mode),
      [...modes]
    );
    // A non-classic record keeps its entries and rating chain intact.
    const koth = matches.find((m) => m.mode === 'koth');
    assert.ok(koth);
    assert.deepEqual(koth, { ...sampleMatch('m-koth'), mode: 'koth' });
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migration: a store created before the mode column gains it, backfilled classic', () => {
  const { dir, file } = tmpDb();
  // Build the pre-mode schema by hand: match_results with no mode
  // column at all, one match already recorded in it.
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE match_results (
      id TEXT PRIMARY KEY,
      room_code TEXT NOT NULL,
      map_name TEXT NOT NULL,
      ranked INTEGER NOT NULL,
      rated INTEGER NOT NULL,
      season TEXT NOT NULL,
      played_at TEXT NOT NULL
    );
  `);
  legacy
    .prepare(
      'INSERT INTO match_results ' +
        '(id, room_code, map_name, ranked, rated, season, played_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      'legacy-1',
      'KNOB-7',
      'Glacier Spire',
      1,
      1,
      'Season 1',
      '2026-01-01T00:00:00.000Z'
    );
  legacy.close();

  const db = new RankingDb(file);
  try {
    const matches = db.listMatches();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, 'legacy-1');
    assert.equal(matches[0].mode, 'classic');

    // New records write their real mode into the migrated table.
    assert.equal(
      db.recordMatch({ ...sampleMatch('m-new'), mode: 'koth' }),
      true
    );
    assert.equal(db.listMatches()[1].mode, 'koth');
  } finally {
    db.close();
  }

  // The column is really in the schema now, not patched over in code.
  const check = new DatabaseSync(file, { readOnly: true });
  try {
    const cols = check
      .prepare('PRAGMA table_info(match_results)')
      .all() as unknown as Array<{ name: string }>;
    assert.ok(cols.some((c) => c.name === 'mode'));
  } finally {
    check.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migration: NULL modes in an existing column are repaired to classic', () => {
  const { dir, file } = tmpDb();
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE match_results (
      id TEXT PRIMARY KEY,
      room_code TEXT NOT NULL,
      map_name TEXT NOT NULL,
      mode TEXT,
      ranked INTEGER NOT NULL,
      rated INTEGER NOT NULL,
      season TEXT NOT NULL,
      played_at TEXT NOT NULL
    );
  `);
  legacy
    .prepare(
      'INSERT INTO match_results ' +
        '(id, room_code, map_name, mode, ranked, rated, season, played_at) ' +
        'VALUES (?, ?, ?, NULL, ?, ?, ?, ?)'
    )
    .run('legacy-null', 'KNOB-8', 'Glacier Spire', 1, 0, 'Season 1',
      '2026-01-02T00:00:00.000Z');
  legacy.close();

  const db = new RankingDb(file);
  try {
    const matches = db.listMatches();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].mode, 'classic');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('listMatches filters by season and keeps entries attached', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    db.recordMatch(sampleMatch('m-s1'));
    db.recordMatch({ ...sampleMatch('m-s2'), season: 'Season 2' });
    assert.equal(db.listMatches().length, 2);
    const s2 = db.listMatches('Season 2');
    assert.equal(s2.length, 1);
    assert.equal(s2[0].id, 'm-s2');
    assert.equal(s2[0].entries.length, 2);
    assert.equal(s2[0].entries[0].mmrAfter, 1232);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

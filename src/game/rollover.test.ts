/**
 * F4 — the rollover core against a fixture DB: archive contents,
 * soft-reset arithmetic, season advance, exactly-once behaviour,
 * and the season boundary in the match log (a match recorded in
 * Season 1 stays Season 1's after the rollover).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RankingDb } from './rankingdb';
import { buildRecordedMatch } from './ranking';
import { performRollover, previewRollover } from './rollover';
import type { PlayerProfile } from './types';

function tmpDb(): { dir: string; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-f4-rollover-'));
  return { dir, file: path.join(dir, 'ranking.sqlite') };
}

function profile(handle: string, mmr: number): PlayerProfile {
  return {
    id: `usr-${handle.toLowerCase()}`,
    handle,
    region: 'NA-East',
    mmr,
    tier: 'Gold',
    season: 'Season 1',
    matchesPlayed: 1,
    wins: 1,
    totalKnockouts: 2,
    comebackWins: 0,
    trailblazes: 0,
    rankedWins: 1,
    casualWins: 0,
    loadout: {
      color: '#F59E0B',
      skin: 'ring',
      trail: 'ribbon',
      impactFx: 'shockwave',
      deathFx: 'pixel',
      emote: 'BONK!',
    },
    mapStats: {},
  };
}

function ratedMatch(id: string, novaAfter: number, vexAfter: number) {
  return buildRecordedMatch({
    id,
    roomCode: 'KNOB-42',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: true,
    rated: true,
    season: 'Season 1',
    playedAt: '2027-03-30T12:00:00.000Z',
    results: [
      { name: 'Nova', won: true, knockouts: 2, deaths: 0 },
      { name: 'Vex', won: false, knockouts: 1, deaths: 2 },
    ],
    mmrBeforeByHandle: { Nova: 1200, Vex: 1200 },
    mmrAfterByHandle: { Nova: novaAfter, Vex: vexAfter },
  });
}

function seed(db: RankingDb): Record<string, PlayerProfile> {
  const profiles: Record<string, PlayerProfile> = {
    Nova: profile('Nova', 1600),
    Vex: profile('Vex', 800),
  };
  for (const p of Object.values(profiles)) db.saveProfile(p);
  db.recordMatch(ratedMatch('m-1', 1500, 900));
  db.recordMatch(ratedMatch('m-2', 1600, 800));
  return profiles;
}

const NOW = new Date('2027-04-01T00:00:05.000Z');

test('preview reports counts and mutates nothing', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    const profiles = seed(db);
    const r = previewRollover({
      db,
      profiles,
      finishedSeason: 'Season 1',
      nextSeason: 'Season 2',
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.archived, 2);
      assert.equal(r.profilesReset, 2);
    }
    assert.equal(db.currentSeason(), 'Season 1');
    assert.deepEqual(db.listArchived('Season 1'), []);
    assert.equal(db.loadProfiles()['Nova'].mmr, 1600);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rollover archives standings, soft-resets MMR, advances the season', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    const profiles = seed(db);
    const r = performRollover({
      db,
      profiles,
      saveProfile: (h) => db.saveProfile(profiles[h]),
      finishedSeason: 'Season 1',
      nextSeason: 'Season 2',
      now: NOW,
    });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.archived, 2);
      assert.equal(r.profilesReset, 2);
      assert.equal(r.season, 'Season 2');
    }
    // Archive holds the finished season's derived standings,
    // readable through the DB layer, best MMR first.
    const archived = db.listArchived('Season 1');
    assert.equal(archived.length, 2);
    assert.equal(archived[0].handle, 'Nova');
    assert.equal(archived[0].mmr, 1600);
    assert.equal(archived[0].ratedMatches, 2);
    assert.equal(archived[1].handle, 'Vex');
    assert.equal(archived[1].mmr, 800);
    // Soft reset: halfway toward 1200 (1600 -> 1400, 800 -> 1000).
    const after = db.loadProfiles();
    assert.equal(after['Nova'].mmr, 1400);
    assert.equal(after['Vex'].mmr, 1000);
    assert.equal(after['Nova'].season, 'Season 2');
    assert.equal(db.currentSeason(), 'Season 2');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('exactly once: a second run of the same transition is refused and changes nothing', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    const profiles = seed(db);
    const args = {
      db,
      profiles,
      saveProfile: (h: string) => db.saveProfile(profiles[h]),
      finishedSeason: 'Season 1',
      nextSeason: 'Season 2',
      now: NOW,
    };
    assert.equal(performRollover(args).ok, true);
    const archiveBefore = JSON.stringify(db.listArchived('Season 1'));
    const mmrBefore = db.loadProfiles()['Nova'].mmr;
    const second = performRollover(args);
    assert.equal(second.ok, false);
    assert.equal(JSON.stringify(db.listArchived('Season 1')), archiveBefore);
    assert.equal(db.loadProfiles()['Nova'].mmr, mmrBefore);
    assert.equal(db.currentSeason(), 'Season 2');
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('boundary: recorded matches keep their season; new-season matches stay separate', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    const profiles = seed(db);
    assert.equal(
      performRollover({
        db,
        profiles,
        saveProfile: (h) => db.saveProfile(profiles[h]),
        finishedSeason: 'Season 1',
        nextSeason: 'Season 2',
        now: NOW,
      }).ok,
      true
    );
    assert.equal(db.listMatches('Season 1').length, 2);
    assert.equal(db.listMatches('Season 2').length, 0);
    const s2 = buildRecordedMatch({
      id: 'm-3',
      roomCode: 'KNOB-42',
      mapName: 'Glacier Spire',
      mode: 'classic',
      ranked: true,
      rated: true,
      season: 'Season 2',
      playedAt: '2027-04-01T00:10:00.000Z',
      results: [
        { name: 'Nova', won: true, knockouts: 3, deaths: 0 },
        { name: 'Vex', won: false, knockouts: 0, deaths: 3 },
      ],
      mmrBeforeByHandle: { Nova: 1400, Vex: 1000 },
      mmrAfterByHandle: { Nova: 1432, Vex: 968 },
    });
    db.recordMatch(s2);
    assert.equal(db.listMatches('Season 1').length, 2);
    assert.equal(db.listMatches('Season 2').length, 1);
    // Prior-season archive stays readable after new play.
    assert.equal(db.listArchived('Season 1').length, 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid transitions are refused before anything mutates', () => {
  const { dir, file } = tmpDb();
  const db = new RankingDb(file);
  try {
    const profiles = seed(db);
    const base = {
      db,
      profiles,
      saveProfile: (h: string) => db.saveProfile(profiles[h]),
      now: NOW,
    };
    assert.equal(
      performRollover({ ...base, finishedSeason: 'Season 1', nextSeason: 'Season 1' }).ok,
      false
    );
    assert.equal(
      performRollover({ ...base, finishedSeason: 'Season 1', nextSeason: 'S2' }).ok,
      false
    );
    assert.equal(
      performRollover({ ...base, finishedSeason: 'Season 9', nextSeason: 'Season 10' }).ok,
      false
    );
    assert.equal(db.currentSeason(), 'Season 1');
    assert.deepEqual(db.listArchived('Season 1'), []);
    assert.equal(db.loadProfiles()['Nova'].mmr, 1600);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

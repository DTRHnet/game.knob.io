/**
 * Server replays (plan §7-P3): persistence in the ranking store and
 * the frame sampler that turns authoritative state into viewer frames.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_SERVER_REPLAYS, RankingDb } from './rankingdb';
import { buildReplayFrame } from './netmatch';
import { createMatchState } from './physics';
import { BUILTIN_MAPS } from './maps';
import type { ServerReplay } from './types';

function tmpDb(): { db: RankingDb; file: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-replay-test-'));
  const file = path.join(dir, 'test.sqlite');
  return { db: new RankingDb(file), file };
}

function makeReplay(id: string, playedAt: string, frames = 3): ServerReplay {
  return {
    summary: {
      id,
      roomCode: 'KNOB-0001',
      mapName: 'Glacier Spire',
      mode: 'arcade',
      ranked: true,
      rated: true,
      playedAt,
      durationSec: 75,
      winnerName: 'Carol',
      players: ['Carol', 'Dave'],
      frameCount: frames,
    },
    clip: {
      id,
      title: 'Glacier Spire · ARCADE',
      mapName: 'Glacier Spire',
      mode: 'arcade',
      createdAt: playedAt,
      durationSec: 75,
      winnerName: 'Carol',
      playerMeta: [],
      frames: Array.from({ length: frames }, (_, i) => ({
        time: i * 0.05,
        players: [],
        hazardLevel: 0,
        survivalRadius: 9999,
        flagX: 0,
        flagY: 0,
      })),
    },
  };
}

test('server replay round-trips through the store', () => {
  const { db } = tmpDb();
  try {
    const replay = makeReplay('m-1', '2026-12-04T10:00:00.000Z', 5);
    db.saveServerReplay(replay);
    assert.equal(db.countServerReplays(), 1);
    const got = db.getServerReplay('m-1');
    assert.ok(got);
    assert.equal(got.summary.winnerName, 'Carol');
    assert.equal(got.clip.frames.length, 5);
    const summaries = db.listServerReplaySummaries();
    assert.equal(summaries.length, 1);
    assert.equal(summaries[0].id, 'm-1');
    assert.equal(summaries[0].frameCount, 5);
  } finally {
    db.close();
  }
});

test('unknown replay id reads back as null', () => {
  const { db } = tmpDb();
  try {
    assert.equal(db.getServerReplay('m-nope'), null);
    assert.deepEqual(db.listServerReplaySummaries(), []);
  } finally {
    db.close();
  }
});

test('saving the same replay twice keeps one copy (idempotent)', () => {
  const { db } = tmpDb();
  try {
    const replay = makeReplay('m-dup', '2026-12-04T10:00:00.000Z');
    db.saveServerReplay(replay);
    db.saveServerReplay(replay);
    assert.equal(db.countServerReplays(), 1);
  } finally {
    db.close();
  }
});

test('retention ring keeps only the newest replays', () => {
  const { db } = tmpDb();
  try {
    for (let i = 0; i < MAX_SERVER_REPLAYS + 5; i++) {
      const ts = new Date(Date.UTC(2026, 11, 4, 10, 0, i)).toISOString();
      db.saveServerReplay(makeReplay(`m-${i}`, ts));
    }
    assert.equal(db.countServerReplays(), MAX_SERVER_REPLAYS);
    // The five oldest are gone; the newest survives.
    assert.equal(db.getServerReplay('m-0'), null);
    assert.equal(db.getServerReplay('m-4'), null);
    assert.ok(db.getServerReplay(`m-${MAX_SERVER_REPLAYS + 4}`));
    const summaries = db.listServerReplaySummaries();
    assert.equal(summaries[0].id, `m-${MAX_SERVER_REPLAYS + 4}`);
  } finally {
    db.close();
  }
});

test('buildReplayFrame samples the fields the viewer consumes', () => {
  const map = BUILTIN_MAPS[0];
  const state = createMatchState(
    map,
    {
      mode: 'classic',
      advancedPhysics: false,
      arcadeModifier: 'none',
      physicsPreset: 'map_default',
      ranked: false,
      stocks: 3,
      timeLimitSec: 120,
      region: 'NA-West',
    },
    [
      {
        id: 'p1',
        name: 'Solo',
        isHuman: true,
        aiPolicy: 'brawler',
        team: 0,
        loadout: {
          color: '#F59E0B',
          skin: 'ring',
          trail: 'ribbon',
          impactFx: 'shockwave',
          deathFx: 'pixel',
          emote: 'BONK!',
        },
      },
    ]
  );
  const frame = buildReplayFrame(state);
  assert.equal(frame.players.length, 1);
  const fp = frame.players[0];
  assert.equal(fp.id, 'p1');
  assert.equal(typeof fp.x, 'number');
  assert.equal(fp.alive, true);
  assert.equal(fp.stocks, 3);
  assert.equal(frame.time, state.timeElapsed);
  assert.equal(frame.survivalRadius, state.survivalRadius);
  assert.equal(frame.flagX, state.flagX);
});

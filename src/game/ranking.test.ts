/**
 * Ranking board derivation (plan §6): the board is a pure function of
 * the recorded match log. These tests pin the placement gate, the
 * sort order and its tie-breaks, the weekly-seed board, and the rule
 * that unrated matches (casual, or ranked without a second human)
 * never move a rating.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLACEMENT_MATCHES,
  buildGlobalBoard,
  buildRecordedMatch,
  buildWeeklyBoard,
  softResetMmr,
  summarizeHandle,
  weekKey,
  type RecordedMatch,
} from './ranking';

const SEASON = 'Season 1';
let seq = 0;

function ratedMatch(
  entries: RecordedMatch['entries'],
  overrides: Partial<RecordedMatch> = {}
): RecordedMatch {
  seq += 1;
  return {
    id: `m-${seq}`,
    roomCode: 'KNOB-0000',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: true,
    rated: true,
    season: SEASON,
    playedAt: new Date(Date.UTC(2026, 0, 5, 12, seq)).toISOString(),
    entries,
    ...overrides,
  };
}

function entry(
  handle: string,
  won: boolean,
  knockouts: number,
  mmrAfter: number
): RecordedMatch['entries'][number] {
  return {
    handle,
    won,
    knockouts,
    deaths: won ? 0 : 2,
    mmrBefore: mmrAfter - (won ? 26 : -18),
    mmrAfter,
  };
}

/** Play `handle` through n rated wins at a fixed finishing MMR.
 *  Opponents rotate so no sparring partner accidentally places. */
function placedHandle(
  handle: string,
  n: number,
  finalMmr: number,
  kosPerMatch = 1
): RecordedMatch[] {
  const matches: RecordedMatch[] = [];
  for (let i = 0; i < n; i++) {
    matches.push(
      ratedMatch([
        entry(handle, true, kosPerMatch, finalMmr),
        entry(`Partner${i}`, false, 0, 1100),
      ])
    );
  }
  return matches;
}

test('placement gate: 4 rated matches is not enough, 5 places', () => {
  const four = placedHandle('Nova', PLACEMENT_MATCHES - 1, 1330);
  assert.equal(buildGlobalBoard(four, SEASON).length, 0);
  const summary4 = summarizeHandle(four, SEASON, 'Nova');
  assert.equal(summary4.placed, false);
  assert.equal(summary4.matchesToPlacement, 1);
  assert.equal(summary4.rank, null);

  const five = placedHandle('Nova', PLACEMENT_MATCHES, 1330);
  const board = buildGlobalBoard(five, SEASON);
  assert.equal(board.length, 1);
  assert.equal(board[0].handle, 'Nova');
  assert.equal(board[0].mmr, 1330);
  assert.equal(board[0].wins, 5);
  assert.equal(board[0].losses, 0);
  assert.equal(board[0].knockouts, 5);
  assert.equal(board[0].ratedMatches, 5);
  assert.equal(board[0].tier, 'Gold');
  const summary5 = summarizeHandle(five, SEASON, 'Nova');
  assert.equal(summary5.placed, true);
  assert.equal(summary5.rank, 1);
});

test('board order: MMR desc, then wins, then knockouts', () => {
  const matches: RecordedMatch[] = [
    // Alpha: highest MMR.
    ...placedHandle('Alpha', 5, 1500, 0),
    // Bravo and Charlie tie on MMR; Bravo has more wins.
    ...Array.from({ length: 5 }, (_, i) =>
      ratedMatch([
        entry('Bravo', i < 4, 1, 1400),
        entry(`FodderB${i}`, i >= 4, 0, 1000),
      ])
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      ratedMatch([
        entry('Charlie', i < 3, 9, 1400),
        entry(`FodderC${i}`, i >= 3, 0, 1000),
      ])
    ),
    // Delta and Echo tie on MMR and wins; Delta has more knockouts.
    ...Array.from({ length: 5 }, (_, i) =>
      ratedMatch([
        entry('Delta', i < 2, 4, 1300),
        entry(`FodderD${i}`, i >= 2, 0, 1000),
      ])
    ),
    ...Array.from({ length: 5 }, (_, i) =>
      ratedMatch([
        entry('Echo', i < 2, 1, 1300),
        entry(`FodderE${i}`, i >= 2, 0, 1000),
      ])
    ),
  ];
  const board = buildGlobalBoard(matches, SEASON);
  assert.deepEqual(
    board.map((e) => e.handle),
    ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']
  );
  assert.deepEqual(
    board.map((e) => e.rank),
    [1, 2, 3, 4, 5]
  );
});

test('unrated and other-season matches never move a rating', () => {
  const matches: RecordedMatch[] = [
    // Ranked room but a lone human (bots only): not rated.
    ...Array.from({ length: 6 }, () =>
      ratedMatch([entry('SoloFarmer', true, 5, 1900)], { rated: false })
    ),
    // Casual matches: not ranked at all.
    ...Array.from({ length: 6 }, () =>
      ratedMatch([entry('CasualCat', true, 5, 1900)], {
        ranked: false,
        rated: false,
      })
    ),
    // Rated, but last season.
    ...placedHandle('LastSeason', 6, 1900).map((m) => ({
      ...m,
      season: 'Season 0',
    })),
  ];
  assert.equal(buildGlobalBoard(matches, SEASON).length, 0);
  for (const handle of ['SoloFarmer', 'CasualCat', 'LastSeason']) {
    const s = summarizeHandle(matches, SEASON, handle);
    assert.equal(s.ratedMatches, 0, handle);
    assert.equal(s.mmr, null, handle);
    assert.equal(s.placed, false, handle);
  }
});

test('weekly board: this week, weekly map, rated only', () => {
  const now = new Date();
  const iso = (d: Date) => d.toISOString();
  const matches: RecordedMatch[] = [
    ratedMatch(
      [entry('Wendy', true, 3, 1300), entry('Opp1', false, 0, 1100)],
      { mapName: 'Weekly Arena', playedAt: iso(now) }
    ),
    ratedMatch(
      [entry('Wendy', false, 2, 1280), entry('Opp2', true, 1, 1250)],
      { mapName: 'Weekly Arena', playedAt: iso(now) }
    ),
    ratedMatch(
      [entry('Xavier', true, 1, 1300), entry('Opp3', false, 0, 1100)],
      { mapName: 'Weekly Arena', playedAt: iso(now) }
    ),
    // Same week, wrong map: excluded.
    ratedMatch([entry('Wendy', true, 9, 1400)], {
      mapName: 'Glacier Spire',
      playedAt: iso(now),
    }),
    // Weekly map, but eight days ago — a different week bucket.
    ratedMatch([entry('Wendy', true, 9, 1400)], {
      mapName: 'Weekly Arena',
      playedAt: iso(new Date(now.getTime() - 8 * 86400000)),
    }),
    // Weekly map this week but unrated: excluded.
    ratedMatch([entry('Wendy', true, 9, 1400)], {
      mapName: 'Weekly Arena',
      playedAt: iso(now),
      rated: false,
    }),
  ];
  assert.notEqual(
    weekKey(new Date(now.getTime() - 8 * 86400000)),
    weekKey(now)
  );
  const board = buildWeeklyBoard(matches, 'Weekly Arena', now);
  // Everyone in a rated match on the map appears (no placement gate
  // here): Wendy leads on KOs among the three 1-win players, and the
  // winless opponents trail on the handle tie-break.
  assert.deepEqual(
    board.map((e) => e.handle),
    ['Wendy', 'Opp2', 'Xavier', 'Opp1', 'Opp3']
  );
  const wendy = board.find((e) => e.handle === 'Wendy');
  assert.equal(wendy?.matches, 2);
  assert.equal(wendy?.wins, 1);
  assert.equal(wendy?.knockouts, 5);
});

test('softResetMmr halves the distance from 1200', () => {
  assert.equal(softResetMmr(1200), 1200);
  assert.equal(softResetMmr(1600), 1400);
  assert.equal(softResetMmr(800), 1000);
  assert.equal(softResetMmr(2100), 1650);
  assert.equal(softResetMmr(1201), 1201); // rounds toward staying put
});

test('buildRecordedMatch attaches MMR only when rated', () => {
  const results = [
    { name: 'A', won: true, knockouts: 2, deaths: 0 },
    { name: 'B', won: false, knockouts: 1, deaths: 3 },
  ];
  const rated = buildRecordedMatch({
    id: 'm-x',
    roomCode: 'KNOB-1',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: true,
    rated: true,
    season: SEASON,
    playedAt: '2026-01-05T12:00:00.000Z',
    results,
    mmrBeforeByHandle: { A: 1200, B: 1200 },
    mmrAfterByHandle: { A: 1232, B: 1184 },
  });
  assert.equal(rated.entries[0].mmrBefore, 1200);
  assert.equal(rated.entries[0].mmrAfter, 1232);
  assert.equal(rated.entries[1].mmrAfter, 1184);

  const unrated = buildRecordedMatch({
    id: 'm-y',
    roomCode: 'KNOB-1',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: true,
    rated: false,
    season: SEASON,
    playedAt: '2026-01-05T12:00:00.000Z',
    results,
    mmrBeforeByHandle: { A: 1200, B: 1200 },
    mmrAfterByHandle: { A: 1232, B: 1184 },
  });
  assert.equal(unrated.entries[0].mmrBefore, null);
  assert.equal(unrated.entries[0].mmrAfter, null);
});

test('buildRecordedMatch carries the room mode into the record', () => {
  // The server builds the record from the finished room match; the
  // mode it passes is the room's mode, and it must land on the record
  // unchanged for every mode — this is the value rankingdb persists.
  for (const mode of ['classic', 'survival', 'koth', 'ctf', 'arcade'] as const) {
    const record = buildRecordedMatch({
      id: `m-${mode}`,
      roomCode: 'KNOB-1',
      mapName: 'Glacier Spire',
      mode,
      ranked: true,
      rated: true,
      season: SEASON,
      playedAt: '2026-01-05T12:00:00.000Z',
      results: [{ name: 'A', won: true, knockouts: 0, deaths: 0 }],
      mmrBeforeByHandle: { A: 1200 },
      mmrAfterByHandle: { A: 1226 },
    });
    assert.equal(record.mode, mode);
  }
});

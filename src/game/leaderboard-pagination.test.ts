/**
 * Per-map board pagination + around-me (F3; CrazyGames spec §3.3,
 * plan F3 gate).
 *
 * Pages of a board must be stable and non-overlapping — their union
 * is the board — and the self block must show a placed player their
 * neighbourhood clipped correctly at the board's top and bottom,
 * while unplaced and unclaimed viewers get honest empty states.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateMapRecords,
  buildMapBoard,
  mapBoardSelf,
  paginateMapBoard,
  MAP_BOARD_PAGE_CAP,
} from './mapboard';
import type { RecordedMatch } from './ranking';

const SEASON = 'Season 1';
const GLACIER = 'Glacier Spire';

type Entry = [handle: string, won: boolean, knockouts: number, deaths: number];

function mkMatch(id: string, entries: Entry[]): RecordedMatch {
  return {
    id,
    roomCode: 'KNOB-1',
    mapName: GLACIER,
    mode: 'classic',
    ranked: false,
    rated: false,
    season: SEASON,
    playedAt: '2026-12-06T12:00:00.000Z',
    entries: entries.map(([handle, won, knockouts, deaths]) => ({
      handle,
      won,
      knockouts,
      deaths,
      mmrBefore: null,
      mmrAfter: null,
    })),
  };
}

let seq = 0;
/** `wins + losses` two-human matches for `handle`, one-off partners. */
function playRecord(
  matches: RecordedMatch[],
  handle: string,
  wins: number,
  losses: number
): void {
  for (let i = 0; i < wins + losses; i++) {
    seq += 1;
    const won = i < wins;
    matches.push(
      mkMatch(`fx-${seq}`, [
        [handle, won, 1, 1],
        [`Partner${seq}`, !won, 0, 0],
      ])
    );
  }
}

/** Fifteen claimed players, P01..P15, wins 1..15 over 15 matches each:
 *  the board order is exactly P15 down to P01. */
function fifteenPlayerBoard() {
  const matches: RecordedMatch[] = [];
  const claimed = new Set<string>();
  for (let i = 1; i <= 15; i++) {
    const handle = `P${String(i).padStart(2, '0')}`;
    claimed.add(handle);
    playRecord(matches, handle, i, 15 - i);
  }
  return { matches, claimed, board: buildMapBoard(matches, SEASON, GLACIER, claimed) };
}

test('pages are stable, non-overlapping, and their union is the board', () => {
  const { board } = fifteenPlayerBoard();
  assert.equal(board.length, 15);
  assert.equal(board[0].handle, 'P15');
  assert.equal(board[14].handle, 'P01');

  const p1 = paginateMapBoard(board, 6, 0);
  const p2 = paginateMapBoard(board, 6, 6);
  const p3 = paginateMapBoard(board, 6, 12);
  assert.equal(p1.total, 15);
  assert.equal(p2.total, 15);
  assert.equal(p3.total, 15);
  assert.deepEqual(
    [...p1.entries, ...p2.entries, ...p3.entries].map((e) => e.handle),
    board.map((e) => e.handle)
  );
  const seen = new Set<string>();
  for (const e of [...p1.entries, ...p2.entries, ...p3.entries]) {
    assert.ok(!seen.has(e.handle), `overlap at ${e.handle}`);
    seen.add(e.handle);
  }
});

test('no limit reads the whole board; offset alone reads the tail', () => {
  const { board } = fifteenPlayerBoard();
  assert.equal(paginateMapBoard(board).entries.length, 15);
  assert.equal(paginateMapBoard(board, null, null).entries.length, 15);
  const tail = paginateMapBoard(board, null, 13);
  assert.deepEqual(
    tail.entries.map((e) => e.handle),
    ['P02', 'P01']
  );
  assert.equal(tail.total, 15);
});

test('the page limit is capped and an offset past the end is an empty page', () => {
  const matches: RecordedMatch[] = [];
  const claimed = new Set<string>();
  for (let i = 1; i <= MAP_BOARD_PAGE_CAP + 20; i++) {
    const handle = `C${String(i).padStart(3, '0')}`;
    claimed.add(handle);
    playRecord(matches, handle, 1, 9);
  }
  const board = buildMapBoard(matches, SEASON, GLACIER, claimed);
  assert.equal(board.length, MAP_BOARD_PAGE_CAP + 20);
  const page = paginateMapBoard(board, 500, 0);
  assert.equal(page.entries.length, MAP_BOARD_PAGE_CAP);
  assert.equal(page.total, MAP_BOARD_PAGE_CAP + 20);

  const { board: small } = fifteenPlayerBoard();
  const past = paginateMapBoard(small, 6, 999);
  assert.deepEqual(past.entries, []);
  assert.equal(past.total, 15);
});

test('around-me shows five above and five below in the middle of the board', () => {
  const { matches, claimed, board } = fifteenPlayerBoard();
  const agg = aggregateMapRecords(matches, SEASON, GLACIER);
  const self = mapBoardSelf(board, agg, claimed, 'P08');
  assert.equal(self.placed, true);
  assert.equal(self.rank, 8);
  assert.equal(self.entry?.handle, 'P08');
  assert.deepEqual(
    self.around.map((e) => e.handle),
    ['P13', 'P12', 'P11', 'P10', 'P09', 'P07', 'P06', 'P05', 'P04', 'P03']
  );
});

test('around-me clips at the top and bottom of the board', () => {
  const { matches, claimed, board } = fifteenPlayerBoard();
  const agg = aggregateMapRecords(matches, SEASON, GLACIER);
  const top = mapBoardSelf(board, agg, claimed, 'P15');
  assert.equal(top.rank, 1);
  assert.deepEqual(
    top.around.map((e) => e.handle),
    ['P14', 'P13', 'P12', 'P11', 'P10']
  );
  const bottom = mapBoardSelf(board, agg, claimed, 'P01');
  assert.equal(bottom.rank, 15);
  assert.deepEqual(
    bottom.around.map((e) => e.handle),
    ['P06', 'P05', 'P04', 'P03', 'P02']
  );
});

test('unplaced and unclaimed self states are honest', () => {
  const { matches, claimed, board } = fifteenPlayerBoard();
  playRecord(matches, 'Newbie', 2, 3);
  claimed.add('Newbie');
  playRecord(matches, 'Guest', 12, 8);
  const agg = aggregateMapRecords(matches, SEASON, GLACIER);
  const liveBoard = buildMapBoard(matches, SEASON, GLACIER, claimed);

  const unplaced = mapBoardSelf(liveBoard, agg, claimed, 'Newbie');
  assert.equal(unplaced.claimed, true);
  assert.equal(unplaced.placed, false);
  assert.equal(unplaced.matches, 5);
  assert.equal(unplaced.matchesToPlacement, 5);
  assert.equal(unplaced.rank, null);
  assert.equal(unplaced.entry, null);
  assert.deepEqual(unplaced.around, []);

  const guest = mapBoardSelf(liveBoard, agg, claimed, 'Guest');
  assert.equal(guest.claimed, false);
  assert.equal(guest.placed, false);
  assert.equal(guest.matches, 20);
  assert.deepEqual(guest.around, []);
  assert.ok(board.length > 0);
});

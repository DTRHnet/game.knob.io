/**
 * Per-map board derivation memo (F3; CrazyGames spec §3.4, plan F3
 * gate).
 *
 * The memo is a cache of a pure derivation, never a second source of
 * truth: a cached read must equal a fresh derivation, a newly
 * recorded match must invalidate it on the next read (no restart),
 * a fresh claim must invalidate it too (a claim can place a player
 * whose qualifying matches were recorded earlier), and an empty or
 * failed log must stay safe.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMapBoard, MapBoardCache } from './mapboard';
import type { RecordedMatch } from './ranking';

const SEASON = 'Season 1';
const GLACIER = 'Glacier Spire';
const FACTORY = 'Factory Belts';

type Entry = [handle: string, won: boolean, knockouts: number, deaths: number];

function mkMatch(
  id: string,
  mapName: string,
  entries: Entry[]
): RecordedMatch {
  return {
    id,
    roomCode: 'KNOB-1',
    mapName,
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
function playSeries(
  matches: RecordedMatch[],
  handle: string,
  mapName: string,
  count: number,
  win: boolean
): void {
  for (let i = 0; i < count; i++) {
    seq += 1;
    matches.push(
      mkMatch(`fx-${seq}`, mapName, [
        [handle, win, 1, 1],
        [`Partner${seq}`, !win, 0, 0],
      ])
    );
  }
}

test('a cached read equals a fresh derivation and is served from the memo', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Alice', GLACIER, 11, true);
  playSeries(matches, 'Bob', GLACIER, 10, false);
  const claimed = new Set(['Alice', 'Bob']);
  const cache = new MapBoardCache();

  const first = cache.boardFor(matches, SEASON, GLACIER, claimed);
  assert.deepEqual(first, buildMapBoard(matches, SEASON, GLACIER, claimed));
  const second = cache.boardFor(matches, SEASON, GLACIER, claimed);
  assert.equal(second, first); // same array: the memo served it
});

test('a newly recorded qualifying match invalidates the memo on the next read', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Dave', GLACIER, 9, true);
  const claimed = new Set(['Dave']);
  const cache = new MapBoardCache();
  assert.equal(cache.boardFor(matches, SEASON, GLACIER, claimed).length, 0);

  playSeries(matches, 'Dave', GLACIER, 1, true);
  const board = cache.boardFor(matches, SEASON, GLACIER, claimed);
  assert.equal(board.length, 1);
  assert.equal(board[0].handle, 'Dave');
  assert.equal(board[0].matches, 10);
});

test('a match on another map still invalidates, and the result stays exact', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Alice', GLACIER, 10, true);
  const claimed = new Set(['Alice']);
  const cache = new MapBoardCache();
  const before = cache.boardFor(matches, SEASON, GLACIER, claimed);

  playSeries(matches, 'Alice', FACTORY, 1, true);
  const after = cache.boardFor(matches, SEASON, GLACIER, claimed);
  assert.notEqual(after, before); // recomputed under the new watermark
  assert.deepEqual(after, buildMapBoard(matches, SEASON, GLACIER, claimed));
  assert.deepEqual(after, before); // …to the same board: Glacier did not change
});

test('a fresh claim invalidates the memo: recorded history places the new claim', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Eve', GLACIER, 12, true);
  const cache = new MapBoardCache();
  assert.equal(cache.boardFor(matches, SEASON, GLACIER, new Set()).length, 0);
  const board = cache.boardFor(matches, SEASON, GLACIER, new Set(['Eve']));
  assert.equal(board.length, 1);
  assert.equal(board[0].handle, 'Eve');
});

test('an empty log is safe and does not stick', () => {
  const cache = new MapBoardCache();
  assert.deepEqual(cache.boardFor([], SEASON, GLACIER, new Set(['Alice'])), []);
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Alice', GLACIER, 10, true);
  const board = cache.boardFor(matches, SEASON, GLACIER, new Set(['Alice']));
  assert.equal(board.length, 1);
});

test('memo slots are per map and per season', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Alice', GLACIER, 10, true);
  playSeries(matches, 'Alice', FACTORY, 12, false);
  const claimed = new Set(['Alice']);
  const cache = new MapBoardCache();
  const glacier = cache.boardFor(matches, SEASON, GLACIER, claimed);
  const factory = cache.boardFor(matches, SEASON, FACTORY, claimed);
  assert.equal(glacier[0].wins, 10);
  assert.equal(factory[0].wins, 0);
  assert.equal(factory[0].matches, 12);
  assert.deepEqual(cache.boardFor(matches, 'Season 0', GLACIER, claimed), []);
});

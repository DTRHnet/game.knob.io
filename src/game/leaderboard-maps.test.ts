/**
 * Per-map boards (F3 · Per-map boards; design §4.6, plan F3 gate).
 *
 * The load-bearing properties: a map's board is an exact derivation
 * from the append-only match log — wins headline, the ≥10-match
 * placement gate, claimed handles only, ≥2-human matches only, ranked
 * and unranked both counting, season-scoped — and the raw aggregate
 * agrees with the F2 log derivation (deriveMapStatsFromLog) so the
 * board and the personal records can never quietly drift apart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateMapRecords,
  buildMapBoard,
  MAP_PLACEMENT_MATCHES,
} from './mapboard';
import { buildIdToName, buildNameToId, deriveMapStatsFromLog } from './mapstats';
import type { RecordedMatch } from './ranking';

const SEASON = 'Season 1';
const GLACIER = 'Glacier Spire';
const FACTORY = 'Factory Belts';

type Entry = [handle: string, won: boolean, knockouts: number, deaths: number];

function mkMatch(
  id: string,
  mapName: string,
  entries: Entry[],
  opts: { season?: string; ranked?: boolean } = {}
): RecordedMatch {
  return {
    id,
    roomCode: 'KNOB-1',
    mapName,
    mode: 'classic',
    ranked: opts.ranked ?? false,
    rated: false,
    season: opts.season ?? SEASON,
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
/** `count` two-human matches for `handle` on `mapName`, each against a
 *  one-off partner who never accumulates a record of their own. */
function playSeries(
  matches: RecordedMatch[],
  handle: string,
  mapName: string,
  count: number,
  line: { win: boolean; knockouts: number; deaths: number },
  opts: { season?: string; ranked?: boolean } = {}
): void {
  for (let i = 0; i < count; i++) {
    seq += 1;
    matches.push(
      mkMatch(
        `fx-${seq}`,
        mapName,
        [
          [handle, line.win, line.knockouts, line.deaths],
          [`Partner${seq}`, !line.win, 0, 0],
        ],
        opts
      )
    );
  }
}

test('two maps produce separate boards with the exact expected order and totals', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Alice', GLACIER, 12, { win: true, knockouts: 2, deaths: 1 });
  playSeries(matches, 'Bob', GLACIER, 8, { win: true, knockouts: 5, deaths: 2 });
  playSeries(matches, 'Bob', GLACIER, 3, { win: false, knockouts: 5, deaths: 2 });
  playSeries(matches, 'Carol', GLACIER, 8, { win: true, knockouts: 1, deaths: 3 });
  playSeries(matches, 'Carol', GLACIER, 2, { win: false, knockouts: 1, deaths: 3 });
  playSeries(matches, 'Alice', FACTORY, 3, { win: true, knockouts: 4, deaths: 0 });
  playSeries(matches, 'Alice', FACTORY, 7, { win: false, knockouts: 4, deaths: 2 });
  const claimed = new Set(['Alice', 'Bob', 'Carol']);

  const glacier = buildMapBoard(matches, SEASON, GLACIER, claimed);
  assert.deepEqual(
    glacier.map((e) => e.handle),
    ['Alice', 'Bob', 'Carol']
  );
  assert.deepEqual(glacier[0], {
    rank: 1,
    handle: 'Alice',
    wins: 12,
    losses: 0,
    matches: 12,
    winRate: 1,
    knockouts: 24,
    falls: 12,
    kd: 2,
  });
  // Bob and Carol tie on wins; knockouts break the tie (weekly-board order).
  assert.equal(glacier[1].handle, 'Bob');
  assert.equal(glacier[1].wins, 8);
  assert.equal(glacier[1].losses, 3);
  assert.equal(glacier[1].knockouts, 55);
  assert.equal(glacier[2].handle, 'Carol');
  assert.equal(glacier[2].knockouts, 10);

  const factory = buildMapBoard(matches, SEASON, FACTORY, claimed);
  assert.deepEqual(
    factory.map((e) => [e.handle, e.wins, e.matches]),
    [['Alice', 3, 10]]
  );
});

test('the placement gate is exactly 10 qualifying matches on the map', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Dave', GLACIER, 9, { win: true, knockouts: 1, deaths: 1 });
  const claimed = new Set(['Dave']);
  assert.equal(buildMapBoard(matches, SEASON, GLACIER, claimed).length, 0);
  playSeries(matches, 'Dave', GLACIER, 1, { win: false, knockouts: 1, deaths: 1 });
  const board = buildMapBoard(matches, SEASON, GLACIER, claimed);
  assert.equal(board.length, 1);
  assert.equal(board[0].handle, 'Dave');
  assert.equal(board[0].matches, MAP_PLACEMENT_MATCHES);
});

test('unclaimed handles never appear, however many matches they have', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Eve', GLACIER, 15, { win: true, knockouts: 3, deaths: 0 });
  playSeries(matches, 'Alice', GLACIER, 10, { win: true, knockouts: 1, deaths: 1 });
  const board = buildMapBoard(matches, SEASON, GLACIER, new Set(['Alice']));
  assert.deepEqual(
    board.map((e) => e.handle),
    ['Alice']
  );
  // The raw record still counts Eve — the gate is on appearance, not history.
  assert.equal(aggregateMapRecords(matches, SEASON, GLACIER).get('Eve')?.matches, 15);
  // Once claimed, the same derivation places her from the same log.
  const afterClaim = buildMapBoard(
    matches,
    SEASON,
    GLACIER,
    new Set(['Alice', 'Eve'])
  );
  assert.equal(afterClaim[0].handle, 'Eve');
});

test('solo (one-human) matches never feed a board', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Frank', GLACIER, 9, { win: true, knockouts: 2, deaths: 0 });
  for (let i = 0; i < 6; i++) {
    seq += 1;
    matches.push(
      mkMatch(`fx-${seq}`, GLACIER, [['Frank', true, 9, 0]])
    );
  }
  const agg = aggregateMapRecords(matches, SEASON, GLACIER);
  assert.equal(agg.get('Frank')?.matches, 9);
  assert.equal(
    buildMapBoard(matches, SEASON, GLACIER, new Set(['Frank'])).length,
    0
  );
});

test('ranked and unranked human matches both count toward a records board', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Grace', GLACIER, 5, { win: true, knockouts: 1, deaths: 1 }, { ranked: true });
  playSeries(matches, 'Grace', GLACIER, 5, { win: false, knockouts: 1, deaths: 1 }, { ranked: false });
  const board = buildMapBoard(matches, SEASON, GLACIER, new Set(['Grace']));
  assert.equal(board.length, 1);
  assert.equal(board[0].matches, 10);
  assert.equal(board[0].wins, 5);
});

test('boards are season-scoped: other seasons do not count', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Heidi', GLACIER, 10, { win: true, knockouts: 1, deaths: 1 }, { season: 'Season 0' });
  playSeries(matches, 'Heidi', GLACIER, 3, { win: true, knockouts: 1, deaths: 1 });
  assert.equal(
    buildMapBoard(matches, SEASON, GLACIER, new Set(['Heidi'])).length,
    0
  );
  assert.equal(aggregateMapRecords(matches, SEASON, GLACIER).get('Heidi')?.matches, 3);
  assert.equal(
    buildMapBoard(matches, 'Season 0', GLACIER, new Set(['Heidi'])).length,
    1
  );
});

test('the board aggregate equals the F2 log derivation over the same log', () => {
  const matches: RecordedMatch[] = [];
  playSeries(matches, 'Alice', GLACIER, 6, { win: true, knockouts: 2, deaths: 1 });
  playSeries(matches, 'Alice', GLACIER, 4, { win: false, knockouts: 0, deaths: 3 });
  playSeries(matches, 'Bob', GLACIER, 7, { win: true, knockouts: 5, deaths: 2 });
  playSeries(matches, 'Alice', FACTORY, 5, { win: true, knockouts: 4, deaths: 0 });
  playSeries(matches, 'Bob', FACTORY, 2, { win: false, knockouts: 1, deaths: 6 });

  const derived = deriveMapStatsFromLog(matches, buildNameToId(), buildIdToName());
  for (const [mapName, mapId] of [
    [GLACIER, 'glacier-spire'],
    [FACTORY, 'factory-belts'],
  ] as const) {
    const agg = aggregateMapRecords(matches, SEASON, mapName);
    for (const handle of ['Alice', 'Bob']) {
      const fromLog = derived[handle]?.[mapId];
      const fromBoard = agg.get(handle);
      assert.ok(fromLog && fromBoard, `${handle} on ${mapName}`);
      assert.equal(fromBoard.matches, fromLog.played);
      assert.equal(fromBoard.wins, fromLog.wins);
      assert.equal(fromBoard.knockouts, fromLog.knockouts);
      assert.equal(fromBoard.falls, fromLog.falls);
    }
  }
});

/**
 * F4 — the season calendar: Season 1 through 2027-03-31,
 * quarterly after that (Kev's decision, 2026-12-06). Pure date
 * logic; the boundary cases either side of each edge are the
 * point of the suite.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidSeasonName,
  parseSeasonNumber,
  seasonForDate,
  seasonMetaForName,
  seasonNumberForDate,
  seasonWindow,
} from './seasons';

test('Season 1 metadata: ranking launch to the end of 2027-03-31', () => {
  const s1 = seasonWindow(1);
  assert.equal(s1.name, 'Season 1');
  assert.equal(s1.startedAt, '2026-12-04T00:00:00.000Z');
  assert.equal(s1.endsAt, '2027-03-31T23:59:59.999Z');
});

test('quarterly windows after Season 1', () => {
  const s2 = seasonWindow(2);
  assert.equal(s2.startedAt, '2027-04-01T00:00:00.000Z');
  assert.equal(s2.endsAt, '2027-06-30T23:59:59.999Z');
  const s3 = seasonWindow(3);
  assert.equal(s3.startedAt, '2027-07-01T00:00:00.000Z');
  assert.equal(s3.endsAt, '2027-09-30T23:59:59.999Z');
  const s4 = seasonWindow(4);
  assert.equal(s4.startedAt, '2027-10-01T00:00:00.000Z');
  assert.equal(s4.endsAt, '2027-12-31T23:59:59.999Z');
  const s5 = seasonWindow(5);
  assert.equal(s5.startedAt, '2028-01-01T00:00:00.000Z');
  assert.equal(s5.endsAt, '2028-03-31T23:59:59.999Z');
});

test('windows are contiguous: next start is 1 ms after previous end', () => {
  for (let n = 1; n <= 8; n++) {
    const a = seasonWindow(n);
    const b = seasonWindow(n + 1);
    assert.equal(Date.parse(b.startedAt) - Date.parse(a.endsAt), 1);
  }
});

test('current season by date: before the Season 1 end', () => {
  assert.equal(seasonNumberForDate(new Date('2026-12-06T12:00:00Z')), 1);
  assert.equal(seasonNumberForDate(new Date('2027-03-31T23:59:59.999Z')), 1);
  assert.equal(seasonForDate(new Date('2027-02-15T00:00:00Z')).name, 'Season 1');
});

test('current season by date: Season 2 from 2027-04-01', () => {
  assert.equal(seasonNumberForDate(new Date('2027-04-01T00:00:00.000Z')), 2);
  assert.equal(seasonNumberForDate(new Date('2027-06-30T23:59:59.999Z')), 2);
  assert.equal(seasonNumberForDate(new Date('2027-07-01T00:00:00.000Z')), 3);
});

test('current season by date: Season 5 in early 2028', () => {
  assert.equal(seasonForDate(new Date('2028-02-15T12:00:00Z')).name, 'Season 5');
  const s5 = seasonForDate(new Date('2028-02-15T12:00:00Z'));
  assert.equal(s5.startedAt, '2028-01-01T00:00:00.000Z');
  assert.equal(s5.endsAt, '2028-03-31T23:59:59.999Z');
});

test('season number never decreases across a two-year daily sweep', () => {
  let prev = 0;
  for (let t = Date.parse('2026-12-01T00:00:00Z'); t < Date.parse('2028-12-01T00:00:00Z'); t += 86_400_000) {
    const n = seasonNumberForDate(new Date(t));
    assert.ok(n >= prev, `season went backwards at ${new Date(t).toISOString()}`);
    prev = n;
  }
});

test('season names: canonical parse and validation', () => {
  assert.equal(parseSeasonNumber('Season 1'), 1);
  assert.equal(parseSeasonNumber('Season 12'), 12);
  assert.equal(parseSeasonNumber('season 1'), null);
  assert.equal(parseSeasonNumber('Season 0'), null);
  assert.equal(parseSeasonNumber('Season '), null);
  assert.equal(parseSeasonNumber('S2'), null);
  assert.equal(parseSeasonNumber(''), null);
  assert.equal(isValidSeasonName('Season 2'), true);
  assert.equal(isValidSeasonName('2027-Q2'), false);
});

test('metadata by name matches metadata by date', () => {
  assert.deepEqual(seasonMetaForName('Season 2'), seasonWindow(2));
  assert.equal(seasonMetaForName('Pre-season'), null);
});

test('invalid inputs throw instead of guessing', () => {
  assert.throws(() => seasonForDate(new Date('not a date')));
  assert.throws(() => seasonWindow(0));
  assert.throws(() => seasonWindow(1.5));
});

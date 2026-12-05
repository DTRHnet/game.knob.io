/**
 * Matchmaking queue (plan §7-P3): the pure pool logic behind the
 * public queue. Clock is injected, so every case is deterministic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CASUAL_SOLO_WAIT_MS,
  MatchmakingQueue,
  rankedWindow,
  type QueueEntry,
} from './matchmaking';

let seq = 0;
function entry(partial: Partial<QueueEntry> = {}): QueueEntry {
  seq += 1;
  return {
    connId: `c-${seq}`,
    handle: `P${seq}`,
    color: '#F59E0B',
    mmr: 1200,
    ranked: true,
    region: 'NA-West',
    joinedAt: 0,
    ...partial,
  };
}

const T0 = 1_000_000;

test('ranked window starts at 200 and widens to the 600 cap', () => {
  assert.equal(rankedWindow(0), 200);
  assert.equal(rankedWindow(10_000), 250);
  assert.equal(rankedWindow(80_000), 600);
  assert.equal(rankedWindow(10_000_000), 600);
});

test('ranked never forms with a single human (a 1-human match cannot be rated)', () => {
  const q = new MatchmakingQueue();
  q.join(entry({ joinedAt: T0 }));
  assert.deepEqual(q.poll(T0 + 10 * 60_000), []);
  assert.equal(q.poolSize(true), 1);
});

test('ranked forms a pair inside the MMR window, longest-waiting first', () => {
  const q = new MatchmakingQueue();
  const a = entry({ mmr: 1200, joinedAt: T0 });
  const b = entry({ mmr: 1350, joinedAt: T0 + 1000 });
  q.join(b);
  q.join(a);
  const groups = q.poll(T0 + 2000);
  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].map((e) => e.connId),
    [a.connId, b.connId]
  );
  assert.equal(q.poolSize(true), 0);
});

test('ranked holds an out-of-window pair until the anchor window widens', () => {
  const q = new MatchmakingQueue();
  q.join(entry({ mmr: 1000, joinedAt: T0 }));
  q.join(entry({ mmr: 1500, joinedAt: T0 + 1000 }));
  // 500 apart: outside the base 200 and still outside at +30 s (350).
  assert.deepEqual(q.poll(T0 + 30_000), []);
  // At +60 s the window is 500: the pair forms.
  const groups = q.poll(T0 + 60_000);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 2);
});

test('ranked caps a group at 4 and keeps forming with the rest', () => {
  const q = new MatchmakingQueue();
  for (let i = 0; i < 6; i++) q.join(entry({ joinedAt: T0 + i * 100 }));
  const groups = q.poll(T0 + 1000);
  assert.deepEqual(
    groups.map((g) => g.length),
    [4, 2]
  );
  assert.equal(q.poolSize(true), 0);
});

test('casual forms immediately at 2 and ignores MMR', () => {
  const q = new MatchmakingQueue();
  q.join(entry({ ranked: false, mmr: 600, joinedAt: T0 }));
  q.join(entry({ ranked: false, mmr: 2400, joinedAt: T0 + 500 }));
  const groups = q.poll(T0 + 600);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 2);
});

test('a lone casual entry goes solo only after the solo wait', () => {
  const q = new MatchmakingQueue();
  q.join(entry({ ranked: false, joinedAt: T0 }));
  assert.deepEqual(q.poll(T0 + CASUAL_SOLO_WAIT_MS - 1), []);
  const groups = q.poll(T0 + CASUAL_SOLO_WAIT_MS);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].length, 1);
});

test('pools are independent: ranked and casual never mix', () => {
  const q = new MatchmakingQueue();
  q.join(entry({ ranked: true, joinedAt: T0 }));
  q.join(entry({ ranked: false, joinedAt: T0 }));
  assert.deepEqual(q.poll(T0 + 1000), []);
  assert.equal(q.poolSize(true), 1);
  assert.equal(q.poolSize(false), 1);
});

test('leave removes, re-join replaces, position is per-pool FIFO', () => {
  const q = new MatchmakingQueue();
  const a = entry({ joinedAt: T0 });
  const b = entry({ joinedAt: T0 + 100 });
  const c = entry({ ranked: false, joinedAt: T0 + 50 });
  q.join(a);
  q.join(b);
  q.join(c);
  assert.equal(q.positionOf(a.connId), 1);
  assert.equal(q.positionOf(b.connId), 2);
  assert.equal(q.positionOf(c.connId), 1);
  // Re-join with a new pool preference replaces the old entry.
  q.join({ ...b, ranked: false, joinedAt: T0 + 200 });
  assert.equal(q.poolSize(true), 1);
  assert.equal(q.poolSize(false), 2);
  assert.equal(q.leave(a.connId), true);
  assert.equal(q.leave(a.connId), false);
  assert.equal(q.positionOf(a.connId), 0);
  assert.equal(q.has(b.connId), true);
});

test('takeSolo: a lone waiter can be taken out as a one-human group', () => {
  const q = new MatchmakingQueue();
  const a = entry({ ranked: true, joinedAt: T0 });
  q.join(a);
  const group = q.takeSolo(a.connId);
  assert.equal(group?.length, 1);
  assert.equal(group?.[0].connId, a.connId);
  assert.equal(q.has(a.connId), false);
  assert.equal(q.poolSize(true), 0);
});

test('takeSolo: refuses when the pool has other waiters or conn is absent', () => {
  const q = new MatchmakingQueue();
  const a = entry({ joinedAt: T0 });
  const b = entry({ joinedAt: T0 + 100 });
  q.join(a);
  q.join(b);
  assert.equal(q.takeSolo(a.connId), null);
  assert.equal(q.poolSize(true), 2);
  assert.equal(q.takeSolo('nobody'), null);
});

test('takeSolo: pools stay independent — a casual waiter does not block a ranked solo', () => {
  const q = new MatchmakingQueue();
  const r = entry({ ranked: true, joinedAt: T0 });
  const c = entry({ ranked: false, joinedAt: T0 });
  q.join(r);
  q.join(c);
  const group = q.takeSolo(r.connId);
  assert.equal(group?.[0].connId, r.connId);
  assert.equal(q.poolSize(false), 1);
});

/**
 * Gate state (F1 · The gate; design §4.4): no play path opens
 * until a name and a colour have been ACTIVELY chosen. Shipped
 * defaults never satisfy the gate; chosen flags persist across
 * reloads; changing name/colour later never re-triggers it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gateSatisfied,
  loadGate,
  loadOrCreateSessionId,
  playPathDecision,
  saveGate,
  type GateChoice,
  type KeyValueStorage,
} from './gate';

class MemoryStorage implements KeyValueStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

const CHOSEN: GateChoice = {
  name: 'Nova',
  color: '#06B6D4',
  claimed: true,
  nameChosen: true,
  colourChosen: true,
};

/** What a fresh browser holds before anyone chooses: the shipped
 *  default identity with neither flag set. */
const DEFAULTS: GateChoice = {
  name: 'Pilot',
  color: '#F59E0B',
  claimed: false,
  nameChosen: false,
  colourChosen: false,
};

test('shipped defaults do not satisfy the gate', () => {
  assert.equal(gateSatisfied(null), false);
  assert.equal(gateSatisfied(DEFAULTS), false);
  // Even a plausible name/colour fails while the flags are unset:
  // it is the act of choosing that opens the gate, not the values.
  assert.equal(
    gateSatisfied({ ...CHOSEN, nameChosen: false }),
    false
  );
  assert.equal(
    gateSatisfied({ ...CHOSEN, colourChosen: false }),
    false
  );
});

test('an active choice satisfies the gate for every play path', () => {
  assert.equal(gateSatisfied(CHOSEN), true);
  for (const path of ['local', 'queue', 'lobby-create', 'lobby-join'] as const) {
    assert.equal(playPathDecision(CHOSEN, path), 'allow', path);
    assert.equal(playPathDecision(DEFAULTS, path), 'sheet', path);
    assert.equal(playPathDecision(null, path), 'sheet', path);
  }
});

test('chosen state persists across a reload', () => {
  const storage = new MemoryStorage();
  assert.equal(loadGate(storage), null);
  saveGate(storage, CHOSEN);
  const restored = loadGate(storage);
  assert.deepEqual(restored, CHOSEN);
  assert.equal(gateSatisfied(restored), true);
});

test('changing name or colour later does not re-trigger the gate', () => {
  const storage = new MemoryStorage();
  saveGate(storage, CHOSEN);
  const edited: GateChoice = {
    ...CHOSEN,
    name: 'Vortex',
    color: '#FF4D3D',
    claimed: false,
  };
  saveGate(storage, edited);
  const restored = loadGate(storage);
  assert.equal(gateSatisfied(restored), true);
  assert.equal(playPathDecision(restored, 'local'), 'allow');
});

test('a corrupt or partial stored choice reads as no choice', () => {
  const storage = new MemoryStorage();
  storage.setItem('knob.gate.v1', '{not json');
  assert.equal(loadGate(storage), null);
  storage.setItem('knob.gate.v1', JSON.stringify({ name: 'Nova' }));
  assert.equal(loadGate(storage), null);
});

test('a stored choice with an out-of-set colour or bad name fails', () => {
  assert.equal(gateSatisfied({ ...CHOSEN, color: '#123456' }), false);
  assert.equal(gateSatisfied({ ...CHOSEN, name: 'ab' }), false);
  assert.equal(gateSatisfied({ ...CHOSEN, name: '[KNOB] Zeus' }), false);
});

test('guest session id is created once and then stable', () => {
  const storage = new MemoryStorage();
  let counter = 0;
  const gen = () => `sess-${++counter}`;
  const first = loadOrCreateSessionId(storage, gen);
  const second = loadOrCreateSessionId(storage, gen);
  assert.equal(first, 'sess-1');
  assert.equal(second, first);
  // A different browser profile gets its own session.
  const other = new MemoryStorage();
  assert.notEqual(loadOrCreateSessionId(other, gen), first);
});

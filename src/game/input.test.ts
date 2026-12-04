import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANALOG_DEADZONE,
  EMPTY_INPUT,
  InputQueue,
  shapeAnalog,
} from './input';
import { FIXED_PHYSICS_DT } from './physics';
import type { PlayerInput } from './types';

const DT = FIXED_PHYSICS_DT;

test('shapeAnalog: deadzone collapses drift, full deflection is 1, curve bends midrange', () => {
  assert.equal(shapeAnalog(0), 0);
  assert.equal(shapeAnalog(0.1), 0);
  assert.equal(shapeAnalog(-0.14), 0);
  assert.equal(shapeAnalog(ANALOG_DEADZONE), 0);
  assert.equal(shapeAnalog(1), 1);
  assert.equal(shapeAnalog(-1), -1);
  assert.equal(shapeAnalog(2.5), 1); // clamped
  assert.equal(shapeAnalog(Number.NaN), 0);

  // Midpoint of the rescaled range (0.15 + 0.5 * 0.85 = 0.575) -> 0.5^1.3
  const mid = shapeAnalog(0.575);
  assert.ok(Math.abs(mid - Math.pow(0.5, 1.3)) < 1e-9, `mid=${mid}`);
  assert.ok(mid < 0.5, 'response curve makes mid-stick gentler than linear');

  // Monotonic across the range, symmetric for negatives
  let prev = 0;
  for (let v = ANALOG_DEADZONE; v <= 1.0001; v += 0.05) {
    const s = shapeAnalog(v);
    assert.ok(s >= prev, `not monotonic at ${v}`);
    prev = s;
    assert.ok(Math.abs(shapeAnalog(-v) + s) < 1e-12, 'symmetric');
  }
});

test('InputQueue serves latched states in timestamp order, one step each minimum', () => {
  const q = new InputQueue();
  const a: PlayerInput = { ...EMPTY_INPUT, right: true };
  const b: PlayerInput = { ...EMPTY_INPUT, left: true };
  const c: PlayerInput = { ...EMPTY_INPUT, up: true };
  q.push(0.01, a);
  q.push(0.02, b);
  q.push(0.03, c);

  // Steps start at 0, 1/120, 2/120, 3/120, 4/120
  assert.deepEqual(q.inputForStep(0), EMPTY_INPUT); // nothing due yet
  assert.deepEqual(q.inputForStep(1 * DT), EMPTY_INPUT); // a (t=0.01) not due until step start >= 0.01
  assert.deepEqual(q.inputForStep(2 * DT), a);
  assert.deepEqual(q.inputForStep(3 * DT), b);
  assert.deepEqual(q.inputForStep(4 * DT), c);
  assert.equal(q.pendingCount, 0);
});

test('InputQueue captures a tap that starts and ends between two steps', () => {
  const q = new InputQueue();
  // Jump pressed and released entirely inside the first step interval.
  q.push(0.001, { ...EMPTY_INPUT, up: true });
  q.push(0.002, { ...EMPTY_INPUT, up: false });

  assert.equal(q.inputForStep(0).up, false); // not due at step start 0
  assert.equal(q.inputForStep(1 * DT).up, true); // the tap IS served...
  assert.equal(q.inputForStep(2 * DT).up, false); // ...for exactly one step
  assert.equal(q.inputForStep(3 * DT).up, false);
});

test('InputQueue dedupes identical snapshots and clamps timestamps to be non-decreasing', () => {
  const q = new InputQueue();
  const held: PlayerInput = { ...EMPTY_INPUT, right: true };
  q.push(0.05, held);
  q.push(0.06, held); // identical poll snapshot -> dropped
  q.push(0.07, { ...EMPTY_INPUT, right: true }); // still identical -> dropped
  assert.equal(q.pendingCount, 1);

  // An out-of-order timestamp is clamped, preserving push order.
  q.push(0.01, { ...EMPTY_INPUT, left: true });
  assert.equal(q.pendingCount, 2);
  assert.equal(q.inputForStep(0.05).right, true);
  assert.equal(q.inputForStep(0.07).left, true); // clamped timestamp: due at 0.07, in push order
});

test('InputQueue reset clears pending states back to empty', () => {
  const q = new InputQueue();
  q.push(0, { ...EMPTY_INPUT, right: true });
  q.inputForStep(0);
  q.reset();
  assert.equal(q.pendingCount, 0);
  assert.deepEqual(q.inputForStep(0), EMPTY_INPUT);
  assert.equal(q.currentInput, EMPTY_INPUT);
});

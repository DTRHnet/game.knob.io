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
import {
  createMatchState,
  stepMatchFixed,
} from './physics';
import { BUILTIN_MAPS } from './maps';
import type { ArenaMap, CosmeticLoadout, MatchConfig } from './types';

// --- Integration: queue driving the real fixed-step sim -------------------

const LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

function makeMap(): ArenaMap {
  return {
    ...BUILTIN_MAPS[0],
    id: 'input-test-map',
    platforms: [
      { id: 'floor', x: 640, y: 500, w: 1200, h: 30, angle: 0, material: 'standard', active: true },
    ],
    zones: [],
    bumpers: [],
    triggers: [],
  };
}

const CONFIG: MatchConfig = {
  mode: 'classic',
  advancedPhysics: false,
  arcadeModifier: 'none',
  physicsPreset: 'map_default',
  ranked: false,
  stocks: 3,
  timeLimitSec: 120,
  region: 'NA-West',
};

test('a one-step latched jump tap makes the player jump in the real sim', () => {
  const state = createMatchState(makeMap(), CONFIG, [
    { id: 'p1', name: 'P1', isHuman: true, aiPolicy: 'brawler', team: 0, loadout: LOADOUT },
  ]);
  const p = state.players[0];
  p.x = 640;
  p.y = 463;
  p.grounded = true;

  const queue = new InputQueue();
  queue.push(0, { ...EMPTY_INPUT, up: true });
  queue.push(0.001, { ...EMPTY_INPUT, up: false }); // released almost immediately

  const acc = { current: 0 };
  const stepCounter = { current: 0 };
  const events = stepMatchFixed(state, 1 / 60, {}, acc, {
    stepCounterRef: stepCounter,
    inputForStep: (_idx, simTimeSec) => ({ p1: queue.inputForStep(simTimeSec) }),
  });

  assert.equal(stepCounter.current, 2); // 1/60 s at 120 Hz = 2 steps
  assert.ok(events.jumps >= 1 || p.vy < 0, `expected a jump, vy=${p.vy}`);
});

test('latched hold-right drives movement; releasing the latch stops acceleration', () => {
  const state = createMatchState(makeMap(), CONFIG, [
    { id: 'p1', name: 'P1', isHuman: true, aiPolicy: 'brawler', team: 0, loadout: LOADOUT },
  ]);
  const p = state.players[0];
  p.x = 300;
  p.y = 463;
  p.grounded = true;

  const queue = new InputQueue();
  queue.push(0, { ...EMPTY_INPUT, right: true });
  const acc = { current: 0 };
  const stepCounter = { current: 0 };
  const drive = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      stepMatchFixed(state, 1 / 60, {}, acc, {
        stepCounterRef: stepCounter,
        inputForStep: (_idx, simTimeSec) => ({ p1: queue.inputForStep(simTimeSec) }),
      });
    }
  };

  drive(30); // 0.5 s holding right
  const vxHeld = p.vx;
  assert.ok(vxHeld > 100, `expected real speed while held, vx=${vxHeld}`);
  assert.ok(p.x > 300, 'player moved right');

  queue.push(stepCounter.current * DT, { ...EMPTY_INPUT });
  drive(60); // 1 s released: ground friction coasts to a stop
  assert.ok(Math.abs(p.vx) < vxHeld * 0.25, `expected coast-down, vx=${p.vx}`);
});

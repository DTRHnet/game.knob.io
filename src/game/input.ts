import type { PlayerInput } from './types';

/**
 * Event-latched input for the fixed 120 Hz simulation.
 *
 * The frame loop used to poll a key-set once per rAF frame and feed that one
 * snapshot to every physics substep in the frame. On a 120/144 Hz display a
 * frame is shorter than a physics step, so a quick tap could fall entirely
 * between two polls and the in-sim jump buffer never saw it.
 *
 * Instead, input sources (keyboard events, touch callbacks, and the
 * gamepad poller at frame time) push timestamped snapshots into an
 * InputQueue. The fixed-step driver samples the queue once per substep.
 * Every latched state is guaranteed to be served to at least one full
 * physics step before the next state replaces it, so a tap that starts and
 * ends between two frames still registers as a one-step press — which is
 * all the edge-triggered jump buffer needs.
 */

export const ANALOG_DEADZONE = 0.15;
export const ANALOG_RESPONSE_EXPONENT = 1.3;

export const EMPTY_INPUT: PlayerInput = {
  left: false,
  right: false,
  up: false,
  down: false,
  heavy: false,
  emote: false,
  spinLeft: false,
  spinRight: false,
  aimAngle: null,
  moveX: 0,
};

/**
 * Shape a raw analog axis value (-1..1) into a movement magnitude:
 * values inside the deadzone collapse to 0 (kills stick drift), the
 * remaining range is rescaled to 0..1 and bent by the response curve
 * so small pushes walk and full pushes run.
 */
export function shapeAnalog(
  value: number,
  deadzone: number = ANALOG_DEADZONE,
  exponent: number = ANALOG_RESPONSE_EXPONENT
): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(-1, Math.min(1, value));
  const mag = Math.abs(clamped);
  if (mag <= deadzone) return 0;
  const scaled = (mag - deadzone) / (1 - deadzone);
  return Math.sign(clamped) * Math.pow(scaled, exponent);
}

function normalizeInput(input: PlayerInput): PlayerInput {
  return {
    left: Boolean(input.left),
    right: Boolean(input.right),
    up: Boolean(input.up),
    down: Boolean(input.down),
    heavy: Boolean(input.heavy),
    emote: Boolean(input.emote),
    spinLeft: Boolean(input.spinLeft),
    spinRight: Boolean(input.spinRight),
    aimAngle:
      input.aimAngle !== undefined && input.aimAngle !== null && Number.isFinite(input.aimAngle)
        ? input.aimAngle
        : null,
    moveX:
      typeof input.moveX === 'number' && Number.isFinite(input.moveX)
        ? Math.max(-1, Math.min(1, input.moveX))
        : 0,
  };
}

function inputsEqual(a: PlayerInput, b: PlayerInput): boolean {
  return (
    a.left === b.left &&
    a.right === b.right &&
    a.up === b.up &&
    a.down === b.down &&
    a.heavy === b.heavy &&
    a.emote === b.emote &&
    a.spinLeft === b.spinLeft &&
    a.spinRight === b.spinRight &&
    a.aimAngle === b.aimAngle &&
    a.moveX === b.moveX
  );
}

interface LatchedEvent {
  /** Simulation-time seconds at which this state was latched. */
  t: number;
  input: PlayerInput;
}

export class InputQueue {
  private events: LatchedEvent[] = [];
  private cursor = 0; // index of the next unapplied event
  private current: PlayerInput = EMPTY_INPUT;
  // Steps the current state has been served for. Starts unbounded so the
  // very first latched state may replace the empty state immediately.
  private servedSteps = Number.POSITIVE_INFINITY;
  private lastPushT = Number.NEGATIVE_INFINITY;

  /**
   * Latch a new input state at simulation time `tSec`. Timestamps are
   * clamped to be non-decreasing, and a snapshot identical to the latest
   * known state is dropped (pollers may push every frame).
   */
  push(tSec: number, input: PlayerInput): void {
    const t = Math.max(tSec, this.lastPushT);
    this.lastPushT = t;
    const normalized = normalizeInput(input);
    const last = this.events[this.events.length - 1];
    const baseline = last ? last.input : this.current;
    if (inputsEqual(baseline, normalized)) return;
    this.events.push({ t, input: normalized });
  }

  /**
   * Return the input state the physics step starting at `stepStartSec`
   * should see. Advances to the next latched event only when it is due
   * (its timestamp is not after the step start) AND the current state has
   * already been served for at least one full step — that guarantee is
   * what makes sub-frame taps visible to the simulation.
   */
  inputForStep(stepStartSec: number): PlayerInput {
    const next = this.events[this.cursor];
    if (next && next.t <= stepStartSec && this.servedSteps >= 1) {
      this.current = next.input;
      this.cursor++;
      this.servedSteps = 0;
      if (this.cursor >= 128) {
        this.events.splice(0, this.cursor);
        this.cursor = 0;
      }
    }
    this.servedSteps++;
    return this.current;
  }

  reset(): void {
    this.events = [];
    this.cursor = 0;
    this.current = EMPTY_INPUT;
    this.servedSteps = Number.POSITIVE_INFINITY;
    this.lastPushT = Number.NEGATIVE_INFINITY;
  }

  /** Latched states not yet served to a step. */
  get pendingCount(): number {
    return this.events.length - this.cursor;
  }

  /** The state most recently served (or the empty state). */
  get currentInput(): PlayerInput {
    return this.current;
  }
}

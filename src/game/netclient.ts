/**
 * Client-side netcode for server-authoritative matches (plan §5).
 *
 * Model, kept deliberately basic and honest:
 * - The server is the truth. Every snapshot (30 Hz) rebases the local
 *   render state via applySnapshot — nothing the client simulates can
 *   drift for longer than one snapshot interval.
 * - Between snapshots the shared physics module extrapolates everyone:
 *   the local player from their real (logged) inputs — that is the
 *   prediction — remote humans from the last input the server applied
 *   for them, bots from the shared AI.
 * - Reconciliation: after a rebase, the steps the client had predicted
 *   past the snapshot are replayed from the input log. The remaining
 *   positional error on the local player is applied as a visual offset
 *   that decays over ~100 ms instead of a visible teleport.
 * - Remote players are additionally rendered through a one-snapshot
 *   interpolation buffer (positions lerped between the last two
 *   authoritative snapshots). The override is visual only: it is removed
 *   before the next physics step and never feeds the sim.
 */
import { computeAiInput } from './ai';
import { EMPTY_INPUT } from './input';
import { applySnapshot, emptyStepEvents, mergeStepEvents, type NetSnapshot } from './netmatch';
import { FIXED_PHYSICS_DT, stepMatchFixed, type StepEvents } from './physics';
import type { MatchState, PlayerInput } from './types';

/** If prediction runs further ahead of the server than this, resync hard
 *  instead of replaying (tab was suspended, connection stalled, …). */
const MAX_REPLAY_STEPS = 36; // 300 ms at 120 Hz

/** Reconciliation corrections bigger than this are clamped to a visual
 *  offset instead of a teleport (see update()). */
const MAX_CORRECTION_PX = 160;

/** Net-play debug stats (plan §4.7): what the in-match overlay shows so
 *  "feels laggy" becomes a number. rttMs is null until the first pong
 *  comes back; corrections are the rebase offset in px. */
export interface NetStats {
  serverTick: number;
  clientTick: number;
  /** How many ticks the local prediction is ahead of the last snapshot. */
  tickLag: number;
  /** The same gap in ms at the 120 Hz fixed step (tickLag * 1000 / 120).
   *  Ticks are a counter difference across two clocks, so the raw count
   *  misleads (it ran away after match end); ms is what a human reads. */
  tickLagMs: number;
  rttMs: number | null;
  lastCorrectionPx: number;
  maxCorrectionPx: number;
  /** Measured gap between the last two snapshots, ms. */
  snapIntervalMs: number;
}

interface PlayerPose {
  x: number;
  y: number;
  knobAngle: number;
}

export class NetClient {
  readonly selfId: string;

  private pending: NetSnapshot | null = null;
  private baseTick = 0;
  private stepCounter = { current: 0 };
  private accumulator = { current: 0 };
  private inputLog = new Map<number, PlayerInput>();
  private remoteInputs = new Map<string, PlayerInput>();
  private serverEvents: StepEvents = emptyStepEvents();

  private selfOffset = { x: 0, y: 0 };
  private lastCorrectionPx = 0;
  private maxCorrectionPx = 0;
  private rttMs: number | null = null;
  private prevSnapPoses: Map<string, PlayerPose> | null = null;
  private lastSnapPoses: Map<string, PlayerPose> | null = null;
  private lastSnapAtMs = 0;
  private snapIntervalMs = 33;
  /** Display poses written last frame, with the physics poses they
   *  replaced, so they can be undone exactly before the next step. */
  private interpApplied = new Map<
    string,
    { phys: PlayerPose; disp: PlayerPose }
  >();

  constructor(selfId: string) {
    this.selfId = selfId;
  }

  get serverTick(): number {
    return this.baseTick;
  }

  get clientTick(): number {
    return this.stepCounter.current;
  }

  /** Record a pong for the ping sent at sentAtMs (performance.now()
   *  clock). Garbage or absurd values are ignored, never stored. */
  recordPong(sentAtMs: number, nowMs: number): void {
    if (!Number.isFinite(sentAtMs) || !Number.isFinite(nowMs)) return;
    const rtt = nowMs - sentAtMs;
    if (rtt < 0 || rtt > 10000) return;
    this.rttMs = rtt;
  }

  getNetStats(): NetStats {
    return {
      serverTick: this.baseTick,
      clientTick: this.stepCounter.current,
      tickLag: this.stepCounter.current - this.baseTick,
      tickLagMs:
        (this.stepCounter.current - this.baseTick) * FIXED_PHYSICS_DT * 1000,
      rttMs: this.rttMs,
      lastCorrectionPx: this.lastCorrectionPx,
      maxCorrectionPx: this.maxCorrectionPx,
      snapIntervalMs: this.snapIntervalMs,
    };
  }

  pushSnapshot(snap: NetSnapshot, nowMs: number): void {
    if (this.pending && snap.tick < this.pending.tick) return;
    if (this.baseTick > 0 && snap.tick <= this.baseTick) return;
    this.pending = snap;
    mergeStepEvents(this.serverEvents, snap.events);

    this.prevSnapPoses = this.lastSnapPoses;
    this.lastSnapPoses = new Map(
      snap.players.map((p) => [
        p.id,
        { x: p.x, y: p.y, knobAngle: p.knobAngle },
      ])
    );
    if (this.lastSnapAtMs > 0) {
      const gap = nowMs - this.lastSnapAtMs;
      if (gap >= 10 && gap <= 250) this.snapIntervalMs = gap;
    }
    this.lastSnapAtMs = nowMs;
  }

  /** Authoritative events (KOs, captures) accumulated from snapshots. */
  drainServerEvents(): StepEvents {
    const out = this.serverEvents;
    this.serverEvents = emptyStepEvents();
    return out;
  }

  private inputsForStep(
    state: MatchState,
    stepIndex: number,
    ownInputNow: PlayerInput
  ): Record<string, PlayerInput> {
    const inputs: Record<string, PlayerInput> = {};
    for (const p of state.players) {
      if (p.id === this.selfId) {
        if (!this.inputLog.has(stepIndex)) this.inputLog.set(stepIndex, ownInputNow);
        inputs[p.id] = this.inputLog.get(stepIndex) ?? ownInputNow;
      } else if (!p.isHuman) {
        inputs[p.id] = computeAiInput(state, p);
      } else {
        inputs[p.id] = this.remoteInputs.get(p.id) ?? EMPTY_INPUT;
      }
    }
    return inputs;
  }

  /**
   * Advance the render state by dt seconds. Returns the step events of
   * the locally simulated steps (for minor sound/FX; authoritative
   * events arrive via drainServerEvents).
   */
  update(
    state: MatchState,
    dt: number,
    ownInputNow: PlayerInput,
    nowMs: number
  ): StepEvents {
    const self = state.players.find((p) => p.id === this.selfId);

    // Undo last frame's visual-only offsets before touching the sim.
    if (self) {
      self.x -= this.selfOffset.x;
      self.y -= this.selfOffset.y;
    }
    this.clearInterpOverrides(state);

    // Rebase onto the newest authoritative snapshot, then replay the
    // prediction steps that ran past it.
    if (this.pending) {
      const snap = this.pending;
      this.pending = null;
      const preX = self?.x;
      const preY = self?.y;
      applySnapshot(state, snap);
      for (const p of snap.players) {
        if (p.id !== this.selfId) this.remoteInputs.set(p.id, p.input);
      }
      this.baseTick = snap.tick;

      const targetTick = this.stepCounter.current;
      const ahead = targetTick - this.baseTick;
      if (ahead > 0 && ahead <= MAX_REPLAY_STEPS) {
        const replayCounter = { current: this.baseTick };
        stepMatchFixed(state, ahead * FIXED_PHYSICS_DT, {}, { current: 0 }, {
          stepCounterRef: replayCounter,
          maxSubsteps: ahead,
          inputForStep: (stepIndex) =>
            this.inputsForStep(state, stepIndex, ownInputNow),
        });
      } else if (ahead !== 0) {
        // Too far apart to replay honestly — adopt the server's clock.
        this.stepCounter.current = this.baseTick;
        this.accumulator.current = 0;
        this.inputLog.clear();
      }

      if (self && preX !== undefined && preY !== undefined) {
        let dx = preX - self.x;
        let dy = preY - self.y;
        const mag = Math.hypot(dx, dy);
        if (mag > MAX_CORRECTION_PX) {
          dx *= MAX_CORRECTION_PX / mag;
          dy *= MAX_CORRECTION_PX / mag;
        }
        this.selfOffset = { x: dx, y: dy };
        // Plan §4.7: remember the (clamped) correction size so the
        // debug overlay can show how far prediction drifted this rebase.
        this.lastCorrectionPx = Math.hypot(dx, dy);
        this.maxCorrectionPx = Math.max(
          this.maxCorrectionPx,
          this.lastCorrectionPx
        );
      }
    }

    // Finished: the server tick is frozen at the final snapshot, so the
    // prediction stops here too. Stepping a finished state simulates
    // nothing (stepMatch early-returns) but still advances our step
    // counter, which inflated tickLag after match end. Freezing keeps
    // the end-of-match figures honest; the render loop stops calling
    // update() once the shell flips to gameover anyway.
    if (state.finished) return emptyStepEvents();

    // Step forward in real time (the prediction proper).
    const events = stepMatchFixed(state, dt, {}, this.accumulator, {
      stepCounterRef: this.stepCounter,
      inputForStep: (stepIndex) =>
        this.inputsForStep(state, stepIndex, ownInputNow),
    });

    // Prune the input log behind the server's clock.
    if (this.inputLog.size > 480) {
      for (const k of this.inputLog.keys()) {
        if (k < this.baseTick - 120) this.inputLog.delete(k);
      }
    }

    // Re-apply the (decaying) reconciliation offset to the local player.
    const decay = Math.exp(-dt * 10);
    this.selfOffset.x *= decay;
    this.selfOffset.y *= decay;
    if (self) {
      self.x += this.selfOffset.x;
      self.y += this.selfOffset.y;
    }

    this.applyInterpOverrides(state, nowMs);
    return events;
  }

  private clearInterpOverrides(state: MatchState): void {
    if (this.interpApplied.size === 0) return;
    for (const p of state.players) {
      const rec = this.interpApplied.get(p.id);
      if (rec) {
        p.x = rec.phys.x;
        p.y = rec.phys.y;
        p.knobAngle = rec.phys.knobAngle;
      }
    }
    this.interpApplied.clear();
  }

  private applyInterpOverrides(state: MatchState, nowMs: number): void {
    if (!this.prevSnapPoses || !this.lastSnapPoses || this.lastSnapAtMs === 0) {
      return;
    }
    const alpha = Math.min(
      1,
      Math.max(0, (nowMs - this.lastSnapAtMs) / this.snapIntervalMs)
    );
    for (const p of state.players) {
      if (p.id === this.selfId || !p.alive) continue;
      const a = this.prevSnapPoses.get(p.id);
      const b = this.lastSnapPoses.get(p.id);
      if (!a || !b) continue;
      // Angle lerp along the shortest arc.
      let da = b.knobAngle - a.knobAngle;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      const disp: PlayerPose = {
        x: a.x + (b.x - a.x) * alpha,
        y: a.y + (b.y - a.y) * alpha,
        knobAngle: a.knobAngle + da * alpha,
      };
      this.interpApplied.set(p.id, {
        phys: { x: p.x, y: p.y, knobAngle: p.knobAngle },
        disp,
      });
      p.x = disp.x;
      p.y = disp.y;
      p.knobAngle = disp.knobAngle;
    }
  }
}

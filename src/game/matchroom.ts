/**
 * Server-side room match (plan §5): one authoritative simulation per
 * lobby room, built from the room's mode/map/settings. Humans send
 * inputs; empty seats are backfilled by the same AI the local game uses;
 * a dropped human is AI-controlled after a short grace period and can
 * reclaim the seat by rejoining the room under the same name.
 *
 * This class is transport-free on purpose: server.ts owns the timers and
 * the WebSockets, and tests can drive advance() directly.
 */
import {
  BOT_ARCHETYPES,
  BotBrain,
  drawBotCast,
  hashSeed,
  makePersonality,
  type BotPersonality,
} from './bots';
import { EMPTY_INPUT } from './input';
import {
  buildSnapshot,
  emptyStepEvents,
  mergeStepEvents,
  type NetSnapshot,
} from './netmatch';
import {
  createMatchState,
  FIXED_PHYSICS_DT,
  stepMatchFixed,
  type PlayerSeed,
  type StepEvents,
} from './physics';
import type {
  ArenaMap,
  CosmeticLoadout,
  LobbyRoomSummary,
  MatchConfig,
  MatchState,
  PlayerInput,
  PlayerState,
} from './types';

/** How long a disconnected human's last input is held before the AI
 *  takes the seat over (plan §5: ~5 s grace). */
export const AI_TAKEOVER_GRACE_MS = 5000;

const DEFAULT_LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

/** Entropy for a match's bot cast when no seed is pinned (tests pin one). */
function defaultBotSeed(code: string): number {
  return (hashSeed(code) ^ Date.now()) >>> 0;
}

export interface RoomSeat {
  /** Id of the player inside the MatchState (stable for the match). */
  stateId: string;
  /** Id of the WebSocket connection currently driving the seat. */
  connId: string;
  name: string;
  /** Display name (identity name + guest-duplicate suffix). */
  displayName: string;
  /** True when the seat's name is a claimed profile. */
  claimed: boolean;
  /** Browser session that created a guest seat (rebind proof). */
  sessionId?: string;
  /** Server-attested staff flag (design A.1). */
  staff: boolean;
  connected: boolean;
  disconnectedAt: number | null;
  lastInput: PlayerInput;
  lastSeq: number;
}

export interface HumanMatchResult {
  name: string;
  stateId: string;
  won: boolean;
  knockouts: number;
  deaths: number;
}

export interface RoomMatchOptions {
  /** Test hook: override stocks/time limit without a special room. */
  configOverrides?: Partial<MatchConfig>;
  /** Test hook: pin the bot cast draw (names / archetypes / skills). */
  botSeed?: number;
  /** Called once with the drawn bot cast, when bots backfill seats. */
  onBotCast?: (cast: BotPersonality[]) => void;
}

export class RoomMatch {
  readonly code: string;
  readonly room: LobbyRoomSummary;
  readonly config: MatchConfig;
  readonly seeds: PlayerSeed[];
  readonly state: MatchState;
  readonly seats: RoomSeat[] = [];
  /** Bot personalities drawn for this match (empty in a full human room). */
  readonly botCast: BotPersonality[] = [];
  private readonly brains = new Map<string, BotBrain>();
  private botSeedBase = 0;

  private accumulator = { current: 0 };
  private stepCounter = { current: 0 };
  private pendingEvents: StepEvents = emptyStepEvents();
  private lastInputs: Record<string, PlayerInput> = {};

  /** Set once, when the sim first reports finished. */
  results: HumanMatchResult[] | null = null;

  constructor(
    room: LobbyRoomSummary,
    map: ArenaMap,
    connectedConnIds: Set<string>,
    options: RoomMatchOptions = {}
  ) {
    this.code = room.code;
    this.room = room;

    const mode = room.mode;
    this.config = {
      mode,
      advancedPhysics: room.advancedPhysics,
      arcadeModifier: 'none',
      physicsPreset: 'map_default',
      ranked: room.ranked,
      stocks: mode === 'arcade' ? 2 : 3,
      timeLimitSec: mode === 'arcade' ? 75 : 120,
      region: room.region,
      ...options.configOverrides,
    };

    const seeds: PlayerSeed[] = [];
    for (const p of room.players) {
      const connected = connectedConnIds.has(p.id);
      this.seats.push({
        stateId: p.id,
        connId: p.id,
        name: p.name,
        displayName: p.displayName ?? p.name,
        claimed: p.claimed === true,
        sessionId: p.sessionId,
        staff: p.staff === true,
        connected,
        disconnectedAt: connected ? null : 0,
        lastInput: EMPTY_INPUT,
        lastSeq: 0,
      });
      seeds.push({
        id: p.id,
        name: p.displayName ?? p.name,
        staff: p.staff === true,
        staffSkin: p.staffSkin === true,
        cgUsername: p.cgUsername,
        cgAvatarUrl: p.cgAvatarUrl,
        isHuman: true,
        aiPolicy: 'brawler',
        team: mode === 'ctf' ? 1 : 0,
        loadout: { ...DEFAULT_LOADOUT, color: p.color },
      });
    }
    // Backfill to a full 4-knob match, like local play. Each match
    // draws a fresh bot cast (bots.ts): distinct fun names, distinct
    // archetypes, a stratified skill spread — no two matches field
    // the same bots.
    const botsNeeded = Math.max(0, 4 - seeds.length);
    const botSeed = options.botSeed ?? defaultBotSeed(room.code);
    this.botSeedBase = botSeed;
    if (botsNeeded > 0) {
      const cast = drawBotCast(
        botSeed,
        botsNeeded,
        room.players.map((p) => p.name)
      );
      this.botCast = cast;
      cast.forEach((pers, i) => {
        const id = `bot-${pers.archetype}`;
        seeds.push({
          id,
          name: pers.name,
          isHuman: false,
          aiPolicy: pers.policy,
          team: (mode === 'ctf' ? (i % 2 === 0 ? 2 : 1) : 0) as 0 | 1 | 2,
          loadout: pers.loadout,
        });
        this.brains.set(id, new BotBrain(pers));
      });
      options.onBotCast?.(cast);
    }
    this.seeds = seeds;
    this.state = createMatchState(map, this.config, seeds);
  }

  get tick(): number {
    return this.stepCounter.current;
  }

  get humanCount(): number {
    return this.seats.length;
  }

  seatByConnId(connId: string): RoomSeat | undefined {
    return this.seats.find((s) => s.connId === connId);
  }

  /** Accept an input from the connection currently driving a seat.
   *  Sequence numbers keep a delayed duplicate from rewinding a player. */
  setInput(connId: string, input: PlayerInput, seq: number): boolean {
    const seat = this.seatByConnId(connId);
    if (!seat) return false;
    if (seq > 0 && seq < seat.lastSeq) return false;
    seat.lastSeq = Math.max(seat.lastSeq, seq);
    seat.lastInput = input;
    seat.connected = true;
    seat.disconnectedAt = null;
    return true;
  }

  setConnected(connId: string, connected: boolean, now = Date.now()): void {
    const seat = this.seatByConnId(connId);
    if (!seat) return;
    seat.connected = connected;
    seat.disconnectedAt = connected ? null : now;
  }

  /**
   * A rejoining player reclaims a disconnected seat. Returns the
   * seat for match:begin, or null when there is nothing to reclaim.
   *
   * Identity proof (design §4.3 — the F1 fix for the old name-only
   * rebind): a seat created for a CLAIMED profile rebinds only
   * when the caller presents proof.tokenValid (the server verified
   * the claim token for this connection); a GUEST seat rebinds
   * only from the same browser session (proof.sessionId matches
   * the one the seat was created with); a legacy seat (created
   * before identity flags existed, so it carries neither) keeps
   * the historical name-only behaviour.
   */
  rebindSeat(
    name: string,
    newConnId: string,
    proof: { tokenValid?: boolean; sessionId?: string } = {}
  ): RoomSeat | null {
    const seat = this.seats.find((s) => s.name === name && !s.connected);
    if (!seat) return null;
    if (seat.claimed) {
      if (proof.tokenValid !== true) return null;
    } else if (seat.sessionId) {
      if (!proof.sessionId || proof.sessionId !== seat.sessionId) {
        return null;
      }
    }
    seat.connId = newConnId;
    seat.connected = true;
    seat.disconnectedAt = null;
    return seat;
  }

  /**
   * AI input for one player: backfill bots play their drawn
   * personality; a disconnected human's seat is taken over by a
   * deterministic mid-skill personality under the player's own name.
   */
  private aiInput(player: PlayerState): PlayerInput {
    let brain = this.brains.get(player.id);
    if (!brain) {
      const h = hashSeed(player.id);
      const pers = makePersonality(
        player.name,
        BOT_ARCHETYPES[h % BOT_ARCHETYPES.length],
        0.35 + (hashSeed(`${player.id}:skill`) % 36) / 100,
        player.loadout,
        (this.botSeedBase ^ h) >>> 0
      );
      brain = new BotBrain(pers);
      this.brains.set(player.id, brain);
    }
    return brain.think(this.state, player, FIXED_PHYSICS_DT * 1000);
  }

  private inputsForStep(now: number): Record<string, PlayerInput> {
    const inputs: Record<string, PlayerInput> = {};
    for (const player of this.state.players) {
      const seat = this.seats.find((s) => s.stateId === player.id);
      if (!seat) {
        inputs[player.id] = this.aiInput(player);
      } else if (
        !seat.connected &&
        seat.disconnectedAt !== null &&
        now - seat.disconnectedAt > AI_TAKEOVER_GRACE_MS
      ) {
        inputs[player.id] = this.aiInput(player);
      } else {
        inputs[player.id] = seat.lastInput;
      }
    }
    this.lastInputs = inputs;
    return inputs;
  }

  /** Run the authoritative sim forward by rawDt seconds of wall time. */
  advance(rawDt: number, now = Date.now()): StepEvents {
    if (this.state.finished) return emptyStepEvents();
    const events = stepMatchFixed(this.state, rawDt, {}, this.accumulator, {
      stepCounterRef: this.stepCounter,
      inputForStep: () => this.inputsForStep(now),
    });
    mergeStepEvents(this.pendingEvents, events);
    if (this.state.finished && !this.results) {
      this.results = this.seats.map((seat) => {
        const p = this.state.players.find((pl) => pl.id === seat.stateId);
        return {
          name: seat.name,
          stateId: seat.stateId,
          won: this.state.winnerId === seat.stateId,
          knockouts: p?.knockouts ?? 0,
          deaths: p?.deaths ?? 0,
        };
      });
    }
    return events;
  }

  /** Build the next 30 Hz snapshot and drain the accumulated events. */
  takeSnapshot(): NetSnapshot {
    const events = this.pendingEvents;
    this.pendingEvents = emptyStepEvents();
    return buildSnapshot(this.state, this.tick, events, this.lastInputs);
  }
}

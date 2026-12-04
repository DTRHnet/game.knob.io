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
import { computeAiInput } from './ai';
import { EMPTY_INPUT } from './input';
import {
  buildSnapshot,
  emptyStepEvents,
  mergeStepEvents,
  type NetSnapshot,
} from './netmatch';
import {
  createMatchState,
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

/** Bot backfill, mirroring the local game's BOT_SEEDS in App.tsx. */
const BOT_SEEDS: Array<Omit<PlayerSeed, 'isHuman'>> = [
  {
    id: 'bot-brawler',
    name: 'Anvil',
    aiPolicy: 'brawler',
    team: 2,
    loadout: {
      color: '#06B6D4',
      skin: 'target',
      trail: 'sparks',
      impactFx: 'shatter',
      deathFx: 'implode',
      emote: 'TOO HEAVY',
    },
  },
  {
    id: 'bot-acrobat',
    name: 'Zephyr',
    aiPolicy: 'acrobat',
    team: 1,
    loadout: {
      color: '#EC4899',
      skin: 'crescent',
      trail: 'frost',
      impactFx: 'starburst',
      deathFx: 'confetti',
      emote: 'NICE TRY',
    },
  },
  {
    id: 'bot-tactician',
    name: 'Prism',
    aiPolicy: 'tactician',
    team: 2,
    loadout: {
      color: '#10B981',
      skin: 'prism',
      trail: 'ribbon',
      impactFx: 'shockwave',
      deathFx: 'pixel',
      emote: 'CHECKMATE',
    },
  },
];

export interface RoomSeat {
  /** Id of the player inside the MatchState (stable for the match). */
  stateId: string;
  /** Id of the WebSocket connection currently driving the seat. */
  connId: string;
  name: string;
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
}

export class RoomMatch {
  readonly code: string;
  readonly room: LobbyRoomSummary;
  readonly config: MatchConfig;
  readonly seeds: PlayerSeed[];
  readonly state: MatchState;
  readonly seats: RoomSeat[] = [];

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
        connected,
        disconnectedAt: connected ? null : 0,
        lastInput: EMPTY_INPUT,
        lastSeq: 0,
      });
      seeds.push({
        id: p.id,
        name: p.name,
        isHuman: true,
        aiPolicy: 'brawler',
        team: mode === 'ctf' ? 1 : 0,
        loadout: { ...DEFAULT_LOADOUT, color: p.color },
      });
    }
    // Backfill to a full 4-knob match, like local play (human + 3 bots).
    const botsNeeded = Math.max(0, 4 - seeds.length);
    for (let i = 0; i < botsNeeded; i++) {
      const bot = BOT_SEEDS[i % BOT_SEEDS.length];
      seeds.push({
        ...bot,
        isHuman: false,
        team: (mode === 'ctf' ? bot.team : 0) as 0 | 1 | 2,
      });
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
   * A rejoining player (new connection, same display name) reclaims a
   * disconnected seat. Returns the seat's state id for match:begin, or
   * null when there is nothing to reclaim.
   */
  rebindSeat(name: string, newConnId: string): RoomSeat | null {
    const seat = this.seats.find((s) => s.name === name && !s.connected);
    if (!seat) return null;
    seat.connId = newConnId;
    seat.connected = true;
    seat.disconnectedAt = null;
    return seat;
  }

  private inputsForStep(now: number): Record<string, PlayerInput> {
    const inputs: Record<string, PlayerInput> = {};
    for (const player of this.state.players) {
      const seat = this.seats.find((s) => s.stateId === player.id);
      if (!seat) {
        inputs[player.id] = computeAiInput(this.state, player);
      } else if (
        !seat.connected &&
        seat.disconnectedAt !== null &&
        now - seat.disconnectedAt > AI_TAKEOVER_GRACE_MS
      ) {
        inputs[player.id] = computeAiInput(this.state, player);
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

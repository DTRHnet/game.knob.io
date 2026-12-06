/**
 * Bot personalities (bot variety chunk): every bot that fills a seat —
 * ranked start-with-bots, lobby backfill, local play, AI takeover —
 * gets a fresh identity per match:
 *
 *   - a fun name drawn from a big Worms-Armageddon-spirit pool
 *     (distinct within the match, never colliding with a human's name),
 *   - an archetype (rusher / duelist / trickster / lurker) that picks
 *     the underlying AI policy and modulates its behaviour,
 *   - a randomized skill level drawn from stratified bands so every
 *     match fields a felt spread from fumbly to frightening.
 *
 * Skill is expressed through the classic three levers — reaction delay
 * (the bot perceives opponents where they *were*), decision interval
 * (how often it re-plans; inputs are held between decisions) and input
 * noise (dropped / inverted / mistimed inputs) — plus aim jitter on
 * the policies that aim. A BotBrain wraps the existing stateless
 * computeAiInput policies with those levers; the policies themselves
 * are unchanged, and archetypes modulate the same levers rather than
 * forking the AI.
 */
import { computeAiInput } from './ai';
import { EMPTY_INPUT } from './input';
import { ARENA_HEIGHT, ARENA_WIDTH } from './maps';
import type {
  AIPolicy,
  CosmeticLoadout,
  MatchState,
  PlayerInput,
  PlayerState,
} from './types';

/** Deterministic PRNG (mulberry32) — same seed, same cast, every time. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Small stable string hash (FNV-1a) for deriving per-seat seeds. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function shuffle<T>(items: T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/**
 * The name pool — punny, characterful, Worms-team energy. Kept as pure
 * data so it is trivial to extend. 72 names; a match draws distinct
 * ones, so repeats across matches are fine and repeats within one are
 * impossible.
 */
export const BOT_NAMES: string[] = [
  'Sir Bonksalot',
  'Chris P. Bacon',
  'Al Dente',
  'Barry Cuda',
  'Ham Solo',
  'Donut Mess',
  'Pita Pan',
  'Sir Loin',
  'Nacho Average',
  'Waffles McGee',
  'Captain Crumpet',
  'Major Mayhem',
  'Colonel Popcorn',
  'General Tso',
  'Private Pancake',
  'Sergeant Sausage',
  'Baron Von Bonk',
  'Duke Wellington',
  'Lord Wobble',
  'Professor Pudding',
  'Doctor Dreadful',
  'Madame Zucchini',
  'Count Spatula',
  'Queen Beeatrice',
  'Chuck Wagon',
  'Bruce Leek',
  'Jean-Clove Van Damme',
  'Sylvester Stallion',
  'Arnold Schwarznugget',
  'Bulk Brogan',
  'Macho Man Randy Cabbage',
  'Terry Tofu',
  'Gary Gherkin',
  'Barry Bagel',
  'Wendy Wonton',
  'Peppy Pizza',
  'Tommy Tomato',
  'Bobby Biscuit',
  'Nina Noodle',
  'Ollie Olive',
  'Percy Pickle',
  'Rosa Ravioli',
  'Sammy Scone',
  'Tina Tuna',
  'Victor Vindaloo',
  'Spud McKenzie',
  'Chip Butty',
  'Gravy Davey',
  'Beans McGraw',
  'Noodle Noggin',
  'Cabbage Patch Keith',
  'Reggie Bonkington',
  'Auntie Pasta',
  'Uncle Udon',
  'Cousin Couscous',
  'Grandma Grenade',
  'Banana Rama',
  'Melon Collie',
  'Peachy Keen',
  'Plum Crazy',
  'Fig Newton',
  'Ginger Snap',
  'Basil Faulty',
  'Herb Garden',
  'Sage Rage',
  'Thyme Bandit',
  'Kevin Baconbits',
  'Eggs Benny',
  'Toast Malone',
  'Snoop Hotdog',
  'Scooby Snack',
  'Shaggy Mane',
];

/** Cosmetic pool — only ids the renderer already ships. Drawn without
 *  replacement per match so cast members look distinct too. */
export const BOT_LOADOUTS: CosmeticLoadout[] = [
  { color: '#06B6D4', skin: 'target', trail: 'sparks', impactFx: 'shatter', deathFx: 'implode', emote: 'TOO HEAVY' },
  { color: '#EC4899', skin: 'crescent', trail: 'frost', impactFx: 'starburst', deathFx: 'confetti', emote: 'NICE TRY' },
  { color: '#10B981', skin: 'prism', trail: 'plasma', impactFx: 'shockwave', deathFx: 'pixel', emote: 'CLUTCH!' },
  { color: '#F59E0B', skin: 'ring', trail: 'ribbon', impactFx: 'shockwave', deathFx: 'pixel', emote: 'BONK!' },
  { color: '#8B5CF6', skin: 'prism', trail: 'sparks', impactFx: 'starburst', deathFx: 'confetti', emote: 'NOODLE POWER' },
  { color: '#EF4444', skin: 'target', trail: 'frost', impactFx: 'shatter', deathFx: 'pixel', emote: 'COMING THROUGH' },
  { color: '#F97316', skin: 'crescent', trail: 'ribbon', impactFx: 'shockwave', deathFx: 'implode', emote: 'GRAVY TIME' },
  { color: '#22D3EE', skin: 'ring', trail: 'frost', impactFx: 'starburst', deathFx: 'confetti', emote: 'WHEEE' },
  { color: '#A3E635', skin: 'prism', trail: 'frost', impactFx: 'shatter', deathFx: 'implode', emote: 'MY CABBAGE!' },
  { color: '#F472B6', skin: 'target', trail: 'plasma', impactFx: 'shockwave', deathFx: 'pixel', emote: 'SPICY!' },
];

export type BotArchetype = 'rusher' | 'duelist' | 'trickster' | 'lurker';

export const BOT_ARCHETYPES: BotArchetype[] = [
  'rusher',
  'duelist',
  'trickster',
  'lurker',
];

/** Archetypes ride the existing policies — no forked AI codebases. */
export const ARCHETYPE_POLICY: Record<BotArchetype, AIPolicy> = {
  rusher: 'brawler',
  duelist: 'tactician',
  trickster: 'acrobat',
  lurker: 'tactician',
};

export interface BotLevers {
  /** How stale the bot's view of its opponents is, in ms. */
  reactionMs: number;
  /** Ms between re-plans; the last input is held in between. */
  decisionMs: number;
  /** Probability that a fresh decision's input gets corrupted. */
  noise: number;
  /** ± radians of jitter applied to aimed inputs. */
  aimJitterRad: number;
}

interface ArchetypeTuning {
  reactionMul: number;
  decisionMul: number;
  noiseMul: number;
  aimMul: number;
  /** Flat skill shift applied after the band draw. */
  skillBias: number;
}

const ARCHETYPE_TUNING: Record<BotArchetype, ArchetypeTuning> = {
  // Twitchy and relentless; a bit sloppy.
  rusher: { reactionMul: 0.95, decisionMul: 0.75, noiseMul: 1.1, aimMul: 1.0, skillBias: 0.02 },
  // The precision instrument: fast, calm, accurate, skill-shifted up.
  duelist: { reactionMul: 0.8, decisionMul: 0.9, noiseMul: 0.55, aimMul: 0.5, skillBias: 0.1 },
  // Erratic: noisy, wild aim, feints (handled in BotBrain).
  trickster: { reactionMul: 1.0, decisionMul: 0.85, noiseMul: 1.45, aimMul: 1.3, skillBias: -0.02 },
  // Patient: slower to react and re-plan, but deliberate and tidy.
  lurker: { reactionMul: 1.1, decisionMul: 1.15, noiseMul: 0.8, aimMul: 0.9, skillBias: 0.04 },
};

/** Pure skill → levers mapping, archetype-modulated. Exported for tests. */
export function leversFor(skill: number, archetype: BotArchetype): BotLevers {
  const s = clamp(skill, 0, 1);
  const t = ARCHETYPE_TUNING[archetype];
  return {
    reactionMs: clamp(lerp(400, 60, s) * t.reactionMul, 40, 500),
    decisionMs: clamp(lerp(230, 55, s) * t.decisionMul, 35, 300),
    noise: clamp(lerp(0.38, 0.03, s) * t.noiseMul, 0, 0.6),
    aimJitterRad: clamp(lerp(0.55, 0.04, s) * t.aimMul, 0, 0.8),
  };
}

export interface BotPersonality extends BotLevers {
  name: string;
  archetype: BotArchetype;
  policy: AIPolicy;
  /** 0 (fumbles) .. 1 (frightening). */
  skill: number;
  loadout: CosmeticLoadout;
  /** Seed for this bot's own BotBrain RNG. */
  seed: number;
}

export function makePersonality(
  name: string,
  archetype: BotArchetype,
  skill: number,
  loadout: CosmeticLoadout,
  seed: number
): BotPersonality {
  const clamped = clamp(skill, 0.03, 0.99);
  return {
    name,
    archetype,
    policy: ARCHETYPE_POLICY[archetype],
    skill: clamped,
    ...leversFor(clamped, archetype),
    loadout,
    seed: seed >>> 0,
  };
}

/**
 * Skill bands: the weakest and strongest bands are always dealt into
 * a multi-bot cast (the middle bands fill the remaining seats), so
 * every match fields a genuine spread from fumbly to frightening
 * instead of hoping independent rolls separate.
 */
const SKILL_BANDS: Array<[number, number]> = [
  [0.08, 0.3],
  [0.36, 0.58],
  [0.62, 0.84],
  [0.85, 0.97],
];

/**
 * Draw a cast of `count` bot personalities for one match.
 * Deterministic in `seed`. Names are distinct within the cast and
 * never reuse a name in `takenNames` (the humans in the match);
 * archetypes are distinct while count <= 4; loadouts are distinct
 * while the pool lasts.
 */
export function drawBotCast(
  seed: number,
  count: number,
  takenNames: string[] = []
): BotPersonality[] {
  const rng = mulberry32(seed >>> 0);
  const taken = new Set(takenNames);
  const namePool = shuffle(
    BOT_NAMES.filter((n) => !taken.has(n)),
    rng
  );
  const archetypes = shuffle([...BOT_ARCHETYPES], rng);
  // Which bands this cast draws from: weakest + strongest always,
  // middles filling any remaining seats, assignment order shuffled.
  let bandIdxs: number[];
  if (count >= SKILL_BANDS.length) {
    bandIdxs = SKILL_BANDS.map((_, i) => i);
  } else if (count === 1) {
    bandIdxs = [Math.floor(rng() * SKILL_BANDS.length)];
  } else {
    const middles = shuffle([1, 2], rng).slice(0, count - 2);
    bandIdxs = shuffle([0, SKILL_BANDS.length - 1, ...middles], rng);
  }
  const loadoutIdx = shuffle(
    BOT_LOADOUTS.map((_, i) => i),
    rng
  );

  const cast: BotPersonality[] = [];
  for (let i = 0; i < count; i++) {
    const archetype = archetypes[i % archetypes.length];
    const band = SKILL_BANDS[bandIdxs[i % bandIdxs.length]];
    const rolled = band[0] + rng() * (band[1] - band[0]);
    const skill = clamp(
      rolled + ARCHETYPE_TUNING[archetype].skillBias,
      0.03,
      0.99
    );
    cast.push(
      makePersonality(
        namePool[i % namePool.length],
        archetype,
        skill,
        BOT_LOADOUTS[loadoutIdx[i % loadoutIdx.length]],
        (seed ^ Math.imul(i + 1, 0x9e3779b9)) >>> 0
      )
    );
  }
  return cast;
}

interface PerceptionFrame {
  t: number;
  pos: Map<string, { x: number; y: number; vx: number; vy: number }>;
}

function nearestOpponent(
  state: MatchState,
  self: PlayerState
): PlayerState | null {
  let best: PlayerState | null = null;
  let bestDist = Infinity;
  for (const p of state.players) {
    if (p.id === self.id || !p.alive) continue;
    if (self.team !== 0 && p.team === self.team) continue;
    const d = Math.hypot(p.x - self.x, p.y - self.y);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * One bot's mind for one match. Wraps the stateless policy core with
 * the personality's levers:
 *
 *   - perception is delayed by reactionMs (opponents are seen where
 *     they were, never where they are — self-knowledge stays instant),
 *   - decisions re-plan at most every decisionMs (input held between),
 *   - fresh decisions are corrupted with probability `noise`,
 *   - aimed inputs get ± aimJitterRad of error,
 *   - archetypes modulate behaviour: rushers never back off, lurkers
 *     keep their distance from healthy opponents and pounce on
 *     one-stock ones, tricksters feint (brief direction reversals).
 *
 * The survival layer is sacred: while the bot is in the policy's
 * falling-danger zone, no corruption or modulation touches movement —
 * except that a noisy bot may still mistime its recovery jump, which
 * is exactly how weak bots fall off.
 */
export class BotBrain {
  readonly personality: BotPersonality;
  private rng: () => number;
  private timeMs = 0;
  private nextDecisionAtMs = 0;
  private heldInput: PlayerInput | null = null;
  private frames: PerceptionFrame[] = [];
  private feintUntilMs = -1;

  constructor(personality: BotPersonality) {
    this.personality = personality;
    this.rng = mulberry32(personality.seed);
  }

  think(state: MatchState, self: PlayerState, dtMs: number): PlayerInput {
    if (!self.alive) {
      this.heldInput = null;
      return EMPTY_INPUT;
    }
    this.timeMs += dtMs;
    this.recordFrame(state);

    if (this.heldInput && this.timeMs < this.feintUntilMs) {
      return {
        ...this.heldInput,
        left: this.heldInput.right,
        right: this.heldInput.left,
      };
    }
    if (this.heldInput && this.timeMs < this.nextDecisionAtMs) {
      return this.heldInput;
    }

    const p = this.personality;
    this.nextDecisionAtMs =
      this.timeMs + p.decisionMs * (0.85 + this.rng() * 0.3);

    const inDanger =
      self.y > ARENA_HEIGHT - 165 || (self.y > 540 && !self.grounded);

    let input = computeAiInput(this.perceivedState(state, self), self);

    if (inDanger) {
      // Mistimed recovery jumps are the one fumble allowed here.
      if (this.rng() < p.noise * 0.5) input = { ...input, up: false };
    } else {
      input = this.corrupt(input);
      if (input.aimAngle != null) {
        input = {
          ...input,
          aimAngle: input.aimAngle + (this.rng() * 2 - 1) * p.aimJitterRad,
        };
      }
      input = this.modulate(input, state, self);
      if (p.archetype === 'trickster' && this.rng() < 0.16) {
        this.feintUntilMs = this.timeMs + 110 + this.rng() * 110;
      }
    }

    this.heldInput = input;
    return input;
  }

  private recordFrame(state: MatchState): void {
    const pos = new Map<string, { x: number; y: number; vx: number; vy: number }>();
    for (const pl of state.players) {
      pos.set(pl.id, { x: pl.x, y: pl.y, vx: pl.vx, vy: pl.vy });
    }
    this.frames.push({ t: this.timeMs, pos });
    const cutoff = this.timeMs - 800;
    while (this.frames.length > 1 && this.frames[0].t < cutoff) {
      this.frames.shift();
    }
  }

  /** The state as this bot perceives it: opponents delayed by reactionMs. */
  private perceivedState(state: MatchState, self: PlayerState): MatchState {
    if (this.frames.length === 0) return state;
    const target = this.timeMs - this.personality.reactionMs;
    let frame = this.frames[0];
    for (const f of this.frames) {
      if (f.t <= target) frame = f;
      else break;
    }
    const players = state.players.map((pl) => {
      if (pl.id === self.id) return pl;
      const seen = frame.pos.get(pl.id);
      return seen ? { ...pl, x: seen.x, y: seen.y, vx: seen.vx, vy: seen.vy } : pl;
    });
    return { ...state, players };
  }

  private corrupt(input: PlayerInput): PlayerInput {
    const p = this.personality;
    if (this.rng() >= p.noise) return input;
    const types =
      p.archetype === 'duelist'
        ? // A duelist's fumbles are omissions, never wild swings.
          (['drop', 'jumpdrop'] as const)
        : (['drop', 'invert', 'jumpdrop', 'jumptap'] as const);
    const kind = types[Math.floor(this.rng() * types.length)];
    const out = { ...input };
    switch (kind) {
      case 'drop':
        out.left = false;
        out.right = false;
        break;
      case 'invert': {
        const wasLeft = out.left;
        out.left = out.right;
        out.right = wasLeft;
        break;
      }
      case 'jumpdrop':
        out.up = false;
        break;
      case 'jumptap':
        out.up = true;
        break;
    }
    return out;
  }

  /** Archetype behaviour over the policy's chosen input. */
  private modulate(
    input: PlayerInput,
    state: MatchState,
    self: PlayerState
  ): PlayerInput {
    const p = this.personality;
    if (p.archetype !== 'rusher' && p.archetype !== 'lurker') return input;
    const opp = nearestOpponent(state, self);
    if (!opp) return input;
    const dx = opp.x - self.x;
    const dist = Math.hypot(dx, opp.y - self.y);
    const out = { ...input };

    if (p.archetype === 'rusher') {
      // Never backs off: movement away from the opponent becomes
      // movement toward, and a rusher standing off closes in.
      if (dx > 24 && out.left && !out.right) {
        out.left = false;
        out.right = true;
      } else if (dx < -24 && out.right && !out.left) {
        out.right = false;
        out.left = true;
      } else if (!out.left && !out.right && Math.abs(dx) > 30 && dist < 460) {
        if (dx > 0) out.right = true;
        else out.left = true;
      }
      return out;
    }

    // Lurker: distance from healthy opponents, violence toward
    // one-stock ones.
    const weak = opp.stocks <= 1;
    if (!weak && dist < 250) {
      if (dx > 0) {
        out.right = false;
        if (self.x > 150) out.left = true;
      } else {
        out.left = false;
        if (self.x < ARENA_WIDTH - 150) out.right = true;
      }
      if (dist >= 70) out.heavy = false;
    } else if (weak && dist < 340) {
      if (dx > 24 && !out.right) {
        out.left = false;
        out.right = true;
      } else if (dx < -24 && !out.left) {
        out.right = false;
        out.left = true;
      }
    }
    return out;
  }
}

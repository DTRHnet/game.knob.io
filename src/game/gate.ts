/**
 * The Play Now gate (F1; design §4.4 — Kev's rule).
 *
 * Play Now, queue join and lobby create/join stay closed until the
 * player has ACTIVELY chosen a name and a personal colour. The
 * shipped defaults ('Pilot', amber) never count as chosen: the gate
 * tracks the act of choosing (nameChosen / colourChosen), not the
 * current values, so a returning player who once chose is never
 * re-gated, and changing name/colour later never re-triggers it.
 *
 * This module is the pure, testable half: storage is injected
 * (localStorage in the app, a shim in tests), and every play entry
 * point asks playPathDecision() before it acts.
 */
import {
  PERSONAL_COLORS,
  validatePlayerName,
  type NameRuleOptions,
} from './names';
import type { PlayerProfile } from './types';

export const GATE_STORAGE_KEY = 'knob.gate.v1';
export const GUEST_SESSION_KEY = 'knob.session.v1';
export const CLAIM_TOKEN_KEY_PREFIX = 'knob.token.';

export interface GateChoice {
  /** The chosen display name (identity handle, claimant casing). */
  name: string;
  /** The chosen personal colour (one of PERSONAL_COLORS). */
  color: string;
  /** True when the name was claimed (token-backed) at the gate. */
  claimed: boolean;
  nameChosen: boolean;
  colourChosen: boolean;
}

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function loadGate(storage: KeyValueStorage): GateChoice | null {
  try {
    const raw = storage.getItem(GATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GateChoice>;
    if (
      typeof parsed.name !== 'string' ||
      typeof parsed.color !== 'string' ||
      typeof parsed.nameChosen !== 'boolean' ||
      typeof parsed.colourChosen !== 'boolean'
    ) {
      return null;
    }
    return {
      name: parsed.name,
      color: parsed.color,
      claimed: parsed.claimed === true,
      nameChosen: parsed.nameChosen,
      colourChosen: parsed.colourChosen,
    };
  } catch {
    return null;
  }
}

export function saveGate(storage: KeyValueStorage, choice: GateChoice): void {
  storage.setItem(GATE_STORAGE_KEY, JSON.stringify(choice));
}

/**
 * The gate is satisfied only by an ACTIVE choice: both flags set,
 * the name passing the name rules, and the colour from the set.
 * A stored default profile (Pilot/amber, flags unset) fails.
 */
export function gateSatisfied(
  choice: GateChoice | null,
  options: NameRuleOptions = {}
): boolean {
  if (!choice) return false;
  if (!choice.nameChosen || !choice.colourChosen) return false;
  if (!(PERSONAL_COLORS as readonly string[]).includes(choice.color)) {
    return false;
  }
  return validatePlayerName(choice.name, options).ok;
}

/**
 * The profile a gate choice produces locally: the chosen handle
 * and colour laid over the current profile, everything else
 * preserved. The pick-sheet submit applies this to BOTH the
 * profile state and its synchronous ref mirror before running
 * the pending play path: match seeding reads the ref, which
 * otherwise only syncs in an effect after the next render — the
 * lag that seeded a first-run player's local seat with the
 * shipped 'Pilot' default while netplay (which joins after the
 * render) carried the real name (CG-ONB bug).
 */
export function applyGateChoiceToProfile(
  profile: PlayerProfile,
  choice: GateChoice
): PlayerProfile {
  return {
    ...profile,
    handle: choice.name,
    loadout: { ...profile.loadout, color: choice.color },
  };
}

export type PlayPath = 'local' | 'queue' | 'lobby-create' | 'lobby-join';

/**
 * Every play entry point consults this before acting: 'allow'
 * proceeds; 'sheet' opens the pick sheet instead (the entry
 * point's intent runs after the sheet completes).
 */
export function playPathDecision(
  choice: GateChoice | null,
  _path: PlayPath,
  options: NameRuleOptions = {}
): 'allow' | 'sheet' {
  return gateSatisfied(choice, options) ? 'allow' : 'sheet';
}

/**
 * The browser's guest session id: guests rebind a dropped seat by
 * name + this session (design §4.3), so a same-named stranger in
 * another browser cannot inherit the seat. Created once per
 * browser profile and kept in storage.
 */
export function loadOrCreateSessionId(
  storage: KeyValueStorage,
  generate: () => string
): string {
  const existing = storage.getItem(GUEST_SESSION_KEY);
  if (existing) return existing;
  const id = generate();
  storage.setItem(GUEST_SESSION_KEY, id);
  return id;
}

export function claimTokenKey(handle: string): string {
  return `${CLAIM_TOKEN_KEY_PREFIX}${handle}`;
}

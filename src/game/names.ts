/**
 * Player-name rules (F1 · The gate; design §4.3 + addendum A.1/A.2).
 *
 * One rule set, enforced by the server at every name entry point
 * (guest pick, claim, profile write, lobby create/join, queue join)
 * and mirrored by the client for instant feedback on the pick sheet.
 * The client check is UX only; the server check is the rule.
 *
 * - Length 3–16, trimmed, zero-width characters stripped.
 * - Profanity is REFUSED in names (never masked — an identity can't
 *   be `****`), matched whole-word after a light normalization pass.
 *   The list is data (profanity-words.json), and `knob` is
 *   deliberately not on it: the game's own name must survive.
 * - The bracketed tag [KNOB] is staff-only. Matching is
 *   normalization-resistant (case, bracket spacing, spaced letters,
 *   zero-width tricks), and the only exception is an exact handle on
 *   the server-side staff allowlist. Unbracketed "knob" is fine.
 */
import { BOT_NAMES } from './bots';
import wordsData from './profanity-words.json';

export const NAME_MIN = 3;
export const NAME_MAX = 16;

/** The personal-colour set (design §4.4: the 6-colour row). The
 *  shipped default amber is in the set, but a default never counts
 *  as *chosen* — the gate tracks the act of choosing, not the value. */
export const PERSONAL_COLORS = [
  '#F59E0B',
  '#06B6D4',
  '#EC4899',
  '#10B981',
  '#8B5CF6',
  '#FF4D3D',
] as const;

export const DEFAULT_COLOR = '#F59E0B';

/** Blocked words for names (and, from C1, chat masking). Loaded as
 *  data; hand-trimmed for this game — see profanity-words.json and
 *  the F1 journal for the trim policy. */
export const PROFANITY_WORDS: string[] = Array.isArray(wordsData)
  ? (wordsData as string[])
  : [];

/** The staff-reservation rejection copy (design A.1, verbatim). */
export const STAFF_TAG_MESSAGE =
  'That name uses the [KNOB] tag, which is reserved for knob.io staff.';

/** Rejection when an allowlisted staff name is presented by
 *  someone who has not claimed it (F1 staff fix, 2026-12-07):
 *  the tag is reserved and staff is a property of a CLAIMED
 *  profile, so the staff name cannot be played as a guest name
 *  at all — the claim is the verification. */
export const STAFF_NAME_UNCLAIMED_MESSAGE =
  'That name uses the [KNOB] tag, which is reserved for knob.io staff. Staff names have to be claimed before they can be played — if it is yours, claim it from the pick sheet.';

export const BLOCKED_WORD_MESSAGE =
  'That name contains a blocked word — pick another.';

export const NAME_LENGTH_MESSAGE = `Names are ${NAME_MIN}–${NAME_MAX} characters.`;

/** Rejection when a join/write presents a claimed handle without
 *  its claim token (the F1 rebind fix, design §4.3/§1.5). */
export const CLAIMED_NAME_MESSAGE =
  'That name is claimed — rejoin from the browser that claimed it.';

const ZERO_WIDTH_RE = /[\u200B-\u200D\u2060\uFEFF]/g;

/** Remove zero-width characters, which exist only to smuggle a
 *  name past a text check while rendering identically. */
export function stripZeroWidth(text: string): string {
  return text.replace(ZERO_WIDTH_RE, '');
}

/**
 * Probe string for the staff-tag check: lowercased, zero-width
 * stripped, ALL whitespace removed. `[ KNOB ]`, `[knob]` and even
 * `[ k n o b ]` all collapse to a probe containing `[knob]`.
 */
export function staffTagProbe(name: string): string {
  return stripZeroWidth(name).toLowerCase().replace(/\s+/g, '');
}

/** True when the name carries the bracketed [KNOB] tag anywhere,
 *  under any casing/spacing/zero-width disguise. */
export function containsStaffTag(name: string): boolean {
  return staffTagProbe(name).includes('[knob]');
}

/** True when a name can only ever be used claimed: it carries
 *  the [KNOB] staff tag. The pick sheet forces its claim toggle
 *  for tagged names and lets the server adjudicate the claim —
 *  the allowlist lives server-side, so the client must not
 *  hard-block the tag itself, or even the allowlisted staff
 *  handle could never be claimed from the sheet (F1 staff fix,
 *  2026-12-07). */
export function nameRequiresClaim(name: string): boolean {
  return containsStaffTag(name);
}

const LEET_MAP: Record<string, string> = {
  '0': 'o',
  '1': 'i',
  '3': 'e',
  '4': 'a',
  '5': 's',
  '7': 't',
  $: 's',
  '@': 'a',
};

/**
 * Normalization for blocked-word matching (design A.2): lowercase,
 * common leet substitutions, and runs of 3+ identical letters
 * collapsed to one (`baaastard` → `bastard`). Applied identically
 * to candidate names and to the wordlist, so both sides meet.
 */
export function normalizeForFilter(text: string): string {
  const lowered = stripZeroWidth(text).toLowerCase();
  let mapped = '';
  for (const ch of lowered) mapped += LEET_MAP[ch] ?? ch;
  return mapped.replace(/(.)\1{2,}/g, '$1');
}

const NORMALIZED_WORDS = new Set(
  PROFANITY_WORDS.map((w) => normalizeForFilter(w)).filter((w) => w.length > 0)
);

/**
 * The blocked word inside a name, or null. Whole-word matching
 * only (the Scunthorpe defence): the normalized name is split into
 * alphanumeric tokens and each token must equal a list word. The
 * full squashed name is also checked, so a blocked word typed as
 * the entire name always matches.
 */
export function findBlockedWord(name: string): string | null {
  const normalized = normalizeForFilter(name);
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  for (const token of tokens) {
    if (NORMALIZED_WORDS.has(token)) return token;
  }
  const squashed = tokens.join('');
  if (squashed && NORMALIZED_WORDS.has(squashed)) return squashed;
  return null;
}

export type NameRejectionReason = 'length' | 'blocked' | 'staff';

export type NameVerdict =
  | { ok: true; name: string }
  | { ok: false; reason: NameRejectionReason; message: string };

export interface NameRuleOptions {
  /** Exact claimed handles allowed to carry the [KNOB] tag. */
  staffAllowlist?: string[];
}

/**
 * Validate a player name for a guest pick or a claim. The returned
 * `name` is the cleaned form (trimmed, zero-width stripped) that
 * every surface should store and display.
 *
 * Order matters: the allowlist is consulted BEFORE the tag block
 * (design A.1), so an exact allowlisted handle passes while every
 * other tagged name is refused.
 */
export function validatePlayerName(
  raw: string,
  options: NameRuleOptions = {}
): NameVerdict {
  const name = stripZeroWidth(String(raw ?? '')).trim();
  if (name.length < NAME_MIN || name.length > NAME_MAX) {
    return { ok: false, reason: 'length', message: NAME_LENGTH_MESSAGE };
  }
  const allowlist = options.staffAllowlist ?? [];
  if (containsStaffTag(name) && !allowlist.includes(name)) {
    return { ok: false, reason: 'staff', message: STAFF_TAG_MESSAGE };
  }
  if (findBlockedWord(name)) {
    return { ok: false, reason: 'blocked', message: BLOCKED_WORD_MESSAGE };
  }
  return { ok: true, name };
}

/** True when this exact handle is an allowlisted staff handle.
 *  Staff is a property of a CLAIMED profile: an unclaimed name is
 *  never staff, whatever the allowlist says (design A.1). */
export function isStaffHandle(
  handle: string,
  claimed: boolean,
  staffAllowlist: string[]
): boolean {
  return claimed && staffAllowlist.includes(handle);
}

/**
 * Find the stored key for a handle under case-insensitive
 * comparison (claims are case-insensitively unique, design §4.3).
 * Returns the exact stored key — the first-seen casing is the
 * canonical key and the display casing — or null.
 */
export function findHandleKey<T>(
  record: Record<string, T>,
  handle: string
): string | null {
  if (Object.prototype.hasOwnProperty.call(record, handle)) return handle;
  const lower = handle.toLowerCase();
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === lower) return key;
  }
  return null;
}

/**
 * Display name for a room: the identity name itself, or with a
 * seat-scoped ` (2)` / ` (3)` suffix when another occupant already
 * displays the same name (design §4.3). Display-only — records and
 * seats always key on the identity name.
 */
export function displayNameFor(name: string, takenDisplays: string[]): string {
  const taken = new Set(takenDisplays.map((t) => t.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  let n = 2;
  while (taken.has(`${name} (${n})`.toLowerCase())) n += 1;
  return `${name} (${n})`;
}

/**
 * A generated name suggestion for the pick sheet, in the bots'
 * name energy (design §4.4): drawn from the bot name pool,
 * pre-filtered to names that pass the name rules, so the sheet
 * never suggests something it would then refuse.
 */
export function suggestName(random: () => number = Math.random): string {
  const pool = BOT_NAMES.filter(
    (n) =>
      n.length >= NAME_MIN &&
      n.length <= NAME_MAX &&
      !containsStaffTag(n) &&
      !findBlockedWord(n)
  );
  if (pool.length === 0) return 'Pax';
  const idx = Math.min(pool.length - 1, Math.floor(random() * pool.length));
  return pool[idx];
}

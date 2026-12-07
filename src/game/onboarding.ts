/**
 * First-minute onboarding (CG-ONB; CrazyGames readiness audit
 * item 4). The audit found the controls were taught but the goal
 * was never stated, so a stranger had to guess what winning is.
 * The fix is two text surfaces and nothing more — no tutorial,
 * no new screens:
 *
 *  1. A goal line on the title screen (GOAL_LINE), directly
 *     under the mode card; on touch clients the title footer
 *     swaps the keyboard legend for the touch legend
 *     (TOUCH_LEGEND).
 *  2. A first-match objective strip (OBJECTIVE_STRIP_TEXT) under
 *     the HUD for the first ~6 seconds of the first match a
 *     profile plays, or until their first KO — never again for
 *     that profile.
 *
 * This module is the pure, testable half: which handles have
 * already seen the strip is tracked in injected storage (the
 * codebase's KeyValueStorage shape), keyed by handle so two
 * players sharing a browser each get their own first match.
 */
import type { KeyValueStorage } from './gate';

export const GOAL_LINE =
  'Knock every other knob out of the arena — last knob standing wins.';

export const OBJECTIVE_STRIP_TEXT =
  "Knock them out — don't fall off. You have 3 stocks.";

export const TOUCH_LEGEND =
  'Left stick: spin · Right stick: jump · Tap a stick: Heavy';

/**
 * Copyright/contact line (Kev, chat 2026-12-06 23:34 EST): baked
 * into the title-screen footer and the portal build. The wording
 * is Kev's, set in standard form (© + year + owner + rights +
 * contact). Kept here so components and tests share one source.
 */
export const COPYRIGHT_LINE =
  'Knob.io © 2026 Leverine — All rights reserved · games@leverine.com';

/**
 * Privacy & Terms note (CG-B; the CrazyGames QA checklist asks
 * for an in-game mention of Terms & Conditions and/or Privacy
 * Policy — the game had none). Short and factual; the link
 * target is LEGAL_URL (buildenv.ts), never a literal here, so
 * the wording stays put when the legal page is published.
 */
export const LEGAL_HEADING = 'Privacy & Terms';

export const LEGAL_TEXT =
  'Knob.io is made by Leverine. Our Privacy Policy and Terms & Conditions cover what the game keeps (player names, match records and scores) and the rules for playing.';

/** How long the objective strip stays up without a first KO. */
export const OBJECTIVE_STRIP_MS = 6000;

export const ONBOARDING_STORAGE_KEY = 'knob.onb.v1';

type SeenMap = Record<string, true>;

function loadSeen(storage: KeyValueStorage): SeenMap {
  try {
    const raw = storage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const seen: SeenMap = {};
    for (const [key, value] of Object.entries(
      parsed as Record<string, unknown>
    )) {
      if (value === true) seen[key] = true;
    }
    return seen;
  } catch {
    return {};
  }
}

/** True when this handle has not yet been shown the strip. */
export function objectiveStripPending(
  storage: KeyValueStorage,
  handle: string
): boolean {
  if (!handle) return false;
  return loadSeen(storage)[handle] !== true;
}

/** Record that the strip has been shown to this handle. */
export function markObjectiveStripShown(
  storage: KeyValueStorage,
  handle: string
): void {
  if (!handle) return;
  const seen = loadSeen(storage);
  seen[handle] = true;
  storage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(seen));
}

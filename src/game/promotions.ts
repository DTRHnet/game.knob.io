/**
 * Trust-ladder promotions (plan §3.2, Helper board task 223).
 *
 * Generated maps earn trust in stages: lobby/custom first, then the
 * Daily map as the casual guest slot, then the Weekly map as the
 * weekly residency, and ranked only after a named human promotes a
 * specific frozen seed. A generated map is never silently re-rolled
 * into ranked: promotion freezes the seed, so the ranked map is a
 * fixed, learnable artifact.
 *
 * This module is the promotion registry and the two resolvers that
 * keep the ladder honest:
 * - `resolveGeneratedLobbyMap` regenerates a `gen2-…` map by id for
 *   lobby/custom play (rung 1). It never invents a map: unknown ids
 *   return null and the caller falls back to the Daily map.
 * - `resolvePromotedMap` regenerates a promoted seed for ranked
 *   (rung 4). It returns null for any seed no named human has
 *   promoted, so ranked can never silently gain a generated map.
 *
 * The Daily / Weekly maps themselves live in maps.ts
 * (`getDailyChallengeMap` / `getWeeklyRankedMap`); the queue
 * rotation that would draw on them is Rot (task 206), not this
 * module.
 */
import { ARCHETYPES, generateMapV2 } from './generator';
import type { ArenaMap, GameMode } from './types';

export interface Promotion {
  /** Frozen seed of the promoted map (e.g. a `YYYY-MM-DD` daily seed). */
  seed: string;
  /** Mode the promoted map plays in (frozen with the seed). */
  mode: GameMode;
  /** Whether the promoted map runs advanced physics (frozen). */
  advancedPhysics: boolean;
  /** The named human who promoted this seed. Never a bot, never blank. */
  promotedBy: string;
  /** ISO date the promotion was made. */
  promotedAt: string;
  /** Path / ref to the two-seed gate JSON that made the seed eligible. */
  gateProof: string;
}

/**
 * The ranked promotion registry. EMPTY on purpose.
 *
 * Passing the two-seed gate makes a candidate *eligible*; it does not
 * promote it. Promotion requires a named human (Kev) promoting a
 * specific frozen seed, and none has been named yet — so the registry
 * stays empty until he does. Do NOT pre-populate it with the
 * two-seed gate passers: that would silently promote maps into
 * ranked, which §3.2 forbids.
 */
export const PROMOTED_MAPS: Promotion[] = [];

export function getPromotion(seed: string): Promotion | undefined {
  return PROMOTED_MAPS.find((p) => p.seed === seed);
}

export function isPromoted(seed: string): boolean {
  return getPromotion(seed) !== undefined;
}

/**
 * Regenerate a promoted seed as its ranked map, or null when the seed
 * is not promoted. Never silently generates a ranked map: an
 * unpromoted seed returns null and the caller must not fall back to a
 * generated map for ranked play.
 *
 * The promotion's recorded mode / advancedPhysics are the frozen
 * values; `mode` / `advancedPhysics` default to them. Callers that
 * pass explicit values are re-derivation tooling, not the queue —
 * the ranked queue must pass nothing, so the map it gets is exactly
 * the frozen promoted artifact.
 */
export function resolvePromotedMap(
  seed: string,
  mode?: GameMode,
  advancedPhysics?: boolean,
): ArenaMap | null {
  const promo = getPromotion(seed);
  if (!promo) return null;
  return generateMapV2(seed, {
    pool: 'ranked',
    mode: mode ?? promo.mode,
    advancedPhysics: advancedPhysics ?? promo.advancedPhysics,
  });
}

/** Archetype ids, longest first, so `gen2-<archetype>-<seed>` parses. */
const ARCHETYPE_IDS = ARCHETYPES.map((a) => a.id).sort(
  (a, b) => b.length - a.length,
);

/**
 * Parse a generated map id (`gen2-<archetype>-<safeSeed>`) back to its
 * seed. Returns null for builtin ids, community ids, and anything
 * malformed — the caller then falls through to the next resolver.
 *
 * Note: the seed returned is the *safe* seed (seed with
 * `[^A-Za-z0-9_-]` → `-`, truncated to 48 chars, as stamped by
 * `buildOnce`). Date / week seeds survive verbatim, so Daily and
 * Weekly ids round-trip exactly.
 */
export function parseGeneratedMapId(mapId: string): { seed: string } | null {
  if (!mapId.startsWith('gen2-')) return null;
  const rest = mapId.slice('gen2-'.length);
  for (const id of ARCHETYPE_IDS) {
    if (rest.startsWith(`${id}-`)) {
      const seed = rest.slice(id.length + 1);
      return seed.length > 0 ? { seed } : null;
    }
  }
  return null;
}

/**
 * Regenerate a generated map by id for lobby / custom play (rung 1).
 * The layout is the frozen seed's layout; the instance carries pool
 * 'community' because this is a lobby copy, not the Daily / Weekly
 * leaderboard map. Returns null for ids that are not generated maps
 * (builtin / community / malformed) — resolution order is preserved
 * by the caller falling through to the Daily map.
 */
export function resolveGeneratedLobbyMap(
  mapId: string,
  mode: GameMode,
  advancedPhysics: boolean,
): ArenaMap | null {
  const parsed = parseGeneratedMapId(mapId);
  if (!parsed) return null;
  return generateMapV2(parsed.seed, {
    pool: 'community',
    mode,
    advancedPhysics,
  });
}

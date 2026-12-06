/**
 * Profile write policy (plan §6): the server is the only writer of record
 * for anything competitive. Clients may describe themselves cosmetically
 * (loadout only); MMR, tier, season and every accumulated stat are
 * server-owned and are taken from the stored profile no matter what a
 * client posts. Region is pinned too (plan §7-P3 region honesty): one
 * server hosts every match, so there is no region to pick. This module
 * is the pure, testable half of that policy — server.ts adds the
 * claim-token check around it.
 */

/** The one server: its region label, and where it actually runs. */
export const SERVER_REGION = 'NA-East';
export const SERVER_LOCATION = 'Ontario, Canada';

import type { CosmeticLoadout, PlayerProfile } from './types';

/** Fields a client post can never change. Kept as data so tests and the
 *  server agree on exactly what is protected. */
export const SERVER_OWNED_PROFILE_FIELDS = [
  'id',
  'handle',
  'region',
  'mmr',
  'tier',
  'season',
  'matchesPlayed',
  'wins',
  'totalKnockouts',
  'comebackWins',
  'trailblazes',
  'rankedWins',
  'casualWins',
  'mapStats',
] as const;

const LOADOUT_KEYS: Array<keyof CosmeticLoadout> = [
  'color',
  'skin',
  'trail',
  'impactFx',
  'deathFx',
  'emote',
];

function sanitizeLoadout(
  current: CosmeticLoadout,
  incoming: unknown
): CosmeticLoadout {
  if (!incoming || typeof incoming !== 'object') return current;
  const src = incoming as Record<string, unknown>;
  const next: CosmeticLoadout = { ...current };
  for (const key of LOADOUT_KEYS) {
    const v = src[key];
    if (typeof v === 'string' && v.length > 0) {
      next[key] = v.slice(0, 40) as never;
    }
  }
  return next;
}

/**
 * Merge a client profile post into the stored profile. Only `loadout`
 * can move; region is pinned to the single server and every
 * server-owned field is carried from `current` verbatim, so a forged
 * `mmr: 9999` (or `region: 'EU-Central'`) in the post is simply ignored.
 */
export function mergeClientProfilePost(
  current: PlayerProfile,
  incoming: Partial<PlayerProfile>
): PlayerProfile {
  return {
    ...current,
    region: SERVER_REGION,
    loadout: sanitizeLoadout(current.loadout, incoming.loadout),
  };
}

/**
 * Build-variant resolution (CG-A; plan §"One codebase").
 *
 * knob ships two client builds from this one tree:
 *  - the home build (default): served by our own server, same-origin
 *    API/WebSocket, no portal code loaded — the CrazyGames adapter
 *    is not even bundled (vite.config.ts aliases ./portal-impl to
 *    the null adapter unless VITE_PORTAL is set);
 *  - the portal build (VITE_PORTAL=crazygames): hosted by
 *    CrazyGames, so every API/WebSocket call carries an ABSOLUTE
 *    origin back to the game server, and the portal adapter is the
 *    real CrazyGames one.
 *
 * The variant is a build-time value (import.meta.env), never a
 * runtime sniff: the home build's behaviour cannot change because
 * of where a page happens to be framed. Under node:test (tsx) there
 * is no import.meta.env, so everything resolves to the home
 * variant — tests exercise portal behaviour through the adapter
 * modules directly, with fake SDKs.
 */

interface ImportMetaLike {
  env?: Record<string, string | undefined>;
}

const env: Record<string, string | undefined> =
  (import.meta as unknown as ImportMetaLike).env ?? {};

export const PORTAL_VARIANT = env.VITE_PORTAL ?? '';
export const IS_PORTAL_BUILD = PORTAL_VARIANT === 'crazygames';

/** Absolute API origin for the portal build; '' (same-origin) at home. */
export const API_ORIGIN = (
  env.VITE_API_ORIGIN ?? (IS_PORTAL_BUILD ? 'https://knob.dtrh.net' : '')
).replace(/\/$/, '');

/** Absolute WebSocket origin for the portal build; '' at home. */
export const WS_ORIGIN = (
  env.VITE_WS_ORIGIN ?? (IS_PORTAL_BUILD ? 'wss://knob.dtrh.net' : '')
).replace(/\/$/, '');

/**
 * Legal pages (CG-B; CrazyGames QA checklist): the Privacy Policy
 * and Terms & Conditions live OUTSIDE the game bundle, on a
 * Leverine page. This is the single named target for every in-game
 * legal link, set with VITE_LEGAL_URL at build time so it can be
 * pointed at the Leverine privacy page the moment that page
 * exists. Empty (the default today) means "not published yet":
 * the in-game Privacy & Terms note still renders, without a live
 * link — no placeholder URL is ever shipped.
 */
export const LEGAL_URL = (env.VITE_LEGAL_URL ?? '').replace(/\/$/, '');

/** Resolve an API path against the build's origin. */
export function apiUrl(path: string): string {
  return API_ORIGIN ? `${API_ORIGIN}${path}` : path;
}

/** The WebSocket URL for this build (home: derived from the page). */
export function wsUrl(): string {
  if (WS_ORIGIN) return `${WS_ORIGIN}/ws`;
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }
  return '/ws';
}

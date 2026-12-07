/**
 * Release version + stage flag — the version-tracking half of the
 * BETA label chunk (Kev, chat 2026-12-06 23:42 EST: "Maybe we
 * should add this is a beta version? And also do proper version
 * tracking.").
 *
 * package.json is the ONE source of truth for the version number.
 * This module re-exports it so the client bundle embeds the value
 * at build time (Vite inlines the JSON import) and the server
 * reports the exact same string (boot log + /api/health) — client
 * and server can never drift. To bump the version, edit
 * package.json only.
 *
 * IS_BETA is the release-stage flag: while it is true the title
 * screen carries a BETA tag beside the wordmark and the version
 * line in the footer. Flip it to false at the full launch; every
 * surface reads the flag from here.
 */
import pkg from '../../package.json';

/** The game version, straight from package.json (e.g. "2.1.0"). */
export const GAME_VERSION: string = pkg.version;

/** Display form of the version (e.g. "v2.1.0"). */
export const VERSION_LABEL = `v${GAME_VERSION}`;

/** True while the game is presented as a beta (Kev, 2026-12-06). */
export const IS_BETA = true;

/** The stage tag rendered beside the wordmark while IS_BETA. */
export const BETA_LABEL = 'BETA';

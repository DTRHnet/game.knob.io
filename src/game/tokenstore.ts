/**
 * The claim-token storage seam (CG-A; spec §2.5).
 *
 * A claim token is a credential, and where it lives depends on the
 * build:
 *  - home build: localStorage, exactly as before (key
 *    `knob.token.<handle>`);
 *  - portal build: the CrazyGames Data module, which is what makes
 *    the token survive the portal's storage rules and sync to the
 *    player's CrazyGames account (a guest's Data writes are
 *    localStorage-backed by the SDK and transfer on login — the
 *    guest-to-login carry-over the identity design relies on).
 *
 * The Data module holds ONLY claim tokens: scores, records and
 * stats never go near portal storage (spec §2.5), and the CrazyGames
 * JWT is never written to any storage, in either build (spec §5.2).
 *
 * App.tsx routes every claim-token read/write through here; the
 * portal boot swaps the backing store once, before any token is
 * touched. Until then (and in every non-portal context) the default
 * is the browser's localStorage, so home behaviour is unchanged.
 */
import { claimTokenKey, type KeyValueStorage } from './gate';

let activeStorage: KeyValueStorage | null = null;
let slotEnabled = false;

/**
 * The portal build's single discovery slot (spec §2.5 names the
 * Data-module key `knob.claim`): the current identity's claim
 * token, written alongside the per-handle key whenever slot mode
 * is on. A fresh browser profile has no gate choice yet, so the
 * portal identity flow cannot know which handle to look a token
 * up by — the slot is how it finds the token the browser already
 * holds; the server resolves which handle it belongs to.
 */
export const CLAIM_SLOT_KEY = 'knob.claim';

function storage(): KeyValueStorage | null {
  if (activeStorage) return activeStorage;
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Swap the backing store (portal boot installs the Data-module
 * adapter). Pass null to restore the localStorage default. Storage
 * failures are swallowed by the accessors below — a token that
 * cannot be stored degrades to session-only play, never a crash.
 */
export function configureTokenStorage(
  next: KeyValueStorage | null,
  opts: { slot?: boolean } = {}
): void {
  activeStorage = next;
  slotEnabled = opts.slot === true;
}

export function readClaimToken(handle: string): string | null {
  try {
    return storage()?.getItem(claimTokenKey(handle)) ?? null;
  } catch {
    return null;
  }
}

export function writeClaimToken(handle: string, token: string): void {
  try {
    const store = storage();
    store?.setItem(claimTokenKey(handle), token);
    if (slotEnabled) store?.setItem(CLAIM_SLOT_KEY, token);
  } catch {
    /* storage full/blocked: the token lives for this session only */
  }
}

/**
 * The claim token this browser holds, whichever handle it belongs
 * to (the portal boot's discovery read): the discovery slot when
 * present, else — for stores that can enumerate, like
 * localStorage — the first per-handle token. Possession is what
 * matters; the server resolves the handle.
 */
export function readAnyClaimToken(): string | null {
  try {
    const store = storage();
    if (!store) return null;
    const slot = store.getItem(CLAIM_SLOT_KEY);
    if (slot) return slot;
    const enumerable = store as KeyValueStorage & {
      length?: number;
      key?: (index: number) => string | null;
    };
    if (
      typeof enumerable.key === 'function' &&
      typeof enumerable.length === 'number'
    ) {
      for (let i = 0; i < enumerable.length; i++) {
        const k = enumerable.key(i);
        if (k && k.startsWith('knob.token.')) {
          const v = store.getItem(k);
          if (v) return v;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function hasClaimToken(handle: string): boolean {
  return readClaimToken(handle) !== null;
}

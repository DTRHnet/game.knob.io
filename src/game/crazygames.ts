/**
 * CrazyGames identity, server side (CG-A; spec §5/§6, corrected by
 * the official-docs review of 2026-12-07).
 *
 * A CrazyGames user token is a short-lived RS256 JWT. Per the
 * current docs the client requests it with
 * `getUserToken({ signingKeyType: "IN_GAME_AUTH" })` and the server
 * verifies it against the JWKS published at
 * userportal.crazygames.com/.well-known/jwks.json, selecting the
 * key by the token header's `kid`. (The older single-PEM endpoint,
 * sdk.crazygames.com/publicKey.json, signs the LEGACY key type and
 * is deprecated by CrazyGames — it is deliberately not used.)
 *
 * Verification order: structure, alg, kid selection, signature,
 * expiry, then a STRICT gameId match — a token minted for a
 * different game must never link a knob account. The verified
 * `userId` is the only identity claim the link flow uses; the
 * `__dangerousUserId` field the SDK exposes client-side is never
 * read here (or anywhere).
 *
 * Verification failures are typed internally (for logs and tests)
 * but the link endpoint collapses every one of them into a single
 * uniform response, so the endpoint is not an oracle for which
 * check failed.
 *
 * The game ID is ONE config value (env KNOB_CG_GAME_ID on the
 * server). Until Kev registers the game in the CrazyGames developer
 * portal and supplies the real ID, the server runs with the
 * placeholder below and production tokens fail the gameId check —
 * by design: nothing about production linking is claimed until the
 * real ID is dropped in.
 */
import {
  createPublicKey,
  createVerify,
  constants,
  type JsonWebKey,
} from 'node:crypto';

/** Where CrazyGames publishes the IN_GAME_AUTH verification keys. */
export const CG_JWKS_URL =
  'https://userportal.crazygames.com/.well-known/jwks.json';

/**
 * The obviously-fake game ID used until the real one is configured.
 * Strict comparison means real CrazyGames tokens never verify
 * against it.
 */
export const CG_GAME_ID_PLACEHOLDER = 'PLACEHOLDER-NOT-REGISTERED';

export interface CgTokenPayload {
  /** The stable CrazyGames account id — the link key. Never the
   *  client-side `__dangerousUserId`. */
  userId: string;
  gameId: string;
  username: string;
  profilePictureUrl: string;
}

/** One key entry of the JWKS document (an RSA JWK plus its kid). */
export interface CgJwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
  [claim: string]: unknown;
}

export interface CgJwks {
  keys: CgJwk[];
}

export type CgVerifyErrorCode =
  | 'malformed'
  | 'bad-alg'
  | 'missing-kid'
  | 'unknown-kid'
  | 'bad-signature'
  | 'expired'
  | 'wrong-game'
  | 'missing-claims';

export class CgVerifyError extends Error {
  readonly code: CgVerifyErrorCode;
  constructor(code: CgVerifyErrorCode) {
    super(`CrazyGames token rejected: ${code}`);
    this.name = 'CgVerifyError';
    this.code = code;
  }
}

function base64UrlDecode(segment: string): Buffer {
  return Buffer.from(segment.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

/**
 * Verify a CrazyGames IN_GAME_AUTH user token against a JWKS.
 * Throws CgVerifyError on any failure; returns the payload claims
 * the link flow needs on success.
 */
export function verifyCgToken(
  token: unknown,
  jwks: CgJwks,
  expectedGameId: string,
  nowMs: number = Date.now()
): CgTokenPayload {
  if (typeof token !== 'string' || token.length === 0) {
    throw new CgVerifyError('malformed');
  }
  const parts = token.split('.');
  if (parts.length !== 3) throw new CgVerifyError('malformed');
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
  } catch {
    throw new CgVerifyError('malformed');
  }
  if (header.alg !== 'RS256') throw new CgVerifyError('bad-alg');

  // Key selection by kid (the IN_GAME_AUTH key's kid is
  // 'ingame-auth' today; selection stays generic so a future
  // rotation is just a new JWKS entry).
  const kid = typeof header.kid === 'string' ? header.kid : '';
  if (!kid) throw new CgVerifyError('missing-kid');
  const jwk = (jwks.keys ?? []).find(
    (k) => k && k.kid === kid && (k.kty === undefined || k.kty === 'RSA')
  );
  if (!jwk) throw new CgVerifyError('unknown-kid');

  let signatureOk = false;
  try {
    const key = createPublicKey({
      key: jwk as JsonWebKey,
      format: 'jwk',
    });
    const verifier = createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    signatureOk = verifier.verify(
      { key, padding: constants.RSA_PKCS1_PADDING },
      base64UrlDecode(parts[2])
    );
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) throw new CgVerifyError('bad-signature');

  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= nowMs) {
    throw new CgVerifyError('expired');
  }
  // Strict game match: a token for any other game is not evidence
  // of anything here. Compared as strings — CG issues numeric-string
  // IDs (e.g. "20267").
  if (String(payload.gameId ?? '') !== expectedGameId) {
    throw new CgVerifyError('wrong-game');
  }
  if (typeof payload.userId !== 'string' || payload.userId.length === 0) {
    throw new CgVerifyError('missing-claims');
  }
  return {
    userId: payload.userId,
    gameId: String(payload.gameId),
    username: typeof payload.username === 'string' ? payload.username : '',
    profilePictureUrl:
      typeof payload.profilePictureUrl === 'string'
        ? payload.profilePictureUrl
        : '',
  };
}

/**
 * Fetch the CrazyGames JWKS (the IN_GAME_AUTH verification keys).
 * Callers cache the document and re-fetch once on an unknown-kid
 * failure (key rotation).
 */
export async function fetchCgJwks(
  fetchImpl: typeof fetch = fetch,
  url: string = CG_JWKS_URL
): Promise<CgJwks> {
  const res = await fetchImpl(url);
  if (!res.ok) {
    throw new Error(`CrazyGames JWKS fetch failed: HTTP ${res.status}`);
  }
  const data = (await res.json()) as { keys?: unknown };
  if (!data || !Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error('CrazyGames JWKS response had no keys');
  }
  return { keys: data.keys as CgJwk[] };
}

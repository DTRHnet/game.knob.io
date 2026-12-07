/**
 * Account passwords (F1b — amendment to F1 · The gate; Kev,
 * 2026-12-06: "a password should be set for each account" +
 * optional recovery email).
 *
 * A claimed handle is an account. The claim token remains the
 * per-browser session credential; the password is how the owner
 * proves the account is theirs on a NEW browser (or after local
 * storage is lost) and is the only way back in besides a live
 * token. Passwords are stored only as salted scrypt hashes
 * (node:crypto — no new dependencies), never in plaintext, and
 * never logged.
 *
 * This module is the pure, testable half: hashing, policy, reset
 * codes, email shape/masking and the attempt limiter. server.ts
 * owns storage and the endpoints.
 */
import {
  createHash,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

export const PASSWORD_MIN_LENGTH = 8;

export const PASSWORD_TOO_SHORT_MESSAGE = `Use at least ${PASSWORD_MIN_LENGTH} characters — this password is what keeps your name and your record yours.`;

export const LOGIN_FAILED_MESSAGE = "That name and password don't match.";

export const RESET_CODE_FAILED_MESSAGE =
  "That code doesn't match or has expired.";

export const TOO_MANY_ATTEMPTS_MESSAGE =
  'Too many tries — wait a few minutes and try again.';

/** Reset codes live for fifteen minutes and are single-use. */
export const RESET_CODE_TTL_MS = 15 * 60 * 1000;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;
const SALT_LEN = 16;

/** The plain-words problem with a proposed password, or null. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return PASSWORD_TOO_SHORT_MESSAGE;
  }
  return null;
}

/** Salted scrypt hash, self-describing: scrypt$N$r$p$saltHex$hashHex. */
export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_LEN);
  const derived = scryptSync(password, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return [
    'scrypt',
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    salt.toString('hex'),
    derived.toString('hex'),
  ].join('$');
}

/** Constant-time verification against a stored hashPassword value. */
export function verifyPassword(password: string, stored: string): boolean {
  try {
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = Buffer.from(parts[4], 'hex');
    const expected = Buffer.from(parts[5], 'hex');
    if (!salt.length || !expected.length) return false;
    const derived = scryptSync(password, salt, expected.length, { N, r, p });
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/** A six-digit reset code, zero-padded. */
export function generateResetCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** Reset codes are stored hashed, like the tokens they protect. */
export function hashResetCode(code: string): string {
  return createHash('sha256').update(code.trim()).digest('hex');
}

export function resetCodeMatches(code: string, storedHash: string): boolean {
  const presented = Buffer.from(hashResetCode(code));
  const expected = Buffer.from(storedHash);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

/** Deliberately light email shape check — deliverability is the
 *  mailer's problem; this only refuses obvious non-addresses. */
export function isValidEmail(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length < 3 || trimmed.length > 254) return false;
  if (/[\s<>"']/.test(trimmed)) return false;
  const at = trimmed.indexOf('@');
  if (at <= 0 || at !== trimmed.lastIndexOf('@')) return false;
  const domain = trimmed.slice(at + 1);
  return domain.includes('.') && !domain.startsWith('.') && !domain.endsWith('.');
}

export const INVALID_EMAIL_MESSAGE =
  "That email address doesn't look right — check it and try again.";

/**
 * The only form in which a recovery email is ever shown back:
 * first character of the local part, the domain in full
 * (j***@example.com). Never the whole address.
 */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return `${email[0]}***@${email.slice(at + 1)}`;
}

/**
 * A small fixed-window attempt limiter (login + reset requests).
 * In-memory by design: a server restart clearing the counters is
 * acceptable — the windows are minutes, not a security boundary
 * of record. The clock is injectable for tests.
 */
export class AttemptLimiter {
  private hits = new Map<string, { count: number; windowStart: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now
  ) {}

  /** Record one attempt for `key`; false when the limit is hit. */
  try(key: string): boolean {
    const t = this.now();
    const entry = this.hits.get(key);
    if (!entry || t - entry.windowStart >= this.windowMs) {
      this.hits.set(key, { count: 1, windowStart: t });
      return true;
    }
    entry.count += 1;
    return entry.count <= this.limit;
  }

  /** Forget a key (a successful login clears the name's counter). */
  reset(key: string): void {
    this.hits.delete(key);
  }
}

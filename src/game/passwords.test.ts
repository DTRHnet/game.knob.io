/**
 * Account passwords + recovery email (F1b — amendment to F1 ·
 * The gate; Kev, 2026-12-06).
 *
 * The claim is an account: it takes a password at claim time,
 * name + password signs in on any browser (a fresh claim token
 * per browser; the others keep working), pre-password accounts
 * are prompted to set one without ever being locked out, and an
 * optional recovery email is the only reset path — one-time
 * code, fifteen minutes, and a reset rotates every other
 * browser's token out. The email itself appears in NO payload;
 * only the masked hint comes back, and only to a token holder.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AttemptLimiter,
  LOGIN_FAILED_MESSAGE,
  PASSWORD_TOO_SHORT_MESSAGE,
  RESET_CODE_FAILED_MESSAGE,
  generateResetCode,
  hashPassword,
  hashResetCode,
  isValidEmail,
  maskEmail,
  passwordProblem,
  resetCodeMatches,
  verifyPassword,
} from './passwords';

// ── Pure halves ──────────────────────────────────────────────────

test('password hashing round-trips and salts', () => {
  const stored = hashPassword('correct horse battery');
  assert.notEqual(stored, 'correct horse battery');
  assert.equal(verifyPassword('correct horse battery', stored), true);
  assert.equal(verifyPassword('correct horse batter', stored), false);
  assert.equal(verifyPassword('', stored), false);
  // Same password, different salt → different stored hash.
  assert.notEqual(hashPassword('correct horse battery'), stored);
  // Malformed stored values never verify and never throw.
  assert.equal(verifyPassword('x', 'garbage'), false);
  assert.equal(verifyPassword('x', ''), false);
});

test('password policy is eight characters, plainly worded', () => {
  assert.equal(passwordProblem('short'), PASSWORD_TOO_SHORT_MESSAGE);
  assert.equal(passwordProblem('1234567'), PASSWORD_TOO_SHORT_MESSAGE);
  assert.equal(passwordProblem(undefined), PASSWORD_TOO_SHORT_MESSAGE);
  assert.equal(passwordProblem('12345678'), null);
  assert.equal(passwordProblem('a much longer passphrase'), null);
});

test('reset codes are six digits, hashed at rest, single-match', () => {
  for (let i = 0; i < 50; i++) {
    assert.match(generateResetCode(), /^\d{6}$/);
  }
  const stored = hashResetCode('042069');
  assert.equal(resetCodeMatches('042069', stored), true);
  assert.equal(resetCodeMatches('42069', stored), false);
  assert.equal(resetCodeMatches('042070', stored), false);
});

test('email shape check and masking', () => {
  assert.equal(isValidEmail('jane@example.com'), true);
  assert.equal(isValidEmail('a@b.co'), true);
  for (const bad of ['nope', 'a@b', '@x.com', 'a b@c.com', 'a@@c.com', 42, null]) {
    assert.equal(isValidEmail(bad), false, String(bad));
  }
  assert.equal(maskEmail('jane@example.com'), 'j***@example.com');
  assert.equal(maskEmail('x@leverine.dtrh.net'), 'x***@leverine.dtrh.net');
});

test('attempt limiter: limit, window, reset', () => {
  let now = 1_000_000;
  const limiter = new AttemptLimiter(3, 60_000, () => now);
  assert.equal(limiter.try('a'), true);
  assert.equal(limiter.try('a'), true);
  assert.equal(limiter.try('a'), true);
  assert.equal(limiter.try('a'), false);
  assert.equal(limiter.try('b'), true);
  limiter.reset('a');
  assert.equal(limiter.try('a'), true);
  now += 61_000;
  assert.equal(limiter.try('b'), true);
});

// ── Server-level proof ───────────────────────────────────────────

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const PORT = 3219;
const BASE = `http://127.0.0.1:${PORT}`;

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  mailFile: string;
  log: () => string;
}

async function bootServer(
  extraEnv: Record<string, string> = {},
  port: number = PORT
): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-passwords-test-'));
  const mailFile = path.join(tmp, 'mail-capture.jsonl');
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'production',
    KNOB_MAIL_CAPTURE_FILE: mailFile,
    ...extraEnv,
  };
  delete env.KNOB_ADMIN_TOKEN;
  delete env.KNOB_DB_FILE;
  const proc = spawn(
    process.execPath,
    [
      '--require',
      path.join(tsxDir, 'preflight.cjs'),
      '--import',
      `file://${path.join(tsxDir, 'loader.mjs')}`,
      path.join(REPO_ROOT, 'server.ts'),
    ],
    { cwd: tmp, env, stdio: 'pipe' }
  );
  let serverLog = '';
  proc.stdout?.on('data', (d) => (serverLog += d.toString()));
  proc.stderr?.on('data', (d) => (serverLog += d.toString()));
  const base = `http://127.0.0.1:${port}`;
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() - start > 90000) {
      proc.kill('SIGKILL');
      throw new Error(`server never came up:\n${serverLog}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { proc, tmp, mailFile, log: () => serverLog };
}

function stopServer(s: RunningServer): void {
  s.proc.kill('SIGKILL');
  s.proc.stdout?.destroy();
  s.proc.stderr?.destroy();
  fs.rmSync(s.tmp, { recursive: true, force: true });
}

async function post(
  route: string,
  body: Record<string, unknown>,
  base: string = BASE
): Promise<{ status: number; body: Record<string, any> }> {
  const res = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

function capturedMail(file: string): Array<{ to: string; text: string }> {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf-8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { to: string; text: string });
}

async function waitForMail(
  file: string,
  count: number
): Promise<Array<{ to: string; text: string }>> {
  // The reset handler answers first and mails second (the reply
  // must not wait on the mail stack), so poll briefly for the
  // capture to land.
  const start = Date.now();
  for (;;) {
    const mails = capturedMail(file);
    if (mails.length >= count) return mails;
    if (Date.now() - start > 10000) return mails;
    await new Promise((r) => setTimeout(r, 100));
  }
}

function codeFromMail(mail: { text: string }): string {
  const m = mail.text.match(/\b(\d{6})\b/);
  assert.ok(m, 'reset mail carries a six-digit code');
  return m[1];
}

test(
  'server: the F1b account matrix',
  { timeout: 240000 },
  async () => {
    const server = await bootServer();
    try {
      // ── Claim without a password is refused, and creates nothing.
      const noPw = await post('/api/profile/claim', { handle: 'PwGate' });
      assert.equal(noPw.status, 400);
      assert.equal(noPw.body.error, PASSWORD_TOO_SHORT_MESSAGE);
      const shortPw = await post('/api/profile/claim', {
        handle: 'PwGate',
        password: 'short',
      });
      assert.equal(shortPw.status, 400);
      // The refused claims left the name unclaimed: claiming it
      // properly now succeeds.
      const claim = await post('/api/profile/claim', {
        handle: 'PwGate',
        password: 'pwgate-password',
        email: 'pwgate@example.com',
      });
      assert.equal(claim.status, 200);
      const tokenA = claim.body.claimToken as string;
      assert.ok(tokenA);

      // The profile payload carries account BOOLEANS only — the
      // recovery email is nowhere in it.
      const profRes = await fetch(`${BASE}/api/profile/PwGate`);
      const profText = await profRes.text();
      const prof = JSON.parse(profText) as Record<string, any>;
      assert.equal(prof.claimed, true);
      assert.equal(prof.hasPassword, true);
      assert.ok(!profText.includes('pwgate@example.com'));

      // ── Login matrix: uniform failure, per-browser tokens.
      const wrong = await post('/api/profile/login', {
        handle: 'PwGate',
        password: 'not-the-password',
      });
      assert.equal(wrong.status, 401);
      assert.equal(wrong.body.error, LOGIN_FAILED_MESSAGE);
      const unknown = await post('/api/profile/login', {
        handle: 'NoSuchPilot',
        password: 'whatever-password',
      });
      assert.equal(unknown.status, 401);
      assert.equal(unknown.body.error, LOGIN_FAILED_MESSAGE);

      const login = await post('/api/profile/login', {
        handle: 'pwgate', // case-insensitive, like claims
        password: 'pwgate-password',
      });
      assert.equal(login.status, 200);
      const tokenB = login.body.claimToken as string;
      assert.ok(tokenB);
      assert.notEqual(tokenB, tokenA);
      // BOTH browsers' tokens work (account read is token-gated).
      for (const token of [tokenA, tokenB]) {
        const read = await post('/api/profile/account', {
          handle: 'PwGate',
          claimToken: token,
        });
        assert.equal(read.status, 200);
        assert.equal(read.body.hasPassword, true);
        // The hint is masked, and the full address never appears.
        assert.equal(read.body.recoveryEmailHint, 'p***@example.com');
      }

      // ── Pre-password account: token works, prompt path sets one.
      const legacyPost = await post('/api/profile', {
        handle: 'LegacyPilot',
        loadout: { color: '#06B6D4' },
      });
      assert.equal(legacyPost.status, 200);
      const legacyToken = legacyPost.body.claimToken as string;
      assert.ok(legacyToken, 'legacy auto-claim still issues a token');
      const legacyProf = (await (
        await fetch(`${BASE}/api/profile/LegacyPilot`)
      ).json()) as Record<string, any>;
      assert.equal(legacyProf.claimed, true);
      assert.equal(legacyProf.hasPassword, false);
      // Login is impossible until a password exists — same copy.
      const legacyLogin = await post('/api/profile/login', {
        handle: 'LegacyPilot',
        password: 'any-password-1',
      });
      assert.equal(legacyLogin.status, 401);
      assert.equal(legacyLogin.body.error, LOGIN_FAILED_MESSAGE);
      // Set-password demands the claim token…
      const noToken = await post('/api/profile/set-password', {
        handle: 'LegacyPilot',
        password: 'legacy-password',
      });
      assert.equal(noToken.status, 403);
      // …and with it, the account gains password login while the
      // original token keeps working.
      const setPw = await post('/api/profile/set-password', {
        handle: 'LegacyPilot',
        claimToken: legacyToken,
        password: 'legacy-password',
        email: 'legacy@example.com',
      });
      assert.equal(setPw.status, 200);
      const legacyLogin2 = await post('/api/profile/login', {
        handle: 'LegacyPilot',
        password: 'legacy-password',
      });
      assert.equal(legacyLogin2.status, 200);
      const legacyRead = await post('/api/profile/account', {
        handle: 'LegacyPilot',
        claimToken: legacyToken,
      });
      assert.equal(legacyRead.status, 200, 'original token still valid');
      // A second set-password is refused — that's a change/reset.
      const setAgain = await post('/api/profile/set-password', {
        handle: 'LegacyPilot',
        claimToken: legacyToken,
        password: 'another-password',
      });
      assert.equal(setAgain.status, 409);

      // ── Reset flow, with the mailer stubbed by the capture file.
      const resetClaim = await post('/api/profile/claim', {
        handle: 'Resettable',
        password: 'first-password',
        email: 'reset@example.com',
      });
      assert.equal(resetClaim.status, 200);
      const resetToken1 = resetClaim.body.claimToken as string;
      const noMailClaim = await post('/api/profile/claim', {
        handle: 'NoMailPilot',
        password: 'nomail-password',
      });
      assert.equal(noMailClaim.status, 200);

      // Uniform answers, and no mail, for unknown / email-less.
      const rrUnknown = await post('/api/profile/reset-request', {
        handle: 'GhostPilot',
      });
      assert.equal(rrUnknown.status, 200);
      const rrNoMail = await post('/api/profile/reset-request', {
        handle: 'NoMailPilot',
      });
      assert.equal(rrNoMail.status, 200);
      assert.equal(capturedMail(server.mailFile).length, 0);

      const rr = await post('/api/profile/reset-request', {
        handle: 'Resettable',
      });
      assert.equal(rr.status, 200);
      const mails = await waitForMail(server.mailFile, 1);
      assert.equal(mails.length, 1);
      assert.equal(mails[0].to, 'reset@example.com');
      const code = codeFromMail(mails[0]);

      const wrongCode = await post('/api/profile/reset', {
        handle: 'Resettable',
        code: code === '000000' ? '000001' : '000000',
        newPassword: 'second-password',
      });
      assert.equal(wrongCode.status, 401);
      assert.equal(wrongCode.body.error, RESET_CODE_FAILED_MESSAGE);

      const reset = await post('/api/profile/reset', {
        handle: 'Resettable',
        code,
        newPassword: 'second-password',
      });
      assert.equal(reset.status, 200);
      const resetToken2 = reset.body.claimToken as string;
      assert.ok(resetToken2);
      // The old token rotated out; the reset token is the way in.
      const oldRead = await post('/api/profile/account', {
        handle: 'Resettable',
        claimToken: resetToken1,
      });
      assert.equal(oldRead.status, 403);
      const newRead = await post('/api/profile/account', {
        handle: 'Resettable',
        claimToken: resetToken2,
      });
      assert.equal(newRead.status, 200);
      // The code is single-use.
      const reuse = await post('/api/profile/reset', {
        handle: 'Resettable',
        code,
        newPassword: 'third-password',
      });
      assert.equal(reuse.status, 401);
      // Old password is dead; the new one logs in.
      const oldPw = await post('/api/profile/login', {
        handle: 'Resettable',
        password: 'first-password',
      });
      assert.equal(oldPw.status, 401);
      const newPw = await post('/api/profile/login', {
        handle: 'Resettable',
        password: 'second-password',
      });
      assert.equal(newPw.status, 200);

      // ── Email privacy sweep across public payloads.
      const lobby = await post('/api/lobbies', {
        name: 'Privacy Room',
        host: 'Resettable',
        region: 'NA-East',
        mode: 'classic',
        mapId: 'glacier-spire',
        mapName: 'Glacier Spire',
        advancedPhysics: false,
        ranked: false,
        isPrivate: false,
        claimToken: resetToken2,
      });
      assert.equal(lobby.status, 200);
      const board = await (
        await fetch(`${BASE}/api/leaderboard?handle=Resettable`)
      ).text();
      for (const payload of [JSON.stringify(lobby.body), board]) {
        assert.ok(
          !payload.includes('reset@example.com'),
          'recovery email leaked into a payload'
        );
      }

      // ── Staff claim path also demands a password (F1b §5).
      const staffNoPw = await post('/api/profile/claim', {
        handle: '[KNOB] God',
      });
      assert.equal(staffNoPw.status, 400);
      assert.equal(staffNoPw.body.error, PASSWORD_TOO_SHORT_MESSAGE);
      const staffClaim = await post('/api/profile/claim', {
        handle: '[KNOB] God',
        password: 'staff-password',
      });
      assert.equal(staffClaim.status, 200);
      const staffProf = (await (
        await fetch(`${BASE}/api/profile/${encodeURIComponent('[KNOB] God')}`)
      ).json()) as Record<string, any>;
      assert.equal(staffProf.staff, true);
      assert.equal(staffProf.hasPassword, true);

      // ── Login rate limit trips per name.
      for (let i = 0; i < 5; i++) {
        const attempt = await post('/api/profile/login', {
          handle: 'RateLimited',
          password: 'wrong-password',
        });
        assert.equal(attempt.status, 401, `attempt ${i + 1}`);
      }
      const sixth = await post('/api/profile/login', {
        handle: 'RateLimited',
        password: 'wrong-password',
      });
      assert.equal(sixth.status, 429);
    } finally {
      stopServer(server);
    }
  }
);

test(
  'server: an expired reset code refuses',
  { timeout: 240000 },
  async () => {
    // A 50 ms code lifetime (the KNOB_RESET_CODE_TTL_MS seam)
    // exercises the real expiry path without a fifteen-minute wait.
    const server = await bootServer({ KNOB_RESET_CODE_TTL_MS: '50' }, 3220);
    const base = 'http://127.0.0.1:3220';
    try {
      const claim = await post(
        '/api/profile/claim',
        {
          handle: 'Expiring',
          password: 'expiring-password',
          email: 'expiring@example.com',
        },
        base
      );
      assert.equal(claim.status, 200);
      await post('/api/profile/reset-request', { handle: 'Expiring' }, base);
      const mails = await waitForMail(server.mailFile, 1);
      assert.equal(mails.length, 1);
      const code = codeFromMail(mails[0]);
      await new Promise((r) => setTimeout(r, 200));
      const expired = await post(
        '/api/profile/reset',
        { handle: 'Expiring', code, newPassword: 'expired-password' },
        base
      );
      assert.equal(expired.status, 401);
      assert.equal(expired.body.error, RESET_CODE_FAILED_MESSAGE);
    } finally {
      stopServer(server);
    }
  }
);

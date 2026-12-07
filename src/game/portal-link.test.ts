/**
 * CrazyGames account linking (CG-A; spec §2.3/§5/§6).
 *
 * Two layers:
 *  - pure JWT verification against a fixture JWKS (valid, expired,
 *    bad signature, wrong gameId, malformed, wrong alg, unknown
 *    kid, missing kid) — the IN_GAME_AUTH path the docs recommend
 *    (userportal JWKS + kid selection; docs review 2026-12-07);
 *  - the live link endpoint on a spawned server whose JWKS + game
 *    ID are fixtures (KNOB_CG_JWKS_FILE / KNOB_CG_GAME_ID — the
 *    same seams production config uses, with the real game ID
 *    still owed by Kev; the endpoint logic is identical, only the
 *    config values differ).
 *
 * Every link case from the spec is exercised: already linked
 * (rotating restore), link an existing handle by claim token,
 * auto-create from the CG username (incl. collision suffix,
 * over-length truncation, blocked-word fallback), the
 * both-histories refusal with a no-history control, uniqueness of
 * the link both ways, uniform no-oracle verification failures,
 * rate limiting, and portal CORS.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  createSign,
  generateKeyPairSync,
} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCgToken, CgVerifyError } from './crazygames';
import { RankingDb } from './rankingdb';
import type { RecordedMatch } from './ranking';
import { PROFANITY_WORDS, validatePlayerName } from './names';

// ── Fixture keys + JWT signing ──────────────────────────────────

const GAME_ID = 'fixture-game-4242';
// The fixture mirrors the production shape: an IN_GAME_AUTH key
// published as a JWKS entry whose kid the token header selects.
const FIXTURE_KID = 'ingame-auth';
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicJwk = publicKey.export({ format: 'jwk' }) as {
  kty: string;
  n: string;
  e: string;
};
const JWKS = {
  keys: [{ ...publicJwk, kid: FIXTURE_KID, alg: 'RS256', use: 'sig' }],
};
const PRIVATE_PEM = privateKey
  .export({ type: 'pkcs8', format: 'pem' })
  .toString();
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();

function b64url(obj: unknown): string {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}

function signJwt(
  payload: Record<string, unknown>,
  key: string = PRIVATE_PEM,
  header: Record<string, unknown> = {
    alg: 'RS256',
    typ: 'JWT',
    kid: FIXTURE_KID,
  }
): string {
  const data = `${b64url(header)}.${b64url(payload)}`;
  const sig = createSign('RSA-SHA256')
    .update(data)
    .sign(key)
    .toString('base64url');
  return `${data}.${sig}`;
}

function cgPayload(over: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    userId: 'cg-user-x',
    gameId: GAME_ID,
    username: 'FixtureUser',
    profilePictureUrl: 'https://img.example/avatar.png',
    iat: now,
    exp: now + 3600,
    ...over,
  };
}

// ── Pure verification ───────────────────────────────────────────

test('verifyCgToken accepts a well-formed token', () => {
  const payload = verifyCgToken(signJwt(cgPayload()), JWKS, GAME_ID);
  assert.equal(payload.userId, 'cg-user-x');
  assert.equal(payload.username, 'FixtureUser');
  assert.equal(payload.gameId, GAME_ID);
});

test('verifyCgToken rejects expired, bad-signature, wrong-game, malformed', () => {
  const now = Math.floor(Date.now() / 1000);
  const cases: Array<[string, string]> = [
    ['expired', signJwt(cgPayload({ exp: now - 10 }))],
    ['bad signature', signJwt(cgPayload(), otherKey)],
    ['wrong game', signJwt(cgPayload({ gameId: 'someone-elses-game' }))],
    ['garbage', 'not-a-jwt'],
    ['two parts', 'aaa.bbb'],
    ['empty', ''],
  ];
  for (const [label, token] of cases) {
    assert.throws(
      () => verifyCgToken(token, JWKS, GAME_ID),
      (err: unknown) => err instanceof CgVerifyError,
      label
    );
  }
  // Wrong alg is refused before signature work.
  assert.throws(
    () =>
      verifyCgToken(
        signJwt(cgPayload(), PRIVATE_PEM, {
          alg: 'HS256',
          typ: 'JWT',
          kid: FIXTURE_KID,
        }),
        JWKS,
        GAME_ID
      ),
    (err: unknown) =>
      err instanceof CgVerifyError && err.code === 'bad-alg'
  );
  // Distinct internal codes (the endpoint collapses them; the
  // distinction exists for logs/tests only).
  assert.throws(
    () => verifyCgToken(signJwt(cgPayload({ exp: now - 10 })), JWKS, GAME_ID),
    (err: unknown) => err instanceof CgVerifyError && err.code === 'expired'
  );
  assert.throws(
    () => verifyCgToken(signJwt(cgPayload({ gameId: 'nope' })), JWKS, GAME_ID),
    (err: unknown) => err instanceof CgVerifyError && err.code === 'wrong-game'
  );
  // kid selection: an unlisted kid is its own failure (the server
  // re-fetches the JWKS once on this code, for rotations), and a
  // header without a kid is refused outright.
  assert.throws(
    () =>
      verifyCgToken(
        signJwt(cgPayload(), PRIVATE_PEM, {
          alg: 'RS256',
          typ: 'JWT',
          kid: 'some-future-key',
        }),
        JWKS,
        GAME_ID
      ),
    (err: unknown) => err instanceof CgVerifyError && err.code === 'unknown-kid'
  );
  assert.throws(
    () =>
      verifyCgToken(
        signJwt(cgPayload(), PRIVATE_PEM, { alg: 'RS256', typ: 'JWT' }),
        JWKS,
        GAME_ID
      ),
    (err: unknown) => err instanceof CgVerifyError && err.code === 'missing-kid'
  );
});

// ── account_links store rules ───────────────────────────────────

test('account_links are unique both ways and display refreshes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-links-test-'));
  const db = new RankingDb(path.join(tmp, 'links.db'));
  const link = {
    cgUserId: 'cg-1',
    handle: 'SomeHandle',
    cgUsername: 'CgName',
    cgAvatarUrl: 'https://img.example/a.png',
    linkedAt: new Date().toISOString(),
  };
  db.createLink(link);
  assert.equal(db.getLinkByCgUser('cg-1')?.handle, 'SomeHandle');
  assert.equal(db.getLinkByHandle('somehandle')?.cgUserId, 'cg-1');
  assert.equal(db.getLinkByCgUser('nobody'), null);
  assert.throws(() =>
    db.createLink({ ...link, handle: 'OtherHandle' })
  );
  assert.throws(() =>
    db.createLink({ ...link, cgUserId: 'cg-2' })
  );
  db.updateLinkDisplay('cg-1', 'NewName', 'https://img.example/b.png');
  assert.equal(db.getLinkByCgUser('cg-1')?.cgUsername, 'NewName');
  assert.equal(db.getLinkByCgUser('cg-1')?.cgAvatarUrl, 'https://img.example/b.png');
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// ── Server harness (the passwords.test.ts pattern) ─────────────

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const PORT = 3231;
const BASE = `http://127.0.0.1:${PORT}`;

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  log: () => string;
}

async function bootServer(
  port: number,
  extraEnv: Record<string, string> = {}
): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-cga-test-'));
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'production',
    KNOB_MAIL_CAPTURE_FILE: path.join(tmp, 'mail-capture.jsonl'),
    ...extraEnv,
  };
  delete env.KNOB_ADMIN_TOKEN;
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
  return { proc, tmp, log: () => serverLog };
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
  opts: { base?: string; headers?: Record<string, string> } = {}
): Promise<{ status: number; body: Record<string, any>; headers: Headers }> {
  const res = await fetch(`${opts.base ?? BASE}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(opts.headers ?? {}) },
    body: JSON.stringify(body),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, any>,
    headers: res.headers,
  };
}

function linkCall(
  payload: Record<string, unknown>,
  claimToken?: string,
  opts: { base?: string; headers?: Record<string, string>; key?: string } = {}
) {
  return post(
    '/api/profile/link-crazygames',
    {
      cgToken: signJwt(payload, opts.key),
      ...(claimToken ? { claimToken } : {}),
    },
    opts
  );
}

function ratedMatch(id: string, handle: string): RecordedMatch {
  return {
    id,
    roomCode: 'KNOB-42',
    mapName: 'Glacier Spire',
    mode: 'classic',
    ranked: true,
    rated: true,
    season: 'Season 1',
    playedAt: '2026-01-05T12:00:00.000Z',
    entries: [
      { handle, won: true, knockouts: 2, deaths: 0, mmrBefore: 1200, mmrAfter: 1232 },
      { handle: 'Opponent', won: false, knockouts: 1, deaths: 2, mmrBefore: 1200, mmrAfter: 1168 },
    ],
  };
}

// ── The link cases, against one spawned server ─────────────────

test('link endpoint: the full case matrix', async (t) => {
  // Pre-seed rated history for two handles before the server boots.
  const seedTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-cga-seed-'));
  const dbFile = path.join(seedTmp, 'rankings.db');
  const seedDb = new RankingDb(dbFile);
  seedDb.recordMatch(ratedMatch('seed-1', 'HistAlpha'));
  seedDb.recordMatch(ratedMatch('seed-2', 'HistBeta'));
  seedDb.close();

  const keyFile = path.join(seedTmp, 'cg-jwks.json');
  fs.writeFileSync(keyFile, JSON.stringify(JWKS));

  const server = await bootServer(PORT, {
    KNOB_DB_FILE: dbFile,
    KNOB_CG_GAME_ID: GAME_ID,
    KNOB_CG_JWKS_FILE: keyFile,
  });
  t.after(() => {
    stopServer(server);
    fs.rmSync(seedTmp, { recursive: true, force: true });
  });

  // Case: auto-create from the CG username.
  const alice = cgPayload({ userId: 'cg-alice', username: 'AliceW' });
  const created = await linkCall(alice);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.linked, 'created');
  assert.equal(created.body.handle, 'AliceW');
  assert.equal(typeof created.body.claimToken, 'string');
  assert.equal(created.body.profile.claimed, true);

  // The issued token works for profile writes; a wrong one doesn't.
  const writeOk = await post(
    '/api/profile',
    created.body.profile,
    { headers: { 'x-knob-token': created.body.claimToken } }
  );
  assert.equal(writeOk.status, 200);
  const writeBad = await post('/api/profile', created.body.profile, {
    headers: { 'x-knob-token': 'f'.repeat(48) },
  });
  assert.equal(writeBad.status, 403);

  // Case: already linked — the restore rotates every token.
  const restored = await linkCall(alice);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.linked, 'existing');
  assert.equal(restored.body.handle, 'AliceW');
  assert.notEqual(restored.body.claimToken, created.body.claimToken);
  const oldTokenWrite = await post('/api/profile', restored.body.profile, {
    headers: { 'x-knob-token': created.body.claimToken },
  });
  assert.equal(oldTokenWrite.status, 403, 'rotated-out token must fail');
  const newTokenWrite = await post('/api/profile', restored.body.profile, {
    headers: { 'x-knob-token': restored.body.claimToken },
  });
  assert.equal(newTokenWrite.status, 200);

  // Case: link an existing claimed handle by its claim token.
  const claim = await post('/api/profile/claim', {
    handle: 'LinkLarry',
    password: 'password123',
  });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  const larry = cgPayload({ userId: 'cg-larry', username: 'LarryCG' });
  const linkedExisting = await linkCall(larry, claim.body.claimToken);
  assert.equal(linkedExisting.status, 200, JSON.stringify(linkedExisting.body));
  assert.equal(linkedExisting.body.linked, 'existing-handle');
  assert.equal(linkedExisting.body.handle, 'LinkLarry');
  assert.equal(linkedExisting.body.claimToken, undefined);

  // Case: that handle is now bound — a different CG account
  // presenting its token is refused.
  const mallory = cgPayload({ userId: 'cg-mallory', username: 'Mallory' });
  const stolen = await linkCall(mallory, claim.body.claimToken);
  assert.equal(stolen.status, 409);
  assert.equal(stolen.body.code, 'handle-linked');

  // Case: a claim token that matches nothing is a plain refusal.
  const stale = await linkCall(
    cgPayload({ userId: 'cg-new', username: 'NewPerson' }),
    'e'.repeat(48)
  );
  assert.equal(stale.status, 400);
  assert.match(stale.body.error, /did not check out/);

  // Case: username collision — the bare name is claimed by someone
  // else, so auto-create suffixes instead of adopting.
  await post('/api/profile/claim', {
    handle: 'TakenName',
    password: 'password123',
  });
  const collision = await linkCall(
    cgPayload({ userId: 'cg-taken', username: 'TakenName' })
  );
  assert.equal(collision.status, 200, JSON.stringify(collision.body));
  assert.equal(collision.body.linked, 'created');
  assert.notEqual(collision.body.handle, 'TakenName');
  assert.ok(collision.body.handle.startsWith('TakenName'));

  // Case: a blocked-word username falls back to a generated name.
  const blockedWord = PROFANITY_WORDS.find(
    (w) =>
      /^[a-z]+$/.test(w) &&
      w.length >= 3 &&
      w.length <= 16 &&
      !validatePlayerName(w).ok
  );
  assert.ok(blockedWord, 'fixture needs a blocked word');
  const blocked = await linkCall(
    cgPayload({ userId: 'cg-blocked', username: blockedWord })
  );
  assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
  assert.notEqual(blocked.body.handle, blockedWord);
  assert.ok(validatePlayerName(blocked.body.handle).ok);

  // Case: an over-length CG username truncates to the name limit.
  const long = await linkCall(
    cgPayload({ userId: 'cg-long', username: 'LongUserNameXYZ12345' })
  );
  assert.equal(long.status, 200);
  assert.equal(long.body.handle, 'LongUserNameXYZ1');
  assert.equal(long.body.handle.length, 16);

  // Case: both-histories refusal, with a no-history control.
  const claimAlpha = await post('/api/profile/claim', {
    handle: 'HistAlpha',
    password: 'password123',
  });
  const claimBeta = await post('/api/profile/claim', {
    handle: 'HistBeta',
    password: 'password123',
  });
  const claimGamma = await post('/api/profile/claim', {
    handle: 'HistGamma',
    password: 'password123',
  });
  assert.equal(claimAlpha.status, 200, JSON.stringify(claimAlpha.body));
  const hist = cgPayload({ userId: 'cg-hist', username: 'HistPlayer' });
  const linkAlpha = await linkCall(hist, claimAlpha.body.claimToken);
  assert.equal(linkAlpha.status, 200, JSON.stringify(linkAlpha.body));
  assert.equal(linkAlpha.body.linked, 'existing-handle');
  assert.equal(linkAlpha.body.handle, 'HistAlpha');
  const bothHistories = await linkCall(hist, claimBeta.body.claimToken);
  assert.equal(bothHistories.status, 409);
  assert.equal(bothHistories.body.code, 'both-histories');
  assert.match(bothHistories.body.error, /never merged/);
  const control = await linkCall(hist, claimGamma.body.claimToken);
  assert.equal(control.status, 200, JSON.stringify(control.body));
  assert.equal(control.body.linked, 'existing');
  assert.equal(control.body.handle, 'HistAlpha');

  // Lobby creation decorates the host seat with the CG identity.
  const lobby = await post('/api/lobbies', {
    name: 'Link Room',
    host: 'LinkLarry',
    region: 'NA-East',
    mode: 'classic',
    mapId: 'glacier-spire',
    mapName: 'Glacier Spire',
    ranked: false,
    isPrivate: false,
    claimToken: claim.body.claimToken,
  });
  assert.equal(lobby.status, 200, JSON.stringify(lobby.body));
  const host = (lobby.body.players as Array<Record<string, any>>)[0];
  assert.equal(host.name, 'LinkLarry');
  assert.equal(host.cgUsername, 'LarryCG');
  assert.equal(host.cgAvatarUrl, 'https://img.example/avatar.png');

  // CORS: a CrazyGames origin is allowed; others get nothing.
  const corsCall = await linkCall(
    cgPayload({ userId: 'cg-cors', username: 'CorsCase' }),
    undefined,
    { headers: { Origin: 'https://games.crazygames.com' } }
  );
  assert.equal(corsCall.status, 200);
  assert.equal(
    corsCall.headers.get('access-control-allow-origin'),
    'https://games.crazygames.com'
  );
  const evil = await fetch(`${BASE}/api/profile/link-crazygames`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'https://evil.example.com',
    },
    body: JSON.stringify({ cgToken: 'x' }),
  });
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const preflight = await fetch(`${BASE}/api/profile/link-crazygames`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://www.crazygames.com',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get('access-control-allow-origin'),
    'https://www.crazygames.com'
  );

  // Verification failures are uniform — no oracle.
  const now = Math.floor(Date.now() / 1000);
  const failures = await Promise.all([
    linkCall(cgPayload({ userId: 'cg-f1', exp: now - 5 })),
    linkCall(cgPayload({ userId: 'cg-f2' }), undefined, { key: otherKey }),
    linkCall(cgPayload({ userId: 'cg-f3', gameId: 'other-game' })),
    post('/api/profile/link-crazygames', { cgToken: 'garbage' }),
  ]);
  for (const f of failures) {
    assert.equal(f.status, 401);
    assert.deepEqual(f.body, failures[0].body);
  }
});

// ── Rate limiting gets its own server (fresh limiters) ─────────

test('link endpoint: verification attempts are rate limited per IP', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-cga-rl-'));
  const keyFile = path.join(tmp, 'cg-jwks.json');
  fs.writeFileSync(keyFile, JSON.stringify(JWKS));
  const server = await bootServer(3232, {
    KNOB_CG_GAME_ID: GAME_ID,
    KNOB_CG_JWKS_FILE: keyFile,
  });
  t.after(() => {
    stopServer(server);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:3232';
  let lastStatus = 0;
  for (let i = 0; i < 21; i++) {
    const res = await post(
      '/api/profile/link-crazygames',
      { cgToken: 'garbage' },
      { base }
    );
    lastStatus = res.status;
    if (i < 20) assert.equal(res.status, 401, `attempt ${i + 1}`);
  }
  assert.equal(lastStatus, 429, 'the 21st attempt in the window is refused');
});

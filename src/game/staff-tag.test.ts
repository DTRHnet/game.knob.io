/**
 * The [KNOB] staff tag (F1 · The gate; design addendum A.1):
 * reserved server-side at pick and claim under every disguise,
 * excepted only for exact allowlisted claimed handles, and the
 * staff flag exists only on verified claimed profiles — guests
 * are never staff, and a look-alike name gets neither the tag
 * nor the glow.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import {
  CLAIMED_NAME_MESSAGE,
  containsStaffTag,
  isStaffHandle,
  nameRequiresClaim,
  STAFF_NAME_UNCLAIMED_MESSAGE,
  STAFF_TAG_MESSAGE,
  validatePlayerName,
} from './names';

const ALLOWLIST = ['[KNOB] God'];
const ZW = '\u200B';

test('tag matching is normalization-resistant', () => {
  for (const tagged of [
    '[KNOB] God',
    '[knob]god',
    '[Knob] Helper',
    '[ KNOB ] God',
    `[${ZW}KNOB] God`,
    '[ k n o b ]',
    'God [KNOB]',
    'xx[KNOB]xx',
  ]) {
    assert.equal(containsStaffTag(tagged), true, tagged);
  }
});

test('unbracketed knob and look-alikes are not the tag', () => {
  for (const clean of ['KnobFan', 'Sir Knob', 'knob', '[KN0B] God', 'KNOB']) {
    assert.equal(containsStaffTag(clean), false, clean);
  }
  assert.equal(validatePlayerName('KnobFan').ok, true);
  assert.equal(validatePlayerName('Sir Knob').ok, true);
});

test('allowlist is checked before the block, and matches exactly', () => {
  const staff = validatePlayerName('[KNOB] God', {
    staffAllowlist: ALLOWLIST,
  });
  assert.equal(staff.ok, true);

  // Same tag, different casing or a different name: refused.
  for (const refused of ['[knob] god', '[KNOB] god', '[KNOB] Zeus']) {
    const verdict = validatePlayerName(refused, {
      staffAllowlist: ALLOWLIST,
    });
    assert.equal(verdict.ok, false, refused);
    if (!verdict.ok) {
      assert.equal(verdict.reason, 'staff', refused);
      assert.equal(verdict.message, STAFF_TAG_MESSAGE, refused);
    }
  }
  // Without the allowlist even the staff handle itself is refused.
  assert.equal(validatePlayerName('[KNOB] God').ok, false);
});

test('staff requires a claimed profile — guests are never staff', () => {
  assert.equal(isStaffHandle('[KNOB] God', true, ALLOWLIST), true);
  assert.equal(isStaffHandle('[KNOB] God', false, ALLOWLIST), false);
  assert.equal(isStaffHandle('Nova', true, ALLOWLIST), false);
  assert.equal(isStaffHandle('[knob] god', true, ALLOWLIST), false);
});

test('tagged names require a claim; ordinary names do not', () => {
  // The pick sheet forces its claim toggle from this rule and
  // defers the allowlist decision to the server — the client
  // must never hard-block the tag itself (F1 staff fix).
  for (const tagged of [
    '[KNOB] God',
    '[knob] god',
    '[ KNOB ] Helper',
    `[${ZW}KNOB] Zeus`,
  ]) {
    assert.equal(nameRequiresClaim(tagged), true, tagged);
  }
  for (const clean of ['Nova', 'KnobFan', 'Sir Knob', '[KN0B] God', 'KNOB']) {
    assert.equal(nameRequiresClaim(clean), false, clean);
  }
});

// ── Server-level proof: the claim endpoint is the rule ──────────

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const PORT = 3207;
const BASE = `http://127.0.0.1:${PORT}`;

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  log: () => string;
}

async function bootServer(): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-staff-test-'));
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(PORT),
    NODE_ENV: 'production',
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
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${BASE}/api/health`);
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

async function claim(
  handle: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE}/api/profile/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle, password: 'test-password-1' }),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

test('server: tag claims refused except the exact allowlisted handle', async () => {
  const server = await bootServer();
  try {
    // Non-allowlisted tag: refused with the plain-words reason.
    const zeus = await claim('[KNOB] Zeus');
    assert.equal(zeus.status, 403);
    assert.equal(zeus.body.error, STAFF_TAG_MESSAGE);

    // Case variant of the staff handle is not the allowlist entry.
    const lower = await claim('[knob] god');
    assert.equal(lower.status, 403);
    assert.equal(lower.body.error, STAFF_TAG_MESSAGE);

    // Zero-width disguise cleans to a non-allowlisted tag: refused.
    const zw = await claim(`[${ZW}KNOB] Zeus`);
    assert.equal(zw.status, 403);
    assert.equal(zw.body.error, STAFF_TAG_MESSAGE);

    // The allowlisted handle claims cleanly…
    const god = await claim('[KNOB] God');
    assert.equal(god.status, 200);
    assert.equal(typeof god.body.claimToken, 'string');

    // …and its profile carries the server-attested staff flag.
    const godProfile = (await (
      await fetch(`${BASE}/api/profile/${encodeURIComponent('[KNOB] God')}`)
    ).json()) as { handle: string; staff?: boolean };
    assert.equal(godProfile.handle, '[KNOB] God');
    assert.equal(godProfile.staff, true);

    // A claimed non-staff profile has no staff flag.
    const nova = await claim('Nova');
    assert.equal(nova.status, 200);
    const novaProfile = (await (
      await fetch(`${BASE}/api/profile/Nova`)
    ).json()) as { staff?: boolean };
    assert.ok(!novaProfile.staff);

    // An unclaimed (guest bucket) profile is never staff either.
    const guestProfile = (await (
      await fetch(`${BASE}/api/profile/Pax`)
    ).json()) as { staff?: boolean };
    assert.ok(!guestProfile.staff);

    // The profile-write path cannot smuggle a tag claim either:
    // POST /api/profile auto-claims on first write, but not this.
    const smuggle = await fetch(`${BASE}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: '[KNOB] Hera' }),
    });
    assert.equal(smuggle.status, 403);
    const smuggleBody = (await smuggle.json()) as { error?: string };
    assert.equal(smuggleBody.error, STAFF_TAG_MESSAGE);
    // And no secret was created by the attempt: a claim still
    // meets the tag refusal, not "already claimed".
    const hera = await claim('[KNOB] Hera');
    assert.equal(hera.status, 403);

    // A blocked-word claim is refused and creates nothing: the
    // same claim again is refused again, never "already claimed".
    const bad = await claim('Bad Shit');
    assert.equal(bad.status, 400);
    const badAgain = await claim('Bad Shit');
    assert.equal(badAgain.status, 400);
  } finally {
    stopServer(server);
  }
});


// ── The doors: an unclaimed staff name is refused everywhere ────

interface WsMsg {
  type: string;
  [key: string]: unknown;
}

function wsConnect(): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function wsWaitFor(
  ws: WebSocket,
  pred: (m: WsMsg) => boolean,
  timeoutMs = 10000
): Promise<WsMsg> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('timed out waiting for WS message')),
      timeoutMs
    );
    const onMsg = (raw: unknown) => {
      const msg = JSON.parse(String(raw)) as WsMsg;
      if (pred(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

async function createLobby(
  host: string,
  claimToken?: string
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${BASE}/api/lobbies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      host,
      name: `${host}'s Room`,
      ...(claimToken ? { claimToken } : {}),
    }),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

test('server: the staff name cannot be played unclaimed, and is staff once claimed', async () => {
  const server = await bootServer();
  const clients: WebSocket[] = [];
  try {
    // A room to join, hosted by an ordinary guest.
    const novaRoom = await createLobby('Nova');
    assert.equal(novaRoom.status, 200);
    const code = novaRoom.body.code as string;
    assert.ok(code);

    // 1 · Lobby join as the unclaimed staff name: refused.
    const joiner = await wsConnect();
    clients.push(joiner);
    joiner.send(
      JSON.stringify({ type: 'lobby:join', code, name: '[KNOB] God' })
    );
    const joinRefusal = await wsWaitFor(
      joiner,
      (m) => m.type === 'lobby:error'
    );
    assert.equal(joinRefusal.error, STAFF_NAME_UNCLAIMED_MESSAGE);

    // 2 · Queue join as the unclaimed staff name: refused.
    const queuer = await wsConnect();
    clients.push(queuer);
    queuer.send(
      JSON.stringify({ type: 'queue:join', name: '[KNOB] God', ranked: false })
    );
    const queueRefusal = await wsWaitFor(
      queuer,
      (m) => m.type === 'lobby:error'
    );
    assert.equal(queueRefusal.error, STAFF_NAME_UNCLAIMED_MESSAGE);

    // 3 · Lobby create as the unclaimed staff name: refused.
    const guestHost = await createLobby('[KNOB] God');
    assert.equal(guestHost.status, 403);
    assert.equal(guestHost.body.error, STAFF_NAME_UNCLAIMED_MESSAGE);

    // The remedy the refusals point at: claim the name.
    const god = await claim('[KNOB] God');
    assert.equal(god.status, 200);
    const token = god.body.claimToken as string;
    assert.ok(token);

    // 4 · Lobby create with the claim token: opens, host is staff.
    const staffHost = await createLobby('[KNOB] God', token);
    assert.equal(staffHost.status, 200);
    const players = staffHost.body.players as {
      name: string;
      claimed?: boolean;
      staff?: boolean;
    }[];
    assert.equal(players[0].name, '[KNOB] God');
    assert.equal(players[0].claimed, true);
    assert.equal(players[0].staff, true);

    // 5 · Lobby create without the token now meets the claimed
    // refusal instead — the name is taken, properly.
    const noToken = await createLobby('[KNOB] God');
    assert.equal(noToken.status, 400);
    assert.equal(noToken.body.error, CLAIMED_NAME_MESSAGE);

    // 6 · Lobby join with the token: the joined player carries
    // the staff flag into the room (and so into chat, whose
    // author flag is read from the room player).
    const staffJoiner = await wsConnect();
    clients.push(staffJoiner);
    staffJoiner.send(
      JSON.stringify({
        type: 'lobby:join',
        code,
        name: '[KNOB] God',
        claimToken: token,
      })
    );
    const state = await wsWaitFor(
      staffJoiner,
      (m) => m.type === 'lobby:state'
    );
    const room = state.room as {
      players: { name: string; claimed?: boolean; staff?: boolean }[];
    };
    const me = room.players.find((pl) => pl.name === '[KNOB] God');
    assert.ok(me);
    assert.equal(me.claimed, true);
    assert.equal(me.staff, true);

    // 7 · The flag follows the canonical claim under any
    // casing of the fetch — the claim is the identity, the
    // casing is just its first-seen display form.
    for (const variant of ['[knob] god', '[KNOB] GOD']) {
      const profile = (await (
        await fetch(`${BASE}/api/profile/${encodeURIComponent(variant)}`)
      ).json()) as { handle: string; staff?: boolean };
      assert.equal(profile.handle, '[KNOB] God', variant);
      assert.equal(profile.staff, true, variant);
    }
  } finally {
    for (const ws of clients) ws.close();
    stopServer(server);
  }
});

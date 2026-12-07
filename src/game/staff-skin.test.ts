/**
 * The staffSkin payload flag (F1c): present and true ONLY for the
 * allowlisted, claimed staff handle — on the claim response, the
 * profile read, the profile write and the lobby payload — and
 * false for claimed non-staff and guests alike. The stored colour
 * is Kev's to change; the flag (and therefore the skin) does not
 * move with it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const PORT = 3227;
const BASE = `http://127.0.0.1:${PORT}`;

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  log: () => string;
}

async function bootServer(): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-skin-test-'));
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

async function getProfile(handle: string): Promise<Record<string, unknown>> {
  const res = await fetch(
    `${BASE}/api/profile/${encodeURIComponent(handle)}`
  );
  return (await res.json()) as Record<string, unknown>;
}

test('server: staffSkin rides only with the allowlisted claimed handle', async () => {
  const server = await bootServer();
  try {
    // Claim the staff handle.
    const god = await claim('[KNOB] God');
    assert.equal(god.status, 200);
    const godToken = god.body.claimToken as string;
    assert.equal(typeof godToken, 'string');

    // The login response carries the profile — flag included.
    const godLoginRes = await fetch(`${BASE}/api/profile/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: '[KNOB] God',
        password: 'test-password-1',
      }),
    });
    assert.equal(godLoginRes.status, 200);
    const godLogin = (await godLoginRes.json()) as {
      profile: Record<string, unknown>;
    };
    assert.equal(godLogin.profile.staff, true);
    assert.equal(godLogin.profile.staffSkin, true);

    // Profile read: flag present and true.
    const godProfile = await getProfile('[KNOB] God');
    assert.equal(godProfile.staff, true);
    assert.equal(godProfile.staffSkin, true);

    // Change the stored colour: the write succeeds, the stored
    // colour really moves — and the flag does not.
    const write = await fetch(`${BASE}/api/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handle: '[KNOB] God',
        claimToken: godToken,
        loadout: {
          color: '#EC4899',
          skin: 'ring',
          trail: 'ribbon',
          impactFx: 'shockwave',
          deathFx: 'pixel',
          emote: 'BONK!',
        },
      }),
    });
    assert.equal(write.status, 200);
    const writeBody = (await write.json()) as Record<string, unknown>;
    assert.equal(writeBody.staffSkin, true);
    const godAfter = await getProfile('[KNOB] God');
    assert.equal(
      (godAfter.loadout as Record<string, unknown>).color,
      '#EC4899'
    );
    assert.equal(godAfter.staffSkin, true);

    // Lobby payload: the host player carries the flag.
    const lobbyRes = await fetch(`${BASE}/api/lobbies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: '[KNOB] God',
        name: "God's Room",
        claimToken: godToken,
      }),
    });
    assert.equal(lobbyRes.status, 200);
    const lobby = (await lobbyRes.json()) as {
      players: Array<Record<string, unknown>>;
    };
    assert.equal(lobby.players[0].staff, true);
    assert.equal(lobby.players[0].staffSkin, true);

    // A claimed non-staff handle: no flag anywhere.
    const nova = await claim('Nova');
    assert.equal(nova.status, 200);
    const novaProfile = await getProfile('Nova');
    assert.ok(!novaProfile.staff);
    assert.ok(!novaProfile.staffSkin);
    const novaLobbyRes = await fetch(`${BASE}/api/lobbies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: 'Nova',
        name: "Nova's Room",
        claimToken: nova.body.claimToken as string,
      }),
    });
    assert.equal(novaLobbyRes.status, 200);
    const novaLobby = (await novaLobbyRes.json()) as {
      players: Array<Record<string, unknown>>;
    };
    assert.ok(!novaLobby.players[0].staffSkin);

    // A guest bucket (never claimed): no flag.
    const guestProfile = await getProfile('Pax');
    assert.ok(!guestProfile.staff);
    assert.ok(!guestProfile.staffSkin);
  } finally {
    stopServer(server);
  }
});

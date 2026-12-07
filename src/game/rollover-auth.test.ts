/**
 * F4 — the rollover gate, unit and end-to-end:
 *
 * 1. adminAuthState: unconfigured / denied / ok, with the token
 *    only ever compared.
 * 2. Against the real server (spawned like ranking-integration):
 *    no KNOB_ADMIN_TOKEN in the environment -> the route is 404;
 *    with one -> missing/wrong headers are 403, the correct
 *    header runs a dry run that mutates nothing, then a real
 *    rollover that advances the season exactly once, and the
 *    leaderboard reports the new season's concrete end date.
 *
 * The token used here is a throwaway fixture string, never the
 * live service's.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { adminAuthState } from './rollover';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const FIXTURE_TOKEN = 'fixture-admin-token-not-the-live-one';

test('adminAuthState: unconfigured, denied, ok', () => {
  assert.equal(adminAuthState(undefined, null), 'unconfigured');
  assert.equal(adminAuthState(undefined, FIXTURE_TOKEN), 'unconfigured');
  assert.equal(adminAuthState(FIXTURE_TOKEN, null), 'denied');
  assert.equal(adminAuthState(FIXTURE_TOKEN, ''), 'denied');
  assert.equal(adminAuthState(FIXTURE_TOKEN, 'wrong-token'), 'denied');
  assert.equal(adminAuthState(FIXTURE_TOKEN, FIXTURE_TOKEN), 'ok');
});

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  base: string;
  log: () => string;
}

async function startServer(
  extraEnv: Record<string, string>
): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-f4-auth-'));
  const port = 21000 + Math.floor(Math.random() * 5000);
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'production',
    ...extraEnv,
  };
  delete env.KNOB_DB_FILE;
  if (!('KNOB_ADMIN_TOKEN' in extraEnv)) delete env.KNOB_ADMIN_TOKEN;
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
  return { proc, tmp, base, log: () => serverLog };
}

function stopServer(s: RunningServer): void {
  s.proc.kill('SIGKILL');
  s.proc.stdout?.destroy();
  s.proc.stderr?.destroy();
  fs.rmSync(s.tmp, { recursive: true, force: true });
}

function postRollover(
  base: string,
  token: string | null,
  body: unknown
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (token !== null) headers['x-knob-admin'] = token;
  return fetch(`${base}/api/admin/season/rollover`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

test('rollover route is 404 when no admin token is configured', async () => {
  const server = await startServer({});
  try {
    const res = await postRollover(server.base, FIXTURE_TOKEN, {
      nextSeason: 'Season 2',
    });
    assert.equal(res.status, 404);
  } finally {
    stopServer(server);
  }
});

test('with a token: 403s, a no-mutation dry run, one real rollover, then refusal', async () => {
  const server = await startServer({ KNOB_ADMIN_TOKEN: FIXTURE_TOKEN });
  try {
    // Missing and wrong headers are forbidden.
    assert.equal(
      (await postRollover(server.base, null, { nextSeason: 'Season 2' })).status,
      403
    );
    assert.equal(
      (await postRollover(server.base, 'wrong-token', { nextSeason: 'Season 2' })).status,
      403
    );

    // The leaderboard reports Season 1 with its concrete end date.
    const before = await (await fetch(`${server.base}/api/leaderboard`)).json();
    assert.equal(before.season, 'Season 1');
    assert.equal(before.seasonStartedAt, '2026-12-04T00:00:00.000Z');
    assert.equal(before.seasonEndsAt, '2027-03-31T23:59:59.999Z');

    // Dry run with the correct token: counts, no mutation.
    const dry = await postRollover(server.base, FIXTURE_TOKEN, {
      nextSeason: 'Season 2',
      dryRun: true,
    });
    assert.equal(dry.status, 200);
    const dryBody = await dry.json();
    assert.equal(dryBody.dryRun, true);
    assert.equal(dryBody.archived, 0);
    const stillBefore = await (await fetch(`${server.base}/api/leaderboard`)).json();
    assert.equal(stillBefore.season, 'Season 1');

    // A non-canonical target is a 400, not a guess.
    assert.equal(
      (await postRollover(server.base, FIXTURE_TOKEN, { nextSeason: 'S2' })).status,
      400
    );

    // The real rollover advances exactly once.
    const real = await postRollover(server.base, FIXTURE_TOKEN, {
      nextSeason: 'Season 2',
    });
    assert.equal(real.status, 200);
    const after = await (await fetch(`${server.base}/api/leaderboard`)).json();
    assert.equal(after.season, 'Season 2');
    assert.equal(after.seasonEndsAt, '2027-06-30T23:59:59.999Z');

    // The same transition again is refused.
    assert.equal(
      (await postRollover(server.base, FIXTURE_TOKEN, { nextSeason: 'Season 2' })).status,
      400
    );

    // The fixture token never appears in the server log.
    assert.equal(server.log().includes(FIXTURE_TOKEN), false);
  } finally {
    stopServer(server);
  }
});

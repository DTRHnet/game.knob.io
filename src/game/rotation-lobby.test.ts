/**
 * Phase Rot — end to end against the real server:
 *
 * 1. Lobby host choice is exact: rooms created through
 *    POST /api/lobbies keep precisely the map the host picked,
 *    including cross-pool picks (a casual map in a ranked room),
 *    before and after queue rotation state exists.
 * 2. The public queue rotates: repeated ranked formations deal
 *    across the ranked pool with no back-to-back repeat for the
 *    same players, and a non-Glacier arena shows up immediately
 *    (round 1 weighted toward Glacier still leaves round 2
 *    unable to repeat it). Casual formations deal across the
 *    casual pool plus the daily guest slot.
 * 3. None of that leaks into lobbies: a room created after the
 *    queue rounds still plays exactly the host-selected map.
 *
 * Harness mirrors p3-integration.test.ts: the real server boots
 * as a subprocess in a temp cwd (its store is cwd-relative), so
 * nothing here touches production state.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { BUILTIN_MAPS, getDailyChallengeMap } from './maps';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const PORT = 3227;
const BASE = `http://127.0.0.1:${PORT}`;

interface Msg {
  type: string;
  [key: string]: unknown;
}

class TestClient {
  ws: WebSocket;
  messages: Msg[] = [];
  private waiters: Array<{
    pred: (m: Msg) => boolean;
    resolve: (m: Msg) => void;
  }> = [];
  private ready: Promise<void>;

  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
    this.ws.on('error', () => {});
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as Msg;
      this.messages.push(msg);
      this.waiters = this.waiters.filter((w) => {
        if (w.pred(msg)) {
          w.resolve(msg);
          return false;
        }
        return true;
      });
    });
  }

  open(): Promise<void> {
    return this.ready;
  }

  send(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  waitFor(pred: (m: Msg) => boolean, timeoutMs = 15000): Promise<Msg> {
    const existing = this.messages.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('timed out waiting for message')),
        timeoutMs
      );
      this.waiters.push({
        pred,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  log: () => string;
}

async function bootServer(): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-rot-test-'));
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

async function claim(handle: string): Promise<string> {
  const res = await fetch(`${BASE}/api/profile/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle, password: 'test-password-1' }),
  });
  assert.equal(res.status, 200, `claim ${handle}`);
  const { claimToken } = (await res.json()) as { claimToken: string };
  assert.ok(claimToken);
  return claimToken;
}

interface RoomLike {
  code: string;
  mapId: string;
  mapName: string;
}

async function createLobbyRoom(
  host: string,
  claimToken: string,
  mapId: string,
  ranked: boolean
): Promise<RoomLike> {
  const mapName =
    BUILTIN_MAPS.find((m) => m.id === mapId)?.name ?? mapId;
  const res = await fetch(`${BASE}/api/lobbies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      host,
      name: `Rotation Lobby Proof ${mapId}`,
      mode: ranked ? 'classic' : 'arcade',
      mapId,
      mapName,
      ranked,
      isPrivate: false,
      claimToken,
    }),
  });
  assert.equal(res.status, 200, `create lobby on ${mapId}`);
  const room = (await res.json()) as RoomLike;
  assert.ok(room.code, 'room carries a code');
  return room;
}

/** One queue round for a pair of guests; returns the dealt room. */
async function queueRound(
  nameA: string,
  nameB: string,
  ranked: boolean
): Promise<RoomLike> {
  const a = new TestClient();
  const b = new TestClient();
  try {
    await Promise.all([a.open(), b.open()]);
    a.send({
      type: 'queue:join',
      ranked,
      name: nameA,
      sessionId: `sess-${nameA}`,
    });
    b.send({
      type: 'queue:join',
      ranked,
      name: nameB,
      sessionId: `sess-${nameB}`,
    });
    const matched = await a.waitFor((m) => m.type === 'queue:matched');
    const room = matched.room as RoomLike;
    assert.ok(room.mapId, 'matched room carries a mapId');
    return room;
  } finally {
    a.close();
    b.close();
  }
}

test(
  'lobby host choice is exact and queue rotation never leaks into it',
  { timeout: 300000 },
  async () => {
    const server = await bootServer();
    try {
      const hostToken = await claim('RotHost');

      // Host choice before any queue state exists — including a
      // cross-pool pick (casual map, ranked room): exact means
      // exact, the rotation never second-guesses a host.
      for (const [mapId, ranked] of [
        ['pendulum-forge', true],
        ['prism-relay', true],
        ['acid-caldera', false],
      ] as Array<[string, boolean]>) {
        const room = await createLobbyRoom('RotHost', hostToken, mapId, ranked);
        assert.equal(room.mapId, mapId, `host pick ${mapId} preserved`);
      }

      // Ranked queue rounds: same two guests, fresh connections,
      // same browser sessions — rotation state follows the pair.
      const rankedIds = BUILTIN_MAPS.filter((m) => m.pool === 'ranked').map(
        (m) => m.id
      );
      const rankedNames = new Map(BUILTIN_MAPS.map((m) => [m.id, m.name]));
      const dealt: string[] = [];
      for (let round = 0; round < 6; round++) {
        const room = await queueRound('RotA', 'RotB', true);
        assert.ok(
          rankedIds.includes(room.mapId),
          `ranked round ${round} dealt ${room.mapId} (a ranked map)`
        );
        assert.equal(
          room.mapName,
          rankedNames.get(room.mapId),
          'the recorded map name is the dealt map\u2019s real name'
        );
        if (dealt.length > 0) {
          assert.notEqual(
            room.mapId,
            dealt[dealt.length - 1],
            `ranked round ${round} repeated ${room.mapId} back-to-back`
          );
        }
        dealt.push(room.mapId);
      }
      assert.ok(
        dealt.some((id) => id !== 'glacier-spire'),
        `ranked rotation dealt a non-Glacier arena within 6 rounds: ${dealt.join(', ')}`
      );

      // Casual queue rounds: pool is the casual maps + daily slot.
      const casualIds = new Set([
        ...BUILTIN_MAPS.filter((m) => m.pool === 'casual').map((m) => m.id),
        getDailyChallengeMap().id,
      ]);
      const dealtCasual: string[] = [];
      for (let round = 0; round < 3; round++) {
        const room = await queueRound('RotC', 'RotD', false);
        assert.ok(
          casualIds.has(room.mapId),
          `casual round ${round} dealt ${room.mapId} (a casual/daily map)`
        );
        if (dealtCasual.length > 0) {
          assert.notEqual(
            room.mapId,
            dealtCasual[dealtCasual.length - 1],
            `casual round ${round} repeated ${room.mapId} back-to-back`
          );
        }
        dealtCasual.push(room.mapId);
      }

      // After all that queue state, a host pick is still exact.
      const after = await createLobbyRoom(
        'RotHost',
        hostToken,
        'pendulum-forge',
        true
      );
      assert.equal(
        after.mapId,
        'pendulum-forge',
        'host choice unaffected by queue rotation state'
      );
    } finally {
      stopServer(server);
    }
  }
);

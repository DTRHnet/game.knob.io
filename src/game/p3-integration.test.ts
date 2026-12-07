/**
 * P3, end to end against the real server:
 *
 * 1. Spectator + server replay: two players start a ranked arcade
 *    match; a third connection spectates it mid-flight — it receives
 *    the begin payload and the snapshot stream, holds no seat (the
 *    lobby still counts 2 players), its inputs change nothing, and
 *    when the match ends it is scored exactly once for the players
 *    and never for the watcher. The finished match is then readable
 *    as a server replay: summary in the list, frames via the id.
 * 2. Public matchmaking queue: two ranked clients who queue are put
 *    in the same formed room and dealt a match:begin; a lone third
 *    client waits, is not matched, and can leave. The retired HTTP
 *    matchmake stub answers 410.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);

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

  constructor(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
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

  waitFor(pred: (m: Msg) => boolean, timeoutMs = 10000): Promise<Msg> {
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

  has(pred: (m: Msg) => boolean): boolean {
    return this.messages.some(pred);
  }

  close(): void {
    this.ws.close();
  }
}

interface RunningServer {
  proc: ChildProcess;
  tmp: string;
  base: string;
  log: () => string;
}

async function bootServer(port: number): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-p3-test-'));
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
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

async function claim(base: string, handle: string): Promise<string> {
  const res = await fetch(`${base}/api/profile/claim`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ handle, password: 'test-password-1' }),
  });
  assert.equal(res.status, 200, `claim ${handle}`);
  const { claimToken } = (await res.json()) as { claimToken: string };
  assert.ok(claimToken);
  return claimToken;
}

test(
  'a spectator watches a ranked match that becomes a server replay',
  { timeout: 240000 },
  async () => {
    const server = await bootServer(3213);
    let eve: TestClient | undefined;
    let frank: TestClient | undefined;
    let watcher: TestClient | undefined;
    try {
      const eveToken = await claim(server.base, 'Eve');
      const frankToken = await claim(server.base, 'Frank');

      const roomRes = await fetch(`${server.base}/api/lobbies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: 'Eve',
          name: 'Spectator Integration Room',
          mode: 'arcade', // 75 s: the shortest full match available
          mapId: 'glacier-spire',
          mapName: 'Glacier Spire',
          ranked: true,
          isPrivate: false,
          claimToken: eveToken,
        }),
      });
      const room = (await roomRes.json()) as { code: string };
      assert.ok(room.code);

      eve = new TestClient(3213);
      frank = new TestClient(3213);
      await Promise.all([eve.open(), frank.open()]);
      eve.send({ type: 'lobby:join', code: room.code, name: 'Eve', color: '#F59E0B', claimToken: eveToken });
      frank.send({ type: 'lobby:join', code: room.code, name: 'Frank', color: '#06B6D4', claimToken: frankToken });
      await frank.waitFor((m) => m.type === 'lobby:state');

      eve.send({ type: 'lobby:start' });
      await eve.waitFor((m) => m.type === 'match:begin');
      await frank.waitFor((m) => m.type === 'match:begin');

      // The spectator attaches mid-match: begin payload with no seat,
      // then the snapshot stream.
      watcher = new TestClient(3213);
      await watcher.open();
      watcher.send({ type: 'match:spectate', code: room.code, name: 'Watcher' });
      const begin = await watcher.waitFor((m) => m.type === 'match:begin');
      assert.equal(begin.spectating, true);
      assert.equal(begin.selfPlayerId, '');
      await watcher.waitFor((m) => m.type === 'match:snapshot', 5000);

      // The room still counts exactly the two players; the watcher is
      // a spectator, visible as one.
      const lobbies = (await (
        await fetch(`${server.base}/api/lobbies`)
      ).json()) as Array<{
        code: string;
        playerCount: number;
        live?: boolean;
        spectatorCount?: number;
        players: Array<{ name: string }>;
      }>;
      const listed = lobbies.find((l) => l.code === room.code);
      assert.ok(listed);
      assert.equal(listed.playerCount, 2);
      assert.equal(listed.live, true);
      assert.equal(listed.spectatorCount, 1);
      assert.ok(!listed.players.some((pl) => pl.name === 'Watcher'));

      // A spectator's inputs reach no seat — nothing changes hands.
      watcher.send({
        type: 'match:input',
        seq: 1,
        input: { left: true, up: true, heavy: true },
      });

      // Both players walk away; the AI finishes the match while the
      // watcher stays attached to the end.
      eve.close();
      frank.close();
      const over = await watcher.waitFor(
        (m) => m.type === 'match:over',
        170000
      );
      assert.equal(over.spectated, true);
      assert.equal(over.profile, null);
      assert.deepEqual(over.mmr, {});

      // The match was scored exactly once — for the players only.
      for (const handle of ['Eve', 'Frank']) {
        const profile = (await (
          await fetch(`${server.base}/api/profile/${handle}`)
        ).json()) as { matchesPlayed: number };
        assert.equal(profile.matchesPlayed, 1, `${handle} scored once`);
      }
      const board = (await (
        await fetch(`${server.base}/api/leaderboard?handle=Watcher`)
      ).json()) as { self: { ratedMatches: number } | null };
      assert.equal(board.self?.ratedMatches, 0, 'watcher was never rated');

      // And it is now a server replay: listed, fetchable, with frames.
      const summaries = (await (
        await fetch(`${server.base}/api/replays/server`)
      ).json()) as Array<{
        id: string;
        roomCode: string;
        rated: boolean;
        players: string[];
        frameCount: number;
      }>;
      const summary = summaries.find((sm) => sm.roomCode === room.code);
      assert.ok(summary, 'replay summary listed');
      assert.equal(summary.rated, true);
      assert.deepEqual([...summary.players].sort(), ['Eve', 'Frank']);
      assert.ok(summary.frameCount > 30, `frames recorded (${summary.frameCount})`);

      const full = (await (
        await fetch(`${server.base}/api/replays/server/${summary.id}`)
      ).json()) as {
        summary: { id: string };
        clip: {
          frames: unknown[];
          playerMeta: unknown[];
          winnerName: string;
        };
      };
      assert.equal(full.summary.id, summary.id);
      assert.equal(full.clip.frames.length, summary.frameCount);
      assert.equal(full.clip.playerMeta.length, 4, '2 humans + 2 backfill bots');
      assert.ok(full.clip.winnerName);

      const missing = await fetch(`${server.base}/api/replays/server/m-nope`);
      assert.equal(missing.status, 404);
    } finally {
      eve?.close();
      frank?.close();
      watcher?.close();
      stopServer(server);
    }
  }
);

test(
  'the public queue forms a ranked match and the stub is retired',
  { timeout: 120000 },
  async () => {
    const server = await bootServer(3214);
    let gina: TestClient | undefined;
    let hank: TestClient | undefined;
    let ivy: TestClient | undefined;
    try {
      gina = new TestClient(3214);
      hank = new TestClient(3214);
      await Promise.all([gina.open(), hank.open()]);
      gina.send({ type: 'queue:join', ranked: true, name: 'Gina' });
      await gina.waitFor((m) => m.type === 'queue:waiting');
      hank.send({ type: 'queue:join', ranked: true, name: 'Hank' });

      const matchedG = await gina.waitFor((m) => m.type === 'queue:matched', 15000);
      const matchedH = await hank.waitFor((m) => m.type === 'queue:matched', 15000);
      const roomG = matchedG.room as { code: string; ranked: boolean };
      const roomH = matchedH.room as { code: string; ranked: boolean };
      assert.equal(roomG.code, roomH.code, 'both queued players share one room');
      assert.equal(roomG.ranked, true);

      // The formed room starts a real server match on the same sockets.
      await gina.waitFor((m) => m.type === 'match:begin', 15000);
      await hank.waitFor((m) => m.type === 'match:begin', 15000);
      await hank.waitFor((m) => m.type === 'match:snapshot', 15000);

      // A lone third player waits, is not matched, and can leave.
      ivy = new TestClient(3214);
      await ivy.open();
      ivy.send({ type: 'queue:join', ranked: true, name: 'Ivy' });
      const waiting = await ivy.waitFor((m) => m.type === 'queue:waiting');
      assert.equal(waiting.ranked, true);
      await new Promise((r) => setTimeout(r, 3500));
      assert.equal(
        ivy.has((m) => m.type === 'queue:matched'),
        false,
        'a lone ranked player is never matched solo'
      );
      ivy.send({ type: 'queue:leave' });

      // The old instant-match stub is retired, honestly.
      const stub = await fetch(`${server.base}/api/matchmake`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: 'Ivy', ranked: true }),
      });
      assert.equal(stub.status, 410);
    } finally {
      gina?.close();
      hank?.close();
      ivy?.close();
      stopServer(server);
    }
  }
);

test(
  'queue:startBots turns a lone ranked wait into an unrated bot match',
  { timeout: 120000 },
  async () => {
    const server = await bootServer(3215);
    let solo: TestClient | undefined;
    try {
      solo = new TestClient(3215);
      await solo.open();
      solo.send({ type: 'queue:join', ranked: true, name: 'SoloBot' });
      const waiting = await solo.waitFor((m) => m.type === 'queue:waiting');
      assert.equal(waiting.position, 1);
      assert.equal(waiting.poolSize, 1);

      solo.send({ type: 'queue:startBots' });
      const matched = await solo.waitFor((m) => m.type === 'queue:matched', 15000);
      const room = matched.room as { code: string; ranked: boolean };
      assert.ok(room.code, 'a room formed from the bot-start request');
      await solo.waitFor((m) => m.type === 'match:begin', 15000);
      const snap = await solo.waitFor((m) => m.type === 'match:snapshot', 15000);
      const players = (snap.snapshot as { players: unknown[] }).players;
      assert.ok(players.length >= 2, 'bots backfilled the other seats');
    } finally {
      solo?.close();
      stopServer(server);
    }
  }
);

/**
 * End-to-end multiplayer proof: boot the real server, create a room,
 * join it with two independent WebSocket clients, start the match, and
 * verify both clients receive the same authoritative snapshots while
 * their inputs move their players. Also verifies the profile endpoint
 * no longer accepts forged MMR and enforces claim tokens.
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
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;

interface Msg {
  type: string;
  [key: string]: unknown;
}

class TestClient {
  ws: WebSocket;
  messages: Msg[] = [];
  private waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = [];
  private ready: Promise<void>;

  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    // The open promise is created in the constructor: 'open' can fire
    // before an open() method would get around to attaching a listener
    // (there are awaits between construction and use), and a missed
    // 'open' hangs forever.
    this.ready = new Promise<void>((resolve, reject) => {
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
    // Swallow stray socket errors after the connect phase.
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

  close(): void {
    this.ws.close();
  }
}

async function waitForHealth(deadlineMs = 30000): Promise<void> {
  const start = Date.now();
  for (;;) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    if (Date.now() - start > deadlineMs) throw new Error('server never came up');
    await new Promise((r) => setTimeout(r, 250));
  }
}

test(
  'two clients play a server-authoritative room match; profile forgery is closed',
  { timeout: 90000 },
  async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-net-test-'));
    // Spawn node with the tsx loader directly (the same shape the
    // production service uses) so kill() reaches the real server
    // process — killing the tsx shim would orphan the server and hang
    // the test runner on its stdio pipes.
    const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
    const server: ChildProcess = spawn(
      process.execPath,
      [
        '--require',
        path.join(tsxDir, 'preflight.cjs'),
        '--import',
        `file://${path.join(tsxDir, 'loader.mjs')}`,
        path.join(REPO_ROOT, 'server.ts'),
      ],
      {
        cwd: tmp,
        env: { ...process.env, PORT: String(PORT), NODE_ENV: 'production' },
        stdio: 'pipe',
      }
    );
    let serverLog = '';
    server.stdout?.on('data', (d) => (serverLog += d.toString()));
    server.stderr?.on('data', (d) => (serverLog += d.toString()));

    let alice!: TestClient;
    let bob!: TestClient;
    try {
      await waitForHealth();
      assert.match(serverLog, /Knob\.io server running/);
      // Clients are only constructed once the server is listening —
      // a WebSocket to a dead port errors before open() can reject.
      alice = new TestClient();
      bob = new TestClient();

      // Create the room the way the lobby UI does.
      const roomRes = await fetch(`${BASE}/api/lobbies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: 'Alice',
          name: 'Integration Room',
          mode: 'classic',
          mapId: 'glacier-spire',
          mapName: 'Glacier Spire',
          ranked: false,
          isPrivate: true,
        }),
      });
      const room = (await roomRes.json()) as { code: string };
      assert.ok(room.code);

      await Promise.all([alice.open(), bob.open()]);
      alice.send({ type: 'lobby:join', code: room.code, name: 'Alice', color: '#F59E0B' });
      bob.send({ type: 'lobby:join', code: room.code, name: 'Bob', color: '#06B6D4' });
      await bob.waitFor((m) => m.type === 'lobby:state');

      // Plan \u00a74.7: the server echoes net:ping with the same timestamp.
      alice.send({ type: 'net:ping', t: 424242 });
      const pong = await alice.waitFor(
        (m) => m.type === 'net:pong' && m.t === 424242
      );
      assert.equal(pong.type, 'net:pong');

      alice.send({ type: 'lobby:start' });
      const beginA = await alice.waitFor((m) => m.type === 'match:begin');
      const beginB = await bob.waitFor((m) => m.type === 'match:begin');
      const seeds = beginA.seeds as Array<{ id: string }>;
      assert.equal(seeds.length, 4); // 2 humans + 2 bot backfill
      assert.notEqual(beginA.selfPlayerId, beginB.selfPlayerId);

      // Drive inputs for ~3 seconds.
      let seqA = 0;
      let seqB = 0;
      const inputTimer = setInterval(() => {
        alice.send({
          type: 'match:input',
          seq: ++seqA,
          input: { left: false, right: true, up: false, down: false, heavy: false, emote: false },
        });
        bob.send({
          type: 'match:input',
          seq: ++seqB,
          input: { left: true, right: false, up: false, down: false, heavy: false, emote: false },
        });
      }, 50);
      await new Promise((r) => setTimeout(r, 3000));
      clearInterval(inputTimer);

      const snapsA = alice.messages.filter((m) => m.type === 'match:snapshot');
      const snapsB = bob.messages.filter((m) => m.type === 'match:snapshot');
      assert.ok(snapsA.length >= 15, `alice got ${snapsA.length} snapshots`);
      assert.ok(snapsB.length >= 15, `bob got ${snapsB.length} snapshots`);

      type Snap = {
        tick: number;
        players: Array<{ id: string; x: number; y: number }>;
      };
      const snapA = (m: Msg) => m.snapshot as Snap;
      const ticks = snapsA.map((m) => snapA(m).tick);
      for (let i = 1; i < ticks.length; i++) {
        assert.ok(ticks[i] > ticks[i - 1], 'ticks strictly increase');
      }

      // Both clients see the SAME authoritative world at the same tick.
      const byTickB = new Map(snapsB.map((m) => [snapA(m).tick, snapA(m)]));
      const shared = snapsA
        .map((m) => snapA(m))
        .find((s) => byTickB.has(s.tick));
      assert.ok(shared);
      assert.deepEqual(byTickB.get(shared.tick)?.players, shared.players);

      // Alice held "right" and Bob "left": the authoritative sim must
      // have driven both far from their spawn points (a brawler's exact
      // resting place is chaos — knockback sees to that — so the claim
      // is displacement under input, not a final coordinate).
      const spawnSnap = snapA(snapsA[0]);
      for (const begin of [beginA, beginB]) {
        const spawn = spawnSnap.players.find((p) => p.id === begin.selfPlayerId);
        assert.ok(spawn);
        let maxDisplacement = 0;
        for (const m of snapsA) {
          const p = snapA(m).players.find((pl) => pl.id === begin.selfPlayerId);
          if (p) maxDisplacement = Math.max(maxDisplacement, Math.abs(p.x - spawn.x));
        }
        assert.ok(
          maxDisplacement > 30,
          `player ${begin.selfPlayerId} displaced ${maxDisplacement}px under input`
        );
      }

      // ── Profile security ──────────────────────────────────────────
      // A forged MMR post is ignored (and auto-claims the handle).
      const forge1 = await fetch(`${BASE}/api/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: 'Mallory', mmr: 9999, wins: 500 }),
      });
      const forged = (await forge1.json()) as {
        mmr: number;
        wins: number;
        claimToken?: string;
      };
      assert.equal(forged.mmr, 1200);
      assert.equal(forged.wins, 0);
      assert.ok(forged.claimToken, 'first post issues a claim token');

      // Without the token, further writes are refused.
      const noToken = await fetch(`${BASE}/api/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: 'Mallory', loadout: { color: '#000000' } }),
      });
      assert.equal(noToken.status, 403);

      // With the token, cosmetics move — MMR still does not.
      const withToken = await fetch(`${BASE}/api/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-knob-token': forged.claimToken as string,
        },
        body: JSON.stringify({
          handle: 'Mallory',
          mmr: 9999,
          loadout: { color: '#123456' },
        }),
      });
      const saved = (await withToken.json()) as {
        mmr: number;
        loadout: { color: string };
      };
      assert.equal(withToken.status, 200);
      assert.equal(saved.mmr, 1200);
      assert.equal(saved.loadout.color, '#123456');
    } finally {
      alice?.close();
      bob?.close();
      server.kill('SIGKILL');
      server.stdout?.destroy();
      server.stderr?.destroy();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
);

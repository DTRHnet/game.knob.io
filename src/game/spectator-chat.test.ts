/**
 * Spectator chat + spectator instrumentation (2026-12-05 chunk),
 * end to end against the real server:
 *
 * (a) Lobby phase: a spectator's chat is broadcast to both players and
 *     back to the spectator, flagged spectator:true — and the
 *     spectator still holds no seat (playerCount stays 2, never in
 *     room.players).
 * (b) Mid-match: a spectator who attaches while a match is live can
 *     chat and both players receive it.
 * (c) The other direction: a player's chat reaches the spectator.
 * (d) Moderation parity: a blocked word in spectator chat is masked
 *     and marked (moderated) exactly like player chat, and an empty
 *     spectator message is dropped (no new chat entry).
 * (e) Instrumentation: /api/health counts spectator joins and
 *     spectator chat sends server-side (the measurement this chunk
 *     exists to add — P3 logged neither).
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

interface ChatEntry {
  id: string;
  sender: string;
  text: string;
  spectator?: boolean;
}
interface Msg {
  type: string;
  room?: { code: string; chat: ChatEntry[]; players: Array<{ name: string }>; playerCount: number };
  [key: string]: unknown;
}

class TestClient {
  ws: WebSocket;
  messages: Msg[] = [];
  private waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = [];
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
        if (w.pred(msg)) { w.resolve(msg); return false; }
        return true;
      });
    });
  }
  open(): Promise<void> { return this.ready; }
  send(payload: unknown): void { this.ws.send(JSON.stringify(payload)); }
  waitFor(pred: (m: Msg) => boolean, timeoutMs = 10000): Promise<Msg> {
    const existing = this.messages.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for message')), timeoutMs);
      this.waiters.push({ pred, resolve: (m) => { clearTimeout(timer); resolve(m); } });
    });
  }
  /** Wait for a lobby:state whose chat contains an entry matching pred. */
  waitForChat(pred: (c: ChatEntry) => boolean, timeoutMs = 10000): Promise<Msg> {
    return this.waitFor(
      (m) => m.type === 'lobby:state' && !!m.room && m.room.chat.some(pred),
      timeoutMs
    );
  }
  close(): void { this.ws.close(); }
}

interface RunningServer { proc: ChildProcess; tmp: string; base: string; }

async function bootServer(port: number): Promise<RunningServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-specchat-test-'));
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = { ...process.env, PORT: String(port), NODE_ENV: 'production' };
  delete env.KNOB_ADMIN_TOKEN;
  delete env.KNOB_DB_FILE;
  const proc = spawn(
    process.execPath,
    ['--require', path.join(tsxDir, 'preflight.cjs'), '--import', `file://${path.join(tsxDir, 'loader.mjs')}`, path.join(REPO_ROOT, 'server.ts')],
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
    } catch { /* not up yet */ }
    if (Date.now() - start > 90000) {
      proc.kill('SIGKILL');
      throw new Error(`server never came up:\n${serverLog}`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return { proc, tmp, base };
}

function stopServer(s: RunningServer): void {
  s.proc.kill('SIGKILL');
  s.proc.stdout?.destroy();
  s.proc.stderr?.destroy();
  fs.rmSync(s.tmp, { recursive: true, force: true });
}

async function health(base: string): Promise<{ spectatorJoins: number; spectatorChatSends: number }> {
  return (await (await fetch(`${base}/api/health`)).json()) as {
    spectatorJoins: number;
    spectatorChatSends: number;
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('spectators can send room chat, and joins/sends are counted', { timeout: 120000 }, async () => {
  const server = await bootServer(3215);
  let ann: TestClient | undefined;
  let ben: TestClient | undefined;
  let watcher: TestClient | undefined;
  try {
    const before = await health(server.base);
    assert.equal(before.spectatorJoins, 0);
    assert.equal(before.spectatorChatSends, 0);

    const roomRes = await fetch(`${server.base}/api/lobbies`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: 'Ann', name: 'Spectator Chat Room', mode: 'classic',
        mapId: 'glacier-spire', mapName: 'Glacier Spire', ranked: false, isPrivate: false,
      }),
    });
    const room = (await roomRes.json()) as { code: string };
    assert.ok(room.code);

    ann = new TestClient(3215);
    ben = new TestClient(3215);
    await Promise.all([ann.open(), ben.open()]);
    ann.send({ type: 'lobby:join', code: room.code, name: 'Ann', color: '#F59E0B' });
    ben.send({ type: 'lobby:join', code: room.code, name: 'Ben', color: '#06B6D4' });
    await ben.waitFor((m) => m.type === 'lobby:state');

    watcher = new TestClient(3215);
    await watcher.open();
    watcher.send({ type: 'match:spectate', code: room.code, name: 'Watcher' });
    await watcher.waitFor((m) => m.type === 'lobby:state');

    // (e) the join was counted server-side.
    const afterJoin = await health(server.base);
    assert.equal(afterJoin.spectatorJoins, before.spectatorJoins + 1, 'spectator join counted');

    // (a) lobby-phase spectator chat reaches both players and the
    // spectator, flagged as a spectator's, and the spectator holds
    // no seat.
    watcher.send({ type: 'lobby:chat', text: 'glhf from the stands' });
    const isSpecMsg = (c: ChatEntry) => c.text === 'glhf from the stands';
    const [atAnn, atBen, atWatcher] = await Promise.all([
      ann.waitForChat(isSpecMsg), ben.waitForChat(isSpecMsg), watcher.waitForChat(isSpecMsg),
    ]);
    for (const state of [atAnn, atBen, atWatcher]) {
      const entry = state.room!.chat.find(isSpecMsg)!;
      assert.equal(entry.sender, 'Watcher');
      assert.equal(entry.spectator, true, 'spectator chat is flagged');
      assert.equal(state.room!.playerCount, 2, 'spectator is not a player');
      assert.ok(!state.room!.players.some((p) => p.name === 'Watcher'), 'spectator holds no seat');
    }

    // (c) player chat reaches the spectator, unflagged.
    ann.send({ type: 'lobby:chat', text: 'thanks watcher' });
    const atWatcher2 = await watcher.waitForChat((c) => c.text === 'thanks watcher');
    assert.equal(atWatcher2.room!.chat.find((c) => c.text === 'thanks watcher')!.spectator, false);

    // (d) moderation parity + empty drop.
    watcher.send({ type: 'lobby:chat', text: 'you badword' });
    const modded = await ann.waitForChat((c) => c.sender === 'Watcher' && c.text.includes('(moderated)'));
    assert.ok(modded.room!.chat.some((c) => c.text === 'you *** (moderated)'), 'blocked word masked');
    const chatLen = modded.room!.chat.length;
    watcher.send({ type: 'lobby:chat', text: '   ' });
    await sleep(600);
    const lobbies = (await (await fetch(`${server.base}/api/lobbies`)).json()) as Array<{ code: string; chat: ChatEntry[] }>;
    assert.equal(lobbies.find((l) => l.code === room.code)!.chat.length, chatLen, 'empty chat dropped');

    // (b) mid-match: start the match, then the still-attached
    // spectator chats and both players receive it.
    ann.send({ type: 'lobby:start' });
    await ann.waitFor((m) => m.type === 'match:begin');
    await watcher.waitFor((m) => m.type === 'match:begin');
    watcher.send({ type: 'lobby:chat', text: 'mid-match hello' });
    const midAtBen = await ben.waitForChat((c) => c.text === 'mid-match hello');
    assert.equal(midAtBen.room!.chat.find((c) => c.text === 'mid-match hello')!.spectator, true);
    await ann.waitForChat((c) => c.text === 'mid-match hello');

    // (e) exactly the three successful spectator sends were counted
    // (lobby, moderated, mid-match — the empty one was dropped).
    const after = await health(server.base);
    assert.equal(after.spectatorChatSends, before.spectatorChatSends + 3, 'spectator chat sends counted');
  } finally {
    ann?.close();
    ben?.close();
    watcher?.close();
    stopServer(server);
  }
});

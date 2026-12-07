/**
 * Seat rebind (F1 · The gate; design §4.3 — the latent-bug fix):
 * a claimed seat rebinds ONLY with its claim token verified;
 * name-only rebind is gone for claimed profiles. Guests rebind
 * by name + their browser session. Legacy seats (created before
 * identity flags existed) keep the old name-only behaviour.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { BUILTIN_MAPS } from './maps';
import { RoomMatch } from './matchroom';
import { CLAIMED_NAME_MESSAGE } from './names';
import type { LobbyRoomSummary } from './types';

const MAP = BUILTIN_MAPS.find((m) => m.id === 'glacier-spire') ?? BUILTIN_MAPS[0];

function makeMatch(): RoomMatch {
  const room: LobbyRoomSummary = {
    code: 'KNOB-REBIND',
    name: 'Rebind Room',
    host: 'Nova',
    region: 'NA-East',
    skillRange: 'Open / Casual',
    mode: 'classic',
    mapId: MAP.id,
    mapName: MAP.name,
    advancedPhysics: false,
    ranked: false,
    playerCount: 3,
    maxPlayers: 4,
    isPrivate: true,
    players: [
      {
        id: 'seat-claimed',
        name: 'Nova',
        color: '#06B6D4',
        ready: true,
        claimed: true,
        sessionId: 'sess-nova',
      },
      {
        id: 'seat-guest',
        name: 'Pax',
        color: '#10B981',
        ready: true,
        claimed: false,
        sessionId: 'sess-pax',
      },
      {
        id: 'seat-legacy',
        name: 'Rex',
        color: '#F59E0B',
        ready: true,
      },
    ],
    chat: [],
  };
  // Nobody connected at construction: every seat is reclaimable.
  return new RoomMatch(room, MAP, new Set());
}

test('claimed seat: name-only and wrong-token rebinds fail', () => {
  const match = makeMatch();
  assert.equal(match.rebindSeat('Nova', 'conn-x'), null);
  assert.equal(match.rebindSeat('Nova', 'conn-x', {}), null);
  assert.equal(
    match.rebindSeat('Nova', 'conn-x', { tokenValid: false }),
    null
  );
  // The seat is still there for the rightful holder.
  const seat = match.rebindSeat('Nova', 'conn-x', { tokenValid: true });
  assert.ok(seat);
  assert.equal(seat.stateId, 'seat-claimed');
  assert.equal(seat.connId, 'conn-x');
  // A connected seat cannot be rebound out from under its player.
  assert.equal(
    match.rebindSeat('Nova', 'conn-y', { tokenValid: true }),
    null
  );
});

test('guest seat: rebind needs the same browser session', () => {
  const match = makeMatch();
  assert.equal(match.rebindSeat('Pax', 'conn-x'), null);
  assert.equal(match.rebindSeat('Pax', 'conn-x', { sessionId: 'nope' }), null);
  const seat = match.rebindSeat('Pax', 'conn-x', { sessionId: 'sess-pax' });
  assert.ok(seat);
  assert.equal(seat.stateId, 'seat-guest');
});

test('legacy seat: name-only rebind preserved (pre-F1 rooms)', () => {
  const match = makeMatch();
  const seat = match.rebindSeat('Rex', 'conn-x');
  assert.ok(seat);
  assert.equal(seat.stateId, 'seat-legacy');
});

test('seat display name is suffixed, identity name is not', () => {
  const room: LobbyRoomSummary = {
    code: 'KNOB-DUPES',
    name: 'Dupe Room',
    host: 'Pax',
    region: 'NA-East',
    skillRange: 'Open / Casual',
    mode: 'classic',
    mapId: MAP.id,
    mapName: MAP.name,
    advancedPhysics: false,
    ranked: false,
    playerCount: 2,
    maxPlayers: 4,
    isPrivate: true,
    players: [
      { id: 'seat-1', name: 'Pax', displayName: 'Pax', color: '#10B981', ready: true },
      { id: 'seat-2', name: 'Pax', displayName: 'Pax (2)', color: '#EC4899', ready: true },
    ],
    chat: [],
  };
  const match = new RoomMatch(room, MAP, new Set(['seat-1', 'seat-2']));
  // The sim (and every nameplate) sees the suffixed display name…
  const second = match.state.players.find((p) => p.id === 'seat-2');
  assert.ok(second);
  assert.equal(second.name, 'Pax (2)');
  // …while results — the record — key on the identity name.
  const seat2 = match.seats.find((s) => s.stateId === 'seat-2');
  assert.ok(seat2);
  assert.equal(seat2.name, 'Pax');
  assert.equal(seat2.displayName, 'Pax (2)');
});

// ── Server-level proof over the real WebSocket flow ─────────────

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const PORT = 3208;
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

  async waitForSilence(ms = 600): Promise<void> {
    await new Promise((r) => setTimeout(r, ms));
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-rebind-test-'));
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

async function createRoom(
  host: string,
  claimToken?: string
): Promise<string> {
  const res = await fetch(`${BASE}/api/lobbies`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      host,
      mode: 'classic',
      mapId: 'glacier-spire',
      mapName: 'Glacier Spire',
      ...(claimToken ? { claimToken } : {}),
    }),
  });
  assert.equal(res.status, 200);
  const room = (await res.json()) as { code: string };
  return room.code;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('server: claimed seat rebinds only with the claim token', async () => {
  const server = await bootServer();
  try {
    const claimRes = await fetch(`${BASE}/api/profile/claim`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle: 'RebindPro', password: 'test-password-1' }),
    });
    assert.equal(claimRes.status, 200);
    const { claimToken } = (await claimRes.json()) as { claimToken: string };
    assert.ok(claimToken);

    const code = await createRoom('RebindPro', claimToken);

    // The holder joins and starts the match.
    const holder = new TestClient();
    await holder.open();
    holder.send({
      type: 'lobby:join',
      code,
      name: 'RebindPro',
      color: '#06B6D4',
      claimToken,
      sessionId: 'sess-holder',
    });
    await holder.waitFor((m) => m.type === 'lobby:state');
    holder.send({ type: 'lobby:start' });
    const begin = await holder.waitFor((m) => m.type === 'match:begin');
    const seatId = begin.selfPlayerId as string;
    assert.ok(seatId);
    holder.close();
    await sleep(400);

    // A stranger with the name alone is refused the room outright.
    const stranger = new TestClient();
    await stranger.open();
    stranger.send({
      type: 'lobby:join',
      code,
      name: 'RebindPro',
      color: '#06B6D4',
      sessionId: 'sess-stranger',
    });
    const refusal = await stranger.waitFor((m) => m.type === 'lobby:error');
    assert.equal(refusal.error, CLAIMED_NAME_MESSAGE);
    await stranger.waitForSilence(400);
    assert.equal(
      stranger.messages.some((m) => m.type === 'match:begin'),
      false
    );
    stranger.close();

    // A wrong token is refused the same way.
    const wrong = new TestClient();
    await wrong.open();
    wrong.send({
      type: 'lobby:join',
      code,
      name: 'RebindPro',
      color: '#06B6D4',
      claimToken: 'deadbeef',
      sessionId: 'sess-wrong',
    });
    const wrongRefusal = await wrong.waitFor((m) => m.type === 'lobby:error');
    assert.equal(wrongRefusal.error, CLAIMED_NAME_MESSAGE);
    wrong.close();

    // The holder, returning with the token, reclaims the same seat.
    const back = new TestClient();
    await back.open();
    back.send({
      type: 'lobby:join',
      code,
      name: 'RebindPro',
      color: '#06B6D4',
      claimToken,
      sessionId: 'sess-holder',
    });
    const begin2 = await back.waitFor((m) => m.type === 'match:begin');
    assert.equal(begin2.selfPlayerId, seatId);
    back.close();
  } finally {
    stopServer(server);
  }
});

test('server: guest seat rebinds by name + session only', async () => {
  const server = await bootServer();
  try {
    const code = await createRoom('GuestPax');

    const guest = new TestClient();
    await guest.open();
    guest.send({
      type: 'lobby:join',
      code,
      name: 'GuestPax',
      color: '#10B981',
      sessionId: 'gs-1',
    });
    await guest.waitFor((m) => m.type === 'lobby:state');
    guest.send({ type: 'lobby:start' });
    const begin = await guest.waitFor((m) => m.type === 'match:begin');
    const seatId = begin.selfPlayerId as string;
    guest.close();
    await sleep(400);

    // Same name, different browser session: in the room, but the
    // seat is not theirs — no match:begin arrives.
    const other = new TestClient();
    await other.open();
    other.send({
      type: 'lobby:join',
      code,
      name: 'GuestPax',
      color: '#10B981',
      sessionId: 'gs-2',
    });
    await other.waitFor((m) => m.type === 'lobby:state');
    await other.waitForSilence(500);
    assert.equal(
      other.messages.some((m) => m.type === 'match:begin'),
      false
    );
    other.close();
    await sleep(300);

    // Same name, same session: the seat comes back.
    const back = new TestClient();
    await back.open();
    back.send({
      type: 'lobby:join',
      code,
      name: 'GuestPax',
      color: '#10B981',
      sessionId: 'gs-1',
    });
    const begin2 = await back.waitFor((m) => m.type === 'match:begin');
    assert.equal(begin2.selfPlayerId, seatId);
    back.close();
  } finally {
    stopServer(server);
  }
});

test('server: two same-name guests in one room display suffixed', async () => {
  const server = await bootServer();
  try {
    const code = await createRoom('Hosty');
    const first = new TestClient();
    await first.open();
    first.send({
      type: 'lobby:join',
      code,
      name: 'Pax',
      color: '#10B981',
      sessionId: 'dup-1',
    });
    const state1 = await first.waitFor((m) => m.type === 'lobby:state');
    const room1 = state1.room as LobbyRoomSummary;
    const pax1 = room1.players.find((p) => p.name === 'Pax');
    assert.ok(pax1);
    assert.equal(pax1.displayName, 'Pax');

    const second = new TestClient();
    await second.open();
    second.send({
      type: 'lobby:join',
      code,
      name: 'Pax',
      color: '#EC4899',
      sessionId: 'dup-2',
    });
    const state2 = await second.waitFor((m) => m.type === 'lobby:state');
    const room2 = state2.room as LobbyRoomSummary;
    const displays = room2.players
      .filter((p) => p.name === 'Pax')
      .map((p) => p.displayName)
      .sort();
    assert.deepEqual(displays, ['Pax', 'Pax (2)']);
    first.close();
    second.close();
  } finally {
    stopServer(server);
  }
});

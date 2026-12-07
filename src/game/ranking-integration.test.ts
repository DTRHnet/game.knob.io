/**
 * P2 ranking, end to end against the real server:
 *
 * 1. The leaderboard starts empty, a forged profile post cannot create
 *    or move a rating, and season rollover stays closed without the
 *    operator token.
 * 2. A ranked match between two claimed handles is scored by the
 *    server exactly once: both MMRs move by precisely the updateMmr
 *    formula for the authoritative outcome, and both players show one
 *    rated match on the board's self summary (placement still pending).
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
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'knob-ranking-test-'));
  const tsxDir = path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    NODE_ENV: 'production',
  };
  // Determinism: the test environment must not leak operator settings.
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
  // 90 s, not 30: in a full-suite run every test file starts at once
  // and two tsx servers transpiling concurrently on the Pi can take
  // most of a minute to reach their first health response.
  for (;;) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() - start > 90000) {
      // Kill before throwing: an orphaned server holds the test
      // runner's stdio open and hangs the whole suite.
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

interface ProfileView {
  handle: string;
  mmr: number;
  wins: number;
  matchesPlayed: number;
  rankedWins: number;
  totalKnockouts: number;
}

interface BoardView {
  season: string;
  placementMatches: number;
  global: Array<{ handle: string }>;
  weekly: { mapName: string; entries: Array<{ handle: string }> };
  self: {
    ratedMatches: number;
    placed: boolean;
    matchesToPlacement: number;
  } | null;
}

async function getProfile(base: string, handle: string): Promise<ProfileView> {
  const res = await fetch(`${base}/api/profile/${handle}`);
  return (await res.json()) as ProfileView;
}

async function getBoard(base: string, handle: string): Promise<BoardView> {
  const res = await fetch(
    `${base}/api/leaderboard?handle=${encodeURIComponent(handle)}`
  );
  return (await res.json()) as BoardView;
}

test(
  'leaderboard starts empty and a forged client cannot create a rating',
  { timeout: 60000 },
  async () => {
    const server = await bootServer(3211);
    try {
      // Claim a handle the supported way.
      const claim = await fetch(`${server.base}/api/profile/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: 'Carol', password: 'test-password-1' }),
      });
      assert.equal(claim.status, 200);
      const { claimToken } = (await claim.json()) as { claimToken: string };
      assert.ok(claimToken);

      // Even WITH the token, a post full of forged competitive fields
      // moves nothing (plan §6: the server owns every stat).
      const forged = await fetch(`${server.base}/api/profile`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-knob-token': claimToken,
        },
        body: JSON.stringify({
          handle: 'Carol',
          mmr: 9999,
          tier: 'Grand Knob',
          wins: 500,
          rankedWins: 500,
          totalKnockouts: 5000,
        }),
      });
      assert.equal(forged.status, 200);
      const forgedProfile = (await forged.json()) as ProfileView;
      assert.equal(forgedProfile.mmr, 1200);
      assert.equal(forgedProfile.wins, 0);
      assert.equal(forgedProfile.rankedWins, 0);

      // Without the token the write is refused outright.
      const noToken = await fetch(`${server.base}/api/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ handle: 'Carol', mmr: 9999 }),
      });
      assert.equal(noToken.status, 403);

      // The board reflects all of this faithfully: nobody is on it,
      // and Carol has zero rated matches — forgery bought nothing.
      const board = await getBoard(server.base, 'Carol');
      assert.equal(board.season, 'Season 1');
      assert.equal(board.placementMatches, 5);
      assert.equal(board.global.length, 0);
      assert.equal(board.weekly.entries.length, 0);
      assert.ok(board.self);
      assert.equal(board.self.ratedMatches, 0);
      assert.equal(board.self.placed, false);
      assert.equal(board.self.matchesToPlacement, 5);

      // Season rollover is an operator action: with no admin token
      // configured on the server, the endpoint does not exist.
      const rollover = await fetch(
        `${server.base}/api/admin/season/rollover`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ nextSeason: 'Season 2' }),
        }
      );
      assert.equal(rollover.status, 404);
    } finally {
      stopServer(server);
    }
  }
);

test(
  'a ranked server match moves both MMRs exactly once and feeds the board',
  { timeout: 240000 },
  async () => {
    const server = await bootServer(3212);
    let carol: TestClient | undefined;
    let dave: TestClient | undefined;
    try {
      const tokens: Record<string, string> = {};
      for (const handle of ['Carol', 'Dave']) {
        const claim = await fetch(`${server.base}/api/profile/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ handle, password: 'test-password-1' }),
        });
        assert.equal(claim.status, 200);
        tokens[handle] = ((await claim.json()) as { claimToken: string }).claimToken;
      }

      const roomRes = await fetch(`${server.base}/api/lobbies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: 'Carol',
          name: 'Ranked Integration Room',
          mode: 'arcade', // 75 s limit: the shortest full match available
          mapId: 'glacier-spire',
          mapName: 'Glacier Spire',
          ranked: true,
          isPrivate: true,
          claimToken: tokens.Carol,
        }),
      });
      const room = (await roomRes.json()) as { code: string };
      assert.ok(room.code);

      carol = new TestClient(3212);
      dave = new TestClient(3212);
      await Promise.all([carol.open(), dave.open()]);
      carol.send({
        type: 'lobby:join',
        code: room.code,
        name: 'Carol',
        color: '#F59E0B',
        claimToken: tokens.Carol,
      });
      dave.send({
        type: 'lobby:join',
        code: room.code,
        name: 'Dave',
        color: '#06B6D4',
        claimToken: tokens.Dave,
      });
      await dave.waitFor((m) => m.type === 'lobby:state');

      carol.send({ type: 'lobby:start' });
      await carol.waitFor((m) => m.type === 'match:begin');
      await dave.waitFor((m) => m.type === 'match:begin');

      // Both players walk away: after the grace period the AI drives
      // their seats and the authoritative match plays out to its time
      // limit, exactly as the P1 smoke match did in production.
      carol.close();
      dave.close();

      const deadline = Date.now() + 170000;
      let carolProfile = await getProfile(server.base, 'Carol');
      let daveProfile = await getProfile(server.base, 'Dave');
      while (
        (carolProfile.matchesPlayed !== 1 ||
          daveProfile.matchesPlayed !== 1) &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 3000));
        carolProfile = await getProfile(server.base, 'Carol');
        daveProfile = await getProfile(server.base, 'Dave');
      }
      assert.equal(
        carolProfile.matchesPlayed,
        1,
        `Carol scored once (log: ${server.log().slice(-400)})`
      );
      assert.equal(daveProfile.matchesPlayed, 1, 'Dave scored once');

      // MMR moved by exactly the server formula for the authoritative
      // outcome — win +26 (+3/KO, capped +12), loss −18 (+2/KO, capped
      // +8), starting from 1200. Career KOs are this match's KOs: it
      // is the only match either profile has played.
      for (const p of [carolProfile, daveProfile]) {
        const won = p.rankedWins === 1;
        const expected = won
          ? 1200 + 26 + Math.min(12, p.totalKnockouts * 3)
          : 1200 - 18 + Math.min(8, p.totalKnockouts * 2);
        assert.equal(p.mmr, expected, `${p.handle} MMR follows the formula`);
      }

      // The board's self summary counts the rated match for both, and
      // the placement gate keeps the public board empty for now.
      for (const handle of ['Carol', 'Dave']) {
        const board = await getBoard(server.base, handle);
        assert.equal(board.self?.ratedMatches, 1, `${handle} rated once`);
        assert.equal(board.self?.placed, false);
        assert.equal(board.global.length, 0);
      }

      // Exactly once: nothing re-records after the fact.
      await new Promise((r) => setTimeout(r, 4000));
      assert.equal((await getProfile(server.base, 'Carol')).matchesPlayed, 1);
      assert.equal((await getProfile(server.base, 'Dave')).matchesPlayed, 1);
    } finally {
      carol?.close();
      dave?.close();
      stopServer(server);
    }
  }
);

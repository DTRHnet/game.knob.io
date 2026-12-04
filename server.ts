import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import { BUILTIN_MAPS, getDailyChallengeMap, getWeeklyRankedMap } from './src/game/maps';
import { RoomMatch } from './src/game/matchroom';
import { sanitizeInput } from './src/game/netmatch';
import { computeRankTier, filterProfanity, updateMmr } from './src/game/physics';
import { mergeClientProfilePost } from './src/game/profile';
import { RankingDb } from './src/game/rankingdb';
import {
  PLACEMENT_MATCHES,
  buildGlobalBoard,
  buildRecordedMatch,
  buildWeeklyBoard,
  softResetMmr,
  summarizeHandle,
} from './src/game/ranking';
import { ArenaMap, LobbyRoomSummary, PlayerProfile, ReplayClip } from './src/game/types';

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = path.resolve(process.cwd(), '.knob_store.json');

interface StoreData {
  maps: ArenaMap[];
  profiles: Record<string, PlayerProfile>;
  /** sha256 hashes of per-handle claim tokens (plan §6 identity). The
   *  token itself is only ever held by the claiming browser. */
  profileSecrets: Record<string, string>;
  replays: ReplayClip[];
  reports: Array<{ id: string; target: string; reason: string; createdAt: string }>;
}

function loadStore(): StoreData {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as StoreData;
      // Stores written before claim tokens existed have no secrets map.
      if (!parsed.profileSecrets) parsed.profileSecrets = {};
      return parsed;
    }
  } catch {
    // Fallback to clean initial store
  }
  return {
    maps: [],
    profiles: {},
    profileSecrets: {},
    replays: [],
    reports: [],
  };
}

function hashClaimToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function saveStore(data: StoreData): void {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // Ignore disk write issues in read-only environments
  }
}

const store = loadStore();

// ── Ranking store (plan §6): SQLite is the source of truth for
// profiles, claim secrets and the append-only match record. The JSON
// store keeps maps/replays/reports and, via saveStore, remains a full
// backup export of the profile set.
const DB_FILE =
  process.env.KNOB_DB_FILE ||
  path.resolve(process.cwd(), '.knob_ranking.sqlite');
const rankingDb = new RankingDb(DB_FILE);

if (rankingDb.countProfiles() === 0) {
  const legacy = Object.values(store.profiles);
  if (legacy.length > 0) {
    for (const p of legacy) rankingDb.saveProfile(p);
    for (const [handle, hash] of Object.entries(store.profileSecrets)) {
      rankingDb.saveSecret(handle, hash);
    }
    console.log(
      `Knob.io ranking store: migrated ${legacy.length} profile(s) from the JSON store`
    );
  }
}
store.profiles = rankingDb.loadProfiles();
store.profileSecrets = rankingDb.loadSecrets();
let seasonNow = rankingDb.currentSeason();

function persistProfile(handle: string): void {
  const p = store.profiles[handle];
  if (p) rankingDb.saveProfile(p);
}

function persistSecret(handle: string): void {
  const s = store.profileSecrets[handle];
  if (s) rankingDb.saveSecret(handle, s);
}

function getOrCreateProfile(handle: string, region = 'NA-West'): PlayerProfile {
  const key = handle.trim() || 'Pilot';
  if (!store.profiles[key]) {
    store.profiles[key] = {
      id: `usr-${key.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pilot'}`,
      handle: key,
      region,
      mmr: 1200,
      tier: computeRankTier(1200),
      season: seasonNow,
      matchesPlayed: 0,
      wins: 0,
      totalKnockouts: 0,
      comebackWins: 0,
      trailblazes: 0,
      rankedWins: 0,
      casualWins: 0,
      loadout: {
        color: '#F59E0B',
        skin: 'ring',
        trail: 'ribbon',
        impactFx: 'shockwave',
        deathFx: 'pixel',
        emote: 'BONK!',
      },
      mapStats: {},
    };
    saveStore(store);
    persistProfile(key);
  }
  return store.profiles[key];
}

// Live in-memory lobbies backed by WebSocket server
const lobbies = new Map<string, LobbyRoomSummary>();

// Seed 2 open regional lobbies so the lobby browser is alive immediately
lobbies.set('KNOB-1042', {
  code: 'KNOB-1042',
  name: 'West Coast Ranked Rotation',
  host: 'Kestrel',
  region: 'NA-West',
  skillRange: '1100–1450 MMR',
  mode: 'classic',
  mapId: 'glacier-spire',
  mapName: 'Glacier Spire',
  advancedPhysics: false,
  ranked: true,
  playerCount: 2,
  maxPlayers: 4,
  isPrivate: false,
  players: [
    { id: 'seed-1', name: 'Kestrel', color: '#06B6D4', ready: true },
    { id: 'seed-2', name: 'Vortex', color: '#EC4899', ready: true },
  ],
  chat: [
    { id: 'c1', sender: 'Kestrel', text: 'Glacier Spire up next. Watch the side updrafts!', time: '17:52' },
  ],
});

lobbies.set('KNOB-7719', {
  code: 'KNOB-7719',
  name: 'Pendulum Chaos Lab',
  host: 'Torque',
  region: 'EU-Central',
  skillRange: 'Open / Casual',
  mode: 'arcade',
  mapId: 'pendulum-forge',
  mapName: 'Pendulum Forge',
  advancedPhysics: true,
  ranked: false,
  playerCount: 1,
  maxPlayers: 4,
  isPrivate: false,
  players: [{ id: 'seed-3', name: 'Torque', color: '#10B981', ready: true }],
  chat: [
    { id: 'c2', sender: 'Torque', text: 'Advanced physics + explosive bumpers enabled.', time: '17:55' },
  ],
});

interface ClientMeta {
  ws: WebSocket;
  roomCode: string | null;
  playerId: string;
  playerName: string;
  lastMsgTime: number;
}

const wsClients = new Map<WebSocket, ClientMeta>();

function broadcastRoom(code: string, payload: unknown, exclude?: WebSocket): void {
  const msg = JSON.stringify(payload);
  for (const meta of wsClients.values()) {
    if (meta.roomCode === code && meta.ws !== exclude && meta.ws.readyState === WebSocket.OPEN) {
      meta.ws.send(msg);
    }
  }
}

function sendToConn(connId: string, payload: unknown): void {
  for (const meta of wsClients.values()) {
    if (meta.playerId === connId && meta.ws.readyState === WebSocket.OPEN) {
      meta.ws.send(JSON.stringify(payload));
    }
  }
}

// ── Server-authoritative room matches (plan §5) ──────────────────────

interface LiveMatch {
  match: RoomMatch;
  simTimer: NodeJS.Timeout | null;
  snapTimer: NodeJS.Timeout | null;
  /** Identity of this match in the append-only record (plan §6). */
  matchId: string;
  startedAt: string;
}

const roomMatches = new Map<string, LiveMatch>();

function resolveRoomMap(room: LobbyRoomSummary): ArenaMap {
  return (
    BUILTIN_MAPS.find((m) => m.id === room.mapId) ??
    store.maps.find((m) => m.id === room.mapId) ??
    getDailyChallengeMap()
  );
}

function sendMatchBegin(
  code: string,
  live: LiveMatch,
  seatConnId: string,
  stateId: string,
  withSnapshot = false
): void {
  const { match } = live;
  sendToConn(seatConnId, {
    type: 'match:begin',
    code,
    map: match.state.map,
    config: match.config,
    seeds: match.seeds,
    selfPlayerId: stateId,
  });
  if (withSnapshot) {
    // Rejoining mid-match: hand over the current truth immediately,
    // without draining the room's pending event queue.
    sendToConn(seatConnId, {
      type: 'match:snapshot',
      snapshot: match.takeSnapshot(),
    });
  }
}

function startRoomMatch(room: LobbyRoomSummary): void {
  if (roomMatches.has(room.code)) return;
  const connected = new Set<string>();
  for (const meta of wsClients.values()) {
    if (meta.roomCode === room.code) connected.add(meta.playerId);
  }
  const match = new RoomMatch(room, resolveRoomMap(room), connected);
  const live: LiveMatch = {
    match,
    simTimer: null,
    snapTimer: null,
    matchId: `m-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    startedAt: new Date().toISOString(),
  };
  roomMatches.set(room.code, live);

  for (const seat of match.seats) {
    if (seat.connected) sendMatchBegin(room.code, live, seat.connId, seat.stateId);
  }

  let last = Date.now();
  live.simTimer = setInterval(() => {
    const now = Date.now();
    const dt = Math.min((now - last) / 1000, 0.25);
    last = now;
    match.advance(dt, now);
    if (match.state.finished) finishRoomMatch(room.code);
  }, 8);
  live.snapTimer = setInterval(() => {
    broadcastRoom(room.code, { type: 'match:snapshot', snapshot: match.takeSnapshot() });
  }, 33);
}

function finishRoomMatch(code: string): void {
  const live = roomMatches.get(code);
  if (!live) return;
  if (live.simTimer) clearInterval(live.simTimer);
  if (live.snapTimer) clearInterval(live.snapTimer);
  roomMatches.delete(code);

  const { match } = live;
  // Final truth, then the result.
  broadcastRoom(code, { type: 'match:snapshot', snapshot: match.takeSnapshot() });

  const results = match.results ?? [];
  const humanCount = results.length;
  // MMR is at stake only in a ranked room with at least two humans
  // (plan §6); the record below carries that decision explicitly.
  const rated = match.config.ranked && humanCount >= 2;
  const mmrBeforeByHandle: Record<string, number> = {};
  const mmrAfterByHandle: Record<string, number> = {};
  const mmrByHandle: Record<string, { delta: number; mmr: number }> = {};

  // The server is the only scorekeeper: stats and MMR are written here,
  // from the authoritative sim, never from a client post (plan §6).
  for (const r of results) {
    const profile = getOrCreateProfile(r.name);
    profile.matchesPlayed += 1;
    profile.wins += r.won ? 1 : 0;
    profile.totalKnockouts += r.knockouts;
    if (match.config.ranked) {
      profile.rankedWins += r.won ? 1 : 0;
    } else {
      profile.casualWins += r.won ? 1 : 0;
    }
    const mapStat = profile.mapStats[match.state.map.name] ?? {
      played: 0,
      wins: 0,
      knockouts: 0,
    };
    mapStat.played += 1;
    mapStat.wins += r.won ? 1 : 0;
    mapStat.knockouts += r.knockouts;
    profile.mapStats[match.state.map.name] = mapStat;

    if (rated) {
      mmrBeforeByHandle[r.name] = profile.mmr;
      const next = updateMmr(profile.mmr, r.won, r.knockouts);
      mmrAfterByHandle[r.name] = next;
      mmrByHandle[r.name] = { delta: next - profile.mmr, mmr: next };
      profile.mmr = next;
      profile.tier = computeRankTier(next);
    }
    store.profiles[profile.handle] = profile;
  }
  saveStore(store);
  for (const r of results) persistProfile(r.name);

  // Append-only match record (plan §6): written once, by the server,
  // from the authoritative result — this is the ranking board's only
  // source. recordMatch is idempotent on the match id.
  rankingDb.recordMatch(
    buildRecordedMatch({
      id: live.matchId,
      roomCode: code,
      mapName: match.state.map.name,
      mode: match.config.mode,
      ranked: match.config.ranked,
      rated,
      season: seasonNow,
      playedAt: new Date().toISOString(),
      results,
      mmrBeforeByHandle,
      mmrAfterByHandle,
    })
  );

  const standings = match.state.players.map((p) => ({
    id: p.id,
    name: p.name,
    isHuman: p.isHuman,
    knockouts: p.knockouts,
    deaths: p.deaths,
    stocks: p.stocks,
    objectiveScore: p.objectiveScore,
  }));

  for (const seat of match.seats) {
    const profile = store.profiles[seat.name];
    sendToConn(seat.connId, {
      type: 'match:over',
      code,
      winnerId: match.state.winnerId,
      winnerName: match.state.winnerName,
      winReason: match.state.winReason,
      standings,
      mmr: mmrByHandle,
      profile: profile ?? null,
    });
  }

  const room = lobbies.get(code);
  if (room) broadcastRoom(code, { type: 'lobby:state', room });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // API Routes
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, lobbies: lobbies.size });
  });

  app.get('/api/maps', (_req, res) => {
    const daily = getDailyChallengeMap();
    const weekly = getWeeklyRankedMap();
    res.json({
      builtin: BUILTIN_MAPS,
      featured: [daily, weekly],
      community: store.maps,
    });
  });

  app.post('/api/maps', (req, res) => {
    const map = req.body as ArenaMap;
    if (!map || !map.name || !Array.isArray(map.platforms)) {
      res.status(400).json({ error: 'Invalid map payload' });
      return;
    }
    const existingIdx = store.maps.findIndex((m) => m.id === map.id);
    if (existingIdx >= 0) {
      store.maps[existingIdx] = map;
    } else {
      store.maps.unshift(map);
    }
    saveStore(store);
    res.json({ ok: true, map });
  });

  app.get('/api/profile/:handle', (req, res) => {
    const region = typeof req.query.region === 'string' ? req.query.region : 'NA-West';
    const profile = getOrCreateProfile(req.params.handle, region);
    res.json(profile);
  });

  // Claim a handle (plan §6 identity): the first client to claim a
  // handle gets a secret token; only that token can write the profile
  // afterwards. The token is returned exactly once, here or on the
  // first profile post for an unclaimed handle.
  app.post('/api/profile/claim', (req, res) => {
    const handle = String((req.body as { handle?: string })?.handle ?? '').trim();
    if (!handle) {
      res.status(400).json({ error: 'Handle required' });
      return;
    }
    if (store.profileSecrets[handle]) {
      res.status(409).json({ error: 'Handle already claimed' });
      return;
    }
    const token = randomBytes(24).toString('hex');
    store.profileSecrets[handle] = hashClaimToken(token);
    getOrCreateProfile(handle);
    saveStore(store);
    persistSecret(handle);
    persistProfile(handle);
    res.json({ ok: true, handle, claimToken: token });
  });

  app.post('/api/profile', (req, res) => {
    const incoming = req.body as Partial<PlayerProfile> & {
      handle: string;
      claimToken?: string;
    };
    if (!incoming?.handle) {
      res.status(400).json({ error: 'Handle required' });
      return;
    }
    const handle = incoming.handle;
    const current = getOrCreateProfile(handle, incoming.region ?? 'NA-West');
    const presented =
      (typeof req.header('x-knob-token') === 'string' && req.header('x-knob-token')) ||
      incoming.claimToken ||
      '';
    const secret = store.profileSecrets[handle];

    let newClaimToken: string | undefined;
    if (secret) {
      if (!presented || hashClaimToken(presented) !== secret) {
        res.status(403).json({ error: 'Handle is claimed; a valid token is required' });
        return;
      }
    } else if (presented) {
      // First write carrying a token claims the handle with it.
      store.profileSecrets[handle] = hashClaimToken(presented);
    } else {
      // First write with no token claims the handle and issues one.
      newClaimToken = randomBytes(24).toString('hex');
      store.profileSecrets[handle] = hashClaimToken(newClaimToken);
    }

    // Server-owned fields (MMR, tier, all stats) always come from the
    // stored profile — a client post can only move cosmetics/region.
    const updated = mergeClientProfilePost(current, incoming);
    store.profiles[updated.handle] = updated;
    saveStore(store);
    persistProfile(updated.handle);
    persistSecret(updated.handle);
    res.json(newClaimToken ? { ...updated, claimToken: newClaimToken } : updated);
  });

  // Ranking board (plan §6): a pure derivation from the recorded
  // match log. Public to read — ratings are public — while every write
  // path that feeds it stays server-side.
  app.get('/api/leaderboard', (req, res) => {
    const matches = rankingDb.listMatches(seasonNow);
    const weeklyMap = getWeeklyRankedMap();
    const handle =
      typeof req.query.handle === 'string' ? req.query.handle : null;
    res.json({
      season: seasonNow,
      placementMatches: PLACEMENT_MATCHES,
      global: buildGlobalBoard(matches, seasonNow),
      weekly: {
        mapName: weeklyMap.name,
        entries: buildWeeklyBoard(matches, weeklyMap.name),
      },
      self: handle ? summarizeHandle(matches, seasonNow, handle) : null,
    });
  });

  // Season rollover (plan §6): archive the finished season's
  // standings, soft-reset every MMR toward 1200, advance the season.
  // Operator-only: the endpoint exists only when KNOB_ADMIN_TOKEN is
  // configured, and demands it in the x-knob-admin header.
  app.post('/api/admin/season/rollover', (req, res) => {
    const adminToken = process.env.KNOB_ADMIN_TOKEN;
    if (!adminToken) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const presented = Buffer.from(req.header('x-knob-admin') || '');
    const expected = Buffer.from(adminToken);
    if (
      presented.length !== expected.length ||
      !timingSafeEqual(presented, expected)
    ) {
      res.status(403).json({ error: 'Admin token required' });
      return;
    }
    const nextSeason = String(
      (req.body as { nextSeason?: string })?.nextSeason ?? ''
    ).trim();
    if (!nextSeason || nextSeason === seasonNow) {
      res.status(400).json({ error: 'A new season name is required' });
      return;
    }
    const finishedSeason = seasonNow;
    const matches = rankingDb.listMatches(finishedSeason);
    const ratedHandles = new Set<string>();
    for (const m of matches) {
      if (m.rated) for (const e of m.entries) ratedHandles.add(e.handle);
    }
    const standings = [...ratedHandles].map((h) => {
      const s = summarizeHandle(matches, finishedSeason, h);
      return {
        handle: h,
        mmr: s.mmr ?? 1200,
        wins: s.wins,
        losses: s.losses,
        knockouts: s.knockouts,
        ratedMatches: s.ratedMatches,
      };
    });
    rankingDb.archiveStandings(
      finishedSeason,
      standings,
      new Date().toISOString()
    );
    for (const p of Object.values(store.profiles)) {
      p.mmr = softResetMmr(p.mmr);
      p.tier = computeRankTier(p.mmr);
      p.season = nextSeason;
      rankingDb.saveProfile(p);
    }
    saveStore(store);
    rankingDb.setSeason(nextSeason);
    seasonNow = nextSeason;
    res.json({
      ok: true,
      archivedSeason: finishedSeason,
      season: nextSeason,
      archived: standings.length,
    });
  });

  app.get('/api/replays', (_req, res) => {
    res.json(store.replays.slice(0, 20));
  });

  app.post('/api/replays', (req, res) => {
    const clip = req.body as ReplayClip;
    if (!clip || !clip.id || !Array.isArray(clip.frames)) {
      res.status(400).json({ error: 'Invalid replay payload' });
      return;
    }
    store.replays.unshift(clip);
    if (store.replays.length > 20) store.replays.length = 20;
    saveStore(store);
    res.json({ ok: true, id: clip.id });
  });

  app.get('/api/lobbies', (_req, res) => {
    const list = Array.from(lobbies.values()).filter((l) => !l.isPrivate);
    res.json(list);
  });

  app.post('/api/lobbies', (req, res) => {
    const body = req.body as Partial<LobbyRoomSummary>;
    const code = `KNOB-${Math.floor(1000 + Math.random() * 9000)}`;
    const room: LobbyRoomSummary = {
      code,
      name: (body.name || `${body.host || 'Pilot'}'s Room`).slice(0, 40),
      host: body.host || 'Pilot',
      region: body.region || 'NA-West',
      skillRange: body.ranked ? 'Skill Matched' : 'Open / Casual',
      mode: body.mode || 'classic',
      mapId: body.mapId || 'glacier-spire',
      mapName: body.mapName || 'Glacier Spire',
      advancedPhysics: Boolean(body.advancedPhysics),
      ranked: Boolean(body.ranked),
      playerCount: 1,
      maxPlayers: 4,
      isPrivate: Boolean(body.isPrivate),
      players: [{ id: `host-${Date.now()}`, name: body.host || 'Pilot', color: '#F59E0B', ready: true }],
      chat: [{ id: `init-${Date.now()}`, sender: 'System', text: `Room ${code} created.`, time: new Date().toTimeString().slice(0, 5) }],
    };
    lobbies.set(code, room);
    res.json(room);
  });

  app.post('/api/matchmake', (req, res) => {
    const { region = 'NA-West', mmr = 1200, ranked = false, handle = 'Pilot' } = req.body as {
      region?: string;
      mmr?: number;
      ranked?: boolean;
      handle?: string;
    };
    // Match best public lobby by region + ranked flag
    const candidates = Array.from(lobbies.values()).filter(
      (l) => !l.isPrivate && l.playerCount < l.maxPlayers && l.ranked === ranked
    );
    const regional = candidates.find((l) => l.region === region) ?? candidates[0];
    if (regional) {
      res.json({ matched: true, room: regional });
      return;
    }
    const code = `KNOB-${Math.floor(1000 + Math.random() * 9000)}`;
    const tier = computeRankTier(mmr);
    const room: LobbyRoomSummary = {
      code,
      name: `${region} ${ranked ? `${tier} Ranked` : 'Quick Play'}`,
      host: handle,
      region,
      skillRange: ranked ? `${Math.max(600, mmr - 200)}–${mmr + 200} MMR` : 'Open',
      mode: ranked ? 'classic' : 'arcade',
      mapId: ranked ? 'glacier-spire' : 'factory-belts',
      mapName: ranked ? 'Glacier Spire' : 'Factory Belts',
      advancedPhysics: false,
      ranked,
      playerCount: 1,
      maxPlayers: 4,
      isPrivate: false,
      players: [{ id: `mm-${Date.now()}`, name: handle, color: '#F59E0B', ready: true }],
      chat: [],
    };
    lobbies.set(code, room);
    res.json({ matched: true, room });
  });

  app.post('/api/moderation/report', (req, res) => {
    const { target, reason } = req.body as { target: string; reason: string };
    store.reports.unshift({
      id: `rep-${Date.now()}`,
      target: String(target || 'Unknown'),
      reason: String(reason || 'Unsportsmanlike conduct'),
      createdAt: new Date().toISOString(),
    });
    saveStore(store);
    res.json({ ok: true });
  });

  const server = http.createServer(app);

  // WebSocket Multiplayer & Lobby Sync
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    wsClients.set(ws, {
      ws,
      roomCode: null,
      playerId: `p-${Math.random().toString(36).slice(2, 8)}`,
      playerName: 'Pilot',
      lastMsgTime: 0,
    });

    ws.on('message', (raw) => {
      const meta = wsClients.get(ws);
      if (!meta) return;

      let msg: { type: string; [key: string]: unknown };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      // Anti-spam throttle for the one high-frequency stream
      // (match:input, ~60/s max). Control messages are never throttled:
      // a lobby:start sent a few ms after lobby:join is legitimate and
      // dropping it silently wedges the room (found by the net
      // integration test, 2026-12-04).
      if (msg.type === 'match:input') {
        const now = Date.now();
        if (now - meta.lastMsgTime < 12) return;
        meta.lastMsgTime = now;
      }

      if (msg.type === 'lobby:join') {
        const code = String(msg.code || '').toUpperCase();
        const name = String(msg.name || 'Pilot').slice(0, 20);
        const color = String(msg.color || '#F59E0B');
        meta.roomCode = code;
        meta.playerName = name;

        const room = lobbies.get(code);
        if (room) {
          const placeholderIdx = room.players.findIndex(
            (p) => p.id.startsWith('host-') || p.id.startsWith('mm-')
          );
          if (placeholderIdx >= 0 && room.players[placeholderIdx].name === name) {
            room.players[placeholderIdx] = { id: meta.playerId, name, color, ready: true };
          } else if (!room.players.some((p) => p.id === meta.playerId)) {
            if (room.players.length < room.maxPlayers) {
              room.players.push({ id: meta.playerId, name, color, ready: true });
            }
          }
          room.playerCount = room.players.length;
          ws.send(JSON.stringify({ type: 'lobby:state', room, selfId: meta.playerId }));
          broadcastRoom(code, { type: 'lobby:state', room }, ws);
          // Rejoining while a match is live reclaims the seat (the AI
          // has been holding it since the grace period expired).
          const live = roomMatches.get(code);
          if (live) {
            const seat = live.match.rebindSeat(name, meta.playerId);
            if (seat) sendMatchBegin(code, live, meta.playerId, seat.stateId, true);
          }
        } else {
          ws.send(JSON.stringify({ type: 'lobby:error', error: `Room ${code} not found` }));
        }
      } else if (msg.type === 'lobby:chat' && meta.roomCode) {
        const room = lobbies.get(meta.roomCode);
        if (!room) return;
        const { clean, flagged } = filterProfanity(String(msg.text || ''));
        if (!clean) return;
        const entry = {
          id: `c-${Date.now()}`,
          sender: meta.playerName,
          text: flagged ? `${clean} (moderated)` : clean,
          time: new Date().toTimeString().slice(0, 5),
        };
        room.chat.push(entry);
        if (room.chat.length > 30) room.chat.shift();
        broadcastRoom(meta.roomCode, { type: 'lobby:state', room });
      } else if (msg.type === 'lobby:update' && meta.roomCode) {
        const room = lobbies.get(meta.roomCode);
        if (!room) return;
        if (typeof msg.mode === 'string') room.mode = msg.mode as LobbyRoomSummary['mode'];
        if (typeof msg.mapId === 'string') room.mapId = msg.mapId;
        if (typeof msg.mapName === 'string') room.mapName = msg.mapName;
        if (typeof msg.advancedPhysics === 'boolean') room.advancedPhysics = msg.advancedPhysics;
        broadcastRoom(meta.roomCode, { type: 'lobby:state', room });
      } else if (msg.type === 'lobby:kick' && meta.roomCode) {
        const room = lobbies.get(meta.roomCode);
        if (!room) return;
        const targetId = String(msg.targetId || '');
        room.players = room.players.filter((p) => p.id !== targetId);
        room.playerCount = room.players.length;
        broadcastRoom(meta.roomCode, { type: 'lobby:state', room });
      } else if (msg.type === 'lobby:start' && meta.roomCode) {
        const room = lobbies.get(meta.roomCode);
        if (room) {
          broadcastRoom(meta.roomCode, { type: 'lobby:started', room });
          startRoomMatch(room);
        }
      } else if (msg.type === 'match:input' && meta.roomCode) {
        // Server-authoritative: inputs go to the room sim, never to
        // other clients (the old input relay is gone — plan §5).
        const live = roomMatches.get(meta.roomCode);
        if (live) {
          live.match.setInput(
            meta.playerId,
            sanitizeInput(msg.input),
            typeof msg.seq === 'number' ? msg.seq : 0
          );
        }
      }
    });

    ws.on('close', () => {
      const meta = wsClients.get(ws);
      if (meta?.roomCode) {
        const live = roomMatches.get(meta.roomCode);
        if (live) live.match.setConnected(meta.playerId, false);
        const room = lobbies.get(meta.roomCode);
        if (room) {
          room.players = room.players.filter((p) => p.id !== meta.playerId);
          room.playerCount = room.players.length;
          broadcastRoom(meta.roomCode, { type: 'lobby:state', room });
        }
      }
      wsClients.delete(ws);
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Knob.io server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import { BUILTIN_MAPS, getDailyChallengeMap, getWeeklyRankedMap } from './src/game/maps';
import {
  applyMatchToMapStats,
  buildIdToName,
  buildNameToId,
  foldMapStats,
} from './src/game/mapstats';
import { RoomMatch } from './src/game/matchroom';
import { buildReplayFrame, sanitizeInput } from './src/game/netmatch';
import { MatchmakingQueue, type QueueEntry } from './src/game/matchmaking';
import { computeRankTier, filterProfanity, updateMmr } from './src/game/physics';
import { mergeClientProfilePost, SERVER_REGION } from './src/game/profile';
import {
  CLAIMED_NAME_MESSAGE,
  PERSONAL_COLORS,
  STAFF_NAME_UNCLAIMED_MESSAGE,
  containsStaffTag,
  displayNameFor,
  findHandleKey,
  isStaffHandle,
  validatePlayerName,
  type NameVerdict,
} from './src/game/names';
import { fileURLToPath } from 'node:url';
import { RankingDb } from './src/game/rankingdb';
import {
  PLACEMENT_MATCHES,
  buildGlobalBoard,
  buildRecordedMatch,
  buildWeeklyBoard,
  softResetMmr,
  summarizeHandle,
} from './src/game/ranking';
import { ArenaMap, LobbyPlayer, LobbyRoomSummary, PlayerProfile, ReplayClip, ReplayFrame, ServerReplaySummary } from './src/game/types';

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

// F2 fold (design §4.5): per-map stats move from display-name keys to
// stable map-id keys. foldMapStats is idempotent, so this is a no-op
// on every boot after the first; rows for maps the server no longer
// knows keep their key, so no recorded history vanishes.
{
  const nameToId = buildNameToId(store.maps);
  const idToName = buildIdToName(store.maps);
  let foldedProfiles = 0;
  for (const p of Object.values(store.profiles)) {
    const beforeJson = JSON.stringify(p.mapStats ?? {});
    p.mapStats = foldMapStats(p.mapStats ?? {}, nameToId, idToName);
    if (JSON.stringify(p.mapStats) !== beforeJson) {
      rankingDb.saveProfile(p);
      foldedProfiles += 1;
    }
  }
  if (foldedProfiles > 0) {
    saveStore(store);
    console.log(
      `Knob.io F2 fold: migrated mapStats to map-id keys for ${foldedProfiles} profile(s)`
    );
  }
}
let seasonNow = rankingDb.currentSeason();

function persistProfile(handle: string): void {
  const p = store.profiles[handle];
  if (p) rankingDb.saveProfile(p);
}

function persistSecret(handle: string): void {
  const s = store.profileSecrets[handle];
  if (s) rankingDb.saveSecret(handle, s);
}

// [KNOB] staff allowlist (design addendum A.1): exact claimed
// handles allowed to carry the tag. Loaded once at boot from
// staff-allowlist.json beside server.ts (override the path with
// KNOB_STAFF_ALLOWLIST_FILE); a missing or malformed file means
// NO staff handles — the tag stays refused for everyone.
const STAFF_ALLOWLIST: string[] = (() => {
  try {
    const file =
      process.env.KNOB_STAFF_ALLOWLIST_FILE ||
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        'staff-allowlist.json'
      );
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      handles?: unknown;
    };
    return Array.isArray(parsed.handles)
      ? parsed.handles.filter(
          (h): h is string => typeof h === 'string'
        )
      : [];
  } catch {
    return [];
  }
})();

/** The canonical (first-seen casing) key for a handle, if any. */
function canonicalHandle(handle: string): string | null {
  return findHandleKey(store.profiles, handle);
}

function isClaimedHandle(handle: string): boolean {
  const canon = canonicalHandle(handle) ?? handle;
  return Boolean(store.profileSecrets[canon]);
}

/** Server-attested staff flag: allowlisted AND claimed. Computed
 *  at serve time, never stored, never trusted from a client. */
function staffFlagFor(handle: string): boolean {
  const canon = canonicalHandle(handle) ?? handle;
  return isStaffHandle(
    canon,
    Boolean(store.profileSecrets[canon]),
    STAFF_ALLOWLIST
  );
}

/** Refusal copy when a tagged, allowlisted name is presented
 *  by someone who does not hold its claim — or when nobody has
 *  claimed it yet (F1 staff fix, 2026-12-07). The tag is
 *  reserved for staff and staff is a property of a CLAIMED
 *  profile, so an unclaimed guest holding the staff name
 *  would be indistinguishable from staff in the room yet
 *  unrecognisable as staff on every surface. Returns null
 *  when the name may proceed: untagged, not allowlisted, or
 *  claimed (the claimed path separately demands its token at
 *  the same doors). */
function unclaimedStaffNameRefusal(handle: string): string | null {
  const canon = canonicalHandle(handle) ?? handle;
  if (
    containsStaffTag(canon) &&
    STAFF_ALLOWLIST.includes(canon) &&
    !store.profileSecrets[canon]
  ) {
    return STAFF_NAME_UNCLAIMED_MESSAGE;
  }
  return null;
}

/** Verify a presented claim token against a handle's secret. */
function claimTokenValid(handle: string, presented: unknown): boolean {
  if (typeof presented !== 'string' || !presented) return false;
  const canon = canonicalHandle(handle) ?? handle;
  const secret = store.profileSecrets[canon];
  return Boolean(secret) && hashClaimToken(presented) === secret;
}

/** Validate a name for pick/claim (design §4.3 + A.1): an
 *  existing profile's canonical casing is what gets validated,
 *  so a case-variant of a real handle resolves to it instead of
 *  failing (or worse, shadowing it). */
function nameVerdictFor(raw: string): NameVerdict {
  const canon = canonicalHandle(raw);
  return validatePlayerName(canon ?? raw, {
    staffAllowlist: STAFF_ALLOWLIST,
  });
}

function getOrCreateProfile(handle: string): PlayerProfile {
  const key = handle.trim() || 'Pilot';
  if (!store.profiles[key]) {
    store.profiles[key] = {
      id: `usr-${key.toLowerCase().replace(/[^a-z0-9]/g, '') || 'pilot'}`,
      handle: key,
      region: SERVER_REGION,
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
  // Region honesty (plan §7-P3): one server hosts every match, so a
  // stored profile keeps the server region — this also heals profiles
  // saved before the pin, which may still carry a picked region.
  store.profiles[key].region = SERVER_REGION;
  return store.profiles[key];
}

// Live in-memory lobbies backed by WebSocket server
const lobbies = new Map<string, LobbyRoomSummary>();

// Seed 2 open lobbies so the lobby browser is alive immediately
lobbies.set('KNOB-1042', {
  code: 'KNOB-1042',
  name: 'Ranked Rotation',
  host: 'Kestrel',
  region: SERVER_REGION,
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
  region: SERVER_REGION,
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
  /** Spectators share the room's broadcasts but hold no seat: they are
   *  never in room.players, their inputs reach no seat, and no result
   *  is ever written for them (plan §7-P3). */
  spectating: boolean;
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

function metaByConnId(connId: string): ClientMeta | undefined {
  for (const meta of wsClients.values()) {
    if (meta.playerId === connId) return meta;
  }
  return undefined;
}

/** Spectator instrumentation (2026-12-05 spectator-chat chunk): P3
 * shipped spectating with no server-side logging at all, so whether
 * anyone ever spectates was unanswerable from the Pi's logs — the
 * pre-flight demand check for this chunk found zero recorded joins
 * because nothing recorded them. These counters are the measurement:
 * incremented on every spectator join and every spectator chat send,
 * mirrored to stdout as [knob] lines (the service's stdout is
 * /var/log/knob/knob.log on the Pi), and surfaced on /api/health. */
const spectatorStats = { joins: 0, chatSends: 0 };

/** Live spectator connections attached to a room (plan §7-P3). */
function spectatorCount(code: string): number {
  let n = 0;
  for (const meta of wsClients.values()) {
    if (meta.roomCode === code && meta.spectating) n += 1;
  }
  return n;
}

// ── Server-authoritative room matches (plan §5) ──────────────────────

interface LiveMatch {
  match: RoomMatch;
  simTimer: NodeJS.Timeout | null;
  snapTimer: NodeJS.Timeout | null;
  /** Identity of this match in the append-only record (plan §6). */
  matchId: string;
  startedAt: string;
  /** Server replay recording (plan §7-P3): frames sampled from the
   *  authoritative state at ~15 Hz while the match runs. */
  replayFrames: ReplayFrame[];
  snapCount: number;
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
  withSnapshot = false,
  spectating = false
): void {
  const { match } = live;
  sendToConn(seatConnId, {
    type: 'match:begin',
    code,
    map: match.state.map,
    config: match.config,
    seeds: match.seeds,
    selfPlayerId: stateId,
    spectating,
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
  const match = new RoomMatch(room, resolveRoomMap(room), connected, {
    onBotCast: (cast) => {
      console.log(
        `[bots] ${room.code} cast: ${cast
          .map(
            (c) =>
              `${c.name} (${c.archetype}, skill ${c.skill.toFixed(2)}, ` +
              `reaction ${Math.round(c.reactionMs)}ms, decisions ${Math.round(c.decisionMs)}ms)`
          )
          .join(' · ')}`
      );
    },
  });
  const live: LiveMatch = {
    match,
    simTimer: null,
    snapTimer: null,
    matchId: `m-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    startedAt: new Date().toISOString(),
    replayFrames: [],
    snapCount: 0,
  };
  roomMatches.set(room.code, live);

  for (const seat of match.seats) {
    if (seat.connected) sendMatchBegin(room.code, live, seat.connId, seat.stateId);
  }
  // Spectators who attached before the start watch from tick 0.
  for (const meta of wsClients.values()) {
    if (meta.roomCode === room.code && meta.spectating) {
      sendMatchBegin(room.code, live, meta.playerId, '', false, true);
    }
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
    // Server replay (plan §7-P3): sample the authoritative state at
    // ~15 Hz (every second snapshot). The cap keeps a pathological
    // match from recording without bound; real matches end by 120 s.
    live.snapCount += 1;
    if (live.snapCount % 2 === 0 && live.replayFrames.length < 3600) {
      live.replayFrames.push(buildReplayFrame(match.state));
    }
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
    applyMatchToMapStats(profile.mapStats, match.state.map, r);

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

  // Server replay (plan §7-P3): the recording the sim's own frames
  // made while the match ran, stored under the same match id as the
  // record above. A final frame pins the replay to the true end state.
  live.replayFrames.push(buildReplayFrame(match.state));
  if (live.replayFrames.length > 0) {
    const summary: ServerReplaySummary = {
      id: live.matchId,
      roomCode: code,
      mapName: match.state.map.name,
      mode: match.config.mode,
      ranked: match.config.ranked,
      rated,
      playedAt: live.startedAt,
      durationSec: Math.round(match.state.timeElapsed),
      winnerName: match.state.winnerName,
      players: results.map((r) => r.name),
      frameCount: live.replayFrames.length,
    };
    rankingDb.saveServerReplay({
      summary,
      clip: {
        id: live.matchId,
        title: `${match.state.map.name} · ${match.config.mode.toUpperCase()}`,
        mapName: match.state.map.name,
        mode: match.config.mode,
        createdAt: live.startedAt,
        durationSec: summary.durationSec,
        winnerName: match.state.winnerName ?? 'Draw',
        playerMeta: match.state.players.map((pl) => ({
          id: pl.id,
          name: pl.name,
          loadout: pl.loadout,
          team: pl.team,
        })),
        frames: live.replayFrames,
      },
    });
  }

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

  for (const meta of wsClients.values()) {
    if (meta.roomCode === code && meta.spectating) {
      sendToConn(meta.playerId, {
        type: 'match:over',
        code,
        winnerId: match.state.winnerId,
        winnerName: match.state.winnerName,
        winReason: match.state.winReason,
        standings,
        mmr: {},
        profile: null,
        spectated: true,
      });
    }
  }

  const room = lobbies.get(code);
  if (room) broadcastRoom(code, { type: 'lobby:state', room });
}

// ── Public matchmaking queue (plan §7-P3) ──────────────────────────
// Replaces the old POST /api/matchmake stub, which invented a room on
// the spot and called it a match. Now: players queue over the same
// WebSocket they will play on; the pure MatchmakingQueue decides when
// a group forms; the server builds a real room from the group and
// starts a real match in it. Ranked groups are classic on Glacier
// Spire and casual groups are arcade on Factory Belts — the same
// shapes the stub used to fabricate, now with actual opponents. Bots
// backfill the remaining seats inside RoomMatch, as in P1.

const matchmaking = new MatchmakingQueue();

function formQueuedMatch(group: QueueEntry[]): void {
  const ranked = group[0].ranked;
  const anchor = group[0];
  let code = `KNOB-${Math.floor(1000 + Math.random() * 9000)}`;
  while (lobbies.has(code)) {
    code = `KNOB-${Math.floor(1000 + Math.random() * 9000)}`;
  }
  // Guest display suffixes are assigned as the room forms: the
  // first Pax keeps the plain name, the second shows "Pax (2)"
  // (design §4.3) — identity names stay unsuffixed underneath.
  const takenDisplays: string[] = [];
  const formedPlayers: LobbyPlayer[] = group.map((e) => {
    const displayName = displayNameFor(e.displayName ?? e.handle, takenDisplays);
    takenDisplays.push(displayName);
    return {
      id: e.connId,
      name: e.handle,
      displayName,
      color: e.color,
      ready: true,
      claimed: e.claimed === true,
      sessionId: e.sessionId,
      staff: e.staff === true,
    };
  });
  const room: LobbyRoomSummary = {
    code,
    name: ranked ? 'Ranked Queue — Classic' : 'Quick Play — Arcade',
    host: anchor.handle,
    region: anchor.region,
    skillRange: ranked ? 'Skill Matched' : 'Open / Casual',
    mode: ranked ? 'classic' : 'arcade',
    mapId: ranked ? 'glacier-spire' : 'factory-belts',
    mapName: ranked ? 'Glacier Spire' : 'Factory Belts',
    advancedPhysics: false,
    ranked,
    playerCount: group.length,
    maxPlayers: 4,
    isPrivate: false,
    players: formedPlayers,
    chat: [
      {
        id: `q-${Date.now()}`,
        sender: 'System',
        text:
          group.length === 1
            ? 'Solo start — bots fill the other seats. This match is not rated.'
            : ranked
              ? 'Ranked queue match formed. Ratings are on the line.'
              : 'Quick play match formed.',
        time: new Date().toTimeString().slice(0, 5),
      },
    ],
  };
  lobbies.set(code, room);

  for (const e of group) {
    const meta = metaByConnId(e.connId);
    if (!meta) continue;
    meta.roomCode = code;
    meta.spectating = false;
    meta.ws.send(JSON.stringify({ type: 'queue:matched', room }));
    meta.ws.send(
      JSON.stringify({ type: 'lobby:state', room, selfId: meta.playerId })
    );
  }
  broadcastRoom(code, { type: 'lobby:started', room });
  startRoomMatch(room);
}

// One tick per second: form what can be formed, then tell everyone
// still waiting where they stand.
setInterval(() => {
  for (const group of matchmaking.poll(Date.now())) {
    formQueuedMatch(group);
  }
  for (const e of matchmaking.entries()) {
    sendToConn(e.connId, {
      type: 'queue:waiting',
      ranked: e.ranked,
      position: matchmaking.positionOf(e.connId),
      poolSize: matchmaking.poolSize(e.ranked),
    });
  }
}, 1000);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // API Routes
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      lobbies: lobbies.size,
      spectatorJoins: spectatorStats.joins,
      spectatorChatSends: spectatorStats.chatSends,
    });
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
    const canon = canonicalHandle(req.params.handle) ?? req.params.handle;
    const profile = getOrCreateProfile(canon);
    res.json({ ...profile, staff: staffFlagFor(profile.handle) });
  });

  // Claim a handle (plan §6 identity): the first client to claim a
  // handle gets a secret token; only that token can write the profile
  // afterwards. The token is returned exactly once, here or on the
  // first profile post for an unclaimed handle.
  app.post('/api/profile/claim', (req, res) => {
    const raw = String((req.body as { handle?: string })?.handle ?? '');
    // Name rules at claim time (design §4.3 + A.1): length,
    // profanity, and the [KNOB] reservation — a refused claim
    // creates nothing, so the handle stays exactly as available
    // as it was before the attempt.
    const verdict = nameVerdictFor(raw);
    if (!verdict.ok) {
      res
        .status(verdict.reason === 'staff' ? 403 : 400)
        .json({ error: verdict.message });
      return;
    }
    // Claiming adopts the handle's existing profile bucket as-is
    // (design §4.3): a guest's accumulated record under this name
    // becomes the claimant's, first-seen casing preserved.
    const handle = canonicalHandle(raw) ?? verdict.name;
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
    // Name rules apply to profile writes too (design §4.3): this
    // endpoint auto-claims on first write, so it is a claim path.
    const verdict = nameVerdictFor(String(incoming.handle));
    if (!verdict.ok) {
      res
        .status(verdict.reason === 'staff' ? 403 : 400)
        .json({ error: verdict.message });
      return;
    }
    const handle = canonicalHandle(String(incoming.handle)) ?? verdict.name;
    const current = getOrCreateProfile(handle);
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
    const out = { ...updated, staff: staffFlagFor(updated.handle) };
    res.json(newClaimToken ? { ...out, claimToken: newClaimToken } : out);
  });

  // Ranking board (plan §6): a pure derivation from the recorded
  // match log. Public to read — ratings are public — while every write
  // path that feeds it stays server-side.
  app.get('/api/leaderboard', (req, res) => {
    const matches = rankingDb.listMatches(seasonNow);
    const weeklyMap = getWeeklyRankedMap();
    const handle =
      typeof req.query.handle === 'string' ? req.query.handle : null;
    const withStaff = <T extends { handle: string }>(
      entry: T
    ): T & { staff: boolean } => ({
      ...entry,
      staff: staffFlagFor(entry.handle),
    });
    res.json({
      season: seasonNow,
      placementMatches: PLACEMENT_MATCHES,
      global: buildGlobalBoard(matches, seasonNow).map(withStaff),
      weekly: {
        mapName: weeklyMap.name,
        entries: buildWeeklyBoard(matches, weeklyMap.name).map(withStaff),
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

  // Server replays (plan §7-P3): recorded by the authoritative sim
  // itself, so — unlike the client clips above — no client produced
  // or could edit them. Summaries are cheap; frames come per id.
  app.get('/api/replays/server', (_req, res) => {
    res.json(rankingDb.listServerReplaySummaries());
  });

  app.get('/api/replays/server/:id', (req, res) => {
    const replay = rankingDb.getServerReplay(req.params.id);
    if (!replay) {
      res.status(404).json({ error: 'Replay not found' });
      return;
    }
    res.json(replay);
  });

  app.get('/api/lobbies', (_req, res) => {
    const list = Array.from(lobbies.values())
      .filter((l) => !l.isPrivate)
      .map((l) => ({
        ...l,
        live: roomMatches.has(l.code),
        spectatorCount: spectatorCount(l.code),
      }));
    res.json(list);
  });

  app.post('/api/lobbies', (req, res) => {
    const body = req.body as Partial<LobbyRoomSummary> & {
      claimToken?: string;
    };
    // The host's name passes the same rules as every entry point
    // (design §4.3): a claimed name demands its token here too.
    const verdict = nameVerdictFor(String(body.host || ''));
    if (!verdict.ok) {
      res
        .status(verdict.reason === 'staff' ? 403 : 400)
        .json({ error: verdict.message });
      return;
    }
    const hostName = canonicalHandle(String(body.host || '')) ?? verdict.name;
    const hostClaimed = isClaimedHandle(hostName);
    if (hostClaimed && !claimTokenValid(hostName, body.claimToken)) {
      res.status(400).json({ error: CLAIMED_NAME_MESSAGE });
      return;
    }
    const hostStaffRefusal = unclaimedStaffNameRefusal(hostName);
    if (hostStaffRefusal) {
      res.status(403).json({ error: hostStaffRefusal });
      return;
    }
    const code = `KNOB-${Math.floor(1000 + Math.random() * 9000)}`;
    const room: LobbyRoomSummary = {
      code,
      name: (body.name || `${hostName}'s Room`).slice(0, 40),
      host: hostName,
      region: SERVER_REGION,
      skillRange: body.ranked ? 'Skill Matched' : 'Open / Casual',
      mode: body.mode || 'classic',
      mapId: body.mapId || 'glacier-spire',
      mapName: body.mapName || 'Glacier Spire',
      advancedPhysics: Boolean(body.advancedPhysics),
      ranked: Boolean(body.ranked),
      playerCount: 1,
      maxPlayers: 4,
      isPrivate: Boolean(body.isPrivate),
      players: [{ id: `host-${Date.now()}`, name: hostName, displayName: hostName, color: '#F59E0B', ready: true, claimed: hostClaimed, staff: staffFlagFor(hostName) }],
      chat: [{ id: `init-${Date.now()}`, sender: 'System', text: `Room ${code} created.`, time: new Date().toTimeString().slice(0, 5) }],
    };
    lobbies.set(code, room);
    res.json(room);
  });

  // Retired in P3: this endpoint used to fabricate a room instantly
  // and call it a match. Matchmaking is the live WebSocket queue now
  // (queue:join / queue:leave); the route stays only to say so.
  app.post('/api/matchmake', (_req, res) => {
    res.status(410).json({
      error:
        'Matchmaking moved to the public WebSocket queue (queue:join). This stub is retired.',
      queue: {
        ranked: matchmaking.poolSize(true),
        casual: matchmaking.poolSize(false),
      },
    });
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
      spectating: false,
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

      // Plan §4.7: net-debug ping. Echo the client's timestamp straight
      // back so it can measure RTT; needs no room and is never throttled.
      if (msg.type === 'net:ping') {
        ws.send(JSON.stringify({ type: 'net:pong', t: msg.t }));
        return;
      }

      if (msg.type === 'lobby:join') {
        const code = String(msg.code || '').toUpperCase();
        // Name rules at the door (design §4.3): validated, never
        // sliced into validity; a claimed name demands its token
        // before the connection is attached to the room at all.
        const verdict = nameVerdictFor(String(msg.name || ''));
        if (!verdict.ok) {
          ws.send(
            JSON.stringify({ type: 'lobby:error', error: verdict.message })
          );
          return;
        }
        const name = canonicalHandle(verdict.name) ?? verdict.name;
        const claimed = isClaimedHandle(name);
        if (claimed && !claimTokenValid(name, msg.claimToken)) {
          ws.send(
            JSON.stringify({
              type: 'lobby:error',
              error: CLAIMED_NAME_MESSAGE,
            })
          );
          return;
        }
        const joinStaffRefusal = unclaimedStaffNameRefusal(name);
        if (joinStaffRefusal) {
          ws.send(
            JSON.stringify({ type: 'lobby:error', error: joinStaffRefusal })
          );
          return;
        }
        const profile = getOrCreateProfile(name);
        const requestedColor = String(msg.color || '');
        const color = claimed
          ? profile.loadout.color
          : (PERSONAL_COLORS as readonly string[]).includes(requestedColor)
            ? requestedColor
            : profile.loadout.color;
        const sessionId =
          typeof msg.sessionId === 'string' && msg.sessionId
            ? msg.sessionId
            : undefined;
        meta.roomCode = code;
        meta.playerName = name;

        const room = lobbies.get(code);
        if (room) {
          const placeholderIdx = room.players.findIndex(
            (p) => p.id.startsWith('host-') || p.id.startsWith('mm-')
          );
          const replacingPlaceholder =
            placeholderIdx >= 0 &&
            room.players[placeholderIdx].name === name;
          // Display suffixes (design §4.3): the taken list is the
          // room's other players — never the joiner themselves,
          // never the placeholder they are about to replace.
          const taken = room.players
            .filter(
              (p, i) =>
                p.id !== meta.playerId &&
                !(replacingPlaceholder && i === placeholderIdx)
            )
            .map((p) => p.displayName ?? p.name);
          const identity = {
            name,
            displayName: displayNameFor(name, taken),
            color,
            ready: true,
            claimed,
            sessionId,
            staff: staffFlagFor(name),
          };
          if (replacingPlaceholder) {
            room.players[placeholderIdx] = { id: meta.playerId, ...identity };
          } else if (!room.players.some((p) => p.id === meta.playerId)) {
            if (room.players.length < room.maxPlayers) {
              room.players.push({ id: meta.playerId, ...identity });
            }
          } else {
            const self = room.players.find((p) => p.id === meta.playerId);
            if (self) Object.assign(self, identity);
          }
          room.playerCount = room.players.length;
          ws.send(JSON.stringify({ type: 'lobby:state', room, selfId: meta.playerId }));
          broadcastRoom(code, { type: 'lobby:state', room }, ws);
          // Rejoining while a match is live reclaims the seat (the AI
          // has been holding it since the grace period expired) —
          // claimed seats only with the token verified above, guest
          // seats only from the same browser session (design §4.3).
          const live = roomMatches.get(code);
          if (live) {
            const seat = live.match.rebindSeat(name, meta.playerId, {
              tokenValid: claimed,
              sessionId,
            });
            if (seat) sendMatchBegin(code, live, meta.playerId, seat.stateId, true);
          }
        } else {
          ws.send(JSON.stringify({ type: 'lobby:error', error: `Room ${code} not found` }));
        }
      } else if (msg.type === 'lobby:chat' && meta.roomCode) {
        // Room chat is for everyone attached to the room — players AND
        // spectators. A spectator's attachment is meta.roomCode plus the
        // spectating flag; holding no seat never blocked this handler,
        // but until the 2026-12-05 chunk the spectator client had no
        // chat input while watching a match, so in practice spectator
        // chat silently went nowhere. Entries from spectators are
        // flagged so clients can badge them, and sends are counted
        // (spectatorStats) so spectating leaves evidence.
        const room = lobbies.get(meta.roomCode);
        if (!room) return;
        const { clean, flagged } = filterProfanity(String(msg.text || ''));
        if (!clean) return;
        const entry = {
          id: `c-${Date.now()}`,
          sender: meta.playerName,
          // Masked words become exactly **** and nothing else is
          // added (design A.2 — the old " (moderated)" suffix is gone).
          text: clean,
          time: new Date().toTimeString().slice(0, 5),
          spectator: meta.spectating,
          staff:
            room.players.find((p) => p.id === meta.playerId)?.staff ===
            true,
        };
        room.chat.push(entry);
        if (room.chat.length > 30) room.chat.shift();
        if (meta.spectating) {
          spectatorStats.chatSends += 1;
          console.log(
            `[knob] spectator chat room=${meta.roomCode} name=${meta.playerName} sends=${spectatorStats.chatSends}`
          );
        }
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
        // Spectators hold no seat, so setInput finds nothing for them:
        // a spectator's inputs are a no-op by construction.
        const live = roomMatches.get(meta.roomCode);
        if (live) {
          live.match.setInput(
            meta.playerId,
            sanitizeInput(msg.input),
            typeof msg.seq === 'number' ? msg.seq : 0
          );
        }
      } else if (msg.type === 'queue:join') {
        // Public matchmaking (plan §7-P3). MMR comes from the
        // server's own profile for the handle — the client only
        // says who it is and which pool it wants. Name rules apply
        // here too (design §4.3): validated, never sliced into
        // validity, and a claimed handle demands its token.
        const verdict = nameVerdictFor(
          String(msg.name || meta.playerName || '')
        );
        if (!verdict.ok) {
          ws.send(
            JSON.stringify({ type: 'lobby:error', error: verdict.message })
          );
          return;
        }
        const handle = canonicalHandle(verdict.name) ?? verdict.name;
        const claimed = isClaimedHandle(handle);
        if (claimed && !claimTokenValid(handle, msg.claimToken)) {
          ws.send(
            JSON.stringify({
              type: 'lobby:error',
              error: CLAIMED_NAME_MESSAGE,
            })
          );
          return;
        }
        const queueStaffRefusal = unclaimedStaffNameRefusal(handle);
        if (queueStaffRefusal) {
          ws.send(
            JSON.stringify({ type: 'lobby:error', error: queueStaffRefusal })
          );
          return;
        }
        const ranked = msg.ranked === true;
        meta.playerName = handle;
        const profile = getOrCreateProfile(handle);
        // Colour: a claimed profile's colour is its stored loadout;
        // a guest's is the colour they picked at the gate (checked
        // against the personal set), falling back to the profile.
        const requestedColor = String(msg.color || '');
        const color = claimed
          ? profile.loadout.color
          : (PERSONAL_COLORS as readonly string[]).includes(requestedColor)
            ? requestedColor
            : profile.loadout.color;
        matchmaking.join({
          connId: meta.playerId,
          handle,
          displayName: handle,
          claimed,
          sessionId:
            typeof msg.sessionId === 'string' && msg.sessionId
              ? msg.sessionId
              : undefined,
          staff: staffFlagFor(handle),
          color,
          mmr: profile.mmr,
          ranked,
          region: profile.region,
          joinedAt: Date.now(),
        });
        ws.send(
          JSON.stringify({
            type: 'queue:waiting',
            ranked,
            position: matchmaking.positionOf(meta.playerId),
            poolSize: matchmaking.poolSize(ranked),
          })
        );
      } else if (msg.type === 'queue:startBots') {
        // "Start with bots" escape hatch: a player who is the only
        // waiter in their pool can end the wait immediately with a
        // bot-filled match. takeSolo refuses when anyone else is in
        // the pool — normal pairing owns that case. A one-human match
        // is never rated (finishRoomMatch requires >= 2 humans), so
        // this is safe for the ranked pool too.
        const solo = matchmaking.takeSolo(meta.playerId);
        if (solo) formQueuedMatch(solo);
      } else if (msg.type === 'queue:leave') {
        matchmaking.leave(meta.playerId);
      } else if (msg.type === 'match:spectate') {
        // Spectator join (plan §7-P3): attach to the room's broadcasts
        // without taking a seat. The connection never enters
        // room.players, so it cannot be kicked as a player, cannot be
        // counted as one, and finishRoomMatch never scores it.
        const code = String(msg.code || '').toUpperCase();
        const room = lobbies.get(code);
        if (!room) {
          ws.send(
            JSON.stringify({ type: 'lobby:error', error: `Room ${code} not found` })
          );
          return;
        }
        const live = roomMatches.get(code);
        if (live?.match.seatByConnId(meta.playerId)) {
          // Already seated as a player here — a player is not a spectator.
          return;
        }
        matchmaking.leave(meta.playerId);
        meta.roomCode = code;
        meta.spectating = true;
        meta.playerName = String(msg.name || meta.playerName).slice(0, 20);
        spectatorStats.joins += 1;
        console.log(
          `[knob] spectator join room=${code} name=${meta.playerName} joins=${spectatorStats.joins}`
        );
        ws.send(
          JSON.stringify({ type: 'lobby:state', room, selfId: meta.playerId, spectating: true })
        );
        if (live) {
          // Mid-match join: the begin payload plus the current truth,
          // then the room's regular snapshot stream takes over.
          sendMatchBegin(code, live, meta.playerId, '', true, true);
        }
      }
    });

    ws.on('close', () => {
      const meta = wsClients.get(ws);
      if (meta) matchmaking.leave(meta.playerId);
      if (meta?.roomCode && !meta.spectating) {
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

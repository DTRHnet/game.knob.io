import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import { BUILTIN_MAPS, getDailyChallengeMap, getWeeklyRankedMap } from './src/game/maps';
import { resolveGeneratedLobbyMap } from './src/game/promotions';
import {
  applyMatchToMapStats,
  buildIdToName,
  buildNameToId,
  foldMapStats,
} from './src/game/mapstats';
import {
  aggregateMapRecords,
  mapBoardSelf,
  paginateMapBoard,
  MapBoardCache,
  MAP_PLACEMENT_MATCHES,
} from './src/game/mapboard';
import { RoomMatch } from './src/game/matchroom';
import { buildReplayFrame, sanitizeInput } from './src/game/netmatch';
import { MatchmakingQueue, type QueueEntry } from './src/game/matchmaking';
import { QueueRotation } from './src/game/rotation';
import { computeRankTier, filterProfanity, updateMmr } from './src/game/physics';
import { mergeClientProfilePost, SERVER_REGION } from './src/game/profile';
import { GAME_VERSION } from './src/game/version';
import {
  CLAIMED_NAME_MESSAGE,
  PERSONAL_COLORS,
  STAFF_NAME_UNCLAIMED_MESSAGE,
  containsStaffTag,
  displayNameFor,
  findHandleKey,
  isStaffHandle,
  suggestName,
  validatePlayerName,
  type NameVerdict,
} from './src/game/names';
import { fileURLToPath } from 'node:url';
import { RankingDb, type AccountCredential } from './src/game/rankingdb';
import {
  AttemptLimiter,
  INVALID_EMAIL_MESSAGE,
  LOGIN_FAILED_MESSAGE,
  RESET_CODE_FAILED_MESSAGE,
  RESET_CODE_TTL_MS,
  TOO_MANY_ATTEMPTS_MESSAGE,
  generateResetCode,
  hashPassword,
  hashResetCode,
  isValidEmail,
  maskEmail,
  passwordProblem,
  resetCodeMatches,
  verifyPassword,
} from './src/game/passwords';
import { sendMail } from './src/game/mailer';
import {
  CG_GAME_ID_PLACEHOLDER,
  fetchCgJwks,
  verifyCgToken,
  type CgTokenPayload,
} from './src/game/crazygames';
import {
  PLACEMENT_MATCHES,
  buildGlobalBoard,
  buildRecordedMatch,
  buildWeeklyBoard,
  softResetMmr,
  summarizeHandle,
} from './src/game/ranking';
import {
  parseSeasonNumber,
  seasonForDate,
  seasonMetaForName,
} from './src/game/seasons';
import {
  adminAuthState,
  performRollover,
  previewRollover,
} from './src/game/rollover';
import { ArenaMap, LobbyPlayer, LobbyRoomSummary, PlayerProfile, ReplayClip, ReplayFrame, ServerReplaySummary } from './src/game/types';

const PORT = Number(process.env.PORT) || 3000;
const DATA_FILE = path.resolve(process.cwd(), '.knob_store.json');

interface StoreData {
  maps: ArenaMap[];
  profiles: Record<string, PlayerProfile>;
  /** sha256 hashes of per-handle claim tokens (plan §6 identity),
   *  one entry per browser the account is signed in on (F1b). The
   *  tokens themselves are only ever held by the browsers. */
  profileSecrets: Record<string, string[]>;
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
      // Stores written before F1b hold ONE hash per handle; tokens
      // are per-browser lists now — wrap the legacy hash, lose nothing.
      for (const [handle, value] of Object.entries(parsed.profileSecrets)) {
        if (typeof value === 'string') {
          (parsed.profileSecrets as Record<string, unknown>)[handle] = [value];
        }
      }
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

// Per-map board memo (F3; CrazyGames spec §3.4): a cache of the pure
// log derivation in mapboard.ts, invalidated by the log's own
// high-water mark — never a second source of truth.
const mapBoardCache = new MapBoardCache();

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

// Account credentials (F1b): password hashes + recovery emails,
// in their own store — never part of a profile document, never
// served in any payload (the masked hint is the only way back out,
// and only to a token-holding browser; see /api/profile/account).
const credentials: Record<string, AccountCredential> =
  rankingDb.loadCredentials();

function persistCredential(handle: string): void {
  const c = credentials[handle];
  if (c) rankingDb.saveCredential(handle, c);
}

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

/**
 * F4 — seasons are a function of the calendar. The stored
 * season is the exactly-once guard: when the calendar says a
 * later season than the store, the rollover core archives the
 * finished season, soft-resets MMRs and advances the store,
 * once. Called at boot, on leaderboard reads and at the top of
 * match finishing, so the boundary is crossed by ordinary
 * traffic — nobody has to remember an endpoint. The calendar
 * never moves the store backwards (clock skew keeps the
 * stored season).
 */
function syncSeasonWithCalendar(now: Date = new Date()): string {
  const calendar = seasonForDate(now);
  const stored = rankingDb.currentSeason();
  if (calendar.name === stored) {
    seasonNow = stored;
    return seasonNow;
  }
  if (calendar.number < (parseSeasonNumber(stored) ?? 0)) {
    console.warn(
      `Knob.io season sync: calendar says ${calendar.name} but the store is on ${stored}; keeping the stored season`
    );
    seasonNow = stored;
    return seasonNow;
  }
  const result = performRollover({
    db: rankingDb,
    profiles: store.profiles,
    saveProfile: persistProfile,
    finishedSeason: stored,
    nextSeason: calendar.name,
    now,
  });
  if (result.ok) {
    saveStore(store);
    seasonNow = calendar.name;
    console.log(
      `Knob.io season rollover: ${result.finishedSeason} -> ${result.season} (calendar sync; archived ${result.archived} standing(s), reset ${result.profilesReset} profile(s))`
    );
  }
  return seasonNow;
}

syncSeasonWithCalendar();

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
  return (store.profileSecrets[canon] ?? []).length > 0;
}

/** Server-attested staff flag: allowlisted AND claimed. Computed
 *  at serve time, never stored, never trusted from a client. */
function staffFlagFor(handle: string): boolean {
  const canon = canonicalHandle(handle) ?? handle;
  return isStaffHandle(canon, isClaimedHandle(canon), STAFF_ALLOWLIST);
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
    !isClaimedHandle(canon)
  ) {
    return STAFF_NAME_UNCLAIMED_MESSAGE;
  }
  return null;
}

/** Verify a presented claim token against a handle's secret. */
function claimTokenValid(handle: string, presented: unknown): boolean {
  if (typeof presented !== 'string' || !presented) return false;
  const canon = canonicalHandle(handle) ?? handle;
  const presentedHash = hashClaimToken(presented);
  const presentedBuf = Buffer.from(presentedHash);
  return (store.profileSecrets[canon] ?? []).some((secret) => {
    const secretBuf = Buffer.from(secret);
    return (
      secretBuf.length === presentedBuf.length &&
      timingSafeEqual(secretBuf, presentedBuf)
    );
  });
}

/** Issue a fresh claim token for one browser and remember only
 *  its hash. Other browsers' tokens keep working (F1b). */
function issueClaimToken(handle: string): string {
  const token = randomBytes(24).toString('hex');
  const list = store.profileSecrets[handle] ?? [];
  list.push(hashClaimToken(token));
  store.profileSecrets[handle] = list;
  saveStore(store);
  persistSecret(handle);
  return token;
}

/** Replace EVERY token for a handle with one fresh token — the
 *  password-reset rotation: all other browsers are signed out. */
function rotateAllClaimTokens(handle: string): string {
  const token = randomBytes(24).toString('hex');
  store.profileSecrets[handle] = [hashClaimToken(token)];
  saveStore(store);
  persistSecret(handle);
  return token;
}

// ── Account credentials (F1b) ────────────────────────────────────

function credentialFor(handle: string): AccountCredential | null {
  const canon = canonicalHandle(handle) ?? handle;
  return credentials[canon] ?? null;
}

function hasPasswordFor(handle: string): boolean {
  return Boolean(credentialFor(handle)?.passwordHash);
}

/** A recovery email from a request body: undefined = not provided,
 *  null = provided but invalid, string = the trimmed address. */
function bodyEmail(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (!isValidEmail(value)) return null;
  return (value as string).trim();
}

// Login + reset attempts are rate-limited per name and per IP
// (passwords.ts AttemptLimiter; in-memory windows are minutes).
const loginNameLimiter = new AttemptLimiter(5, 10 * 60 * 1000);
const loginIpLimiter = new AttemptLimiter(20, 10 * 60 * 1000);
const resetNameLimiter = new AttemptLimiter(3, 60 * 60 * 1000);
const resetIpLimiter = new AttemptLimiter(10, 60 * 60 * 1000);

// ── CrazyGames account links (CG-A) ─────────────────────────────

const linkIpLimiter = new AttemptLimiter(20, 10 * 60 * 1000);
const linkUserLimiter = new AttemptLimiter(15, 10 * 60 * 1000);

/**
 * The ONE config value for CrazyGames linking: the game's CG ID,
 * set via env KNOB_CG_GAME_ID (a systemd drop-in in production).
 * Until Kev registers the game in the developer portal and the
 * real ID is dropped in, this is the placeholder — and production
 * tokens fail the strict gameId check in verifyCgToken, by design:
 * nothing about production linking is claimed until then.
 */
const CG_GAME_ID = process.env.KNOB_CG_GAME_ID || CG_GAME_ID_PLACEHOLDER;

/**
 * Verification keys: the IN_GAME_AUTH JWKS from
 * userportal.crazygames.com (docs review 2026-12-07 — the old
 * sdk.crazygames.com/publicKey.json PEM is the deprecated LEGACY
 * key and is not used). Cached; re-fetched once on a verification
 * failure in case the key set rotated. Test seam: when
 * KNOB_CG_JWKS_FILE names a JWKS JSON file, keys come from disk.
 * Production leaves it unset.
 */
const CG_JWKS_FILE = process.env.KNOB_CG_JWKS_FILE || '';
let cgJwksCache: Awaited<ReturnType<typeof fetchCgJwks>> | null = null;

async function cgJwks(
  forceRefresh = false
): Promise<Awaited<ReturnType<typeof fetchCgJwks>>> {
  if (CG_JWKS_FILE) {
    if (!cgJwksCache) {
      cgJwksCache = JSON.parse(fs.readFileSync(CG_JWKS_FILE, 'utf8'));
    }
    return cgJwksCache as Awaited<ReturnType<typeof fetchCgJwks>>;
  }
  if (!cgJwksCache || forceRefresh) {
    cgJwksCache = await fetchCgJwks();
  }
  return cgJwksCache;
}

/**
 * The handle a presented claim token belongs to, or null — the
 * link flow's possession proof (spec §2.3). The token is checked
 * against every handle's stored hashes, timing-safe per compare.
 */
function findHandleByClaimToken(presented: string): string | null {
  if (!presented) return null;
  const presentedBuf = Buffer.from(hashClaimToken(presented));
  for (const [handle, secrets] of Object.entries(store.profileSecrets)) {
    for (const secret of secrets) {
      const secretBuf = Buffer.from(secret);
      if (
        secretBuf.length === presentedBuf.length &&
        timingSafeEqual(secretBuf, presentedBuf)
      ) {
        return handle;
      }
    }
  }
  return null;
}

/**
 * Rated history for the both-histories rule: rated matches in ANY
 * season count — a record is a record, whenever it was earned.
 */
function handleHasRatedHistory(handle: string): boolean {
  const matches = rankingDb.listMatches();
  const seasons = new Set<string>([seasonNow]);
  for (const m of matches) if (m.season) seasons.add(m.season);
  for (const season of seasons) {
    if (summarizeHandle(matches, season, handle).ratedMatches > 0) return true;
  }
  return false;
}

/**
 * Server-attested CrazyGames display identity for a handle, copied
 * from its verified link — never from anything a client sends.
 * Display only; records key on the handle.
 */
function cgDisplayFor(handle: string): {
  cgUsername?: string;
  cgAvatarUrl?: string;
} {
  const link = rankingDb.getLinkByHandle(handle);
  if (!link || !link.cgUsername) return {};
  return {
    cgUsername: link.cgUsername,
    ...(link.cgAvatarUrl ? { cgAvatarUrl: link.cgAvatarUrl } : {}),
  };
}

/** The decorated profile payload the link endpoint answers with —
 *  the same shape the profile GET serves. */
function linkProfilePayload(handle: string) {
  return {
    ...store.profiles[handle],
    staff: staffFlagFor(handle),
    staffSkin: staffFlagFor(handle),
    claimed: isClaimedHandle(handle),
    hasPassword: hasPasswordFor(handle),
  };
}

/**
 * Candidate handles for an auto-created link (spec §2.3), best
 * first: the CG username itself, then numeric suffixes, then
 * generated names. The winner must pass the name rules AND be
 * unclaimed — no profile under that handle at all. An unclaimed
 * guest bucket is NOT adopted: its record belongs to a stranger
 * until they prove possession with its claim token (case 3).
 */
function pickCgHandle(username: string): string | null {
  const base = String(username ?? '').trim().slice(0, 16);
  const candidates: string[] = [];
  if (base) {
    candidates.push(base);
    for (let i = 2; i <= 98; i++) {
      const suffix = String(i);
      candidates.push(base.slice(0, 16 - suffix.length) + suffix);
    }
  }
  for (let i = 0; i < 8; i++) candidates.push(suggestName());
  for (const candidate of candidates) {
    const verdict = validatePlayerName(candidate, {
      staffAllowlist: STAFF_ALLOWLIST,
    });
    if (!verdict.ok) continue;
    if (canonicalHandle(verdict.name)) continue;
    return verdict.name;
  }
  return null;
}

// Reset-code lifetime: fifteen minutes in production; the env
// override exists so tests can exercise the expiry path without
// waiting (same seam style as KNOB_MAIL_CAPTURE_FILE).
const RESET_CODE_TTL =
  Number(process.env.KNOB_RESET_CODE_TTL_MS) || RESET_CODE_TTL_MS;
// A throwaway hash so a login attempt for an unknown or
// passwordless account costs the same scrypt as a real one —
// the failure stays uniform in timing as well as in copy.
const DUMMY_PASSWORD_HASH = hashPassword('not-a-real-password');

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
    resolveGeneratedLobbyMap(room.mapId, room.mode, room.advancedPhysics) ??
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
  // F4: a match is scored in the season in force when it
  // finishes — cross the boundary (archive + soft reset)
  // before this match's MMR moves, never mid-scoring.
  syncSeasonWithCalendar();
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
// starts a real match in it. Ranked groups play classic and casual
// groups play arcade; the arena is drawn by the queue rotation
// (Phase Rot): ranked draws across the ranked pool with Glacier
// Spire weighted as a fresh session's opener, casual draws across
// the casual pool plus the daily procedural arena as a guest slot,
// and no player repeats an arena back-to-back where the pool has
// an alternative. Bots backfill the remaining seats inside
// RoomMatch, as in P1.

const matchmaking = new MatchmakingQueue();
const queueRotation = new QueueRotation();

function formQueuedMatch(group: QueueEntry[]): void {
  const ranked = group[0].ranked;
  const anchor = group[0];
  // Phase Rot: the arena is a rotation draw over the queue's pool,
  // recorded against every member so nobody repeats back-to-back.
  const pickedMap = queueRotation.pickForGroup(
    ranked,
    group.map((e) => ({ key: e.handle, sessionId: e.sessionId }))
  );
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
      staffSkin: e.staffSkin === true,
      cgUsername: e.cgUsername,
      cgAvatarUrl: e.cgAvatarUrl,
    };
  });
  const room: LobbyRoomSummary = {
    code,
    name: ranked ? 'Ranked Queue — Classic' : 'Quick Play — Arcade',
    host: anchor.handle,
    region: anchor.region,
    skillRange: ranked ? 'Skill Matched' : 'Open / Casual',
    mode: ranked ? 'classic' : 'arcade',
    mapId: pickedMap.id,
    mapName: pickedMap.name,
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

  // Portal CORS (CG-A): the CrazyGames-hosted build calls this API
  // cross-origin. Only CrazyGames origins (any subdomain, https)
  // are allowed, plus any explicit local-test origins in
  // KNOB_CORS_EXTRA_ORIGINS. Auth stays header/body-token based —
  // no cookies are introduced, and no other origin gets anything.
  const cgOriginRe = /^https:\/\/([a-z0-9-]+\.)*crazygames\.com$/i;
  const corsExtraOrigins = (process.env.KNOB_CORS_EXTRA_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.use((req, res, next) => {
    const origin = req.header('Origin');
    if (
      origin &&
      req.path.startsWith('/api/') &&
      (cgOriginRe.test(origin) || corsExtraOrigins.includes(origin))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Knob-Token');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });


  // API Routes
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      version: GAME_VERSION,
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
    res.json({
      ...profile,
      staff: staffFlagFor(profile.handle),
      staffSkin: staffFlagFor(profile.handle),
      // F1b account state the client needs (gate prompt, login
      // copy). Booleans only — the recovery email itself is never
      // in this or any other payload.
      claimed: isClaimedHandle(profile.handle),
      hasPassword: hasPasswordFor(profile.handle),
    });
  });

  // Claim a handle (plan §6 identity): the first client to claim a
  // handle gets a secret token; only that token can write the profile
  // afterwards. The token is returned exactly once, here or on the
  // first profile post for an unclaimed handle.
  app.post('/api/profile/claim', (req, res) => {
    const body = (req.body ?? {}) as {
      handle?: string;
      password?: string;
      email?: string;
    };
    const raw = String(body.handle ?? '');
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
    if (isClaimedHandle(handle)) {
      res.status(409).json({ error: 'Handle already claimed' });
      return;
    }
    // F1b: a claim is an account, and an account gets a password.
    // Without one there is no way back into the name from another
    // browser — so a claim without a password is refused whole.
    const pwProblem = passwordProblem(body.password);
    if (pwProblem) {
      res.status(400).json({ error: pwProblem });
      return;
    }
    const email = bodyEmail(body.email);
    if (email === null) {
      res.status(400).json({ error: INVALID_EMAIL_MESSAGE });
      return;
    }
    credentials[handle] = {
      passwordHash: hashPassword(body.password as string),
      recoveryEmail: email ?? null,
      resetCodeHash: null,
      resetExpiresAt: null,
    };
    persistCredential(handle);
    getOrCreateProfile(handle);
    const token = issueClaimToken(handle);
    persistProfile(handle);
    res.json({ ok: true, handle, claimToken: token });
  });

  // Log in (F1b): name + password on ANY browser issues that
  // browser a fresh claim token. The failure is uniform — unknown
  // name, unclaimed name, passwordless account and wrong password
  // all read the same — and attempts are rate-limited per name
  // and per IP.
  app.post('/api/profile/login', (req, res) => {
    const body = (req.body ?? {}) as { handle?: string; password?: string };
    const raw = String(body.handle ?? '');
    const canon = canonicalHandle(raw) ?? raw.trim();
    const nameKey = `name:${canon.toLowerCase()}`;
    const ipKey = `ip:${req.ip ?? 'unknown'}`;
    if (!loginNameLimiter.try(nameKey) || !loginIpLimiter.try(ipKey)) {
      res.status(429).json({ error: TOO_MANY_ATTEMPTS_MESSAGE });
      return;
    }
    const cred = credentialFor(canon);
    const password = typeof body.password === 'string' ? body.password : '';
    const ok =
      cred?.passwordHash != null &&
      isClaimedHandle(canon) &&
      verifyPassword(password, cred.passwordHash);
    if (!ok) {
      // Spend the same scrypt on the failure paths that have no
      // real hash to check, so timing doesn't tell them apart.
      if (!cred?.passwordHash) verifyPassword(password, DUMMY_PASSWORD_HASH);
      res.status(401).json({ error: LOGIN_FAILED_MESSAGE });
      return;
    }
    loginNameLimiter.reset(nameKey);
    const handle = canonicalHandle(raw) as string;
    const token = issueClaimToken(handle);
    const profile = getOrCreateProfile(handle);
    res.json({
      ok: true,
      handle,
      claimToken: token,
      profile: {
        ...profile,
        staff: staffFlagFor(handle),
        staffSkin: staffFlagFor(handle),
        claimed: true,
        hasPassword: true,
      },
    });
  });

  // Set a password on an EXISTING claimed account (F1b): the
  // accounts claimed before passwords existed. The browser must
  // hold the claim token — that token is the proof this is the
  // owner's browser. An account that already has a password goes
  // through /api/profile/account (change) or the reset flow.
  app.post('/api/profile/set-password', (req, res) => {
    const body = (req.body ?? {}) as {
      handle?: string;
      claimToken?: string;
      password?: string;
      email?: string;
    };
    const raw = String(body.handle ?? '');
    const handle = canonicalHandle(raw) ?? raw.trim();
    if (!claimTokenValid(handle, body.claimToken)) {
      res.status(403).json({
        error:
          'That only works from the browser that holds this name\'s claim — open the game there, or log in if you already set a password.',
      });
      return;
    }
    if (hasPasswordFor(handle)) {
      res.status(409).json({
        error:
          'This account already has a password. Change it from your profile, or reset it by email.',
      });
      return;
    }
    const pwProblem = passwordProblem(body.password);
    if (pwProblem) {
      res.status(400).json({ error: pwProblem });
      return;
    }
    const email = bodyEmail(body.email);
    if (email === null) {
      res.status(400).json({ error: INVALID_EMAIL_MESSAGE });
      return;
    }
    const existing = credentialFor(handle);
    credentials[handle] = {
      passwordHash: hashPassword(body.password as string),
      recoveryEmail: email ?? existing?.recoveryEmail ?? null,
      resetCodeHash: existing?.resetCodeHash ?? null,
      resetExpiresAt: existing?.resetExpiresAt ?? null,
    };
    persistCredential(handle);
    res.json({
      ok: true,
      handle,
      hasPassword: true,
      recoveryEmailHint: credentials[handle].recoveryEmail
        ? maskEmail(credentials[handle].recoveryEmail as string)
        : null,
    });
  });

  // The account surface (F1b): token-holding browsers read the
  // account state (masked email hint only) and update it — set or
  // clear the recovery email, change the password. A password
  // change keeps THIS browser's token and rotates every other
  // browser out, like the reset flow.
  app.post('/api/profile/account', (req, res) => {
    const body = (req.body ?? {}) as {
      handle?: string;
      claimToken?: string;
      email?: string;
      newPassword?: string;
    };
    const raw = String(body.handle ?? '');
    const handle = canonicalHandle(raw) ?? raw.trim();
    if (!claimTokenValid(handle, body.claimToken)) {
      res.status(403).json({
        error: 'That only works from a browser signed in to this name.',
      });
      return;
    }
    const cred: AccountCredential = credentials[handle] ?? {
      passwordHash: null,
      recoveryEmail: null,
      resetCodeHash: null,
      resetExpiresAt: null,
    };
    if (body.email !== undefined) {
      if (body.email === '') {
        cred.recoveryEmail = null;
      } else {
        const email = bodyEmail(body.email);
        if (email === null || email === undefined) {
          res.status(400).json({ error: INVALID_EMAIL_MESSAGE });
          return;
        }
        cred.recoveryEmail = email;
      }
      credentials[handle] = cred;
      persistCredential(handle);
    }
    if (body.newPassword !== undefined) {
      const pwProblem = passwordProblem(body.newPassword);
      if (pwProblem) {
        res.status(400).json({ error: pwProblem });
        return;
      }
      cred.passwordHash = hashPassword(body.newPassword);
      credentials[handle] = cred;
      persistCredential(handle);
      // Rotate every OTHER browser out; this one keeps its token.
      store.profileSecrets[handle] = [
        hashClaimToken(body.claimToken as string),
      ];
      saveStore(store);
      persistSecret(handle);
    }
    res.json({
      ok: true,
      handle,
      hasPassword: Boolean(cred.passwordHash),
      recoveryEmailHint: cred.recoveryEmail
        ? maskEmail(cred.recoveryEmail)
        : null,
    });
  });

  // Password reset (F1b): the recovery email is the only way back
  // when both password and tokens are gone. Request answers are
  // uniform (no account oracle); the code is one-time, hashed at
  // rest and lives fifteen minutes.
  app.post('/api/profile/reset-request', async (req, res) => {
    const body = (req.body ?? {}) as { handle?: string };
    const raw = String(body.handle ?? '');
    const canon = canonicalHandle(raw) ?? raw.trim();
    const nameKey = `name:${canon.toLowerCase()}`;
    const ipKey = `ip:${req.ip ?? 'unknown'}`;
    if (!resetNameLimiter.try(nameKey) || !resetIpLimiter.try(ipKey)) {
      res.status(429).json({ error: TOO_MANY_ATTEMPTS_MESSAGE });
      return;
    }
    res.json({
      ok: true,
      message:
        'If that account has a recovery email, a reset code is on its way.',
    });
    const cred = credentialFor(canon);
    if (!cred?.recoveryEmail || !isClaimedHandle(canon)) return;
    const code = generateResetCode();
    cred.resetCodeHash = hashResetCode(code);
    cred.resetExpiresAt = Date.now() + RESET_CODE_TTL;
    credentials[canon] = cred;
    persistCredential(canon);
    try {
      await sendMail({
        to: cred.recoveryEmail,
        subject: 'Your knob.io password reset code',
        text: [
          `Hi ${canon},`,
          '',
          `Your knob.io password reset code is ${code}.`,
          'It works once and expires in 15 minutes.',
          '',
          "If you didn't ask for this, ignore this email — your",
          'password has not changed.',
        ].join('\n'),
      });
    } catch (err) {
      // The answer stays uniform; the failure is the operator's
      // problem, and neither the code nor the address is logged.
      console.error(
        `Knob.io reset mail failed for ${canon}:`,
        err instanceof Error ? err.message : err
      );
    }
  });

  app.post('/api/profile/reset', (req, res) => {
    const body = (req.body ?? {}) as {
      handle?: string;
      code?: string;
      newPassword?: string;
    };
    const pwProblem = passwordProblem(body.newPassword);
    if (pwProblem) {
      res.status(400).json({ error: pwProblem });
      return;
    }
    const raw = String(body.handle ?? '');
    const canon = canonicalHandle(raw) ?? raw.trim();
    const cred = credentialFor(canon);
    const code = typeof body.code === 'string' ? body.code : '';
    if (
      !cred?.resetCodeHash ||
      cred.resetExpiresAt == null ||
      Date.now() > cred.resetExpiresAt ||
      !resetCodeMatches(code, cred.resetCodeHash)
    ) {
      res.status(401).json({ error: RESET_CODE_FAILED_MESSAGE });
      return;
    }
    cred.passwordHash = hashPassword(body.newPassword as string);
    cred.resetCodeHash = null;
    cred.resetExpiresAt = null;
    credentials[canon] = cred;
    persistCredential(canon);
    // Every other browser is signed out; this one gets the only
    // fresh token.
    const token = rotateAllClaimTokens(canon);
    res.json({ ok: true, handle: canon, claimToken: token });
  });


  // The CrazyGames link endpoint (CG-A; spec §2.3). Possession of
  // BOTH credentials — a server-verified CG token and, for an
  // existing handle, its claim token — is what links an account.
  // Every verification failure returns the same response (no
  // oracle); the CG token is never stored; only the link row and
  // (where issued) claim-token hashes persist.
  const LINK_VERIFY_FAILED =
    'That CrazyGames sign-in could not be verified. Try again from the portal.';
  app.post('/api/profile/link-crazygames', async (req, res) => {
    const ipKey = `ip:${req.ip ?? 'unknown'}`;
    if (!linkIpLimiter.try(ipKey)) {
      res.status(429).json({ error: TOO_MANY_ATTEMPTS_MESSAGE });
      return;
    }
    const body = (req.body ?? {}) as { cgToken?: string; claimToken?: string };
    let payload: CgTokenPayload;
    try {
      const jwks = await cgJwks();
      try {
        payload = verifyCgToken(body.cgToken, jwks, CG_GAME_ID);
      } catch {
        // One re-fetch + retry: the JWKS may have rotated (a new
        // kid this server has not cached yet).
        payload = verifyCgToken(body.cgToken, await cgJwks(true), CG_GAME_ID);
      }
    } catch {
      res.status(401).json({ error: LINK_VERIFY_FAILED });
      return;
    }
    if (!linkUserLimiter.try(`cg:${payload.userId}`)) {
      res.status(429).json({ error: TOO_MANY_ATTEMPTS_MESSAGE });
      return;
    }
    const presentedClaim =
      typeof body.claimToken === 'string' ? body.claimToken : '';
    const presentedHandle = presentedClaim
      ? findHandleByClaimToken(presentedClaim)
      : null;

    const existing = rankingDb.getLinkByCgUser(payload.userId);
    if (existing) {
      rankingDb.updateLinkDisplay(
        payload.userId,
        payload.username,
        payload.profilePictureUrl
      );
      const canon = canonicalHandle(existing.handle) ?? existing.handle;
      if (
        presentedHandle &&
        (canonicalHandle(presentedHandle) ?? presentedHandle) !== canon
      ) {
        // Already linked, and this browser offered a DIFFERENT
        // established handle. When both carry rated history there
        // is no honest automatic answer (spec §2.3): refuse plainly
        // — records are never merged or rewritten automatically.
        if (
          handleHasRatedHistory(presentedHandle) &&
          handleHasRatedHistory(canon)
        ) {
          res.status(409).json({
            error:
              `This CrazyGames account is already linked to ${canon}, and ` +
              `${presentedHandle} has its own ranked record. The two records ` +
              'are never merged automatically — play on the linked name, or ' +
              'ask for help if you need a person to sort it out.',
            code: 'both-histories',
          });
          return;
        }
      }
      // Repeat launch / lost device: the link IS the identity, so
      // this browser gets a fresh claim token and every other
      // browser rotates out — the CG account is the recovery path.
      const claimToken = rotateAllClaimTokens(canon);
      res.json({
        ok: true,
        linked: 'existing',
        handle: canon,
        claimToken,
        profile: linkProfilePayload(canon),
      });
      return;
    }

    if (presentedClaim) {
      if (!presentedHandle) {
        res.status(400).json({
          error:
            'That saved sign-in for an existing name did not check out. ' +
            'You can keep playing as a guest, or link from the browser ' +
            'that holds the name.',
        });
        return;
      }
      const canon = canonicalHandle(presentedHandle) ?? presentedHandle;
      if (rankingDb.getLinkByHandle(canon)) {
        res.status(409).json({
          error: 'That name is already linked to a different CrazyGames account.',
          code: 'handle-linked',
        });
        return;
      }
      rankingDb.createLink({
        cgUserId: payload.userId,
        handle: canon,
        cgUsername: payload.username,
        cgAvatarUrl: payload.profilePictureUrl,
        linkedAt: new Date().toISOString(),
      });
      res.json({
        ok: true,
        linked: 'existing-handle',
        handle: canon,
        profile: linkProfilePayload(canon),
      });
      return;
    }

    // First contact: auto-create a claimed, linked profile from
    // the CG username. The CG account is the credential for it —
    // the 'existing' case above is its sign-in from now on.
    const handle = pickCgHandle(payload.username);
    if (!handle) {
      res.status(500).json({
        error: 'Could not create a name from your CrazyGames username — please try again.',
      });
      return;
    }
    getOrCreateProfile(handle);
    persistProfile(handle);
    const claimToken = issueClaimToken(handle);
    rankingDb.createLink({
      cgUserId: payload.userId,
      handle,
      cgUsername: payload.username,
      cgAvatarUrl: payload.profilePictureUrl,
      linkedAt: new Date().toISOString(),
    });
    res.json({
      ok: true,
      linked: 'created',
      handle,
      claimToken,
      profile: linkProfilePayload(handle),
    });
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
    const claimed = isClaimedHandle(handle);

    let newClaimToken: string | undefined;
    if (claimed) {
      if (!claimTokenValid(handle, presented)) {
        res.status(403).json({ error: 'Handle is claimed; a valid token is required' });
        return;
      }
    } else if (presented) {
      // First write carrying a token claims the handle with it.
      // (Legacy auto-claim path: such accounts have no password
      // until the owner sets one — F1b prompts them at the gate.)
      store.profileSecrets[handle] = [hashClaimToken(presented)];
      saveStore(store);
      persistSecret(handle);
    } else {
      // First write with no token claims the handle and issues one.
      newClaimToken = issueClaimToken(handle);
    }

    // Server-owned fields (MMR, tier, all stats) always come from the
    // stored profile — a client post can only move cosmetics/region.
    const updated = mergeClientProfilePost(current, incoming);
    store.profiles[updated.handle] = updated;
    saveStore(store);
    persistProfile(updated.handle);
    persistSecret(updated.handle);
    const out = {
      ...updated,
      staff: staffFlagFor(updated.handle),
      staffSkin: staffFlagFor(updated.handle),
      claimed: isClaimedHandle(updated.handle),
      hasPassword: hasPasswordFor(updated.handle),
    };
    res.json(newClaimToken ? { ...out, claimToken: newClaimToken } : out);
  });

  // Ranking board (plan §6): a pure derivation from the recorded
  // match log. Public to read — ratings are public — while every write
  // path that feeds it stays server-side.
  app.get('/api/leaderboard', (req, res) => {
    syncSeasonWithCalendar();
    const matches = rankingDb.listMatches(seasonNow);
    const weeklyMap = getWeeklyRankedMap();
    const handle =
      typeof req.query.handle === 'string' ? req.query.handle : null;
    const withStaff = <T extends { handle: string }>(
      entry: T
    ): T & { staff: boolean; staffSkin: boolean } => ({
      ...entry,
      staff: staffFlagFor(entry.handle),
      staffSkin: staffFlagFor(entry.handle),
    });
    res.json({
      season: seasonNow,
      seasonStartedAt: seasonMetaForName(seasonNow)?.startedAt ?? null,
      seasonEndsAt: seasonMetaForName(seasonNow)?.endsAt ?? null,
      placementMatches: PLACEMENT_MATCHES,
      global: buildGlobalBoard(matches, seasonNow).map(withStaff),
      weekly: {
        mapName: weeklyMap.name,
        entries: buildWeeklyBoard(matches, weeklyMap.name).map(withStaff),
      },
      self: handle ? summarizeHandle(matches, seasonNow, handle) : null,
    });
  });

  // Per-map records board (F3; design §4.6): the same append-only
  // log, sliced to one map. A match feeds the board when at least two
  // humans played it (the log records human results only — bots never
  // get a row); ranked and unranked both count, because this is a
  // records board, not a rating. Appearing takes a claimed handle
  // with at least MAP_PLACEMENT_MATCHES qualifying matches on the
  // map. Public to read, like the headline board.
  app.get('/api/leaderboard/map/:mapId', (req, res) => {
    syncSeasonWithCalendar();
    const mapName = buildIdToName(store.maps).get(req.params.mapId);
    if (!mapName) {
      res.status(404).json({ error: 'Unknown map' });
      return;
    }
    const matches = rankingDb.listMatches(seasonNow);
    const claimedHandles = new Set(
      Object.keys(store.profileSecrets).filter(
        (h) => (store.profileSecrets[h] ?? []).length > 0
      )
    );
    const board = mapBoardCache.boardFor(
      matches,
      seasonNow,
      mapName,
      claimedHandles
    );
    const withStaff = <T extends { handle: string }>(
      entry: T
    ): T & { staff: boolean } => ({
      ...entry,
      staff: staffFlagFor(entry.handle),
    });
    const limit =
      typeof req.query.limit === 'string' ? Number(req.query.limit) : null;
    const offset =
      typeof req.query.offset === 'string' ? Number(req.query.offset) : null;
    const page = paginateMapBoard(board, limit, offset);
    const handle =
      typeof req.query.handle === 'string' ? req.query.handle : null;
    let self = null;
    if (handle) {
      const raw = mapBoardSelf(
        board,
        aggregateMapRecords(matches, seasonNow, mapName),
        claimedHandles,
        handle
      );
      self = {
        ...raw,
        entry: raw.entry ? withStaff(raw.entry) : null,
        around: raw.around.map(withStaff),
      };
    }
    res.json({
      season: seasonNow,
      seasonEndsAt: seasonMetaForName(seasonNow)?.endsAt ?? null,
      mapId: req.params.mapId,
      mapName,
      placementMatches: MAP_PLACEMENT_MATCHES,
      total: page.total,
      entries: page.entries.map(withStaff),
      self,
    });
  });

  // Season rollover (plan §6 + F4): archive the finished season's
  // standings, soft-reset every MMR toward 1200, advance the season.
  // Operator-only: the endpoint exists only when KNOB_ADMIN_TOKEN is
  // configured, and demands it in the x-knob-admin header. The
  // calendar sync (syncSeasonWithCalendar) is the normal path; this
  // endpoint is the manual override, and dryRun reports the counts
  // without mutating anything. The token is only ever compared
  // (timing-safe, in rollover.ts), never logged.
  app.post('/api/admin/season/rollover', (req, res) => {
    const auth = adminAuthState(
      process.env.KNOB_ADMIN_TOKEN,
      req.header('x-knob-admin') ?? null
    );
    if (auth === 'unconfigured') {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    if (auth === 'denied') {
      res.status(403).json({ error: 'Admin token required' });
      return;
    }
    syncSeasonWithCalendar();
    const body = (req.body ?? {}) as {
      nextSeason?: string;
      dryRun?: boolean;
    };
    const nextSeason = String(body.nextSeason ?? '').trim();
    const nextNumber = parseSeasonNumber(nextSeason);
    const currentNumber = parseSeasonNumber(seasonNow);
    if (
      nextNumber === null ||
      currentNumber === null ||
      nextNumber <= currentNumber
    ) {
      res.status(400).json({
        error: 'A later season name (e.g. "Season 2") is required',
      });
      return;
    }
    if (body.dryRun === true) {
      const preview = previewRollover({
        db: rankingDb,
        profiles: store.profiles,
        finishedSeason: seasonNow,
        nextSeason,
      });
      if (!preview.ok) {
        res.status(409).json({ error: preview.reason });
        return;
      }
      res.json({
        ok: true,
        dryRun: true,
        archivedSeason: preview.finishedSeason,
        season: preview.season,
        archived: preview.archived,
        profilesReset: preview.profilesReset,
      });
      return;
    }
    const result = performRollover({
      db: rankingDb,
      profiles: store.profiles,
      saveProfile: persistProfile,
      finishedSeason: seasonNow,
      nextSeason,
      now: new Date(),
    });
    if (!result.ok) {
      res.status(409).json({ error: result.reason });
      return;
    }
    saveStore(store);
    seasonNow = nextSeason;
    res.json({
      ok: true,
      archivedSeason: result.finishedSeason,
      season: result.season,
      archived: result.archived,
      profilesReset: result.profilesReset,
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
      players: [{ id: `host-${Date.now()}`, name: hostName, displayName: hostName, color: '#F59E0B', ready: true, claimed: hostClaimed, staff: staffFlagFor(hostName), staffSkin: staffFlagFor(hostName), ...cgDisplayFor(hostName) }],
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
            staffSkin: staffFlagFor(name),
            ...cgDisplayFor(name),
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
          staffSkin: staffFlagFor(handle),
          ...cgDisplayFor(handle),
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
    console.log(`Knob.io server running on http://0.0.0.0:${PORT} (v${GAME_VERSION})`);
  });
}

startServer();

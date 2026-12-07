/**
 * Ranking persistence (plan §6): SQLite is the source of truth for
 * profiles, claim-token hashes and the append-only match record.
 *
 * Why SQLite: the old design rewrote one multi-MB JSON file on every
 * save and could not represent per-match history at all. Match results
 * are append-only rows keyed by match id — recording the same match
 * twice is a no-op, which is what makes "MMR moved exactly once"
 * enforceable rather than aspirational. Profiles stay whole-profile
 * JSON blobs in a table: the game treats a profile as one document,
 * and only its competitive fields are competitive data.
 *
 * Uses Node's built-in node:sqlite (Node >= 22.5) — no native deps.
 *
 * Mode recording: every match row carries the room's game mode. The
 * column is part of the CREATE TABLE for fresh stores, and
 * migrateMatchResultsMode() is the upgrade path for a store whose
 * match_results table predates it — existing rows are backfilled
 * 'classic', the only mode the pre-mode recorder could have been
 * playing under. Per-mode boards stay deferred until a mode has real
 * ranked traffic and a per-mode ranking metric exists; recording the
 * mode now is what makes that later switch possible at all, because
 * unrecorded matches can never be backfilled after the fact.
 */
import { DatabaseSync } from 'node:sqlite';
import type { PlayerProfile, ServerReplay, ServerReplaySummary } from './types';
import { DEFAULT_SEASON, type RecordedMatch } from './ranking';

/**
 * One claimed account's credential record (F1b): the password
 * hash (salted scrypt, see passwords.ts), the optional recovery
 * email and any in-flight reset code (hashed, expiring). Kept in
 * its own table, apart from profiles: a profile is a public
 * document, a credential never leaves the server.
 */
export interface AccountCredential {
  passwordHash: string | null;
  recoveryEmail: string | null;
  resetCodeHash: string | null;
  resetExpiresAt: number | null;
}

export interface ArchivedStanding {
  handle: string;
  mmr: number;
  wins: number;
  losses: number;
  knockouts: number;
  ratedMatches: number;
}

interface MatchRow {
  id: string;
  room_code: string;
  map_name: string;
  mode: string;
  ranked: number;
  rated: number;
  season: string;
  played_at: string;
}

interface EntryRow {
  match_id: string;
  handle: string;
  won: number;
  knockouts: number;
  deaths: number;
  mmr_before: number | null;
  mmr_after: number | null;
}

/** How many server replays are kept (newest first). */
export const MAX_SERVER_REPLAYS = 20;

/**
 * One CrazyGames account link (CG-A; spec §2.3): the verified CG
 * user id bound to exactly one claimed knob handle, unique both
 * ways (the PRIMARY KEY and the UNIQUE handle). The CG username /
 * avatar are display data copied from the VERIFIED token at link
 * time (refreshed on every link call) so room payloads can show
 * them without trusting anything the client sends; the handle
 * remains the identity and board key. Like credentials, links are
 * server-side data — they are never part of a profile document.
 */
export interface AccountLink {
  cgUserId: string;
  handle: string;
  cgUsername: string;
  cgAvatarUrl: string;
  linkedAt: string;
}


function rowToAccountLink(row: Record<string, unknown>): AccountLink {
  return {
    cgUserId: String(row.cg_user_id ?? ''),
    handle: String(row.handle ?? ''),
    cgUsername: String(row.cg_username ?? ''),
    cgAvatarUrl: String(row.cg_avatar_url ?? ''),
    linkedAt: String(row.linked_at ?? ''),
  };
}

export class RankingDb {
  private db: DatabaseSync;

  constructor(filePath: string) {
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profiles (
        handle TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS profile_secrets (
        handle TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS match_results (
        id TEXT PRIMARY KEY,
        room_code TEXT NOT NULL,
        map_name TEXT NOT NULL,
        mode TEXT NOT NULL,
        ranked INTEGER NOT NULL,
        rated INTEGER NOT NULL,
        season TEXT NOT NULL,
        played_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS result_entries (
        match_id TEXT NOT NULL REFERENCES match_results(id),
        handle TEXT NOT NULL,
        won INTEGER NOT NULL,
        knockouts INTEGER NOT NULL,
        deaths INTEGER NOT NULL,
        mmr_before INTEGER,
        mmr_after INTEGER,
        PRIMARY KEY (match_id, handle)
      );
      CREATE INDEX IF NOT EXISTS idx_entries_handle
        ON result_entries(handle);
      CREATE TABLE IF NOT EXISTS profile_credentials (
        handle TEXT PRIMARY KEY,
        password_hash TEXT,
        recovery_email TEXT,
        reset_code_hash TEXT,
        reset_expires_at INTEGER,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS season_archive (
        season TEXT NOT NULL,
        handle TEXT NOT NULL,
        mmr INTEGER NOT NULL,
        wins INTEGER NOT NULL,
        losses INTEGER NOT NULL,
        knockouts INTEGER NOT NULL,
        rated_matches INTEGER NOT NULL,
        archived_at TEXT NOT NULL,
        PRIMARY KEY (season, handle)
      );
      CREATE TABLE IF NOT EXISTS match_replays (
        id TEXT PRIMARY KEY,
        played_at TEXT NOT NULL,
        summary TEXT NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS account_links (
        cg_user_id TEXT PRIMARY KEY,
        handle TEXT NOT NULL UNIQUE,
        cg_username TEXT NOT NULL DEFAULT '',
        cg_avatar_url TEXT NOT NULL DEFAULT '',
        linked_at TEXT NOT NULL
      );
    `);
    this.migrateMatchResultsMode();
  }

  /**
   * Guarantee the match record carries a mode for every row. A store
   * whose match_results table was created without the column gets it
   * via ALTER TABLE: SQLite fills existing rows with the column
   * default, so pre-mode matches are backfilled 'classic' in place —
   * they were recorded before modes were captured, and classic is
   * the honest value for them. A nullable mode column (hand-made or
   * experimental stores) gets the same treatment for its NULL rows.
   * Idempotent: on a current store both steps are no-ops.
   */
  private migrateMatchResultsMode(): void {
    const columns = this.db
      .prepare('PRAGMA table_info(match_results)')
      .all() as unknown as Array<{ name: string }>;
    if (!columns.some((c) => c.name === 'mode')) {
      this.db.exec(
        "ALTER TABLE match_results ADD COLUMN mode TEXT NOT NULL DEFAULT 'classic'"
      );
    }
    this.db.exec(
      "UPDATE match_results SET mode = 'classic' WHERE mode IS NULL"
    );
  }

  close(): void {
    this.db.close();
  }

  // ── Meta / season ────────────────────────────────────────────────

  getMeta(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.db
      .prepare(
        'INSERT INTO meta (key, value) VALUES (?, ?) ' +
          'ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value);
  }

  currentSeason(): string {
    return this.getMeta('current_season') ?? DEFAULT_SEASON;
  }

  setSeason(season: string): void {
    this.setMeta('current_season', season);
  }

  // ── Profiles & claim secrets ─────────────────────────────────────

  countProfiles(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM profiles')
      .get() as { n: number };
    return Number(row.n);
  }

  loadProfiles(): Record<string, PlayerProfile> {
    const out: Record<string, PlayerProfile> = {};
    const rows = this.db
      .prepare('SELECT handle, json FROM profiles')
      .all() as unknown as Array<{ handle: string; json: string }>;
    for (const row of rows) {
      out[row.handle] = JSON.parse(row.json) as PlayerProfile;
    }
    return out;
  }

  saveProfile(profile: PlayerProfile): void {
    this.db
      .prepare(
        'INSERT INTO profiles (handle, json, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(handle) DO UPDATE SET json = excluded.json, ' +
          'updated_at = excluded.updated_at'
      )
      .run(profile.handle, JSON.stringify(profile), new Date().toISOString());
  }

  loadSecrets(): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    const rows = this.db
      .prepare('SELECT handle, token_hash FROM profile_secrets')
      .all() as unknown as Array<{ handle: string; token_hash: string }>;
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.token_hash) as unknown;
        out[row.handle] = Array.isArray(parsed)
          ? parsed.filter((h): h is string => typeof h === 'string')
          : [row.token_hash];
      } catch {
        out[row.handle] = [row.token_hash];
      }
    }
    return out;
  }

  saveSecret(handle: string, tokenHashes: string[]): void {
    this.db
      .prepare(
        'INSERT INTO profile_secrets (handle, token_hash) VALUES (?, ?) ' +
          'ON CONFLICT(handle) DO UPDATE SET token_hash = excluded.token_hash'
      )
      .run(handle, JSON.stringify(tokenHashes));
  }

  // ── Account credentials (F1b) ─────────────────────────────────

  loadCredentials(): Record<string, AccountCredential> {
    const out: Record<string, AccountCredential> = {};
    const rows = this.db
      .prepare(
        'SELECT handle, password_hash, recovery_email, reset_code_hash, ' +
          'reset_expires_at FROM profile_credentials'
      )
      .all() as unknown as Array<{
      handle: string;
      password_hash: string | null;
      recovery_email: string | null;
      reset_code_hash: string | null;
      reset_expires_at: number | null;
    }>;
    for (const row of rows) {
      out[row.handle] = {
        passwordHash: row.password_hash,
        recoveryEmail: row.recovery_email,
        resetCodeHash: row.reset_code_hash,
        resetExpiresAt: row.reset_expires_at,
      };
    }
    return out;
  }

  saveCredential(handle: string, cred: AccountCredential): void {
    this.db
      .prepare(
        'INSERT INTO profile_credentials ' +
          '(handle, password_hash, recovery_email, reset_code_hash, ' +
          'reset_expires_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ' +
          'ON CONFLICT(handle) DO UPDATE SET ' +
          'password_hash = excluded.password_hash, ' +
          'recovery_email = excluded.recovery_email, ' +
          'reset_code_hash = excluded.reset_code_hash, ' +
          'reset_expires_at = excluded.reset_expires_at, ' +
          'updated_at = excluded.updated_at'
      )
      .run(
        handle,
        cred.passwordHash,
        cred.recoveryEmail,
        cred.resetCodeHash,
        cred.resetExpiresAt,
        new Date().toISOString()
      );
  }

  /** The link for a CrazyGames user id, or null. */
  getLinkByCgUser(cgUserId: string): AccountLink | null {
    const row = this.db
      .prepare(
        'SELECT cg_user_id, handle, cg_username, cg_avatar_url, linked_at FROM account_links WHERE cg_user_id = ?'
      )
      .get(cgUserId) as Record<string, unknown> | undefined;
    return row ? rowToAccountLink(row) : null;
  }

  /** The link for a knob handle (case-insensitive), or null. */
  getLinkByHandle(handle: string): AccountLink | null {
    const row = this.db
      .prepare(
        'SELECT cg_user_id, handle, cg_username, cg_avatar_url, linked_at FROM account_links WHERE lower(handle) = lower(?)'
      )
      .get(handle) as Record<string, unknown> | undefined;
    return row ? rowToAccountLink(row) : null;
  }

  /**
   * Create a link. Uniqueness is enforced by the schema (cg_user_id
   * PRIMARY KEY, handle UNIQUE); callers pre-check both directions
   * and treat a constraint throw as a lost race, never as data.
   */
  createLink(link: AccountLink): void {
    this.db
      .prepare(
        'INSERT INTO account_links (cg_user_id, handle, cg_username, cg_avatar_url, linked_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(link.cgUserId, link.handle, link.cgUsername, link.cgAvatarUrl, link.linkedAt);
  }

  /** Refresh the display fields copied from the latest verified
   *  token (CG usernames/avatars can change; the link cannot). */
  updateLinkDisplay(cgUserId: string, cgUsername: string, cgAvatarUrl: string): void {
    this.db
      .prepare('UPDATE account_links SET cg_username = ?, cg_avatar_url = ? WHERE cg_user_id = ?')
      .run(cgUsername, cgAvatarUrl, cgUserId);
  }


  // ── Append-only match record ─────────────────────────────────────

  /**
   * Record one finished match. Returns true when the match was new;
   * recording an already-known match id changes nothing and returns
   * false (idempotent writes, plan §6).
   */
  recordMatch(match: RecordedMatch): boolean {
    this.db.exec('BEGIN');
    try {
      const info = this.db
        .prepare(
          'INSERT OR IGNORE INTO match_results ' +
            '(id, room_code, map_name, mode, ranked, rated, season, played_at) ' +
            'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          match.id,
          match.roomCode,
          match.mapName,
          match.mode,
          match.ranked ? 1 : 0,
          match.rated ? 1 : 0,
          match.season,
          match.playedAt
        );
      if (Number(info.changes) === 0) {
        this.db.exec('COMMIT');
        return false;
      }
      const insertEntry = this.db.prepare(
        'INSERT INTO result_entries ' +
          '(match_id, handle, won, knockouts, deaths, mmr_before, mmr_after) ' +
          'VALUES (?, ?, ?, ?, ?, ?, ?)'
      );
      for (const e of match.entries) {
        insertEntry.run(
          match.id,
          e.handle,
          e.won ? 1 : 0,
          e.knockouts,
          e.deaths,
          e.mmrBefore,
          e.mmrAfter
        );
      }
      this.db.exec('COMMIT');
      return true;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  hasMatch(id: string): boolean {
    const row = this.db
      .prepare('SELECT id FROM match_results WHERE id = ?')
      .get(id) as { id: string } | undefined;
    return row !== undefined;
  }

  countMatches(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM match_results')
      .get() as { n: number };
    return Number(row.n);
  }

  /** All recorded matches (optionally one season), oldest first. */
  listMatches(season?: string): RecordedMatch[] {
    const matchRows = (
      season
        ? this.db
            .prepare(
              'SELECT * FROM match_results WHERE season = ? ' +
                'ORDER BY played_at ASC, rowid ASC'
            )
            .all(season)
        : this.db
            .prepare(
              'SELECT * FROM match_results ORDER BY played_at ASC, rowid ASC'
            )
            .all()
    ) as unknown as MatchRow[];
    const entryRows = this.db
      .prepare('SELECT * FROM result_entries')
      .all() as unknown as EntryRow[];
    const entriesByMatch = new Map<string, RecordedMatch['entries']>();
    for (const row of entryRows) {
      const list = entriesByMatch.get(row.match_id) ?? [];
      list.push({
        handle: row.handle,
        won: row.won === 1,
        knockouts: row.knockouts,
        deaths: row.deaths,
        mmrBefore: row.mmr_before,
        mmrAfter: row.mmr_after,
      });
      entriesByMatch.set(row.match_id, list);
    }
    return matchRows.map((row) => ({
      id: row.id,
      roomCode: row.room_code,
      mapName: row.map_name,
      mode: row.mode as RecordedMatch['mode'],
      ranked: row.ranked === 1,
      rated: row.rated === 1,
      season: row.season,
      playedAt: row.played_at,
      entries: entriesByMatch.get(row.id) ?? [],
    }));
  }

  // ── Season archive ───────────────────────────────────────────────

  archiveStandings(
    season: string,
    standings: ArchivedStanding[],
    archivedAt: string
  ): void {
    const insert = this.db.prepare(
      'INSERT OR REPLACE INTO season_archive ' +
        '(season, handle, mmr, wins, losses, knockouts, rated_matches, archived_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    this.db.exec('BEGIN');
    try {
      for (const s of standings) {
        insert.run(
          season,
          s.handle,
          s.mmr,
          s.wins,
          s.losses,
          s.knockouts,
          s.ratedMatches,
          archivedAt
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  listArchived(season: string): ArchivedStanding[] {
    const rows = this.db
      .prepare(
        'SELECT handle, mmr, wins, losses, knockouts, rated_matches ' +
          'FROM season_archive WHERE season = ? ORDER BY mmr DESC'
      )
      .all(season) as unknown as Array<{
      handle: string;
      mmr: number;
      wins: number;
      losses: number;
      knockouts: number;
      rated_matches: number;
    }>;
    return rows.map((r) => ({
      handle: r.handle,
      mmr: r.mmr,
      wins: r.wins,
      losses: r.losses,
      knockouts: r.knockouts,
      ratedMatches: r.rated_matches,
    }));
  }

  // ── Server replays (plan §7-P3) ────────────────────────────────────
  // The authoritative sim's own recorded frames for finished matches,
  // stored next to the match record they belong to (same match id).
  // Retention is a ring: only the newest MAX_SERVER_REPLAYS survive —
  // replays are a viewing feature, not an archive; the match record
  // itself is kept forever.

  /**
   * Store one finished match's replay. Idempotent on the match id,
   * like recordMatch. Prunes older replays beyond the retention ring.
   */
  saveServerReplay(replay: ServerReplay): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO match_replays (id, played_at, summary, payload) ' +
          'VALUES (?, ?, ?, ?)'
      )
      .run(
        replay.summary.id,
        replay.summary.playedAt,
        JSON.stringify(replay.summary),
        JSON.stringify(replay)
      );
    this.db
      .prepare(
        'DELETE FROM match_replays WHERE id NOT IN ' +
          '(SELECT id FROM match_replays ORDER BY played_at DESC, rowid DESC LIMIT ?)'
      )
      .run(MAX_SERVER_REPLAYS);
  }

  /** Newest-first summaries (no frame payloads — those are per-id). */
  listServerReplaySummaries(limit = MAX_SERVER_REPLAYS): ServerReplaySummary[] {
    const rows = this.db
      .prepare(
        'SELECT summary FROM match_replays ORDER BY played_at DESC, rowid DESC LIMIT ?'
      )
      .all(limit) as unknown as Array<{ summary: string }>;
    return rows.map((r) => JSON.parse(r.summary) as ServerReplaySummary);
  }

  getServerReplay(id: string): ServerReplay | null {
    const row = this.db
      .prepare('SELECT payload FROM match_replays WHERE id = ?')
      .get(id) as { payload: string } | undefined;
    return row ? (JSON.parse(row.payload) as ServerReplay) : null;
  }

  countServerReplays(): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM match_replays')
      .get() as { n: number };
    return Number(row.n);
  }
}

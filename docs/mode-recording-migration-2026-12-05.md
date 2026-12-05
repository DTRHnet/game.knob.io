# Mode Recording — Migration, Tests, and the Deferred Per-Mode Boards (2026-12-05)

**Status: SHIPPED AND LIVE on the Pi.** Follows the plan §6 note that
per-mode boards are "a later switch" — this chunk does only the
data-capture half, on purpose. Feature commit `737d6f1` on top of
P3's `56c7c55`.

## Why this chunk, and why only half of it

The plan gated per-mode boards on "only if a mode actually gets
ranked traffic," and that condition has never been checked — because
until the data is recorded there is nothing to check it with. Worse,
MMR is a single global number per profile, so a "per-mode board"
sorted by global MMR would not be a per-mode ranking at all, just
the global board with a filter on it. Building five boards now
would fragment one tiny board (the entire live record is a handful
of matches) into five emptier ones.

The urgent half is the recording: a match whose mode is not captured
when it is played can never be backfilled later. So:

- **Done now:** the `mode` column is guaranteed present and populated
  for every recorded match (migration below), the server's write of
  the room's mode is pinned by tests, and the live store now holds
  recorded matches in three modes (classic, arcade, koth).
- **Deferred:** the `?mode=` API filter and the mode-tab UI. Both
  are small once the data exists. They wait for two triggers, either
  of which a future pass can check from the recorded data:
  1. **Traffic trigger:** a non-classic mode reaches a real pool of
     ranked matches with placed (5+ rated match) players in it —
     enough to populate a board instead of fragmenting one.
  2. **Metric decision (Kev's call):** a defined per-mode ranking
     metric — per-mode MMR, or a mode-scoped W/L/KO sort. Global MMR
     cannot honestly rank a per-mode board.

## What the code audit found first

Mode was *mostly* already there, and the journal record overstated
both directions at different times (P2 said the record stores mode;
P3 said per-mode boards "need per-mode match recording first"):

- `match_results` shipped with a `mode TEXT NOT NULL` column in P2,
  and `finishRoomMatch` already passes `match.config.mode` — which
  `RoomMatch` takes from `room.mode` — into `recordMatch`. Verified
  live before touching anything: the production store held one
  ranked/rated `classic` row and one ranked/rated `arcade` row.
- **Missing:** any migration. The schema was `CREATE TABLE IF NOT
  EXISTS`, so a store whose `match_results` predated the column (or
  was created by an experimental build) had no upgrade path — every
  `recordMatch` insert would have failed against it. And no test
  pinned mode recording or a backfill; the only mode in the test
  fixtures was `classic`, asserted incidentally via a deep-equal.

## What shipped

- **`RankingDb.migrateMatchResultsMode()`**, run on every open:
  if `PRAGMA table_info(match_results)` shows no `mode` column, it
  is added with `ALTER TABLE … ADD COLUMN mode TEXT NOT NULL
  DEFAULT 'classic'` — SQLite fills existing rows with the default,
  so pre-mode matches are backfilled `classic` in place (the honest
  value: they were recorded before modes were captured). A nullable
  mode column's NULL rows get the same repair. On a current store
  both steps are no-ops; the live store opened under the new code
  unchanged.
- **Tests (73/73, was 69/69; `tsc --noEmit` clean):**
  - `rankingdb.test.ts` +3: every mode (`classic`, `survival`,
    `koth`, `ctf`, `arcade`) records and round-trips distinctly;
    a hand-built pre-mode store gains the column with its row
    backfilled `classic` and then accepts new non-classic records
    (column verified in the real schema afterwards, not just via
    the API); NULL modes in a nullable column are repaired.
  - `ranking.test.ts` +1: `buildRecordedMatch` carries the room
    mode into the record unchanged for all five modes.
- No client code changed: the production bundle is byte-identical
  (`index-CNZuZK-l.js`, same as the P3 build).

## Deploy record (Pi, 2026-12-05 ~01:33 EST / 06:33 UTC)

- Pre-deploy backups in `/var/www/knob/`: `dist.bak-20261205-mode`,
  `src.bak-20261205-mode`, `server.ts.bak-20261205-mode`,
  `.knob_store.json.bak-20261205-mode` (md5 `eab4116e…` before the
  deploy), `.knob_ranking.sqlite.bak-20261205-mode`. The SQLite
  backup was taken after a `wal_checkpoint(TRUNCATE)` so the copy
  is complete on its own — earlier deploys copied the main file
  only, which under WAL is not the whole store. Pi load at deploy
  time: 0.33.
- Pi clone pulled to `737d6f1`; bundle built in the clone matches
  the local build exactly (`index-CNZuZK-l.js`). `src/`,
  `server.ts`, `dist/` synced to `/var/www/knob`, `knob.service`
  restarted, health OK, `/api/leaderboard` shape unchanged.

## Live smoke (production, 2026-12-05 ~01:35 EST)

Scripted WS clients from imac2 against `wss://knob.dtrh.net/ws`
(handles SmokeModeA / SmokeModeB), playing the mode this chunk
exists to capture — **king of the hill**, which had never been
recorded:

- Both claimed handles joined ranked room **KNOB-2789** (mode
  `koth`, Glacier Spire), received `match:begin`, disconnected;
  the AI played the match out and the server scored it exactly
  once (a backfill bot took the hill; both humans: 1 KO each,
  MMR 1200 → 1184 by the exact formula).
- The live store's newest row is that match: `mode: 'koth'`,
  `ranked: 1`, `rated: 1`, with both entries' MMR chains attached.
  Mode distribution in the live record is now classic ×1,
  arcade ×1, koth ×1.
- Public checks (off-Pi): `GET /api/leaderboard` → 200 with the
  Season 1 shape; `?mode=classic` → 200, same global board (the
  parameter is ignored — the filter is the deferred half, and it
  degrades harmlessly); SmokeModeA's self summary shows 1 rated
  match, 4 to placement.

## Known limits / left for later

- **Per-mode boards stay deferred** on the two triggers above.
  The check is now possible: `SELECT mode, COUNT(*) FROM
  match_results GROUP BY mode` plus placed-player counts per mode.
- Ranked traffic is still smoke-driven; no non-classic mode is
  anywhere near the traffic trigger. That is the expected state —
  the point of this chunk is that when real traffic arrives, none
  of it is lost.
- The migration covers the `mode` column only. Any future column
  should follow the same pattern (PRAGMA check + ALTER + backfill)
  rather than relying on the CREATE TABLE being born with it.

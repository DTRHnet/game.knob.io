# Season rollover runbook (F4)

How knob.io seasons end and the next one begins — written
2026-12-06 with the F4 build. Seasons are Kev's call (chat,
2026-12-06 22:54 EST): **quarterly; Season 1 ends March 31,
2027** (Season 2 ends June 30, 2027, and so on). All season
boundaries are UTC.

## The normal path: nobody does anything

The current season is a function of the calendar
(`src/game/seasons.ts`). The server checks the calendar at
boot, on every leaderboard read, and at the top of match
finishing (`syncSeasonWithCalendar` in server.ts). The first
traffic after a boundary crosses it:

1. The finished season's standings are derived from its match
   log and written to `season_archive`.
2. Every profile's MMR is soft-reset halfway toward 1200 and
   its season advances.
3. The store's `current_season` advances — which is also the
   exactly-once guard. The same transition can never run
   twice: the rollover core refuses when the store is not on
   the season it claims to finish.

Recorded matches are never re-stamped or rewritten; a match
belongs to the season in force when it finished. Past
seasons' boards stay readable from the log (the `?season=`
derivations F3 built) and their final standings from
`season_archive` (`RankingDb.listArchived`).

If the server is down across a boundary, the first boot or
read afterwards catches up in a single transition (skipped
seasons had no play, so there is nothing to archive for
them). The calendar never moves the store backwards.

## Verification queries

- Current season + end date, as players see them:
  `GET /api/leaderboard` → `season`, `seasonStartedAt`,
  `seasonEndsAt`.
- Store state (on the Pi, read-only):
  `SELECT value FROM meta WHERE key='current_season'` and
  `SELECT season, COUNT(*) FROM season_archive GROUP BY season`
  against `/var/www/knob/.knob_ranking.sqlite`.
- A healthy boundary crossing logs one line:
  `Knob.io season rollover: Season N -> Season N+1 (calendar
  sync; archived X standing(s), reset Y profile(s))`
  in `/var/log/knob/knob.log`.

## Manual override (rarely needed)

The endpoint is the override; the calendar sync is the path.

- `POST /api/admin/season/rollover` with header
  `x-knob-admin: <token>` and body
  `{"nextSeason": "Season 2"}` — or `"dryRun": true` to get
  the archive/reset counts without mutating anything.
- The token lives only in the service environment
  (`/etc/systemd/system/knob.service.d/admin-token.conf`,
  mode 600). It is never in the repo, this runbook, or the
  board. Without it configured the route is 404; a wrong
  header is 403.
- The target must be a canonical, later season name
  ("Season 2"); anything else is a 400, an already-run
  transition a 400/409 — never a double archive or reset.

Offline/fixture use: `scripts/season-rollover.ts --db <file>
--dry-run | --execute [--next "Season N"]`. It refuses a
missing file and an already-run transition. Against the live
DB, stop `knob.service` first or work on a copy — the running
service holds the store.

## Announcement lead time

Tell players a season is ending **at least a week** before
its `seasonEndsAt` (the date is public in the leaderboard
payload and shown in the Rankings header). The rollover
itself needs no downtime and no announcement-critical
timing — it happens on the first traffic after the boundary.

## Recovery

- A rollover that should not have run: the archive write is
  a snapshot (INSERT OR REPLACE), so standings are not lost;
  the soft reset is the only irreversible step. Restore from
  the pre-rollover DB backup (take one before any *manual*
  rollover: copy `/var/www/knob/.knob_ranking.sqlite` while
  the service is stopped, or use the sqlite backup API) —
  set `current_season` back and restore profile MMRs from
  the backup copy.
- Deploy rollback for the F4 build itself: backups in
  `/var/www/knob` (`server.ts.bak-20261207-f4`,
  `src.bak-20261207-f4`, `dist.bak-20261207-f4`); restore,
  restart `knob.service`, and remove the admin-token drop-in
  if the endpoint should go dark again.

# F2 — Records completion (2026-12-06)

Chunk F2 of the approved build plan (`knob-build-plan-2026-12-06.md`),
implementing the per-map records design in
`knob-tdm-largemaps-design-2026-12-06.md` §4.5 (N2).

**Checkpoint:** "mapStats gains falls and stable map-id keying
without double-counting, and 'Your maps' reconciles exactly with
the server payload." — **met** (evidence below).

## What shipped

- **`src/game/mapstats.ts` (new)** — the pure records module:
  - `applyMatchToMapStats` is now the ONLY writer of per-map rows
    at match end: keyed by the map's stable **id**, display name
    carried in the row, summing played/wins/knockouts/**falls**
    (deaths — the sim always reported them per result; the server
    never summed them per map).
  - `foldMapStats` — the one-time migration from name keys to id
    keys. Idempotent; a profile holding both the name key and the
    id key reconciles into one row exactly once; rows for maps the
    server no longer knows keep their key (auditable, never
    vanished); legacy `falls` starts at **0** — the old shape never
    stored falls, and no historical falls are fabricated.
  - `deriveMapStatsFromLog` — derives the same per-handle stats
    from the append-only match log; the records tests pin it equal
    to the recording path, so the stored summary and the log cannot
    drift apart (F3's boards will derive from the log alone).
  - `yourMapRows` — the "Your maps" view model (played, win rate,
    KOs, falls, K/D with zero-division rules: win rate 0 at no
    plays, K/D divides by max(falls, 1)).
- **`server.ts`** — `finishRoomMatch` records through
  `applyMatchToMapStats` with the map's id; at boot, after profiles
  load from SQLite, every profile's mapStats is folded once and
  re-persisted only if it changed.
- **`types.ts`** — `MapStatRecord` is now
  `{name, played, wins, knockouts, falls}`.
- **Profile surface** — the old name-keyed "Map-Specific
  Performance" table in Studio & Profile is now **"Your maps"**:
  Map / Played / Win % / KOs / Falls / K/D, rendered from
  `yourMapRows(profile)` and nothing else, so the surface cannot
  drift from the stored payload. Guests and claimed players alike
  see their own record; no board presence is created (that's F3).
- Two existing test fixtures (netmatch, rankingdb) moved to the
  new record shape; test intent unchanged.

## Evidence

- Baseline before changes: **136/136** green. After: **149/149
  green** (136 + 13 new: records 4, mapstats-migration 5,
  your-maps 4), `npx tsc --noEmit` clean, vite build clean.
- **Live migration reconciliation** (production SQLite, 22
  profiles): before → after totals identical per map — Glacier
  Spire 30 played / 5 wins / 47 KOs, Acid Caldera 6 / 4 / 12,
  Factory Belts 5 / 0 / 1 — with keys folded to
  `glacier-spire` / `acid-caldera` / `factory-belts`, names
  carried, and falls 0 on every legacy row. Per-profile sums also
  reconciled exactly; no profile lost or gained a match.
- **Live smoke** (claimed test handles, real queue → startBots
  matches against the production server): ranked match on Glacier
  Spire — standings KOs 1 / deaths 3 → profile delta on
  `glacier-spire` exactly {played +1, wins +0, KOs +1, falls +3};
  casual match on Factory Belts — KOs 1 / deaths 2 → delta on
  `factory-belts` exactly {+1, +0, +1, +2}. An earlier identical
  run reconciled the same way (2 KOs / 3 falls; 0 KOs / 2 falls).
- **UI check** (headless Chromium, seeded claimed identity):
  Studio & Profile → Profile & Cosmetics renders the "Your maps"
  heading and empty state from the live bundle
  (`index-WRAnJ9U1.js`).
- Deployed to /var/www/knob with `.bak-20261207-f2` backups +
  `dist.bak-20261207-f2`; knob.service restarted, fold ran at
  boot, health ok.

## Notes

- **Concurrent work in this tree:** an F1 staff-fix (staff names
  must be claimed before they can be played; dated 2026-12-07)
  landed mid-chunk in `names.ts`, `PickSheet.tsx` and
  `staff-tag.test.ts`, plus hunks in `server.ts` disjoint from
  F2's. It arrived AFTER the F2 deploy, so the live service runs
  the pure F2 build proven above (the pre-deploy backup confirms
  the staff fix was never live before F2 either — nothing was
  regressed). The combined tree passes **151/151** with tsc
  clean. `server.ts` is deliberately left out of the F2 commit so
  the file can be committed whole once the staff fix's own
  deploy lands; the F2 commit carries every other F2 file.
- The match-log `team` field stays T2 work, per the plan; F2
  invents no TDM data.
- Test handles created by the smoke (F2Smoke*, F2Ui*) hold small
  real records from the proof matches — they are genuine server
  matches, left in place rather than scrubbed from the append-only
  history.

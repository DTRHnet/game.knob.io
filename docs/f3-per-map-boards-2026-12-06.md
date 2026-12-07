# F3 · Per-map boards — shipped 2026-12-06

Build plan chunk F3 (design §4.6; CrazyGames spec §3.3–§3.5 board
patterns). Board task 194. Kev's direction: "proceed with knob
builds" (2026-12-06 22:52 EST).

## What shipped

- **`GET /api/leaderboard/map/:mapId`** (server.ts) — one map's
  records board for the current season, derived from the same
  append-only match log as the headline board. No new tables.
  Response: `{season, mapId, mapName, placementMatches, total,
  entries, self}` with `limit`/`offset` pagination and the CG §3.3
  self block (`around`: up to 5 rows above + 5 below the player's
  own row, clipped at the edges; unplaced → `around: []` plus
  `matchesToPlacement`; unclaimed → `claimed: false`). Unknown map
  id → 404. Entries and self rows carry the server-attested `staff`
  flag, same as the headline board.
- **`src/game/mapboard.ts`** — the pure derivation:
  `aggregateMapRecords` (raw per-handle record), `buildMapBoard`
  (gates + sort), `paginateMapBoard`, `mapBoardSelf`, and
  `MapBoardCache`, the §3.4 memo keyed by (season, map) and
  invalidated by the match log's high-water mark (plus a fingerprint
  of the claimed set — a fresh claim can place a player whose
  qualifying matches were recorded earlier, so a claim invalidates
  too). The memo is a cache of the derivation, never a second
  source of truth.
- **Rankings tab** (StudioAndProfileModal.tsx) — a "Per-map boards"
  panel under the headline boards: map picker (built-ins first,
  then community maps), board rows in the headline style
  (W–L · win % · KOs · falls · K/D), a self strip (placed → rank
  line; claimed-but-unplaced → progress toward 10; guest → claim
  explanation), an around-you context block when a placed player
  sits beyond the first page, and an honest empty-map state.

## The rules, as built (design §4.6)

- A match feeds a map's board when **≥ 2 humans** played it.
  Verified against the live code before building: matchroom builds
  `results` from the human seats only (bots never get a row), and
  `finishRoomMatch` treats `results.length` as the human count —
  so a recorded match's entry count IS its human count, and the
  filter is `entries.length >= 2`. Solo/bot-filled matches still
  feed personal mapStats, never a board.
- **Claimed handles only** appear; the claim set is the server's
  profile-secrets keys, passed into the pure derivation.
- **Placement gate: 10 qualifying matches on that map.** Ranked and
  unranked both count (records, not ratings); modes aggregate.
- **Headline sort: wins**, then knockouts, then handle — the weekly
  board's order. Columns: W–L, win %, KOs, falls, K/D (K/D divides
  by max(falls, 1), the Your-maps convention).
- The log carries map display **names**; the endpoint resolves
  `:mapId` → name via `buildIdToName(store.maps)` (built-ins +
  community), the F2 identity maps.

## Derivation purity

- Unit-pinned: over a ≥2-human fixture log, `aggregateMapRecords`
  equals F2's `deriveMapStatsFromLog` per handle per map (played /
  wins / KOs / falls) — the board and the personal records derive
  from one log and cannot drift.
- Live-pinned: the staging fixture (below) produced exactly the
  hand-computed board — including the solo match contributing
  nothing (FixturePro: 12 matches / 36 KOs counted, not 13 / 45).

## Tests

- New: `leaderboard-maps.test.ts` (7), `leaderboard-pagination.test.ts`
  (6), `leaderboard-memo.test.ts` (6) — wins ordering + tie data,
  the exact 10-match gate (9 absent, 10th places), claimed-only,
  ≥2-human, ranked+unranked, season filter, two-map separation,
  purity vs the F2 derivation, stable non-overlapping pages whose
  union is the board, the 100-page cap, around-me at middle/top/
  bottom, memo hit/invalidation (new match, other-map match, fresh
  claim), empty-log safety.
- Full suite: **183/183 green** (158 baseline + 6 F1c + 19 F3),
  `tsc --noEmit` clean, `vite build` clean (bundle
  `index-DR-9nZr_.js`).

## Coordination with F1c (same tree, in flight concurrently)

- F3 groundwork was written in new/disjoint files while F1c (task
  214) was active; integration waited for F1c's commit to land, per
  the coordination rules.
- F1c's commit `0e91946` swept the four untracked F3 groundwork
  files into itself (its `git add -A`): `mapboard.ts` +
  the three test files are committed there, content intact and
  hash-verified. The F3 integration (server.ts endpoint +
  Rankings UI) is a separate commit, `2290481`. No history was
  rewritten and no F1c change was reverted or overwritten.
- One transient test failure appeared in a single full-suite run
  made while both chunks were mid-flight under Pi load ~7.5; the
  suite was 183/183 on the stable tree before integration and
  again after. Not reproduced since.

## Deploy

- Backups in /var/www/knob: `server.ts.bak-20261207-f3`,
  `src.bak-20261207-f3`, `dist.bak-20261207-f3`.
- `knob.service` restarted, active; repo ⇔ deployed SHA-256
  identical for server.ts, src/game/mapboard.ts and
  src/components/StudioAndProfileModal.tsx.

## Live smoke

- **Production** (real data, read-only): endpoint answers with the
  correct shape; both built-in boards are honestly empty (nobody
  has 10 qualifying matches on one map yet — the production log
  holds 10 matches total); `[KNOB] God` self block returns
  `claimed: true, placed: false, matches: 0`; unknown map → 404;
  pagination params accepted. No production history was fabricated.
- **Staging** (throwaway copy + fixture seeded through the normal
  recording path — `buildRecordedMatch` + `RankingDb.recordMatch`,
  the exact calls `finishRoomMatch` makes): FixturePro (claimed,
  12 qualifying Glacier matches, 9 wins) and FixtureTwo (claimed,
  10 matches, 4 wins) placed in that order with exact totals;
  limit/offset returned the correct slice with total 2; a guest
  self block was honest; FixturePro's 3 Factory matches reported
  as progress (3 of 10) under an empty Factory board.
- **Headless Chromium** against staging, entering as a guest:
  Studio → Rankings rendered the per-map panel, both fixture rows
  with the 9W line, the guest self state, and — after picking
  Factory Belts — the empty-map state. 7/7 checks, no page
  exceptions. Staging torn down afterwards; production untouched
  by the fixture.

## Checkpoint (plan F3)

- Fixture log → exact expected order, totals and self/around rows
  for two maps ✓ (unit + staging)
- Nine matches absent, tenth places; guests and one-human matches
  never place anyone ✓
- Pagination stable, non-overlapping, union = board; around
  clipped at top and bottom ✓
- A newly recorded qualifying match invalidates the memo and
  appears on the next read without a restart ✓
- Rankings UI renders a real per-map board, an unplaced self state
  and an empty-map state without console errors ✓

F3 unlocks F4 · Seasons made real.

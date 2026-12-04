# P3 — Spectator Joins, Server Replays, Public Matchmaking Queue (2026-12-04)

**Status: SHIPPED AND LIVE on the Pi.** Plan: `knob-io-multiplayer-plan-2026-12-04.md` §7-P3.
P0/P1/P2 shipped earlier the same day (journals: `docs/p0-netcode-chunk1-2026-12-04.md`,
`docs/p1-public-multiplayer-2026-12-04.md`, `docs/p2-ranking-2026-12-04.md`).
Feature commit `0f420b4` on top of P2's `b5a5a7d`.

## What shipped

### 1. Spectator joins

- New WS message `match:spectate { code, name }`. The connection joins the
  room's broadcast set (`meta.roomCode`) with a `spectating` flag — it never
  enters `room.players` and holds no seat, so by construction:
  `RoomMatch.setInput` has no seat to route its inputs to, and
  `finishRoomMatch` never sees it in `room.players`, so it is never scored
  and never touches ratings.
- The spectator receives `match:begin` with `selfPlayerId: ''` and
  `spectating: true`, plus an immediate snapshot when joining mid-match.
  Spectators attached before a host starts also receive the begin.
- At match end, spectators get a public `match:over` (winner, standings,
  `mmr: {}`, `profile: null`, `spectated: true`) after the per-seat sends.
- Client: the net client already renders purely from snapshots when its
  self id matches no player, so spectating reuses the whole render path;
  inputs are never sent, the follow camera runs in spectator mode, and the
  HUD names the first human player. Lobby rows for live rooms show
  `· LIVE` and `· N watching` with a **Watch** button.
- `GET /api/lobbies` decorates summaries with `live` and `spectatorCount`
  (computed per request, never stored).

### 2. Server replays

- The authoritative sim already holds the whole match; the snapshot timer
  now also samples a `ReplayFrame` every second snapshot (~15 Hz, capped
  at 3600 frames) plus one final frame at the finish. The frame builder
  (`buildReplayFrame` in `netmatch.ts`) produces exactly the fields the
  client-side recorder produces, so recordings are interchangeable.
- Stored as ReplayClip-shaped payloads in a new `match_replays` table in
  the same SQLite store, keyed by match id, pruned to the newest 20.
  Saved inside `finishRoomMatch`, after the match row is recorded.
- `GET /api/replays/server` lists summaries (newest first);
  `GET /api/replays/server/:id` returns summary + full clip (404 when
  unknown). The Studio replays tab merges server recordings (badged
  **SERVER**) ahead of the browser's own clips; frames load lazily on
  selection and play in the existing viewer unchanged.

### 3. Public matchmaking queue

- New pure module `src/game/matchmaking.ts` (`MatchmakingQueue`, injected
  clock, unit-tested in isolation): a queue entry is a connection id plus
  the server-side profile snapshot (handle, MMR, region) — the queue never
  trusts client-reported MMR; it reads the profile store.
- **Ranked** groups form only at ≥2 humans (a one-human match can never be
  rated under the P2 rules, so a ranked solo match would be a lie). The
  longest-waiting entry anchors the group; partners must sit within its
  MMR window — ±200 at join, growing +5 per second of anchor wait, capped
  at ±600. Groups cap at 4, FIFO order.
- **Casual** groups form at ≥2 ignoring MMR; a lone casual entry forms a
  solo match (bots backfill, as in P1) after 20 s of waiting.
- A 1 s server tick polls the queue: members get `queue:waiting` updates
  while they wait and `queue:matched` when a group forms. The group
  becomes a real room (ranked → classic on Glacier Spire; casual → arcade
  on Factory Belts — the retired stub's shapes), members' metas move into
  it, and the match starts through the same `startRoomMatch` path as a
  lobby game. `queue:leave` and socket close both dequeue.
- WS surface: `queue:join { ranked, name, color?, region? }`,
  `queue:leave`. One queue per connection.

## Deviations from the plan (built reality wins, per the plan's own rule)

- **Region does not partition the pool.** The plan says "region-preferred"
  matchmaking with an honesty item about one server. With exactly one
  server there is one honest pool: region rides along as a label (the
  formed room inherits the anchor's region) and the lobby UI says so in
  plain text — "One server hosts every match (Ontario, Canada) — regions
  are labels only, and the queue pools everyone together."
- **The `POST /api/matchmake` stub is retired with 410 Gone** and a body
  pointing at the WS queue (plus live queue sizes), instead of silently
  keeping an instant-match fiction next to the real queue.
- **Replay retention is a ring of the newest 20**, not unbounded: the
  store is one small SQLite file on the Pi, and replays are a
  watch-it-again feature, not an archive. The match *log* (P2) remains
  the permanent record.
- The plan's "recent matches" line under P2's board already shipped in
  P2; P3's replay summaries carry the same provenance (room code, map,
  mode, players, winner, rated flag, duration).

## Tests

69/69 passing (was 53/53 at P2), `tsc --noEmit` clean:

- `src/game/matchmaking.test.ts` (9): ranked pairing inside the window,
  no pairing outside it, window growth admits a later pairing, ranked
  never forms solo even after a long wait, casual pairs instantly and
  forms solo after the wait, one entry per connection, leave/idempotence,
  FIFO grouping of three.
- `src/game/server-replay.test.ts` (5): store round-trip, unknown id →
  null, idempotent re-save, retention ring keeps only the newest,
  `buildReplayFrame` field/rounding parity with the client recorder.
- `src/game/p3-integration.test.ts` (2, real server over real sockets):
  a spectator watches a ranked arcade match that is then scored exactly
  once (players only) and becomes a fetchable server replay with >30
  frames and 4 player metas; two queued ranked clients are formed into
  one room and dealt `match:begin`, a lone third waits unmatched and
  leaves, and the retired stub answers 410.

## Deploy record (Pi, 2026-12-04 ~23:20 EST / 04:20 UTC)

- Pre-deploy backups in `/var/www/knob/`: `dist.bak-20261204-p3`,
  `src.bak-20261204-p3`, `server.ts.bak-20261204-p3`,
  `.knob_store.json.bak-20261204-p3` (md5 `f398ea5f…` before the deploy),
  `.knob_ranking.sqlite.bak-20261204-p3`. Pi load at deploy time: 0.76.
- Pi clone pulled to the feature commit; bundle built in the clone
  (`vite build`, 17 s on the Pi) — the bundle hash matches the imac2
  build exactly: `index-CNZuZK-l.js`. (A root-owned `.git/objects` in
  the Pi clone blocked the first pull; ownership returned to `dtrh`.)
- `src/`, `server.ts`, `dist/` synced to `/var/www/knob`, `knob.service`
  restarted, health OK, `/api/leaderboard` shape unchanged,
  `/api/replays/server` answering `[]` before the smoke.

## Live smoke (production, 2026-12-04 ~23:22 EST)

Scripted WS clients against `wss://knob.dtrh.net/ws` (handles
SmokeP3A / SmokeP3B / SmokeP3Watcher):

- Both players sent `queue:join` (ranked) and were matched into the
  same room **KNOB-5783**; both received `match:begin`.
- The watcher spectated: begin with `spectating: true` and
  `selfPlayerId: ""`, snapshots flowing; `GET /api/lobbies` showed the
  room `live: true`, `spectatorCount: 1`, `playerCount: 2`.
- Players disconnected; the AI played the classic match out (winner:
  Anvil, a backfill bot) and the watcher received `match:over` with
  `spectated: true`, `profile: null`.
- `GET /api/replays/server` then listed the match: `rated: true`,
  **345 frames**, players `[SmokeP3A, SmokeP3B]`; the full replay
  fetched with 345 frames and 4 player metas.
- Leaderboard self rows: SmokeP3A 1 rated match, SmokeP3B 1, watcher 0.
- `POST /api/matchmake` on production: **410**.

## Known limits / left for later

- **Per-mode boards** remain a later switch, unchanged from P2 (needs
  per-mode match recording first).
- **One queue pool** by design (above). If a second server ever exists,
  region partitioning becomes a real question.
- **Spectator chat** is receive-only in effect: spectators get room
  broadcasts; their chat sends are dropped because they hold no seat.
- Server replays keep the newest 20 matches; the P2 match log remains
  the permanent record of results.
- The queue has no estimated-wait or cancel-from-lobby-screen beyond
  the Searching toggle; the waiting payload already carries position
  and elapsed time for a richer UI later.

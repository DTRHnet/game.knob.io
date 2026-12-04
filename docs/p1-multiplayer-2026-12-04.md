# P1 — Server-authoritative multiplayer + profile security (2026-12-04)

Implements plan §5 (P1) and the §6 security prerequisite from
`knob-io-multiplayer-plan-2026-12-04.md`. Code commit `66490ee`.
Deployed to knob.dtrh.net the same day (record at the bottom).

## Decisions taken on the plan's 5 open items (Kev away; plan recommendations)

1. **Identity for ranked:** claimed-handle + browser token (light, open
   to friends). Implemented now as the profile-write gate (below); the
   ranked board itself is still P2.
2. **First multiplayer scope:** room-code friend matches. Public
   matchmaking queue untouched (still the cosmetic stub) — P3.
3. **Feel default:** current floaty preset stays the default; `snappy`
   remains a preset/room choice pending Kev's A/B playtest.
4. **Server home:** the Pi. The room sim is a self-contained module
   (`src/game/matchroom.ts`), so a future VPS match node is a
   deployment change, not a rewrite.
5. **Repo posture:** stays public; the runtime store and release zips
   stay out of git (P0 hygiene stands).

## What was built

### Server (`server.ts`, `src/game/matchroom.ts`, `src/game/netmatch.ts`)

- `lobby:start` is now a server action. The server builds the match
  from the room (mode/map/advanced-physics/ranked), seats the room's
  humans, backfills to 4 knobs with the shared AI, and sends each
  seated client a `match:begin` (map, config, seeds, own player id).
- One authoritative sim per room: the same pure-TS `physics.ts` the
  browser runs, `stepMatchFixed` at 120 Hz, snapshots broadcast at
  30 Hz. A snapshot carries player kinematics + stocks/objective
  state, dynamic platform/zone state, the match clock/objectives, and
  the step events accumulated since the previous snapshot (KOs,
  captures, shatters) for deterministic client FX.
- `match:input` is no longer a relay (the relay is deleted). Inputs are
  sanitized (`sanitizeInput`: strict booleans, clamped analog, finite
  aim only) and stored per seat with sequence numbers; stale sequences
  cannot rewind a player.
- Disconnects: the seat's last input holds for a 5 s grace period,
  then the AI drives it. Rejoining the room under the same name
  rebinds the seat and immediately receives `match:begin` + a current
  snapshot.
- Match end is server-declared (`match:over` with standings). The
  server — and only the server — writes results: matches/wins/KOs and
  per-map stats for every server match; MMR (existing `updateMmr`
  formula) only for ranked rooms with ≥2 humans.

### Profile security (plan §6 prerequisite, `src/game/profile.ts`)

- `POST /api/profile` used to accept a complete profile, MMR included,
  from anyone. Now the merge is whitelist-shaped: only `region` and
  `loadout` can move; MMR, tier, season and every stat are taken from
  the stored profile (`mergeClientProfilePost`, unit-tested with a
  forged `mmr: 9999` post).
- Handles are claimed: the first write for an unclaimed handle issues
  a random token (returned once); the server stores only its sha256.
  Later writes must present it (`x-knob-token` header) or get 403.
  `POST /api/profile/claim` claims explicitly. The client keeps the
  token in localStorage and sends it on profile saves.
- Consequence, deliberately: **local solo matches are practice now.**
  `finalizeMatch` no longer posts a self-computed profile (the server
  would strip the stats anyway); solo results show on the result
  screen but move no numbers. Stats and MMR move only in online
  server matches, which is the entire point of §6.

### Client (`src/App.tsx`, `src/game/netclient.ts`)

- The net client is its own module, not more branches in the frame
  loop (plan §8 scope risk). On `match:begin` the client recreates the
  match state locally as a render/prediction surface.
- Every snapshot rebases that state (`applySnapshot`). The local
  player is predicted: steps past the snapshot are replayed from the
  logged inputs, and the residual error is applied as a visual offset
  decaying over ~100 ms instead of a teleport. Remote humans are
  extrapolated from the last input the server applied for them, and
  additionally rendered through a one-snapshot interpolation buffer
  (visual only — removed before each physics step, never fed back).
  Bots are extrapolated with the shared AI.
- Inputs are sent at ~30 Hz with sequence numbers. Local vs-bots play
  is untouched and works exactly as before (same code path as P0).

### Bug found by the new integration test (real, pre-existing)

The server's 12 ms anti-spam throttle applied to *every* WS message
and silently dropped control messages: a `lobby:start` sent a few ms
after `lobby:join` (a fast client, or any client on loopback/LAN)
vanished and the room wedged with no error anywhere. The throttle now
applies to `match:input` only, which is the stream it was written for.

## Tests

40/40 green (`tsx --test src/game/*.test.ts`), tsc clean:

- 33 pre-existing (physics/input/renderer) — unchanged.
- 6 new unit tests (`netmatch.test.ts`): input sanitization, snapshot
  build/apply roundtrip, RoomMatch two-human sim with bot backfill
  and snapshot draining, disconnect→AI takeover + seat reclaim,
  match finish + results, forged-profile merge.
- 1 integration test (`net-integration.test.ts`): boots the real
  server on a scratch port/store, creates a room, joins two
  independent WS clients, starts the match, and asserts both receive
  ≥15 snapshots with strictly increasing ticks, byte-identical player
  arrays at a shared tick, and >30 px displacement under held inputs
  for both players; then asserts the profile endpoint ignores forged
  MMR, issues a claim token on first post, 403s tokenless writes, and
  accepts cosmetic writes with the token.
- Test-writing note: two harness bugs were found and fixed on the way
  (a WebSocket 'open' listener attached after awaits can miss the
  event and hang; killing the `tsx` shim orphans the real server,
  which then holds the test runner's stdio open — the test now spawns
  node with the tsx loader directly, the same shape as production).

## Deploy record (2026-12-04)

- Backups: `/var/www/knob/dist.bak-20261204-p1`,
  `src.bak-20261204-p1`, `server.ts.bak-20261204-p1`.
- Synced repo `src/` + `server.ts`; bundle built in the repo
  (`index-WbX4iJwX.js`, replaces `index-BgEIFGCK.js`); `dist/` synced.
- `knob.service` restarted, active; local health ok.
- Public check (off-Pi): https://knob.dtrh.net returns 200 and serves
  `index-WbX4iJwX.js`.
- Live smoke against the deployed service (port 3007): two headless
  WS clients joined one room, both received `match:begin` and 105
  snapshots each in ~3.5 s with identical worlds. No rollback needed.
- Live store at deploy time: `.knob_store.json` md5
  `fc5d51dfd84a732345a8cb188170a8f8` before the deploy and still
  unchanged after the smoke's snapshot phase. Addendum (16:08:34 UTC):
  the smoke match did not end when the smoke clients disconnected —
  both seats fell to AI after the grace period and the match played
  out to its time limit, at which point the server recorded the
  result (new `Alice`/`Bob` profiles, one casual match each, no MMR
  movement) and saved the store, md5 becoming
  `0c316513aa24f5a0c7c436fed52ed3c7`. That is the design working as
  specified (a started match completes and is scored by the server;
  per plan §5, leaving early does not dodge a result) — noted here
  because it means a "store unchanged" claim only holds until the
  first match finishes, by design.

## Known limits / what remains

- **Ranking board (P2):** no leaderboard endpoint or board UI yet;
  MMR now moves trustworthily under the hood for ranked room matches.
  Placement gate, SQLite migration, season handling all still P2.
- Ranked integrity caveat: room `ranked` is still a lobby flag anyone
  can set when creating a room; with ≥2 humans the MMR moves are real.
  Fine for friends-era play; the P2 board should decide which rooms
  count (e.g. ranked only via matchmaking/queue rules).
- Pause in an online match is a local overlay only — the server sim
  keeps running (standard for live matches); on resume the next
  snapshot rebases the client.
- No spectator mode for in-progress matches, no server replay viewer
  (P3). Client-recorded replay clips of online matches are the
  client's predicted view, not the authoritative frames.
- Prediction is single-player only by design; remote extrapolation
  uses held inputs, so a remote player who changes direction sharply
  can be visibly corrected at the next snapshot (30 Hz bound).

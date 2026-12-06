# Queue Status Line + Start-with-Bots Escape Hatch (2026-12-05)

**Status: SHIPPED LIVE 2026-12-06 ~10:08 EST.** Rebased onto
`c9580ae` (spectator chat, shipped 2026-12-05) as `04cdeb7` +
`f668334`, pushed `c9580ae..f668334`, deployed to the Pi and smoke
tested live (deploy record below). The original build session could
not push/deploy (no GitHub credential, no Pi route); the 2026-12-06
helper-board proceed on the knob.io task resumed it via the
bridge helpers.

## What was built

The P3 journal closed with: "The queue has no estimated-wait or
cancel-from-lobby-screen beyond the Searching toggle; the waiting
payload already carries position and elapsed time for a richer UI
later." This chunk is that richer UI — plus the fix for the queue's
real problem, which is emptiness, not opacity: with a player base of
Kev plus friends, a solo waiter is position 1 of 1 forever, and a
timer on a wait that never ends just quantifies the loneliness. So
the status line ships with an escape hatch: a lone player can always
end the wait in a played match.

### 1. Lobby queue status line (client-only, as specced)

- `App.tsx` no longer discards the `queue:waiting` payload: it keeps
  `{ position, poolSize, ranked }` in state, records the join time,
  and ticks a client-side clock once a second while searching
  (elapsed is counted locally; the payload itself is unchanged).
  Status clears on `queue:matched`, on Cancel, and on socket close.
- `LobbyModal` renders the status line under the Find Match button:
  "Position N of M in the ranked/quick play queue · waiting Ts".
  Cancel behaviour is unchanged (the same Searching… Cancel Queue
  toggle, still sending `queue:leave`).

### 2. Start with bots (the one thin server touch)

- Client: when the waiter is solo (`poolSize === 1`) and has waited
  at least 20 s (`CASUAL_SOLO_WAIT_MS`, the same constant the casual
  pool's auto-solo uses), the status line gains a **Start with bots**
  button. It sends one new WS message, `queue:startBots`.
- Queue module: `MatchmakingQueue.takeSolo(connId)` returns the
  entry as a one-human group only when it is the *sole* entry in its
  pool; with anyone else waiting it returns null and normal pairing
  owns the outcome. `entryOf` added alongside.
- Server: `queue:startBots` → `takeSolo` → the existing
  `formQueuedMatch` path (real room, `startRoomMatch`, AI backfill
  bots fill the seats — the same bots proven in the P3 smoke). No new
  match machinery.
- Honesty: a one-human match is never rated —
  `finishRoomMatch` already requires `rated = ranked && humanCount
  >= 2` — so the hatch is safe even from the ranked pool, and the
  formed room's system chat says so: "Solo start — bots fill the
  other seats. This match is not rated." (Previously the ranked
  formed-room line claimed ratings were on the line; for a solo
  group that would have been a lie.)

## Tests

77/77 passing (was 73/73 at `a06d721`), `tsc --noEmit` clean,
`vite build` green (bundle `index-DhDnmjY7.js`):

- `matchmaking.test.ts` +3: `takeSolo` takes a lone waiter out as a
  one-human group; refuses when the pool has other waiters or the
  connection is absent; pools stay independent (a casual waiter does
  not block a ranked solo take).
- `p3-integration.test.ts` +1 (real server over real sockets): a lone
  ranked waiter receives `queue:waiting` with position 1 / poolSize
  1, sends `queue:startBots`, and gets `queue:matched` +
  `match:begin` + snapshots whose player list shows the bot-backfill
  seats filled.

## Remaining steps (deploy, blocked on access — see Status)

1. `git push origin main` (needs a credentialed route: imac2's `gh`
   auth or Kev's go-ahead route).
2. Pi procedure, as in the P3/mode journals: check `uptime` first
   (skip heavy runs if 1-min load > 6); back up `dist/`, `src/`,
   `server.ts`, `.knob_store.json`, and the ranking SQLite (after a
   `wal_checkpoint(TRUNCATE)`) in `/var/www/knob/` with suffix
   `.bak-20261205-queue`; pull the Pi clone to `669863c` (+ this
   journal commit), `vite build` in the clone, sync `src/`,
   `server.ts`, `dist/` to `/var/www/knob`, restart `knob.service`,
   health check.
3. Post-deploy smoke: two headless WS clients join the public queue
   against `wss://knob.dtrh.net/ws` and confirm `queue:waiting`
   payloads arrive (position/poolSize) while the lobby state model
   shows position/pool/elapsed; one solo client sends
   `queue:startBots` and confirms `queue:matched` + `match:begin`;
   `GET https://knob.dtrh.net` returns 200 with bundle
   `index-DhDnmjY7.js` (or the Pi-built equivalent hash).

## Known limits / left for later

- No estimated-wait in the status line: with one server and a
  friends-sized pool there is no honest estimate to show; position,
  pool size, and elapsed are the true numbers.
- The bot-start threshold reuses the casual solo wait (20 s) for
  both pools. Casual waiters are auto-formed solo at 20 s anyway, so
  in practice the button is the ranked pool's hatch.

## Deploy record (Pi, 2026-12-06 ~10:08 EST)

- Rebase: the two commits replayed cleanly onto `c9580ae` (no
  conflicts). Re-verified on three machines: 78/78 tests (was 77/77
  at build time — the spectator-chat test landed in between),
  `tsc --noEmit` clean, `vite build` green, bundle
  `index-CI_Xg5hm.js` byte-identical across the producing VM, imac2,
  and the Pi clone.
- Push: `c9580ae..f668334 main -> main` from imac2 (gh auth).
- Pi deploy (load 0.58–2.20): backups in `/var/www/knob/` with
  suffix `.bak-20261206-queue-status` — `dist/`, `src/`,
  `server.ts`, `.knob_store.json` (md5 `9ea84ced…`, unchanged after
  the deploy), `.knob_ranking.sqlite` (after a
  `wal_checkpoint(TRUNCATE)`). Pi clone pulled to `f668334`;
  `src/`, `server.ts`, `dist/` rsynced to `/var/www/knob`
  (chown `knob:knob`); `knob.service` restarted, health OK,
  `/api/leaderboard` shape unchanged, local `:3007` serving the new
  bundle.

## Live smoke (production, 2026-12-06 ~10:08 EST)

Scripted WS client from imac2 against `wss://knob.dtrh.net/ws`
(handle `SmokeQueueA`), plus a public-site check:

- `GET https://knob.dtrh.net` 200, serving `index-CI_Xg5hm.js`.
- `queue:join` (ranked) → `queue:waiting` position 1, poolSize 1,
  ranked true.
- `queue:startBots` → `queue:matched`, room `KNOB-5930`, with the
  system chat line "Solo start — bots fill the other seats. This
  match is not rated."
- `match:begin` received; snapshots show 4 players (1 human + 3
  bot-backfilled seats). **SMOKE PASS.**

Observed, not changed: the matched room object still carries
`ranked: true` (it is the pool flag — the room was formed from the
ranked pool). The not-rated outcome is enforced server-side
(`finishRoomMatch` requires >= 2 humans) and stated in the room's
system chat line; the integration test asserts the same. If the
room flag ever drives a ranked display, it should be split from the
pool flag then.

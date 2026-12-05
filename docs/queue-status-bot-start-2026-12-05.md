# Queue Status Line + Start-with-Bots Escape Hatch (2026-12-05)

**Status: BUILT + TESTED LOCALLY, DEPLOY PENDING.** Feature commit
`669863c` on local `main` (on top of `a06d721`). The push and the Pi
deploy could not run from the producing session: this VM holds no
GitHub credential for `DTRHnet/knob.io` (HTTPS push asks for a
username; the VM's SSH key is not a GitHub key), SSH to the Pi is
`Permission denied (publickey)` for the VM key, and the Pi bridge
(v2.1.0) answers `bad token` — its named token is Kev-supplied per
session and none was in this session. Deploy + live smoke remain
owed; the exact remaining steps are at the bottom.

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

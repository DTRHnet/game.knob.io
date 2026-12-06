# Net-play debug overlay (plan §4.7) — 2026-12-06

Chunk: the plan's §4.7 item — a debug overlay showing tick, RTT, and
correction size so "feels laggy" becomes a number. Built by the Helper
board worker on the Helper board task 82 rotation cycle.

## What was already done (checked first, not redone)

- §4.4 soften speed cap: already shipped (physics.ts quadratic falloff +
  exponential overspeed bleed; docs/p0-chunk3).
- §4.6 speed readability: already shipped (renderer `cameraLeadOffset` +
  `trailSpeedScale`; docs/p0-chunk3).
- Region honesty: half-done — the queue note is honest ("regions are
  labels only"), but the profile region picker and "Open Regional
  Lobbies" heading still imply a choice. Left for a later chunk.
- Season rollover: archive schema exists (`season_archive`,
  `archiveStandings`) but no rollover entry point; needs Kev's call on
  timing. Not this chunk.

## What changed

- `src/game/netclient.ts` — `NetStats` + `getNetStats()` (server tick,
  client tick, tick lag, RTT, last/max correction px, snapshot
  interval); `recordPong(sentAtMs, nowMs)` (ignores NaN/negative/>10 s
  values); rebase corrections recorded (clamped at the existing 160 px
  `MAX_CORRECTION_PX`, now a named constant).
- `server.ts` — `net:ping` → `net:pong` echo with the client's timestamp,
  before the room-gated branches, never throttled.
- `src/App.tsx` — pings every 2 s while an online match runs; handles
  `net:pong`; refreshes stats at HUD cadence (0.18 s) while the overlay
  is on; `NET` toggle in the HUD; overlay panel bottom-left (tick
  srv/cli/lag, RTT, snap interval, correction last/max).
- `src/components/GameHud.tsx` — optional `netActive` / `showNetDebug` /
  `onToggleNetDebug` props; the NET button renders only in online
  matches (local matches have no NetClient).
- `src/game/net-debug.test.ts` (new, 6 tests) — empty start state, pong
  validation, snapshot tick + interval, correction clamp at 160 px,
  session-max tracking across rebases, tick lag arithmetic.
- `src/game/net-integration.test.ts` — ping/pong round trip asserted
  against the real booted server.

## Verification

- `npx tsc --noEmit` clean.
- `npx tsx --test src/game/*.test.ts`: **84/84 green** (78 before + 6
  new). One earlier full-suite run showed a spectator-chat timeout;
  re-run passed — flaky timing in that test, unrelated to this change
  (no spectator-chat code touched).
- `npm run build`: bundle `dist/assets/index-CGZnEmHk.js`.
- Deploy: `/var/www/knob` backups `dist.bak-20261206-netdebug` +
  `src.bak-20261206-netdebug`; `src/`, `server.ts`, `dist/` synced;
  `knob.service` restarted; `/api/health` ok; live page serves the new
  bundle.

## Notes / owed

- The commit is Pi-local (this clone has no GitHub auth; `gh` is not
  logged in on the Pi). Push to DTRHnet/knob.io is owed from imac2 —
  fetch this commit from the Pi or re-apply it there. The Pi clone was
  rebased onto origin/main `8583bd8` before deploy, so the tree is
  current.
- Live smoke of the overlay itself (click NET in a real online match
  and watch numbers move) was not run from here — no browser session
  in this run. The server leg is proven by the integration test; the
  client leg by tsc + build + bundle inspection. Worth a look on the
  next real match.

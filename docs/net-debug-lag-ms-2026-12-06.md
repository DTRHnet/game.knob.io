# Net-debug lag figure: ms + freeze at match end — 2026-12-06

Chunk: the lag-figure follow-up from the 4.7 live smoke (task 82, note 41).
Built by the Helper board worker on the Helper board task 82 rotation cycle.

## The smoke finding (note 41)

In a real online match (room KNOB-1042) the overlay's lag figure grew
4 -> 1729 across ~20 s while RTT held 111-114 ms and play was smooth.
It is not ~1.7 s of real lag: the figure was the raw difference of two
counters on different clocks, and once the server tick froze at match
end the client tick kept running.

## Root cause (found in code this chunk)

`stepMatchFixed` (physics.ts) increments the step counter for every
substep even when `stepMatch` early-returns because the state is
finished. The server never steps a finished state (`RoomMatch.advance`
returns early), but the client kept calling `NetClient.update` on the
finished sim until the shell flipped to gameover — so the client tick
advanced at 120 Hz against a frozen server tick and `tickLag` grew
unboundedly. A unit conversion alone would have kept the lie in ms.

## What changed

- `src/game/netclient.ts` — `NetStats` gains `tickLagMs` (tick gap x
  1000/120 at the fixed step); `getNetStats()` computes it. `update()`
  returns early once the applied snapshot is finished, so the client
  tick freezes at its true end-of-match value instead of running on.
- `src/App.tsx` — the panel shows `lag {ms} ms` instead of raw ticks;
  it stays visible (frozen) on the gameover screen so the final figures
  can be read after the match; `finalizeNetMatch` captures the exact
  end-of-match stats for that frozen panel; `startNetMatch`,
  `startPlayMatch`, and `startShowcaseMatch` clear stale stats so a
  finished online match's figures never show during a later local
  match.
- `src/game/net-debug.test.ts` (2 new tests) — `tickLagMs` is the tick
  gap converted at 120 Hz; a finished snapshot freezes the client tick
  across later updates (the regression test for the smoke drift).

## Verification

- `npx tsc --noEmit` clean.
- `npx tsx --test src/game/*.test.ts`: **86/86 green** (84 before + 2
  new).
- `npm run build`: bundle `dist/assets/index-*.js` (hash below).
- Deploy: `/var/www/knob` backups `dist.bak-20261206-lagms` +
  `src.bak-20261206-lagms`; `src/`, `server.ts`, `dist/` synced;
  `knob.service` restarted; `/api/health` ok; live page serves the
  new bundle.

## Notes / owed

- Commits are Pi-local (this clone has no GitHub auth; `gh` is not
  logged in on the Pi). Push to DTRHnet/knob.io is owed from imac2 —
  this chunk's commit joins 6fd602c + a8ce721 in that owed push.
- Live smoke of the frozen gameover panel (play a real online match to
  the end with NET on and read the final figures) was not run from here
  — no browser session in this run. The freeze is proven by the unit
  test; the panel itself by tsc + build + bundle inspection. Worth a
  look on the next real match.

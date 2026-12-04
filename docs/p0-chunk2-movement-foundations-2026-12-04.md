# P0 chunk 2 — movement & foundation fixes (2026-12-04)

Implements the decision-free items from plan §4 (movement polish), in the
plan's priority order. Baseline before this chunk: 18/18 tests green
(`physics.test.ts`). After: **28/28 green** (18 physics + 5 input-queue +
5 new physics/input behaviours), `tsc --noEmit` clean, `vite build` clean.

## What landed (one commit per item)

1. **Input latch** — `785b3d3`, `749d773`, `5a28392`
   New pure module `src/game/input.ts`: an `InputQueue` that latches
   timestamped input snapshots and serves them to the fixed 120 Hz steps
   in order. Guarantee: every latched state is served for at least one
   full step before the next replaces it, so a tap that starts and ends
   between two polls (the old failure on 120/144 Hz displays) now
   registers as a one-step press and the 120 ms jump buffer sees it.
   - `stepMatchFixed` gained an optional `inputForStep` provider keyed by
     a step counter (`FixedStepOptions`), so substeps consume the inputs
     that belong to their own simulation time.
   - `App.tsx` assembles the human snapshot in one place
     (`buildHumanInput`): keyboard and touch handlers latch at event
     time, the frame loop poll-latches the gamepad (it has no events),
     and the sim consumes the queue per substep. Queue timestamps use the
     sim frontier (steps run + partial accumulator), so pause/blur can't
     desynchronise the latch clock.
   - This queue is also the exact input stream the P1 network code will
     send (plan §4.1/§5).

2. **Analog magnitude** — `749d773`, `5a28392`
   `shapeAnalog` (in `input.ts`): ~0.15 deadzone (kills stick drift),
   rescale, x^1.3 response curve. `PlayerInput.moveX` (-1..1) overrides
   the left/right booleans when non-zero: magnitude scales acceleration
   AND the self-propelled speed cap in the forces stage (knockback can
   still exceed the cap — the clamp only bites on same-direction
   self-acceleration, as before). A shared `inputDirX` helper makes the
   collision stage (bounce nudges, moving-platform carry) read the same
   intent; before this, it re-derived direction from the booleans only.
   Gamepad left stick and the touch move stick feed `moveX`; dpad and
   buttons stay digital. Test-pinned: moveX=1 is bit-identical to
   holding Right; half push settles at ~half top speed.

3. **Accumulator fix** — `6f6bbe5`
   Old behaviour: frame dt clamped to 0.05 s, max 8 substeps, leftover
   backlog silently zeroed — below ~66 fps the game ran in slow motion
   with no trace. New: up to a 0.25 s frame slice / 30 substeps per
   frame; whole steps that still don't fit are dropped deliberately
   (sub-step remainder kept, preserving accumulator phase) and the
   dropped seconds are **counted** in `droppedSecondsRef` (App keeps the
   counter in `droppedSimSecondsRef`; surfacing it in a debug overlay
   lands with plan §4.7's overlay in P1). Tests pin 10 fps real-time
   behaviour (120 steps/s, zero dropped), the 30-step budget, hitch
   accounting (1 s hitch = 0.75 s counted), and cap drops.

4. **Snappy preset (built, NOT default)** — `7265e5f`
   `PHYSICS_PRESETS.snappy`: gravity 480→620, jump impulse 340→395
   (same ~125 px apex, ~20% less air time), horizontal accel 560→720,
   plus the new `sv_turnaround_boost` cvar at 1.6 (acceleration
   multiplier while input opposes velocity). The cvar defaults to 1.0,
   so standard/moon/bouncy/heavy/high_momentum and the shipped default
   feel are bit-identical to before. Lobby preset picker gains a
   "Snappy" button. **Kev decides the default after A/B playtests**
   (plan decision 3) — nothing here changes what a fresh match uses.

## Not in this chunk (per plan sequencing)

- §4.4 asymptotic speed cap, §4.6 camera velocity-lead / speed-scaled
  trails: still owed, they're feel polish on top of these foundations.
- Deploy: these commits are repo-only. The deployed app at
  /var/www/knob serves `server.ts` from source via tsx, so the
  server-side module changes would go live on a `knob.service` restart,
  and the client changes need a fresh `vite build` copied into the
  deployed tree. **Neither was done** — deploy/restart is a separate,
  deliberate step.

## Verification notes

- Tests run with the deployed tree's tsx against this repo (the repo has
  no node_modules of its own): `tsx --test src/game/physics.test.ts
  src/game/input.test.ts` → 28 pass / 0 fail.
- Typecheck used a temporary `node_modules` symlink to the deployed
  tree, removed afterwards; tree left clean.

## Deployed — 2026-12-04

The deploy step described above was carried out on 2026-12-04
(12:04 UTC):

- Pre-deploy backups (kept, per move-never-delete):
  `/var/www/knob/dist.bak-20261204-p0chunk2` (the old dist,
  `index-CJ9enyHG.js`) and `/var/www/knob/src.bak-20261204-p0chunk2`
  (the seven pre-existing source files that were overwritten; the two
  new files, `src/game/input.ts` and `src/game/input.test.ts`, had no
  predecessor to back up).
- Fresh `vite build` from this repo at 7557e5a. The build is
  deterministic: it reproduced bundle `index-CtMmKq_m.js`
  (md5 ce996fb3155189729e179c4e3caf7a39) and `index-BT1PpnY3.css`.
  The nine changed/new `src/` files were synced into `/var/www/knob`
  (knob:knob, mode 640), restoring deployed == repo source parity for
  everything this chunk touched, and the new dist was installed in
  place of the old one.
- `knob.service` restarted (new MainPID 127678). Verified: service
  active; `http://127.0.0.1:3007/` and `https://knob.dtrh.net` both
  return 200 and serve the new bundle; the Snappy preset is present
  in the served JS (the lobby-picker marker from `LobbyModal.tsx`);
  the live store `.knob_store.json` was untouched (md5
  fc5d51dfd84a732345a8cb188170a8f8, 13,506,780 bytes, mtime
  unchanged). No rollback was needed.

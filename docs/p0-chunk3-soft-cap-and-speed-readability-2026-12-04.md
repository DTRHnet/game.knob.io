# P0 chunk 3 — soft speed cap + speed readability (2026-12-04)

The last two movement-polish items from the plan (§4): the asymptotic
soft speed cap (§4.4) and velocity-lead camera + speed-scaled trails
(§4.6). P0 is now code-complete; what remains in P0 is playtest A/B of
the snappy preset default (Kev's call) before P1 multiplayer.

Commits:

- `12f3b2e` feat(physics): asymptotic soft speed cap with overspeed
  bleed-back (plan 4.4)
- `01d9912` feat(render): velocity-lead camera + speed-scaled trails
  (plan 4.6)

## §4.4 — soft cap (`src/game/physics.ts`)

The self-propelled acceleration block no longer hard-clamps at
`effectiveMaxSpeed × moveMag`. Instead:

- **Approach:** acceleration is scaled by `1 − ratio²`, where
  `ratio = clamp(along-direction speed / self cap, 0, 1)`. Top speed
  is approached asymptotically (a tanh curve) and never crossed under
  the player's own power — for every shipped preset, one 120 Hz step's
  delta is always smaller than the remaining headroom (worst case
  ≈36 px/s of step vs ≥410 px/s of cap). Low-speed feel is unchanged:
  the falloff is ≈1 below half the cap. The turnaround boost and the
  analog magnitude scaling of the cap work exactly as before
  (reversing uses ratio 0, i.e. full accel × boost).
- **Overspeed:** knockback and bounce-chain speed above the cap is
  not clamped and own power adds nothing up there. While the player
  keeps pushing in that direction, the excess bleeds back toward the
  cap exponentially at `SOFT_CAP_RECOVERY_PER_SEC = 2.4`/s (excess
  halves roughly every 0.29 s). When a bounce chain ends and the cap
  drops, the same bleed replaces the old wall. The global safety
  ceiling (`max(2.1 × cap, 880)`) is unchanged, as is the fall-speed
  cap.
- **Settling:** with linear damping acting as before, held-input top
  speed settles at ~0.98 × cap (the damping equilibrium), from both
  directions — from rest up the tanh curve, from overspeed down the
  exponential bleed.

Tests (3 new, in `physics.test.ts`): approach curve (monotonic,
never crosses the cap, ~0.88 × cap at 1 s, >0.96 × cap at 3 s);
knockback overshoot at 800 px/s (no first-step snap — still ~792
after one step — monotonic bleed, ~30% of the excess left at 0.5 s,
settled onto the cap by 2 s); bounce-chain end (chain of 8, cap
drops 754 → 410, speed glides down and hugs the base cap). Note the
settle band is pinned as [0.97, 1.05] × cap rather than "never a
hair under": once the excess is nearly gone, linear damping carries
vx fractionally below the cap before the asymptotic tail balances
it — the contract is *no snap, no wall*, and the tests pin exactly
that.

## §4.6 — speed readability (`src/game/renderer.ts`, `src/App.tsx`)

Client-side only; the sim and replay format are untouched.

- **Velocity-lead camera:** the spectator follow camera now aims at
  `player pos + cameraLeadOffset(vx, vy)` — velocity ×
  `CAMERA_LEAD_TIME_SEC = 0.22` s, vector-clamped to
  `CAMERA_LEAD_MAX_PX = 90` px so a hard knockback doesn't whip the
  camera. (The playing camera is the fixed full-arena view; the
  follow cam is the only moving camera.) The lead is a pure exported
  helper in `renderer.ts`.
- **Speed-scaled trails:** `drawPlayerTrail` scales by
  `trailSpeedScale(speed)` with reference `TRAIL_SPEED_REF_PX =
  600` px/s: at rest the trail is a faint stub (width ×0.6, alpha
  ×0.4, ~30% of the points drawn); at ≥600 px/s it is full length at
  width ×1.45 / alpha ×1.25. Bounce-chain speed now *looks* faster
  as it stacks, per the plan. Also a pure exported helper.

Tests (2 new, in `renderer.test.ts`): lead proportionality,
magnitude clamp (axis + diagonal), sign following; trail scale
monotonic in speed and saturating at the reference speed.

## Verification

- Baseline before chunk 3: 28/28 (`tsx --test src/game/physics.test.ts
  src/game/input.test.ts`).
- After: **33/33** (28 + 3 soft-cap + 2 renderer), `tsc --noEmit`
  clean.
- Fresh `vite build` at `01d9912`: bundle `index-BgEIFGCK.js`
  (md5 40962f060ecfd6e7d2ba03a7e9facfc9), CSS unchanged
  (`index-BT1PpnY3.css`).

## Deploy

_(deployment record appended below, as with chunk 2)_

## Deployed — 2026-12-04

Carried out 2026-12-04 (~12:20 UTC), following the chunk-2 pattern:

- Pre-deploy backups (kept, per move-never-delete):
  `/var/www/knob/dist.bak-20261204-p0chunk3` (the old dist,
  `index-CtMmKq_m.js`) and `/var/www/knob/src.bak-20261204-p0chunk3`
  (the four pre-existing source files that were overwritten;
  `src/game/renderer.test.ts` is new and had no predecessor).
- The five changed/new `src/` files were synced into `/var/www/knob`
  (knob:knob, mode 640) with a byte-parity check against the repo,
  and the fresh dist from the build above was installed in place of
  the old one.
- `knob.service` restarted (new MainPID 131148). Verified: service
  active; `http://127.0.0.1:3007/` returns 200 and references
  `index-BgEIFGCK.js`; the bundle served locally md5-matches the
  repo build (40962f060ecfd6e7d2ba03a7e9facfc9); externally,
  `https://knob.dtrh.net` returns 200, references the new bundle,
  and the bundle fetched through Cloudflare md5-matches too. The
  live store `.knob_store.json` was untouched (md5
  fc5d51dfd84a732345a8cb188170a8f8, 13,506,780 bytes, mtime
  unchanged).
- One false start, recorded honestly: the first deploy attempt's
  verification included `curl https://knob.dtrh.net` *from the Pi*,
  which returned 000 and triggered a full rollback. Cause: the Pi
  resolves its own hostname to ::1 (a local self-signed endpoint),
  so that check can never pass from the Pi — the deploy itself was
  healthy (all local checks green). The rollback restored the old
  bundle cleanly, the check was moved off-Pi, and the second attempt
  (above) succeeded. Lesson: verify this site's public face from
  anywhere except the Pi itself.

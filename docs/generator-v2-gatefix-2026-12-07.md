# Generator v2 gate-fix cycle — 2026-12-07

Helper board task 223. The §3.1 grammar shipped at 3/9 (see
docs/generator-v2-2026-12-07.md); this cycle fixes the six failing
candidates plus the recovery-tools derivation question.

**Result: 3/9 → 6/9 passing after rounds 1–3, 6/9 → 7/9 after
round 4, 7/9 → 8/9 after round 5** (seedBase 7001, 24 mixed + 40 symmetry throughout). **Round 8: 5/9 → 6/9 promoted** under the two-seed rule (7001 + 9001) — g7's floor lever clears both its failing seeds.
Rounds 1–3 fixed gen2-g2 (harness), gen2-g6 (tower top), gen2-g9
(terraces jet). Round 4 fixed gen2-g4 (highs widened: gen-high-r
1.3% → 1.8%). Round 5 fixed gen2-g3 (high lane restored: timeout
25.0% → 20.8%). Round 8 promotes gen2-g7 (floor 700 → 640); the remaining one-seed failures are g3 (timeout at 9001), g5 (stuck 1 at 9001) and g8 (recovery + stuck 1 at 9001) — see Round 8. No gate was weakened; no threshold changed. No Pack-1 or shipped map data
touched; no live service touched; no push to GitHub (local commit
only, per standing rules). Trust-ladder wiring (§3.2) not started.

## Baseline → final (seedBase 7001)

| Candidate | Baseline | Final | Failing metric(s), final |
|---|---|---|---|
| gen2-g1 duel-floor · slate · break-surge | PASS | **PASS** | — (identical numbers every round: 27 s, recovery 86/584 raw) |
| gen2-g2 duel-floor · forge · gate-switch | FAIL recovery 13.6% | **PASS** | — (recovery gate now skipped; raw 79/579 unchanged) |
| gen2-g3 air-lanes · mesa · bumper · gate-switch | FAIL recovery 10.3% | **PASS** | — (median 42.8 s, timeout 20.8%, recovery 28.4%, stuck 0) |
| gen2-g4 air-lanes · sky · bumper | FAIL recovery 5.3%; occupancy 0.9% | **PASS** | — (gen-high-r 1.9%, gen-high-l 2.5%; timeout 16.7%, recovery 32.3% — improved by the same lane restore) |
| gen2-g5 tower · slate | PASS | **PASS** | — (median 39.1 → 48.9 s, still inside 12–60 s) |
| gen2-g6 tower · slate · timer-wind | FAIL occupancy 1.1% | **PASS** | — (gen-top 1.1% → 2.6%) |
| gen2-g7 pinball · forge · magnet · detonate | FAIL median 84.2 s; timeout 29.2% | **PASS (round 8)** | promoted under the two-seed rule — floor 700 → 640: 7001 median 47.9 s / timeout 0% / stuck 0, 9001 median 45.3 s / timeout 8.3% / stuck 0 |
| gen2-g8 pit · slate · gate-switch | PASS | **PASS** | — (identical numbers every round) |
| gen2-g9 terraces · forge · bumper · break-surge | FAIL median 66 s; timeout 41.7% | **PASS** | — (median 52.9 s, timeout 12.5%, recovery 50.0%) |

Round files: `docs/generator-v2-gatefix-r1-2026-12-07.json` (5/9),
`docs/generator-v2-gatefix-r2-2026-12-07.json` (6/9),
`docs/generator-v2-gatefix-r3-2026-12-07.json` (6/9),
`docs/generator-v2-gatefix-r4-2026-12-07.json` (1/3 of the failing
candidates — the first round-4 tweaks),
`docs/generator-v2-gatefix-r4b-2026-12-07.json` (0/2 — the second
tweaks),
`docs/generator-v2-gatefix-r5-2026-12-07.json` (8/9 — the full
proof after the round-5 lane restore), plus the fresh-seed g7
evidence `docs/generator-v2-gatefix-r5-g7-8001.json` (PASS, stuck 0)
and `docs/generator-v2-gatefix-r5-g7-9001.json` (stuck 0, median
62.4 s over the 60 s ceiling). The canonical
`docs/generator-v2-gate-2026-12-07.json` now holds the final 8/9
proof (generated 2026-12-07 10:15 UTC; the 3/9 baseline numbers are
in the table above and in docs/generator-v2-2026-12-07.md).

## The hasRecoveryTools decision (harness, `src/game/bot-playtest.ts`)

**Decision: a tool counts only if it can meet a bot falling below
the lowest platform — the fall line is the same one the recovery
metric uses (lowest platform centre y + 24).** The old derivation
counted any bouncy / super_bounce / boost / sticky platform anywhere
plus any updraft wind zone, which over-claimed. gen2-g2 read 13.6%
recovery, indistinguishable from gen2-g1's 14.7% no-tool baseline on
the same archetype — its "tools" (boost satellites at y~411, plus a
gate-switch updraft at y 455–545, both above the y~556 floor)
contributed nothing measurable.

A 6-match diagnostic (2026-12-07, seedBase 7001) grounded the fix:
- g2: 0 of 56 below-line entries passed through the switch zone's
  x-range at entry; entries were side falls the wings never touch.
- g4: only 1 of 18 entries was inside the rescue jet's x-range —
  falls off the low platforms' outer edges (x < 140) missed the
  w=1000 jet (x 140–1140) entirely. Entry vy ~385.
- Glacier / Factory: recovery turns on air-jump availability, not
  entry speed (recovered vs lost entry vy 344 vs 310 on Glacier) —
  tools work by braking / softening falls above the line, so a
  strict "must reach below the line" rule would be wrong.

Per-tool rules, each following from what the physics can do:
- **Platforms:** a horizontal bouncy / super_bounce / boost / sticky
  platform counts only if its lowest point hangs below the fall line
  (tilt extends the lowest point) — a genuine net. A **vertical
  sticky wall (h > w) counts wherever it stands**: a side hit clings,
  refreshes the air jump and damps vy, and the refreshed jump is what
  saves below-line falls (Factory Belts' walls are the calibration
  case, 47%). Sticky *wings* (horizontal, above the floor) no longer
  count — a horizontal sticky surface can never meet a bot beneath it.
- **Wind fy < 0:** counts unless the zone exists to fire a trigger
  (its tag is a trigger's `sourceTag`). A gate-switch updraft's lift
  is incidental to toggling its platform; it covers only the centre
  gap, where falls are rare. A plain reach test was rejected: it
  would also exclude Glacier Spire's side updrafts (they end 24 px
  above the fall line) — and Glacier recovers 26.9%, so the reach
  test is wrong for updrafts, which brake falls above the line.
- **Magnet zones:** unchanged (any magnet zone counts).

Effect on gate math: only gen2-g2 flips (tools true → false;
recovery verdict becomes `skip`, as for gen2-g1). All other
generated candidates keep their value; all shipped maps keep theirs
except **Pendulum Forge (true → false)** — same false-positive shape
as g2 (a bouncy gate at y=365 above its y=560 floor, plus a trigger
updraft). No map data changed anywhere; only the derivation. Two new
unit tests pin the rule (wings above the floor do not count; nets
below the line and sticky walls do).

## Round 1 — 3/9 → 5/9

- **Harness** (above): g2 passes by skip.
- **Air-lanes rescue jet full-width + stronger** (g3/g4 recovery):
  w 1000 → 1280, fy −1400 → −2000. Recovery g3 10.3% → 32.2%,
  g4 5.3% → 48.7%. But the −2000 jet trapped slow bots hovering at
  its top edge — stuck 28 in each (first incidents (109,578) /
  (126,578), the boundary at the newly covered left edge).
- **Air-lanes highs lower + wider** (g4 occupancy): y 345 → 385
  (a single jump from the mid, top 426, now clears a 55 px rise),
  w 320 → 360. Occupancy barely moved (g4 0.9% → 1.0%) — height
  was not the driver.
- **Tower top lower + wider** (g6 occupancy): y 140 → 185
  (reachable from a lift at the top of its travel with an easy jump),
  w 200 → 260. gen-top 1.1% → 2.6% ✓. g5's top occupancy fell
  6.7% → 5.1% and its median rose 39.1 → 48.9 s — still passing.
- **Magnet weaker** (g7 duration): strength 320 → 200,
  radius 190 → 150. Median 84.2 → 66.8 s, timeout 29.2% → 16.7%.
- **Terraces jet narrower** (g9 duration): w 420 → 260. Median
  66 → 33.8 s, timeout 41.7% → 0% — but recovery over-shot,
  58.6% → 17.6% (below the 20% line). The jet is a steep lever.

## Round 2 — 5/9 → 6/9

- **Air-lanes jet strength reverted −2000 → −1400** (g3/g4 stuck):
  cleared g3's stuck (28 → 0) but g4 still stuck 20 at (126,578) —
  the trap is the boundary height, not the strength — and g3's
  recovery fell to 19.5% with timeout exactly 25.0% (both failing).
- **Air-lanes highs always super_bounce** (g4 occupancy): the perch
  is part of the archetype's bounce identity (signatureMaterials),
  not a theme wing. g3's super_bounce highs read 2.7–3.1% vs g4's
  breakable highs 1.0–1.2% at identical geometry. Result: g4
  high-l 1.0% → 1.63% (passes) but high-r only 1.03% → 1.14% —
  material was not the main driver (see g4 next hypothesis).
- **Magnet weaker again** (g7): strength 200 → 130,
  radius 150 → 120. Median 66.8 → 61.0 s (timeout 16.7% ✓).
- **Terraces jet widened partway back** (g9 recovery): w 260 → 340
  (midpoint of the 420 → 58.6% / 260 → 17.6% response). Recovery
  50.0%, median 52.9 s, timeout 12.5% ✓ — g9 passes.

## Round 3 — 6/9 (no change in count; two fixes, one regression)

- **Air-lanes jet lowered + strength restored** (g3 recovery/timeout,
  g4 stuck): y 660 → 680, h 120 → 80 (spans 640–720; y 690/h 120
  was rejected by the validator — zone bottom 750 is outside the
  720 arena), fy −1400 → −2000. The lower top edge (~618) makes
  bots arrive faster and punch through instead of hovering. g4
  stuck 20 → 0 ✓; g3 recovery 19.5% → 22.0% ✓ — but g3's median
  rose 31 → 42 s and timeout 25.0% → 33.3%. (R1's taller jet gave
  g3 32.2% recovery / 8.3% timeout; the shorter jet saves fewer
  bots yet matches run longer — see g3 next hypothesis.)
- **High-lane wind off the perch** (g4 occupancy): y 315 → 295,
  h 80 → 40 (spans 275–315). A bot standing on a high has centre
  y ~349 (radius 22), deep inside the old lane's reach (y 377) —
  fx 360 blew it off the perch within ~1 s, so visits never
  accumulated. Occupancy 1.1% → 1.3% — helped, not enough.
- **Magnet weaker a third time** (g7): strength 130 → 90,
  radius 120 → 100. **REGRESSED**: median 61.0 → 80.7 s, timeout
  16.7% → 29.2%. The magnet is non-monotonic for pinball duration
  (see below). **Reverted to the round-2 values (130 / 120)** before
  the final proof; the final g7 numbers are the round-2 numbers.

## Round 4 — 6/9 → 7/9 (one fix, two single-match misses)

- **Air-lanes jet interpolated** (g3 timeout, g4 recovery): y 670,
  h 100 (spans 620–720, top edge ~598) — the midpoint of the
  round-1 tall jet (y 660/h 120: recovery 32.2%, timeout 8.3%,
  stuck 28) and the round-3 short jet (y 680/h 80: recovery 22.0%,
  timeout 33.3%, stuck 0). First measurement: g3 median 42 → 33 s,
  timeout 33.3% → 20.8%, recovery 22.0% → 31.2%, occupancy
  min 2.7% → 4.5% — everything passed except **stuck 2**, both
  slow bots hovering at the jet's top edge (first incident (120,598)
  at 16.99 s — top edge minus bot radius, the same hover shape as
  round 1). The stuck count is a steep function of the top edge
  (600 → 28, 620 → 2, 640 → 0).
- **Air-lanes highs widened inward** (g4 occupancy): w 360 → 440
  (inner edge ~480 → ~520 toward the mid). g4 **PASSES**:
  gen-high-r 1.26% → 2.2% in the first measurement (gen-high-l
  3.2%), timeout 12.5% → 0%, recovery 25.8% → 33.6%, spawn
  safety 7.1% → 5.6%. Four rounds moved gen-high-r 0.9% → 1.0%
  → 1.1% → 1.3% → 2.2% — the widening, not the
  height/material/wind, was the driver. The 1.5%-floor gate-scope
  question for Kev is closed: the perch clears it.
- **Pinball centre-bumper impulse stronger** (g7 duration): 520/540
  → 620/640. Median 61 → 42.3 s, timeout 16.7% → 8.3%,
  recovery 24.0% → 23.2%, occupancy min 4.7% → 5.6% — but
  **first-stock-loser 2/24 → 0/24**: the harder centre hits
  snowballed the map (the first player scored on never won).
  Magnet untouched (130/120).
- **Second tweaks (one per candidate, as bounded):**
  - g3 jet stepped 10 px toward the known-clean short jet: y 675 /
    h 90 (top edge 630). Stuck 2 → 0 ✓, recovery 31.2% →
    27.4% ✓, median 33 → 44.9 s ✓ — but timeout
    20.8% → **25.0% (6/24)**, exactly at the <25% line. The
    top-edge timeout response is ~+12.5 pts per 20 px (600: 8.3%,
    620: 20.8%, 640: 33.3%); the 630 prediction was ~27%, measured
    25.0% — the wide highs (mid occupancy 63% → 48% in round
    4) bought some of it back. One match flips it.
  - g7 bumpers interpolated to the midpoint 570/590 (520/540:
    median 61 s, FSL 2/24; 620/640: median 42.3 s, FSL 0/24).
    Median 42.3 → 51.5 s ✓, FSL 0/24 → 4/24 ✓,
    recovery 23.2% → 24.1% ✓ — but **stuck 0 → 1**:
    one bot stalled at (640,257) at 79.89 s, sitting on the fuse
    (top 279) inside the magnet zone. Non-monotonic in the bumper
    impulse: stuck 0 at both endpoints (520/540 and 620/640), 1 at
    the midpoint — a single chaotic trajectory, not a systematic
    trap.
- **Shared-builder note:** the air-lanes jet is one builder for g3
  and g4, so g3's second tweak also moved g4: in the canonical full
  proof g4 reads median 30.6 s, timeout 20.8%, recovery 27.1%,
  gen-high-r 1.8% (vs 26.9 s / 0% / 33.6% / 2.2% in the 3-candidate
  run before the second tweak). g4 still passes, but its margins
  thinned — any round-5 jet move must re-check g4.

## Round 5 — 7/9 → 8/9 (one fix, one confirmed one-seed artefact)

- **Air-lanes high lane restored** (g3 timeout, g4 re-check): the
  `gen-lane-high` wind zone back to its pre-round-3 size, y 315 /
  h 80 (spans 275–355) from y 295 / h 40. The jet is untouched
  (y 675 / h 90, top edge 630), so the stuck trap the 630 edge
  cleared stays cleared. g3 **PASSES**: timeout 25.0% (6/24) →
  **20.8% (5/24)**, median 44.9 → 42.8 s, recovery 27.4% →
  28.4%, stuck 0, occupancy min gen-high-r 3.9% (gen-high-l 4.3%),
  spawn safety 5.2% → 6.0% (still < 8%). The round-4 journal
  hypothesis held: the round-3 shrink had let high bots camp and
  lengthened matches; restoring the lane bought back a full match
  of timeout headroom without touching the jet. g4, the
  shared-builder re-check, did **not** regress — it improved:
  timeout 20.8% → 16.7%, median 30.6 → 33.3 s, recovery
  27.1% → 32.3%, gen-high-r 1.8% → 1.9%, gen-high-l 2.5%.
  The two-stage jet lever was not needed and was not tried.
- **Pinball stall checked before any fix** (g7 stuck 1): the sim is
  deterministic per seedBase, so a re-run at 7001 reproduces the
  stall exactly (confirmed: the full proof below reads the same
  stuck 1 at (640,257), 79.89 s, with otherwise identical g7
  numbers). The artefact check therefore ran at fresh seedBases:
  **8001 → PASS, stuck 0** (median 53.8 s, timeout 8.3%,
  recovery 23.8%) and **9001 → stuck 0** (median 62.4 s,
  timeout 16.7%, recovery 25.5%). Two fresh seeds, zero stalls:
  the 7001 stall is a one-seed artefact, a single chaotic
  trajectory, not a systematic trap — so per the round-5 brief
  g7's geometry was left alone (no floor narrowing, no fuse HP
  change, bumper midpoint 570/590 kept). Note for round 6: the
  9001 median (62.4 s) crossed the 60 s ceiling, so g7's duration
  median is itself seed-noisy near the top of the gate; the 7001
  median (51.5 s) has 8.5 s of headroom. The magnet stays 130/120.
- No gate threshold changed; no Pack-1 or shipped map data touched.

## Still failing (best numbers + next hypothesis)

- **gen2-g3 — now PASSING** (round 5: timeout 20.8%, median
  42.8 s, recovery 28.4%, stuck 0). No longer failing.
- **gen2-g7 — now PROMOTED** (round 8: floor 700 → 640 — 7001 median 47.9 s / timeout 0% / stuck 0, 9001 median 45.3 s / timeout 8.3% / stuck 0; third seed 8001 also passes, 51.9 s / stuck 0). The fuse-HP lever was tried first (75 → 40 fixed the 7001 stall but left the 9001 median at 63.8 s) and reverted once the floor alone proved sufficient — see Round 8.
- **Remaining one-seed failures (round 8): gen2-g3** (timeout 33.3% at 9001, passes 7001), **gen2-g5** (stuck 1 at 9001, seat 2 (680,153), 87.67 s), **gen2-g8** (recovery 19.4% + stuck 1 at 9001, seat 1 (388,428), 8.94 s). Each holds one passing seed; next round is theirs, or a gate-design question for Kev (round 6 options). Trust-ladder wiring (§3.2) still not started.

## Verification (final code state)

- Lint: `npx tsc --noEmit` clean, exit 0.
- Build: `npm run build` (vite) succeeds, 460 ms.
- New/changed tests green: `npx tsx --test
  src/game/generator.test.ts src/game/bot-playtest.test.ts` — **25/25
  pass** (15 generator + 10 bot-playtest, incl. 2 new
  hasRecoveryTools tests).
- Full suite: **271/278 pass** (`npx tsx --test src/game/*.test.ts`,
  run twice with the identical 7 fails both times).
  The 7 fails are exactly the 7 known pre-existing server-test fails
  (room-match forgery #130, F1b matrix #153, link matrix #193,
  leaderboard forgery #204, staffSkin #264, tag #270, staff-name
  #271); no new failure caused by this cycle: the diff touches
  only `src/game/generator.ts` plus the gate JSONs and this journal.
- Final gate proof: **8/9**, seedBase 7001, 24 mixed + 40 symmetry,
  `docs/generator-v2-gate-2026-12-07.json` (generated 2026-12-07
  10:15 UTC). g1/g2/g5/g6/g8/g9 identical to the round-4 canonical
  numbers (determinism check); g3/g4 identical between the
  2-candidate run and the full proof; g7 identical to the round-4
  canonical numbers (the 7001 stall reproduces exactly).
  Fresh-seed evidence: g7 PASS at seedBase 8001, stuck 0 at 9001
  (`docs/generator-v2-gatefix-r5-g7-8001.json`,
  `docs/generator-v2-gatefix-r5-g7-9001.json`).

## Round 6 — two-seed evaluation (option b), 2026-12-07 ~05:30 EST

- No code or map data changed. Ran the full 9-candidate gate at
  seedBase 9001 (`docs/generator-v2-gatefix-r6-9001-2026-12-07.json`,
  24 mixed + 40 symmetry) and compared it against the canonical
  7001 proof (`docs/generator-v2-gate-2026-12-07.json`).
- Result: **5/9 at 9001 vs 8/9 at 7001.** Passing at both seeds:
  g1, g2 (recovery skipped at both — no recovery tools), g4, g6, g9.
- Flips:
  - g3 air-lanes: timeout 20.8% -> 33.3% (gate <25%). The round-5
    high-lane fix bought margin at 7001 only — a knife-edge at n=24
    (5/24 vs 8/24).
  - g5 tower: stuck 0 -> 1 (seat 2, (680,153), 87.67 s). A single
    chaotic trajectory, new at 9001.
  - g7 pinball: stuck 1 -> 0, but median 51.5 s -> 62.4 s (gate
    <=60 s). Fails at 2 of 3 seeds on different metrics; medians
    across seeds 51.5 / 53.8 / 62.4 — genuinely marginal on
    duration, not just the 7001 stall.
  - g8 pit: recovery 21.7% -> 19.4% (gate >=20%, four recoveries
    short of the line) + stuck 0 -> 1 (seat 1, (388,428), 8.94 s).
- Reading: the single-seed gate is not a robust promotion signal —
  4 of 9 verdicts flip across two seeds, and three of the four 9001
  failures are single-incident or within a few points of the line.
  The stuck gate (0 incidents over 64 matches) is the brittlest:
  one chaotic trajectory anywhere fails a map. Chasing these with
  per-map geometry levers would be whack-a-mole; the next step is a
  gate-design decision, not another lever round.
- Next (Kev's call): (i) require two-seed agreement for promotion;
  (ii) soften the stuck gate (allow 1 incident, or a stuck rate)
  and re-check the g3/g8 margins; or (iii) accept single-seed with
  known flakiness. Trust-ladder wiring (plan 3.2) still not started.
  Push of the Pi-local commits rides the imac2 route later.

## Round 7 \u2014 two-seed promotion rule implemented + first promotion run, 2026-12-07 ~08:20 EST

- The rule (Kev's decision, chat 2026-12-07 07:00 EST \u2014 "Two seed
  rule"): a candidate is promoted only if it passes the full \u00a73.3
  gate at BOTH seedBase 7001 AND 9001. A single-seed pass is not a
  promotion signal.
- Implementation, in two layers:
  - Harness (`src/game/bot-playtest.ts`): `evaluateTwoSeedPromotion(reports)`
    (pure \u2014 per-seed verdicts with failing metrics; a seed with no report
    counts as a failure; promoted only if every seed passes) and
    `runTwoSeedPromotion(map, opts, gates)` (runs the full gate at both
    `PROMOTION_SEED_BASES` and returns the reports + the promotion verdict).
    Builds on round 6's `PROMOTION_SEED_BASES` + `promotedOnAllSeeds`.
    Single-seed `runPlaytest` / `gatePlaytest` behaviour is unchanged.
  - Runner (`scripts/run-generator-gate.ts`): the default run is now the
    two-seed promotion run (\u2014 `--seed-bases 7001,9001` by default;
    `--seed-base <n>` is a single-seed quick check whose pass does NOT
    promote). Each candidate carries one report per seed (`seedReports`)
    plus a `promoted` boolean (`valid && promotedOnAllSeeds(...)`);
    `--strict` exits 1 unless every candidate promotes. The combined JSON
    carries `seedBases`, `promotionRule`, and per-candidate `seedReports` +
    `promoted`; each result's `report` stays the first seed's report so
    single-seed readers keep working.
- Proof run (one invocation, 24 mixed + 40 symmetry per seed, ~3 min
  wall): `docs/generator-v2-gatefix-r7-two-seed-promotion-2026-12-07.json`
  (combined), split into per-seed files in the r6 shape:
  `docs/generator-v2-gatefix-r7-7001-2026-12-07.json` (8/9) and
  `docs/generator-v2-gatefix-r7-9001-2026-12-07.json` (5/9). The per-seed
  files are deep-equal to the combined file's `seedReports`.
- Result: **5/9 PROMOTED \u2014 g1, g2, g4, g6, g9.** Identical to round 6's
  two-seed pass set, and every per-seed number reproduces round 6 exactly
  (determinism check across runs). Per candidate (median / timeout /
  stuck; recovery where tools exist):
  - g1 duel-floor: 7001 27.0 s / 0% / 0 PASS; 9001 25.4 s / 0% / 0 PASS
    \u2014 PROMOTED (recovery n/a \u2014 no tools, both seeds).
  - g2 duel-floor: 7001 31.7 s / 0% / 0 PASS; 9001 30.9 s / 0% / 0 PASS
    \u2014 PROMOTED (recovery n/a \u2014 no tools, both seeds; symmetry
    70.0% at 7001, exactly on the line).
  - g3 air-lanes: 7001 42.8 s / timeout 20.8% / 0 PASS; 9001 42.0 s /
    timeout 33.3% / 0 FAIL (duration-timeout-rate) \u2014 NOT promoted.
  - g4 air-lanes: 7001 33.3 s / 16.7% / 0 PASS; 9001 31.6 s / 16.7% / 0
    PASS \u2014 PROMOTED.
  - g5 tower: 7001 48.9 s / 16.7% / 0 PASS; 9001 40.4 s / 12.5% / stuck 1
    FAIL (stuck) \u2014 NOT promoted.
  - g6 tower: 7001 27.6 s / 0% / 0 PASS; 9001 31.4 s / 0% / 0 PASS
    \u2014 PROMOTED.
  - g7 pinball: 7001 51.5 s / 12.5% / stuck 1 FAIL (stuck); 9001 62.4 s /
    16.7% / 0 FAIL (duration-median) \u2014 NOT promoted, fails BOTH seeds.
  - g8 pit: 7001 34.0 s / 0% / recovery 21.7% / 0 PASS; 9001 33.8 s / 0% /
    recovery 19.4% / stuck 1 FAIL (recovery, stuck) \u2014 NOT promoted
    (symmetry 70.0% at 9001, exactly on the line).
  - g9 terraces: 7001 52.9 s / 12.5% / 0 PASS; 9001 37.1 s / 20.8% / 0
    PASS \u2014 PROMOTED.
- Fails BOTH seeds consistently: **g7 pinball only** \u2014 stuck 1 at 7001
  (median 51.5 s, otherwise clean) and median 62.4 s at 9001 (stuck 0).
  It fails on different metrics at the two seeds and is the only
  candidate with no passing seed: the next-step input for geometry work.
  No geometry work was started on g3/g5/g7/g8 in this chunk; g3/g5/g8
  each hold one passing seed and fail on a single incident or a few
  points of margin.
- Verification (final code state): `npx tsc --noEmit` clean. `npm run build`
  (vite) succeeds, 736 ms. Generator + harness tests **30/30** (`npx tsx
  --test src/game/generator.test.ts src/game/bot-playtest.test.ts` \u2014 15
  generator + 15 bot-playtest, incl. 4 new two-seed tests: one-seed-only
  does not promote, both-seeds promotes, unrun seed counts as failure,
  `runTwoSeedPromotion` runs the gate at both seed bases). Full suite
  **276/283** with exactly the 7 known pre-existing server-test fails
  (room-match forgery, F1b matrix, link matrix, leaderboard forgery,
  staffSkin, tag, staff-name); two earlier full runs in this chunk showed
  an 8th flaky server-test failure (spectator-chat ECONNRESET twice,
  queue:startBots once at HEAD) that varies run to run, passes in
  isolation, and touches no file this chunk changed \u2014 none of the
  failing server tests import the harness or the generator. Gate
  thresholds byte-identical to the round-3 baseline (`DEFAULT_GATES`
  === r3 `gates`, same key order and values). `src/game/maps.ts`
  untouched (0 diff lines). No geometry changes anywhere in this chunk.


## Round 8 — g7 pinball rework (floor lever), 2026-12-07 ~08:40 EST

- **The problem, restated:** g7 was the only candidate failing BOTH seeds under the two-seed promotion rule — stuck 1 at 7001 (bot-2, seat 2, (640,257), 79.89 s, resting on the fuse inside the magnet zone) and median 62.4 s at 9001 vs the 60 s ceiling. Medians across seeds 51.5 / 53.8 / 62.4 s: genuinely marginal on duration, not just the stall.
- **Mechanics read before any lever (physics.ts):** the fuse only takes damage from hard impacts (impactSpeed > 120, dmg = speed × 0.16, ×2.1 if heavy), so HP 75 needed 2–3 hard landings; a bot resting on it deals no damage at all, and the magnet (centre 640,300, radius 120) pulls it down onto the fuse — that is the stall. The fuse respawns 6.5 s after breaking, so a break drops whatever stands on it. `detonate_bumpers` applies NO impulse (chainFlash + shockwave only) — the "more frequent detonation" lever named in round 5 cannot dislodge a stuck bot and was not tried. The magnet stays 130/120 (non-monotonic; 130 → 90 regressed in rounds 1–3); centre bumpers stay 570/590.
- **Lever 1 — fuse HP 75 → 40** (`docs/generator-v2-gatefix-r8-g7-fuse40-2026-12-07.json`): 7001 PASS, stuck 0 (was 1), median 52.0 s, timeout 8.3%, recovery 23.6%; 9001 still FAIL, median 63.8 s (was 62.4 s — slightly worse), stuck 0, recovery 22.3%. The stall is fixed — one hard landing now breaks the fuse — but duration at 9001 is untouched. Verdict: fixes half the problem, kept only as a trial.
- **Lever 2 — floor 700 → 640, on top of lever 1** (`docs/generator-v2-gatefix-r8-g7-fuse40-floor640-2026-12-07.json`): 7001 PASS (median 45.0 s, stuck 0, recovery 27.7%); 9001 PASS (median 50.1 s, stuck 0, recovery 30.1%, timeout 8.3%). The narrower bouncy floor drops more bots off the edges, ending matches sooner — and recovery ROSE (more falls, caught by the save jets), so the feared recovery cost never materialised. g7 PROMOTED with both levers.
- **Refinement — floor alone** (`docs/generator-v2-gatefix-r8-g7-floor640-2026-12-07.json`): re-tested with the fuse reverted to 75. 7001 PASS (median 47.9 s, timeout 0%, stuck 0, recovery 29.4%); 9001 PASS (median 45.3 s, timeout 8.3%, stuck 0, recovery 29.8%). The floor alone clears the stall AND beats the two-lever 9001 median (45.3 s vs 50.1 s) — the fuse lever was redundant once the floor moved, and slightly costly on duration. Final diff keeps the floor lever only. Third seed 8001 (floor-only): PASS, median 51.9 s, timeout 0%, stuck 0, recovery 23.7% (`docs/generator-v2-gatefix-r8-g7-floor640-8001-2026-12-07.json`).
- **Full two-seed proof** (`docs/generator-v2-gatefix-r8-2026-12-07.json`, generated 2026-12-07 13:50 UTC): **6/9 PROMOTED — g1, g2, g4, g6, g7, g9**; 9/9 pass at 7001 alone. Every other candidate reproduces its round-7 numbers exactly (determinism check): g1 27.0/25.4 s, g2 31.7/30.9 s, g4 33.3/31.6 s, g6 27.6/31.4 s, g9 52.9/37.1 s. Still not promoted: g3 (timeout 33.3% at 9001), g5 (stuck 1 at 9001), g8 (recovery 19.4% + stuck 1 at 9001).
- **Verification (final code state):** `npx tsc --noEmit` clean. `npm run build` (vite) succeeds, 461 ms. Generator + harness tests **30/30** (`npx tsx --test src/game/generator.test.ts src/game/bot-playtest.test.ts`). Full suite **276/283** with exactly the 7 known pre-existing server-test fails (room-match forgery #135, F1b matrix #158, link matrix #198, leaderboard forgery #209, staffSkin #269, tag #275, staff-name #276); no spectator-chat flake this run, no new failure. `DEFAULT_GATES` in the round-8 JSON equals the round-7 gates (no threshold changed). `src/game/maps.ts` untouched (0 diff lines). Diff is one geometry line in `buildPinball` (floor w 700 → 640) plus its comment.
- **Process note:** this round was worked by two agents in parallel on the same Pi tree (a duplicate dispatch after a bridge timeout); the second agent re-tested the floor lever alone, found it strictly better, and reverted the fuse lever. The journal records the full lever trail so the reverted experiment is not lost. No push to GitHub (local commit only, per standing rules).

## Round 9 — gate-fix round (g3/g5/g8), 2026-12-07 ~09:10 EST

- **Starting state:** HEAD 54a840b, tree clean (only pre-existing
  untracked `dist-portal-staging/` build output, Dec 7 05:48 UTC),
  Pi load 0.23. Baseline 6/9 PROMOTED (g1, g2, g4, g6, g7, g9).
  Targets: g3 (timeout 33.3% at 9001), g5 (stuck 1 at 9001),
  g8 (recovery 19.4% + stuck 1 at 9001). One candidate at a time,
  full two-seed proof after each lever, shared-builder re-checks
  (g4 for air-lanes, g6 for tower).
- **g3 air-lanes — FOUR levers tried, ALL reverted.** Every lever
  fixes one seed and breaks the other; the timeout rate sits at
  ~25% true rate with +-8 pt seed noise at n=24, so no lever
  clears both seeds:
  - **Lever 1 — jet top edge 630 -> 620** (`docs/generator-v2-gatefix-r9-g3-jet620-2026-12-07.json`):
    9001 timeout 33.3% -> 20.8% PASS, but 7001 timeout 20.8% ->
    37.5% (median 42.8 -> 49.8 s) + stuck 2 at (120,598) - the
    round-4 trap, back (y 598 = top edge - bot radius) - and g4
    broke at 7001 too (stuck 1 at (136,598)). Top edge 620 is a
    seed-dependent trap, not a lever; do not re-try.
  - **Lever 2 — jet fy -2000 -> -2400** (`docs/generator-v2-gatefix-r9-g3-jet2400-2026-12-07.json`):
    backfired: g3 7001 timeout 20.8% -> 45.8% (median 42.8 -> 67 s),
    9001 33.3% -> 29.2% (still failing); g4 9001 12.5% -> 25.0%
    (exactly on the line, FAIL). A stronger jet rescues more bots
    (recovery up at both seeds) and launches them onto the highs -
    every extra recovery is a life saved and a longer match. The
    jet trades directly against duration: the timeout fix must come
    from the kill side, not the jet.
  - **Lever 3 — high-lane fx 360 -> 480** (`docs/generator-v2-gatefix-r9-g3-lane480-2026-12-07.json`):
    g3 9001 timeout 33.3% -> 8.3% PASS, but 7001 20.8% -> 29.2%
    (median 42.8 -> 53.4 s). g4 PROMOTED on this lever (16.7% /
    8.3%, stuck 0). Pooled timeouts 9/48 (18.8%) vs baseline
    13/48 (27.1%) - the best pooled rate of the round, but it
    still fails 7001, so it is not a fix.
  - **Lever 4 — gen-strip bounciness 1.15 -> 1.0, on lever 3**
    (`docs/generator-v2-gatefix-r9-g3-lane480-strip100-2026-12-07.json`):
    backfired at BOTH seeds: g3 7001 timeout 29.2% -> 37.5%
    (median 53.4 -> 74.5 s), 9001 8.3% -> 25.0% (exactly on the
    line, FAIL). Less bounce strands bots on the strip below the
    fight instead of returning them to it. g4 still promoted.
  - **Verdict on g3: reverted to the round-8 baseline** (7001 PASS
    20.8%, 9001 FAIL 33.3%) and left failing. This is now a
    gate-design question for Kev, not a geometry problem: four
    levers across four mechanisms (edge, strength, lane force,
    strip bounce) all flip-flop seeds. The n=24 timeout gate
    cannot reliably promote a map whose true rate sits at ~25%.
- **g5 tower — top bob KEPT, floor bob reverted.**
  - **Lever 1 — gen-top bobs** (moveAxis y, range 15, speed 0.8,
    the terraces-bob params; `docs/generator-v2-gatefix-r9-g5-topbob-2026-12-07.json`):
    the (680,153) top-camp is gone. 7001 PASS (median 40.0 s,
    timeout 20.8%, stuck 0, fsl 2/24); 9001 still FAIL, stuck 1 -
    but a NEW incident at (741,529), 61.17 s, a bot standing on the
    static right floor. The bob works: standing bots are carried
    (physics: top support inherits plat.vx/vy), so displacement
    over any 6 s window is >= ~20 px > the 12 px epsilon. Kept.
  - **Lever 2 — floors bob too** (same params;
    `docs/generator-v2-gatefix-r9-g5-topbob-floorbob-2026-12-07.json`):
    the floor camp is fixed - 9001 PASS (median 42.6 s, timeout
    16.7%, stuck 0, fsl 4/24) - but 7001 flips to a
    first-stock-loser 0/24 FAIL (was 2/24 with the top bob alone,
    3/24 at baseline), and g6's 7001 fsl fell 5 -> 2 on the same
    lever, so the comeback cost looks real, not noise: a bobbing
    spawn floor changes the opening exchange. Reverted.
  - **Verdict on g5: top bob only.** Final state 7001 PASS /
    9001 stuck 1 (the (741,529) floor camp). The remaining incident
    is an AI-idle stall on open floor, not a geometry trap - no
    wedge, no perch, no hover. One incident per 64 matches at a
    random location is what the 0-incident stuck gate measures:
    a gate-design question for Kev (same brittleness as round 6).
- **g8 pit — PROMOTED.**
  - **Lever 1 — walls w 24 -> 12** (`docs/generator-v2-gatefix-r9-g8-wall12-2026-12-07.json`):
    stuck 0 at both seeds and recovery up (9001: 19.4% -> 19.8%,
    132/666 - still 2 successes short of the line; 7001: 21.7% ->
    22.9%), but the NEXT run showed a bot can still balance on
    the 12 px top ((397,428), 13.57 s) - the sim settles a grounded
    bot on any flat top, however narrow. Width is not the lever;
    slope is. Reverted.
  - **Lever 2 — rescue jet fy -1400 -> -1800**
    (`docs/generator-v2-gatefix-r9-g8-wall12-jet1800-2026-12-07.json`):
    recovery fixed: 9001 19.8% -> 26.2% (193/736), 7001 22.9% ->
    28.0%. Fast falls punched through the 80 px jet before it
    could reverse them. Timeout has huge margin (0-4.2%), so the
    extra recoveries cost nothing on duration. Kept.
  - **Lever 3 — walls tilted angle +0.12** (mirror gives -0.12 on
    the right wall, so BOTH tops slope down toward the well;
    `docs/generator-v2-gatefix-r9-g8-walltilt-jet1800-2026-12-07.json`):
    PROMOTED. 7001 PASS (median 40.7 s, timeout 8.3%, recovery
    25.3%, stuck 0); 9001 PASS (median 38.6 s, timeout 0%,
    recovery 29.2%, stuck 0). Gravity's tangential component
    slides an idle bot off the sloped top into the well - the
    friction model damps tangential velocity but cannot hold a bot
    on a slope - and the well is the recovery path. Width restored
    to 24. Kept.
- **Full two-seed proof** (`docs/generator-v2-gatefix-r9-2026-12-07.json`,
  generated 2026-12-07 14:35 UTC): **7/9 PROMOTED - g1, g2, g4, g6,
  g7, g8, g9**; 9/9 pass at 7001 alone. g8 is the round's promotion.
  Determinism: g1/g2/g3/g4/g7/g9 reproduce their round-8 numbers
  exactly; g5 reproduces the topbob-only run exactly (7001 PASS,
  9001 stuck 1 at (741,529)); g6 moves with the shared top bob
  (7001 median 27.6 -> 31.0 s, timeout 0% -> 4.2%; 9001 median 31.4
  -> 29.9 s) and still promotes with margin. Still not promoted:
  g3 (timeout 33.3% at 9001) and g5 (stuck 1 at 9001) - both now
  gate-design questions for Kev, not geometry work.
- **Verification (final code state):** `npx tsc --noEmit` clean.
  `npm run build` (vite) succeeds, 473 ms. Generator + harness
  tests **30/30** (`npx tsx --test src/game/generator.test.ts
  src/game/bot-playtest.test.ts`). Full suite **276/283** with
  exactly the 7 known pre-existing server-test fails (room-match
  forgery #135, F1b matrix #158, link matrix #198, leaderboard
  forgery #209, staffSkin #269, tag #275, staff-name #276); no
  other failure. `DEFAULT_GATES` in the round-9 JSON equals the
  round-3 baseline (no threshold changed). `src/game/maps.ts`
  untouched (0 diff lines). Diff is three geometry lines in
  `buildTower` (gen-top bob), `buildPit` (wall angle 0 -> 0.12,
  rescue jet fy -1400 -> -1800) plus lever-history comments
  (including the four reverted g3 levers and the reverted g5 floor
  bob, so no future round re-tries them blind).
- **Process note:** this round ran 10 gate invocations (9 lever
  runs - 4 g3, 2 g5, 3 g8 - plus the full proof). No second agent in the tree this
  round: HEAD stayed 54a840b and the tree stayed clean throughout
  (only the pre-existing untracked `dist-portal-staging/`). No push
  to GitHub (local commit only, per standing rules).


## Notes

- The gate-proof runner writes the JSON without a notes field, so
  the hasRecoveryTools change is documented here; round 5 adds a
  `notes` field to `docs/generator-v2-gatefix-r5-2026-12-07.json`
  and to the canonical copy of it.
- Round discipline: one targeted change per candidate per round,
  except air-lanes round 1 (jet + highs address different metrics
  on different components, and the per-metric verdicts keep
  attribution) and round 3 (jet + high-lane, same reasoning).
  Round 4 kept it with one change per candidate, plus one bounded
  second tweak each for g3 and g7 after the first measurement missed
  on a new metric; g4 needed no second tweak. No thresholds were
  adjusted at any point.
- Not this cycle: trust-ladder wiring (§3.2) — untouched, as
  instructed. No shared physics or bot code touched; every fix is
  inside `generateMapV2` / the archetype grammar or the harness
  derivation.

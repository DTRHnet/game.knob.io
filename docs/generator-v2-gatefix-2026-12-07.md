# Generator v2 gate-fix cycle — 2026-12-07

Helper board task 223. The §3.1 grammar shipped at 3/9 (see
docs/generator-v2-2026-12-07.md); this cycle fixes the six failing
candidates plus the recovery-tools derivation question.

**Result: 3/9 → 6/9 passing** (seedBase 7001, 24 mixed + 40 symmetry
throughout). Fixed: gen2-g2 (harness), gen2-g6 (tower top), gen2-g9
(terraces jet). Still failing: gen2-g3 (timeout 33.3%), gen2-g4
(occupancy gen-high-r 1.3%), gen2-g7 (duration median 61 s). No gate
was weakened; no threshold changed. No Pack-1 or shipped map data
touched; no live service touched; no push to GitHub (local commit
only, per standing rules). Trust-ladder wiring (§3.2) not started.

## Baseline → final (seedBase 7001)

| Candidate | Baseline | Final | Failing metric(s), final |
|---|---|---|---|
| gen2-g1 duel-floor · slate · break-surge | PASS | **PASS** | — (identical numbers every round: 27 s, recovery 86/584 raw) |
| gen2-g2 duel-floor · forge · gate-switch | FAIL recovery 13.6% | **PASS** | — (recovery gate now skipped; raw 79/579 unchanged) |
| gen2-g3 air-lanes · mesa · bumper · gate-switch | FAIL recovery 10.3% | FAIL | timeout 33.3% (recovery 22.0% ✓, stuck 0 ✓) |
| gen2-g4 air-lanes · sky · bumper | FAIL recovery 5.3%; occupancy 0.9% | FAIL | occupancy gen-high-r 1.3% (recovery 25.8% ✓, stuck 0 ✓) |
| gen2-g5 tower · slate | PASS | **PASS** | — (median 39.1 → 48.9 s, still inside 12–60 s) |
| gen2-g6 tower · slate · timer-wind | FAIL occupancy 1.1% | **PASS** | — (gen-top 1.1% → 2.6%) |
| gen2-g7 pinball · forge · magnet · detonate | FAIL median 84.2 s; timeout 29.2% | FAIL | median 61 s (timeout 16.7% ✓, recovery 24.0% ✓) |
| gen2-g8 pit · slate · gate-switch | PASS | **PASS** | — (identical numbers every round) |
| gen2-g9 terraces · forge · bumper · break-surge | FAIL median 66 s; timeout 41.7% | **PASS** | — (median 52.9 s, timeout 12.5%, recovery 50.0%) |

Round files: `docs/generator-v2-gatefix-r1-2026-12-07.json` (5/9),
`docs/generator-v2-gatefix-r2-2026-12-07.json` (6/9),
`docs/generator-v2-gatefix-r3-2026-12-07.json` (6/9). The canonical
`docs/generator-v2-gate-2026-12-07.json` now holds the final 6/9
proof (the 3/9 baseline numbers are in the table above and in
docs/generator-v2-2026-12-07.md).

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

## Still failing (best numbers + next hypothesis)

- **gen2-g3 — timeout 33.3% (8/24), median 42 s; recovery 22.0%,
  stuck 0.** The jet-height trade-off: the tall jet (y 660, h 120)
  gives 32.2% recovery / 8.3% timeout but traps slow bots at its
  top edge; the short jet (y 680, h 80) clears the trap but matches
  run long. Next hypothesis: interpolate the jet height (y 670,
  h 100, top edge ~598) between the two measured points, or a
  two-stage jet; alternatively check whether the high-lane shrink
  (round 3) is what lengthened g3's matches by letting high bots camp.
- **gen2-g4 — occupancy gen-high-r 1.3% (gen-high-l 1.63% passes).**
  Three rounds moved it 0.9% → 1.0% → 1.1% → 1.3% (lower, wider,
  super_bounce, wind off the perch). The remaining gap is structural:
  g3's identical-geometry highs read 2.7–3.3% because its
  gate-switch toggles the mid off, forcing bots onto the highs as the
  alternate route; g4's mid never toggles, so the perch is a dead
  end. Next hypothesis: widen the highs further inward (w 360 → 440)
  to catch mid traffic, or a design decision — the 1.5% floor may be
  too strict for a perch platform on a no-trigger air-lanes map
  (a gate-scope question for Kev, not a gate change here).
- **gen2-g7 — duration median 61 s (timeout 16.7% ✓, recovery
  24.0% ✓).** The magnet is non-monotonic: 320 → 200 → 130 cut the
  median 84.2 → 66.8 → 61.0 s, but 130 → 90 regressed it to 80.7 s —
  a weak magnet lets bots spread to the bouncy walls/uppers/crown and
  bounce without engaging, while the field centralises the fight.
  130 / 120 is the best measured point. Next hypothesis: a different
  lever — narrower floor (700 → ~640), stronger centre-bumper impulse,
  or more frequent detonation (fuse HP 75 → lower) — each with a
  recovery trade-off to watch (24.0% has thin margin); or drop magnet
  from pinball's secondaries (the journal's alternative).

## Verification (final code state)

- Lint: `npx tsc --noEmit` clean, exit 0.
- Build: `npm run build` (vite) succeeds, 1.19 s.
- New/changed tests green: `npx tsx --test
  src/game/generator.test.ts src/game/bot-playtest.test.ts` — **25/25
  pass** (15 generator + 10 bot-playtest, incl. 2 new
  hasRecoveryTools tests). A round-3 jet edit briefly failed 3
  generator tests (zone outside arena — caught by the validator);
  fixed to y 680 / h 80 before the proof.
- Full suite: **270/278 pass** (`npx tsx --test src/game/*.test.ts`).
  Baseline was 268/276; the +2 are the new tests. The 8 fails are
  the 7 known pre-existing server-test fails (room-match forgery,
  F1b matrix, link matrix, leaderboard forgery, staffSkin/tag/
  staff-name) plus one flaky server test that differs run to run —
  baseline run: spectator-chat (#261); final run: queue:startBots
  (#147). Both pass in isolation (spectator-chat 1/1, p3-integration
  3/3). No new failure caused by this cycle: the diff touches only
  `src/game/generator.ts`, `src/game/bot-playtest.ts`,
  `src/game/bot-playtest.test.ts` and the gate JSONs.
- Final gate proof: **6/9**, seedBase 7001, 24 mixed + 40 symmetry,
  `docs/generator-v2-gate-2026-12-07.json` (generated 2026-12-07
  09:25 UTC). g1/g2/g5/g6/g8/g9 identical-or-passing across rounds;
  g1 and g8 byte-identical every round (determinism check).

## Notes

- The gate-proof runner writes the JSON without a notes field, so
  the hasRecoveryTools change is documented here and in the `notes`
  field added to `docs/generator-v2-gate-2026-12-07.json`.
- Round discipline: one targeted change per candidate per round,
  except air-lanes round 1 (jet + highs address different metrics
  on different components, and the per-metric verdicts keep
  attribution) and round 3 (jet + high-lane, same reasoning).
  No thresholds were adjusted at any point.
- Not this cycle: trust-ladder wiring (§3.2) — untouched, as
  instructed. No shared physics or bot code touched; every fix is
  inside `generateMapV2` / the archetype grammar or the harness
  derivation.

# Bot self-play harness (§3.3) — 2026-12-07

Helper board task 223, first half. The §3.3 bot-playtest harness is built,
calibrated against the two known-good shipped maps, and run over all six
Launch Map Pack maps. **Result: 0/6 new maps pass the gate as calibrated.**
No map data was changed to force a pass; every fail below is a report.

## What was built

- `src/game/bot-playtest.ts` (new, ~900 lines) — the harness module:
  `runBotMatch` (one headless bot match over the real sim:
  `createMatchState` + `stepMatchFixed` at 120 Hz + `BotBrain`, the same
  pieces the live matchroom drives), `runPlaytest` (N mixed-skill matches
  + M same-skill matches per map, alternating seat orientation), and
  `gatePlaytest` (the §3.3 gates as pass/fail/skip verdicts that name the
  failing metric). Metrics: match-duration distribution (median, timeout
  rate, sub-30s wipeout rate), ring-out heatmap (100×100 cells),
  platform occupancy (per-step contact ticks per platform), spawn safety
  (ring-out within 2 s of spawn), recovery success (knocked below the
  lowest platform), symmetry audit (team win share over same-skill
  matches), seat advantage (per-seat win share), stuck detection
  (no-progress > 6 s), first-stock-loser win rate, plus match-completion
  (a match that never ends inside the clock) and wall-clock sim speed
  (the 120 Hz load check).
- `src/game/bot-playtest.test.ts` (new, 8 tests) — determinism (same seed
  → identical metrics), metric consistency, gate verdicts naming the
  failing metric, symmetry/seat skip rules, `hasRecoveryTools`
  derivation, `maxDisplacement`/`median` helpers.
- `scripts/run-bot-playtest.ts` (new) — batch runner:
  `npx tsx scripts/run-bot-playtest.ts --maps a,b --mixed 24 --symmetry 40
  --seed-base 7001 --out <json>`. Prints a per-map summary and writes
  the full JSON report. Batch runs are heavy — run alone, Pi load
  discipline applies (a full 6-map gate run takes ~1.5 min wall).
- `docs/bot-playtest-calibration-2026-12-07.json` — calibration run
  (Glacier Spire + Factory Belts, 24 mixed + 40 symmetry, seedBase 7001).
- `docs/bot-playtest-proof-2026-12-07.json` — proof run (six new maps,
  same config).

## Design decisions worth knowing

- **Occupancy is contact, not grounded time.** The plan's "grounded-time
  share" fails known-good maps on its own: Glacier's spring (`gs-bounce`)
  reads 0.0% (bots bounce on it, never stand on it) and Factory's sticky
  walls read 0.0% (a vertical wall is never "grounded"). The harness
  attributes every 120 Hz step to the platform a bot is touching
  (feet-near-top, or rect overlap for wall clings). Bots spend ~80–95%
  of ticks touching no platform (airborne); shares are computed over
  contact ticks, with the airborne share reported separately.
- **Recovery tools are derived from map data** (`hasRecoveryTools`):
  bouncy / super_bounce / boost / sticky platforms, updraft wind, or a
  magnet zone. A map with none (Breaker Yard) gets the recovery gate
  skipped, not failed. Note the metric counts recovery attempts even on
  no-tools maps — bots do sometimes recover on air jumps alone.
- **Symmetry audit uses 4-player same-skill (0.5) matches**, teams
  alternating seats 1, 2, 1, 2, with archetypes shuffled per match (see
  the confound bug below). Team win share is the symmetry signal;
  per-seat win share is the seat-advantage signal.
- **Stuck = an alive bot displacing < 12 px over a rolling 6 s window**
  (sampled at 20 Hz). No in-repo stuck test existed to copy — grep found
  no "stuck" in any test — so the harness defines the pattern; the
  threshold values are the harness's own.
- **Determinism:** the sim uses no `Math.random` anywhere in the
  physics/AI/bots path; every cast derives from the caller seed
  (`drawBotCast` / `makePersonality` with seeded `mulberry32`). Same
  seedBase reproduces identical metrics (verified by the determinism
  test and by identical mixed-match numbers across repeated runs).
  Wall-clock `simSpeed` is the only non-deterministic report field.

## Calibration — gate thresholds (seedBase 7001, 24 mixed + 40 symmetry)

The plan's proposed thresholds fail both known-good maps, so they were
recalibrated. The headline correction: **bot 3-stock FFA ends far faster
than the plan's human-paced guess** — medians 20.7 s / 23.7 s, sub-30 s
wipeouts 75% / 96% — because bots KO each other far faster than humans.

| Metric | Glacier Spire | Factory Belts | Calibrated gate |
|---|---|---|---|
| Duration median | 20.7 s | 23.7 s | 12–60 s |
| Timeout rate | 0% | 0% | < 25% |
| Sub-30 s wipeouts | 75.0% | 95.8% | < 100% (total wipeout only) |
| Heatmap hottest cell | 5.8% (0,99) | 5.5% (53,99) | no cell > 35% unless declared hazard |
| Occupancy, least-used platform | gs-top 2.3% | fb-wall-l 8.5% | every platform ≥ 1.5% |
| Spawn safety (ring-out ≤ 2 s) | 4.9% (37/755) | 1.9% (14/751) | < 8% |
| Recovery success | 26.9% (168/625) | 47.0% (564/1199) | ≥ 20% where tools exist |
| Symmetry, team 1 share | 47.5% (19/40) | 47.5% (19/40) | 30–70% |
| Seat advantage, max seat | 37.5% | 37.5% | no seat > 70% |
| Stuck incidents | 0 | 0 | 0 |
| First-stock-loser win rate | 16.7% (4/24) | 12.5% (3/24) | > 0% |
| Match completion | 0 unfinished | 0 unfinished | 0 unfinished |

Notes on the calibrated values:

- **Symmetry 30–70%, not the plan's 45–55%.** Over 40 matches a fair
  coin lands outside 45–55% ~27% of the time — the plan's band
  false-fails fair maps. 30–70% over 40 matches is roughly a p < 0.01
  binomial test. A genuinely one-sided map (85/15) still fails clearly.
- **Sub-30 s gate kept but defanged to < 100%.** With bot FFA ending
  sub-30 s 75–96% of the time on known-good maps, the rate cannot
  discriminate; the median gate (12–60 s) carries the stall /
  meat-grinder signal instead. The sub-30 rate stays in the report as a
  diagnostic.
- **Recovery ≥ 20%, not 40%.** Glacier recovers only 26.9% — bots
  knocked below the main platform usually stay down despite updrafts
  and the spring. A map with genuinely no comeback space reads ~0–8%
  (see The Lift / Crosswind below), so 20% still discriminates.
- **Occupancy ≥ 1.5%, not 3%.** The least-used platform on known-good
  maps sits at 2.3–3.5% and moves ±1 pt across seed bases; 3% has no
  margin. A truly dead platform reads ~0% (see Pipeworks' rims).

## Two harness bugs found and fixed during calibration

1. **Archetype/seat confound in the symmetry audit.** The first
   same-skill cast rotated archetypes by seed while alternating
   `mirrorSeats` — which accidentally dealt seat 0 only two of the four
   archetypes and seat 3 the other two. Both known-good maps read team 1
   at 35.0% / 37.5% on two different seed bases (7001 and 9001 gave the
   identical 14/40 on Glacier), which looked like a real map bias but
   was the harness measuring archetype strength, not map symmetry.
   Fixed by shuffling archetypes per match with the match seed
   (`mulberry32`); both maps now read 19/40 (47.5%).
2. **Hitstop freezes the match clock; the step cap cut matches off.**
   `stepMatch` returns early during hitstop without advancing
   `timeElapsed`, so a 120 s clock takes far more than 14400 fixed
   steps on hit-heavy maps. The first cap (clock + 1 s) silently ended
   15/40 Pinball symmetry matches with no winner, which corrupted the
   symmetry shares (14/40 instead of 24/40) and undercounted timeouts
   (Pinball 0% instead of 45.8%, Pipeworks 29.2% instead of 100%).
   Fixed: cap at 3× the clock in steps, an explicit `unfinished` flag
   on match results, a `match-completion` gate verdict, and
   symmetry/seat shares computed over decided matches only.

## Proof run — the six Launch Map Pack maps (seedBase 7001, 24 + 40)

**0/6 pass.** Everything else passes everywhere (heatmap hottest cell
≤ 15.8%, spawn safety ≤ 5.2%, symmetry 50–65%, seat advantage max
≤ 42.5%, 0 unfinished matches); the fails below are the whole story.

| Map | Verdict | Failing metric(s) |
|---|---|---|
| Breaker Yard | FAIL | stuck: 15 incidents |
| Crosswind Flats | FAIL | recovery 0.9% (3/331); stuck: 4 incidents |
| The Lift | FAIL | recovery 0.0% (0/555) |
| Pinball Cathedral | FAIL | duration median 101.7 s; timeout 45.8%; recovery 2.6% (9/344); first-stock-loser 0/24 |
| The Pit | FAIL | duration median 83 s; recovery 7.8% (46/588); stuck: 9 incidents |
| Pipeworks | FAIL | duration median 120 s; timeout 100%; occupancy pw-rim-l 0.1%; recovery 6.4% (8/125); stuck: 3248 incidents; first-stock-loser 0/19 |

Per-map detail (all numbers from `docs/bot-playtest-proof-2026-12-07.json`):

- **Breaker Yard — FAIL (stuck only).** Otherwise clean: median 27 s,
  timeout 12.5%, occupancy min 4.3% (by-sat-r), spawn safety 0.9%,
  symmetry 55.0%, seats 10/11/12/7. The 15 stuck incidents cluster at
  (600–680, 520) — bots loop-jumping under the breakable centre bridge
  (`by-bridge`, y=420) from the main platform. Low rate (~0.6/match),
  but the gate is zero-tolerance. Recovery gate skipped: the map
  declares no recovery tools (all standard/breakable, no zones).
- **Crosswind Flats — FAIL (recovery 0.9%, stuck 4).** Median 30.3 s,
  timeout 8.3%, symmetry exactly 50.0%. Recovery 3/331: the map's
  recovery tool (`cf-strip`, the super_bounce strip) *is* the lowest
  platform (y=665), so "knocked below the lowest platform" means the
  bot already missed the net — falling past it is nearly always fatal
  by construction. The 0.9% is arguably the metric misfiring on this
  map's shape rather than a broken map; the fix instruction, if Kev
  wants one, is a design question (widen the strip? add a second net?),
  not a harness change. Stuck 4 incidents, first at (606,404) at
  27.18 s — mid-platform, needs a human look at the replay position.
- **The Lift — FAIL (recovery 0.0%).** Otherwise clean: median 40.9 s
  (slowest passing duration), timeout 12.5%, occupancy min 3.9%
  (tl-ledge-top), symmetry 57.5%, 0 stuck. Recovery 0/555: the shaft
  updraft (`tl-updraft`, y 270–590) ends *above* the floor (y=625), so
  anything knocked below the floor has no way back — the updraft cannot
  reach a bot that is already below it. The map's declared recovery
  tool does not cover the failure it is supposed to catch. Bots spend
  93.2% of ticks airborne here (moving lifts + updraft), the highest of
  any map.
- **Pinball Cathedral — FAIL (duration, timeout, recovery,
  first-stock-loser).** Median 101.7 s, timeout 45.8% (11/24), recovery
  2.6% (9/344), first player scored on never won (0/24). Everything is
  bouncy, so KOs are rare and matches grind to the clock; the first
  stock lost decides the match. Heatmap/occupancy/spawn/symmetry all
  pass. Note the calibration tension: 101.7 s would pass the plan's
  original 45–110 s proposal and fails only the bot-calibrated 60 s
  cap — but bots kill faster than humans, so a 102 s bot median implies
  human matches would time out constantly. The cap stands.
- **The Pit — FAIL (duration 83 s, recovery 7.8%, stuck 9).** Timeout
  20.8% (5/24, just inside the 25% gate), heatmap hottest 4.5%
  (37,99) — the declared centre hazard did not even need its exemption
  (no cell came close to 35%). Recovery 46/588: the well floor
  (`tp-well-floor`, super_bounce) catches falls into the pit, but bots
  knocked off the rims sideways die — the recovery tools cover the
  centre, not the edges. Stuck 9 incidents, first at (878,363) at
  27.49 s — at the top corner of the right sticky wall
  (`tp-wall-r`), a wedge worth a human look.
- **Pipeworks — FAIL (everything slow + stuck + occupancy + recovery +
  first-stock-loser).** Median 120 s, timeout **100%** (24/24 — every
  mixed match ran the full clock), only 190 ring-outs across 64 matches
  (vs ~670–690 everywhere else), 5 mixed matches with zero KOs at all.
  Stuck **3248 incidents**: bots wedge against the outer faces of the
  two sticky pipes (`pw-pipe-l`/`pw-pipe-r`, 300 px tall) from the
  terraces — clusters at (360,520) ×156, (920,520) ×74, (360,560) ×52
  in a 4-match probe. The bot AI steers directly at the opponent
  through an impassable wall and never routes around (over the
  pyramid); humans can walk around, so this is partly a bot-AI
  limitation — but as played by the game's own bots the map stalls
  completely. Occupancy: `pw-rim-l` 0.1% (dead geometry — the bouncy
  pipe rims are never touched). Recovery 6.4%. Symmetry 65.0% — passes
  but the closest to the 70% edge of any map; watch it. This is the
  map furthest from shippable.

## 120 Hz load check (Pinball Cathedral, rides the same harness)

Sim speed per map, from the proof run (steps/s at 120 Hz fixed step):

| Map | Steps/s | × real-time |
|---|---|---|
| Breaker Yard | 53,556 | 446× |
| Crosswind Flats | 59,473 | 496× |
| The Lift | 56,124 | 468× |
| Pinball Cathedral | 43,999 | 367× |
| The Pit | 47,174 | 393× |
| Pipeworks | 28,039 | 234× |

Pinball Cathedral — the busiest sim (8 bumpers, all-bouncy surfaces,
the most collisions) — runs at 367× real-time. The 120 Hz step budget
is not a constraint on any map; the slowest sim (Pipeworks, 234×) is
still two orders of magnitude inside it. No load concern.

## Verification

- Full suite: **261/261 pass** (baseline 253/253 + 8 new harness tests),
  `npx tsx --test src/game/*.test.ts`, exit 0.
- Lint: `npm run lint` (`tsc --noEmit`) clean, exit 0.
- Build: `npm run build` (vite) succeeds, exit 0, built in 432 ms.
- Determinism: unit test `harness is deterministic under a fixed seed`
  passes; repeated calibration runs reproduce identical mixed-match
  numbers (Glacier duration median 20.7 s every run). Heatmap totals
  moved 690 → 693 ring-outs between runs only because the symmetry
  cast changed with the shuffle fix — the mixed matches were identical.
- Tree: HEAD was `0b05ace` (Launch Map Pack), working tree clean except
  untracked `dist-portal-staging/` (pre-existing, untouched). No live
  service touched: no `/var/www/knob`, no `knob.service` restart, no
  `dist-portal*` changes, no deploy, no push to GitHub.

## Still owed

- **Generator v2** (the other half of task 223) — not started; this chunk
  is the harness only.
- **Map fixes for the six FAILs** — no map data was changed. The
  verdicts above are the fix list; each needs a human/map-author
  decision (especially Pipeworks' pipes, The Lift's updraft reach, and
  whether Crosswind's strip-as-lowest-platform makes the recovery
  metric inapplicable there by design).
- **Re-run the gate after any map fix** with the same command and
  seedBase 7001 so verdicts stay comparable.
- **Stuck positions for Crosswind (606,404) and The Pit (878,363)** are
  single-point reports; a replay/eyeball pass would confirm the wedge
  geometry.
- **Pipeworks symmetry 65.0%** is inside the gate but near its edge —
  re-check it after the stuck fix, since the wedge may be distorting
  win shares.

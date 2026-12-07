# Generator v2 (§3.1, B+C) — 2026-12-07

Helper board task 223, second half. The §3.3 harness was the first half
(docs/bot-playtest-harness-2026-12-07.md); this chunk upgrades
`generateProceduralMap` into the archetype grammar.

**Result: the grammar is built, tested, and committed; the gate proof
is 3/9 candidates passing.** Every candidate validates structurally,
runs clean (0 stuck incidents in all 9), and the failures are honest
gate reports with named metrics — not shipped, not re-rolled. The fix
list for the next cycle is at the bottom.

## What was built

- `src/game/generator.ts` (new) — the grammar:
  - **Six archetypes**, each a parametric template seeded from a
    shipped / Pack-1 map, with typed slots (centrepiece, wing, hazard,
    recovery, field):
    | Archetype | Seeded from | Primary gimmick | Default theme |
    |---|---|---|---|
    | duel-floor | Breaker Yard + Glacier Spire | breakable centre bridge | forge |
    | air-lanes | Crosswind Flats | alternating wind lanes | mesa |
    | tower | The Lift | counter-phased lifts | forge |
    | pinball | Pinball Cathedral | bumper bowl | reactor |
    | pit | The Pit | pit + bounce floor | forge |
    | terraces | Pipeworks | pipe bridges + pyramid | sky |
  - **Slot fills + compatibility rules** (`validateGeneratedMap`):
    hazard slots keep 120 px from spawns (explosive bumpers, joint
    sweep = length + 30, magnet = radius + 25); exactly one primary
    gimmick + at most one secondary system (research P1); budgets
    ≤10 platforms / ≤8 bumpers / ≤4 zones / ≤2 joints / ≤1 trigger;
    every spawn stands on a platform 20–120 px below it; no spawn
    inside a horizontal wind lane (Crosswind rounds 7–8); lowest
    platform top ≤ 590 (≥130 px fall space for recovery); trigger
    tags resolve; mirror symmetry of platforms / zones / bumpers /
    joints / spawns (centreline elements exempt).
  - **Theme pass**: 6 themes (glacier, forge, reactor, sky, mesa,
    slate) — palette + motif + accent + curated material set chosen
    as a unit. Non-signature platform materials come from the theme's
    set (≤4 distinct materials per map); each archetype's signature
    materials are fixed by the archetype (the breakable bridge, the
    bounce strip, the bouncy bowl — a forge Pinball is still a bouncy
    bowl). `accent` / `motif` ride on the map as data (plan §5.2;
    renderer support lands with task 222). Wing materials carry their
    per-material fields (conveyor speed, boost impulse, breakable HP,
    bounciness) — no mislabelled slabs.
  - **Triggers from day one** (dormant catalogue §2.2): timer →
    reverse_wind (flips an archetype wind zone, or adds a centre
    river), on_break → pulse_gravity (+ low-g bay), on_break →
    detonate_bumpers (advanced pinball fuse), enter_zone →
    toggle_platform (gate switch). At most one trigger per map; a
    forced trigger that does not apply (e.g. detonate without
    advanced physics) is skipped, never faked.
  - **Spawn templates per archetype**: spawns sit on the archetype's
    own platforms (60 px above the surface), 2 per team, mirrored —
    not the v1 fixed 4-point template at y=200.
  - **Seed determinism**: Mulberry32 (moved verbatim from v1) drives
    everything; no `Math.random`, no `Date`. A frozen seed
    re-generates the identical map. `generateCandidate` retries with
    derived seeds (`${seed}#n`, max 4) until the validator passes;
    the retry sequence is itself a function of the seed, so
    determinism holds.
  - **Fairness is structural**: every archetype is built
    mirror-symmetric. Two deliberate exceptions, both shared by both
    teams and checked empirically by the harness's symmetry audit:
    centreline wind rivers (a one-way river is a field, not a side
    advantage — Crosswind Flats ships this way) and mover phase (the
    tower's counter-phased lifts; the validator compares |speed|).
    The tower's ledges are mirrored — The Lift staggers them, but
    stagger is a casual-pool spice; ranked wants mirror.
- `src/game/maps.ts` — `generateProceduralMap` keeps its v1 signature
  and now delegates to `generateMapV2` (archetype picked from the
  seed). Daily / Weekly / lobby callers work unchanged; the layout
  they get is now a v2 candidate. The old v1 body + local PRNG are
  gone (194 lines removed).
- `src/game/types.ts` — optional `accent` / `motif` on `ArenaMap`
  (plan §5.2, data only).
- `src/game/generator.test.ts` (new, 15 tests) — determinism,
  validation across archetypes × seeds × modes × physics, backward
  compat, seed coverage of all 6 archetypes, theme coherence,
  gimmick budget, trigger slots (all four dormant primitives),
  secondary slots, spawn templates, mirror symmetry, CTF objectives,
  validator negative cases, headless bot smoke (2 maps, 360 ticks).
- `scripts/run-generator-gate.ts` (new) — batch gate runner for
  generated candidates: `archetype:seed[:advanced]` specs, structural
  validation first (invalid candidates skip the harness), then the
  §3.3 harness with the calibrated gates. Pit candidates get the
  centre-well heatmap exemption (same cells as The Pit).

## Bugs found while building (all fixed in this chunk)

1. **Zone budget stacking.** Tower + side updrafts built 4 zones
   against a MAX_ZONES of 3 and only passed after retries — and the
   retries silently replaced pinball candidates with other
   archetypes, so pinball never appeared in the seed-coverage test.
   Fix: `updrafts` removed from air-lanes (3 zones base) and tower
   (shaft updraft already its field); MAX_ZONES is now 4, because
   the worst legal combination is a 3-zone archetype + one trigger
   zone (air-lanes + gate-switch) or 2 zones + magnet + one trigger
   zone (pinball / tower). A secondary × trigger matrix test now
   pins every combination to first-attempt validity.
2. **Signature materials vs themes.** Pinball's bouncy bowl is not
   in the forge theme's set — the theme rule as first written
   forbade an archetype's own gimmick. Fix: each archetype declares
   `signatureMaterials`; the theme governs everything else.
3. **Centreline bumper x-jitter.** Pinball's centre bumpers jittered
   ±12 px in x, landing off the centreline where the symmetry check
   rightly demands a mirrored twin. Fix: centreline bumpers jitter
   in y only. (This was also silently eating pinball candidates via
   retries — same masking mechanism as bug 1.)

Lesson from 1 + 3: the retry loop is a safety net, not a fix — a
systematic first-attempt failure hides inside it and biases which
archetypes ever surface. The tests now assert `attempts === 1`.

## Verification

- New tests: **15/15 pass** (`npx tsx --test src/game/generator.test.ts`).
- Lint: `npx tsc --noEmit` clean, exit 0.
- Full suite: **269/276 pass** — baseline was 254/261; the 7 fails
  are the same pre-existing server-test fails, same test names
  (room-match forgery, F1b account matrix, link-endpoint matrix,
  leaderboard forgery, staffSkin/tag/staff-name claims). No new
  failures; all 15 new tests are in the 269.
- Build: `npm run build` (vite) succeeds, 469 ms.
- No Pack-1 or shipped map data touched; no live service touched;
  no push to GitHub (local commit only, per standing rules).

## Gate proof — 9 candidates, 24 mixed + 40 symmetry, seedBase 7001

Raw reports: `docs/generator-v2-gate-2026-12-07.json`
(batches: `docs/generator-v2-gate-batch1-2026-12-07.json`,
`docs/generator-v2-gate-batch2-2026-12-07.json`).
Calibrated gates from docs/bot-playtest-harness-2026-12-07.md.

| Candidate | Archetype · theme · secondary · trigger | Verdict | Failing metric(s) |
|---|---|---|---|
| gen2-g1 | duel-floor · slate · none · break-surge | **PASS** | — |
| gen2-g2 | duel-floor · forge · none · gate-switch | FAIL | recovery 13.6% (needs ≥20%) |
| gen2-g3 | air-lanes · mesa · bumper · gate-switch | FAIL | recovery 10.3% |
| gen2-g4 | air-lanes · sky · bumper · none | FAIL | recovery 5.3%; occupancy gen-high-l 0.9% |
| gen2-g5 | tower · slate · none · none | **PASS** | — |
| gen2-g6 | tower · slate · none · timer-wind | FAIL | occupancy gen-top 1.1% |
| gen2-g7 | pinball · forge · magnet · detonate (advanced) | FAIL | duration median 84.2 s; timeout 29.2% |
| gen2-g8 | pit · slate · none · gate-switch | **PASS** | — (recovery 21.7%, just over the line) |
| gen2-g9 | terraces · forge · bumper · break-surge | FAIL | duration median 66 s; timeout 41.7% |

**3/9 pass.** Per archetype: duel-floor 1/2, air-lanes 0/2, tower
1/2, pinball 0/1, pit 1/1, terraces 0/1.

What the gate says, in one line each:

- **Recovery is the weak metric everywhere it fails.** No stuck
  incidents in any of the 9 (0 everywhere — the wedge lessons from
  the Pack-1 rounds held), no symmetry / seat / heatmap / spawn-
  safety failure anywhere. The fails are recovery, occupancy, and
  duration — all tunable geometry, not grammar bugs.
- **air-lanes under-recovers vs its seed map.** Crosswind Flats
  itself passed at 20.7% after 10 gate-fix rounds; my symmetric
  variant reads 10.3% / 5.3%. The symmetric second high platform
  creates more sideways falls that miss the centre jet, and
  gate-switch toggling the mid platform (gen2-g3) removes the
  centre catch while it is off.
- **terraces over-saves, like Pipeworks round 7–8.** Recovery
  58.6% is far over the line; matches grind to the clock (median
  66 s, timeout 41.7%). The centre jet + bouncy pipes save too
  much — Pipeworks needed 14 rounds to tame the same jet (width
  and height are the sensitive levers, not strength).
- **pinball + magnet grinds.** Pinball Cathedral passed at 51.2 s
  with no magnet; the magnet secondary (gen2-g7) stretches the
  median to 84.2 s — bots orbit instead of KOing.
- **duel-floor recovery is a derivation question, not just a map
  question.** gen2-g2 fails at 13.6% with `tools=true` because
  sticky wing platforms count as "recovery tools" in
  `hasRecoveryTools`, but a sticky satellite does nothing for a
  bot knocked below the floor. gen2-g1 (same archetype,
  `tools=false`) passes with the gate skipped. The harness
  derivation over-claims for maps whose only tools are off the
  fall line.
- **tower's top ledge is marginal.** gen-top reads 6.7% on gen2-g5
  (pass) and 1.1% on gen2-g6 (fail) — same archetype, different
  seeds; the y=140 top ledge is reachable only via the lifts /
  updraft, and the timer-wind downdraft phases on gen2-g6 do not
  help. Occupancy variance this wide is a design smell, not noise.
- **Sim speed is not a constraint.** 325–456× real-time across the
  9 (pinball slowest at 325×); the 120 Hz budget is untouched.

## Still owed (not this chunk)

- **Gate-fix cycle for the three weak archetypes** — air-lanes
  recovery (wider / second net? do not toggle the mid platform?),
  terraces jet tuning (narrower / shorter, per Pipeworks rounds
  6–12), pinball + magnet (weaken / reposition the magnet, or
  drop magnet from pinball's secondaries). Re-run the gate with
  the same seedBase 7001 so verdicts stay comparable. Do NOT
  weaken the gates to pass.
- **Recovery-tools derivation question** (duel-floor): decide
  whether `hasRecoveryTools` should require the tool to cover the
  fall line (a sticky wall off to the side is not a net). Harness
  change, needs its own calibration check against Glacier/Factory.
- **Tower top-ledge occupancy variance**: decide whether the top
  ledge needs a lower / larger / better-fed position, or whether
  the 1.5% occupancy gate is too strict for a perch platform.
- **Trust-ladder wiring (§3.2)** — lobby/custom first, casual
  guest slot, weekly residency, ranked only on a named human
  promotion with a frozen seed. None of that is this chunk; the
  generator produces candidates, and candidates are not maps
  until the gate + a human say so.
- **Rotational symmetry for CTF/team maps** (plan §3.1 C): the
  grammar builds mirror symmetry only (matching Prism Relay, the
  shipped CTF map). Rotational is a future variation, not a
  correctness gap.
- **Renderer support for `accent` / `motif`** (task 222): the data
  fields exist; nothing draws them yet.

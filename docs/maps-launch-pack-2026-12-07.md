# Maps — Launch Map Pack (task 221)

*2026-12-07 · Built by BBv2 (board-worker run), approved by Kev
2026-12-07 00:19 EST. Plan source: `knob-maps-extension-plan-2026-12-06.md`
§4.3 (the slate, N1–N6) + §5.2 (palette/motif/accent intent, data only).
Data-only build: six new `ArenaMap` entries in `src/game/maps.ts`,
one minimal type touch, one new test file. No engine, renderer, or
server change; no §5 Layers 1–3 work (that is task 222); no §3.3
harness (task 223).*

## The six maps

All 1280×720, version `1.0.0`, author `KnobCore`, one-line changelog
each, 4 spawns (2 per team), per-map id prefixes. Every spawn sits
~55–61 px above a platform top (the shipped maps' convention);
every objective is in bounds and near a platform; platform counts
≤ 10, bumpers ≤ 8.

| Map | Pool / modes | bgStyle | Layout |
|---|---|---|---|
| **Breaker Yard** (`breaker-yard`, `by-`) | ranked · classic | forge | Wide main floor, two static satellite ledges, one breakable centre bridge (90 HP, tag `yard-bridge`). No zones, no bumpers — the honest duel floor. |
| **Crosswind Flats** (`crosswind-flats`, `cf-`) | ranked · classic/koth | mesa | Three-platform staircase; low wind lane pushes left (fx −360), high lane pushes right (fx +360), both fy 0; super-bounce recovery strip along the bottom centre. |
| **The Lift** (`the-lift`, `tl-`) | casual · classic/survival | forge | Two Y-axis mover elevators on opposite phases, static ledges at three heights, centre updraft (fy −460). Designed inside 1280×720 on purpose. |
| **Pinball Cathedral** (`pinball-cathedral`, `pc-`) | casual · arcade/classic | reactor | Bowl of six angled bouncy platforms, 8 bumpers (exactly 2 explosive, 3.5 s cooldown), `advancedPhysics: true` (Pendulum Forge pattern), hyper-bounce overrides (`sv_bounce: 1.05`, default 0.68). |
| **The Pit** (`the-pit`, `tp-`) | casual · classic/koth | forge | Two rim shelves at mid-height, deep central well with a super-bounce floor, sticky inner walls, breakable cover spanning part of the well at rim level; KotH hill at the bottom of the pit. |
| **Pipeworks** (`pipeworks`, `pw-`) | casual · classic/koth | sky | Stepped brick terraces rising to a two-step central pyramid (KotH hill on the summit), two tall sticky pipe columns with bouncy rims on top, two breakable crates as mid-terrace cover, gentle sideways wind (fx 220) across the top tier. |

## Breakable respawn — no plan/engine gap

The plan (§4.3 N1, §2.1) says the Breaker Yard bridge "respawns".
Verified against the engine before building: `physics.ts:933–935`
decrements a broken breakable platform's `respawnTimer` and
reactivates it, and `physics.ts:1052` sets that timer to 6.5 s on
break. So a plain `breakable` bridge is the respawning bridge —
no new mechanic was faked in. One engine caveat, noted not worked
around: breakables do **not** respawn in survival mode
(`physics.ts:935`, `mode !== 'survival'` guard). None of the six
maps puts a breakable on a survival-supported map — The Lift is the
only survival map in the pack and carries no breakables — so the
caveat bites nothing here. If a future survival map wants
breakables, that guard is the thing to revisit.

## The Lift's opposite phases — a data-only trick

Movers are a pure function of time (`physics.ts:917–920`):
`y = baseY + sin(timeElapsed * moveSpeed) * moveRange`. There is no
phase field in `MapPlatform`, and none was added. Opposite phases
come from the sign: `sin` is odd, so `moveSpeed: -0.8` is the exact
anti-phase of `+0.8` at the same speed. The right lift carries
`-0.8` with an inline comment saying so. No validation anywhere
rejects a negative `moveSpeed` (checked: only `physics.ts` and the
type use it).

## The one type touch

`src/game/types.ts:302` — the `bgStyle` union gains `'sky' | 'mesa'`
so Crosswind Flats and Pipeworks carry their §5.2 palettes in data.
`renderer.ts` was **not** touched: its `getBackgroundLayer`
else-branch already renders any unknown style with a safe generic
gradient (`renderer.ts:100–113` — glacier/forge/reactor branches,
everything else falls through), so both new styles render today as
the generic dark gradient until task 222 draws the real sky/mesa
backgrounds. No `accent`/`motif` fields were added — that is
task 222's scope.

## Verification (Pi, this run)

- `npx tsx --test src/game/*.test.ts`: **253/253 pass** (baseline
  246/246 + 7 new tests in `src/game/maps-launch-pack.test.ts`).
- `npm run lint` (`tsc --noEmit`): clean, exit 0.
- `npm run build` (vite build): succeeds, exit 0.
- `server.ts:1002` still hardcodes
  `mapId: ranked ? 'glacier-spire' : 'factory-belts'` — the new maps
  cannot enter live queues; rotation is task 206's job, not this
  run's.
- New tests cover: all six load from `BUILTIN_MAPS`; unique ids and
  names across the whole builtin list; pool/modes/bgStyle exactly as
  specified; platform (≤ 10) and bumper (≤ 8) budgets; per-map id
  prefixes; every spawn in bounds and standing on/just above a
  platform (angle-aware top check); every objective in bounds and
  near a platform; per-map mechanics (N1's lone breakable, N2's
  opposing wind lanes, N3's anti-phase movers, N4's 2 explosive
  bumpers + `sv_bounce > 1`, N5's hill below rim level, N6's pipes
  and crates); plus a headless smoke per map — `createMatchState` +
  360 ticks of `stepMatchFixed` with 2 bots driven by
  `computeAiInput`, asserting no throw and finite, roughly
  in-bounds player positions.

## Still owed (not this run)

- **§3.3 bot-playtest gate per map** — the harness is task 223 and
  does not exist yet, so no map in this pack is gated. The tests
  above prove the maps load and run; they do not prove they are
  fun, fair, or stall-free. Gate evidence lands per map once the
  harness exists.
- **Pinball Cathedral 120 Hz load check** — the ceiling case
  (§1.5); runs through the same §3.3 harness (4 players + bots),
  pending task 223.
- **§5 visual identity (task 222)** — sky/mesa backgrounds,
  motifs, accents, material textures. Until then the two new
  styles render as the generic gradient.
- **Deploy** — rides the next release. The live knob service was
  not restarted or redeployed in this run, and
  `dist-portal/` / `dist-portal-staging/` were not rebuilt.
- **Rotation (task 206)** — ranked still plays Glacier Spire and
  casual still plays Factory Belts until Rot lands; the pack is
  playable in lobbies/custom now, queues later.

## §3.3 bot-playtest gate fixes — 2026-12-07 (Helper board task 221)

The task 223 harness exists now (`src/game/bot-playtest.ts`,
`scripts/run-bot-playtest.ts`; seedBase 7001, 24 mixed + 40 symmetry).
Gate ran 8 times this day. Original proof run 0/6; after 8 fix rounds **4/6
pass** (Breaker Yard, The Lift, Pinball Cathedral, The Pit). Reports:
`docs/bot-playtest-proof-2026-12-07.json` (original) and
`docs/bot-playtest-rerun<N>-2026-12-07.json` (N = 1..8).

### Results by round (passes / failing gates)

| Round | Pass | Fails remaining |
|---|---|---|
| 0 (proof) | 0/6 | all six |
| 1 | 0/6 | Breaker stuck 22; Crosswind rec 2.8% + stuck 0; Lift rec 2.3%; Pinball median 120s + t/o 67% + rec; Pit median 120s + stuck 57 + rec 3.5%; Pipeworks stuck 575 + t/o 62.5% + occ + rec + fsl |
| 2 | 0/6 | Breaker stuck 13; Crosswind rec 3%; Lift rec 0%; Pinball median 79.9s + t/o 25% + rec 16.7% + fsl 0; Pit rec 3.3%; Pipeworks t/o 37.5% + stuck 111 + rec 4.4% + occ 0.7% |
| 3 | 0/6 | Breaker spawn-safety (new); Crosswind rec 12%; Lift duration 120s + t/o 58% + occ 0.3% + stuck 65; Pinball median 62s + rec 19% + fsl 0; Pit rec 8%; Pipeworks t/o 33% + occ 0.3% + stuck 1671 |
| 4 | 2/6 | **Breaker ✓, Pit ✓.** Crosswind rec 16%; Lift rec 7.5% + stuck 11; Pinball rec 18.9%; Pipeworks t/o 29.2% + rec 10.5% + stuck 30 |
| 5 | 4/6 | **+ Lift ✓, + Pinball ✓.** Crosswind symmetry 85% team 1; Pipeworks t/o 29.2% + rec 11.5% + stuck 30 |
| 6 | 4/6 | Crosswind spawn-safety 10.1%; Pipeworks median 120s + t/o 54.2% + stuck 7 (recovery 73.8% — over-saving) |
| 7 | 4/6 | Crosswind t/o 25.0% + spawn-safety 9.4% + stuck 7; Pipeworks median 120s + t/o 62.5% + stuck 4 |
| 8 | 4/6 | Crosswind stuck 11 (only fail — spawn-safety + symmetry + recovery all pass); Pipeworks median 120s + t/o 54.2% + stuck 6 |

### Per-map final state (round 8)

- **Breaker Yard — PASS.** Split main floor + bridge-over-gap (Factory
  pattern) fixed stuck (15 → 0); wider halves (300px) + inward spawns
  fixed the spawn-safety regression. Median 23.6s, symmetry 50%.
- **The Lift — PASS.** The breakthrough was splitting the floor into two
  halves with a centre gap and putting the rescue jet UNDER THE GAP
  (recovery 7.5% → 57.8%). A jet under a solid platform pins bots against
  its underside (round 3: stuck 65, median 120s); under a gap it blasts
  them back up through it. Median 36.2s, stuck 0.
- **Pinball Cathedral — PASS.** Bumpers +10% fixed first-stock-loser
  (0/24 → 5/24) and median (62s → 51.2s); stronger side jets (-2000)
  tipped recovery 18.9% → 22.0%. Median 55.7s, t/o 16.7%.
- **The Pit — PASS.** Floor raised to 560 (136px fall space) tipped
  recovery 8% → 22.4%. Median 30.9s, stuck 0, symmetry 30.0% (at the edge).
- **Crosswind Flats — 1 fail: stuck 11** (first at (651,404), cf-mid
  centre). Spawn-safety, symmetry (65%), recovery (21.9%), timeout
  (20.8%) all pass. The stuck is a wedge on cf-mid: s3/s4 spawn on it and
  the fight concentrates there. Next step: spread the spawns off cf-mid
  (to cf-low/cf-high or the strip), widen cf-mid, or make it a mover.
- **Pipeworks — 3 fails: median 120s, timeout 54.2%, stuck 6** (first at
  (656,444), pyr-1 centre — the hill wedge). Recovery 68.8% passes but
  the map over-saves: the centre + side jets cover almost the whole
  bottom, so bots almost never die. Next step: remove the side jets
  (outer-edge falls die) and/or narrow the centre jet further; the pyr-1
  hill wedge needs the fight spread off the pyramid or a smaller hill.

### Engine lessons (for future map authors)

- **Sticky is a glue trap for bots.** Contact with `|nx| > 0.65` sets
  `onStickyWall`, refreshes air jumps, `vy *= 0.65`; wall jump needs
  coyoteTimer > 0 (100 ms) and the double-jump branch requires
  `!onStickyWall`. A bot touching a sticky wall mid-air past the 100 ms
  window can never jump off. Sticky is safe only where bots touch it
  while grounded or rarely touch it. The Pit and Pipeworks both went
  sticky → standard.
- **A platform over a fight is a loop-jump trap at any height.** Bots
  steer straight at the opponent and jump straight up into the
  underside, bonk, fall, repeat. The AI never arcs in from the side.
  A platform is reachable only if the bot jumps from outside its
  footprint. Factory Belts' bridge works because it spans a GAP, not a
  floor. Breaker Yard's bridge (over the fight) failed at 420, 460 and
  350; the split-floor + bridge-over-gap pattern fixed it. Pipeworks'
  pyr-2 failed at 110px and 90px rises alike — it is out entirely.
- **Recovery scales with fall space.** Recovery rate tracks the distance
  from the lowest platform to the death line: ~76px → 12%, ~96px → 8%,
  ~126px → 16–21%, ~131–136px → 19–22%. Glacier Spire (156px) gets
  26.9%. Raising the lowest platform is the most reliable recovery fix.
- **Wind jets: -460 barely cancels gravity, -1400 rescues, -2000 saves
  fast falls.** fy -460 vs gravity 480 gives net ≈ +20 (cannot reverse
  a fall in ~76px). A rescue jet needs fy ≈ -1400 (net ≈ -920). A jet
  must be TALL (more deceleration distance) as well as strong; and it
  must never sit under a solid platform (pinning) — only under a gap or
  beside the floor. Jet strength is a weak lever once width is set:
  Pipeworks -1400 → -1200 moved recovery 73.8% → 71.5%; jet WIDTH is
  the sensitive knob (480 → 680 moved recovery 11.5% → 73.8%).
- **Taming bounce backfires.** Pinball sv_bounce 1.05 → 0.9 made median
  worse (101.7s → 120s). The bumpers ARE the KO pressure; launch goes
  up, not down (impulses raised past original instead).
- **A 2px step over a bot's head blocks jumping entirely.** Pipeworks'
  round-1 steps: terrace bots at centre y≈542, head 520, step bottom
  520. Keep headroom ≥ ~30px over any platform bots stand on.
- **Wind lanes interact with spawns and symmetry.** A lane whose reach
  covers a platform shoves standing bots (Crosswind's high lane over
  cf-mid broke spawn-safety at +480; lifting it off cf-mid fixed the
  symmetry skew without losing the lane). Lane POSITION (which level it
  covers) matters more than strength — the lanes were already equal
  (±360) when symmetry broke to 85%.
- **Bot-vs-bot shoves read as "stuck".** The stuck metric (< 12px over
  6s) fires when two bots wedge while contesting an objective or a
  narrow platform (Pipeworks pyr-1/hill, Crosswind cf-mid). Spreading
  the fight across platforms is the map-side fix; the metric itself may
  be over-strict for objective-contest wedges (task 223's call).
- **Changelog strings are single-quoted.** A straight apostrophe inside
  one (`team 1's`, `bots' heads`) terminates the string and breaks the
  build far from the edit. Never use apostrophes in changelog text.
- **Edit scripts must read lines first.** Two fix rounds failed on
  stale remembered tags/coordinates (cf-updraft tag `recovery-lift`,
  Pinball jet tags `save-l`/`save-r`, Pipeworks jet id `pw-lift-c`,
  cf-wind-high fx +360 not +420) and burned a gate run each on an
  unchanged tree. Grep the actual lines before writing the edit script.

### Full-suite discrepancy (pre-existing, not this cycle's scope)

The harness doc claims 261/261 at commit 7014368; on this tree the full
suite is 254/261 on the CLEAN tree too (verified by stash and by
file-backup + `git checkout --` comparison). The same 7 server/auth
tests fail with and without the map edits: #113 two clients
server-authoritative room match, #136 F1b account matrix, #176 link
endpoint case matrix, #187 leaderboard forged rating, #247 staffSkin
allowlisted handle, #253 tag claims, #254 staff name claim. Two
queue tests (#129/#130) are flaky under the full suite (pass 3/3 in
isolation). Worth flagging to task 223; not fixed here.

### Still owed (carried from above, updated)

- **§3.3 gate per map** — 4/6 pass (see above). Crosswind (stuck on
  cf-mid) and Pipeworks (timeout + stuck) remain. Task 223 owns the
  harness; task 221 owns the map fixes.
- **Pinball Cathedral 120 Hz load check** — still pending task 223.
- **§5 visual identity (task 222)** — the stepped-pyramid look and the
  sticky-pipe look move to the motif pass; the maps are data-only until
  then. Sky/mesa backgrounds still render as the generic gradient.
- **Deploy** — rides the next release; the live knob service was not
  restarted or redeployed in this run. Push of the map + harness
  commits (0b05ace, 7014368, and the fix commits below) is owed via the
  imac2 route (Pi has no GitHub auth; fast-forward is clean, origin/main
  is an ancestor — do not force).
- **Rotation (task 206)** — ranked still plays Glacier Spire, casual
  still plays Factory Belts; the pack joins queues once all six pass.

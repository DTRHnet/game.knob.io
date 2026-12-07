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

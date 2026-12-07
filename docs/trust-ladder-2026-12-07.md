# Trust-ladder wiring (§3.2) — 2026-12-07

Helper board task 223, third chunk. Generator v2 is done (7/9
candidates pass the two-seed gate; g3/g5 are gate-design questions
for Kev). This chunk wires the §3.2 trust ladder so generated maps
can actually reach players — lobby/custom first, ranked only on a
named human promotion.

**Result: the ladder is wired, tested, and committed; the ranked
registry is empty by design.** Picking the Weekly map in a lobby
now plays the Weekly map (it silently played the Daily map before);
no generated map can reach ranked without Kev naming a frozen seed.

## What was built

- `src/game/promotions.ts` (new, 136 lines) — the registry and the
  two resolvers:
  - `Promotion` — { seed, mode, advancedPhysics, promotedBy (named
    human), promotedAt (ISO date), gateProof (path/ref to the
    two-seed gate JSON) }.
  - `PROMOTED_MAPS: Promotion[] = []` — **empty, on purpose.** The
    two-seed gate makes a candidate eligible; it does not promote
    it. Promotion requires a named human (Kev) promoting a specific
    frozen seed, and none has been named yet. The 7 two-seed passers
    were deliberately NOT pre-populated — that would silently
    promote maps into ranked, which §3.2 forbids.
  - `getPromotion(seed)` / `isPromoted(seed)` — registry lookups.
  - `resolvePromotedMap(seed, mode?, advancedPhysics?)` — null for
    any unpromoted seed (never silently generates a ranked map);
    for a promoted seed regenerates deterministically via
    `generateMapV2` with pool `'ranked'` and the promotion's
    mode/advancedPhysics (the optional args default to the frozen
    values; the queue must pass nothing).
  - `parseGeneratedMapId(mapId)` — `gen2-<archetype>-<safeSeed>` →
    { seed } (null for builtin / community / malformed ids).
    Archetypes are matched against the known list, longest first;
    date/week seeds survive the safe-seed transform verbatim, so
    Daily and Weekly ids round-trip exactly.
  - `resolveGeneratedLobbyMap(mapId, mode, advancedPhysics)` —
    regenerates by id for lobby/custom play with pool `'community'`
    (a lobby copy, not the Daily/Weekly leaderboard map); null for
    non-generated ids so resolution order is preserved.
- `server.ts` `resolveRoomMap` — one line inserted, nothing else:
  `BUILTIN_MAPS ?? store.maps ?? resolveGeneratedLobbyMap(room.mapId,
  room.mode, room.advancedPhysics) ?? getDailyChallengeMap()`. The
  Daily fallback stays for unknown ids. Ranked queue (hardcoded
  Glacier Spire) and casual queue (Factory Belts) untouched — that
  is Rot (task 206).
- `src/game/promotions.test.ts` (new, 8 tests) — registry starts
  empty; `isPromoted` false for generated seeds;
  `resolvePromotedMap` null for unpromoted seeds; a test-local
  Promotion object (in the test only, removed again before the test
  ends) resolves deterministically (same seed twice → deep-equal,
  pool `'ranked'`, name carries the seed);
  `parseGeneratedMapId` parses daily/weekly ids and returns null
  for builtin/malformed ids; `resolveGeneratedLobbyMap` regenerates
  the daily map and the weekly map deep-equal to
  `getDailyChallengeMap()` / `getWeeklyRankedMap()` (pool
  `'community'` is the one field that differs by design, and the
  test asserts it separately); null for builtin ids.

## Rung-by-rung state

- **Rung 1 — lobby/custom: LIVE.** A lobby picking a generated map
  now plays that map's frozen layout. Verified live values today:
  Daily `gen2-pit-2026-12-07` (Generated Pit, classic,
  no-advanced) and Weekly `gen2-terraces-2026-W50` (Generated
  Terraces, koth, advanced) both regenerate deep-equal from their
  ids.
- **Rung 2 — Daily guest slot: code-ready, queue-pending.** The
  Daily map exists and resolves; putting it in the casual queue
  rotation is Rot's (task 206), not this chunk's.
- **Rung 3 — weekly residency: the lobby half is fixed.** The
  weekly-lobby bug is gone — the Weekly map in a lobby is the
  Weekly map. Weekly residency in the queue rotation is Rot's.
- **Rung 4 — ranked: CLOSED, empty registry.** `resolvePromotedMap`
  returns null for every seed until Kev promotes one by name. No
  code path in the game calls it yet — it is the admission gate
  for when he does.

## Verification (Pi, HEAD 0f680e8 + this chunk)

- `npx tsc --noEmit` clean.
- `npm run build` succeeds, 562 ms, 56 modules transformed
  (dist js 454.29 kB / gzip 135.66 kB).
- New tests **8/8 pass**
  (`npx tsx --test src/game/promotions.test.ts`).
- Full suite **284/291 pass**
  (`npx tsx --test src/game/*.test.ts`, ~36 s): the 276/283
  baseline plus the 8 new tests, all green. The 7 failures are
  exactly the known pre-existing server-test fails — room-match
  forgery (#135), F1b account matrix (#158), link-endpoint matrix
  (#198), leaderboard forgery (#217), staffSkin (#277), tag (#283),
  staff-name (#284). (Numbers shifted from the round-9 journal
  because the 8 new tests run earlier in the file order; the names
  are the same set.) No new failure.
- No gate or threshold touched; `src/game/maps.ts` untouched (0
  diff lines); `src/game/generator.ts` untouched (no geometry, no
  gate changes); `src/game/maps.ts` daily/weekly definitions
  unchanged. Pi load stayed ≤ 0.7 throughout (discipline: light
  work only — unit tests + build, no bot-playtest runs needed).

## Still owed (not this chunk)

- **Kev's call: promote a specific frozen seed.** The registry is
  empty until he names one — a `Promotion` entry with his name,
  the seed, its mode/physics, and the gate-proof JSON path. The
  7 two-seed passers are eligible, not promoted; g3/g5 still carry
  their gate-design questions for him.
- **Rot (task 206): queue rotation.** Ranked is still hardcoded to
  Glacier Spire, casual to Factory Belts. Daily guest slot and
  weekly residency in the queues ride Rot, as does any use of
  `resolvePromotedMap` from the queue.
- **Community pipeline (tasks 230–232):** SP1 store hardening lands
  after CG-B, before CG-C. Nothing in this chunk touches the map
  store.
- No live-service restart/deploy was done (code only); no push to
  GitHub (Pi-local commit; push rides the imac2 route later).

# Region honesty — single-server labelling (plan §7-P3)

**Date:** 2026-12-06 · **Board worker cycle, task 82 (knob.io / Multiplayer)**
**Status:** SHIPPED LIVE 2026-12-06 · **Commit:** `6fd602c`

## The problem

The plan (§7, "Where it runs") says the "region" labels in the UI are
cosmetic — there is one server — and "either the UI stops implying
otherwise, or a future phase puts match servers on a small VPS." The
queue note was already honest ("One server hosts every match (Ontario,
Canada) — regions are labels only"), but three things still implied a
choice:

- The profile modal had a **Matchmaking Region** picker (NA-West /
  NA-East / EU-Central / AP-East / SA-East) under "Player Identity &
  Region" — picking a region that never affected matchmaking.
- The lobby browser headed its list **"Open Regional Lobbies"** and
  the server seeded two "regional" lobbies: KNOB-1042 "West Coast
  Ranked Rotation" (NA-West) and KNOB-7719 (EU-Central) — both served
  by the one Ontario server.
- The server trusted client-sent regions: `GET /api/profile?region=`,
  `POST /api/profile` (`mergeClientProfilePost` moved `region`),
  `POST /api/lobbies` (`body.region`), and `queue:join` (`msg.region`).

## What changed (single-server labelling, no VPS)

One source of truth in `src/game/profile.ts`:

- `SERVER_REGION = 'NA-East'`, `SERVER_LOCATION = 'Ontario, Canada'`
  (Kemptville, Ontario — NA-East is the honest label of the existing
  options).

Server (`server.ts`):

- `getOrCreateProfile(handle)` — region parameter dropped; new profiles
  are created with `SERVER_REGION`, and a stored profile is pinned to
  it on read, which heals profiles saved before the pin (e.g. a stored
  `EU-Central`).
- `mergeClientProfilePost` pins `region` to `SERVER_REGION` — a forged
  region in a profile post is ignored like a forged MMR. `region` joins
  `SERVER_OWNED_PROFILE_FIELDS`. Only `loadout` still moves from a
  client post.
- Seed lobbies: KNOB-1042 renamed "West Coast Ranked Rotation" →
  "Ranked Rotation", both seeds now `SERVER_REGION`.
- `POST /api/lobbies` ignores `body.region`; `queue:join` takes the
  region from the server's own profile, not `msg.region`.

Client:

- Profile modal: the region picker is gone. The card is "Player
  Identity" and shows a read-only "Server Region — NA-East ·
  Ontario, Canada" with "One server hosts every match — there is no
  region to pick." Saving a profile sends `SERVER_REGION`.
- Lobby browser heading "Open Regional Lobbies" → "Open Lobbies".
  Per-lobby region labels stay (they now all read NA-East, which is
  true) and the lobby header still shows the profile region.
- Queue note reworded: "One server hosts every match (Ontario,
  Canada) — every lobby runs on it, and the queue pools everyone
  together."
- `App.tsx` default profile and the map-editor preview config use
  `SERVER_REGION`.

Tests (`src/game/netmatch.test.ts`): the merge test now posts a forged
`region: 'EU-Central'` and asserts the merged region is
`SERVER_REGION`. Other tests keep `region` as an arbitrary fixture
label — the field still exists on rooms/profiles, it is just no longer
a choice.

## Verification

- `npx tsx --test src/game/*.test.ts`: **84/84 green** (was 84/84 —
  the merge test was retitled, no count change).
- `npx tsc --noEmit`: clean.
- `npx vite build`: green, bundle `index-aNbYxDCa.js`.
- Process note: the first verify run was killed by the bridge's 120 s
  call timeout while tests were still running, and a second run had
  started in parallel — both were stopped by process group before the
  clean re-run above. Also caught in review: a stray `*/` left in
  `profile.ts` by the edit pass; fixed before the green run.

## Deploy record (Pi, 2026-12-06 ~10:50 EST)

- Backups in `/var/www/knob/` with suffix `.bak-20261206-region` —
  `dist/`, `src/`, `server.ts`, `.knob_store.json` (md5
  `7f6629a013f94a18095941cddb76703c`, unchanged after the deploy),
  `.knob_ranking.sqlite` (after a `wal_checkpoint(TRUNCATE)`).
- Pi clone at `6fd602c`; `src/`, `server.ts`, `dist/` synced to
  `/var/www/knob` (chown `knob:knob`); `knob.service` restarted,
  health OK (`{"ok":true,"lobbies":2,...}`), new bundle
  `index-aNbYxDCa.js` in place.
- Live, verified from the public internet: `https://knob.dtrh.net`
  200 serving the new bundle; `/api/health` 200; `/api/lobbies`
  shows KNOB-1042 "Ranked Rotation" with `region: "NA-East"`;
  `/api/profile/Pilot` returns `region: "NA-East"` (a real stored
  profile, healed by the read pin). Bundle inspection: "Open
  Lobbies" and "there is no region to pick" present; "Open Regional
  Lobbies", "Matchmaking Region" and "West Coast Ranked Rotation"
  absent. (Note: curl of the public URL *from the Pi itself*
  returns 000 — Pi egress quirk, not a site problem; the public
  check above is the real one.)

## Notes / owed

- The commit is Pi-local (this clone has no GitHub auth). Push to
  DTRHnet/knob.io is owed from imac2 — same standing item as the
  4.7 overlay commit `a8ce721`; both commits can go in one push.
- Live smoke of the profile modal itself (open Studio → Profile and
  see the read-only server region) was not run from here — no browser
  session in this run. Worth a look on the next real session.
- Season rollover still needs a Kev call on timing; the 4.7 live-smoke
  of the overlay in a real match is still owed. Region honesty is now
  done — the rotation candidates from the task are exhausted except
  those two.

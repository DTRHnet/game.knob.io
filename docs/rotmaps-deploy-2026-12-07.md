# Rot + Map Pack deploy to live — 2026-12-07

## Source

Branch `merge-rot-into-maps` at `809c97c` (merge `fb273ce` + test
reconciliation `2665f71` + this journal's predecessor `809c97c`).
Deploys the merged tree: Phase Rot queue rotation + Launch Map Pack
(six new maps) + trust-ladder / promotions server code, in one step.
`main` untouched, nothing pushed (push still goes via imac2).

## Pre-deploy verification (fresh, this cycle)

- `tsc --noEmit`: clean.
- Full suite (`tsx --test`, 302 tests): **296 pass, 6 fail** — the six
  are exactly the known pre-existing server/auth set (135 profile
  forgery, 158 F1b matrix, 198 link matrix, 217 leaderboard forgery,
  294 tag claims, 295 staff name). No new failures; the 7th slot from
  the merge run was a load-flake (staffSkin/spectator-chat) that
  passed this time.
- `vite build`: ok, bundle `index-6pVU0hkP.js` — byte-identical name
  to the dist already built from this HEAD at 17:49.

## Deploy

- Backups (suffix `20261207-rotmaps`): `dist/`, `src/`,
  `server.ts`, `package.json`, `vite.config.ts`, plus a sqlite3
  `.backup` of `.knob_ranking.sqlite` (5,980,160 B).
- Synced: `src/` + `dist/` (rsync `-a --delete`; src had 21 changes,
  zero deletions; dist only rotated the two old hashed assets out),
  `server.ts`, `package.json`, `vite.config.ts`. `server.ts` differs
  from live by exactly the trust-ladder lines (import +
  `resolveGeneratedLobbyMap` call); `package.json` drops the unused
  `@google/genai` dep and adds the `build:portal` script; no new
  runtime dep, no `npm install` needed. Live files verified
  byte-identical to the tree after sync.
- `systemctl restart knob.service`: new PID 1205360, NRestarts=0,
  `/api/health` ok (2 lobbies), Season 1 to 2027-03-31. Weekly board
  now reads "Generated Terraces (2026-W50)" — the merged
  trust-ladder resolution is serving.

## Live smoke (this cycle, after restart)

- Public: `https://knob.dtrh.net` 200 serving `index-6pVU0hkP.js`;
  `/api/health` ok via the public path.
- Ranked queue, same handle `SmokeRot`, start-with-bots, 4 rounds
  (`/tmp/kbsmoke/smoke_rot_live.mjs`): KNOB-2819 Glacier Spire →
  KNOB-3210 **Crosswind Flats** → KNOB-1492 Magnet Orbit →
  KNOB-8849 Prism Relay. No back-to-back repeat; a Launch Pack map
  drew live. `match:begin` map matched `queue:matched` every round.
  Solo starts are unrated, so no rating pollution.

## Incidental fix

The server log carried 7 `EACCES: permission denied` errors on
`dist/fonts/*.woff2` from earlier server generations — earlier
deploys had left the fonts unreadable by the `knob` user. This
deploy's `rsync -a` normalized them to the tree's 644/root perms;
zero EACCES since the restart, and `sudo -u knob` reads the fonts
and the bundle cleanly now.

## Still owed (not this cycle)

- Push the branch to GitHub from imac2 (Pi-local commits).
- Fast-forward `main` to the branch deliberately (per the merge
  journal — do not deploy from `main` until then).
- Season rollover timing: needs a Kev call. Task 223 still waits on
  Kev for the g3/g5 gate-design decision and a frozen seed.

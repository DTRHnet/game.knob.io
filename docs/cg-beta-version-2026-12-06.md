# BETA label + version tracking — micro-chunk (2026-12-06)

Kev (chat, 2026-12-06 23:42 EST), mid-CrazyGames-submission:
"Maybe we should add this is a beta version? And also do proper
version tracking."

- **One source of truth:** package.json `version`, bumped
  **2.0.0 → 2.1.0**. The 2.0.0 dated from the 2026-11-26 zip
  snapshot (knob-io-v2.0.0.zip); the whole F1–F4 line, CG-ONB,
  the © line and the UI honesty pass landed since, so the first
  portal-submission build takes the minor bump. No git tags
  exist. Bump package.json only — everything else derives.
- **Plumbing:** `src/game/version.ts` re-exports package.json's
  version (Vite inlines the JSON import into the client bundle
  at build time; the server imports the same module, so the two
  can never drift). The server boot log gains a `(v2.1.0)`
  suffix — the pinned phrase "Knob.io server running" is kept
  verbatim because net-integration.test.ts asserts it — and
  `GET /api/health` now returns `version: "2.1.0"` (verified
  live after deploy).
- **Display:** an amber BETA pill (`data-testid="beta-tag"`)
  beside the KNOB.IO wordmark, and a footer line `v2.1.0 · BETA`
  (`data-testid="version-line"`) directly above the © line.
  Both read `IS_BETA` / `BETA_LABEL` from version.ts — flip
  IS_BETA to false at the full launch and every surface
  follows. The same client ships in the home + portal builds,
  so CG-B's portal build inherits the label and version.
- **Tests:** 220/220 (217 baseline once the UI honesty pass
  landed mid-chunk + 3 new pins in version.test.ts: GAME_VERSION
  == package.json == '2.1.0', the label form, the beta flag),
  `tsc --noEmit` clean — run in a pristine `git archive HEAD`
  tree, not the shared worktree.
- **Coordination incident (recorded honestly):** this chunk's
  staged index, built from a pre-63567de snapshot of
  TitleScreen.tsx, was swept into 4114f31 by a concurrent
  commit, and its stale-base patch reverted the UI honesty
  pass's title-screen rank wiring in HEAD. Caught on the
  pre-commit staged-diff review and the post-commit read-back;
  repaired in 45d6ed2 (TitleScreen = 63567de + this chunk's
  hunks exactly, diff-verified both ways; the worktree held the
  correct union throughout and was never harmed). The beta code
  itself therefore landed inside 4114f31; this journal and
  45d6ed2 are its paper trail.
- **Deploy:** built from the pristine HEAD tree; backups
  `dist.bak-20261207-beta`, `src.bak-20261207-beta`,
  `server.ts.bak-20261207-beta`, `package.json.bak-20261207-beta`
  in /var/www/knob; build ⇔ deployed SHA-256 identical;
  knob.service restarted healthy, boot log shows (v2.1.0).
  Note: the replaced dist carried CG-A's self-hosted `fonts/`
  (from its untracked public/); the HEAD build loads fonts
  from Google's CDN as before — fonts/ survives in the backup
  and returns when CG-A's build deploys.
- **Upload zip (this build):** 131,518 bytes, SHA-256
  fdcfc1012443036e593b8966d89abb9f729d97f1741784094336809e941cb4ae —
  headless Chromium proof on a fresh unzip: title screen
  renders, the © line, the BETA pill and v2.1.0 are all visible
  in the rendered DOM, zero console errors. Delivered to
  ~/workspace/knob-crazygames-upload.zip on the VM
  (hash-verified both ends), replacing the ©-line build's zip.

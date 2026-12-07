# CG-B — the CrazyGames portal build (2026-12-07)

Chunk CG-B of the 2026-12-06 build plan (board task 197): produce
the portal build that replaces the registration files before QA
review. CG-C (task 198) is Kev's submission tap — nothing was
submitted anywhere by this chunk.

## What shipped

The portal build (`VITE_PORTAL=crazygames`, `dist-portal/`, built
with `--base ./` so every asset path is relative, per the
technical-requirements page: absolute paths fail to load on the
portal) as the reviewed artifact:

- SDK v3 fully wired through CG-A's adapter: promise-only manual
  init, loading/gameplay hooks, account linking against the
  IN_GAME_AUTH JWKS, Data-module claim-token storage (no
  localStorage fallback), invite links, portal presence.
- **SDK audio muting**: the SDK's `settings.muteAudio` drives the
  game's sound engine (wired in CG-A at `src/App.tsx`; proven
  live in this chunk's smoke — see below). The submission form's
  "SDK audio muting" option can now be ticked truthfully.
  `settings.disableChat` likewise hides the room chat.
- Fonts self-hosted in the portal build (variable woff2 under
  `fonts/` + SIL OFL texts); zero Google Fonts references.
- Title screen carries the © line, the BETA pill and the
  `v2.1.0 · BETA` version line.
- **Privacy & Terms mention (scope addition, 2026-12-07 00:36
  EST, from the QA checklist Kev is filling in)**: the game had
  no in-game mention of Terms & Conditions or a Privacy Policy,
  so the truthful checklist answer was "No". The title-screen
  footer now carries a Privacy & Terms note (`LegalNote`,
  `data-testid="legal-note"`) with short factual text
  (`LEGAL_HEADING` / `LEGAL_TEXT` in `src/game/onboarding.ts`,
  pinned by a unit test). The link target is a single named
  constant, **`LEGAL_URL` in `src/game/buildenv.ts`** (set with
  `VITE_LEGAL_URL` at build time). It ships EMPTY: no legal page
  exists yet, so the note renders without a link rather than
  pointing at an invented or placeholder URL. The moment the
  Leverine privacy page exists, one build-time value turns the
  link on — **the target page still needs creating (Kev)**.
  Commit `b086750`.

## The package

`tools/release` signed bundle, same shape as the registration
zip: the portal `dist-portal/` contents + `COMPLIANCE.txt` +
`release-manifest.json` + `release-manifest.sig` +
`release-pubkey.txt` (ML-DSA-65, knob release key, fingerprint
`154ddb036193637dceebbf8743f8be0aabc6b1b84db9e1e51051b84abfc46408`;
manifest records git commit `b086750`).

- On the Pi: `/tmp/knob-cgb-stage/knob-crazygames-portal.zip`
- On the VM: `~/workspace/knob-crazygames-portal.zip`
- 240,271 bytes · sha256
  `0a73bbe214aca8301fce04d676bf4fdcb6e7b4584f7058b6e9abf500a081b395`
  (hash-verified at both ends of the transfer; the staging copy
  was deleted afterwards)

## Verification (all against the final tree/package)

- Suite **246/246** (245 CG-A baseline + the legal-note test),
  `tsc --noEmit` clean.
- Fresh unzip under a subpath (`/game/`): `verify-release`
  passes with the bundled pubkey AND with the pinned key-dir
  pubkey.
- Headless render of the packaged build under the subpath:
  **10/10** — title screen, © line verbatim, BETA pill,
  `v2.1.0 · BETA`, goal line, Privacy & Terms note present
  (both documents named), no placeholder legal link
  (`links=0` while `LEGAL_URL` is unset), pick sheet opens,
  guest local match starts, zero console errors. Off-portal the
  real SDK stays `local`/`uninitialized` depending on origin
  and the game runs standalone in every observed case.
- Functional mock-SDK smoke (staging-origin portal build of the
  same tree against a fixture staging server; harness in
  `/tmp/knob-cgb-stage/`): **25/25** — pre-provided SDK used
  as-is, boot link + consent prompt, Data-module-only tokens
  (no JWT, nothing in raw localStorage), CG username on the
  room roster, `updateRoom`, lobby chat present →
  `disableChat` flip hides it → flip back restores it,
  `gameplayStart`, game audio produces oscillators while
  unmuted (18→32) → `muteAudio` flip freezes the count (32→32),
  match plays out, `gameplayStop`, fresh-profile recovery via
  the link with a rotated token, guest flow with the CG login
  offer and no claim.
- Home build: untouched and not deployed by this chunk; the
  live home site re-passed its smoke **9/9**.

## Game ID

`KNOB_CG_GAME_ID` is still the placeholder
(`PLACEHOLDER-NOT-REGISTERED`) — the build does not wait on it.
When Kev's registration yields the real game ID, exactly one
thing changes: **edit the `KNOB_CG_GAME_ID` line in
`/etc/systemd/system/knob.service.d/cg.conf` and restart
`knob.service`** — no rebuild; the ID is a server-side check,
the client bundle never carries it.

## Open after CG-B

- The Leverine legal page (Privacy Policy / Terms) still needs
  creating; then rebuild the portal bundle with
  `VITE_LEGAL_URL=<that URL>` and repackage (Kev's page, one
  build-time value).
- CG-C submission is Kev's tap (task 198), including the
  still-open independent human playthrough.
- The rotation fast-forward into the main tree (432d95b) and
  SP1 map-store hardening sequence after this chunk, per the
  plan.

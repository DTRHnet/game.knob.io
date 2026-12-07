# CG-B follow-up — the legal link goes live (2026-12-07)

Closes the one open item in `docs/cg-b-portal-build-2026-12-07.md`:
the in-game Privacy & Terms note shipped with `LEGAL_URL` empty
because no Leverine legal page existed. Kev's CG-C condition
(chat, 2026-12-07 00:38 EST) was "wait to submit when its all
good".

## The page

**https://leverine.com/knob/privacy/** — a Knob.io Privacy Policy
& Terms page on leverine.com, modelled on the Capture Vault
privacy policy (same chrome, entity line, structure, tone;
contact games@leverine.com). One page covers both documents:
privacy (guest play; claimed accounts — chosen name, salted
password hash, optional recovery email used only for reset
codes; game records — match results, MMR, season archives,
per-map stats, match replays; chat — automated filter, held in
the live room only, not in the database; CrazyGames linking —
verified signed token, link stored server-side, claim token in
the CG Data module; technical logs; no advertising, no sale of
personal information, no third-party analytics trackers;
deletion on request; children; changes) and a short Terms of
Play (free beta as-is, fair play, the server-side names policy
incl. the staff-only [KNOB] tag, account responsibility,
liability). Site repo commit `cc6f5e9`, journal
`docs/KNOB-LEGAL-PAGE-2026-12-07.md` there. Verified publicly:
200 with the site chrome intact.

## The rebuild

Portal bundle rebuilt exactly as CG-B, with
`VITE_LEGAL_URL=https://leverine.com/knob/privacy` (buildenv
strips the trailing slash; the shipped href is the no-slash
form, which 301s to the canonical slash form that returns 200 —
the link lands on the live page).

- Package: `/tmp/knob-cgb-stage/knob-crazygames-portal.zip` on
  the Pi, `~/workspace/knob-crazygames-portal.zip` on the VM —
  **240,252 bytes · sha256
  `edd654b6f51936e51a0ea4a49ee7b47b03f022703d970b8455198ed1dd4f023a`**
  (hash-verified at both ends of the transfer; staging deleted).
  Same signed shape as CG-B: manifest records git commit
  `07be298`, signer fingerprint unchanged
  (`154ddb03…46408`).
- Suite **246/246**, `tsc --noEmit` clean (unchanged tree —
  the only change is the build-time value).
- `verify-release` from a fresh unzip passes with the bundled
  pubkey AND with the pinned key-dir pubkey.
- Render proof of the packaged build under `/game/`:
  **11/11** — CG-B's 10 checks plus the flipped legal
  assertions: the Privacy & Terms note now renders WITH a link
  (`links=1`) whose href is the live legal URL; zero console
  errors; guest local match starts.
- Mock-SDK smoke (staging-origin build of the same tree):
  **25/25** — boot link + consent, Data-module-only tokens,
  CG username on the roster, `updateRoom`, `disableChat` flip,
  `gameplayStart`, `muteAudio` flip silences game audio
  (osc 45→45), match outcome, `gameplayStop`, fresh-profile
  recovery via rotation, guest flow.

## What remains for CG-C (task 198) — Kev's items only

- The real game ID into `KNOB_CG_GAME_ID` (one drop-in line +
  restart, per the CG-B journal) once Kev's registration
  surfaces it.
- The independent human playthrough.

Nothing else is open on the build side. Nothing was submitted
to CrazyGames by this follow-up.

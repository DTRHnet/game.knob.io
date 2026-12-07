# CG-ONB · Say the goal — first-minute onboarding + local-name fix (2026-12-06)

The one FAIL from the CrazyGames readiness audit (item 4): the
controls were taught but the goal was never stated, so a stranger
had to infer winning from the mode name. This chunk adds the
audit's two text surfaces, the touch-legend swap, and fixes the
bug the audit spotted on the same path. Shipped at **210/210**
(201 baseline + 9 new) with the live service on the new bundle.

## What shipped

- **Title goal line** (`TitleScreen`, `data-testid="goal-line"`),
  directly under the mode summary: *"Knock every other knob out
  of the arena — last knob standing wins."* Copy lives in
  `src/game/onboarding.ts` so the components and the tests share
  one source.
- **Touch legend**: on touch-class clients (the existing
  `useMobileControls` rule) the title footer swaps the keyboard
  line for *"Left stick: spin · Right stick: jump · Tap a stick:
  Heavy"*. Desktop keeps the WASD line.
- **First-match objective strip** (`GameHud`,
  `data-testid="objective-strip"`): top-centre under the HUD bar,
  *"Knock them out — don't fall off. You have 3 stocks."* App
  arms it at every match start (local and net, never while
  spectating); it hides after 6 s or on the player's first KO,
  whichever comes first. `onboarding.ts` records per-handle
  "seen" state in localStorage (`knob.onb.v1`), marked at match
  start, so a profile sees it exactly once — first match only,
  never nagging returning players.
- **BUG — gate name lost in local play.** Root cause: the
  pick-sheet submit merged the chosen name/colour into the
  profile *state*, then ran the pending play path synchronously;
  match seeding reads `profileRef`, a mirror that only syncs in
  an effect after the next render, so a first-run local seat was
  seeded from the shipped default ('Pilot', amber). Netplay
  joins after the render, which is why it carried the real name.
  Fix, in two layers:
  1. The submit handler now applies the choice via
     `applyGateChoiceToProfile` (new pure helper in `gate.ts`)
     and writes `profileRef.current` at the same moment as
     `setProfile`, on the guest/claim, login, and
     claimed-save paths — so every play path that runs off the
     sheet sees the chosen identity.
  2. The headless acceptance then caught a second facet: on a
     returning visit, Play hit *before* the identity-restore
     fetch lands hit the same default. `beginLocalMatch` (and
     the strip arming) now resolve identity through
     `localIdentityProfile()`: while the profile is still the
     shipped default object, the gate choice — synchronously in
     localStorage — is laid over it; once any identity has been
     applied, the profile stays authoritative (Studio edits
     included).

## Tests (9 new; full suite 210/210, tsc clean)

- `onboarding.test.ts` (6): the three copy strings pinned to the
  audit's exact wording; strip pending for a fresh handle; never
  pending again once shown (across a reload); per-handle
  isolation; corrupt stored state counts as unseen and marking
  repairs it; empty handle never pends.
- `gate-apply.test.ts` (3): `applyGateChoiceToProfile` lands the
  chosen handle + colour, preserves everything else, and does
  not mutate its input.

## Live acceptance (headless Chromium, fresh profile per walk)

24/24 checks against the deployed build:

- **Desktop, 907×510 portal target**: goal line visible on the
  title before Play (rect inside the viewport), keyboard legend
  shown; gate flow (type name, pick colour, Play) starts a match
  with the strip present, exact text, rect clear of the arena
  centre (bottom at 114 of 510); the human roster card reads the
  entered name (`CgOnbGuest`), and "Pilot" appears nowhere in
  the match UI; strip auto-hides by ~6 s; after a reload the
  second match has **no strip** and the roster still shows the
  gate name; zero console errors throughout.
- **Mobile emulation (390×844, coarse pointer, touch)**: goal
  line present; the footer is the touch legend, not WASD; strip
  present in the first match; both touch joysticks render; the
  roster card shows the entered name; zero console errors.

## Deploy

- Backups in /var/www/knob: `server.ts.bak-20261207-cgonb`
  (untouched by this chunk, stamped per pattern),
  `src.bak-20261207-cgonb`, `dist.bak-20261207-cgonb`.
- Repo ⇔ deployed SHA-256 identical for the touched sources;
  `knob.service` restarted, active.

## Noted, not fixed here

- The queue/lobby join messages also read `profileRef`, so the
  reload-race facet could in principle put a stale name on a
  very fast queue join on a returning visit. The first-run case
  is covered for all paths by the submit-handler ref sync; the
  audited scope was local play, so the join paths were left for
  a future chunk rather than widened here.

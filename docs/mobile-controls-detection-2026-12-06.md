# Mobile controls: detection gate (2026-12-06)

Kev's instruction: "only show the mobile controls if detected as
mobile." The touch joysticks (and their HUD toggle) now exist only
on mobile-class clients.

## Before

`App.tsx` initialised `touchControlsEnabled` from a one-shot
`matchMedia('(pointer: coarse)')` read at mount — never re-evaluated —
and the HUD toggle button let **any** client, desktop included,
summon the joysticks at will.

## The rule (shipped)

Show the controls iff the client's **primary pointer is coarse**:

1. If `matchMedia('(pointer: coarse)')` is available, it decides:
   shown iff it matches. `'(hover: none)'` is read as corroboration
   only — it never overrides the pointer result in either direction
   (the desktop smoke below shows why: headless Chromium reports
   hover:none even with a fine pointer).
2. Fallback for engines without matchMedia: shown iff the device is
   touch-capable (`'ontouchstart'` or `maxTouchPoints > 0`) **and**
   the viewport is narrow (<= 1024 px).

A touchscreen laptop reports a fine primary pointer, so it gets no
controls despite being touch-capable. The decision is re-evaluated
live on media-query `change`, `resize`, and `orientationchange`
(dock a phone, attach a mouse, fold a laptop, rotate a tablet).

The HUD toggle survives as a preference layered on the gate:
`touchControlsEnabled = isMobileClient && touchControlsWanted` — it
can hide the sticks on a phone, but can never conjure them on a
desktop, and the toggle button itself renders only on mobile. When
the effective flag falls, any latched touch input and the analog
stick value are zeroed, so a hidden stick can never steer a match;
`TouchJoysticks`' own unmount cleanup releases its keys as before.
Keyboard/mouse/gamepad input paths are untouched.

## Changes

- `src/game/mobiledetect.ts` (new) — the pure rule
  (`detectMobileControls`), the `readMobileEnv` window adapter, and
  the `NARROW_VIEWPORT_MAX` constant. Framework-free, unit-testable.
- `src/components/useMobileControls.ts` (new) — React hook: evaluates
  at mount, subscribes to both media queries (with the legacy
  `addListener` fallback) plus resize/orientationchange.
- `src/App.tsx` — gate + preference state, touch-state reset effect,
  `showTouchToggle={isMobileClient}` passed to the HUD.
- `src/components/GameHud.tsx` — `showTouchToggle` prop; the toggle
  button renders only when it is set. Joysticks render exactly as
  before when enabled.

## Tests

- `src/game/mobiledetect.test.ts` (new, 11 tests): coarse → shown;
  fine → hidden; fine + touch + narrow (touchscreen laptop) →
  hidden; coarse + hover-capable → shown; fine + hover:none →
  hidden; fallback touch + narrow → shown; fallback touch + wide →
  hidden; fallback no-touch + narrow → hidden; adapter cases
  (coarse window, `'ontouchstart'`-only touch, no-matchMedia nulls).
- Full suite `npx tsx --test src/game/*.test.ts`: **97/97 green**
  (86 before + 11 new). `npx tsc --noEmit` clean. `vite build`
  clean → `dist/assets/index-CKa9FQwN.js`.

## Deploy

- Backups in `/var/www/knob`: `dist.bak-20261206-mobilegate`,
  `src.bak-20261206-mobilegate`. `src/` + `dist/` synced,
  `knob.service` restarted, `/api/health` ok (2 lobbies);
  https://knob.dtrh.net 200 serving `index-CKa9FQwN.js`.

## Live smoke (production, 2026-12-06)

Headless Chromium over CDP against the live server, a local match
started via Play Now under both profiles:

- **Desktop** (pointer:fine): `matchMedia('(pointer: coarse)')` =
  false; toggle **absent** from the DOM; no Emote button
  (TouchJoysticks not mounted); canvas + match timer live;
  ArrowLeft / KeyA dispatched and the page stayed healthy; **0
  console errors**.
- **Mobile** (390×844, touch emulation, pointer:coarse): coarse =
  true; toggle present, labelled "Hide Touch Joysticks"; Emote
  button present (sticks mounted); canvas + timer live; **0
  console errors**.

Online non-regression (WS client): solo ranked queue →
`queue:waiting` position 1 / poolSize 1 → `queue:startBots` → room
**KNOB-1560** → `match:begin` + snapshot with 4 players. The NET
debug overlay path is unregressed — the server is untouched and the
HUD changes are one additive optional prop.

## Notes / owed

- The GitHub push of Pi-local commits stays gated separately; this
  chunk's commit is Pi-local like the five before it.

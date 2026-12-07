# F1c — The staff ("God") account skin (2026-12-06)

Directed by Kev the same night he claimed '[KNOB] God'
(2026-12-06 22:51 EST): *"his colour should be Black with teal
lightning bolts and a constant strong halo."* Board task 214.

**Checkpoint:** "The staff account's knob renders black with teal
lightning bolts and a constant strong halo on every surface the
knob appears, driven only by the server staff flag, and no other
account can obtain that look." — **met** (evidence below).

## What shipped

- **One resolution function** (`src/game/appearance.ts`):
  `resolveAppearance({ staffSkin, color })` → `{ staffSkin,
  bodyColor, tipColor, halo, eyeColor }`. The renderer consumes
  only this. Staff → the God skin regardless of the stored colour;
  anyone else → exactly their picked colour, no halo, normal eyes.
- **The binding is a payload flag, not a name.** The server now
  attests `staffSkin` beside `staff` everywhere the staff flag
  already rode: profile GET, login response, profile POST
  response, leaderboard decoration, lobby create/join payloads and
  queue-formed lobby players. Same attestation as `staff`
  (server-side allowlist + claim state, `staffFlagFor`), carried as
  its own field so the skin binding is explicit. It flows into the
  match seed (`LobbyPlayer → PlayerSeed → PlayerState.staffSkin`)
  on both the server (matchroom) and local play (App seeds the
  human from the profile payload). The renderer never looks at the
  name text.
- **The look** (canvas, `drawPlayerCircle`):
  - Body: **rich blue-black `#0A0E13`** — not pure black, so the
    disc still reads against the darkest arena floors; rim in the
    halo colour (the standard off-white rim is the fallback logic
    for everyone else, unchanged).
  - **Teal lightning bolts `#2DD4BF`** (teal-400): two bolts, one
    large + one small, soft teal shadow-glow, drawn by
    `drawGodBolts` in place of the standard skin overlay.
  - **Constant strong halo**: a white-teal `#99F6E4` glow ring
    (shadowBlur 20 core ring at radius+9, second wider ring at
    radius+14) drawn behind the body. It takes NO time input — it
    never pulses. The pulsing effect stays where it already was:
    the [KNOB] tag glow on the nameplate (F1), a separate surface.
  - Eyes switch to pale teal `#99F6E4` under the skin — the normal
    near-black eye dots would vanish on the black body.
- **Body channel only.** The stored colour is NOT rewritten (Kev
  claimed with the default amber `#F59E0B` in place; it stays
  stored). The override happens at render resolution, and the
  weapon tip + trail keep the picked colour — the house colour
  rule keeps body and weapon end on separate channels, and F1c
  changes only the body channel. (Team modes will re-map the tip
  to the team colour downstream, exactly as for everyone else.)
- **Nobody else can get the look.** Black/bolts/halo were NOT
  added to the pick sheet's colour row or any loadout surface;
  the god colours are asserted absent from `PERSONAL_COLORS`, and
  resolution without the flag yields no halo and normal eyes even
  if the god body colour is fed in as a "colour" — the look is
  the flag, not a colour value.

## Decisions recorded

- **Bolt rotation: the bolts ride the body.** The renderer draws
  every skin marking inside the body frame (rotated by `p.angle`,
  squash applied); `drawGodBolts` sits in exactly that slot, so
  the bolts rotate with the body in play like every other skin
  overlay. The weapon end keeps its independent `knobAngle`
  rotation, untouched.
- **Halo placement: in-match canvas.** The lobby does not draw
  knobs through the canvas path (names + the F1 tag glow only),
  so there is no second render path to bind; every surface that
  draws the knob itself (net matches, local play, replays via the
  same state) goes through `drawPlayerCircle`.
- The matchroom seat record does not carry `staffSkin` (rebind
  logic has no use for it); the seed does.

## Evidence

- Baseline 158/158 → **164/164 green** (6 new: 5 in
  `appearance.test.ts` — the resolution matrix over every personal
  colour + an arbitrary colour + undefined, the unselectability of
  the god colours, the no-flag-no-look forge check, and the
  seed→PlayerState plumbing; 1 server test in `staff-skin.test.ts`
  — claim/login/profile/lobby payloads carry the flag only for
  the allowlisted claimed handle, the stored colour really moves
  on a profile write while the flag does not, claimed non-staff
  and guest profiles carry no flag). `npx tsc --noEmit` clean;
  vite build clean (bundle `index-ueux7V5J.js`).
- **Kev's claim had landed before this build**: the live store
  holds '[KNOB] God' claimed (secret + password credential rows
  present, claimed 2026-12-07T03:50Z), stored colour still the
  default amber — the exact case the resolution override exists
  for. No throwaway staff claim was needed or made; the claim
  token stays Kev's.

## Coordination note (2026-12-07, at commit time)

The F1c commit (`0e91946`) also swept in F3's then-untracked
files (`src/game/mapboard.ts` + the three `leaderboard-*.test.ts`
files), which landed in this tree at 03:57 EST while F1c was
building — the same shared-tree pattern as F2's hunks riding the
F1b commit. They are preserved verbatim as of the commit; F3's
own commit will carry their current state. The repo HEAD is
detached (from f668334) and has been for the whole F1/F2/F1b
line — that is the pre-existing state of this tree, unchanged
by F1c.

## Deploy + live verification (2026-12-07)

- Deployed to /var/www/knob with `.bak-20261207-f1c` backups on
  every replaced file + `dist.bak-20261207-f1c`; knob.service
  restarted, health ok; bundle `index-ueux7V5J.js`; repo ⇔
  deployed server.ts + renderer.ts hash-identical.
- **Live profile check**: GET /api/profile/[KNOB] God on the
  production service returns `staff: true, staffSkin: true,
  claimed: true` with the stored colour still `#F59E0B`; a control
  profile (Nova) returns `staffSkin: false`. Feeding the live
  payload through `resolveAppearance` returns the God skin
  (bodyColor `#0A0E13`, halo true, tipColor `#F59E0B` — the picked
  colour stays on the weapon channel). The deployed bundle
  contains both god colours. Remaining eyeball: Kev's, next time
  he plays — the flag-true render path is proven by the unit
  matrix + the live payload + resolution check against the
  byte-identical deployed code.

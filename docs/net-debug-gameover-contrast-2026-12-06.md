# Net-debug panel contrast on the gameover screen — 2026-12-06

Chunk: the cosmetic follow-up from the 4.7 live smokes (task 82, notes 70/74).
Built by the Helper board worker on the Helper board task 82 rotation cycle.

## The smoke finding (notes 70/74)

In two real online matches the frozen NET panel stayed visible on the
gameover screen with correct frozen values, but it sat under the dimmed
overlay — faint / low-contrast at normal size (legible, clearly readable
enlarged).

## Root cause (found in code this chunk)

- The NET panel renders in `src/App.tsx` as `fixed left-3 bottom-3 z-10`.
- The gameover `OutcomeModal` (`src/components/PauseAndOutcomeModals.tsx`)
  is `fixed inset-0 z-30` with `rgba(10, 14, 22, 0.78)` — drawn on top of
  the panel, so the 0.78-alpha dark layer washes the panel's slate-200 text
  down to dark grey on near-black. In-match there is no modal, so the same
  panel was legible there.

## What changed

- `src/App.tsx` — the NET panel is now `z-40`, above every modal (all
  modals are z-30; the title screen is z-20, the HUD z-10), with a comment
  recording why. The panel only renders in `playing` / `gameover`, so the
  higher layer affects nothing else; it stays `pointer-events-none`, so it
  can never block a click on the modal beneath it.

## Verification

- `npx tsc --noEmit` clean.
- `npx tsx --test src/game/*.test.ts`: **86/86 green** (no new tests —
  the change is a single stacking class; no test infra renders App.tsx).
- `npm run build`: bundle `dist/assets/index-dcKTY9t4.js`; the built JS
  carries the `z-40 ... rounded-lg border` panel class.
- Deploy: `/var/www/knob` backups `dist.bak-20261206-netcontrast` +
  `src.bak-20261206-netcontrast`; `src/`, `server.ts`, `dist/` synced;
  `knob.service` restarted; `/api/health` ok; live page serves the new
  bundle.

## Notes / owed

- Commits are Pi-local (this clone has no GitHub auth; `gh` is not
  logged in on the Pi). Push to DTRHnet/knob.io is owed from imac2 —
  this chunk's commit joins 6fd602c + a8ce721 + 31efe3d in that owed push.
- Live eyeball of the gameover panel (play a real online match to the end
  with NET on and read the panel at normal size) was not run from here —
  no browser session in this run. Worth a look on the next real match.

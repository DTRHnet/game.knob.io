# CG copyright line — micro-chunk (2026-12-06)

Kev (chat, 2026-12-06 23:34 EST) directed that a copyright/contact
line be baked into the title screen and elsewhere, and at 23:36 EST
decided to wait for the build that has it before uploading to
CrazyGames. The requirement was recorded on board task 197 (CG-B);
this micro-chunk lands it on the main-site build ahead of CG-B, and
the CG-B portal build inherits the same string.

- **The line, verbatim:** "Knob.io © 2026 Leverine — All rights
  reserved · games@leverine.com" — Kev's wording, set in standard
  form (© + year + owner + rights + contact) by BBv2.
- **One shared source:** `COPYRIGHT_LINE` in `src/game/onboarding.ts`
  (the CG-ONB copy module), pinned exactly by a new test in
  `onboarding.test.ts`.
- **Placement:** the title-screen footer, directly under the control
  legend — small (11 px, slate-500), `data-testid="copyright-line"`.
  No other footer/about/credits surface exists in the client, so no
  other surface was invented or touched.
- **Tests:** 211/211 (210 baseline + 1 copy pin), `tsc --noEmit` clean.
- **Deploy:** `src.bak-20261207-copyright` + `dist.bak-20261207-copyright`
  in /var/www/knob; repo ⇔ deployed SHA-256 identical for the three
  touched files and the whole dist; knob.service restarted healthy.
- **Upload zip:** repackaged from this deployed dist (index.html at
  zip root) and headless-proven with the © line visible — see the
  task 197 board note for size + sha256.

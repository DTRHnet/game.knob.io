# P0 note - deployed-vs-repo check + repo hygiene (2026-12-04)

## Deployed vs repo: MATCHES

- Deployed app: /var/www/knob (YunoHost app `knob`, knob.dtrh.net); knob.service
  runs server.ts directly from source via tsx (no separate server build step).
- All 25 deployed source files are byte-identical (md5) to this repo's working
  tree at HEAD, and package-lock.json is identical too. The only repo-only file
  is bbconfig.yaml (bbtui project manifest, not app code).
- Verdict: the deployed build is the repo code - commit 35226a0, with HEAD
  (7c696bc) adding only the bbconfig.yaml manifest. The dist/ frontend bundle
  in /var/www/knob was built 2026-11-26 from this same tree.
- Note: the deployed .knob_store.json (13.5 MB, live) is a separate file from
  the stale 2.5 MB snapshot that was committed to this repo.

## Repo hygiene (this commit)

- Untracked (files remain on disk, untouched): .knob_store.json,
  knob-io-v1.0.0.zip, knob-io-v2.0.0.zip.
- .gitignore now covers .knob_store.json and root-level /*.zip release
  archives, so the runtime store and future release zips stay out of git.
- Rationale: plan section 6/7 (P0) - the runtime store is live data and will
  be replaced by SQLite in P2; release zips are build outputs, not source.

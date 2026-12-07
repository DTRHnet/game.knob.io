# Release signing — ML-DSA-65 signed manifests (2026-12-07)

Kev's direction (chat, 2026-12-07 00:08 EST): on releases, have a key we
sign with to show a release is genuine, plus a manifest with hashes —
"and this should be common for everything too."

## What landed

- **`tools/release/`** (commit `e0c8ee1`): `signing.mjs` (core),
  `keygen.mjs`, `release.mjs`, `verify-release.mjs`,
  `signing.test.mjs`, `README.md`. Its own `package.json`
  (`@noble/post-quantum` ^0.7.1 — the licensing stack's library);
  dev-only tooling, never part of the client bundle.
- **Dedicated knob release key** (ML-DSA-65), generated 2026-12-07 on
  the Pi. Secret key: `/home/dtrh/.leverine-release/knob-release.key`
  (0600, owned by dtrh, outside the repo; its value was never printed,
  logged, committed, or transmitted). Public key SHA-256 fingerprint:
  `154ddb036193637dceebbf8743f8be0aabc6b1b84db9e1e51051b84abfc46408`.
  This key signs knob.io release manifests only — it is not, and never
  shares material with, any Leverine Licensing issuer key.
- **Bundle format** (three extra files at the bundle root):
  `release-manifest.json` {product, version (from package.json — the
  single version source), built_at, git_commit, signer fingerprint,
  files: [{path, sha256, size}]}, `release-manifest.sig` (ML-DSA-65
  signature over the manifest's exact bytes, base64),
  `release-pubkey.txt` (base64 public key). Verification is one
  command (`verify-release.mjs`): recompute every hash + size, then
  verify the signature; exit 0 only when all pass.

## Tests

- Tools tests (`node --test` in tools/release): **4/4** — sign/verify
  round-trip with a throwaway key, one-byte file tamper fails,
  manifest edit breaks the signature, wrong public key fails.
- App suite in a pristine `git archive HEAD` tree at `e0c8ee1`:
  220 tests, 219 passed in the parallel run; `net-integration.test.ts`
  failed once on its 30 s server-boot health timeout while the
  parallel runner spiked Pi load past 10, and **passed standalone
  (1/1)** at load ~5 — a load flake, not a code failure. Suite total
  therefore 220/220 with the flake re-proven. Build exit 0; the dist
  asset hashes are identical to the previous packaging's.

## First signed release

The CrazyGames upload zip, v2.1.0: relative-path build from `e0c8ee1`
+ COMPLIANCE.txt + release-manifest.json + release-manifest.sig +
release-pubkey.txt. **139,554 bytes, sha256
`0cdf71ab92b73f3db5bb29747e59a3d634065d05bf11537ee34fb12b45705dec`**.
Proven from a fresh unzip served under `/game/`: verify-release OK
against both the bundle's pubkey and the key-dir pubkey; headless
Chromium renders the title screen with the BETA pill, "v2.1.0 · BETA"
and the © line, 0 console errors (the only 404s are the client's
`/api/maps` + `/api/replays` probes against the bare static server —
same as prior packaging proofs; all assets 200).

## The standard

Kev made this the Leverine-wide rule the same night:
`leverine-release-signing-standard-2026-12-07.md` (workspace
your_files) + standing config `config.d/releases.yaml`. File Handler
and BunnyBridge update channels already verify hash manifests; they
adopt signing at their next release, not retroactively.

**Kev's remaining step (his hands only):** back up the secret key via
`~/secrets-backup/add.sh` on imac2 — suggested entry name
`knob-release-signing-key` (the key file lives on the Pi at the path
above; the backup's remote-staging list can pull it).

## Coordination note

CG-A's uncommitted changeset was in the working tree throughout; it
was never touched, staged, or committed by this work — the tooling
landed in new files under `tools/release/` with pathspec commits.

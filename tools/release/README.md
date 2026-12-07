# knob.io release signing tools (dev-only)

Leverine release signing for knob.io, per the Leverine release
signing standard (2026-12-07). These tools run at release time on a
dev machine; they are **never** bundled into the client (this folder
has its own package.json and node_modules, outside the app build).

## Concepts

- One **dedicated release key per product** (ML-DSA-65, via
  `@noble/post-quantum` — the same algorithm family as Leverine
  Licensing, but a separate key; never the licence-issuer key).
- Secret keys live in `~/.leverine-release/<product>-release.key`
  (mode 0600, base64), **outside the repo**. They are never printed,
  logged, committed, or transmitted. Back them up through Kev's
  secrets-backup flow (`~/secrets-backup/add.sh` on imac2).
- Every bundle ships three extra files at its root:
  - `release-manifest.json` — product, version (from the repo
    package.json, the single version source), build time, git
    commit, signer fingerprint, and `{path, sha256, size}` for
    every file in the bundle.
  - `release-manifest.sig` — ML-DSA-65 signature over the
    manifest's exact bytes (base64).
  - `release-pubkey.txt` — the product's release public key
    (base64), so anyone can verify with one command.

## Usage

```sh
cd tools/release
npm install            # once

# one-time per product: create the release key
node keygen.mjs knob   # writes ~/.leverine-release/knob-release.key/.pub

# build + assemble + sign a bundle (dist/ -> release-bundle/)
node release.mjs --extra /path/to/COMPLIANCE.txt --zip /tmp/knob-release.zip

# portal variant: relative asset paths
node release.mjs --base ./ --extra /path/to/COMPLIANCE.txt --zip /tmp/knob-portal.zip

# verify any bundle (exit 0 = genuine and intact)
node verify-release.mjs /path/to/unzipped-bundle
node verify-release.mjs /path/to/unzipped-bundle --pub /path/to/published-pubkey

# tests (throwaway keys only)
node --test
```

## Rules

- Never commit key material. `~/.leverine-release/` stays 0700,
  key files 0600.
- If a release key is ever suspected exposed, generate a new one,
  republish the public key + fingerprint, and note the rotation in
  the project journal. Old bundles stay verifiable against the old
  published key.

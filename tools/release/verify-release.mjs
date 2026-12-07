#!/usr/bin/env node
/**
 * Verify a Leverine release bundle: every file's SHA-256 + size
 * against release-manifest.json, then the ML-DSA-65 signature over
 * the manifest against the public key.
 *
 * Usage: node verify-release.mjs <bundle-dir> [--pub <pubkey-file>]
 *   --pub defaults to the bundle's own release-pubkey.txt; pass a
 *   separately published key file to check a bundle against the
 *   key Leverine publishes (the stronger check).
 * Exit 0 = genuine and intact; exit 1 = mismatch, with a plain
 * message per problem on stderr.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { PUBLIC_KEY_BYTES, PUBLIC_KEY_NAME, fingerprint, loadKeyFile, verifyBundle } from './signing.mjs';

const dir = process.argv[2];
if (!dir || dir.startsWith('--')) {
  console.error('usage: node verify-release.mjs <bundle-dir> [--pub <pubkey-file>]');
  process.exit(2);
}
const pubIdx = process.argv.indexOf('--pub');
const pubPath = pubIdx >= 0 ? process.argv[pubIdx + 1] : path.join(dir, PUBLIC_KEY_NAME);
if (!existsSync(pubPath)) {
  console.error(`FAIL: public key not found: ${pubPath}`);
  process.exit(1);
}
const publicKey = loadKeyFile(pubPath, PUBLIC_KEY_BYTES, 'public key');
const { ok, errors, manifest } = verifyBundle(dir, publicKey);
if (!ok) {
  for (const e of errors) console.error(`FAIL: ${e}`);
  process.exit(1);
}
console.log(`OK: ${manifest.product} ${manifest.version} — ${manifest.files.length} files verified, signature valid`);
console.log(`signer fingerprint: ${fingerprint(publicKey)}`);

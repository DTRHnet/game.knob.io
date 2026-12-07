#!/usr/bin/env node
/**
 * Generate a per-product Leverine release signing key (ML-DSA-65).
 *
 * Usage: node keygen.mjs <product-slug> [--dir <key-dir>]
 *   default key dir: ~/.leverine-release
 * Writes:
 *   <dir>/<slug>-release.key  (0600, base64 secret key — NEVER commit/print/transmit its value)
 *   <dir>/<slug>-release.pub  (0644, base64 public key)
 * Refuses to overwrite existing key material. Prints ONLY the public
 * key and its SHA-256 fingerprint — never the secret key.
 */
import { existsSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ALGORITHM, fingerprint, generateKeyPair, toBase64 } from './signing.mjs';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--'));
if (!slug) {
  console.error('usage: node keygen.mjs <product-slug> [--dir <key-dir>]');
  process.exit(2);
}
const dirIdx = args.indexOf('--dir');
const keyDir = dirIdx >= 0 ? args[dirIdx + 1] : path.join(os.homedir(), '.leverine-release');
const keyPath = path.join(keyDir, `${slug}-release.key`);
const pubPath = path.join(keyDir, `${slug}-release.pub`);
if (existsSync(keyPath) || existsSync(pubPath)) {
  console.error(`refusing to overwrite existing key material: ${keyPath} / ${pubPath}`);
  process.exit(1);
}
await mkdir(keyDir, { recursive: true, mode: 0o700 });
const { publicKey, secretKey } = generateKeyPair();
await writeFile(keyPath, toBase64(secretKey) + '\n', { mode: 0o600 });
await writeFile(pubPath, toBase64(publicKey) + '\n', { mode: 0o644 });
await chmod(keyPath, 0o600);
await chmod(keyDir, 0o700);
console.log(`algorithm: ${ALGORITHM}`);
console.log(`secret key written: ${keyPath} (0600 — private; never commit, print, or transmit its value)`);
console.log(`public key written: ${pubPath}`);
console.log(`public key (base64): ${toBase64(publicKey)}`);
console.log(`public key sha256 fingerprint: ${fingerprint(publicKey)}`);

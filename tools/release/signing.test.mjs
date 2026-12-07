/**
 * Release signing tests — throwaway keys only, never the real
 * release key. Run from this directory: node --test
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  MANIFEST_NAME, PUBLIC_KEY_NAME, SIGNATURE_NAME, buildManifest, fingerprint,
  generateKeyPair, hashBundleFiles, serializeManifest, signManifest, toBase64,
  verifyBundle, verifyManifestSignature,
} from './signing.mjs';

function makeBundle() {
  const dir = mkdtempSync(path.join(tmpdir(), 'knob-release-test-'));
  writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>knob</title>\n');
  writeFileSync(path.join(dir, 'app.js'), 'console.log("knob");\n');
  const { publicKey, secretKey } = generateKeyPair();
  writeFileSync(path.join(dir, PUBLIC_KEY_NAME), toBase64(publicKey) + '\n');
  const files = hashBundleFiles(dir);
  const manifest = buildManifest({
    product: 'knob.io',
    version: '0.0.0-test',
    builtAt: new Date().toISOString(),
    gitCommit: 'test',
    signerFingerprint: fingerprint(publicKey),
    files,
  });
  const bytes = Buffer.from(serializeManifest(manifest), 'utf8');
  writeFileSync(path.join(dir, MANIFEST_NAME), bytes);
  writeFileSync(path.join(dir, SIGNATURE_NAME), toBase64(signManifest(new Uint8Array(bytes), secretKey)) + '\n');
  return { dir, publicKey, secretKey };
}

test('sign/verify round-trip: a freshly signed bundle verifies', () => {
  const { dir, publicKey } = makeBundle();
  try {
    const { ok, errors } = verifyBundle(dir, publicKey);
    assert.deepEqual(errors, []);
    assert.equal(ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tamper: flipping one byte in a bundled file fails verification', () => {
  const { dir, publicKey } = makeBundle();
  try {
    const p = path.join(dir, 'app.js');
    const data = readFileSync(p);
    data[0] = data[0] ^ 0xff;
    writeFileSync(p, data);
    const { ok, errors } = verifyBundle(dir, publicKey);
    assert.equal(ok, false);
    assert.ok(errors.some((e) => e.includes('app.js')), errors.join('; '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tamper: editing the manifest breaks the signature', () => {
  const { dir, publicKey } = makeBundle();
  try {
    const p = path.join(dir, MANIFEST_NAME);
    writeFileSync(p, readFileSync(p, 'utf8').replace('0.0.0-test', '0.0.0-fake'));
    const { ok, errors } = verifyBundle(dir, publicKey);
    assert.equal(ok, false);
    assert.ok(errors.some((e) => e.includes('signature')), errors.join('; '));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a different public key does not verify the bundle', () => {
  const { dir } = makeBundle();
  try {
    const other = generateKeyPair();
    const { ok } = verifyBundle(dir, other.publicKey);
    assert.equal(ok, false);
    // …and the primitive itself round-trips under the other key.
    const msg = new TextEncoder().encode('knob');
    assert.equal(verifyManifestSignature(msg, signManifest(msg, other.secretKey), other.publicKey), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

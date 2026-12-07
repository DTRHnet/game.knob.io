/**
 * Leverine release signing — core module.
 *
 * Every Leverine release artifact ships a signed manifest:
 * release-manifest.json lists every file in the bundle with its
 * SHA-256 and size, and release-manifest.sig is an ML-DSA-65
 * signature over the manifest's exact bytes, made with the
 * product's dedicated release key (never a licence-issuer key).
 *
 * Standard: leverine-release-signing-standard (2026-12-07).
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

export const ALGORITHM = 'ML-DSA-65';
export const PUBLIC_KEY_BYTES = 1952;
export const SECRET_KEY_BYTES = 4032;
export const SIGNATURE_BYTES = 3309;

export const MANIFEST_NAME = 'release-manifest.json';
export const SIGNATURE_NAME = 'release-manifest.sig';
export const PUBLIC_KEY_NAME = 'release-pubkey.txt';
// Files that live in a bundle but are not themselves manifest entries.
export const UNLISTED_OK = new Set([MANIFEST_NAME, SIGNATURE_NAME, PUBLIC_KEY_NAME]);

export function generateKeyPair() {
  const keys = ml_dsa65.keygen();
  return { publicKey: keys.publicKey, secretKey: keys.secretKey };
}

export function toBase64(bytes) {
  return Buffer.from(bytes).toString('base64');
}

export function fromBase64(text) {
  return new Uint8Array(Buffer.from(String(text).replace(/\s+/g, ''), 'base64'));
}

/** Read a base64 key file (whitespace-tolerant) and length-check it. */
export function loadKeyFile(filePath, expectedBytes, label) {
  const bytes = fromBase64(readFileSync(filePath, 'utf8'));
  if (bytes.length !== expectedBytes) {
    throw new Error(`${label} at ${filePath} has ${bytes.length} bytes, expected ${expectedBytes}`);
  }
  return bytes;
}

/** SHA-256 fingerprint of a public key (hex) — the public identifier of a release key. */
export function fingerprint(publicKey) {
  return createHash('sha256').update(publicKey).digest('hex');
}

export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** Deterministic manifest bytes: the signature covers exactly these. */
export function serializeManifest(manifest) {
  return JSON.stringify(manifest, null, 2) + '\n';
}

export function buildManifest({ product, version, builtAt, gitCommit, signerFingerprint, files }) {
  return {
    product,
    version,
    built_at: builtAt,
    git_commit: gitCommit,
    signer: signerFingerprint,
    files,
  };
}

export function signManifest(manifestBytes, secretKey) {
  return ml_dsa65.sign(manifestBytes, secretKey);
}

export function verifyManifestSignature(manifestBytes, signature, publicKey) {
  try {
    return ml_dsa65.verify(signature, manifestBytes, publicKey) === true;
  } catch {
    return false;
  }
}

/** Recursively list a bundle directory: [{path (posix, relative), absPath, size}], sorted. */
export function collectBundleFiles(dir) {
  const out = [];
  const walk = (rel) => {
    for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(childRel);
      else if (entry.isFile()) {
        const absPath = path.join(dir, childRel);
        out.push({ path: childRel, absPath, size: statSync(absPath).size });
      }
    }
  };
  walk('');
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Manifest file entries for a bundle dir (excludes manifest/sig/pubkey). */
export function hashBundleFiles(dir) {
  return collectBundleFiles(dir)
    .filter((f) => !UNLISTED_OK.has(f.path))
    .map((f) => ({ path: f.path, sha256: sha256Hex(readFileSync(f.absPath)), size: f.size }));
}

/**
 * Verify an assembled bundle directory against its manifest + signature.
 * Returns {ok, errors, manifest?} — a bad bundle yields errors, not a throw.
 */
export function verifyBundle(dir, publicKey) {
  let manifestBytes;
  try {
    manifestBytes = readFileSync(path.join(dir, MANIFEST_NAME));
  } catch {
    return { ok: false, errors: [`missing ${MANIFEST_NAME}`] };
  }
  let manifest;
  try {
    manifest = JSON.parse(manifestBytes.toString('utf8'));
  } catch {
    return { ok: false, errors: [`${MANIFEST_NAME} is not valid JSON`] };
  }
  const errors = [];
  const fp = fingerprint(publicKey);
  if (manifest.signer && manifest.signer !== fp) {
    errors.push(`signer fingerprint mismatch: manifest says ${manifest.signer}, public key is ${fp}`);
  }
  const listed = new Map((manifest.files || []).map((f) => [f.path, f]));
  const actual = collectBundleFiles(dir);
  const actualPaths = new Set(actual.map((f) => f.path));
  for (const f of actual) {
    if (UNLISTED_OK.has(f.path)) continue;
    const entry = listed.get(f.path);
    if (!entry) {
      errors.push(`unlisted file in bundle: ${f.path}`);
      continue;
    }
    if (entry.size !== f.size) {
      errors.push(`size mismatch: ${f.path} (manifest ${entry.size}, actual ${f.size})`);
      continue;
    }
    if (sha256Hex(readFileSync(f.absPath)) !== entry.sha256) {
      errors.push(`sha256 mismatch: ${f.path}`);
    }
  }
  for (const p of listed.keys()) {
    if (!actualPaths.has(p)) errors.push(`listed file missing from bundle: ${p}`);
  }
  let signature = null;
  try {
    signature = fromBase64(readFileSync(path.join(dir, SIGNATURE_NAME), 'utf8'));
  } catch {
    errors.push(`missing ${SIGNATURE_NAME}`);
  }
  if (signature && signature.length !== SIGNATURE_BYTES) {
    errors.push(`${SIGNATURE_NAME} has ${signature.length} bytes, expected ${SIGNATURE_BYTES}`);
    signature = null;
  }
  if (signature && !verifyManifestSignature(new Uint8Array(manifestBytes), signature, publicKey)) {
    errors.push('signature does not verify against the public key');
  }
  return { ok: errors.length === 0, errors, manifest };
}

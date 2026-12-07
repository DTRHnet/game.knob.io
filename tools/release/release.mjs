#!/usr/bin/env node
/**
 * Build + assemble + sign a knob.io release bundle.
 *
 * Usage:
 *   node release.mjs [--base <vite-base>] [--dist <dir>] [--out <dir>]
 *                    [--extra <file>]... [--keydir <dir>] [--keyname <slug>]
 *                    [--product <name>] [--zip <path>] [--skip-build]
 *
 * Defaults: dist = <repo>/dist, out = <repo>/release-bundle,
 * keydir = ~/.leverine-release, keyname = the product's first label
 * (knob.io -> knob), product = knob.io, version = the repo
 * package.json version (the single version source).
 *
 * The bundle gets the dist contents, any --extra files (by basename),
 * release-pubkey.txt, release-manifest.json and release-manifest.sig.
 * The secret key never leaves the key dir and is never printed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALGORITHM, MANIFEST_NAME, PUBLIC_KEY_BYTES, PUBLIC_KEY_NAME, SECRET_KEY_BYTES,
  SIGNATURE_NAME, buildManifest, fingerprint, hashBundleFiles, loadKeyFile,
  serializeManifest, signManifest, toBase64,
} from './signing.mjs';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(toolsDir, '..', '..');

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}
function argValues(name) {
  const out = [];
  process.argv.forEach((a, i) => {
    if (a === name) out.push(process.argv[i + 1]);
  });
  return out;
}
const hasFlag = (name) => process.argv.includes(name);

const pkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
const product = argValue('--product', 'knob.io');
const version = pkg.version;
const keyname = argValue('--keyname', product.split('.')[0]);
const keydir = argValue('--keydir', path.join(os.homedir(), '.leverine-release'));
const keyPath = path.join(keydir, `${keyname}-release.key`);
const pubPath = path.join(keydir, `${keyname}-release.pub`);
const distDir = path.resolve(argValue('--dist', path.join(repoRoot, 'dist')));
const outDir = path.resolve(argValue('--out', path.join(repoRoot, 'release-bundle')));
const zipPath = argValue('--zip', null);
const base = argValue('--base', null);

if (!existsSync(keyPath) || !existsSync(pubPath)) {
  console.error(`release key not found in ${keydir} — run keygen.mjs ${keyname} first`);
  process.exit(1);
}
const secretKey = loadKeyFile(keyPath, SECRET_KEY_BYTES, 'secret key');
const publicKey = loadKeyFile(pubPath, PUBLIC_KEY_BYTES, 'public key');

if (!hasFlag('--skip-build')) {
  const buildArgs = ['run', 'build'];
  if (base) buildArgs.push('--', '--base', base);
  console.log(`building: npm ${buildArgs.join(' ')}`);
  execFileSync('npm', buildArgs, { cwd: repoRoot, stdio: 'inherit' });
}
if (!existsSync(distDir)) {
  console.error(`dist dir not found: ${distDir}`);
  process.exit(1);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });
await cp(distDir, outDir, { recursive: true });
for (const extra of argValues('--extra')) {
  await cp(extra, path.join(outDir, path.basename(extra)));
}
await cp(pubPath, path.join(outDir, PUBLIC_KEY_NAME));

const gitCommit = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const files = hashBundleFiles(outDir);
const manifest = buildManifest({
  product,
  version,
  builtAt: new Date().toISOString(),
  gitCommit,
  signerFingerprint: fingerprint(publicKey),
  files,
});
const manifestBytes = Buffer.from(serializeManifest(manifest), 'utf8');
await writeFile(path.join(outDir, MANIFEST_NAME), manifestBytes);
const signature = signManifest(new Uint8Array(manifestBytes), secretKey);
await writeFile(path.join(outDir, SIGNATURE_NAME), toBase64(signature) + '\n');

if (zipPath) {
  await rm(zipPath, { force: true });
  execFileSync('zip', ['-X', '-q', '-r', zipPath, '.'], { cwd: outDir });
}
console.log(`product: ${product} ${version} (${ALGORITHM})`);
console.log(`git commit: ${gitCommit}`);
console.log(`files in manifest: ${files.length}`);
console.log(`signer fingerprint: ${fingerprint(publicKey)}`);
console.log(`bundle: ${outDir}`);
if (zipPath) console.log(`zip: ${zipPath}`);

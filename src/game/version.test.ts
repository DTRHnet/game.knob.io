import assert from 'node:assert/strict';
import { test } from 'node:test';
import pkg from '../../package.json';
import { BETA_LABEL, GAME_VERSION, IS_BETA, VERSION_LABEL } from './version';

test('GAME_VERSION is the package.json version, pinned to this release', () => {
  // One source of truth: the module must re-export package.json,
  // and this chunk ships 2.1.0 (the 2.0.0 in package.json dated
  // from the 2026-11-26 zip snapshot; F1-F4 + the CG line landed
  // since, so the first portal-submission build bumps the minor).
  assert.equal(GAME_VERSION, pkg.version);
  assert.equal(GAME_VERSION, '2.1.0');
});

test('VERSION_LABEL is the v-prefixed display form', () => {
  assert.equal(VERSION_LABEL, `v${GAME_VERSION}`);
  assert.equal(VERSION_LABEL, 'v2.1.0');
});

test('beta stage flag + label (Kev, chat 2026-12-06)', () => {
  assert.equal(IS_BETA, true);
  assert.equal(BETA_LABEL, 'BETA');
});

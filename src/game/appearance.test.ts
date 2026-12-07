/**
 * Appearance resolution (F1c · the staff "God" skin): the skin is
 * bound to the server-attested staffSkin flag and nothing else.
 * Staff render black with the halo whatever colour they stored;
 * everyone else renders exactly their picked colour; nobody can
 * pick or forge the look — the god colours are not in the personal
 * set, and even handing the renderer the god body colour without
 * the flag yields no halo, no bolts, no pale eyes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GOD_BODY_COLOR,
  GOD_BOLT_COLOR,
  GOD_EYE_COLOR,
  GOD_HALO_COLOR,
  NORMAL_EYE_COLOR,
  resolveAppearance,
} from './appearance';
import { DEFAULT_COLOR, PERSONAL_COLORS } from './names';
import { createMatchState, type PlayerSeed } from './physics';
import { BUILTIN_MAPS } from './maps';
import type { CosmeticLoadout, MatchConfig } from './types';

test('staff resolve to the God skin whatever colour they stored', () => {
  for (const color of [...PERSONAL_COLORS, '#123456', undefined]) {
    const a = resolveAppearance({ staffSkin: true, color });
    assert.equal(a.staffSkin, true, String(color));
    assert.equal(a.bodyColor, GOD_BODY_COLOR, String(color));
    assert.equal(a.halo, true, String(color));
    assert.equal(a.eyeColor, GOD_EYE_COLOR, String(color));
    // The weapon-end channel keeps the picked colour (house rule:
    // body and tip are separate channels; F1c overrides body only).
    assert.equal(a.tipColor, color ?? DEFAULT_COLOR, String(color));
  }
});

test('non-staff and guests resolve to exactly their picked colour', () => {
  for (const staffSkin of [false, undefined]) {
    for (const color of PERSONAL_COLORS) {
      const a = resolveAppearance({ staffSkin, color });
      assert.equal(a.staffSkin, false);
      assert.equal(a.bodyColor, color);
      assert.equal(a.tipColor, color);
      assert.equal(a.halo, false);
      assert.equal(a.eyeColor, NORMAL_EYE_COLOR);
    }
  }
  const noColour = resolveAppearance({ staffSkin: false });
  assert.equal(noColour.bodyColor, DEFAULT_COLOR);
});

test('the god colours cannot be picked: they are not in the personal set', () => {
  for (const god of [GOD_BODY_COLOR, GOD_BOLT_COLOR, GOD_HALO_COLOR]) {
    assert.ok(
      !(PERSONAL_COLORS as readonly string[]).includes(god),
      `${god} must stay unselectable`
    );
  }
  assert.notEqual(GOD_BODY_COLOR, DEFAULT_COLOR);
});

test('the look cannot be forged by colour alone (no flag, no skin)', () => {
  // Even if a client somehow feeds the renderer the god body colour
  // as a "picked" colour, without the staffSkin flag there is no
  // halo and no pale eyes — and the renderer only draws the bolts
  // under the flag. The full look exists only behind the flag.
  const a = resolveAppearance({ staffSkin: false, color: GOD_BODY_COLOR });
  assert.equal(a.staffSkin, false);
  assert.equal(a.halo, false);
  assert.equal(a.eyeColor, NORMAL_EYE_COLOR);
});

const LOADOUT: CosmeticLoadout = {
  color: '#F59E0B',
  skin: 'ring',
  trail: 'ribbon',
  impactFx: 'shockwave',
  deathFx: 'pixel',
  emote: 'BONK!',
};

const CONFIG: MatchConfig = {
  mode: 'classic',
  advancedPhysics: false,
  arcadeModifier: 'none',
  physicsPreset: 'map_default',
  ranked: false,
  stocks: 3,
  timeLimitSec: 120,
  region: 'NA-East',
};

test('the seed flag reaches the player state the renderer reads', () => {
  const map = BUILTIN_MAPS[0];
  const seeds: PlayerSeed[] = [
    {
      id: 'god',
      name: '[KNOB] God',
      staff: true,
      staffSkin: true,
      isHuman: true,
      aiPolicy: 'brawler',
      team: 0,
      loadout: LOADOUT,
    },
    {
      id: 'nova',
      name: 'Nova',
      isHuman: true,
      aiPolicy: 'brawler',
      team: 0,
      loadout: LOADOUT,
    },
  ];
  const state = createMatchState(map, CONFIG, seeds);
  const god = state.players.find((p) => p.id === 'god');
  const nova = state.players.find((p) => p.id === 'nova');
  assert.equal(god?.staffSkin, true);
  assert.equal(nova?.staffSkin, false);
  // And the resolution over the god player's own state is the skin.
  const a = resolveAppearance({
    staffSkin: god?.staffSkin,
    color: god?.loadout.color,
  });
  assert.equal(a.bodyColor, GOD_BODY_COLOR);
  assert.equal(a.halo, true);
});

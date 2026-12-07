/**
 * The gate choice applied to the local profile (CG-ONB bug fix):
 * the pick-sheet submit merges the chosen handle + colour into
 * the profile that seeds local matches. Before the fix the merge
 * existed but the seeding read a stale ref mirror, so a first-run
 * local seat came up as the shipped 'Pilot' default.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGateChoiceToProfile, type GateChoice } from './gate';
import type { PlayerProfile } from './types';

const baseProfile: PlayerProfile = {
  id: 'usr-pilot',
  handle: 'Pilot',
  region: 'NA-East',
  mmr: 1200,
  tier: 'Gold',
  season: 'Season 1',
  matchesPlayed: 0,
  wins: 0,
  totalKnockouts: 0,
  comebackWins: 0,
  trailblazes: 0,
  rankedWins: 0,
  casualWins: 0,
  loadout: {
    color: '#F59E0B',
    skin: 'ring',
    trail: 'ribbon',
    impactFx: 'shockwave',
    deathFx: 'pixel',
    emote: 'BONK!',
  },
  mapStats: {},
};

const choice: GateChoice = {
  name: 'CgOnbGuest',
  color: '#06B6D4',
  claimed: false,
  nameChosen: true,
  colourChosen: true,
};

test('the chosen handle and colour land on the profile', () => {
  const merged = applyGateChoiceToProfile(baseProfile, choice);
  assert.equal(merged.handle, 'CgOnbGuest');
  assert.equal(merged.loadout.color, '#06B6D4');
});

test('everything else about the profile is preserved', () => {
  const merged = applyGateChoiceToProfile(baseProfile, choice);
  assert.equal(merged.id, baseProfile.id);
  assert.equal(merged.mmr, baseProfile.mmr);
  assert.equal(merged.loadout.skin, baseProfile.loadout.skin);
  assert.equal(merged.loadout.emote, baseProfile.loadout.emote);
});

test('the input profile is not mutated', () => {
  applyGateChoiceToProfile(baseProfile, choice);
  assert.equal(baseProfile.handle, 'Pilot');
  assert.equal(baseProfile.loadout.color, '#F59E0B');
});

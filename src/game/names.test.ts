/**
 * Name rules (F1 · The gate; design §4.3 + addendum A.2): the one
 * validation every name entry point shares — length/trim,
 * profanity refused (never masked), case-insensitive claim
 * resolution with first-seen casing preserved, and display-only
 * suffixes for duplicate guest names in a room.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  displayNameFor,
  findBlockedWord,
  findHandleKey,
  suggestName,
  validatePlayerName,
} from './names';

test('length: 3–16 after trim, and the cleaned name is returned', () => {
  assert.equal(validatePlayerName('ab').ok, false);
  const tooShort = validatePlayerName('ab');
  assert.equal(tooShort.ok, false);
  if (!tooShort.ok) assert.equal(tooShort.reason, 'length');

  const tooLong = validatePlayerName('a'.repeat(17));
  assert.equal(tooLong.ok, false);
  if (!tooLong.ok) assert.equal(tooLong.reason, 'length');

  const padded = validatePlayerName('  Nova  ');
  assert.equal(padded.ok, true);
  if (padded.ok) assert.equal(padded.name, 'Nova');

  assert.equal(validatePlayerName('abc').ok, true);
  assert.equal(validatePlayerName('a'.repeat(16)).ok, true);
  // Interior spaces are part of a name, not padding.
  const spaced = validatePlayerName('Sir Knob');
  assert.equal(spaced.ok, true);
  if (spaced.ok) assert.equal(spaced.name, 'Sir Knob');
});

test('zero-width characters are stripped before any rule applies', () => {
  const verdict = validatePlayerName('No\u200Bva');
  assert.equal(verdict.ok, true);
  if (verdict.ok) assert.equal(verdict.name, 'Nova');
});

test('profanity in a name is refused with a plain reason', () => {
  for (const bad of ['Asshole', 'shit', 'Bitch', 'Mr Fuck']) {
    const verdict = validatePlayerName(bad);
    assert.equal(verdict.ok, false, bad);
    if (!verdict.ok) {
      assert.equal(verdict.reason, 'blocked', bad);
      assert.match(verdict.message, /blocked word/);
    }
  }
});

test('profanity matching survives leet and repeated-letter disguises', () => {
  assert.equal(findBlockedWord('5hit'), 'shit');
  assert.equal(findBlockedWord('B1tch'), 'bitch');
  assert.equal(findBlockedWord('fuuuck'), 'fuck');
  const verdict = validatePlayerName('5hit');
  assert.equal(verdict.ok, false);
  if (!verdict.ok) assert.equal(verdict.reason, 'blocked');
});

test('whole-word matching: Scunthorpe and innocent names pass', () => {
  assert.equal(findBlockedWord('Scunthorpe'), null);
  assert.equal(findBlockedWord('Cassandra'), null);
  assert.equal(validatePlayerName('Scunthorpe').ok, true);
  // The game's own word is never blocked (design A.2's hard rule).
  assert.equal(findBlockedWord('knob'), null);
  assert.equal(validatePlayerName('KnobFan').ok, true);
  assert.equal(validatePlayerName('Grand Knob').ok, true);
});

test('claims resolve case-insensitively; the stored casing wins', () => {
  const profiles: Record<string, number> = { Nova: 1, Pax: 2 };
  assert.equal(findHandleKey(profiles, 'Nova'), 'Nova');
  assert.equal(findHandleKey(profiles, 'nova'), 'Nova');
  assert.equal(findHandleKey(profiles, 'NOVA'), 'Nova');
  assert.equal(findHandleKey(profiles, 'pax'), 'Pax');
  assert.equal(findHandleKey(profiles, 'Zed'), null);
});

test('duplicate guest names in a room get display-only suffixes', () => {
  assert.equal(displayNameFor('Pax', []), 'Pax');
  assert.equal(displayNameFor('Pax', ['Nova']), 'Pax');
  assert.equal(displayNameFor('Pax', ['Pax']), 'Pax (2)');
  assert.equal(displayNameFor('Pax', ['Pax', 'Pax (2)']), 'Pax (3)');
  // Collision comparison is case-insensitive, display keeps casing.
  assert.equal(displayNameFor('Pax', ['pax']), 'Pax (2)');
  assert.equal(displayNameFor('pax', ['Pax']), 'pax (2)');
});

test('generated suggestions always pass the name rules', () => {
  for (let i = 0; i < 200; i++) {
    const suggestion = suggestName();
    const verdict = validatePlayerName(suggestion);
    assert.equal(verdict.ok, true, `suggestion ${JSON.stringify(suggestion)}`);
    assert.ok(suggestion.length >= 3 && suggestion.length <= 16);
  }
  // Deterministic draw: the first pool entry, whatever it is, is valid.
  const first = suggestName(() => 0);
  assert.equal(validatePlayerName(first).ok, true);
});

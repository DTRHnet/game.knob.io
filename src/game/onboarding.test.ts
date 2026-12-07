/**
 * First-minute onboarding (CG-ONB): the copy is the audit's exact
 * wording, and the strip is a once-per-handle event — pending
 * until shown, never pending again, isolated per handle.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COPYRIGHT_LINE,
  GOAL_LINE,
  LEGAL_HEADING,
  LEGAL_TEXT,
  OBJECTIVE_STRIP_MS,
  OBJECTIVE_STRIP_TEXT,
  ONBOARDING_STORAGE_KEY,
  TOUCH_LEGEND,
  markObjectiveStripShown,
  objectiveStripPending,
} from './onboarding';
import type { KeyValueStorage } from './gate';

class MemoryStorage implements KeyValueStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test('copy matches the audit wording exactly', () => {
  assert.equal(
    GOAL_LINE,
    'Knock every other knob out of the arena — last knob standing wins.'
  );
  assert.equal(
    OBJECTIVE_STRIP_TEXT,
    "Knock them out — don't fall off. You have 3 stocks."
  );
  assert.equal(
    TOUCH_LEGEND,
    'Left stick: spin · Right stick: jump · Tap a stick: Heavy'
  );
  assert.equal(OBJECTIVE_STRIP_MS, 6000);
});

test('copyright line matches the approved wording exactly', () => {
  assert.equal(
    COPYRIGHT_LINE,
    'Knob.io © 2026 Leverine — All rights reserved · games@leverine.com'
  );
});

test('legal note names both documents (CG-B QA checklist)', () => {
  assert.equal(LEGAL_HEADING, 'Privacy & Terms');
  assert.ok(LEGAL_TEXT.includes('Privacy Policy'));
  assert.ok(LEGAL_TEXT.includes('Terms & Conditions'));
});

test('a fresh handle has the strip pending', () => {
  const storage = new MemoryStorage();
  assert.equal(objectiveStripPending(storage, 'CgOnbGuest'), true);
});

test('once shown, the strip is never pending again for that handle', () => {
  const storage = new MemoryStorage();
  markObjectiveStripShown(storage, 'CgOnbGuest');
  assert.equal(objectiveStripPending(storage, 'CgOnbGuest'), false);
  // And it persists across a reload (fresh read of the same store).
  assert.equal(objectiveStripPending(storage, 'CgOnbGuest'), false);
  assert.ok(storage.getItem(ONBOARDING_STORAGE_KEY)?.includes('CgOnbGuest'));
});

test('seen state is isolated per handle', () => {
  const storage = new MemoryStorage();
  markObjectiveStripShown(storage, 'FirstPlayer');
  assert.equal(objectiveStripPending(storage, 'FirstPlayer'), false);
  assert.equal(objectiveStripPending(storage, 'SecondPlayer'), true);
});

test('corrupt stored state counts as unseen, and marking repairs it', () => {
  const storage = new MemoryStorage();
  storage.setItem(ONBOARDING_STORAGE_KEY, '{not json');
  assert.equal(objectiveStripPending(storage, 'CgOnbGuest'), true);
  markObjectiveStripShown(storage, 'CgOnbGuest');
  assert.equal(objectiveStripPending(storage, 'CgOnbGuest'), false);
});

test('an empty handle never pends and marking it is a no-op', () => {
  const storage = new MemoryStorage();
  assert.equal(objectiveStripPending(storage, ''), false);
  markObjectiveStripShown(storage, '');
  assert.equal(storage.getItem(ONBOARDING_STORAGE_KEY), null);
});

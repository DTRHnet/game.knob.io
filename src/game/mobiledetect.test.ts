/**
 * Mobile-controls detection (game/mobiledetect): the touch joysticks
 * show only on mobile-class clients. The deciding signal is the
 * primary pointer's coarseness; touch capability alone (a touchscreen
 * laptop) must never summon them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectMobileControls,
  readMobileEnv,
  NARROW_VIEWPORT_MAX,
  type MobileEnv,
  type WindowLike,
} from './mobiledetect';

const env = (over: Partial<MobileEnv>): MobileEnv => ({
  pointerCoarse: null,
  hoverNone: null,
  touchCapable: false,
  viewportWidth: 1280,
  ...over,
});

test('phone: coarse primary pointer shows the controls', () => {
  assert.equal(
    detectMobileControls(
      env({ pointerCoarse: true, hoverNone: true, touchCapable: true, viewportWidth: 390 })
    ),
    true
  );
});

test('desktop: fine primary pointer hides the controls', () => {
  assert.equal(
    detectMobileControls(
      env({ pointerCoarse: false, hoverNone: false, touchCapable: false, viewportWidth: 1920 })
    ),
    false
  );
});

test('touchscreen laptop: fine pointer + touch panel + narrow window still hides them', () => {
  assert.equal(
    detectMobileControls(
      env({ pointerCoarse: false, hoverNone: false, touchCapable: true, viewportWidth: 800 })
    ),
    false
  );
});

test('coarse pointer with hover capability still shows them (hover never vetoes)', () => {
  assert.equal(
    detectMobileControls(env({ pointerCoarse: true, hoverNone: false, touchCapable: true })),
    true
  );
});

test('fine pointer with hover:none still hides them (hover never forces)', () => {
  assert.equal(
    detectMobileControls(env({ pointerCoarse: false, hoverNone: true, touchCapable: true })),
    false
  );
});

test('fallback (no matchMedia): touch-capable + narrow viewport shows them', () => {
  assert.equal(
    detectMobileControls(env({ touchCapable: true, viewportWidth: NARROW_VIEWPORT_MAX })),
    true
  );
});

test('fallback (no matchMedia): touch-capable + wide viewport hides them', () => {
  assert.equal(
    detectMobileControls(
      env({ touchCapable: true, viewportWidth: NARROW_VIEWPORT_MAX + 1 })
    ),
    false
  );
});

test('fallback (no matchMedia): no touch + narrow viewport hides them', () => {
  assert.equal(detectMobileControls(env({ touchCapable: false, viewportWidth: 390 })), false);
});

const fakeWin = (
  matches: Record<string, boolean>,
  over: Partial<WindowLike> & Record<string, unknown> = {}
): WindowLike & Record<string, unknown> => ({
  matchMedia: (q: string) => ({ matches: !!matches[q] }),
  innerWidth: 900,
  navigator: { maxTouchPoints: 5 },
  ...over,
});

test('readMobileEnv: coarse-pointer window reads as mobile with touch from maxTouchPoints', () => {
  const e = readMobileEnv(fakeWin({ '(pointer: coarse)': true, '(hover: none)': true }));
  assert.equal(e.pointerCoarse, true);
  assert.equal(e.hoverNone, true);
  assert.equal(e.touchCapable, true);
  assert.equal(e.viewportWidth, 900);
  assert.equal(detectMobileControls(e), true);
});

test("readMobileEnv: 'ontouchstart' alone marks touch capability", () => {
  const e = readMobileEnv(
    fakeWin({}, { navigator: { maxTouchPoints: 0 }, ontouchstart: null })
  );
  assert.equal(e.touchCapable, true);
});

test('readMobileEnv: no matchMedia reports nulls and the fallback decides', () => {
  const wide = readMobileEnv(fakeWin({}, { matchMedia: undefined, innerWidth: 1600 }));
  assert.equal(wide.pointerCoarse, null);
  assert.equal(wide.hoverNone, null);
  assert.equal(detectMobileControls(wide), false);
  const narrow = readMobileEnv(fakeWin({}, { matchMedia: undefined, innerWidth: 800 }));
  assert.equal(detectMobileControls(narrow), true);
});

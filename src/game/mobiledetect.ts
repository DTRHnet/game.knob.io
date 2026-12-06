/**
 * Mobile (touch) control detection. The on-screen joysticks are a
 * touch-first input surface, so they are shown only when the client
 * is mobile-class. Desktop pointers never see them — including
 * touchscreen laptops, whose primary pointer is fine even though the
 * panel itself is touch-capable.
 *
 * The rule, evaluated in order:
 *  1. If `matchMedia('(pointer: coarse)')` is available it decides:
 *     the controls are shown iff it matches. `'(hover: none)'` is
 *     read as corroboration only — it never overrides the pointer
 *     result in either direction.
 *  2. Fallback for engines without matchMedia: shown iff the device
 *     is touch-capable ('ontouchstart' present or maxTouchPoints > 0)
 *     AND the viewport is narrow (<= NARROW_VIEWPORT_MAX px).
 *
 * `detectMobileControls` is pure over a plain env record so the rule
 * is unit-testable under node:test; `readMobileEnv` adapts a real
 * window, and components re-evaluate via the useMobileControls hook
 * whenever the media queries or the viewport change.
 */

export interface MobileEnv {
  /** matchMedia('(pointer: coarse)').matches; null when matchMedia is unavailable. */
  pointerCoarse: boolean | null;
  /** matchMedia('(hover: none)').matches; corroboration only, never decisive. */
  hoverNone: boolean | null;
  /** 'ontouchstart' present or navigator.maxTouchPoints > 0. */
  touchCapable: boolean;
  /** Viewport width in CSS pixels (window.innerWidth). */
  viewportWidth: number;
}

/** Fallback-path width ceiling: touch alone does not make a client mobile. */
export const NARROW_VIEWPORT_MAX = 1024;

export function detectMobileControls(env: MobileEnv): boolean {
  if (env.pointerCoarse !== null) return env.pointerCoarse;
  return env.touchCapable && env.viewportWidth <= NARROW_VIEWPORT_MAX;
}

/** Structural minimum of the window surface the adapter reads. */
export interface WindowLike {
  matchMedia?: (query: string) => { matches: boolean };
  innerWidth: number;
  navigator?: { maxTouchPoints?: number };
}

export function readMobileEnv(win: WindowLike): MobileEnv {
  const mm = typeof win.matchMedia === 'function' ? win.matchMedia : null;
  return {
    pointerCoarse: mm ? mm.call(win, '(pointer: coarse)').matches : null,
    hoverNone: mm ? mm.call(win, '(hover: none)').matches : null,
    touchCapable:
      'ontouchstart' in win || (win.navigator?.maxTouchPoints ?? 0) > 0,
    viewportWidth: win.innerWidth,
  };
}

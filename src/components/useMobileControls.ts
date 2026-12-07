import { useEffect, useState } from 'react';
import { detectMobileControls, readMobileEnv } from '../game/mobiledetect';

/**
 * Live mobile-client detection for the touch controls (rule in
 * game/mobiledetect): evaluated at mount and re-evaluated whenever
 * the pointer / hover media queries change (dock a phone, attach a
 * mouse, fold a laptop) or the viewport resizes / rotates (the
 * no-matchMedia fallback path depends on width).
 */
export function useMobileControls(override?: boolean): boolean {
  const [mobile, setMobile] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? detectMobileControls(readMobileEnv(window))
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const update = () =>
      setMobile(detectMobileControls(readMobileEnv(window)));
    update();

    const cleanups: Array<() => void> = [];
    if (typeof window.matchMedia === 'function') {
      const mqls = [
        window.matchMedia('(pointer: coarse)'),
        window.matchMedia('(hover: none)'),
      ];
      for (const mql of mqls) {
        if (typeof mql.addEventListener === 'function') {
          mql.addEventListener('change', update);
          cleanups.push(() => mql.removeEventListener('change', update));
        } else if (typeof mql.addListener === 'function') {
          // Legacy Safari MediaQueryList listener API.
          mql.addListener(update);
          cleanups.push(() => mql.removeListener(update));
        }
      }
    }
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    cleanups.push(() => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    });
    return () => cleanups.forEach((fn) => fn());
  }, []);

  // Portal override (CG-A): when the portal reports a device type,
  // it wins over the media-query rule; undefined keeps the rule.
  return override ?? mobile;
}

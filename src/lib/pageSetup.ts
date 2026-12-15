import { useEffect } from 'react';
import * as sfx from './sfx';

// Document-level setup shared by the two React entries: the game app
// (src/main.tsx → app/index.html) and the standalone Party page
// (src/party/main.tsx → party/index.html).

// iOS Safari ignores `user-scalable=no` in the viewport meta, so page
// pinch-zoom is blocked via its proprietary gesture events instead (they
// never fire elsewhere, so this is a no-op on other browsers). Double-tap
// zoom is covered by `touch-action: manipulation` in styles.css.
export function blockIosPinchZoom() {
  for (const evt of ['gesturestart', 'gesturechange'] as const) {
    document.addEventListener(evt, (e: Event) => e.preventDefault(), { passive: false });
  }
}

// Global click SFX for any interactive control — buttons + links. Anything
// that opts out via data-no-sfx or is disabled is skipped, so action-specific
// SFX (queue, select, open/close, chat send) don't double up.
export function useGlobalClickSfx() {
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const el = target.closest('button, a');
      if (!el) return;
      if (el.tagName === 'BUTTON' && (el as HTMLButtonElement).disabled) return;
      if (el.hasAttribute('data-no-sfx')) return;
      sfx.playClick();
    };
    document.addEventListener('click', handler, { capture: true });
    return () => document.removeEventListener('click', handler, { capture: true } as any);
  }, []);
}

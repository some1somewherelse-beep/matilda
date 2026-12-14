import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * One live region, mounted for the whole visit, so screen readers announce each message as it arrives
 * (a region that appears with its text already in it is often read out late or not at all).
 */
function liveRegion(): HTMLElement {
  let el = document.getElementById('matilda-live');
  if (!el) {
    el = document.createElement('div');
    el.id = 'matilda-live';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  return el;
}
if (typeof document !== 'undefined') liveRegion();

/** A short message at the top of the screen, read out by screen readers. */
export function Toast({ children }: { children: ReactNode }) {
  return createPortal(<div className="toast">{children}</div>, liveRegion());
}

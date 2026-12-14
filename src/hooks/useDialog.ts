import { useEffect, type RefObject } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary';

/** Things behind a sheet that must stay usable: the scrim (tap to close) and live regions (announcements). */
const KEEP = '.scrim, [aria-live], [role=status], [role=alert], script, style, template';

const visible = (el: HTMLElement) => !el.closest('[inert]') && el.getClientRects().length > 0;

/** The controls inside a sheet a keyboard can reach, in order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);
}

/** Make everything outside `node` inert, and return how to undo it. */
export function inertOutside(node: HTMLElement): () => void {
  const done: HTMLElement[] = [];
  for (let el: HTMLElement | null = node; el && el !== document.body; el = el.parentElement) {
    const parent: HTMLElement | null = el.parentElement;
    if (!parent) break;
    for (const sib of [...parent.children] as HTMLElement[]) {
      if (sib === el || sib.inert || sib.matches(KEEP)) continue;
      sib.inert = true;
      done.push(sib);
    }
  }
  return () => done.forEach((el) => (el.inert = false));
}

// The control that had focus before the current one, for dialogs that focus a field as they render (autoFocus).
let before: Element | null = null;
let now: Element | null = null;
if (typeof document !== 'undefined')
  document.addEventListener(
    'focusin',
    (e) => {
      before = now;
      now = e.target as Element;
    },
    true,
  );

/** Recent sheets and what opened them, so focus can find its way back through a sheet that has since closed. */
const openers: { node: HTMLElement; opener: HTMLElement | null }[] = [];
const reachable = (el: HTMLElement | null) => !!el && el.isConnected && !el.closest('[inert]') && el.getClientRects().length > 0;
function returnTo(opener: HTMLElement | null): HTMLElement | null {
  let el = opener;
  for (let i = 0; i < 5 && el && !reachable(el); i++) {
    const from: HTMLElement | null = el;
    el = openers.find((r) => r.node.contains(from))?.opener ?? null;
  }
  return reachable(el) ? el : null;
}

/**
 * A sheet or dialog that behaves like one: focus moves in when it opens, Tab stays inside, the page behind
 * can't be reached, and focus goes back to whatever opened it when it closes.
 * `initial` picks the control to focus first (otherwise the first one in the sheet).
 */
export function useDialog(ref: RefObject<HTMLElement | null>, open = true, initial?: string) {
  useEffect(() => {
    const node = ref.current;
    if (!open || !node) return;
    const was = node.contains(document.activeElement) ? before : document.activeElement;
    const opener = was instanceof HTMLElement && was !== document.body && !node.contains(was) ? was : null;
    openers.unshift({ node, opener });
    openers.length = Math.min(openers.length, 10);
    const undo = inertOutside(node);
    if (!node.contains(document.activeElement)) {
      const first = (initial && node.querySelector<HTMLElement>(initial)) || focusables(node)[0] || node;
      if (first === node && !node.hasAttribute('tabindex')) node.tabIndex = -1;
      first.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusables(node);
      if (!list.length) return;
      const a = document.activeElement;
      const first = list[0];
      const last = list[list.length - 1];
      if (!node.contains(a)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && a === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && a === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      undo();
      const lost = !document.activeElement || document.activeElement === document.body || node.contains(document.activeElement) || !node.isConnected;
      if (lost) returnTo(opener)?.focus({ preventScroll: true });
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}

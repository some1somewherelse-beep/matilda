import { useEffect, useRef } from 'react';

/**
 * The phone's Back button (or back gesture) closes whatever is open on top: a sheet, a dialog, or the reader.
 * Each open layer owns one browser history entry. Back pops the top layer; closing a layer any other way
 * drops its entry quietly. A layer that closes as another opens (the reader becoming the study page)
 * hands its entry on, so history doesn't grow.
 */
type Layer = { close: () => void };
const stack: Layer[] = [];
let ignorePops = 0;
let pendingBacks = 0;
let listening = false;

function listen() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--;
      return;
    }
    stack.pop()?.close();
  });
}

function dropEntriesSoon() {
  window.setTimeout(() => {
    const n = pendingBacks;
    pendingBacks = 0;
    if (n <= 0) return;
    ignorePops++;
    history.go(-n);
  }, 0);
}

/** While `key` is set, Back calls `close`. A new key (another view) keeps the same history entry. */
export function useBackLayer(key: string | false | null | undefined, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!key) return;
    listen();
    const layer: Layer = { close: () => closeRef.current() };
    if (pendingBacks > 0) {
      pendingBacks--;
      history.replaceState({ ...(history.state ?? {}), matilda: key }, '');
    } else history.pushState({ matilda: key }, '');
    stack.push(layer);
    return () => {
      const i = stack.indexOf(layer);
      // Closed by Back: its history entry is already gone.
      if (i < 0) return;
      stack.splice(i, 1);
      pendingBacks++;
      dropEntriesSoon();
    };
  }, [key]);
}

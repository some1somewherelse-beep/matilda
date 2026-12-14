import { useEffect, useRef } from 'react';
import { padPresses, type PadAction } from '../lib/gamepad';

/**
 * Calls `onAction` for each button press on a game controller. Polls only while a controller is connected
 * and the page is visible, and stops when the last one goes or the component unmounts.
 */
export function useGamepad(onAction: (a: PadAction) => void): void {
  const cb = useRef(onAction);
  cb.current = onAction;
  useEffect(() => {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;
    const prev = new Map<number, Set<string>>();
    let frame = 0;
    const pads = () => {
      try {
        return [...navigator.getGamepads()].filter((g): g is Gamepad => !!g && g.connected);
      } catch {
        // Blocked by the page's permissions (an embedded frame, say): no controllers.
        return [];
      }
    };
    const poll = () => {
      frame = 0;
      const list = pads();
      if (!list.length || document.hidden) {
        prev.clear();
        return;
      }
      for (const a of padPresses(prev, list)) cb.current(a);
      frame = requestAnimationFrame(poll);
    };
    const start = () => {
      if (!frame && !document.hidden && pads().length) frame = requestAnimationFrame(poll);
    };
    const stop = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      prev.clear();
    };
    const onVisible = () => (document.hidden ? stop() : start());
    const onDisconnect = () => {
      if (!pads().length) stop();
    };
    window.addEventListener('gamepadconnected', start);
    window.addEventListener('gamepaddisconnected', onDisconnect);
    document.addEventListener('visibilitychange', onVisible);
    start();
    return () => {
      window.removeEventListener('gamepadconnected', start);
      window.removeEventListener('gamepaddisconnected', onDisconnect);
      document.removeEventListener('visibilitychange', onVisible);
      stop();
    };
  }, []);
}

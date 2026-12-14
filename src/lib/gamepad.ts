/** Game controller support: which buttons mean what, and telling a press from a button held down. */

export type PadAction = 'toggle' | 'back' | 'forward' | 'faster' | 'slower' | 'quote' | 'bookmark';

/** The parts of a Gamepad this needs (so tests can pass plain objects). */
export interface PadLike {
  index: number;
  mapping: string;
  buttons: readonly { pressed: boolean; value?: number }[];
  axes?: readonly number[];
}

/** The reader key each action stands for, so a controller does exactly what the keyboard does. */
export const PAD_KEYS: Record<PadAction, string> = {
  toggle: ' ',
  back: 'ArrowLeft',
  forward: 'ArrowRight',
  faster: 'ArrowUp',
  slower: 'ArrowDown',
  quote: 'q',
  bookmark: 'b',
};

/** Standard layout: A, B, X, Y, then the d-pad at 12 to 15 (named by direction, shared with the left stick). */
const STANDARD: [number, string, PadAction][] = [
  [0, 'a', 'toggle'],
  [1, 'b', 'back'],
  [2, 'x', 'quote'],
  [3, 'y', 'bookmark'],
  [12, 'up', 'faster'],
  [13, 'down', 'slower'],
  [14, 'left', 'back'],
  [15, 'right', 'forward'],
];
/** Any other controller: only the first two buttons are safe to guess. */
const FALLBACK: [number, string, PadAction][] = [
  [0, 'a', 'toggle'],
  [1, 'b', 'back'],
];
/** How far the left stick must tilt to count as a d-pad press. */
const TILT = 0.6;

/** Which actions are held down right now, keyed by a name for each control (so each is edge-detected on its own). */
export function heldControls(pad: PadLike): Map<string, PadAction> {
  const out = new Map<string, PadAction>();
  const standard = pad.mapping === 'standard';
  for (const [b, name, action] of standard ? STANDARD : FALLBACK) {
    const btn = pad.buttons[b];
    if (btn && (btn.pressed || (btn.value ?? 0) > 0.5)) out.set(name, action);
  }
  // The left stick works as the d-pad on a standard controller (the same control, so tilting while pressing is one press).
  const ax = pad.axes ?? [];
  if (standard && ax.length >= 2) {
    if (ax[0] < -TILT) out.set('left', 'back');
    if (ax[0] > TILT) out.set('right', 'forward');
    if (ax[1] < -TILT) out.set('up', 'faster');
    if (ax[1] > TILT) out.set('down', 'slower');
  }
  return out;
}

/**
 * Presses since the last poll: controls held now that weren't held before. A controller seen for the first
 * time only records what it holds, so a button already down when it connects doesn't fire.
 * `prev` is updated in place.
 */
export function padPresses(prev: Map<number, Set<string>>, pads: readonly (PadLike | null | undefined)[]): PadAction[] {
  const out: PadAction[] = [];
  const seen = new Set<number>();
  for (const pad of pads) {
    if (!pad) continue;
    seen.add(pad.index);
    const held = heldControls(pad);
    const before = prev.get(pad.index);
    if (before) for (const [k, action] of held) if (!before.has(k)) out.push(action);
    prev.set(pad.index, new Set(held.keys()));
  }
  for (const k of [...prev.keys()]) if (!seen.has(k)) prev.delete(k);
  return out;
}

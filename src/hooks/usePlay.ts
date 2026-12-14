import { useCallback, useEffect, useMemo, useState } from 'react';
import { detectSpeakers, type Speakers } from '../lib/drama';
import type { Tokenized } from '../lib/rsvp';

/** The reader's own choice per book ("Read as a play" on or off), kept on this device. */
const KEY = 'matilda:play';

type Choices = Record<string, boolean>;
const read = (): Choices => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Choices) ?? {};
  } catch {
    return {};
  }
};

export function playChoice(bookId: string): boolean | undefined {
  return read()[bookId];
}

/** Save the choice; `undefined` goes back to Matilda’s own judgement. */
export function setPlayChoice(bookId: string, on: boolean | undefined) {
  const all = read();
  if (on === undefined) delete all[bookId];
  else all[bookId] = on;
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    /* storage full or blocked: the choice lasts for this visit only */
  }
  window.dispatchEvent(new CustomEvent('matilda:play-choice', { detail: bookId }));
}

export interface PlayState {
  /** Speakers when the book is read as a play, else null. */
  speakers: Speakers | null;
  /** Matilda found speaker labels on its own. */
  detected: boolean;
  /** Labels can be found if the reader asks (the switch is worth showing). */
  possible: boolean;
  /** The reader's choice, if they made one. */
  choice: boolean | undefined;
  setChoice: (on: boolean) => void;
}

/** Play mode for a book: detected from the text, or switched on or off by the reader. */
export function usePlay(bookId: string | undefined, tk: Tokenized | null): PlayState {
  const [choice, setChoiceState] = useState(() => (bookId ? playChoice(bookId) : undefined));
  useEffect(() => {
    setChoiceState(bookId ? playChoice(bookId) : undefined);
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail === bookId) setChoiceState(playChoice(bookId));
    };
    window.addEventListener('matilda:play-choice', on);
    return () => window.removeEventListener('matilda:play-choice', on);
  }, [bookId]);
  const auto = useMemo(() => (tk ? detectSpeakers(tk) : null), [tk]);
  // Only look harder when it could matter: the reader switched it on, or the switch is being offered.
  const forced = useMemo(() => (tk && !auto ? detectSpeakers(tk, { force: true }) : null), [tk, auto]);
  const setChoice = useCallback((on: boolean) => bookId && setPlayChoice(bookId, on === !!auto ? undefined : on), [bookId, auto]);
  const speakers = choice === false ? null : choice === true ? (auto ?? forced) : auto;
  return { speakers, detected: !!auto, possible: !!(auto || forced), choice, setChoice };
}

import { useEffect, useRef, useState } from 'react';
import { formatDuration, skimMs, spanMs, speedFor, type Tokenized } from '../lib/rsvp';

export type TimeBoxTarget = 'chapter' | 'book';
export interface TimeBoxState {
  target: TimeBoxTarget;
  /** The chapter to finish (for 'chapter'). */
  chapter: number;
  minutes: number;
  deadline: number;
  /** Skim mode was switched on to make the time. */
  skim: boolean;
}

const CHOICES = [10, 15, 30];
const wpmText = (n: number) => `${n.toLocaleString('en-GB')} words a minute`;

/** "Finish this chapter / the book in 10, 15, 30 minutes": works out the speed, or offers skimming. */
export function TimeBox({
  tk,
  prefix,
  index,
  chapterEnd,
  wpm,
  active,
  onStart,
  onCancel,
  onClose,
}: {
  tk: Tokenized;
  prefix: Float64Array;
  index: number;
  /** First token after the current chapter. */
  chapterEnd: number;
  wpm: number;
  active: TimeBoxState | null;
  onStart: (target: TimeBoxTarget, minutes: number, wpm: number, skim: boolean) => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<TimeBoxTarget>(active?.target ?? 'chapter');
  const [tooFast, setTooFast] = useState<number | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    opener.current = document.activeElement;
    card.current?.querySelector<HTMLElement>('button')?.focus();
    return () => (opener.current as HTMLElement | null)?.focus?.();
  }, []);

  const end = target === 'chapter' ? chapterEnd : tk.tokens.length;
  const ms = spanMs(prefix, index, end, wpm);
  const what = target === 'chapter' ? 'this chapter' : 'the book';

  let offer = null;
  if (tooFast !== null) {
    const skim = skimMs(tk, prefix, index, end, wpm);
    const s = speedFor(skim, wpm, tooFast);
    const at1000 = (skim * wpm) / 1000;
    offer = (
      <div className="timebox__offer" role="status">
        <p>
          Even at 1,000 words a minute, {what} takes {formatDuration((ms * wpm) / 1000)}.{' '}
          {s.fits
            ? `Skimming (headings and the first sentence of each paragraph) takes about ${formatDuration((skim * wpm) / s.wpm)} at ${wpmText(s.wpm)}.`
            : `Skimming (headings and the first sentence of each paragraph) takes about ${formatDuration(at1000)} at 1,000 words a minute.`}
        </p>
        <div className="row">
          <button className="btn btn--primary" onClick={() => onStart(target, tooFast, s.wpm, true)}>
            Skim at {wpmText(s.wpm)}
          </button>
          <button className="btn btn--ghost" onClick={() => setTooFast(null)}>
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="modal" onClick={onClose}>
      <div
        ref={card}
        className="modal__card timebox"
        role="dialog"
        aria-modal="true"
        aria-labelledby="timebox-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          }
        }}
      >
        <h2 id="timebox-title">Finish in a set time</h2>
        <div className="timebox__targets" role="radiogroup" aria-label="What to finish">
          {(['chapter', 'book'] as const).map((t) => (
            <button
              key={t}
              role="radio"
              aria-checked={target === t}
              className={`btn ${target === t ? 'is-on' : 'btn--ghost'}`}
              onClick={() => {
                setTarget(t);
                setTooFast(null);
              }}
            >
              {t === 'chapter' ? 'This chapter' : 'The book'}
            </button>
          ))}
        </div>
        <p className="muted">
          {formatDuration(ms)} left in {what} at {wpmText(wpm)}.
        </p>
        {offer ?? (
          <div className="timebox__choices">
            {CHOICES.map((m) => {
              const s = speedFor(ms, wpm, m);
              return (
                <button key={m} className="btn" onClick={() => (s.fits ? onStart(target, m, s.wpm, false) : setTooFast(m))}>
                  Finish in {m} min
                  <small>{s.fits ? wpmText(s.wpm) : 'skim to make it'}</small>
                </button>
              );
            })}
          </div>
        )}
        <div className="row timebox__foot">
          {active && (
            <button className="btn btn--ghost" onClick={onCancel}>
              Stop the time limit
            </button>
          )}
          <button className="btn btn--ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

/** Footer line for a running time box. */
export function timeBoxText(tb: TimeBoxState, now: number): string {
  const left = tb.deadline - now;
  const what = tb.target === 'chapter' ? 'the chapter' : 'the book';
  if (left <= 0) return `Time’s up for ${what}`;
  const m = Math.floor(left / 60000);
  const s = Math.floor((left % 60000) / 1000);
  return `${m}:${String(s).padStart(2, '0')} left to finish ${what}`;
}

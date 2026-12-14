import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SPEED_PRESETS } from '../lib/settings';
import { useDialog } from '../hooks/useDialog';

// The opening of Pride and Prejudice (public domain).
const PASSAGE = [
  'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
  'However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.',
  '“My dear Mr. Bennet,” said his lady to him one day, “have you heard that Netherfield Park is let at last?”',
  'Mr. Bennet replied that he had not.',
  '“But it is,” returned she; “for Mrs. Long has just been here, and she told me all about it.”',
  'Mr. Bennet made no answer.',
  '“Do you not want to know who has taken it?” cried his wife impatiently.',
  '“You want to tell me, and I have no objection to hearing it.”',
  'This was invitation enough.',
  '“Why, my dear, you must know, Mrs. Long says that Netherfield is taken by a young man of large fortune from the north of England; that he came down on Monday in a chaise and four to see the place, and was so much delighted with it, that he agreed with Mr. Morris immediately; that he is to take possession before Michaelmas, and some of his servants are to be in the house by the end of next week.”',
];
const WORDS = PASSAGE.join(' ').split(/\s+/).length;

const QUESTIONS: { q: string; options: string[]; answer: number }[] = [
  { q: 'Who brought Mrs. Bennet the news?', options: ['Mr. Morris', 'Mrs. Long', 'Mr. Bennet', 'A servant'], answer: 1 },
  { q: 'Where is the new tenant from?', options: ['London', 'Bath', 'The north of England', 'Scotland'], answer: 2 },
  { q: 'When will he take possession of Netherfield?', options: ['Before Christmas', 'At once', 'Next spring', 'Before Michaelmas'], answer: 3 },
];

/** Suggest a starting speed from a normal reading speed and how much was understood. */
export function suggestSpeed(wpm: number, correct: number): number {
  // RSVP removes the time spent moving the eyes, so most people keep up at a little above their page speed.
  // Missed details mean starting at page speed, or a little under it.
  const factor = correct >= QUESTIONS.length ? 1.1 : correct === QUESTIONS.length - 1 ? 1 : 0.85;
  const v = wpm * factor;
  // The nearest preset when it's close (within 5%), otherwise the nearest 20 words a minute.
  // After missed details, never round up past page speed.
  const preset = SPEED_PRESETS.find((p) => Math.abs(p - v) <= p * 0.05 && (factor > 1 || p <= v));
  const pick = preset ?? Math.round(v / 20) * 20;
  return Math.min(SPEED_PRESETS[SPEED_PRESETS.length - 1], Math.max(SPEED_PRESETS[0], pick));
}

type Stage = { kind: 'intro' } | { kind: 'reading'; start: number } | { kind: 'questions'; wpm: number; picks: (number | null)[] } | { kind: 'result'; wpm: number; correct: number };

/** A one-minute test of ordinary reading speed, to pick a sensible starting speed. */
export function SpeedTest({ onUse, onClose }: { onUse: (wpm: number) => void; onClose: () => void }) {
  const [stage, setStage] = useState<Stage>({ kind: 'intro' });
  const card = useRef<HTMLDivElement>(null);
  useDialog(card);
  useEffect(() => {
    card.current?.querySelector<HTMLElement>('[tabindex], button')?.focus({ preventScroll: true });
    card.current?.scrollTo(0, 0);
  }, [stage.kind]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div className="modal" onClick={onClose}>
      <div className="modal__card speedtest" ref={card} role="dialog" aria-modal="true" aria-labelledby="speedtest-h" onClick={(e) => e.stopPropagation()}>
        <h2 id="speedtest-h">Find my speed</h2>
        {stage.kind === 'intro' && (
          <>
            <p>
              Read a short passage at your normal pace, as you would for a seminar, then answer three quick questions. It takes about a minute. Matilda then suggests a speed to start
              from.
            </p>
            <div className="row">
              <button className="btn btn--primary" onClick={() => setStage({ kind: 'reading', start: performance.now() })}>
                Start reading
              </button>
              <button className="btn btn--ghost" onClick={onClose}>
                Cancel
              </button>
            </div>
          </>
        )}
        {stage.kind === 'reading' && (
          <>
            <div className="speedtest__text" tabIndex={0}>
              {PASSAGE.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
            <button
              className="btn btn--primary"
              onClick={() => {
                const min = (performance.now() - stage.start) / 60000;
                setStage({ kind: 'questions', wpm: Math.round(WORDS / Math.max(min, 0.05)), picks: QUESTIONS.map(() => null) });
              }}
            >
              I’ve finished
            </button>
          </>
        )}
        {stage.kind === 'questions' && (
          <>
            {QUESTIONS.map((q, qi) => (
              <fieldset key={qi} className="speedtest__q">
                <legend>{q.q}</legend>
                {q.options.map((o, oi) => (
                  <label key={oi} className="speedtest__opt">
                    <input
                      type="radio"
                      name={`q${qi}`}
                      checked={stage.picks[qi] === oi}
                      onChange={() => setStage({ ...stage, picks: stage.picks.map((p, k) => (k === qi ? oi : p)) })}
                    />
                    <span>{o}</span>
                  </label>
                ))}
              </fieldset>
            ))}
            <button
              className="btn btn--primary"
              disabled={stage.picks.some((p) => p === null)}
              onClick={() => setStage({ kind: 'result', wpm: stage.wpm, correct: stage.picks.filter((p, i) => p === QUESTIONS[i].answer).length })}
            >
              See my speed
            </button>
          </>
        )}
        {stage.kind === 'result' && (
          <Result wpm={stage.wpm} correct={stage.correct} onUse={onUse} onAgain={() => setStage({ kind: 'intro' })} />
        )}
      </div>
    </div>,
    document.body,
  );
}

function Result({ wpm, correct, onUse, onAgain }: { wpm: number; correct: number; onUse: (w: number) => void; onAgain: () => void }) {
  const tooFast = wpm > 900;
  // A very fast time is usually a skim, so don't trust it beyond a moderate speed.
  const pick = tooFast ? Math.min(600, suggestSpeed(wpm, correct)) : suggestSpeed(wpm, correct);
  return (
    <>
      <p className="speedtest__score">
        You read at about <strong>{wpm} words a minute</strong> and got {correct} of {QUESTIONS.length} questions right.
      </p>
      <p>
        {tooFast
          ? 'That was very quick, so it may have been a skim. Try again at your seminar pace for a truer figure, or '
          : correct === QUESTIONS.length
            ? 'Good understanding at that pace. '
            : 'A few details slipped past, so start a little slower. '}
        {tooFast ? 'start' : 'Start'} at <strong>{pick} words a minute</strong>, and turn on speed training in Settings to build up from there.
      </p>
      <div className="row">
        <button className="btn btn--primary" onClick={() => onUse(pick)}>
          Read at {pick} words a minute
        </button>
        <button className="btn btn--ghost" onClick={onAgain}>
          Try again
        </button>
      </div>
    </>
  );
}

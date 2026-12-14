import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { useEffect, useRef, useState } from 'react';
import { useDialog } from '../hooks/useDialog';
import { aiKeys, hasAi } from '../lib/settings';
import type { Settings, StoredBook } from '../lib/types';
import type { QuizQuestion } from '../lib/ai';
import { useAi } from '../hooks/useAi';
import { chapterText } from '../lib/rsvp';
import { saveQuizScore } from '../lib/storage';

/** Three questions on a chapter, answered one tap each. */
export function Quiz({
  book,
  chapter,
  settings,
  onClose,
}: {
  book: StoredBook;
  chapter: number;
  settings: Settings;
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  const work = useAiWork(settings.aiProvider);
  const c = book.chapters[chapter];
  const ai = useAi<QuizQuestion[]>('quiz', book.id, chapter, async (signal) => {
    const { quizChapter } = await import('../lib/ai');
    return quizChapter(aiKeys(settings), book, c.title, chapterText(c), signal);
  });
  const [picked, setPicked] = useState<Record<number, number>>({});
  const card = useRef<HTMLDivElement>(null);
  useDialog(card);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const qs = ai.data ?? [];
  const done = qs.length > 0 && qs.every((_, i) => picked[i] !== undefined);
  const score = qs.filter((q, i) => picked[i] === q.answer).length;
  useEffect(() => {
    if (done) void saveQuizScore(book.id, chapter, score, qs.length);
  }, [done]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="modal" onClick={onClose}>
      <div ref={card} className="modal__card modal__card--wide quiz" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`Quiz on ${c.title}`}>
        <p className="pause-card__kicker">Quick quiz</p>
        <h2>{c.title}</h2>

        {!hasAi(settings) ? (
          <>
            <p>Quizzes are written by AI from the chapter’s text. Add a free Gemini key, or choose another AI, in Settings to use them.</p>
            <button className="btn btn--primary" onClick={openAiSettings}>
              Open Settings
            </button>
          </>
        ) : qs.length === 0 ? (
          <>
            <p>Three questions on what happens, why, and one telling detail. It takes about a minute.</p>
            {ai.error && <p className="error">{ai.error}</p>}
            <button className="btn btn--primary" onClick={() => void ai.start()} disabled={ai.busy} autoFocus>
              {ai.busy ? (work ?? 'Writing your questions…') : 'Quiz me'}
            </button>
          </>
        ) : (
          <>
            <ol className="quiz__list">
              {qs.map((q, i) => {
                const pick = picked[i];
                return (
                  <li key={i} className="quiz__q">
                    <p className="quiz__ask">{q.question}</p>
                    <div className="quiz__opts">
                      {q.options.map((o, j) => {
                        const state = pick === undefined ? '' : j === q.answer ? 'is-right' : j === pick ? 'is-wrong' : 'is-dim';
                        // Stays focusable once answered (aria-disabled, not disabled), so keyboard focus isn't lost.
                        return (
                          <button
                            key={j}
                            className={`quiz__opt ${state}`}
                            aria-disabled={pick !== undefined}
                            onClick={() => pick === undefined && setPicked((p) => ({ ...p, [i]: j }))}
                          >
                            {o}
                            {state === 'is-right' && <span className="quiz__tag">✓ Right answer</span>}
                            {state === 'is-wrong' && <span className="quiz__tag">✗ Your answer</span>}
                          </button>
                        );
                      })}
                    </div>
                    <p className="quiz__why" aria-live="polite">
                      {pick !== undefined && (
                        <>
                          <strong>{pick === q.answer ? 'Right.' : 'Not quite.'}</strong> {q.explanation}
                        </>
                      )}
                    </p>
                  </li>
                );
              })}
            </ol>
            {done && (
              <p className="quiz__score" role="status">
                {score} of {qs.length}.{' '}
                {score === qs.length ? 'You took it all in.' : score === 0 ? 'Worth a slower second pass.' : 'Have a look back at the ones you missed.'}
              </p>
            )}
            <div className="row">
              <button className="btn btn--primary" onClick={onClose}>
                Done
              </button>
              <button
                className="btn btn--ghost"
                disabled={ai.busy}
                onClick={() => {
                  setPicked({});
                  void ai.start();
                }}
              >
                {ai.busy ? (work ?? 'Writing…') : 'New questions'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

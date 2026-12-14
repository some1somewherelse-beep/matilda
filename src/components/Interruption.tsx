import type { useReader } from '../hooks/useReader';
import { formatDuration } from '../lib/rsvp';

const NUMBERS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty'];
/** "Ten", "Twenty-five": minutes in words, as in a sentence. */
export function minutesInWords(n: number): string {
  const w = n <= 20 ? NUMBERS[n] : n < 70 ? TENS[Math.floor(n / 10)] + (n % 10 ? '-' + NUMBERS[n % 10] : '') : String(n);
  return w.charAt(0).toUpperCase() + w.slice(1);
}
import type { Progress } from '../lib/types';
import { useEffect, useRef } from 'react';
import { announce } from '../lib/announce';
import { FinishedCard } from './FinishedCard';
import { ChapterJournal } from './ChapterJournal';

export function Interruption({
  it,
  chapters,
  onContinue,
  onSummarise,
  summary,
  busy,
  error,
  onQuiz,
  chapterLeftMs,
  onSitting,
  book,
  progress,
  onLibrary,
  preview,
}: {
  it: NonNullable<ReturnType<typeof useReader>['interrupt']>;
  chapters: string[];
  onContinue: () => void;
  onSummarise: (c: number) => void;
  summary?: string;
  busy: string | null;
  error: string | null;
  onQuiz: (c: number) => void;
  /** Time left in the chapter, for the end-of-sitting card. */
  chapterLeftMs?: number;
  onSitting?: (choice: 'stop' | 'more' | 'chapter') => void;
  /** The book, for the last page and the chapter journal. */
  book?: { id: string; title: string; wordCount: number };
  progress?: Progress;
  onLibrary?: () => void;
  /** "Before you start" the next chapter, under the chapter-end buttons. */
  preview?: React.ReactNode;
}) {
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  // Screen readers: each card takes focus on its heading and says it.
  const card = useRef<HTMLDivElement>(null);
  const which = `${it.kind}:${it.kind === 'chapter-end' ? it.chapter : ''}`;
  useEffect(() => {
    const h = card.current?.querySelector<HTMLElement>('h1, h2');
    if (!h) return;
    h.tabIndex = -1;
    h.classList.add('sr-landing');
    h.focus({ preventScroll: true });
    const kicker = card.current?.querySelector('.pause-card__kicker')?.textContent?.trim();
    const title = h.textContent?.trim() ?? '';
    // "End of Book 1", but "The end. You’ve finished Emma".
    announce(!kicker ? title : /\bof$/i.test(kicker) ? `${kicker} ${title}` : `${kicker}. ${title}`);
  }, [which]);
  if (it.kind === 'break') {
    return (
      <div ref={card} className="pause-card" onPointerDown={stop} onPointerUp={stop}>
        <h2>Rest your eyes</h2>
        <p>Speed reading cuts down blinking. Look at something across the room for twenty seconds and blink a few times.</p>
        <button className="btn btn--primary" onClick={onContinue}>
          Carry on reading
        </button>
      </div>
    );
  }
  if (it.kind === 'finished' && book && onLibrary) {
    return (
      <div ref={card} onPointerDown={stop} onPointerUp={stop}>
        <FinishedCard bookId={book.id} title={book.title} wordCount={book.wordCount} progress={progress} onLibrary={onLibrary} onAgain={onContinue} />
      </div>
    );
  }
  if (it.kind === 'finished') {
    return (
      <div ref={card} className="pause-card" onPointerDown={stop} onPointerUp={stop}>
        <h2>The end</h2>
        <p>You’ve reached the last word. Your saved quotes are waiting in the notebook on your library page.</p>
        <button className="btn" onClick={onContinue}>
          Read again from the start
        </button>
      </div>
    );
  }
  if (it.kind === 'sitting') {
    const wpm = it.ms > 0 ? Math.round(((it.words / it.ms) * 60000) / 10) * 10 : 0;
    const finish = chapterLeftMs !== undefined && chapterLeftMs > 0 && chapterLeftMs <= 3 * 60000;
    return (
      <div ref={card} className="pause-card" onPointerDown={stop} onPointerUp={stop}>
        <h2>
          {minutesInWords(it.minutes)} minute{it.minutes === 1 ? '' : 's'} done
        </h2>
        <p>
          {it.words.toLocaleString('en-GB')} words{wpm ? `, about ${wpm} words a minute` : ''}.
        </p>
        <div className="pause-card__actions">
          <button className="btn btn--primary" onClick={() => onSitting?.('stop')}>
            Stop here
          </button>
          <button className="btn" onClick={() => onSitting?.('more')}>
            Five more minutes
          </button>
          {finish && (
            <button className="btn" onClick={() => onSitting?.('chapter')}>
              Finish the chapter ({formatDuration(chapterLeftMs)})
            </button>
          )}
        </div>
      </div>
    );
  }
  const next = chapters[it.chapter + 1];
  return (
    <div ref={card} className="pause-card" onPointerDown={stop} onPointerUp={stop}>
      <p className="pause-card__kicker">End of</p>
      <h2>{chapters[it.chapter]}</h2>
      {summary ? <p className="pause-card__summary">{summary}</p> : busy ? <p className="pause-card__summary muted">{busy}</p> : null}
      {error && <p className="hint hint--error">{error}</p>}
      <div className="pause-card__actions">
        <button className="btn btn--primary" onClick={onContinue}>
          Continue to {next ?? 'next chapter'}
        </button>
        {!summary && !busy && (
          <button className="btn" onClick={() => onSummarise(it.chapter)}>
            Summarise this chapter
          </button>
        )}
        <button className="btn" onClick={() => onQuiz(it.chapter)}>
          Quiz me
        </button>
      </div>
      {preview}
      {book && <ChapterJournal key={`${book.id}:${it.chapter}`} bookId={book.id} chapter={it.chapter} />}
    </div>
  );
}

/** Whole-book scrubber with chapter marks. Drag or tap to jump anywhere. */

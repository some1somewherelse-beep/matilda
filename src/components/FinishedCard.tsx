import { useEffect, useState } from 'react';
import type { Progress } from '../lib/types';
import { hoursMinutes, lengthLine, longDay, readDays } from '../lib/plan';
import { listQuotes } from '../lib/storage';

/** Below this many words a document is read in a sitting, so the days line says nothing useful. */
const SHORT = 3000;

/** The last page of a book: what it took to read it, and where to go next. */
export function FinishedCard({
  bookId,
  title,
  wordCount,
  progress,
  onLibrary,
  onAgain,
}: {
  bookId: string;
  title: string;
  wordCount: number;
  progress?: Progress;
  onLibrary: () => void;
  onAgain: () => void;
}) {
  const [quotes, setQuotes] = useState(0);
  useEffect(() => {
    void listQuotes().then((l) => setQuotes(l.filter((q) => q.bookId === bookId).length));
  }, [bookId]);
  const { days, seconds, wpm } = readDays(progress);
  const end = longDay(progress?.finishedAt ?? Date.now());
  const facts = [
    wordCount >= SHORT && days.length > 1
      ? `Read over ${days.length} days, from ${longDay(days[0])} to ${end}`
      : wordCount >= SHORT
        ? `Finished on ${end}`
        : '',
    seconds >= 60 ? `${hoursMinutes(seconds)} with the book${wpm ? `, about ${wpm} words a minute` : ''}` : '',
    quotes ? `${quotes === 1 ? '1 quote' : `${quotes} quotes`} saved in your notebook` : '',
    lengthLine(wordCount),
  ].filter(Boolean);
  return (
    <div className="pause-card finish">
      <p className="pause-card__kicker">The end</p>
      <h2>
        You’ve finished <em>{title}</em>
      </h2>
      {facts.length > 0 && (
        <ul className="finish__facts">
          {facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
      <div className="pause-card__actions">
        <button className="btn btn--primary" onClick={onLibrary}>
          Back to your library
        </button>
        <button className="btn" onClick={onAgain}>
          Read again from the start
        </button>
      </div>
    </div>
  );
}

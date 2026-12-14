import type { useReader } from '../hooks/useReader';

export function Interruption({
  it,
  chapters,
  onContinue,
  onSummarise,
  summary,
  busy,
  error,
  onQuiz,
}: {
  it: NonNullable<ReturnType<typeof useReader>['interrupt']>;
  chapters: string[];
  onContinue: () => void;
  onSummarise: (c: number) => void;
  summary?: string;
  busy: string | null;
  error: string | null;
  onQuiz: (c: number) => void;
}) {
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  if (it.kind === 'break') {
    return (
      <div className="pause-card" onPointerDown={stop} onPointerUp={stop}>
        <h2>Rest your eyes</h2>
        <p>Speed reading cuts down blinking. Look at something across the room for twenty seconds and blink a few times.</p>
        <button className="btn btn--primary" onClick={onContinue} autoFocus>
          Carry on reading
        </button>
      </div>
    );
  }
  if (it.kind === 'finished') {
    return (
      <div className="pause-card" onPointerDown={stop} onPointerUp={stop}>
        <h2>The end</h2>
        <p>You’ve reached the last word. Your saved quotes are waiting in the notebook on your library page.</p>
        <button className="btn" onClick={onContinue}>
          Read again from the start
        </button>
      </div>
    );
  }
  const next = chapters[it.chapter + 1];
  return (
    <div className="pause-card" onPointerDown={stop} onPointerUp={stop}>
      <p className="pause-card__kicker">End of</p>
      <h2>{chapters[it.chapter]}</h2>
      {summary ? <p className="pause-card__summary">{summary}</p> : busy ? <p className="pause-card__summary muted">{busy}</p> : null}
      {error && <p className="hint hint--error">{error}</p>}
      <div className="pause-card__actions">
        <button className="btn btn--primary" onClick={onContinue} autoFocus>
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
    </div>
  );
}

/** Whole-book scrubber with chapter marks. Drag or tap to jump anywhere. */

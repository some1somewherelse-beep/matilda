import { memo, useMemo, useRef, useState } from 'react';
import { sentenceStartBefore, tokenize } from '../lib/rsvp';

/** Whole-book scrubber with chapter marks. Drag or tap to jump anywhere. */
export const Rail = memo(function Rail({
  tk,
  index,
  pct,
  titles,
  onSeek,
}: {
  tk: ReturnType<typeof tokenize>;
  index: number;
  pct: number;
  titles: string[];
  onSeek: (i: number) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ x: number; i: number } | null>(null);
  /** While a finger or the mouse button is down: where it would land. */
  const [drag, setDrag] = useState<{ x: number; i: number } | null>(null);
  const total = tk.tokens.length;
  const at = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    return { x: f * box.width, i: Math.round(f * (total - 1)) };
  };
  const tip = drag ?? hover;
  const tipChapter = tip ? (tk.tokens[tip.i]?.chapter ?? 0) : 0;
  // A mark per chapter: built once per book, not on every word.
  const marks = useMemo(
    () => tk.chapterStart.slice(1).map((s, c) => <span key={c} className="rail__mark" style={{ left: `${(s / total) * 100}%` }} />),
    [tk, total],
  );
  const shown = drag ? (drag.i / Math.max(1, total - 1)) * 100 : pct;
  return (
    <div
      ref={ref}
      className={`rail ${drag ? 'is-dragging' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label="Position in book"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={`${Math.round(pct)}% through the book`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* not supported */
        }
        setDrag(at(e.clientX));
      }}
      onPointerMove={(e) => {
        if (drag) setDrag(at(e.clientX));
        else if (e.pointerType === 'mouse') setHover(at(e.clientX));
      }}
      onPointerUp={(e) => {
        if (!drag) return;
        setDrag(null);
        onSeek(sentenceStartBefore(tk.tokens, at(e.clientX).i));
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerLeave={() => setHover(null)}
      onKeyDown={(e) => {
        if (e.key === 'PageDown') onSeek(Math.min(total - 1, index + Math.round(total / 50)));
        if (e.key === 'PageUp') onSeek(Math.max(0, index - Math.round(total / 50)));
      }}
    >
      <div className="rail__fill" style={{ width: `${shown}%` }} />
      {marks}
      {tip && (
        <span className="rail__tip" style={{ left: tip.x }}>
          {titles[tipChapter]}
        </span>
      )}
    </div>
  );
});

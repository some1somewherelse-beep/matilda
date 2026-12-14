import { useRef, useState } from 'react';
import { sentenceStartBefore, tokenize } from '../lib/rsvp';

export function Rail({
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
  const total = tk.tokens.length;
  const at = (clientX: number) => {
    const box = ref.current!.getBoundingClientRect();
    const f = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    return { x: f * box.width, i: Math.round(f * (total - 1)) };
  };
  const hoverChapter = hover ? (tk.tokens[hover.i]?.chapter ?? 0) : 0;
  return (
    <div
      ref={ref}
      className="rail"
      role="slider"
      tabIndex={0}
      aria-label="Position in book"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={`${Math.round(pct)}% through the book`}
      onPointerMove={(e) => e.pointerType === 'mouse' && setHover(at(e.clientX))}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => {
        const { i } = at(e.clientX);
        const s = sentenceStartBefore(tk.tokens, i);
        onSeek(s);
      }}
      onKeyDown={(e) => {
        if (e.key === 'PageDown') onSeek(Math.min(total - 1, index + Math.round(total / 50)));
        if (e.key === 'PageUp') onSeek(Math.max(0, index - Math.round(total / 50)));
      }}
    >
      <div className="rail__fill" style={{ width: `${pct}%` }} />
      {tk.chapterStart.slice(1).map((s, c) => (
        <span key={c} className="rail__mark" style={{ left: `${(s / total) * 100}%` }} />
      ))}
      {hover && (
        <span className="rail__tip" style={{ left: hover.x }}>
          {titles[hoverChapter]}
        </span>
      )}
    </div>
  );
}

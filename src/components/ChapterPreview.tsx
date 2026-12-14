import { useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import type { Tokenized } from '../lib/rsvp';
import { chapterPreview, type PreviewWord } from '../lib/preview';
import { SHORT_SECTION } from '../hooks/useReader';
import { DefineCard } from './DefineCard';

/** The chapter a preview is for: the next one, passing over title pages and part dividers. */
function previewChapter(tk: Tokenized, ended: number): number | null {
  for (let c = ended + 1; c < tk.chapterStart.length; c++) {
    const end = tk.chapterStart[c + 1] ?? tk.tokens.length;
    if (end - tk.chapterStart[c] >= SHORT_SECTION) return c;
  }
  return null;
}

/** The sentence with the word picked out. */
function Sentence({ text, word }: { text: string; word: string }) {
  const m = new RegExp(`(^|[^\\p{L}])(${word})(?![\\p{L}])`, 'iu').exec(text);
  if (!m) return <>{text}</>;
  const at = m.index + m[1].length;
  return (
    <>
      {text.slice(0, at)}
      <em>{text.slice(at, at + m[2].length)}</em>
      {text.slice(at + m[2].length)}
    </>
  );
}

/**
 * "Before you start Book 4": names you'll meet and words rare in this book, folded on the
 * chapter-end card. Opens by itself when the reader asked for previews, except on phones,
 * where it stays folded so Continue stays in view.
 */
export function ChapterPreview({ tk, book, settings, ended }: { tk: Tokenized; book: StoredBook; settings: Settings; ended: number }) {
  const [open, setOpen] = useState(() => settings.chapterPreview && !window.matchMedia?.('(max-width: 600px)').matches);
  const [lookup, setLookup] = useState<PreviewWord | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const closeLookup = () => {
    const word = lookup?.word;
    setLookup(null);
    if (word) list.current?.querySelector<HTMLButtonElement>(`button[data-word="${CSS.escape(word)}"]`)?.focus();
  };
  // Escape closes the definition only (not the card or the reader beneath), and focus goes back to its word.
  useEffect(() => {
    if (!lookup) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      closeLookup();
    };
    // Capture, so it runs before the reader's own Escape.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [lookup]); // eslint-disable-line react-hooks/exhaustive-deps
  const chapter = useMemo(() => previewChapter(tk, ended), [tk, ended]);
  const { names, words } = useMemo(
    () => (chapter === null ? { names: [], words: [] } : chapterPreview(tk, chapter, book.chapters[chapter]?.title)),
    [tk, chapter, book],
  );
  if (chapter === null || (!names.length && !words.length)) return null;
  const title = book.chapters[chapter]?.title ?? 'the next chapter';
  const count = [names.length && `${names.length} name${names.length === 1 ? '' : 's'}`, words.length && `${words.length} word${words.length === 1 ? '' : 's'}`]
    .filter(Boolean)
    .join(', ');
  return (
    <details className="preview" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span>Before you start {title}</span>
        <span className="preview__count">{count}</span>
      </summary>
      {names.length > 0 && (
        <>
          <h3 className="preview__sub">Names you’ll meet</h3>
          <ul className="preview__names">
            {names.map((n) => (
              <li key={n.name} className="preview__name">
                {n.name}
                {n.isNew && <span className="preview__new">new</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {words.length > 0 && (
        <>
          <h3 className="preview__sub">Words rare in this book</h3>
          <ul className="preview__words" ref={list}>
            {words.map((w) => (
              <li key={w.word}>
                <button
                  className="link preview__word"
                  aria-expanded={lookup?.word === w.word}
                  aria-label={`Define “${w.word}”`}
                  data-word={w.word}
                  onClick={() => setLookup((l) => (l?.word === w.word ? null : w))}
                >
                  {w.word}
                </button>
                <span className="preview__sentence">
                  <Sentence text={w.sentence} word={w.word} />
                </span>
                {lookup?.word === w.word && (
                  <DefineCard word={w.word} sentence={w.sentence} at={w.at} tk={tk} book={book} settings={settings} onClose={closeLookup} />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  );
}

import { useState } from 'react';
import type { LensReading } from '../lib/ai';
import { matchQuote } from '../lib/locate';
import type { Tokenized } from '../lib/rsvp';
import { addQuote, uid } from '../lib/storage';
import type { StoredBook } from '../lib/types';

export const LENSES = ['Feminist', 'Marxist', 'Postcolonial', 'Psychoanalytic', 'Ecocritical', 'Queer', 'New historicist'];

/** Choose a critical lens for the close reading tool, or describe your own. */
export function LensPicker({ lens, onChange }: { lens: string; onChange: (l: string) => void }) {
  const preset = !lens || LENSES.includes(lens);
  const [own, setOwn] = useState(preset ? '' : lens);
  const [writing, setWriting] = useState(!preset);
  return (
    <div className="lens__pick">
      <label className="stack">
        <span>Read it through a critical lens</span>
        <select
          className="field"
          value={writing ? '__own' : lens}
          onChange={(e) => {
            const v = e.target.value;
            setWriting(v === '__own');
            if (v !== '__own') onChange(v);
            else if (own.trim()) onChange(own.trim());
          }}
        >
          <option value="">None: close reading notes</option>
          {LENSES.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
          <option value="__own">Your own words…</option>
        </select>
      </label>
      {writing && (
        <form
          className="row lens__own"
          onSubmit={(e) => {
            e.preventDefault();
            if (own.trim()) onChange(own.trim());
          }}
        >
          <input
            className="field"
            value={own}
            onChange={(e) => setOwn(e.target.value)}
            placeholder="For example: disability studies, the gothic"
            aria-label="Your own lens"
          />
          <button className="btn" type="submit" disabled={!own.trim() || own.trim() === lens}>
            Use this lens
          </button>
        </form>
      )}
    </div>
  );
}

/** A lens reading: observations checked word for word against the chapter, each one savable to the notebook. */
export function LensView({
  data,
  lens,
  book,
  tk,
  chapter,
  active,
  onActive,
  onSaved,
}: {
  data: LensReading;
  lens: string;
  book: StoredBook;
  tk: Tokenized;
  chapter: number;
  active: string | null;
  onActive: (q: string | null) => void;
  onSaved: () => void;
}) {
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const from = tk.chapterStart[chapter];
  const to = tk.chapterStart[chapter + 1] ?? tk.tokens.length;
  return (
    <div className="lens">
      <p className="study__lede">{data.reading}</p>
      <h4>Observations</h4>
      <dl className="notes">
        {data.observations.map((o, i) => {
          const m = matchQuote(tk, o.quote, from, to);
          return (
            <div key={i} className={active === o.quote ? 'is-active' : ''} onMouseEnter={() => onActive(o.quote)} onMouseLeave={() => onActive(null)}>
              <dt>
                <q>{m ? m.text : o.quote}</q>
              </dt>
              <dd>
                {o.comment}
                {m ? (
                  <button
                    className="link lens__save"
                    disabled={saved.has(i)}
                    onClick={async () => {
                      await addQuote({
                        id: uid(),
                        bookId: book.id,
                        bookTitle: book.title,
                        author: book.author,
                        chapterTitle: book.chapters[chapter].title,
                        text: m.text,
                        createdAt: Date.now(),
                        page: tk.tokens[m.start].page,
                        at: m.start,
                        note: o.comment,
                        tags: [lens.toLowerCase()],
                      });
                      setSaved((s) => new Set(s).add(i));
                      onSaved();
                    }}
                  >
                    {saved.has(i) ? 'Saved to notebook' : 'Save to notebook'}
                  </button>
                ) : (
                  <em className="seminar__check"> Not found word for word in this chapter, so check it before quoting.</em>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <h4>A counter-reading</h4>
      <p>{data.counter}</p>
      {data.terms.length > 0 && (
        <>
          <h4>Terms used</h4>
          <dl className="notes lens__terms">
            {data.terms.map((t, i) => (
              <div key={i}>
                <dt>{t.term}</dt>
                <dd>{t.meaning}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

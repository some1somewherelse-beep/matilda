import { useAiWork } from '../hooks/useAiWork';
import { define, headword, type Definition } from '../lib/define';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import { aiKeys, hasAi } from '../lib/settings';
import type { Tokenized } from '../lib/rsvp';
import type { Tracker } from '../lib/ai';
import { getAi } from '../lib/storage';
import { earlierMentions, isName, nameCore, neverLowerCase, placeLabel, trackerNotes } from '../lib/mentions';
import { termAt, termsOf } from '../lib/terms';
import { useKeepWord } from './MyWords';
import { personAt } from '../lib/people';

/** A dictionary entry for one word picked on the paused page, with what the book itself says about it. */
export function DefineCard({
  word,
  sentence,
  book,
  settings,
  onClose,
  tk,
  at,
  onGo,
  onTrace,
  onProfile,
}: {
  word: string;
  sentence: string;
  book: StoredBook;
  settings: Settings;
  onClose: () => void;
  /** The book and the token looked up, for names, terms and tracing. */
  tk?: Tokenized;
  at?: number;
  /** Jump to another place in the book (remembering this one). */
  onGo?: (index: number) => void;
  /** Open search with this word filled in. */
  onTrace?: (word: string) => void;
  /** Open this name's character profile. */
  onProfile?: (name: string) => void;
}) {
  const [st, setSt] = useState<{ def?: Definition | null; error?: string; of?: string }>({});
  const [ctx, setCtx] = useState<{
    busy?: boolean;
    text?: string;
    error?: string;
  }>({});
  const work = useAiWork(settings.aiProvider);
  const w = headword(word);

  // What the document itself knows: a defined term or acronym, or a name with earlier mentions.
  const known = useMemo(() => {
    if (!tk || at === undefined) return {};
    const term = termAt(termsOf(tk), tk, at);
    if (term) return { term };
    if (!isName(tk, word)) return {};
    return { name: nameCore(word), mentions: earlierMentions(tk, word, at), rare: neverLowerCase(tk, word) };
  }, [tk, at, word]);
  const { term, name, mentions, rare } = known as {
    term?: ReturnType<typeof termAt>;
    name?: string;
    mentions?: ReturnType<typeof earlierMentions>;
    rare?: boolean;
  };
  // A name never written in lower case won't be in an everyday dictionary; acronyms neither.
  const skipDictionary = (!!name && rare) || term?.kind === 'acronym' || !!term?.term.includes(' ');

  // An "Explain it in this sentence" answer belongs to one word in one sentence: a late answer for another is dropped.
  const req = useRef<AbortController | null>(null);
  useEffect(() => {
    req.current?.abort();
    setCtx({});
  }, [word, sentence]);
  useEffect(() => () => req.current?.abort(), []);
  const explain = async () => {
    req.current?.abort();
    const ac = new AbortController();
    req.current = ac;
    setCtx({ busy: true });
    try {
      const { explainWord } = await import('../lib/ai');
      const text = await explainWord(aiKeys(settings), book, name ?? w, sentence, ac.signal);
      if (!ac.signal.aborted) setCtx({ text });
    } catch (e) {
      if (!ac.signal.aborted && (e as Error).name !== 'AbortError') setCtx({ error: (e as Error).message });
    }
  };

  // Tracker notes on this person, from the chapters read so far.
  const [notes, setNotes] = useState<ReturnType<typeof trackerNotes>>([]);
  const upTo = tk && at !== undefined ? (tk.tokens[at]?.chapter ?? 0) : 0;
  useEffect(() => {
    setNotes([]);
    if (!name) return;
    let live = true;
    void Promise.all(book.chapters.slice(0, upTo + 1).map((_, i) => getAi<Tracker>('tracker', book.id, i))).then(
      (all) => live && setNotes(trackerNotes(all, name, upTo)),
    );
    return () => {
      live = false;
    };
  }, [book, name, upTo]);

  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({
      block: 'nearest',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [st]);
  useEffect(() => {
    const ac = new AbortController();
    setSt({});
    if (skipDictionary) {
      setSt({ def: null, of: word });
      return;
    }
    define(word, ac.signal).then(
      (def) => setSt({ def, of: word }),
      (e: Error) =>
        e.name !== 'AbortError' &&
        setSt({
          of: word,
          error: navigator.onLine ? e.message : 'You’re offline, so the dictionary can’t be reached.',
        }),
    );
    return () => ac.abort();
  }, [word, skipDictionary]);

  // Kept in My words once the dictionary has answered (names and the document's own terms aren't).
  const kept = useKeepWord(!!settings.keepWords && !name && !term && st.of === word && (st.def !== undefined || !!st.error), {
    word,
    sentence,
    at,
    book,
    def: st.def,
    explained: ctx.text,
  });

  const here = at ?? -1;
  // The book's own answer comes first; the dictionary's "no entry" note is left out when there is one.
  const ownAnswer = !!term || !!name;
  return (
    <aside className="define" aria-live="polite" ref={box}>
      <header className="define__head">
        <h2>
          {term ? term.term : name ? name : (st.def?.word ?? w)} {!term && !name && st.def?.phonetic && <span className="define__ph">{st.def.phonetic}</span>}
        </h2>
        <button className="btn btn--ghost btn--sm" aria-label="Close the definition" onClick={onClose}>
          ×
        </button>
      </header>

      {term && tk && (
        <div className="define__own">
          <p className="define__term">
            <em>In this document:</em> {term.long}
          </p>
          <p className="hint">
            {placeLabel(book, tk, term.index)}
            {onGo && !(tk.tokens[term.index]?.para === tk.tokens[here]?.para && Math.abs(term.index - here) < 40) && (
              <>
                {' · '}
                <button className="link" onClick={() => onGo(term.index)}>
                  Go to the definition
                </button>
              </>
            )}
          </p>
        </div>
      )}

      {name && mentions && tk && (
        <div className="define__own">
          <h3 className="define__sub">Earlier in the book</h3>
          {mentions.picks.length === 0 ? (
            <p className="hint">This is the first time {name} is mentioned.</p>
          ) : (
            <>
              {mentions.total > 3 && <p className="hint">Mentioned {mentions.total} times before here: the first and the two most recent.</p>}
              <ol className="mentions">
                {mentions.picks.map((m) => (
                  <li key={m.index}>
                    <span className="mentions__where">{placeLabel(book, tk, m.index)}</span>
                    <span className="mentions__text">
                      {m.sentence
                        .split(new RegExp(`(?<![\\p{L}])(${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?![\\p{L}])`, 'u'))
                        .map((part, k) => (k % 2 ? <strong key={k}>{part}</strong> : part))}
                    </span>
                    {onGo && (
                      <button className="link" onClick={() => onGo(m.index)} aria-label={`Go there: ${placeLabel(book, tk, m.index)}`}>
                        Go there
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
          {onProfile && (
            <p className="hint">
              <button className="link" onClick={() => onProfile(at !== undefined ? personAt(tk, at) : name)}>
                See {at !== undefined ? personAt(tk, at) : name}’s profile
              </button>
            </p>
          )}
          {notes.slice(0, 2).map((n) => (
            <p className="define__ctx" key={`${n.chapter}-${n.name}`}>
              <em>
                Tracker, {book.chapters[n.chapter]?.title}
                {n.name !== name ? ` (${n.name})` : ''}:
              </em>{' '}
              {n.note}
            </p>
          ))}
        </div>
      )}

      {skipDictionary ? null : st.error ? (
        !ownAnswer && <p className="hint hint--error">{st.error}</p>
      ) : st.def === undefined ? (
        !ownAnswer && <p className="hint">Looking it up…</p>
      ) : st.def === null ? (
        !ownAnswer && <p className="hint">No entry in the everyday dictionary. Names and older words are often missing.</p>
      ) : (
        <>
          {ownAnswer && <h3 className="define__sub">In the dictionary</h3>}
          <ol className="define__senses">
            {st.def.senses.map((x, i) => (
              <li key={i}>
                <em>{x.pos}</em> {x.text}
                {x.example && <span className="define__ex"> “{x.example}”</span>}
              </li>
            ))}
          </ol>
        </>
      )}
      {ctx.text ? (
        <p className="define__ctx">
          <em>In this sentence:</em> {ctx.text}
        </p>
      ) : ctx.error ? (
        <p className="hint hint--error">{ctx.error}</p>
      ) : (
        hasAi(settings) &&
        !term && (
          <p className="hint">
            <button className="link" disabled={ctx.busy} onClick={() => void explain()}>
              {ctx.busy ? (work ?? 'Thinking…') : name ? 'Explain who this is in this sentence' : 'Explain it in this sentence'}
            </button>
          </p>
        )
      )}
      <p className="hint define__more">
        {kept && <span className="define__kept">Kept in My words</span>}
        {onTrace && (
          <button className="link" onClick={() => onTrace(term ? term.term : (name ?? w))}>
            Trace this word
          </button>
        )}
        {!term && !(name && rare) && (
          <a href={`https://en.wiktionary.org/wiki/${encodeURIComponent(w)}`} target="_blank" rel="noreferrer">
            More on Wiktionary, including older senses
          </a>
        )}
      </p>
    </aside>
  );
}

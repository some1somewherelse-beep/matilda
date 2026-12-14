import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, StoredBook } from '../lib/types';
import type { Definition } from '../lib/define';
import { useDialog } from '../hooks/useDialog';
import { useBackLayer } from '../hooks/useBackLayer';
import { getWords, keepLookUp, listBooks, updateWords } from '../lib/storage';
import { download } from '../lib/export';
import {
  NO_WORDS,
  blankWord,
  dayStart,
  defineWord,
  dueWords,
  findWords,
  groupWords,
  markWord,
  removeWord,
  restoreWord,
  reviewWord,
  showWord,
  wordsCsv,
  wordsText,
  type WordEntry,
  type WordList,
} from '../lib/words';

/** The word list, reloaded whenever it changes anywhere (a look-up, a sync, a restore). */
let lastSeen: WordList = NO_WORDS;
export function useWords(): WordList {
  // The last copy seen, so a list opened again doesn't flash empty while it loads.
  const [list, setList] = useState<WordList>(lastSeen);
  useEffect(() => {
    let live = true;
    const load = () => void getWords().then((l) => live && setList((lastSeen = l)));
    load();
    window.addEventListener('matilda:words', load);
    return () => {
      live = false;
      window.removeEventListener('matilda:words', load);
    };
  }, []);
  return list;
}

/** Keep a look-up in My words once `ready`; a later AI explanation fills in a missing definition. True once kept. */
export function useKeepWord(
  ready: boolean,
  l: { word: string; sentence: string; at?: number; book: Pick<StoredBook, 'id' | 'title'>; def?: Definition | null; explained?: string },
): boolean {
  const [id, setId] = useState<string>();
  const done = useRef('');
  const key = `${l.book.id}|${l.at}|${l.word}|${l.sentence}`;
  useEffect(() => {
    if (done.current !== key) setId(undefined);
    if (!ready || done.current === key) return;
    done.current = key;
    const first = l.def?.senses[0];
    void keepLookUp({
      word: l.word,
      definition: first?.text,
      pos: first?.pos,
      sentence: l.sentence,
      bookId: l.book.id,
      bookTitle: l.book.title,
      at: l.at,
    }).then((kept) => done.current === key && setId(kept));
  }, [ready, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (id && l.explained) void updateWords((list) => defineWord(list, id, l.explained!));
  }, [id, l.explained]);
  return !!id;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function dayLabel(t: number): string {
  const d = dayStart(t);
  if (d === dayStart(Date.now())) return 'Today';
  if (d === dayStart(Date.now(), -1)) return 'Yesterday';
  const sameYear = new Date(t).getFullYear() === new Date().getFullYear();
  return new Date(t).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Words and how many are due, for a link that opens My words. */
function countText(list: WordList): string {
  const due = dueWords(list).length;
  return `${plural(list.items.length, 'word')}${due ? `, ${due} due for review` : ''}`;
}

/** A line in the reader's drawer that opens My words. */
export function WordsLink({ onOpen }: { onOpen: () => void }) {
  const list = useWords();
  return (
    <p className="toc__recap">
      <button className="link" onClick={onOpen}>
        My words
      </button>{' '}
      {list.items.length > 0 && <span className="muted small">({countText(list)})</span>}
    </p>
  );
}

/** By the notebook in the library: how many words you've looked up, and a way in. Hidden until there are some. */
export function MyWordsSection({ onOpen }: { onOpen: (bookId: string, at: number) => void }) {
  const list = useWords();
  const [open, setOpen] = useState<null | 'list' | 'review'>(null);
  if (!list.items.length && !open) return null;
  const due = dueWords(list).length;
  return (
    <section className="words-shelf" aria-label="My words">
      <div className="words-shelf__head">
        <h2>My words</h2>
        <p className="muted small">Words you’ve looked up, with the sentence each was in. {countText(list)}.</p>
      </div>
      <div className="row words-shelf__actions">
        <button className="btn" onClick={() => setOpen('list')}>
          Open My words
        </button>
        {due > 0 && (
          <button className="btn btn--primary" onClick={() => setOpen('review')}>
            Review {plural(due, 'word')}
          </button>
        )}
      </div>
      {open && (
        <MyWords
          review={open === 'review'}
          onClose={() => setOpen(null)}
          onOpen={(id, at) => {
            setOpen(null);
            onOpen(id, at);
          }}
        />
      )}
    </section>
  );
}

const BY = 'matilda:words-by';
const PAGE = 200;

/** My words: every word looked up, grouped by book or date, with search, export and a review session. */
export function MyWords({
  current,
  review: startReview,
  onOpen,
  onClose,
}: {
  /** The book open in the reader, listed first. */
  current?: string;
  /** Start with a review session. */
  review?: boolean;
  onOpen: (bookId: string, at: number) => void;
  onClose: () => void;
}) {
  const list = useWords();
  const [books, setBooks] = useState<BookMeta[]>([]);
  useEffect(() => void listBooks().then(setBooks), []);
  const [by, setBy] = useState<'book' | 'date'>(() => (localStorage.getItem(BY) === 'date' ? 'date' : 'book'));
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [gone, setGone] = useState<WordEntry | null>(null);
  const [said, setSaid] = useState('');
  const [reviewing, setReviewing] = useState(!!startReview);
  const card = useRef<HTMLDivElement>(null);
  // On a touch screen the keyboard stays down until the reader chooses to search.
  const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  useDialog(card, true, startReview ? '.review__show' : coarse ? '.words__close' : 'input[type=search]');
  useBackLayer('words', onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  useEffect(() => {
    try {
      localStorage.setItem(BY, by);
    } catch {
      /* private browsing */
    }
  }, [by]);

  const titleOf = useMemo(() => {
    const titles = new Map(books.map((b) => [b.id, b.title]));
    return (e: WordEntry) => (e.bookId && titles.get(e.bookId)) || e.bookTitle || (e.bookId ? 'A book kept on another device' : 'No book');
  }, [books]);
  const canOpen = (e: WordEntry) => !!e.bookId && e.at !== undefined && books.some((b) => b.id === e.bookId);
  const shown = useMemo(() => findWords(list.items, q, titleOf), [list, q, titleOf]);
  const groups = useMemo(() => groupWords(shown.slice(0, limit), by, titleOf, dayLabel, current), [shown, limit, by, titleOf, current]);
  const due = dueWords(list).length;

  /** Put focus on a control once the list has redrawn (it reloads from storage), so the keyboard isn't sent back to the page. */
  const focusSoon = (selector: string) => {
    let tries = 0;
    const go = () => {
      const el = card.current?.querySelector<HTMLElement>(selector);
      if (el) return el.focus();
      if (++tries < 10) window.setTimeout(go, 50);
      else card.current?.querySelector<HTMLElement>('input[type=search], .words__close')?.focus();
    };
    window.setTimeout(go, 30);
  };
  const remove = (e: WordEntry) => {
    setGone(e);
    setSaid(`Removed “${showWord(e.word)}”.`);
    void updateWords((l) => removeWord(l, e.id));
    focusSoon('.words__undo button');
  };
  const undo = () => {
    if (!gone) return;
    const e = gone;
    setGone(null);
    setSaid(`Put “${showWord(e.word)}” back.`);
    void updateWords((l) => restoreWord(l, e));
    focusSoon(`[data-word-remove="${e.id}"]`);
  };
  const undoLine = gone && (
    <p className="small words__undo">
      Removed “{showWord(gone.word)}”.{' '}
      <button className="link" onClick={undo}>
        Undo
      </button>
    </p>
  );
  const fileName = (ext: string) => `My words ${new Date().toISOString().slice(0, 10)}.${ext}`;

  return (
    <div className="modal" onClick={onClose}>
      <div
        ref={card}
        className="modal__card modal__card--wide words"
        role="dialog"
        aria-modal="true"
        aria-labelledby="words-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="words__head">
          <h2 id="words-title">{reviewing ? 'Review my words' : 'My words'}</h2>
          <button className="btn btn--ghost btn--sm words__close" aria-label="Close My words" onClick={onClose}>
            ×
          </button>
        </div>
        {reviewing ? (
          <Review list={list} titleOf={titleOf} onDone={() => setReviewing(false)} />
        ) : !list.items.length ? (
          <>
            {undoLine}
            <p className="muted">No words yet. Look a word up while you read (select it, or press D) and it’s kept here with the sentence it was in.</p>
          </>
        ) : (
          <>
            <div className="words__bar">
              <p className="muted small words__count">
                {countText(list)}
                {due > 0 && (
                  <>
                    {' '}
                    <button className="btn btn--primary btn--sm review__start" onClick={() => setReviewing(true)}>
                      Review {plural(due, 'word')}
                    </button>
                  </>
                )}
              </p>
              <div className="seg words__by" role="group" aria-label="Group words">
                <button aria-pressed={by === 'book'} className={by === 'book' ? 'is-on' : ''} onClick={() => setBy('book')}>
                  By book
                </button>
                <button aria-pressed={by === 'date'} className={by === 'date' ? 'is-on' : ''} onClick={() => setBy('date')}>
                  By date
                </button>
              </div>
            </div>
            <input
              type="search"
              className="field words__find"
              placeholder="Find a word, meaning or sentence"
              aria-label="Find in My words"
              value={q}
              onChange={(e) => (setQ(e.target.value), setLimit(PAGE))}
            />
            <p className="sr-only" role="status" aria-live="polite">
              {said}
            </p>
            {undoLine}
            {!shown.length && <p className="muted">No words match “{q.trim()}”.</p>}
            <div className="words__list">
              {groups.map((g) => (
                <section key={g.key} className="words__group" aria-label={g.label}>
                  <h3 className="words__group-h">
                    {g.label}
                    {by === 'book' && g.key === current && current ? <span className="muted small"> (this book)</span> : null}
                  </h3>
                  <ul className="words__items">
                    {g.items.map((e) => (
                      <li key={e.id} className="word">
                        <p className="word__head">
                          <strong className="word__w">{showWord(e.word)}</strong>
                          {e.pos && <em className="word__pos"> {e.pos}</em>}
                          {e.definition ? <span className="word__def"> {e.definition}</span> : <span className="muted small"> No definition saved.</span>}
                        </p>
                        {e.sentences[0] && (
                          <p className="word__s">“{markWord(e.sentences[0], e.word).map((part, k) => (k % 2 ? <b key={k}>{part}</b> : part))}”</p>
                        )}
                        <p className="word__meta small">
                          <span className="muted">
                            {by === 'date' ? titleOf(e) : dayLabel(e.seenAt)}
                            {e.sentences.length > 1 ? ` · looked up ${e.sentences.length} times` : ''}
                          </span>
                          {canOpen(e) && (
                            <button className="link" onClick={() => onOpen(e.bookId!, e.at!)} aria-label={`Open “${showWord(e.word)}” in the book`}>
                              Open in the book
                            </button>
                          )}
                          <button className="link" onClick={() => remove(e)} aria-label={`Remove “${showWord(e.word)}”`} data-word-remove={e.id}>
                            Remove
                          </button>
                        </p>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            {shown.length > limit && (
              <button className="link" onClick={() => setLimit((n) => n + PAGE)}>
                Show {Math.min(PAGE, shown.length - limit)} more
              </button>
            )}
            {shown.length > 0 && (
              <p className="row words__export small">
                <button className="link" onClick={() => download(new Blob([wordsCsv(shown, titleOf)], { type: 'text/csv' }), fileName('csv'))}>
                  Download for Anki (CSV)
                </button>
                <button className="link" onClick={() => download(new Blob([wordsText(shown, titleOf)], { type: 'text/plain' }), fileName('txt'))}>
                  Download as text
                </button>
                {q.trim() && <span className="muted">The {plural(shown.length, 'word')} shown.</span>}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const SESSION = 20;

/** A short flashcard session: the word on the front; its meaning and the sentence, word blanked, on the back. */
function Review({ list, titleOf, onDone }: { list: WordList; titleOf: (e: WordEntry) => string; onDone: () => void }) {
  // The cards for this session are chosen once, so answering one doesn't reshuffle the rest.
  const [cards] = useState(() => dueWords(list).slice(0, SESSION));
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [knew, setKnew] = useState(0);
  const showBtn = useRef<HTMLButtonElement>(null);
  const knewBtn = useRef<HTMLButtonElement>(null);
  const doneBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    (shown ? knewBtn : i < cards.length ? showBtn : doneBtn).current?.focus({ preventScroll: true });
  }, [shown, i, cards.length]);
  const card = cards[i];
  const answer = (yes: boolean) => {
    void updateWords((l) => reviewWord(l, card.id, yes));
    if (yes) setKnew((n) => n + 1);
    setShown(false);
    setI((n) => n + 1);
  };
  if (!cards.length || !card)
    return (
      <div className="review review--done">
        {cards.length ? (
          <p>
            Done. You knew {knew} of {plural(cards.length, 'word')}.{knew < cards.length ? ' The ones you didn’t know yet come back tomorrow.' : ''}
          </p>
        ) : (
          <p>Nothing is due for review. Words come back after a day, then three, seven, 14 and 30 days as you get them right.</p>
        )}
        <button ref={doneBtn} className="btn" onClick={onDone}>
          Back to My words
        </button>
      </div>
    );
  const sentence = card.sentences[0];
  return (
    <div className="review">
      <p className="muted small" aria-live="polite">
        Word {i + 1} of {cards.length}
      </p>
      <div className={`review__card ${shown ? 'is-shown' : ''}`}>
        <p className="review__word" lang="en">
          {showWord(card.word)}
        </p>
        {shown ? (
          <div className="review__back" aria-live="polite">
            <p className="review__def">
              {card.pos && <em>{card.pos} </em>}
              {card.definition ?? <span className="muted">No definition saved. How would you say it in your own words?</span>}
            </p>
            {sentence && <p className="review__s">“{blankWord(sentence, card.word)}”</p>}
            <p className="muted small">{titleOf(card)}</p>
          </div>
        ) : (
          <p className="muted small">Do you know what it means? Say it to yourself, then check.</p>
        )}
      </div>
      {shown ? (
        <div className="row review__answer">
          <button ref={knewBtn} className="btn btn--primary" onClick={() => answer(true)}>
            Knew it
          </button>
          <button className="btn" onClick={() => answer(false)}>
            Not yet
          </button>
        </div>
      ) : (
        <div className="row review__answer">
          <button ref={showBtn} className="btn btn--primary review__show" onClick={() => setShown(true)}>
            Show the answer
          </button>
          <button className="link" onClick={onDone}>
            Stop reviewing
          </button>
        </div>
      )}
    </div>
  );
}

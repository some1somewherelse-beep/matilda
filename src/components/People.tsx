import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Quote, Settings, StoredBook } from '../lib/types';
import type { Tokenized } from '../lib/rsvp';
import type { Speakers } from '../lib/drama';
import { aiKeys, hasAi } from '../lib/settings';
import { openAiSettings } from '../lib/openAi';
import { cloudRefusal } from '../lib/onDevice';
import { useAiWork } from '../hooks/useAiWork';
import { getPeople, listQuotes, savePeople } from '../lib/storage';
import { placeLabel, sentenceAround } from '../lib/mentions';
import {
  NO_PEOPLE,
  bookNames,
  mentionsOfPerson,
  perChapter,
  personKey,
  quoteMentions,
  setPersonAi,
  setPersonNote,
  speakerId,
  speechStats,
  stripSummary,
  together,
  type People,
  type PersonAi,
  type PointKind,
} from '../lib/people';
import { wholePeople } from '../lib/spoilers';

// "Use the whole book", per book, kept while the app is open.
const wholeBook = wholePeople;
// The last profile request each open book has answered.
const handled = new WeakMap<Tokenized, number>();

const n = (x: number) => x.toLocaleString('en-GB');
const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`;

interface Common {
  book: StoredBook;
  tk: Tokenized;
  speakers?: Speakers | null;
  /** The reader's place, as a token index. */
  place: number;
  settings: Settings;
  onJumpTo: (index: number) => void;
}

/**
 * The People and themes tab: the people named most often, and each one's profile. `children` gets
 * a way to open a profile, for the other lists in the tab (who speaks, the AI tracker).
 */
export function PeopleTab({
  request,
  children,
  ...c
}: Common & {
  /** Open this person's profile (from "Who’s that"); `n` changes with each request. */
  request?: { n: number; q?: string };
  children?: (open: (name: string) => void) => ReactNode;
}) {
  const [stack, setStack] = useState<string[]>([]);
  const [whole, setWholeState] = useState(() => wholeBook.has(c.book.id));
  const setWhole = (on: boolean) => {
    if (on) wholeBook.add(c.book.id);
    else wholeBook.delete(c.book.id);
    setWholeState(on);
  };
  const [people, setPeople] = useState<People>(NO_PEOPLE);
  const ref = useRef(people);
  useEffect(() => {
    let live = true;
    void getPeople(c.book.id).then((p) => {
      if (!live) return;
      ref.current = p;
      setPeople(p);
    });
    return () => {
      live = false;
    };
  }, [c.book.id]);
  const change = (next: People) => {
    ref.current = next;
    setPeople(next);
    return savePeople(c.book.id, next);
  };

  const open = (name: string) => setStack((s) => (s[s.length - 1] === name ? s : [...s, name]));
  useEffect(() => {
    if (!request?.q || handled.get(c.tk) === request.n) return;
    handled.set(c.tk, request.n);
    setStack([request.q]);
  }, [request]); // eslint-disable-line react-hooks/exhaustive-deps

  const name = stack[stack.length - 1];
  if (name)
    return (
      <PersonProfile
        key={name}
        {...c}
        name={name}
        back={stack.length > 1 ? stack[stack.length - 2] : undefined}
        onBack={() => setStack((s) => s.slice(0, -1))}
        onOpen={open}
        whole={whole}
        setWhole={setWhole}
        people={people}
        peopleRef={ref}
        onChange={change}
      />
    );
  return (
    <>
      <PeopleList {...c} whole={whole} people={people} onOpen={open} />
      {children?.(open)}
    </>
  );
}

/** The people named most often, up to the reader's place; choose one for their profile. */
function PeopleList({ tk, place, whole, people, onOpen }: Common & { whole: boolean; people: People; onOpen: (name: string) => void }) {
  const limit = whole ? tk.tokens.length : place + 1;
  // Worked out the first time the tab opens, then kept for the book.
  const names = useMemo(() => bookNames(tk, limit, 40), [tk, limit]);
  const [more, setMore] = useState(false);
  const [typed, setTyped] = useState('');
  const h = useId();
  const shown = more ? names : names.slice(0, 10);
  const listed = new Set(names.map((x) => personKey(x.name)));
  const yours = Object.values(people.people).filter((x) => !listed.has(personKey(x.name)));
  return (
    <section className="people" aria-labelledby={h}>
      <h3 id={h}>People and places</h3>
      <p className="hint">
        {names.length
          ? `The names that come up most often${whole ? ' in the whole book' : ' up to your place'}. Choose a character for their profile: where they appear, who they’re with, your notes and quotes.`
          : 'No names come up often enough yet. Type a name below to open a profile.'}
      </p>
      {shown.length > 0 && (
        <ul className="people__list">
          {shown.map((x) => (
            <li key={x.name}>
              <button className="people__who" onClick={() => onOpen(x.name)}>
                <span className="people__name">{x.name}</span>
                <span className="people__count">
                  {plural(x.count, 'mention', 'mentions')}
                  {people.people[personKey(x.name)]?.note ? ' · your notes' : people.people[personKey(x.name)]?.ai ? ' · profile kept' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {names.length > 10 && (
        <button className="link people__more" onClick={() => setMore((m) => !m)} aria-expanded={more}>
          {more ? 'Show fewer' : `Show ${names.length - 10} more`}
        </button>
      )}
      {yours.length > 0 && (
        <p className="people__yours">
          <span className="muted">You’ve also kept notes or a profile for </span>
          {yours.map((x, i) => (
            <span key={x.name}>
              {i > 0 && ', '}
              <button className="link" onClick={() => onOpen(x.name)}>
                {x.name}
              </button>
            </span>
          ))}
          .
        </p>
      )}
      <form
        className="people__find"
        onSubmit={(e) => {
          e.preventDefault();
          const t = typed.replace(/\s+/g, ' ').trim();
          if (t) onOpen(t);
        }}
      >
        <label htmlFor={`${h}-find`}>Someone else</label>
        <div className="row">
          <input
            id={`${h}-find`}
            className="field"
            value={typed}
            maxLength={60}
            placeholder="A name, as the book writes it"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
          />
          <button className="btn" type="submit" disabled={!typed.trim()}>
            Open profile
          </button>
        </div>
      </form>
    </section>
  );
}

const KIND_HEAD: Record<PointKind, string> = { role: 'Role', trait: 'Traits', change: 'How they change' };

function PersonProfile({
  book,
  tk,
  speakers,
  place,
  settings,
  onJumpTo,
  name,
  back,
  onBack,
  onOpen,
  whole,
  setWhole,
  people,
  peopleRef,
  onChange,
}: Common & {
  name: string;
  back?: string;
  onBack: () => void;
  onOpen: (name: string) => void;
  whole: boolean;
  setWhole: (on: boolean) => void;
  people: People;
  peopleRef: { current: People };
  onChange: (p: People) => Promise<void>;
}) {
  const h = useId();
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
    head.current?.closest('.drawer__scroll')?.scrollTo?.({ top: 0 });
  }, []);
  const limit = whole ? tk.tokens.length : Math.min(tk.tokens.length, place + 1);
  const here = tk.tokens[Math.min(place, tk.tokens.length - 1)]?.chapter ?? 0;
  const titles = book.chapters.map((c) => c.title);

  // Everything from the text: mentions, the play's speeches, who they appear with.
  const sp = speakers ?? null;
  const who = speakerId(sp, name);
  const facts = useMemo(() => {
    const all = mentionsOfPerson(tk, name, sp?.label);
    const mentions = all.filter((i) => i < limit);
    const speech = sp && who >= 0 ? speechStats(tk, sp, who, limit) : null;
    const counts = perChapter(tk, mentions, limit);
    return { all, mentions, speech, counts, with: together(tk, all, limit, speech?.paras ?? []) };
  }, [tk, name, sp, who, limit]);
  const { mentions, speech } = facts;
  const first = [mentions[0], speech && speech.first >= 0 ? speech.first : undefined].filter((x): x is number => x !== undefined).sort((a, b) => a - b)[0];
  const shownChapters = whole ? titles.length : here + 1;

  // The reader's notebook quotes that mention them.
  const [quotes, setQuotes] = useState<Quote[]>([]);
  useEffect(() => {
    let live = true;
    void listQuotes().then((qs) => live && setQuotes(qs.filter((q) => q.bookId === book.id && quoteMentions(`${q.text} ${q.note ?? ''}`, name))));
    return () => {
      live = false;
    };
  }, [book.id, name]);

  const rec = people.people[personKey(name)];

  return (
    <article className="person" aria-labelledby={h}>
      <p className="person__back">
        <button className="link" onClick={onBack}>
          ← {back ? `Back to ${back}` : 'Back to people and themes'}
        </button>
      </p>
      <h3 id={h} ref={head} tabIndex={-1} className="person__name">
        {name}
      </h3>
      <label className="check person__whole">
        <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} /> Use the whole book
      </label>
      <p className="hint">
        {whole ? 'Using the whole book, so this may give away what happens later.' : 'Only the text up to your place is used, so nothing is spoiled.'}
      </p>

      <dl className="person__facts">
        <div>
          <dt>{speech && speech.first === first ? 'First speaks' : 'First appears'}</dt>
          <dd>
            {first === undefined ? (
              <span className="muted">{whole ? 'Not found in the book. Check the spelling, with capitals.' : 'Not mentioned up to your place.'}</span>
            ) : (
              <>
                <span className="person__where">{placeLabel(book, tk, first)}</span> <q className="person__line">{sentenceAround(tk, first, 30)}</q>{' '}
                <button className="link" onClick={() => onJumpTo(first)} aria-label={`Go to where ${name} first appears`}>
                  Go there
                </button>
              </>
            )}
          </dd>
        </div>
        {speech && (
          <div>
            <dt>Speaks</dt>
            <dd>
              {plural(speech.speeches, 'speech', 'speeches')}, {plural(speech.words, 'word', 'words')}
            </dd>
          </div>
        )}
        <div>
          <dt>{speech ? 'Named by others' : 'Mentioned'}</dt>
          <dd>{plural(mentions.length, 'time', 'times')}</dd>
        </div>
      </dl>

      {speech
        ? speech.speeches > 0 && (
            <Strip
              counts={speech.byChapter.slice(0, shownChapters).map((x) => x.words)}
              titles={titles}
              here={here}
              unit={['word spoken', 'words spoken']}
              heading="Words spoken in each scene"
              extra={(i) => plural(speech.byChapter[i].speeches, 'speech', 'speeches')}
              part={['scene', 'scenes']}
            />
          )
        : mentions.length > 0 && (
            <Strip
              counts={facts.counts.slice(0, shownChapters)}
              titles={titles}
              here={here}
              unit={['mention', 'mentions']}
              heading="Mentions in each chapter"
            />
          )}

      {facts.with.length > 0 && (
        <section className="person__sec">
          <h4>Often together with</h4>
          <p className="hint">Named in the same paragraphs.</p>
          <ul className="person__with">
            {facts.with.map((x) => (
              <li key={x.name}>
                <button
                  className="link"
                  onClick={() => onOpen(x.name)}
                  aria-label={`${x.name}, together in ${plural(x.count, 'paragraph', 'paragraphs')}. Open profile`}
                >
                  {x.name}
                </button>{' '}
                <span className="muted">{n(x.count)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Notes name={name} initial={rec?.note ?? ''} peopleRef={peopleRef} onChange={onChange} />

      {quotes.length > 0 && (
        <section className="person__sec">
          <h4>From your notebook</h4>
          <ul className="person__quotes">
            {quotes.map((q) => (
              <li key={q.id}>
                <q>{q.text}</q>
                <span className="person__cite">
                  {q.chapterTitle}
                  {q.page ? `, p. ${q.page}` : ''}
                  {q.at !== undefined && (
                    <>
                      {' · '}
                      <button className="link" onClick={() => onJumpTo(q.at!)}>
                        Read in context
                      </button>
                    </>
                  )}
                </span>
                {q.note && <span className="person__qnote">{q.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <AiProfile
        book={book}
        tk={tk}
        settings={settings}
        name={name}
        at={speech ? [...facts.all, ...(sp?.speeches.filter((s) => s.who === who).map((s) => s.start) ?? [])] : facts.all}
        limit={limit}
        whole={whole}
        stored={rec?.ai}
        onJumpTo={onJumpTo}
        onSave={(ai) => onChange(setPersonAi(peopleRef.current, name, ai))}
      />
    </article>
  );
}

/** A thin bar for each chapter (or scene), with the same numbers in words and as a table. */
function Strip({
  counts,
  titles,
  here,
  unit,
  heading,
  extra,
  part,
}: {
  /** What each bar stands for: chapters, or scenes in a play. */
  part?: [string, string];
  counts: number[];
  titles: string[];
  here: number;
  unit: [string, string];
  heading: string;
  extra?: (i: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  // A fixed width, shared out between the bars: thin bars for a long book, never fat ones for a short one.
  const W = 280;
  const H = 40;
  const col = W / Math.max(1, counts.length);
  const bw = Math.max(0.6, Math.min(col * 0.6, 10));
  const max = Math.max(1, ...counts);
  const summary = stripSummary(counts, titles, unit, part);
  const on = hover;
  return (
    <figure className="person__strip">
      <h4>{heading}</h4>
      <svg viewBox={`0 0 ${W} ${H + 7}`} role="img" aria-label={summary} onPointerLeave={() => setHover(null)}>
        <line x1="0" x2={W} y1={H + 0.5} y2={H + 0.5} className="person__base" />
        {counts.map((v, i) => {
          const bh = v ? Math.max(2, (v / max) * (H - 2)) : 0;
          const cx = i * col + col / 2;
          return (
            <g key={i} onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)}>
              <rect x={i * col} y="0" width={col} height={H + 7} fill="transparent" />
              {bh > 0 ? (
                <rect
                  className={`person__bar ${i === here ? 'is-here' : ''} ${i === on ? 'is-on' : ''}`}
                  x={cx - bw / 2}
                  y={H - bh}
                  width={bw}
                  height={bh}
                  rx={Math.min(1, bw / 3)}
                />
              ) : (
                col >= 4 && <circle className="person__none" cx={cx} cy={H - 1.5} r="1.2" />
              )}
              {i === here && <path className="person__here" d={`M${cx},${H + 2} l3,5 h-6 z`} />}
            </g>
          );
        })}
      </svg>
      <figcaption>
        <span aria-hidden="true">
          {on !== null ? (
            <>
              {titles[on]}: <strong>{plural(counts[on], unit[0], unit[1])}</strong>
              {extra && counts[on] > 0 ? ` (${extra(on)})` : ''}
            </>
          ) : (
            <>
              {summary} <span className="muted">The marker shows your {part?.[0] ?? 'chapter'}.</span>
            </>
          )}
        </span>
        <button className="link" onClick={() => setTable((t) => !t)} aria-expanded={table}>
          {table ? 'Hide table' : 'Show as table'}
        </button>
      </figcaption>
      {table && (
        <table className="log__table person__table">
          <caption className="sr-only">{heading}</caption>
          <tbody>
            {counts.map((v, i) =>
              v ? (
                <tr key={i}>
                  <th scope="row">
                    {titles[i]}
                    {i === here ? ' (you’re here)' : ''}
                  </th>
                  <td>
                    {plural(v, unit[0], unit[1])}
                    {extra ? `, ${extra(i)}` : ''}
                  </td>
                </tr>
              ) : null,
            )}
          </tbody>
        </table>
      )}
    </figure>
  );
}

/** The reader's own notes on someone, saved as they type. */
function Notes({
  name,
  initial,
  peopleRef,
  onChange,
}: {
  name: string;
  initial: string;
  peopleRef: { current: People };
  onChange: (p: People) => Promise<void>;
}) {
  const [text, setText] = useState(initial);
  const [state, setState] = useState<'' | 'saving' | 'saved'>('');
  // Notes load after the card opens; take them unless the reader has started typing.
  const typed = useRef(false);
  useEffect(() => {
    if (!typed.current) setText(initial);
  }, [initial]);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<string | null>(null);
  const flush = () => {
    window.clearTimeout(timer.current);
    const v = pending.current;
    if (v === null) return;
    pending.current = null;
    void onChange(setPersonNote(peopleRef.current, name, v)).then(() => setState('saved'));
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => () => flushRef.current(), []);
  const id = useId();
  return (
    <section className="person__sec person__notes">
      <h4 id={`${id}-h`}>Your notes</h4>
      <textarea
        id={id}
        aria-labelledby={`${id}-h`}
        className="field"
        rows={3}
        value={text}
        placeholder="What they want, how they change, what others say about them"
        onChange={(e) => {
          typed.current = true;
          setText(e.target.value);
          setState('saving');
          pending.current = e.target.value;
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => flushRef.current(), 500);
        }}
        onBlur={() => flushRef.current()}
        // Keys typed here are for the note, not the reader (Esc still closes the drawer).
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
      />
      <p className="journal__saved" aria-live="polite">
        {state === 'saved' ? 'Saved' : ''}
      </p>
    </section>
  );
}

type Run = { busy?: boolean; error?: string; msg?: string };

/** "Write a profile": role, traits and how they change, each point tied to the book's own words. */
function AiProfile({
  book,
  tk,
  settings,
  name,
  at,
  limit,
  whole,
  stored,
  onJumpTo,
  onSave,
}: {
  book: StoredBook;
  tk: Tokenized;
  settings: Settings;
  name: string;
  at: number[];
  limit: number;
  whole: boolean;
  stored?: PersonAi;
  onJumpTo: (i: number) => void;
  onSave: (ai: PersonAi | undefined) => Promise<void>;
}) {
  const work = useAiWork(settings.aiProvider);
  const [run, setRun] = useState<Run>({});
  const [reveal, setReveal] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const keys = aiKeys(settings);
  const refused = cloudRefusal(keys.provider, !!book.confidential || undefined);
  // A profile written from further on than the reader's place stays hidden until they ask.
  const ahead = !!stored && !whole && stored.upTo > limit;

  const write = async () => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setRun({ busy: true });
    try {
      const { writeProfile } = await import('../lib/peopleAi');
      const ai = await writeProfile({ keys, book, tk, name, at, limit, whole, signal: ac.signal });
      if (ac.signal.aborted) return;
      await onSave(ai);
      setReveal(false);
      setRun({
        msg: ai.points.length
          ? `Each point is tied to the book’s own words.${
              ai.dropped
                ? ` ${ai.dropped} more ${ai.dropped === 1 ? 'was' : 'were'} left out because ${ai.dropped === 1 ? 'its' : 'their'} words couldn’t be found in the book.`
                : ''
            }`
          : `None of the ${plural(ai.dropped, 'point', 'points')} could be found in the book word for word, so none are shown. Try again, or try another AI in Settings.`,
      });
    } catch (e) {
      const err = e as Error;
      if (err.name === 'AbortError') setRun({ msg: 'Stopped.' });
      else setRun({ error: err.name === 'AiError' ? err.message : `Something went wrong: ${err.message}` });
    } finally {
      if (abort.current === ac) abort.current = null;
    }
  };

  const where = (i: number, page?: string) => {
    const t = tk.tokens[i];
    return `${(book.chapters[t?.chapter ?? 0]?.title ?? '').replace(/[.:;,]+$/, '')}${page ? `, p. ${page}` : ''}`;
  };

  return (
    <section className="person__sec person__ai">
      <h4>Profile</h4>
      {stored &&
        (ahead && !reveal ? (
          <p className="hint">
            Your saved profile was written from {stored.whole ? 'the whole book' : 'further on than your place'}, so it may give away what happens later.{' '}
            <button className="link" onClick={() => setReveal(true)}>
              Show it anyway
            </button>
          </p>
        ) : (
          <>
            <p className="hint">
              Written by AI from the text {stored.whole ? 'of the whole book' : `up to ${where(Math.max(0, stored.upTo - 1))}`}. Check anything you rely on.
            </p>
            {(['role', 'trait', 'change'] as const).map((k) => {
              const pts = stored.points.filter((p) => p.kind === k);
              if (!pts.length) return null;
              return (
                <div key={k} className="person__kind">
                  <h5>{KIND_HEAD[k]}</h5>
                  <ul>
                    {pts.map((p) => (
                      <li key={`${p.at}-${p.text}`}>
                        {p.text}{' '}
                        <span className="person__quote">
                          <q>{p.quote}</q> <span className="muted">({where(p.at, p.page)})</span>{' '}
                          <button className="link" onClick={() => onJumpTo(p.at)} aria-label={`Go to “${p.quote}”`}>
                            Go there
                          </button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {stored.points.length === 0 && <p className="muted">No points could be tied to the book’s words.</p>}
            {stored.dropped > 0 && !run.msg && (
              <p className="hint">
                {plural(stored.dropped, 'point was', 'points were')} left out because {stored.dropped === 1 ? 'its' : 'their'} words couldn’t be found in the
                book.
              </p>
            )}
          </>
        ))}
      {!hasAi(settings) ? (
        <p className="hint">
          <button className="link" onClick={openAiSettings}>
            Add a free AI key in Settings
          </button>{' '}
          to have a profile written from the text.
        </p>
      ) : refused ? (
        <p className="hint">{refused}</p>
      ) : run.busy ? (
        <p className="person__run" role="status">
          <span>Writing the profile{work ? `: ${work}` : '…'}</span>{' '}
          <button className="link" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        </p>
      ) : (
        <p className="person__run">
          <button className="btn" onClick={() => void write()}>
            {stored ? 'Write the profile again' : 'Write a profile'}
          </button>{' '}
          {stored && (
            <button className="link" onClick={() => void onSave(undefined).then(() => setRun({}))}>
              Delete the profile
            </button>
          )}
          {!stored && (
            <span className="hint">
              AI reads the passages that mention {name}
              {whole ? '' : ' up to your place'} and describes their role, traits and how they change, quoting the text.
            </span>
          )}
        </p>
      )}
      {run.error && <p className="hint hint--error">{run.error}</p>}
      {run.msg && (
        <p className="hint" role="status">
          {run.msg}
        </p>
      )}
    </section>
  );
}

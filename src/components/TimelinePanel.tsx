import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Settings, StoredBook } from '../lib/types';
import { sentenceStartBefore, type Tokenized } from '../lib/rsvp';
import { aiKeys, hasAi } from '../lib/settings';
import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { useDialog } from '../hooks/useDialog';
import { useBackLayer } from '../hooks/useBackLayer';
import { download } from '../lib/export';
import { getBookmarks, getJournal, getTimeline, saveTimeline, uid, type Bookmark } from '../lib/storage';
import {
  NO_TIMELINE,
  addEvent,
  byChapter,
  chaptersToBuild,
  editEvent,
  mergeTimeline,
  removeEvent,
  setChapterEvents,
  timelineMarkdown,
  timelineText,
  visibleItems,
  type Timeline,
  type TimelineEvent,
  type TimelineItem,
} from '../lib/timeline';
import { wholeTimeline } from '../lib/spoilers';

const fileBase = (t: string) => t.replace(/[^\w ]+/g, '').trim() || 'Book';
const KIND: Record<TimelineItem['kind'], string> = { mine: 'Yours', ai: '', journal: 'Journal', bookmark: 'Bookmark' };

// Layer and spoiler choices, kept while the app is open.
const prefs = { journal: true, bookmarks: false };
const wholeBook = wholeTimeline;
// The last add request each open book has answered.
const handled = new WeakMap<Tokenized, number>();

type Build = { busy?: boolean; step?: string; msg?: string; error?: string };
/** How long the Undo offer stays after a Remove. */
const UNDO_MS = 20_000;

/**
 * The timeline of key events: the reader's own, ones found by AI (each tied to the book's own words),
 * and optionally chapter journal entries and bookmarks, in book order. Spoiler-safe by default.
 */
export function TimelinePanel({
  book,
  tk,
  place,
  settings,
  onJumpTo,
  addRequest,
  canAdd = true,
  reload,
}: {
  book: StoredBook;
  tk: Tokenized;
  /** The reader's place, as a token index. */
  place: number;
  settings: Settings;
  onJumpTo: (index: number) => void;
  /** Changes each time the reader asks to add an event at their place (the E key). */
  addRequest?: number;
  /** Whether events can be added at the place (in the reader). */
  canAdd?: boolean;
  /** Changes when stored journal entries or bookmarks may have changed (the drawer opening). */
  reload?: unknown;
}) {
  const [tl, setTl] = useState<Timeline>(NO_TIMELINE);
  const tlRef = useRef(tl);
  tlRef.current = tl;
  const [journal, setJournal] = useState<Record<number, string>>({});
  const [marks, setMarks] = useState<Bookmark[]>([]);
  const [layers, setLayers] = useState(prefs);
  const [whole, setWhole] = useState(() => wholeBook.has(book.id));
  const [adding, setAdding] = useState<{ at: number; text: string } | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [undo, setUndo] = useState<TimelineEvent | null>(null);
  const [build, setBuild] = useState<Build>({});
  const abort = useRef<AbortController | null>(null);
  const work = useAiWork(settings.aiProvider);

  useEffect(() => {
    let live = true;
    void Promise.all([getTimeline(book.id), getJournal(book.id), getBookmarks(book.id)]).then(([t, j, b]) => {
      if (!live) return;
      // While a build runs, this copy is the newer one.
      if (!abort.current) setTl(t);
      setJournal(j.entries);
      setMarks(b);
    });
    return () => {
      live = false;
    };
  }, [book.id, reload]);
  useEffect(() => () => abort.current?.abort(), []);

  const root = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  /** Put focus on a control once the list has redrawn, so the keyboard isn't sent back to the top of the page. */
  const focusSoon = (selector: string) =>
    window.setTimeout(
      () => (root.current?.querySelector<HTMLElement>(selector) ?? root.current?.querySelector<HTMLElement>('[data-tl-add]') ?? head.current)?.focus(),
      30,
    );
  // The Undo offer goes after a while; focus on it moves to the heading rather than being lost.
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => {
      const onIt = document.activeElement?.hasAttribute('data-tl-undo');
      setUndo(null);
      if (onIt) window.setTimeout(() => head.current?.focus(), 30);
    }, UNDO_MS);
    return () => window.clearTimeout(t);
  }, [undo]);

  const setLayer = (k: 'journal' | 'bookmarks', on: boolean) =>
    setLayers((l) => {
      const next = { ...l, [k]: on };
      Object.assign(prefs, next);
      return next;
    });
  const showWhole = (on: boolean) => {
    if (on) wholeBook.add(book.id);
    else wholeBook.delete(book.id);
    setWhole(on);
  };

  // A change the reader makes ends the Undo offer for an earlier Remove; a chapter the AI finishes doesn't.
  const save = (next: Timeline, keepUndo = false) => {
    tlRef.current = next;
    setTl(next);
    if (!keepUndo) setUndo(null);
    void saveTimeline(book.id, next);
  };

  // The place to add at: the start of the sentence being read.
  const at = Math.max(0, sentenceStartBefore(tk.tokens, Math.min(place, tk.tokens.length - 1)));
  const startAdding = () => {
    setEditing(null);
    setAdding({ at, text: '' });
  };
  // Each request to add (the E key) opens the form once, even though the panel mounts as the tab opens.
  useEffect(() => {
    if (addRequest === undefined || handled.get(tk) === addRequest || !canAdd) return;
    handled.set(tk, addRequest);
    startAdding();
  }, [addRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = useMemo(
    () => mergeTimeline(tl, tk, { journal: layers.journal ? journal : undefined, bookmarks: layers.bookmarks ? marks : undefined }),
    [tl, tk, layers, journal, marks],
  );
  const { shown, hidden } = visibleItems(items, place, whole);
  const groups = byChapter(shown);
  const chapter = tk.tokens[Math.min(place, tk.tokens.length - 1)]?.chapter ?? 0;
  const todo = chaptersToBuild(book.chapters, tk, whole ? book.chapters.length - 1 : chapter, tl.built);
  const aiCount = tl.events.filter((e) => e.source === 'ai').length;

  const runBuild = async () => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setBuild({ busy: true, step: 'Starting…' });
    try {
      const { buildTimeline } = await import('../lib/timelineAi');
      const r = await buildTimeline({
        keys: aiKeys(settings),
        book,
        tk,
        chapters: todo,
        signal: ac.signal,
        onStep: (s) =>
          setBuild({
            busy: true,
            step: `Chapter ${s.n} of ${s.of}: ${book.chapters[s.chapter].title}${s.parts > 1 ? `, part ${s.part} of ${s.parts}` : ''}`,
          }),
        onChapter: (c, events) => save(setChapterEvents(tlRef.current, c, events), true),
      });
      setBuild({
        msg:
          `Found ${r.found} event${r.found === 1 ? '' : 's'} in ${r.chapters} chapter${r.chapters === 1 ? '' : 's'}, each tied to the book’s own words.` +
          (r.dropped
            ? ` ${r.dropped} more ${r.dropped === 1 ? 'was' : 'were'} left out because ${r.dropped === 1 ? 'its' : 'their'} words couldn’t be found in the book.`
            : ''),
      });
    } catch (e) {
      const err = e as Error;
      if (err.name === 'AbortError') setBuild({ msg: 'Stopped. The chapters already done are kept.' });
      else setBuild({ error: err.name === 'AiError' ? err.message : `Something went wrong: ${err.message}` });
    } finally {
      if (abort.current === ac) abort.current = null;
    }
  };

  const where = (i: number, pageOverride?: string) => {
    const t = tk.tokens[i];
    if (!t) return '';
    const page = pageOverride ?? t.page;
    return `${book.chapters[t.chapter]?.title ?? ''}${page ? `, p. ${page}` : ''}`;
  };
  const opening = (i: number) => {
    const words = tk.tokens.slice(i, i + 10).map((t) => t.text);
    return words.join(' ') + (words.length === 10 ? '…' : '');
  };

  const exportAs = (kind: 'md' | 'txt') => {
    const name = `${fileBase(book.title)} timeline.${kind}`;
    if (kind === 'md') download(new Blob([timelineMarkdown(book, shown)], { type: 'text/markdown' }), name);
    else download(new Blob([timelineText(book, shown)], { type: 'text/plain' }), name);
  };

  return (
    <div className="timeline" ref={root}>
      <h3 ref={head} tabIndex={-1}>
        Timeline of events
      </h3>
      <p className="muted timeline__intro">
        Key events chapter by chapter, with a way back to each one.
        {whole ? ' Showing the whole book.' : ' Only events up to your place are shown, so nothing is spoiled.'}
      </p>

      {canAdd &&
        (adding ? (
          <form
            className="timeline__add"
            onSubmit={(e) => {
              e.preventDefault();
              const text = adding.text.trim();
              if (!text) return;
              const t = tk.tokens[adding.at];
              save(addEvent(tlRef.current, { id: uid(), at: adding.at, chapter: t?.chapter ?? 0, page: t?.page, text, source: 'mine' }));
              setAdding(null);
              focusSoon('[data-tl-add]');
            }}
          >
            <label>
              What happens here, in one line
              <input
                className="field"
                value={adding.text}
                maxLength={200}
                autoFocus
                placeholder="For example: Odysseus reveals himself to Telemachus"
                onChange={(e) => setAdding({ ...adding, text: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setAdding(null);
                    focusSoon('[data-tl-add]');
                  }
                }}
              />
            </label>
            <p className="timeline__where muted">
              At {where(adding.at)}: “{opening(adding.at)}”
            </p>
            <div className="row">
              <button className="btn btn--primary" type="submit" disabled={!adding.text.trim()}>
                Add to timeline
              </button>
              <button
                className="btn btn--ghost"
                type="button"
                onClick={() => {
                  setAdding(null);
                  focusSoon('[data-tl-add]');
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <p className="timeline__tools">
            <button className="btn" onClick={startAdding} title="Add to timeline (E)" data-tl-add="">
              Add to timeline
            </button>{' '}
            <span className="muted">at {where(at)}</span>
          </p>
        ))}

      {!hasAi(settings) ? (
        <p className="muted">
          <button className="link" onClick={openAiSettings}>
            Add a free AI key in Settings
          </button>{' '}
          to build the timeline from the text.
        </p>
      ) : build.busy ? (
        <p className="timeline__build" role="status">
          <span>Building the timeline. {work ?? build.step}</span>{' '}
          <button className="link" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        </p>
      ) : todo.length > 0 ? (
        <p className="timeline__build">
          <button className="btn" onClick={() => void runBuild()}>
            Build the timeline
          </button>{' '}
          <span className="muted">
            AI reads {todo.length === 1 ? 'one chapter' : `${todo.length} chapters`}
            {whole ? '' : ' up to your place'} and finds the key events.
          </span>
        </p>
      ) : tl.built.length === 0 && aiCount === 0 ? (
        <p className="muted">
          {whole ? 'There’s no chapter long enough to build a timeline from.' : 'There’s nothing long enough to build from yet. Read on a little.'}
        </p>
      ) : null}
      {build.error && <p className="hint hint--error">{build.error}</p>}
      {build.msg && (
        <p className="hint" role="status">
          {build.msg}
        </p>
      )}

      <div className="timeline__options">
        <span className="muted">Also show:</span>
        <label className="check">
          <input type="checkbox" checked={layers.journal} onChange={(e) => setLayer('journal', e.target.checked)} /> Chapter journal
        </label>
        <label className="check">
          <input type="checkbox" checked={layers.bookmarks} onChange={(e) => setLayer('bookmarks', e.target.checked)} /> Bookmarks
        </label>
      </div>

      {groups.length === 0 ? (
        <p className="muted">
          {items.length
            ? 'All the events so far come after your place.'
            : canAdd
              ? 'No events yet. Add one at your place, or build the timeline with AI.'
              : 'No events yet. Build the timeline with AI, or add events as you read: press E, or open Chapters › Timeline.'}
        </p>
      ) : (
        <ol className="timeline__list">
          {groups.map((g) => (
            <li key={g.chapter} className="timeline__chapter">
              <h4>{book.chapters[g.chapter]?.title ?? `Chapter ${g.chapter + 1}`}</h4>
              <ol>
                {g.items.map((i) => (
                  <li key={i.key} className={`timeline__item timeline__item--${i.kind}`}>
                    {editing?.id === i.key ? (
                      <form
                        className="timeline__edit"
                        onSubmit={(e) => {
                          e.preventDefault();
                          save(editEvent(tlRef.current, editing.id, editing.text));
                          setEditing(null);
                          focusSoon(`[data-tl-edit="${editing.id}"]`);
                        }}
                      >
                        <input
                          className="field"
                          value={editing.text}
                          maxLength={200}
                          autoFocus
                          aria-label="Event"
                          onChange={(e) => setEditing({ ...editing, text: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.stopPropagation();
                              setEditing(null);
                              focusSoon(`[data-tl-edit="${editing.id}"]`);
                            }
                          }}
                        />
                        <div className="row">
                          <button className="btn btn--primary" type="submit" disabled={!editing.text.trim()}>
                            Save
                          </button>
                          <button
                            className="btn btn--ghost"
                            type="button"
                            onClick={() => {
                              setEditing(null);
                              focusSoon(`[data-tl-edit="${editing.id}"]`);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <p className="timeline__text" title={i.event?.quote ? `“${i.event.quote}”` : undefined}>
                          {i.text}
                        </p>
                        <p className="timeline__meta">
                          {KIND[i.kind] && <span className="timeline__kind">{KIND[i.kind]}</span>}
                          <button className="link" onClick={() => onJumpTo(i.at)}>
                            Go there{i.page ? ` (p. ${i.page})` : ''}
                          </button>
                          {i.event && (
                            <>
                              <button
                                className="link"
                                onClick={() => setEditing({ id: i.key, text: i.text })}
                                aria-label={`Edit: ${i.text}`}
                                data-tl-edit={i.key}
                              >
                                Edit
                              </button>
                              <button
                                className="link"
                                aria-label={`Remove: ${i.text}`}
                                onClick={() => {
                                  const gone = tlRef.current.events.find((e) => e.id === i.key);
                                  save(removeEvent(tlRef.current, i.key));
                                  if (gone) setUndo(gone);
                                  focusSoon('[data-tl-undo]');
                                }}
                              >
                                Remove
                              </button>
                            </>
                          )}
                        </p>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}

      {undo && (
        <p className="hint" role="status">
          Removed “{undo.text}”.{' '}
          <button
            className="link"
            data-tl-undo=""
            onClick={() => {
              // Only the removed event goes back, into the timeline as it is now.
              save(addEvent(tlRef.current, undo));
              focusSoon(`[data-tl-edit="${undo.id}"]`);
            }}
          >
            Undo
          </button>
        </p>
      )}

      <p className="timeline__spoilers">
        {!whole && hidden > 0 && (
          <span className="muted">
            {hidden} later event{hidden === 1 ? ' is' : 's are'} hidden.{' '}
          </span>
        )}
        <button className="link" onClick={() => showWhole(!whole)}>
          {whole ? 'Hide events after your place' : 'Show the whole book'}
        </button>
      </p>

      {shown.length > 0 && (
        <p className="pack timeline__export">
          Download timeline:{' '}
          <button className="link" onClick={() => exportAs('md')}>
            Markdown
          </button>{' '}
          <button className="link" onClick={() => exportAs('txt')}>
            Plain text
          </button>
        </p>
      )}
    </div>
  );
}

/** The timeline from the book's page in the library: jumps open the book at the event. */
export function TimelineDialog({
  book,
  tk,
  place,
  settings,
  onOpenAt,
  onClose,
}: {
  book: StoredBook;
  tk: Tokenized;
  place: number;
  settings: Settings;
  onOpenAt: (index: number) => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  useDialog(card);
  useBackLayer('timeline', onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div
        ref={card}
        className="modal__card modal__card--wide timeline-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="timeline-title"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="pause-card__kicker">Timeline</p>
        <h2 id="timeline-title">{book.title}</h2>
        <TimelinePanel book={book} tk={tk} place={place} settings={settings} onJumpTo={onOpenAt} canAdd={false} />
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>,
    document.body,
  );
}

/** "Timeline of events" on the book's page in the library, opening the timeline over the page. */
export function TimelineLink(p: { book: StoredBook; tk: Tokenized; place: number; settings: Settings; onOpenAt: (index: number) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="spread__timeline">
        <button className="link" onClick={() => setOpen(true)}>
          Timeline of events
        </button>
      </p>
      {open && <TimelineDialog {...p} onClose={() => setOpen(false)} />}
    </>
  );
}

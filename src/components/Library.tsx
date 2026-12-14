import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Edition, Progress, Quote, Settings, StoredBook } from '../lib/types';
import { themeById } from '../lib/themes';
import { ACCEPT, FORMATS_LABEL } from '../lib/importers';
import { loadBook, setFinished, updateQuote } from '../lib/storage';
import { formatDuration, spanMs, tokenize } from '../lib/rsvp';
import { useWeightPrefix } from '../hooks/usePace';
import { CITE_STYLES, citeAs, download, quotesDocx, quotesMarkdown, surname, type CiteStyle } from '../lib/export';
import { Icon } from './Icon';
import { Wordmark } from './Wordmark';
import { RevisionPack } from './RevisionPack';
import { TimelineLink } from './TimelinePanel';
import { BriefPanel } from './Brief';
import { hasAi } from '../lib/settings';
import { ReadingLog } from './ReadingLog';
import { PlanCalendar } from './CalendarReminder';
import { formatDeadline, longDay, minutes, readingPlan, readingState, type ReadingState } from '../lib/plan';
import { TodayCard } from './TodayCard';
import { DailyQuote } from './DailyQuote';
import { DateSlip } from './DateSlip';
import { today } from '../lib/storage';
import { FindButton } from './FindAnything';
import { CopyWorksCited, EditionFields } from './EditionDetails';
import { tidyEdition } from '../lib/importers/edition';
import { OnDeviceLock, OnDeviceSwitch } from './OnDevice';
import { PlaySwitch } from './Play';
import { usePlay } from '../hooks/usePlay';
import { BookShelves, ShelfChips, useShelves } from './Shelves';
import { CoverLinks, useCover } from './Cover';
import { chooseShelf, chosenShelf, filterBooks, filtering, findShelf } from '../lib/shelves';
import { FirstSteps, NotebookEmpty, ReadingLogEmpty } from './FirstSteps';
import { EssayTools, openCompare, openEssayPlanner } from './EssayTools';
import { WantToRead } from './WantToRead';
import { MyWordsSection } from './MyWords';
import { Exams, openExamPlanner } from './Exams';
import { PracticeTools, openPractice } from './PracticeTools';

const QuoteCheck = lazy(() => import('./QuoteCheck').then((m) => ({ default: m.QuoteCheck })));
const CompareVersions = lazy(() => import('./CompareVersions').then((m) => ({ default: m.CompareVersions })));

interface Props {
  books: BookMeta[];
  progress: Record<string, Progress>;
  quotes: Quote[];
  settings: Settings;
  importing: { name: string; pct: number } | null;
  error: string;
  onImport: (files: FileList | File[]) => void;
  onPaste: () => void;
  /** On touch screens: add what's on the clipboard. */
  onReadClipboard?: () => void;
  onSample: () => void;
  onOpen: (id: string, chapter?: number, at?: number, peek?: boolean) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string, author?: string) => void;
  onSetDeadline: (id: string, deadline?: string) => void;
  onSetEdition?: (id: string, edition?: Edition) => void;
  onRemoveQuote: (id: string) => void;
  onOpenSettings: () => void;
  onQuotesChanged: () => void;
  /** Progress changed here (marked finished or not), so reload it. */
  onProgressChanged?: () => void;
  onStudy?: (id: string) => void;
  onDismissError: () => void;
  onFind?: () => void;
  onReadQuote?: (q: Quote) => void;
  onShareQuote?: (q: Quote) => void;
  syncAvailable?: boolean;
  syncStatus?: { busy: boolean; lastSynced: number | null; error: string; online: boolean } | null;
}

export function Library(p: Props) {
  const theme = themeById(p.settings.theme);
  const fileInput = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [order, setOrder] = useState<'recent' | 'title' | 'author' | 'progress' | 'finished' | 'due'>(
    () => (localStorage.getItem('matilda:shelf-order') as 'recent') || 'recent',
  );
  const [show, setShow] = useState<'all' | ReadingState>(() => (localStorage.getItem('matilda:shelf-show') as 'all') || 'all');
  const [find, setFind] = useState('');
  const [shelf, setShelf] = useState(chosenShelf);
  const shelves = useShelves(p.books);
  // A shelf renamed or removed on another device: back to all books.
  const activeShelf = (shelves.loaded && findShelf(shelves.shelves, shelf)) || '';
  useEffect(() => {
    if (shelves.loaded && shelf && !activeShelf) setShelf('');
  }, [shelves.loaded, shelf, activeShelf]);
  useEffect(() => chooseShelf(activeShelf || (shelves.loaded ? '' : shelf)), [activeShelf, shelf, shelves.loaded]);
  // Ask the open book to show its finish-date form (from "Choose a new date").
  const [planFor, setPlanFor] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => localStorage.setItem('matilda:shelf-order', order), [order]);
  useEffect(() => localStorage.setItem('matilda:shelf-show', show), [show]);
  const stateOf = (b: BookMeta) => readingState(p.progress[b.id], b.wordCount);
  const pctOf = (b: BookMeta) => (stateOf(b) === 'finished' ? 1 : (p.progress[b.id]?.index ?? 0) / Math.max(1, b.wordCount));
  const byOrder: Record<typeof order, (a: BookMeta, b: BookMeta) => number> = {
    recent: (a, b) => (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt),
    title: (a, b) => a.title.replace(/^(the|a|an)\s+/i, '').localeCompare(b.title.replace(/^(the|a|an)\s+/i, '')),
    // By surname: "Homer; trans. Emily Wilson" files under H. Books without an author go last.
    author: (a, b) => (surname(a.author) || '\uffff').localeCompare(surname(b.author) || '\uffff') || (a.author ?? '').localeCompare(b.author ?? ''),
    progress: (a, b) => pctOf(b) - pctOf(a),
    // Most recently finished first; books not finished keep their recent order after them.
    finished: (a, b) => (p.progress[b.id]?.finishedAt ?? 0) - (p.progress[a.id]?.finishedAt ?? 0) || byOrder.recent(a, b),
    // Nearest finish date first; finished books and books without a date go after.
    due: (a, b) => dueKey(a).localeCompare(dueKey(b)) || byOrder.recent(a, b),
  };
  const dueKey = (b: BookMeta) => (b.deadline && stateOf(b) !== 'finished' ? b.deadline : '\uffff');
  const filters = { find, show, shelf: activeShelf };
  const sorted = filterBooks(p.books, filters, shelves.shelves, stateOf).sort(byOrder[order]);
  const current = sorted.find((b) => b.id === selected) ?? sorted[0];
  const filtered = filtering(filters);
  // Keep the tools on screen while a filter is on, so it can always be cleared.
  const tools = p.books.length > 4 || filtered;
  const clearFilters = () => {
    setFind('');
    setShow('all');
    setShelf('');
  };
  const cover = useCover(current?.id, p.books);
  // Open a book's finish-date form and bring it into view.
  const showPlan = (id: string) => {
    clearFilters();
    setSelected(id);
    setPlanFor(id);
    window.setTimeout(
      () =>
        document
          .querySelector('.spread')
          ?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }),
      50,
    );
  };

  useEffect(() => {
    if (selected && !p.books.some((b) => b.id === selected)) setSelected(null);
  }, [p.books, selected]);

  const totalWords = Object.values(p.progress).reduce((n, x) => n + (x.wordsRead ?? 0), 0);
  const totalSecs = Object.values(p.progress).reduce((n, x) => n + (x.secondsRead ?? 0), 0);

  return (
    <main
      className={`library ${dragging ? 'is-dragging' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) p.onImport(e.dataTransfer.files);
      }}
    >
      <header className="library__top">
        <Wordmark />
        {p.books.length > 0 && <h1 className="sr-only">Your library</h1>}
        <nav className="library__nav">
          {p.syncAvailable && (
            <button className="sync-pill" onClick={p.onOpenSettings}>
              Sync your devices
            </button>
          )}
          {p.syncStatus && (
            <button className={`sync-pill ${p.syncStatus.error ? 'is-error' : ''}`} onClick={p.onOpenSettings} title={p.syncStatus.error || 'Sync settings'}>
              {!p.syncStatus.online
                ? 'Offline'
                : p.syncStatus.error
                  ? 'Sync problem'
                  : p.syncStatus.busy
                    ? 'Syncing…'
                    : p.syncStatus.lastSynced
                      ? `Synced ${new Date(p.syncStatus.lastSynced).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                      : 'Sync on'}
            </button>
          )}
          {p.onFind && p.books.length > 0 && <FindButton onClick={p.onFind} />}
          <button className="btn btn--ghost" onClick={p.onOpenSettings}>
            <Icon name="settings" /> Settings
          </button>
        </nav>
      </header>

      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          // Clear it so choosing the same file again still works.
          e.target.value = '';
          if (files.length) p.onImport(files);
        }}
      />

      {p.error && (
        <div className="notice notice--error" role="alert">
          <p>{p.error}</p>
          <button className="btn btn--ghost" onClick={p.onDismissError} aria-label="Dismiss">
            <Icon name="close" />
          </button>
        </div>
      )}
      {p.importing && (
        <div className="notice" role="status">
          <p>
            Reading <em>{p.importing.name}</em>
            {p.importing.pct > 0 && p.importing.pct < 1 ? `, ${Math.round(p.importing.pct * 100)}%` : '…'}
          </p>
        </div>
      )}

      {p.books.length === 0 ? (
        <section className="welcome">
          <div className="welcome__page">
            <h1>Read the whole book. Faster.</h1>
            <p>
              Matilda shows a text one word at a time, holding your eye still on the letter it recognises fastest. Add a set text or a report and read it at two
              or three times your normal pace, with every chapter a tap away.
            </p>
            <div className="welcome__actions">
              <button className="btn btn--primary" onClick={() => fileInput.current?.click()}>
                <Icon name="plus" /> Add a book
              </button>
              <button className="btn" onClick={p.onPaste}>
                <Icon name="text" /> Paste text
              </button>
              {p.onReadClipboard && (
                <button className="btn" onClick={p.onReadClipboard}>
                  <Icon name="copy" /> Read clipboard
                </button>
              )}
              <button className="btn btn--ghost" onClick={p.onSample}>
                Try a short guide first
              </button>
            </div>
            <p className="muted small">Accepts {FORMATS_LABEL}. You can also drop files anywhere on this page. Books stay on this device.</p>
          </div>
          <WantToRead books={p.books} />
        </section>
      ) : (
        <>
          <Exams books={p.books} progress={p.progress} settings={p.settings} onOpen={(id) => p.onOpen(id)} onStudy={p.onStudy} />
          <TodayCard books={p.books} progress={p.progress} wpm={p.settings.wpm} onRead={(id) => p.onOpen(id)} onNewDate={showPlan} />
          <section className="shelf-wrap" aria-label="Your books">
            <ShelfChips books={p.books} shelves={shelves.shelves} chosen={activeShelf} onChoose={setShelf} onSave={shelves.save} />
            <div className="shelf">
              {sorted.map((b) => {
                const done = stateOf(b) === 'finished';
                const pct = pctOf(b);
                const height = 150 + Math.min(110, Math.log10(Math.max(1000, b.wordCount)) * 30 - 80);
                const width = 30 + Math.min(30, b.wordCount / 6000);
                const spine = theme.spines[b.hue % theme.spines.length];
                // The open book stands face out when it has a cover.
                const face = current?.id === b.id && cover;
                return (
                  <button
                    key={b.id}
                    className={`spine ${current?.id === b.id ? 'is-selected' : ''} ${done ? 'is-finished' : ''} ${face ? 'spine--face' : ''}`}
                    style={{
                      height,
                      width: face ? Math.round(height * 0.68) : width,
                      background: face ? `${spine} url(${cover}) center / cover no-repeat` : spine,
                      color: isLight(spine) ? '#1d1b16' : '#f4efe0',
                    }}
                    onClick={() => setSelected(b.id)}
                    onDoubleClick={() => p.onOpen(b.id)}
                    aria-pressed={current?.id === b.id}
                    aria-label={
                      `${b.title}${b.author ? ` by ${b.author}` : ''}, ${done ? 'finished' : `${Math.round(pct * 100)}% read`}` +
                      (b.confidential ? ', kept on this device only' : '')
                    }
                  >
                    <span className="spine__title">{b.title}</span>
                    {b.confidential && <OnDeviceLock className="spine__lock" />}
                    {done ? (
                      <span className="spine__gilt" aria-hidden="true" />
                    ) : (
                      pct > 0.005 && <span className="spine__ribbon" style={{ height: 14 + pct * 46 }} aria-hidden="true" />
                    )}
                  </button>
                );
              })}
              <button className="spine spine--add" onClick={() => fileInput.current?.click()} aria-label="Add a book">
                <Icon name="plus" />
              </button>
            </div>
            <div className="shelf__plank" aria-hidden="true" />
            {tools && (
              <div className="shelf__tools">
                <input
                  className="field field--inline"
                  type="search"
                  placeholder="Find a book"
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  aria-label="Find a book by title or author"
                />
                <label>
                  <span className="muted">Order by</span>{' '}
                  <select className="field field--inline" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
                    <option value="recent">Recently read</option>
                    <option value="title">Title</option>
                    <option value="author">Author</option>
                    <option value="progress">Furthest read</option>
                    <option value="finished">Finish date</option>
                    <option value="due">Due soonest</option>
                  </select>
                </label>
                <label>
                  <span className="muted">Show</span>{' '}
                  <select className="field field--inline" value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
                    <option value="all">All books</option>
                    <option value="reading">Reading now</option>
                    <option value="unread">Not started</option>
                    <option value="finished">Finished</option>
                  </select>
                </label>
              </div>
            )}
            {filtered && sorted.length === 0 && (
              <p className="shelf-empty muted" role="status">
                {activeShelf && !find.trim() && show === 'all'
                  ? `No books on ${activeShelf} yet. Books you add now go onto it, or open one under All books and choose Add to a shelf.`
                  : 'No books match.'}{' '}
                {activeShelf && !find.trim() && show === 'all' && (
                  <>
                    <button className="link" onClick={() => fileInput.current?.click()}>
                      Add a book to {activeShelf}
                    </button>
                    {' · '}
                  </>
                )}
                <button className="link" onClick={clearFilters}>
                  {activeShelf && !find.trim() && show === 'all' ? 'Show all books' : 'Clear filters'}
                </button>
              </p>
            )}
            <div className="shelf__actions">
              <button className="link" onClick={() => fileInput.current?.click()}>
                Add a book
              </button>
              <button className="link" onClick={p.onPaste}>
                Paste text
              </button>
              <button className="link" onClick={() => setChecking(true)}>
                Check an essay’s quotes
              </button>
              <button className="link" onClick={openExamPlanner}>
                Plan for an exam
              </button>
              {p.onReadClipboard && (
                <button className="link" onClick={p.onReadClipboard}>
                  Read clipboard
                </button>
              )}
              {totalWords > 0 && (
                <span className="muted">
                  {totalWords.toLocaleString()} words read so far
                  {totalSecs > 60 ? `, averaging ${Math.round(totalWords / (totalSecs / 60))} a minute` : ''}
                </span>
              )}
            </div>
            <WantToRead books={p.books} />
          </section>

          {current && (
            <OpenBook
              key={current.id}
              meta={current}
              progress={p.progress[current.id]}
              settings={p.settings}
              onOpen={p.onOpen}
              onDelete={p.onDelete}
              onRename={p.onRename}
              onSetDeadline={p.onSetDeadline}
              onSetEdition={p.onSetEdition}
              onStudy={p.onStudy}
              onProgressChanged={p.onProgressChanged}
              editPlan={planFor === current.id}
              onPlanShown={() => setPlanFor(null)}
            />
          )}
          <FirstSteps books={p.books} progress={p.progress} quotes={p.quotes.length} settings={p.settings} onOpen={(id) => p.onOpen(id)} onPlan={showPlan} />
        </>
      )}

      <DailyQuote quotes={p.quotes} />

      <ReadingLog progress={p.progress} settings={p.settings} books={p.books} quotes={p.quotes} empty={p.books.length > 0 && <ReadingLogEmpty />} />

      <Notebook
        quotes={p.quotes}
        books={p.books}
        onRemove={p.onRemoveQuote}
        onChanged={p.onQuotesChanged}
        onRead={p.onReadQuote}
        onShare={p.onShareQuote}
        onCheckEssay={() => setChecking(true)}
      />
      <MyWordsSection onOpen={(id, at) => p.onOpen(id, undefined, at, true)} />
      {checking && (
        <Suspense fallback={null}>
          <QuoteCheck books={p.books} quotes={p.quotes} onClose={() => setChecking(false)} onQuotesChanged={p.onQuotesChanged} />
        </Suspense>
      )}
      <EssayTools books={p.books} quotes={p.quotes} settings={p.settings} />
      <PracticeTools books={p.books} quotes={p.quotes} settings={p.settings} />
    </main>
  );
}

function OpenBook({
  meta,
  progress,
  settings,
  onOpen,
  onDelete,
  onRename,
  onSetDeadline,
  onSetEdition,
  onStudy,
  onProgressChanged,
  editPlan,
  onPlanShown,
}: {
  meta: BookMeta;
  progress?: Progress;
  settings: Settings;
  onOpen: Props['onOpen'];
  onDelete: Props['onDelete'];
  onRename: Props['onRename'];
  onSetDeadline: Props['onSetDeadline'];
  onSetEdition?: Props['onSetEdition'];
  onStudy: Props['onStudy'];
  onProgressChanged?: () => void;
  editPlan?: boolean;
  onPlanShown?: () => void;
}) {
  const [book, setBook] = useState<StoredBook | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(meta.title);
  const [author, setAuthor] = useState(meta.author ?? '');
  const [edition, setEdition] = useState<Edition>(meta.edition ?? {});
  const [confirm, setConfirm] = useState(false);
  const [briefing, setBriefing] = useState(false);
  const [comparing, setComparing] = useState(false);

  useEffect(() => {
    let live = true;
    loadBook(meta.id).then((b) => live && setBook(b));
    return () => {
      live = false;
    };
  }, [meta.id]);

  const idx = progress?.index ?? 0;
  const finished = readingState(progress, meta.wordCount) === 'finished';
  // Partway through a second reading of a finished book.
  const rereading = finished && idx > 0 && meta.wordCount - idx > 20;
  const pct = finished && !rereading ? 100 : Math.round((idx / Math.max(1, meta.wordCount)) * 100);
  const markFinished = async (at?: number) => {
    await setFinished(meta.id, at);
    onProgressChanged?.();
  };
  // Same estimate as the reader: words left with their natural pauses.
  const tk = useMemo(() => (book ? tokenize(book.chapters) : null), [book]);
  // A book that remembers its own speed is timed at that speed.
  const wpm = (settings.bookSpeed && progress?.wpm) || settings.wpm;
  const play = usePlay(meta.id, tk);
  const prefix = useWeightPrefix(tk, { ...settings, wpm }, play.speakers?.label);
  const leftMs = tk && prefix ? spanMs(prefix, idx, tk.tokens.length, wpm) : ((meta.wordCount - idx) / wpm) * 60000 * 1.18;
  const currentChapter = tk ? Math.max(0, tk.chapterStart.filter((s) => s <= idx).length - 1) : 0;
  const cover = useCover(meta.id, meta);

  return (
    <section className="spread" aria-label={meta.title}>
      <div className="spread__page spread__page--left">
        {editing ? (
          <form
            className="rename"
            onSubmit={(e) => {
              e.preventDefault();
              onRename(meta.id, title.trim() || meta.title, author.trim() || undefined);
              const ed = tidyEdition(edition);
              if (JSON.stringify(ed) !== JSON.stringify(meta.edition)) onSetEdition?.(meta.id, ed);
              setEditing(false);
              setTitle(title.trim() || meta.title);
            }}
          >
            <label>
              Title
              <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
            </label>
            <label>
              Author
              <input className="field" value={author} onChange={(e) => setAuthor(e.target.value)} />
            </label>
            {onSetEdition && <EditionFields title={title} author={author} value={edition} onChange={setEdition} />}
            <div className="row">
              <button className="btn btn--primary" type="submit">
                Save
              </button>
              <button
                className="btn btn--ghost"
                type="button"
                onClick={() => {
                  // Forget the unsaved text, so Edit title starts from the saved details next time.
                  setTitle(meta.title);
                  setAuthor(meta.author ?? '');
                  setEdition(meta.edition ?? {});
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className={`spread__head ${cover ? 'has-cover' : ''}`}>
              {cover && <img className="spread__cover" src={cover} alt="" />}
              <div>
                <h2 className="spread__title">{meta.title}</h2>
                {meta.author && <p className="spread__author">{meta.author}</p>}
                <BookShelves bookId={meta.id} />
              </div>
            </div>
            <dl className="facts">
              <div>
                <dt>Read</dt>
                <dd>{finished && !rereading ? 'Finished' : `${pct}%`}</dd>
              </div>
              {(!finished || rereading) && (
                <div>
                  <dt>Left at {wpm} wpm</dt>
                  <dd>{formatDuration(leftMs)}</dd>
                </div>
              )}
              <div>
                <dt>Length</dt>
                <dd>{meta.wordCount.toLocaleString()} words</dd>
              </div>
            </dl>
            <div className="progressbar" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </div>
            <div className="spread__actions">
              {finished && !rereading ? (
                <button className="btn btn--primary" onClick={() => onOpen(meta.id, 0)}>
                  <Icon name="play" /> Read again
                </button>
              ) : (
                <button className="btn btn--primary" onClick={() => onOpen(meta.id)}>
                  <Icon name="play" /> {idx > 0 ? 'Continue reading' : 'Start reading'}
                </button>
              )}
              {onStudy && (
                <button className="btn" onClick={() => onStudy(meta.id)}>
                  <Icon name="study" /> Study
                </button>
              )}
              {book && hasAi(settings) && (
                <button className="btn" onClick={() => setBriefing(true)}>
                  <Icon name="text" /> Brief me
                </button>
              )}
              <button className="btn" onClick={() => openEssayPlanner(meta.id)}>
                <Icon name="edit" /> Plan an essay
              </button>
              <button className="btn" onClick={() => openPractice(meta.id)}>
                <Icon name="text" /> Practise an exam question
              </button>
            </div>
            {progress?.finishedAt ? (
              <p className="spread__finished">
                Finished on {longDay(progress.finishedAt)}.{' '}
                <button className="link" onClick={() => void markFinished(undefined)}>
                  Mark as not finished
                </button>
              </p>
            ) : null}
            <PlanBlock
              meta={meta}
              progress={progress}
              wpm={wpm}
              onSet={(d) => onSetDeadline(meta.id, d)}
              startEditing={editPlan}
              onEditingShown={onPlanShown}
            />
            {book && <RevisionPack book={book} className="spread__pack" />}
            {book && tk && (
              <TimelineLink
                book={{ ...book, confidential: meta.confidential }}
                tk={tk}
                place={idx}
                settings={settings}
                onOpenAt={(i) => onOpen(meta.id, undefined, i, true)}
              />
            )}
            {briefing && book && tk && (
              <BriefPanel
                book={{ ...book, confidential: meta.confidential }}
                tk={tk}
                settings={settings}
                onClose={() => setBriefing(false)}
                onSection={(c) => onOpen(meta.id, c, undefined, true)}
                onQuote={(i) => onOpen(meta.id, undefined, i, true)}
              />
            )}
            {comparing && (
              <Suspense fallback={null}>
                <CompareVersions meta={meta} settings={settings} onOpen={onOpen} onClose={() => setComparing(false)} />
              </Suspense>
            )}
            <OnDeviceSwitch meta={meta} onChanged={onProgressChanged} />
            <PlaySwitch play={play} />
            <div className="spread__minor">
              {!progress?.finishedAt && (
                <button className="link" onClick={() => void markFinished(Date.now())}>
                  Mark as finished
                </button>
              )}
              <button className="link" onClick={() => setEditing(true)}>
                Edit title and details
              </button>
              <CoverLinks bookId={meta.id} has={!!cover} />
              <button className="link" onClick={() => setComparing(true)}>
                Compare with another version
              </button>
              {confirm ? (
                <span>
                  Remove this book and its progress?{' '}
                  <button className="link link--danger" onClick={() => onDelete(meta.id)}>
                    Remove
                  </button>{' '}
                  <button className="link" onClick={() => setConfirm(false)}>
                    Keep
                  </button>
                </span>
              ) : (
                <button className="link" onClick={() => setConfirm(true)}>
                  Remove from library
                </button>
              )}
            </div>
          </>
        )}
      </div>
      <div className="spread__page spread__page--right">
        <p className="spread__label">Contents</p>
        <ol className="mini-toc">
          {book?.chapters.map((c, i) => (
            <li key={i} className={finished && !rereading ? 'is-read' : i === currentChapter && idx > 0 ? 'is-current' : i < currentChapter ? 'is-read' : ''}>
              <button onClick={() => onOpen(meta.id, i)}>
                <span>{c.title}</span>
              </button>
            </li>
          )) ?? <li className="muted">Opening…</li>}
        </ol>
        <DateSlip progress={progress} />
      </div>
    </section>
  );
}

function Notebook({
  quotes,
  books: shelf = [],
  onRemove,
  onChanged,
  onRead,
  onShare,
  onCheckEssay,
}: {
  quotes: Quote[];
  books?: BookMeta[];
  onRemove: (id: string) => void;
  onChanged: () => void;
  onRead?: (q: Quote) => void;
  onShare?: (q: Quote) => void;
  onCheckEssay?: () => void;
}) {
  const [copied, setCopied] = useState('');
  const [book, setBook] = useState('');
  const [find, setFind] = useState('');
  const [tag, setTag] = useState('');
  const [flash, setFlash] = useState('');
  const [style, setStyle] = useState<CiteStyle>(() => (localStorage.getItem('matilda:citeStyle') as CiteStyle) || 'full');
  // An exam's quotes session: show that book's quotes.
  useEffect(() => {
    const on = (e: Event) => (setBook((e as CustomEvent<string>).detail), setFind(''), setTag(''));
    window.addEventListener('matilda:notebook-book', on);
    return () => window.removeEventListener('matilda:notebook-book', on);
  }, []);
  // "Open in notebook" from the quote of the day: clear the filters, then scroll to the quote and mark it briefly.
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      setBook('');
      setFind('');
      setTag('');
      setFlash(id);
      window.setTimeout(() => {
        const el = document.getElementById(`quote-${id}`);
        el?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        el?.focus({ preventScroll: true });
      }, 30);
      window.setTimeout(() => setFlash((f) => (f === id ? '' : f)), 2400);
    };
    window.addEventListener('matilda:show-quote', on);
    return () => window.removeEventListener('matilda:show-quote', on);
  }, []);
  if (!quotes.length) return shelf.length ? <NotebookEmpty /> : null;
  const books = [...new Map(quotes.map((q) => [q.bookId, q.bookTitle])).entries()];
  const tags = [...new Set(quotes.flatMap((q) => q.tags ?? []))].sort((a, b) => a.localeCompare(b));
  // A filter whose book or tag has no quotes left switches itself off, so quotes never seem to vanish.
  const activeBook = books.some(([id]) => id === book) ? book : '';
  const activeTag = tags.includes(tag) ? tag : '';
  const needle = find.trim().toLowerCase();
  const shown = quotes
    .filter((q) => !activeBook || q.bookId === activeBook)
    .filter((q) => !activeTag || q.tags?.includes(activeTag))
    .filter((q) => !needle || [q.text, q.note, q.chapterTitle, ...(q.tags ?? [])].some((x) => x?.toLowerCase().includes(needle)));
  const cite = (q: Quote) => citeAs(q, style, shelf.find((b) => b.id === q.bookId)?.edition);
  const copy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(id);
    window.setTimeout(() => setCopied(''), 1500);
  };
  const name = (ext: string) =>
    `${activeBook ? (quotes.find((q) => q.bookId === activeBook)?.bookTitle ?? '').replace(/[^\w ]+/g, '').trim() + ' ' : ''}${activeTag ? activeTag.replace(/[^\w ]+/g, '') + ' ' : ''}quotes.${ext}`;
  return (
    <section className="notebook" aria-label="Saved quotes">
      <div className="notebook__head">
        <h2>Notebook</h2>
        <div className="row">
          {books.length > 1 && (
            <select className="field field--inline" value={activeBook} onChange={(e) => setBook(e.target.value)} aria-label="Show quotes from">
              <option value="">All books</option>
              {books.map(([id, t]) => (
                <option key={id} value={id}>
                  {t}
                </option>
              ))}
            </select>
          )}
          <select
            className="field field--inline"
            value={style}
            aria-label="Citation style"
            onChange={(e) => {
              setStyle(e.target.value as CiteStyle);
              localStorage.setItem('matilda:citeStyle', e.target.value);
            }}
          >
            {CITE_STYLES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <button className="link" onClick={() => copy(shown.map(cite).join('\n\n'), 'all')}>
            {copied === 'all' ? 'Copied' : 'Copy with citations'}
          </button>
          <CopyWorksCited quotes={shown} books={shelf} style={style} />
          <button className="link" onClick={async () => download(await quotesDocx(shown, style, shelf), name('docx'))}>
            Export to Word
          </button>
          <button className="link" onClick={() => download(new Blob([quotesMarkdown(shown, style, shelf)], { type: 'text/markdown' }), name('md'))}>
            Export to Markdown
          </button>
          {onCheckEssay && shelf.length > 0 && (
            <button className="link" onClick={onCheckEssay}>
              Check an essay’s quotes
            </button>
          )}
          <button className="link" onClick={() => openEssayPlanner()}>
            Plan an essay
          </button>
          <button className="link" onClick={() => openCompare()}>
            Compare two passages
          </button>
        </div>
      </div>
      {(quotes.length > 5 || needle) && (
        <input
          className="field notebook__find"
          type="search"
          placeholder="Find a quote, note or tag"
          aria-label="Find in your notebook"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      )}
      {tags.length > 0 && (
        <div className="notebook__tags" role="group" aria-label="Show quotes tagged">
          <button className={`tag ${!activeTag ? 'is-on' : ''}`} aria-pressed={!activeTag} onClick={() => setTag('')}>
            All tags
          </button>
          {tags.map((t) => (
            <button key={t} className={`tag ${activeTag === t ? 'is-on' : ''}`} aria-pressed={activeTag === t} onClick={() => setTag(activeTag === t ? '' : t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      {(needle || activeTag) && !shown.length && (
        <p className="muted">
          {needle ? `No quotes match “${find.trim()}”${activeTag ? ` with the tag ${activeTag}` : ''}.` : `No quotes from this book are tagged ${activeTag}.`}{' '}
          <button
            className="link"
            onClick={() => {
              setFind('');
              setTag('');
              setBook('');
            }}
          >
            Show all quotes
          </button>
        </p>
      )}
      <ul className="quotes">
        {shown.map((q) => (
          <li key={q.id} id={`quote-${q.id}`} tabIndex={-1} className={`quote ${flash === q.id ? 'is-flashing' : ''}`}>
            <blockquote>{q.text}</blockquote>
            <p className="quote__src">
              {q.author ? `${q.author}, ` : ''}
              <em>{q.bookTitle}</em>, {q.chapterTitle}
              {q.page ? `, p. ${q.page}` : ''}
              {q.tags?.length ? (
                <span className="quote__tags">
                  {' '}
                  {q.tags.map((t) => (
                    <span key={t} className="tag">
                      {t}
                    </span>
                  ))}
                </span>
              ) : null}
            </p>
            <QuoteNote q={q} onChanged={onChanged} />
            <div className="quote__tools">
              <button className="btn btn--ghost btn--sm" onClick={() => copy(cite(q), q.id)} aria-label="Copy with citation">
                <Icon name="copy" size={16} /> {copied === q.id ? 'Copied' : 'Copy'}
              </button>
              {onRead && (
                <button className="btn btn--ghost btn--sm" onClick={() => onRead(q)}>
                  <Icon name="text" size={16} /> Read in context
                </button>
              )}
              {onShare && (
                <button className="btn btn--ghost btn--sm" onClick={() => onShare(q)}>
                  <Icon name="download" size={16} /> Share as image
                </button>
              )}
              <button className="btn btn--ghost btn--sm" onClick={() => openCompare(q.id)}>
                Compare with…
              </button>
              <button className="btn btn--ghost btn--sm" onClick={() => onRemove(q.id)} aria-label="Delete quote">
                <Icon name="trash" size={16} />
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
/** Whether a hex colour is light enough to need dark lettering. */
function isLight(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
}

function PlanBlock({
  meta,
  progress,
  wpm,
  onSet,
  startEditing,
  onEditingShown,
}: {
  meta: BookMeta;
  progress?: Progress;
  wpm: number;
  onSet: (d?: string) => void;
  startEditing?: boolean;
  onEditingShown?: () => void;
}) {
  const [editing, setEditing] = useState(!!startEditing);
  useEffect(() => {
    if (startEditing) {
      setEditing(true);
      onEditingShown?.();
    }
  }, [startEditing]); // eslint-disable-line react-hooks/exhaustive-deps
  const plan = readingPlan(meta, progress, wpm);
  const finishedAt = progress?.finishedAt;
  if (editing) {
    return (
      <form
        className="plan plan--edit"
        onSubmit={(e) => {
          e.preventDefault();
          const v = (e.currentTarget.elements.namedItem('deadline') as HTMLInputElement).value;
          onSet(v || undefined);
          setEditing(false);
        }}
      >
        <label>
          Finish by
          <input className="field field--inline" type="date" name="deadline" min={today()} defaultValue={meta.deadline ?? ''} autoFocus />
        </label>
        <button className="btn btn--primary" type="submit">
          Set plan
        </button>
        <button className="btn btn--ghost" type="button" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </form>
    );
  }
  // A finished book needs no new plan.
  if (!plan && finishedAt) return null;
  if (!plan) {
    return (
      <p className="plan">
        <button className="link" onClick={() => setEditing(true)}>
          Set a finish date
        </button>{' '}
        <span className="muted">and get a daily reading target.</span>
      </p>
    );
  }
  const pct = plan.minutesPerDay ? Math.min(100, (plan.todayMinutes / plan.minutesPerDay) * 100) : 100;
  return (
    <div className="plan">
      {plan.finished || finishedAt ? (
        <p>
          {(() => {
            // Only "ahead" when it really was finished before the date.
            const day = finishedAt ? today(new Date(finishedAt)) : plan.overdue ? null : today();
            const d = formatDeadline(meta.deadline!);
            if (!day) return 'Finished.';
            if (day > meta.deadline!) return `Finished after the finish date, ${d}.`;
            return day === meta.deadline ? `Finished on the day, ${d}.` : `Finished, ahead of ${d}.`;
          })()}
        </p>
      ) : (
        <>
          <p>
            {plan.overdue ? (
              <>The finish date, {formatDeadline(meta.deadline!)}, has passed. </>
            ) : (
              <>
                Finish by {formatDeadline(meta.deadline!)}: {plan.daysLeft === 1 ? 'today is the last day' : `${plan.daysLeft} days including today`}.{' '}
              </>
            )}
            Read about <strong>{minutes(plan.minutesPerDay)}</strong> {plan.overdue || plan.daysLeft === 1 ? 'today' : 'a day'} at {wpm} wpm.
          </p>
          <div className="plan__today">
            <div className="progressbar progressbar--thin" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </div>
            <span>
              Today {plan.todayMinutes} of {plan.minutesPerDay} min{plan.todayMinutes >= plan.minutesPerDay ? ', done for today' : ''}
            </span>
          </div>
        </>
      )}
      <div className="plan__links">
        <button className="link" onClick={() => setEditing(true)}>
          Change date
        </button>{' '}
        <button className="link" onClick={() => onSet(undefined)}>
          Remove plan
        </button>
        {!plan.finished && !finishedAt && !plan.overdue && plan.daysLeft > 0 && (
          <>
            {' '}
            <PlanCalendar title={meta.title} minutes={plan.minutesPerDay} until={meta.deadline!} />
          </>
        )}
      </div>
    </div>
  );
}

/** The reader's own note under a quote: why it matters, what it shows. */
function QuoteNote({ q, onChanged }: { q: Quote; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(q.note ?? '');
  const save = async () => {
    await updateQuote(q.id, { note: text.trim() || undefined });
    setEditing(false);
    onChanged();
  };
  if (editing)
    return (
      <form
        className="quote__noteform"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <textarea
          className="field"
          rows={3}
          value={text}
          autoFocus
          aria-label="Your note on this quote"
          placeholder="Why it matters, what it shows, where it fits in your essay"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void save();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
        <div className="row">
          <button className="btn btn--sm btn--primary" type="submit">
            Save note
          </button>
          <button className="btn btn--sm btn--ghost" type="button" onClick={() => setEditing(false)}>
            Cancel
          </button>
        </div>
      </form>
    );
  return q.note ? (
    <p className="quote__note">
      {q.note}{' '}
      <button className="link" onClick={() => setEditing(true)}>
        Edit note
      </button>
    </p>
  ) : (
    <button className="link quote__addnote" onClick={() => setEditing(true)}>
      Add a note
    </button>
  );
}

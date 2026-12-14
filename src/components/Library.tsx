import { useEffect, useMemo, useRef, useState } from 'react';
import type { BookMeta, Progress, Quote, Settings, StoredBook } from '../lib/types';
import { themeById } from '../lib/themes';
import { ACCEPT, FORMATS_LABEL } from '../lib/importers';
import { loadBook, updateQuote } from '../lib/storage';
import { formatDuration, spanMs, tokenize, weightPrefix } from '../lib/rsvp';
import { CITE_STYLES, citeAs, download, quotesDocx, quotesMarkdown, type CiteStyle } from '../lib/export';
import { Icon } from './Icon';
import { Wordmark } from './Wordmark';
import { ReadingLog } from './ReadingLog';
import { formatDeadline, readingPlan } from '../lib/plan';
import { today } from '../lib/storage';
import { FindButton } from './FindAnything';

interface Props {
  books: BookMeta[];
  progress: Record<string, Progress>;
  quotes: Quote[];
  settings: Settings;
  importing: { name: string; pct: number } | null;
  error: string;
  onImport: (files: FileList | File[]) => void;
  onPaste: () => void;
  onSample: () => void;
  onOpen: (id: string, chapter?: number, at?: number) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string, author?: string) => void;
  onSetDeadline: (id: string, deadline?: string) => void;
  onRemoveQuote: (id: string) => void;
  onOpenSettings: () => void;
  onQuotesChanged: () => void;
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
  const [order, setOrder] = useState<'recent' | 'title' | 'author' | 'progress'>(() => (localStorage.getItem('matilda:shelf-order') as 'recent') || 'recent');
  const [find, setFind] = useState('');
  useEffect(() => localStorage.setItem('matilda:shelf-order', order), [order]);
  const pctOf = (b: BookMeta) => (p.progress[b.id]?.index ?? 0) / Math.max(1, b.wordCount);
  const byOrder: Record<typeof order, (a: BookMeta, b: BookMeta) => number> = {
    recent: (a, b) => (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt),
    title: (a, b) => a.title.replace(/^(the|a|an)\s+/i, '').localeCompare(b.title.replace(/^(the|a|an)\s+/i, '')),
    author: (a, b) => (a.author ?? '\uffff').split(' ').pop()!.localeCompare((b.author ?? '\uffff').split(' ').pop()!),
    progress: (a, b) => pctOf(b) - pctOf(a),
  };
  const q = find.trim().toLowerCase();
  const sorted = [...p.books].filter((b) => !q || `${b.title} ${b.author ?? ''}`.toLowerCase().includes(q)).sort(byOrder[order]);
  const current = sorted.find((b) => b.id === selected) ?? sorted[0];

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

      <input ref={fileInput} type="file" accept={ACCEPT} multiple hidden onChange={(e) => {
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
              Matilda shows a text one word at a time, holding your eye still on the letter it recognises fastest. Add a set text or a report and
              read it at two or three times your normal pace, with every chapter a tap away.
            </p>
            <div className="welcome__actions">
              <button className="btn btn--primary" onClick={() => fileInput.current?.click()}>
                <Icon name="plus" /> Add a book
              </button>
              <button className="btn" onClick={p.onPaste}>
                <Icon name="text" /> Paste text
              </button>
              <button className="btn btn--ghost" onClick={p.onSample}>
                Try a short guide first
              </button>
            </div>
            <p className="muted small">Accepts {FORMATS_LABEL}. You can also drop files anywhere on this page. Books stay on this device.</p>
          </div>
        </section>
      ) : (
        <>
          <section className="shelf-wrap" aria-label="Your books">
            <div className="shelf">
              {sorted.map((b) => {
                const pr = p.progress[b.id];
                const pct = pr ? pr.index / Math.max(1, b.wordCount) : 0;
                const height = 150 + Math.min(110, Math.log10(Math.max(1000, b.wordCount)) * 30 - 80);
                const width = 30 + Math.min(30, b.wordCount / 6000);
                const spine = theme.spines[b.hue % theme.spines.length];
                return (
                  <button
                    key={b.id}
                    className={`spine ${current?.id === b.id ? 'is-selected' : ''}`}
                    style={{ height, width, background: spine, color: isLight(spine) ? '#1d1b16' : '#f4efe0' }}
                    onClick={() => setSelected(b.id)}
                    onDoubleClick={() => p.onOpen(b.id)}
                    aria-pressed={current?.id === b.id}
                    aria-label={`${b.title}${b.author ? ` by ${b.author}` : ''}, ${Math.round(pct * 100)}% read`}
                  >
                    <span className="spine__title">{b.title}</span>
                    {pct > 0.005 && <span className="spine__ribbon" style={{ height: 14 + pct * 46 }} aria-hidden="true" />}
                  </button>
                );
              })}
              <button className="spine spine--add" onClick={() => fileInput.current?.click()} aria-label="Add a book">
                <Icon name="plus" />
              </button>
            </div>
            <div className="shelf__plank" aria-hidden="true" />
            {p.books.length > 4 && (
              <div className="shelf__tools">
                <input className="field field--inline" type="search" placeholder="Find a book" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a book by title or author" />
                <label>
                  <span className="muted">Order by</span>{' '}
                  <select className="field field--inline" value={order} onChange={(e) => setOrder(e.target.value as typeof order)}>
                    <option value="recent">Recently read</option>
                    <option value="title">Title</option>
                    <option value="author">Author</option>
                    <option value="progress">Furthest read</option>
                  </select>
                </label>
                {q && sorted.length === 0 && <span className="muted">No books match.</span>}
              </div>
            )}
            <div className="shelf__actions">
              <button className="link" onClick={() => fileInput.current?.click()}>
                Add a book
              </button>
              <button className="link" onClick={p.onPaste}>
                Paste text
              </button>
              {totalWords > 0 && (
                <span className="muted">
                  {totalWords.toLocaleString()} words read so far
                  {totalSecs > 60 ? `, averaging ${Math.round(totalWords / (totalSecs / 60))} a minute` : ''}
                </span>
              )}
            </div>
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
              onStudy={p.onStudy}
            />
          )}
        </>
      )}

      <ReadingLog progress={p.progress} />

      <Notebook quotes={p.quotes} onRemove={p.onRemoveQuote} onChanged={p.onQuotesChanged} onRead={p.onReadQuote} onShare={p.onShareQuote} />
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
  onStudy,
}: {
  meta: BookMeta;
  progress?: Progress;
  settings: Settings;
  onOpen: Props['onOpen'];
  onDelete: Props['onDelete'];
  onRename: Props['onRename'];
  onSetDeadline: Props['onSetDeadline'];
  onStudy: Props['onStudy'];
}) {
  const [book, setBook] = useState<StoredBook | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(meta.title);
  const [author, setAuthor] = useState(meta.author ?? '');
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    let live = true;
    loadBook(meta.id).then((b) => live && setBook(b));
    return () => {
      live = false;
    };
  }, [meta.id]);

  const idx = progress?.index ?? 0;
  const pct = Math.round((idx / Math.max(1, meta.wordCount)) * 100);
  // Same estimate as the reader: words left with their natural pauses.
  const tk = useMemo(() => (book ? tokenize(book.chapters) : null), [book]);
  const prefix = useMemo(() => (tk ? weightPrefix(tk.tokens, settings.pauseStrength) : null), [tk, settings.pauseStrength]);
  const leftMs = tk && prefix ? spanMs(prefix, idx, tk.tokens.length, settings.wpm) : ((meta.wordCount - idx) / settings.wpm) * 60000 * 1.18;
  const currentChapter = tk ? Math.max(0, tk.chapterStart.filter((s) => s <= idx).length - 1) : 0;

  return (
    <section className="spread" aria-label={meta.title}>
      <div className="spread__page spread__page--left">
        {editing ? (
          <form
            className="rename"
            onSubmit={(e) => {
              e.preventDefault();
              onRename(meta.id, title.trim() || meta.title, author.trim() || undefined);
              setEditing(false);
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
            <div className="row">
              <button className="btn btn--primary" type="submit">
                Save
              </button>
              <button className="btn btn--ghost" type="button" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <>
            <h2 className="spread__title">{meta.title}</h2>
            {meta.author && <p className="spread__author">{meta.author}</p>}
            <dl className="facts">
              <div>
                <dt>Read</dt>
                <dd>{pct}%</dd>
              </div>
              <div>
                <dt>Left at {settings.wpm} wpm</dt>
                <dd>{formatDuration(leftMs)}</dd>
              </div>
              <div>
                <dt>Length</dt>
                <dd>{meta.wordCount.toLocaleString()} words</dd>
              </div>
            </dl>
            <div className="progressbar" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </div>
            <div className="spread__actions">
              <button className="btn btn--primary" onClick={() => onOpen(meta.id)}>
                <Icon name="play" /> {idx > 0 ? 'Continue reading' : 'Start reading'}
              </button>
              {onStudy && (
                <button className="btn" onClick={() => onStudy(meta.id)}>
                  <Icon name="study" /> Study
                </button>
              )}
            </div>
            <PlanBlock meta={meta} progress={progress} wpm={settings.wpm} onSet={(d) => onSetDeadline(meta.id, d)} />
            <div className="spread__minor">
              <button className="link" onClick={() => setEditing(true)}>
                Edit title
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
                  Remove from shelf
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
            <li key={i} className={i === currentChapter && idx > 0 ? 'is-current' : i < currentChapter ? 'is-read' : ''}>
              <button onClick={() => onOpen(meta.id, i)}>
                <span>{c.title}</span>
              </button>
            </li>
          )) ?? <li className="muted">Opening…</li>}
        </ol>
      </div>
    </section>
  );
}

function Notebook({
  quotes,
  onRemove,
  onChanged,
  onRead,
  onShare,
}: {
  quotes: Quote[];
  onRemove: (id: string) => void;
  onChanged: () => void;
  onRead?: (q: Quote) => void;
  onShare?: (q: Quote) => void;
}) {
  const [copied, setCopied] = useState('');
  const [book, setBook] = useState('');
  const [find, setFind] = useState('');
  const [style, setStyle] = useState<CiteStyle>(() => (localStorage.getItem('matilda:citeStyle') as CiteStyle) || 'full');
  if (!quotes.length) return null;
  const books = [...new Map(quotes.map((q) => [q.bookId, q.bookTitle])).entries()];
  const needle = find.trim().toLowerCase();
  const shown = (book ? quotes.filter((q) => q.bookId === book) : quotes).filter(
    (q) => !needle || [q.text, q.note, q.chapterTitle, ...(q.tags ?? [])].some((x) => x?.toLowerCase().includes(needle)),
  );
  const cite = (q: Quote) => citeAs(q, style);
  const copy = async (text: string, id: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(id);
    window.setTimeout(() => setCopied(''), 1500);
  };
  const name = (ext: string) => `${book ? (quotes.find((q) => q.bookId === book)?.bookTitle ?? '').replace(/[^\w ]+/g, '').trim() + ' ' : ''}quotes.${ext}`;
  return (
    <section className="notebook" aria-label="Saved quotes">
      <div className="notebook__head">
        <h2>Notebook</h2>
        <div className="row">
          {books.length > 1 && (
            <select className="field field--inline" value={book} onChange={(e) => setBook(e.target.value)} aria-label="Show quotes from">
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
          <button className="link" onClick={async () => download(await quotesDocx(shown), name('docx'))}>
            Export to Word
          </button>
          <button className="link" onClick={() => download(new Blob([quotesMarkdown(shown)], { type: 'text/markdown' }), name('md'))}>
            Export to Markdown
          </button>
        </div>
      </div>
      {quotes.length > 5 && (
        <input className="field notebook__find" type="search" placeholder="Find a quote, note or tag" aria-label="Find in your notebook" value={find} onChange={(e) => setFind(e.target.value)} />
      )}
      {needle && !shown.length && <p className="muted">No quotes match “{find.trim()}”.</p>}
      <ul className="quotes">
        {shown.map((q) => (
          <li key={q.id} className="quote">
            <blockquote>{q.text}</blockquote>
            <p className="quote__src">
              {q.author ? `${q.author}, ` : ''}
              <em>{q.bookTitle}</em>, {q.chapterTitle}
              {q.page ? `, p. ${q.page}` : ''}
              {q.tags?.length ? <span className="quote__tags"> {q.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span> : null}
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

function PlanBlock({ meta, progress, wpm, onSet }: { meta: BookMeta; progress?: Progress; wpm: number; onSet: (d?: string) => void }) {
  const [editing, setEditing] = useState(false);
  const plan = readingPlan(meta, progress, wpm);
  if (editing || (!plan && editing)) {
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
      {plan.finished ? (
        <p>Finished, ahead of {formatDeadline(meta.deadline!)}.</p>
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
            Read about <strong>{plan.minutesPerDay} minutes</strong> {plan.overdue || plan.daysLeft === 1 ? 'today' : 'a day'} at {wpm} wpm.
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
      <p className="plan__links">
        <button className="link" onClick={() => setEditing(true)}>
          Change date
        </button>{' '}
        <button className="link" onClick={() => onSet(undefined)}>
          Remove plan
        </button>
      </p>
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

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { BookMeta, Chapter, Settings, StoredBook } from '../lib/types';
import { useDialog } from '../hooks/useDialog';
import { useBackLayer } from '../hooks/useBackLayer';
import { listBooks, loadBook, saveBook, uid } from '../lib/storage';
import { ACCEPT, importFile } from '../lib/importers';
import { tokenize } from '../lib/rsvp';
import { titleKey } from '../lib/wantToRead';
import { addedLabel, changesChapters, changesOnly, diffVersions, flatten, summary, withWordChanges, type Change, type VersionDiff } from '../lib/versions';

/** A version being compared: a book in the library, or a file chosen just now (not added to the library). */
interface Version {
  /** The library book's id; undefined for a file. */
  id?: string;
  title: string;
  author?: string;
  label: string;
  chapters: Chapter[];
  confidential?: boolean;
  /** When a library book was added. */
  addedAt?: number;
}

type Shown = Exclude<Change, { kind: 'same' }>;
const PAGE = 150;

const fromBook = (b: StoredBook): Version => ({
  id: b.id,
  title: b.title,
  author: b.author,
  label: b.title,
  chapters: b.chapters,
  confidential: b.confidential,
  addedAt: b.addedAt,
});

/** Compare two versions of a document (a contract, a policy): what was changed, added and removed, paragraph by paragraph. */
export function CompareVersions({
  meta,
  settings,
  onOpen,
  onClose,
}: {
  meta: BookMeta;
  settings: Settings;
  onOpen: (id: string, chapter?: number, at?: number, peek?: boolean) => void;
  onClose: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  useDialog(card, true);
  useBackLayer('compare', onClose);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const [others, setOthers] = useState<BookMeta[] | null>(null);
  useEffect(() => {
    void listBooks().then((all) => {
      const key = titleKey(meta.title).split(' ').slice(0, 3).join(' ');
      // Books with a similar title first (likely other versions), then the most recent.
      const alike = (b: BookMeta) => (key && titleKey(b.title).startsWith(key) ? 1 : 0);
      setOthers(all.filter((b) => b.id !== meta.id).sort((a, b) => alike(b) - alike(a) || (b.lastOpened ?? b.addedAt) - (a.lastOpened ?? a.addedAt)));
    });
  }, [meta.id, meta.title]);

  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [pair, setPair] = useState<{ older: Version; newer: Version } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const start = async (other: Version, otherIsNewer: boolean) => {
    const mine = await loadBook(meta.id);
    if (!mine) return setProblem('This book is no longer in your library.');
    const here = fromBook(mine);
    // Two library books: their dates tell them apart even when their titles are the same.
    if (other.addedAt !== undefined) {
      here.label = `${here.title}, ${addedLabel(mine.addedAt, [other.addedAt])}`;
      other = { ...other, label: `${other.title}, ${addedLabel(other.addedAt, [mine.addedAt])}` };
    }
    setPair(otherIsNewer ? { older: here, newer: other } : { older: other, newer: here });
  };
  const compareBook = async (id: string) => {
    setProblem('');
    const b = await loadBook(id);
    if (!b) return setProblem('That book is no longer in your library.');
    // The one added to the library later counts as the newer version; Swap changes that.
    await start(fromBook(b), b.addedAt > meta.addedAt);
  };
  const compareFile = async (file: File) => {
    setProblem('');
    setBusy(`Reading ${file.name}…`);
    try {
      const parsed = await importFile(file, settings, (pct) => setBusy(`Reading ${file.name}${pct > 0 && pct < 1 ? `, ${Math.round(pct * 100)}%` : '…'}`));
      await start({ title: parsed.title, author: parsed.author, label: file.name, chapters: parsed.chapters }, true);
    } catch (e) {
      setProblem(`Couldn’t read ${file.name}. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy('');
    }
  };

  // On the page, not inside the book spread (whose transform would hold a fixed layer inside it).
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div
        className={`modal__card modal__card--wide cmp ${pair ? 'cmp--result' : ''}`}
        ref={card}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cmp-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cmp__head">
          <h2 id="cmp-title">Compare versions</h2>
          <button className="btn btn--ghost btn--sm" onClick={onClose}>
            Close
          </button>
        </div>
        {pair ? (
          <Result pair={pair} onSwap={() => setPair({ older: pair.newer, newer: pair.older })} onBack={() => setPair(null)} onOpen={onOpen} onClose={onClose} />
        ) : (
          <div className="cmp__choose">
            <p className="muted small">
              See what changed between <cite>{meta.title}</cite> and another version of it, such as last year’s policy or the previous draft of a contract.
            </p>
            {others === null ? null : others.length > 0 ? (
              <form
                className="cmp__pick"
                onSubmit={(e) => {
                  e.preventDefault();
                  const id = pick || others[0].id;
                  void compareBook(id);
                }}
              >
                <label>
                  Another book in your library
                  <select className="field" value={pick || others[0].id} onChange={(e) => setPick(e.target.value)}>
                    {others.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                        {b.author ? `, ${b.author}` : ''}
                        {`, ${addedLabel(b.addedAt, [meta.addedAt, ...others.map((o) => o.addedAt)])}`}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn btn--primary" type="submit">
                  Compare
                </button>
              </form>
            ) : (
              <p className="small">There are no other books in your library yet, so choose the other version’s file.</p>
            )}
            <div className="cmp__file">
              <p className="small">
                {others?.length ? 'Or compare with a file, without adding it to your library:' : 'Compare with a file, without adding it to your library:'}
              </p>
              <input
                ref={fileInput}
                type="file"
                accept={ACCEPT}
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void compareFile(f);
                }}
              />
              <button className="btn" onClick={() => fileInput.current?.click()} disabled={!!busy}>
                Choose a file
              </button>
            </div>
            {busy && (
              <p className="small" role="status">
                {busy}
              </p>
            )}
            {problem && (
              <p className="error small" role="alert">
                {problem}
              </p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function Result({
  pair,
  onSwap,
  onBack,
  onOpen,
  onClose,
}: {
  pair: { older: Version; newer: Version };
  onSwap: () => void;
  onBack: () => void;
  onOpen: (id: string, chapter?: number, at?: number, peek?: boolean) => void;
  onClose: () => void;
}) {
  const { older, newer } = pair;
  const a = useMemo(() => flatten(older.chapters), [older]);
  const b = useMemo(() => flatten(newer.chapters), [newer]);
  // Each result remembers the texts it was made from, so a swap never shows the old result against the new texts.
  const [result, setResult] = useState<{ a: typeof a; b: typeof b; diff: VersionDiff } | null>(null);
  useEffect(() => {
    // Let "Comparing…" show before the work starts.
    const t = window.setTimeout(() => setResult({ a, b, diff: withWordChanges(diffVersions(a.texts, b.texts), a.texts, b.texts) }), 20);
    return () => window.clearTimeout(t);
  }, [a, b]);
  const diff = result && result.a === a && result.b === b ? result.diff : null;
  const changes = useMemo(() => (diff ? changesOnly(diff) : []), [diff]);
  const [limit, setLimit] = useState(PAGE);
  const [at, setAt] = useState(-1);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setAt(-1);
    setLimit(PAGE);
  }, [diff]);

  const go = (k: number) => {
    const n = Math.max(0, Math.min(changes.length - 1, k));
    if (n >= limit) setLimit(Math.ceil((n + 1) / PAGE) * PAGE);
    setAt(n);
    window.setTimeout(() => {
      const el = document.getElementById(`cmp-change-${n}`);
      el?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      el?.focus({ preventScroll: true });
    }, 20);
  };

  const where = (v: Version, chapter: number) => (v.chapters.length > 1 ? v.chapters[chapter]?.title : undefined);
  const placeOf = (c: Shown) => (c.kind === 'removed' ? where(older, a.chapter[c.a]) : where(newer, b.chapter[c.b]));
  const jump = (c: Shown) => {
    const v = c.kind === 'removed' ? older : newer;
    const para = c.kind === 'removed' ? c.a : c.b;
    if (!v.id) return;
    const index = tokenize(v.chapters).paraStart[para] ?? 0;
    onClose();
    onOpen(v.id, undefined, index, true);
  };
  const readChanges = async () => {
    if (!diff || !changes.length) return;
    setSaving(true);
    const chapters = changesChapters(diff, a.texts, b.texts, placeOf);
    const book: StoredBook = {
      id: uid(),
      title: `Changes in ${newer.title}`,
      author: newer.author,
      format: 'txt',
      addedAt: Date.now(),
      wordCount: tokenize(chapters).tokens.length,
      chapterCount: chapters.length,
      hue: Math.floor(Math.random() * 6),
      chapters,
      ...(older.confidential || newer.confidential ? { confidential: true } : {}),
    };
    await saveBook(book);
    onClose();
    onOpen(book.id, 0);
  };

  // Unchanged paragraphs between changes, counted, so the list shows only what changed.
  const gaps = useMemo(() => {
    const out: number[] = [];
    if (!diff) return out;
    let same = 0;
    for (const c of diff.items) {
      if (c.kind === 'same') same++;
      else {
        out.push(same);
        same = 0;
      }
    }
    out.push(same);
    return out;
  }, [diff]);

  return (
    <div className="cmp__result">
      <dl className="cmp__versions">
        <div>
          <dt>Older</dt>
          <dd>{older.label}</dd>
        </div>
        <div>
          <dt>Newer</dt>
          <dd>{newer.label}</dd>
        </div>
      </dl>
      <div className="row cmp__row">
        <button className="btn btn--ghost btn--sm" onClick={onSwap}>
          Swap older and newer
        </button>
        <button className="btn btn--ghost btn--sm" onClick={onBack}>
          Compare with something else
        </button>
      </div>
      {!diff ? (
        <p role="status">Comparing…</p>
      ) : (
        <>
          <p className="cmp__summary" role="status">
            {summary(diff.counts)}
            {changes.length > 0 && ` ${diff.counts.same.toLocaleString()} unchanged.`}
          </p>
          {changes.length > 0 && (
            <div className="cmp__nav">
              <button className="btn btn--sm" onClick={() => go(at - 1)} disabled={at <= 0}>
                Previous change
              </button>
              <button className="btn btn--sm" onClick={() => go(at + 1)} disabled={at >= changes.length - 1}>
                Next change
              </button>
              <span className="muted small" aria-live="polite">
                {at >= 0 ? `Change ${at + 1} of ${changes.length}` : `${changes.length} change${changes.length === 1 ? '' : 's'}`}
              </span>
              <button className="btn btn--primary btn--sm cmp__read" onClick={() => void readChanges()} disabled={saving}>
                Read the changes
              </button>
            </div>
          )}
          {changes.length > 0 && (
            <p className="muted small cmp__note">
              Read the changes adds them to your library as <cite>Changes in {newer.title}</cite>, one change to a chapter, so you can read them at speed.
            </p>
          )}
          <ol className="cmp__list">
            {changes.slice(0, limit).map((c, k) => (
              <li key={k} className="cmp__li">
                {gaps[k] > 0 && (
                  <p className="cmp__gap">
                    {gaps[k].toLocaleString()} unchanged paragraph{gaps[k] === 1 ? '' : 's'}
                  </p>
                )}
                <article
                  id={`cmp-change-${k}`}
                  tabIndex={-1}
                  className={`cmp__change cmp__change--${c.kind} ${k === at ? 'is-current' : ''}`}
                  aria-labelledby={`cmp-h-${k}`}
                >
                  <h3 id={`cmp-h-${k}`} className="cmp__label">
                    <span className="cmp__tag">{c.kind === 'changed' ? 'Changed' : c.kind === 'added' ? 'Added' : 'Removed'}</span>
                    <span className="muted">
                      {' '}
                      Change {k + 1}
                      {placeOf(c) ? `, ${placeOf(c)}` : ''}
                    </span>
                  </h3>
                  <p className="cmp__text">
                    {c.kind === 'changed' ? (
                      <Parts parts={c.parts} />
                    ) : c.kind === 'added' ? (
                      <>
                        <span className="sr-only">Added: </span>
                        <ins>{b.texts[c.b]}</ins>
                      </>
                    ) : (
                      <>
                        <span className="sr-only">Removed: </span>
                        <del>{a.texts[c.a]}</del>
                      </>
                    )}
                  </p>
                  {(c.kind === 'removed' ? older.id : newer.id) && (
                    <button className="link small" onClick={() => jump(c)}>
                      Open in the {c.kind === 'removed' ? 'older' : 'newer'} version
                    </button>
                  )}
                </article>
              </li>
            ))}
          </ol>
          {limit < changes.length ? (
            <button className="btn btn--sm" onClick={() => setLimit((l) => l + PAGE)}>
              Show {Math.min(PAGE, changes.length - limit)} more changes
            </button>
          ) : (
            changes.length > 0 &&
            gaps[changes.length] > 0 && (
              <p className="cmp__gap">
                {gaps[changes.length].toLocaleString()} unchanged paragraph{gaps[changes.length] === 1 ? '' : 's'}
              </p>
            )
          )}
        </>
      )}
    </div>
  );
}

function Parts({ parts }: { parts: { kind: 'same' | 'del' | 'ins'; text: string }[] }) {
  return (
    <>
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && ' '}
          {p.kind === 'same' ? (
            p.text
          ) : p.kind === 'del' ? (
            <>
              <span className="sr-only">[removed: </span>
              <del>{p.text}</del>
              <span className="sr-only">]</span>
            </>
          ) : (
            <>
              <span className="sr-only">[added: </span>
              <ins>{p.text}</ins>
              <span className="sr-only">]</span>
            </>
          )}
        </span>
      ))}
    </>
  );
}

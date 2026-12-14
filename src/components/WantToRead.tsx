import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { BookMeta } from '../lib/types';
import { getWantToRead, saveWantToRead, today } from '../lib/storage';
import { longDay } from '../lib/plan';
import {
  NO_WANTS,
  addWants,
  editWant,
  matchWant,
  moveWant,
  parseWantList,
  removeWant,
  restoreWant,
  type WantInput,
  type WantItem,
  type WantList,
} from '../lib/wantToRead';

/** The want-to-read list, reloaded when it changes anywhere (an import ticking a book off, a sync). */
export function useWantToRead() {
  const [list, setList] = useState<WantList>(NO_WANTS);
  useEffect(() => {
    let live = true;
    const load = () => void getWantToRead().then((l) => live && setList(l));
    load();
    window.addEventListener('matilda:want', load);
    return () => {
      live = false;
      window.removeEventListener('matilda:want', load);
    };
  }, []);
  const save = useCallback(async (next: WantList) => {
    setList(next);
    await saveWantToRead(next);
  }, []);
  return { list, save };
}

/** For the undo toast after an import ticks a book off: puts the entry back where it was. */
export const putBackWant = async (item: WantItem, at: number) => void (await saveWantToRead(restoreWant(await getWantToRead(), item, at)));

const OPEN = 'matilda:want-open';
/** Put focus on an element once the list has redrawn, so the keyboard isn't sent back to the top of the page. */
const focusSoon = (selector: string, fallback?: () => HTMLElement | null) =>
  window.setTimeout(() => (document.querySelector<HTMLElement>(selector) ?? fallback?.())?.focus(), 30);
const dueText = (d: string) => {
  const days = Math.round((new Date(`${d}T12:00`).getTime() - new Date(`${today()}T12:00`).getTime()) / 86_400_000);
  const when = longDay(d);
  if (days < 0) return `For ${when} (passed)`;
  if (days === 0) return `For today`;
  if (days === 1) return `For tomorrow`;
  if (days < 15) return `For ${when}, in ${days} days`;
  return `For ${when}`;
};

type Mode = { kind: 'none' } | { kind: 'add' } | { kind: 'paste' } | { kind: 'edit'; id: string };

/** Books you want to read but haven't added yet: a small section by the shelf that opens into the list. */
export function WantToRead({ books }: { books: BookMeta[] }) {
  const { list, save } = useWantToRead();
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) === '1');
  const [mode, setMode] = useState<Mode>({ kind: 'none' });
  const [gone, setGone] = useState<{ item: WantItem; at: number } | null>(null);
  const [said, setSaid] = useState('');
  const panel = useId();
  const head = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    try {
      localStorage.setItem(OPEN, open ? '1' : '0');
    } catch {
      /* private browsing */
    }
  }, [open]);
  // An entry for a book already in the library (added before it went on the list).
  const onShelf = useMemo(() => {
    const out: Record<string, BookMeta> = {};
    for (const w of list.items) {
      const b = books.find((x) => matchWant({ updatedAt: 0, items: [w] }, x.title, x.author));
      if (b) out[w.id] = b;
    }
    return out;
  }, [list, books]);
  const n = list.items.length;

  const remove = (w: WantItem, ticked: boolean) => {
    const at = list.items.indexOf(w);
    setGone({ item: w, at });
    setSaid(ticked ? `Ticked off ${w.title}.` : `Removed ${w.title}.`);
    void save(removeWant(list, w.id));
    focusSoon('.want__undo');
  };
  const move = (w: WantItem, by: number) => {
    void save(moveWant(list, w.id, by));
    setSaid(`Moved ${w.title} ${by < 0 ? 'up' : 'down'}.`);
    // Keep focus on the same button as the row moves, or on its neighbour at the end of the list.
    window.setTimeout(() => {
      const row = document.getElementById(`want-${w.id}`);
      const btn =
        row?.querySelector<HTMLButtonElement>(`[data-move="${by}"]:not([disabled])`) ?? row?.querySelector<HTMLButtonElement>('[data-move]:not([disabled])');
      btn?.focus();
    }, 30);
  };

  return (
    <section className={`want ${open ? 'is-open' : ''}`} aria-label="Want to read">
      <h2 className="want__h">
        <button ref={head} className="want__toggle" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((o) => !o)}>
          <span className="want__chev" aria-hidden="true" />
          Want to read
          {n > 0 && <span className="want__count">{n}</span>}
        </button>
      </h2>
      {open && (
        <div id={panel} className="want__panel">
          {n === 0 && mode.kind === 'none' && (
            <p className="muted small want__empty">
              Keep a list of books to read next: set texts for next term, or ones a friend recommended. When you add one to your library, it’s ticked off.
            </p>
          )}
          {n > 0 && (
            <ol className="want__list">
              {list.items.map((w, i) =>
                mode.kind === 'edit' && mode.id === w.id ? (
                  <li key={w.id} id={`want-${w.id}`} className="want__item is-editing">
                    <WantForm
                      initial={w}
                      submit="Save"
                      onCancel={() => {
                        setMode({ kind: 'none' });
                        focusSoon(`#want-${w.id} [data-edit]`);
                      }}
                      onSave={(v) => {
                        void save(editWant(list, w.id, v));
                        setMode({ kind: 'none' });
                        focusSoon(`#want-${w.id} [data-edit]`);
                      }}
                    />
                  </li>
                ) : (
                  <li key={w.id} id={`want-${w.id}`} className="want__item">
                    <div className="want__text">
                      <p className="want__title">
                        <cite>{w.title}</cite>
                        {w.author && <span className="want__author"> by {w.author}</span>}
                      </p>
                      {w.due && <p className={`want__due ${w.due < today() ? 'is-past' : ''}`}>{dueText(w.due)}</p>}
                      {w.note && <p className="want__note">{w.note}</p>}
                      {onShelf[w.id] && (
                        <p className="want__have small">
                          Already in your library as <cite>{onShelf[w.id].title}</cite>.{' '}
                          <button className="link" onClick={() => remove(w, true)}>
                            Tick it off
                          </button>
                        </p>
                      )}
                    </div>
                    <div className="want__tools">
                      <button className="want__btn" data-move="-1" disabled={i === 0} onClick={() => move(w, -1)} aria-label={`Move ${w.title} up`}>
                        <span aria-hidden="true">↑</span>
                      </button>
                      <button className="want__btn" data-move="1" disabled={i === n - 1} onClick={() => move(w, 1)} aria-label={`Move ${w.title} down`}>
                        <span aria-hidden="true">↓</span>
                      </button>
                      <button className="link" data-edit onClick={() => setMode({ kind: 'edit', id: w.id })} aria-label={`Edit ${w.title}`}>
                        Edit
                      </button>
                      <button className="link" onClick={() => remove(w, false)} aria-label={`Remove ${w.title}`}>
                        Remove
                      </button>
                    </div>
                  </li>
                ),
              )}
            </ol>
          )}
          {gone && (
            <p className="want__gone small">
              {said}{' '}
              <button
                className="link want__undo"
                onClick={() => {
                  void save(restoreWant(list, gone.item, gone.at));
                  setSaid(`Put ${gone.item.title} back.`);
                  setGone(null);
                  focusSoon(`#want-${gone.item.id} [data-edit]`, () => head.current);
                }}
              >
                Undo
              </button>
            </p>
          )}
          <p className="sr-only" role="status">
            {said}
          </p>
          {mode.kind === 'add' ? (
            <WantForm
              submit="Add to the list"
              onCancel={() => {
                setMode({ kind: 'none' });
                focusSoon('[data-want-add]');
              }}
              onSave={(v) => {
                const r = addWants(list, [v]);
                void save(r.list);
                setGone(null);
                setSaid(r.added ? `Added ${v.title.trim()}.` : `${v.title.trim()} is already on the list.`);
                // Stay open for the next one.
                window.setTimeout(() => document.querySelector<HTMLInputElement>('.want__form input')?.focus(), 30);
              }}
              keepOpen
            />
          ) : mode.kind === 'paste' ? (
            <PasteList
              onCancel={() => {
                setMode({ kind: 'none' });
                focusSoon('[data-want-paste]');
              }}
              onAdd={(items) => {
                const r = addWants(list, items);
                void save(r.list);
                setGone(null);
                const skipped = items.length - r.added;
                setSaid(
                  `Added ${r.added} book${r.added === 1 ? '' : 's'}.` + (skipped ? ` ${skipped} ${skipped === 1 ? 'was' : 'were'} already on the list.` : ''),
                );
                setMode({ kind: 'none' });
                focusSoon('[data-want-paste]');
              }}
            />
          ) : (
            <div className="want__actions">
              <button className="btn btn--sm" data-want-add onClick={() => setMode({ kind: 'add' })}>
                Add a book to the list
              </button>
              <button className="btn btn--ghost btn--sm" data-want-paste onClick={() => setMode({ kind: 'paste' })}>
                Paste a list
              </button>
              {said && !gone && (
                <span className="muted small" aria-hidden="true">
                  {said}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function WantForm({
  initial,
  submit,
  onSave,
  onCancel,
  keepOpen,
}: {
  initial?: WantInput;
  submit: string;
  onSave: (v: WantInput) => void;
  onCancel: () => void;
  /** Clear the fields after saving, ready for another. */
  keepOpen?: boolean;
}) {
  const [v, setV] = useState<WantInput>(initial ?? { title: '' });
  const set = (k: keyof WantInput) => (e: { target: { value: string } }) => setV((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form
      className="want__form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!v.title.trim()) return;
        onSave(v);
        if (keepOpen) setV({ title: '' });
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <label className="want__wide">
        Title
        <input className="field" value={v.title} onChange={set('title')} required autoFocus />
      </label>
      <label>
        Author <span className="muted">(optional)</span>
        <input className="field" value={v.author ?? ''} onChange={set('author')} />
      </label>
      <label>
        Read it by <span className="muted">(optional)</span>
        <input className="field" type="date" value={v.due ?? ''} onChange={set('due')} />
      </label>
      <label className="want__wide">
        Note <span className="muted">(why, or who recommended it)</span>
        <input className="field" value={v.note ?? ''} onChange={set('note')} />
      </label>
      <div className="row want__wide">
        <button className="btn btn--primary btn--sm" type="submit" disabled={!v.title.trim()}>
          {submit}
        </button>
        <button className="btn btn--ghost btn--sm" type="button" onClick={onCancel}>
          {keepOpen ? 'Done' : 'Cancel'}
        </button>
      </div>
    </form>
  );
}

function PasteList({ onAdd, onCancel }: { onAdd: (items: WantInput[]) => void; onCancel: () => void }) {
  const [text, setText] = useState('');
  const items = useMemo(() => parseWantList(text), [text]);
  return (
    <form
      className="want__form want__paste"
      onSubmit={(e) => {
        e.preventDefault();
        if (items.length) onAdd(items);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onCancel();
        }
      }}
    >
      <label className="want__wide">
        One book on each line, as “Title by Author” or “Title - Author”
        <textarea
          className="field field--area"
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'Middlemarch by George Eliot\nThe Waves - Virginia Woolf\nBeowulf'}
          autoFocus
        />
      </label>
      {items.length > 0 && (
        <p className="muted small want__wide" aria-live="polite">
          {items.length === 1 ? 'One book: ' : `${items.length} books: `}
          {items
            .slice(0, 4)
            .map((w) => (w.author ? `${w.title} (${w.author})` : w.title))
            .join('; ')}
          {items.length > 4 ? '; …' : ''}
        </p>
      )}
      <div className="row want__wide">
        <button className="btn btn--primary btn--sm" type="submit" disabled={!items.length}>
          {items.length === 1 ? 'Add 1 book' : items.length ? `Add ${items.length} books` : 'Add the books'}
        </button>
        <button className="btn btn--ghost btn--sm" type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

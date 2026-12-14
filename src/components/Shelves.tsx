import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookMeta } from '../lib/types';
import { getShelves, saveShelves } from '../lib/storage';
import { NO_SHELVES, addShelf, findShelf, removeShelf, renameShelf, setOnShelf, shelfCounts, shelvesOf, tidyName, type Shelves } from '../lib/shelves';

/** The reader's shelves, shared by every view that shows them. `again` reloads them (after a sync or an import). */
export function useShelves(again?: unknown) {
  const [state, setState] = useState<{ shelves: Shelves; loaded: boolean }>({ shelves: NO_SHELVES, loaded: false });
  useEffect(() => {
    let live = true;
    const load = () => void getShelves().then((shelves) => live && setState({ shelves, loaded: true }));
    load();
    window.addEventListener('matilda:shelves', load);
    return () => {
      live = false;
      window.removeEventListener('matilda:shelves', load);
    };
  }, [again]);
  const save = useCallback(async (next: Shelves) => {
    setState({ shelves: next, loaded: true });
    await saveShelves(next);
    window.dispatchEvent(new Event('matilda:shelves'));
  }, []);
  return { ...state, save };
}

type Mode = { kind: 'none' } | { kind: 'new' } | { kind: 'rename' } | { kind: 'remove' };

/** Chips above the shelf: All books, each shelf with its count, and New shelf. Rename and remove the chosen one. */
export function ShelfChips({
  books,
  shelves,
  chosen,
  onChoose,
  onSave,
}: {
  books: BookMeta[];
  shelves: Shelves;
  /** The chosen shelf's stored name, or '' for all books. */
  chosen: string;
  onChoose: (name: string) => void;
  onSave: (s: Shelves) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>({ kind: 'none' });
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const counts = shelfCounts(shelves, books);
  const newButton = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLDivElement>(null);
  // Keep the chosen chip in sight in the sideways-scrolling row (without moving the page).
  useEffect(() => {
    const r = row.current;
    const chip = r?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!r || !chip) return;
    if (chip.offsetLeft < r.scrollLeft) r.scrollLeft = chip.offsetLeft - 8;
    else if (chip.offsetLeft + chip.offsetWidth > r.scrollLeft + r.clientWidth) r.scrollLeft = chip.offsetLeft + chip.offsetWidth - r.clientWidth + 8;
  }, [chosen, shelves.names.length]);
  const close = () => {
    setMode({ kind: 'none' });
    setProblem('');
  };

  return (
    <div className="shelf-chips-wrap">
      <div ref={row} className="shelf-chips" role="group" aria-label="Shelves">
        <button className="shelf-chip" aria-pressed={!chosen} onClick={() => onChoose('')}>
          All books <span className="shelf-chip__n">{books.length}</span>
        </button>
        {shelves.names.map((n) => (
          <button key={n} className="shelf-chip" aria-pressed={chosen === n} onClick={() => onChoose(n)}>
            {n} <span className="shelf-chip__n">{counts[n] ?? 0}</span>
          </button>
        ))}
        <button
          ref={newButton}
          className="shelf-chip shelf-chip--new"
          aria-expanded={mode.kind === 'new'}
          onClick={() => {
            setName('');
            setProblem('');
            setMode({ kind: 'new' });
          }}
        >
          + New shelf
        </button>
      </div>

      {mode.kind === 'new' && (
        <form
          className="shelf-form"
          onSubmit={async (e) => {
            e.preventDefault();
            const made = addShelf(shelves, name);
            if (!made.name) return setProblem('Give the shelf a name.');
            if (made.shelves !== shelves) await onSave(made.shelves);
            onChoose(made.name);
            close();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
              newButton.current?.focus();
            }
          }}
        >
          <label>
            <span className="muted">Name of the new shelf</span>
            <input
              className="field field--inline"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Victorian novel"
              maxLength={60}
              autoFocus
            />
          </label>
          <button className="btn btn--primary" type="submit">
            Add shelf
          </button>
          <button className="btn btn--ghost" type="button" onClick={close}>
            Cancel
          </button>
          {problem && <span role="alert">{problem}</span>}
        </form>
      )}

      {chosen && mode.kind === 'rename' && (
        <form
          className="shelf-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!tidyName(name)) return setProblem('Give the shelf a name.');
            const next = renameShelf(shelves, chosen, name);
            if (!next) return setProblem(`There’s already a shelf called ${findShelf(shelves, name)}.`);
            await onSave(next);
            onChoose(findShelf(next, name) ?? '');
            close();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
          }}
        >
          <label>
            <span className="muted">New name for {chosen}</span>
            <input className="field field--inline" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
          </label>
          <button className="btn btn--primary" type="submit">
            Save name
          </button>
          <button className="btn btn--ghost" type="button" onClick={close}>
            Cancel
          </button>
          {problem && <span role="alert">{problem}</span>}
        </form>
      )}

      {chosen && mode.kind === 'remove' && (
        <p className="shelf-form" role="alert">
          <span>Remove the shelf {chosen}? Its books stay in your library.</span>
          <button
            className="btn"
            onClick={async () => {
              await onSave(removeShelf(shelves, chosen));
              onChoose('');
              close();
            }}
          >
            Remove shelf
          </button>
          <button className="btn btn--ghost" onClick={close} autoFocus>
            Keep it
          </button>
        </p>
      )}

      {chosen && mode.kind === 'none' && (
        <p className="shelf-manage">
          <button
            className="link"
            onClick={() => {
              setName(chosen);
              setProblem('');
              setMode({ kind: 'rename' });
            }}
          >
            Rename shelf
          </button>
          <button className="link" onClick={() => setMode({ kind: 'remove' })}>
            Remove shelf
          </button>
        </p>
      )}
    </div>
  );
}

/** On the open book: the shelves it's on, and a short checklist to change them. */
export function BookShelves({ bookId }: { bookId: string }) {
  const { shelves, save } = useShelves();
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const mine = shelvesOf(shelves, bookId);

  const shut = useCallback(() => {
    setOpen(false);
    setAdding(false);
    toggle.current?.focus();
  }, []);

  // Close the checklist on a tap or click outside it, or with Escape.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node) && e.target !== toggle.current) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      shut();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open, shut]);

  return (
    <div className="book-shelves">
      {mine.length > 0 && <span className="muted">Shelves:</span>}
      {mine.map((n) => (
        <span key={n} className="book-shelf">
          {n}
          <button
            className="book-shelf__off"
            aria-label={`Take off the shelf ${n}`}
            title={`Take off ${n}`}
            onClick={() => void save(setOnShelf(shelves, bookId, n, false))}
          >
            ×
          </button>
        </span>
      ))}
      <button
        ref={toggle}
        className="link"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          setAdding(!shelves.names.length);
          setName('');
        }}
      >
        Add to a shelf
      </button>
      {open && (
        <div ref={box} className="shelf-pick" role="group" aria-label="Shelves for this book">
          {shelves.names.map((n, i) => (
            <label key={n} className="shelf-pick__row">
              <input
                type="checkbox"
                checked={mine.includes(n)}
                onChange={(e) => void save(setOnShelf(shelves, bookId, n, e.target.checked))}
                autoFocus={i === 0}
              />{' '}
              {n}
            </label>
          ))}
          {adding ? (
            <form
              className="shelf-pick__new"
              onSubmit={(e) => {
                e.preventDefault();
                if (!tidyName(name)) return;
                void save(setOnShelf(shelves, bookId, name, true));
                setName('');
                setAdding(false);
                window.setTimeout(() => more.current?.focus(), 0);
              }}
            >
              <input
                className="field field--inline"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="New shelf name"
                aria-label="New shelf name"
                maxLength={60}
                autoFocus
              />
              <button className="btn btn--primary" type="submit">
                Add
              </button>
            </form>
          ) : (
            <button ref={more} className="link shelf-pick__more" onClick={() => setAdding(true)}>
              New shelf…
            </button>
          )}
          <button className="btn btn--ghost shelf-pick__done" onClick={shut}>
            Done
          </button>
        </div>
      )}
    </div>
  );
}

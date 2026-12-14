import { useMemo, useState } from 'react';
import type { StoredBook } from '../lib/types';
import { figuresTable, type Figure, type FigureKind } from '../lib/figures';

const PAGE = 150;
const FILTERS: { id: 'all' | FigureKind; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'money', label: 'Money' },
  { id: 'percent', label: 'Percentages' },
  { id: 'date', label: 'Dates' },
  { id: 'quantity', label: 'Counts' },
];
const NAMES: Record<FigureKind, [string, string]> = {
  money: ['sum of money', 'sums of money'],
  percent: ['percentage', 'percentages'],
  date: ['date', 'dates'],
  quantity: ['count', 'counts'],
};
const n = (k: number, [one, many]: [string, string]) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers and some embedded views: copy through a hidden text box.
    const box = document.createElement('textarea');
    box.value = text;
    box.setAttribute('readonly', '');
    box.style.position = 'fixed';
    box.style.opacity = '0';
    document.body.appendChild(box);
    box.select();
    const ok = document.execCommand('copy');
    box.remove();
    return ok;
  }
}

/** The drawer's figures tab: every sum of money, percentage, date and count in the document, by section. */
export function FiguresPanel({ book, figs, onJumpTo }: { book: StoredBook; figs: Figure[]; onJumpTo: (index: number) => void }) {
  const [filter, setFilter] = useState<'all' | FigureKind>('all');
  const [shown, setShown] = useState(PAGE);
  const [copied, setCopied] = useState('');
  const counts = useMemo(() => {
    const c: Record<FigureKind, number> = { money: 0, percent: 0, date: 0, quantity: 0 };
    for (const f of figs) c[f.kind]++;
    return c;
  }, [figs]);
  const list = useMemo(() => (filter === 'all' ? figs : figs.filter((f) => f.kind === filter)), [figs, filter]);
  const groups = useMemo(() => {
    const out: { chapter: number; figs: Figure[]; total: number }[] = [];
    const totals = new Map<number, number>();
    for (const f of list) totals.set(f.chapter, (totals.get(f.chapter) ?? 0) + 1);
    for (const f of list.slice(0, shown)) {
      const last = out[out.length - 1];
      if (last?.chapter === f.chapter) last.figs.push(f);
      else out.push({ chapter: f.chapter, figs: [f], total: totals.get(f.chapter) ?? 0 });
    }
    return out;
  }, [list, shown]);
  const title = (c: number) => book.chapters[c]?.title ?? `Section ${c + 1}`;
  const kinds = (Object.keys(counts) as FigureKind[]).filter((k) => counts[k] > 0);

  const copy = async () => {
    const ok = await copyText(figuresTable(list, title));
    setCopied(
      ok
        ? `Copied ${n(list.length, ['figure', 'figures'])} as a table. Paste it into Excel or any spreadsheet.`
        : 'Matilda couldn’t reach the clipboard. Try again, or allow clipboard access for this site.',
    );
  };

  return (
    <div className="figures">
      <p className="figures__sum muted">
        {n(figs.length, ['figure', 'figures'])}: {kinds.map((k) => n(counts[k], NAMES[k])).join(', ')}.
      </p>
      <div className="figures__bar">
        <div className="figures__chips" role="group" aria-label="Show figures">
          {FILTERS.filter((x) => x.id === 'all' || counts[x.id] > 0).map((x) => (
            <button
              key={x.id}
              type="button"
              className={`tag ${filter === x.id ? 'is-on' : ''}`}
              aria-pressed={filter === x.id}
              onClick={() => {
                setFilter(x.id);
                setShown(PAGE);
                setCopied('');
              }}
            >
              {x.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn--sm" onClick={() => void copy()}>
          Copy as table
        </button>
      </div>
      <p className="figures__copied muted" role="status">
        {copied}
      </p>
      {groups.map((g) => (
        <section key={`${g.chapter}-${g.figs[0].index}`} className="search__group">
          <h3 className="search__ch">
            {title(g.chapter)} <span className="search__n">{g.total}</span>
          </h3>
          <ul className="search__results">
            {g.figs.map((f, i) => (
              <li key={`${f.index}-${i}`}>
                <button onClick={() => onJumpTo(f.index)}>
                  <span className="search__snip">
                    {f.before}
                    <mark>{f.text}</mark>
                    {f.after}
                  </span>
                  {f.page && <span className="search__pg">page {f.page}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {list.length > shown && (
        <button className="btn btn--sm search__more" onClick={() => setShown((k) => k + PAGE * 2)}>
          Show more figures
        </button>
      )}
    </div>
  );
}

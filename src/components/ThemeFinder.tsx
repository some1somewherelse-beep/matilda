import { useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import type { Passage } from '../lib/ai';
import { aiKeys, hasAi } from '../lib/settings';
import { chapterText, type Tokenized } from '../lib/rsvp';
import { matchQuote } from '../lib/locate';
import { addQuote, uid } from '../lib/storage';
import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';

type Found = Passage & { index: number };
type Result = { busy?: boolean; found?: Found[]; dropped?: number; error?: string; scope?: string };

// The last search for each book, kept while the app is open so closing the panel doesn't lose it.
const last = new Map<string, { theme: string; st: Result }>();

/** Find passages on a theme in the chapters read so far, checked word for word against the book. */
export function ThemeFinder({
  book,
  tk,
  current,
  settings,
  onJumpTo,
}: {
  book: StoredBook;
  tk: Tokenized;
  current: number;
  settings: Settings;
  onJumpTo: (i: number) => void;
}) {
  const [theme, setTheme] = useState(() => last.get(book.id)?.theme ?? '');
  const [st, setStRaw] = useState<Result>(() => last.get(book.id)?.st ?? {});
  const setSt = (r: Result) => {
    setStRaw(r);
    if (!r.busy) last.set(book.id, { theme, st: r });
  };
  const [saved, setSaved] = useState<Set<number>>(new Set());
  const work = useAiWork(settings.aiProvider);
  const small = settings.aiProvider === 'local' || settings.aiProvider === 'ollama';

  const run = async () => {
    const t = theme.trim();
    if (!t) return;
    setSt({ busy: true });
    setSaved(new Set());
    try {
      // Big cloud models read every chapter so far; open-source models read the current chapter.
      const budget = small ? (settings.aiProvider === 'local' ? 2000 : 14000) : settings.aiProvider === 'claude' ? 100000 : 150000;
      const chosen: { title: string; text: string }[] = [];
      let used = 0;
      for (let c = small ? current : 0; c <= current; c++) {
        let text = chapterText(book.chapters[c]);
        const n = text.split(/\s+/).length;
        if (used + n > budget) {
          if (!small) break;
          text = text.split(/\s+/).slice(0, budget).join(' ');
        }
        chosen.push({ title: book.chapters[c].title, text });
        used += Math.min(n, budget);
      }
      const { findPassages } = await import('../lib/ai');
      const raw = await findPassages(aiKeys(settings), book, t, chosen);
      const end = tk.chapterStart[current + 1] ?? tk.tokens.length;
      const found: Found[] = [];
      for (const p of raw) {
        // Shown and saved in the book's own words, once every word has matched.
        const m = matchQuote(tk, p.quote, small ? tk.chapterStart[current] : 0, end);
        if (m && !found.some((f) => f.index === m.start)) found.push({ ...p, quote: m.text, index: m.start });
      }
      found.sort((a, b) => a.index - b.index);
      setSt({
        found,
        dropped: raw.length - found.length,
        scope: small ? 'this chapter' : chosen.length === current + 1 ? 'the chapters you’ve read' : `the first ${chosen.length} chapters`,
      });
    } catch (e) {
      setSt({ error: (e as Error).message });
    }
  };

  if (!hasAi(settings))
    return (
      <div className="finder">
        <h3>Find passages on a theme</h3>
        <p className="muted">
          <button className="link" onClick={openAiSettings}>
            Add a free AI key in Settings
          </button>{' '}
          to find passages about a theme, with exact quotations.
        </p>
      </div>
    );

  return (
    <div className="finder">
      <h3>Find passages on a theme</h3>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <input
          className="field"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
          placeholder="For example: hospitality, disguise, grief"
          aria-label="Theme to find"
        />
        <button className="btn" type="submit" disabled={st.busy || !theme.trim()}>
          {st.busy ? (work ?? 'Searching…') : 'Find'}
        </button>
      </form>
      {st.error && <p className="hint hint--error">{st.error}</p>}
      {st.found && (
        <>
          <p className="hint">
            {st.found.length
              ? `${st.found.length} passage${st.found.length === 1 ? '' : 's'} from ${st.scope}, each checked word for word against the book.`
              : `Nothing on that in ${st.scope}.`}
            {st.dropped
              ? ` ${st.dropped} more ${st.dropped === 1 ? 'was' : 'were'} left out because ${st.dropped === 1 ? 'it' : 'they'} didn’t match the text exactly.`
              : ''}
          </p>
          <ol className="finder__list">
            {st.found.map((f) => (
              <li key={f.index}>
                <blockquote>{f.quote}</blockquote>
                <p className="finder__why">{f.why}</p>
                <p className="finder__tools">
                  <button className="link" onClick={() => onJumpTo(f.index)}>
                    Go there ({book.chapters[tk.tokens[f.index].chapter].title}
                    {tk.tokens[f.index].page ? `, p. ${tk.tokens[f.index].page}` : ''})
                  </button>
                  <button
                    className="link"
                    disabled={saved.has(f.index)}
                    onClick={async () => {
                      const tok = tk.tokens[f.index];
                      await addQuote({
                        id: uid(),
                        bookId: book.id,
                        bookTitle: book.title,
                        author: book.author,
                        chapterTitle: book.chapters[tok.chapter].title,
                        text: f.quote,
                        createdAt: Date.now(),
                        page: tok.page,
                        at: f.index,
                        tags: [theme.trim().toLowerCase()],
                      });
                      setSaved((s) => new Set(s).add(f.index));
                    }}
                  >
                    {saved.has(f.index) ? 'Saved' : 'Save to notebook'}
                  </button>
                </p>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

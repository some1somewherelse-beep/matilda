import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { useEffect, useState } from 'react';
import { aiKeys, hasAi } from '../lib/settings';
import type { Settings, StoredBook } from '../lib/types';
import type { Tracker } from '../lib/ai';
import { useAi } from '../hooks/useAi';
import { getAi } from '../lib/storage';
import { chapterText } from '../lib/rsvp';

/** Who does the work, named as the reader chose it. */
const AI_NAME: Record<string, string> = { gemini: 'Gemini', claude: 'Claude', local: 'The model on this device', ollama: 'Your Ollama model' };

/** Characters and themes, chapter by chapter, with a running whole-book view. */
export function TrackerPanel({
  book,
  current,
  settings,
  onPerson,
}: {
  book: StoredBook;
  current: number;
  settings: Settings;
  onOpenSettings?: () => void;
  /** Open someone's character profile. */
  onPerson?: (name: string) => void;
}) {
  const who = (name: string) =>
    onPerson ? (
      <button className="link tracker__who" onClick={() => onPerson(name)} aria-label={`${name}: open profile`}>
        {name}
      </button>
    ) : (
      name
    );
  const work = useAiWork(settings.aiProvider);
  const [chapter, setChapter] = useState(current);
  const [view, setView] = useState<'chapter' | 'book'>('chapter');
  useEffect(() => setChapter(current), [current]);
  const c = book.chapters[chapter];
  const ai = useAi<Tracker>('tracker', book.id, chapter, async (signal) => {
    const { trackChapter } = await import('../lib/ai');
    return trackChapter(aiKeys(settings), book, c.title, chapterText(c), signal);
  });

  // Every chapter tracked so far, for the whole-book view.
  const [all, setAll] = useState<(Tracker | undefined)[]>([]);
  useEffect(() => {
    if (view !== 'book') return;
    void Promise.all(book.chapters.map((_, i) => getAi<Tracker>('tracker', book.id, i))).then(setAll);
  }, [view, book, ai.data]);

  const people = new Map<string, { name: string; seen: { ch: number; note: string }[] }>();
  const motifs = new Map<string, { motif: string; seen: number[] }>();
  all.forEach((t, ch) => {
    t?.characters.forEach((x) => {
      const k = x.name.toLowerCase();
      const e = people.get(k) ?? { name: x.name, seen: [] };
      e.seen.push({ ch, note: x.note });
      people.set(k, e);
    });
    t?.motifs.forEach((x) => {
      const k = x.motif.toLowerCase();
      const e = motifs.get(k) ?? { motif: x.motif, seen: [] };
      e.seen.push(ch);
      motifs.set(k, e);
    });
  });
  const tracked = all.filter(Boolean).length;

  return (
    <div className="tracker">
      <div className="seg" role="radiogroup">
        <button role="radio" aria-checked={view === 'chapter'} className={view === 'chapter' ? 'is-on' : ''} onClick={() => setView('chapter')}>
          By chapter
        </button>
        <button role="radio" aria-checked={view === 'book'} className={view === 'book' ? 'is-on' : ''} onClick={() => setView('book')}>
          Whole book
        </button>
      </div>

      {view === 'chapter' ? (
        <>
          <select className="field" value={chapter} onChange={(e) => setChapter(Number(e.target.value))} aria-label="Chapter">
            {book.chapters.map((ch, i) => (
              <option key={i} value={i}>
                {ch.title}
              </option>
            ))}
          </select>
          {ai.data ? (
            <>
              <h4>Characters</h4>
              {ai.data.characters.length === 0 && <p className="muted">No one in particular.</p>}
              <dl className="tracker__list">
                {ai.data.characters.map((x) => (
                  <div key={x.name}>
                    <dt>{who(x.name)}</dt>
                    <dd>{x.note}</dd>
                  </div>
                ))}
              </dl>
              <h4>Themes and motifs</h4>
              <dl className="tracker__list">
                {ai.data.motifs.map((x) => (
                  <div key={x.motif}>
                    <dt>{x.motif}</dt>
                    <dd>{x.note}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : !hasAi(settings) ? (
            <button className="link" onClick={openAiSettings}>
              Add a free AI key in Settings to track characters and themes
            </button>
          ) : (
            <>
              <p className="muted">
                {AI_NAME[settings.aiProvider] ?? 'Matilda’s AI'} notes who appears in this chapter and what themes run through it. Notes are kept with the book.
              </p>
              <button className="btn" disabled={ai.busy} onClick={() => void ai.start()}>
                {ai.busy ? (work ?? 'Reading the chapter…') : 'Track this chapter'}
              </button>
            </>
          )}
          {ai.error && <p className="error">{ai.error}</p>}
        </>
      ) : tracked === 0 ? (
        <p className="muted">Track a chapter or two and the whole cast and its themes build up here.</p>
      ) : (
        <>
          <p className="muted">
            From {tracked} of {book.chapters.length} chapters.
          </p>
          <h4>Characters</h4>
          <dl className="tracker__list">
            {[...people.values()]
              .sort((a, b) => b.seen.length - a.seen.length)
              .map((x) => (
                <div key={x.name}>
                  <dt>
                    {who(x.name)} <span className="tracker__count">{x.seen.length === 1 ? '1 chapter' : `${x.seen.length} chapters`}</span>
                  </dt>
                  {x.seen.map((s) => (
                    <dd key={s.ch}>
                      <span className="tracker__ch">{book.chapters[s.ch].title}.</span> {s.note}
                    </dd>
                  ))}
                </div>
              ))}
          </dl>
          <h4>Themes and motifs</h4>
          <ul className="tracker__motifs">
            {[...motifs.values()]
              .sort((a, b) => b.seen.length - a.seen.length)
              .map((x) => (
                <li key={x.motif}>
                  {x.motif} <span className="tracker__count">{x.seen.map((ch) => ch + 1).join(', ')}</span>
                </li>
              ))}
          </ul>
        </>
      )}
    </div>
  );
}

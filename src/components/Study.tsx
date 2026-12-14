import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { aiKeys, hasAi } from '../lib/settings';
import type { BookMeta, Quote, Settings, StoredBook } from '../lib/types';
import type { Allusion, CloseReading, ContextCard, Gloss, LensReading, SeminarBrief } from '../lib/ai';
import { useAi } from '../hooks/useAi';
import { addQuote, loadBook, uid, updateQuote } from '../lib/storage';
import { chapterText, tokenize } from '../lib/rsvp';
import { quoteInText } from '../lib/locate';
import {
  cloze,
  isDue,
  matchPassage,
  nextPassage,
  passageFrom,
  passageKey,
  passageLines,
  passageParas,
  passageText,
  prevPassage,
  schedule,
  unitAt,
  type Grade,
  type Passage,
} from '../lib/study';
import { citation, download, quotesDocx, quotesMarkdown } from '../lib/export';
import { Icon } from './Icon';
import { Memorise } from './Memorise';
import { LensPicker, LensView } from './Lens';

type Tool = 'close' | 'glossary' | 'allusions' | 'metre' | 'seminar' | 'context' | 'compare' | 'quotes' | 'cards' | 'learn';

const TOOLS: { id: Tool; label: string; group: string }[] = [
  { id: 'close', label: 'Close reading', group: 'This passage' },
  { id: 'glossary', label: 'Glossary', group: 'This passage' },
  { id: 'allusions', label: 'Allusions', group: 'This passage' },
  { id: 'metre', label: 'Metre', group: 'This passage' },
  { id: 'compare', label: 'Translations', group: 'This passage' },
  { id: 'seminar', label: 'Seminar prep', group: 'This chapter' },
  { id: 'context', label: 'Critical context', group: 'This book' },
  { id: 'quotes', label: 'Themes', group: 'Your quotes' },
  { id: 'cards', label: 'Flashcards', group: 'Your quotes' },
  { id: 'learn', label: 'Learn by heart', group: 'Your quotes' },
];

interface Props {
  book: StoredBook;
  index: number;
  books: BookMeta[];
  quotes: Quote[];
  settings: Settings;
  fromReader: boolean;
  onBack: () => void;
  onRead: (index: number) => void;
  onOpenSettings: () => void;
  onQuotesChanged: () => void;
}

export function Study(p: Props) {
  const { book, settings } = p;
  const chapters = book.chapters;
  const tk = useMemo(() => tokenize(chapters), [chapters]);
  const [passage, setPassage] = useState<Passage>(() => {
    const t = tk.tokens[Math.min(p.index, tk.tokens.length - 1)];
    if (!t) return passageFrom(chapters, 0, 0);
    const local = t.para - tk.paras.findIndex((x) => x.chapter === t.chapter);
    return passageFrom(chapters, t.chapter, unitAt(chapters[t.chapter], local, p.index - tk.paraStart[t.para]));
  });
  const [tool, setTool] = useState<Tool>(() => (localStorage.getItem('matilda:study-tool') as Tool) || 'close');
  useEffect(() => localStorage.setItem('matilda:study-tool', tool), [tool]);

  const keys = aiKeys(settings);
  const ref = { title: book.title, author: book.author };
  const chapterTitle = chapters[passage.chapter].title;
  const text = passageText(chapters, passage);
  const scope = passageKey(passage);

  // Passage tools share caching by passage.
  const close = useAi<CloseReading>('close', book.id, scope, async (signal) => (await import('../lib/ai')).closeReading(keys, ref, chapterTitle, text, signal));
  const gloss = useAi<Gloss[]>('glossary', book.id, scope, async (signal) => (await import('../lib/ai')).glossary(keys, ref, chapterTitle, text, signal));
  const allu = useAi<Allusion[]>('allusions', book.id, scope, async (signal) => (await import('../lib/ai')).allusions(keys, ref, chapterTitle, text, signal));
  const metre = useAi<{ lines: { marked: string; note: string }[]; summary: string }>('metre', book.id, scope, async (signal) =>
    (await import('../lib/ai')).scanMetre(keys, ref, chapterTitle, passageLines(chapters, passage), signal),
  );

  // The close reading tool can read through a critical lens instead.
  const [lens, setLens] = useState(() => localStorage.getItem('matilda:study-lens') ?? '');
  useEffect(() => localStorage.setItem('matilda:study-lens', lens), [lens]);
  const lensAi = useAi<LensReading>('lens', book.id, `${scope}:${lens.toLowerCase()}`, async (signal) =>
    (await import('../lib/ai')).lensReading(keys, ref, chapterTitle, text, lens, signal),
  );

  // Highlights in the passage for the tool in view.
  const [activeTerm, setActiveTerm] = useState<string | null>(null);
  useEffect(() => setActiveTerm(null), [scope, tool]);
  const marks: { text: string; kind: string; note: string }[] =
    tool === 'glossary'
      ? (gloss.data ?? []).map((g) => ({ text: g.term, kind: 'gloss', note: g.meaning }))
      : tool === 'allusions'
        ? (allu.data ?? []).map((a) => ({ text: a.quote, kind: 'allusion', note: `${a.source}. ${a.explanation}` }))
        : tool === 'close' && lens
          ? (lensAi.data?.observations ?? []).map((n) => ({ text: n.quote, kind: 'device', note: n.comment }))
          : tool === 'close'
            ? (close.data?.notes ?? []).map((n) => ({ text: n.quote, kind: 'device', note: `${n.device}. ${n.comment}` }))
            : [];

  // Save a selection from the passage as a quote.
  const passageRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState('');
  // Where the selection starts: the paragraph (or verse slice) and the line within it, for its page.
  const selAt = useRef<{ unit: number; line: number } | null>(null);
  useEffect(() => {
    const onSel = () => {
      const s = window.getSelection();
      const inside = s && s.rangeCount && passageRef.current?.contains(s.getRangeAt(0).commonAncestorContainer);
      if (inside) {
        const n = s!.getRangeAt(0).startContainer;
        const el = n instanceof Element ? n : n.parentElement;
        const u = el?.closest<HTMLElement>('[data-u]');
        const l = el?.closest<HTMLElement>('[data-l]');
        selAt.current = u ? { unit: Number(u.dataset.u), line: l ? Number(l.dataset.l) : 0 } : null;
      }
      setSelection(inside ? s!.toString().trim() : '');
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);
  const [saved, setSaved] = useState('');
  const saveSelection = async () => {
    const paras = passageParas(chapters, passage);
    // Long verse runs across pages: cite the page of the line the selection starts on.
    const at = selAt.current;
    const unit = at ? paras[at.unit] : paras.find((x) => x.text.includes(selection.slice(0, 30)));
    const page = (unit && at ? unit.linePages?.[at.line] : undefined) ?? unit?.page ?? paras[0]?.page;
    await addQuote({ id: uid(), bookId: book.id, bookTitle: book.title, author: book.author, chapterTitle, text: selection, createdAt: Date.now(), page });
    window.getSelection()?.removeAllRanges();
    setSaved('Quote saved');
    window.setTimeout(() => setSaved(''), 2000);
    p.onQuotesChanged();
  };

  const first = passageParas(chapters, passage)[0];
  const readIndex = (tk.paraStart[tk.paras.findIndex((x) => x.chapter === passage.chapter) + (first?.para ?? 0)] ?? 0) + (first?.wordFrom ?? 0);
  const go = (q: Passage | null) => {
    if (!q) return;
    setPassage(q);
    passageRef.current?.scrollTo({ top: 0 });
  };

  // Compare translations needs the other book loaded.
  const [otherId, setOtherId] = useState(() => localStorage.getItem(`matilda:compare:${book.id}`) ?? '');
  const [other, setOther] = useState<StoredBook | null>(null);
  const [otherShift, setOtherShift] = useState(0);
  useEffect(() => {
    if (!otherId) return setOther(null);
    localStorage.setItem(`matilda:compare:${book.id}`, otherId);
    void loadBook(otherId).then(setOther);
  }, [otherId, book.id]);
  useEffect(() => setOtherShift(0), [scope]);
  const otherPassage = useMemo(() => {
    if (!other) return null;
    let q: Passage | null = matchPassage(chapters, passage, other.chapters);
    for (let i = 0; i < Math.abs(otherShift) && q; i++) q = otherShift > 0 ? nextPassage(other.chapters, q) : prevPassage(other.chapters, q);
    return q;
  }, [other, chapters, passage, otherShift]);

  const comparing = tool === 'compare' && other && otherPassage;

  return (
    <div className="study">
      <header className="reader__bar">
        <button className="btn btn--ghost" onClick={p.onBack}>
          <Icon name="back" /> <span className="hide-sm">{p.fromReader ? 'Back to reading' : 'Library'}</span>
        </button>
        <div className="reader__where">
          <span className="reader__title">{book.title}</span>
        </div>
        <div className="reader__tools">
          <button className="btn btn--ghost" onClick={() => p.onRead(readIndex)} title="Read from this passage" aria-label="Read from here">
            <Icon name="play" /> <span className="hide-sm">Read from here</span>
          </button>
          <button className="btn btn--ghost" onClick={p.onOpenSettings} aria-label="Settings">
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <nav className="study__tools" aria-label="Study tools">
        {TOOLS.map((t, i) => (
          <span key={t.id} className="study__toolwrap">
            {(i === 0 || TOOLS[i - 1].group !== t.group) && <span className="study__group">{t.group}</span>}
            <button className={`study__tool ${tool === t.id ? 'is-on' : ''}`} aria-pressed={tool === t.id} onClick={() => setTool(t.id)}>
              {t.label}
            </button>
          </span>
        ))}
      </nav>

      <main className={`study__desk ${tool === 'quotes' || tool === 'cards' || tool === 'learn' || tool === 'context' ? 'study__desk--notes' : ''}`}>
        <h1 className="sr-only">Study: {book.title}</h1>
        <section className="study__page" aria-label="Passage">
          <div className="study__nav">
            <select
              className="field field--inline"
              value={passage.chapter}
              onChange={(e) => go(passageFrom(chapters, Number(e.target.value), 0))}
              aria-label="Chapter"
            >
              {chapters.map((c, i) => (
                <option key={i} value={i}>
                  {c.title}
                </option>
              ))}
            </select>
            <span className="study__arrows">
              <button
                className="btn btn--ghost"
                onClick={() => go(prevPassage(chapters, passage))}
                disabled={passage.chapter === 0 && passage.start === 0}
                aria-label="Previous passage"
              >
                <Icon name="rewind" />
              </button>
              <button className="btn btn--ghost" onClick={() => go(nextPassage(chapters, passage))} aria-label="Next passage">
                <Icon name="forward" />
              </button>
            </span>
          </div>
          <div className="study__text" ref={passageRef} tabIndex={0} aria-label="Passage text">
            <PassageText paras={passageParas(chapters, passage)} marks={marks} active={activeTerm} onPick={setActiveTerm} />
          </div>
          <div className="study__foot">
            {selection ? (
              <button className="btn" onClick={() => void saveSelection()}>
                <Icon name="quote" /> Save selection as a quote
              </button>
            ) : (
              <span className="muted">{saved || 'Select words in the passage to save them as a quote.'}</span>
            )}
          </div>
        </section>

        <section className="study__notes" aria-label="Notes">
          {tool === 'close' && (
            <>
              <LensPicker lens={lens} onChange={setLens} />
              {lens ? (
                <AiBlock
                  ai={lensAi}
                  settings={settings}
                  onOpenSettings={p.onOpenSettings}
                  intro={`This passage through a lens (${lens.toLowerCase()}): a short reading, observations tied to its exact words, a counter-reading, and the terms used.`}
                  action="Read it through this lens"
                >
                  {lensAi.data && (
                    <LensView
                      data={lensAi.data}
                      lens={lens}
                      book={book}
                      tk={tk}
                      chapter={passage.chapter}
                      active={activeTerm}
                      onActive={setActiveTerm}
                      onSaved={p.onQuotesChanged}
                    />
                  )}
                </AiBlock>
              ) : (
                <AiBlock
                  ai={close}
                  settings={settings}
                  onOpenSettings={p.onOpenSettings}
                  intro="Notes on imagery, sound, syntax, rhetorical devices and rhythm in this passage."
                  action="Read this passage closely"
                >
                  {close.data && (
                    <>
                      <p className="study__lede">{close.data.overview}</p>
                      <dl className="notes">
                        {close.data.notes.map((n, i) => (
                          <div
                            key={i}
                            className={activeTerm === n.quote ? 'is-active' : ''}
                            onMouseEnter={() => setActiveTerm(n.quote)}
                            onMouseLeave={() => setActiveTerm(null)}
                          >
                            <dt>{n.device}</dt>
                            <dd>
                              <q>{n.quote}</q> {n.comment}
                            </dd>
                          </div>
                        ))}
                      </dl>
                      <h4>Rhythm</h4>
                      <p>{close.data.metre}</p>
                    </>
                  )}
                </AiBlock>
              )}
            </>
          )}

          {tool === 'glossary' && (
            <AiBlock
              ai={gloss}
              settings={settings}
              onOpenSettings={p.onOpenSettings}
              intro="Archaic, unusual and specialist words in this passage, underlined in the text. Tap one to see what it means."
              action="Find unusual words"
            >
              {gloss.data &&
                (gloss.data.length === 0 ? (
                  <p className="muted">Nothing here needs a gloss.</p>
                ) : (
                  <dl className="notes">
                    {gloss.data.map((g, i) => (
                      <div key={i} className={activeTerm === g.term ? 'is-active' : ''} onClick={() => setActiveTerm(g.term)}>
                        <dt>{g.term}</dt>
                        <dd>{g.meaning}</dd>
                      </div>
                    ))}
                  </dl>
                ))}
            </AiBlock>
          )}

          {tool === 'allusions' && (
            <AiBlock
              ai={allu}
              settings={settings}
              onOpenSettings={p.onOpenSettings}
              intro="Biblical, classical, literary and historical references in this passage."
              action="Spot allusions"
            >
              {allu.data &&
                (allu.data.length === 0 ? (
                  <p className="muted">No clear allusions in this passage.</p>
                ) : (
                  <dl className="notes">
                    {allu.data.map((a, i) => (
                      <div
                        key={i}
                        className={activeTerm === a.quote ? 'is-active' : ''}
                        onMouseEnter={() => setActiveTerm(a.quote)}
                        onMouseLeave={() => setActiveTerm(null)}
                      >
                        <dt>
                          <q>{a.quote}</q>
                        </dt>
                        <dd>
                          <strong>{a.source}.</strong> {a.explanation}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ))}
            </AiBlock>
          )}

          {tool === 'metre' && (
            <AiBlock
              ai={metre}
              settings={settings}
              onOpenSettings={p.onOpenSettings}
              intro={
                passageParas(chapters, passage).some((x) => x.verse)
                  ? 'Each line scanned, with stressed syllables marked and feet divided.'
                  : 'This passage is prose, so each sentence is scanned for its rhythm instead of its metre.'
              }
              action="Scan the lines"
            >
              {metre.data && (
                <>
                  <ol className="scansion">
                    {metre.data.lines.map((l, i) => (
                      <li key={i}>
                        <span className="scansion__line">
                          <Scansion marked={l.marked} />
                        </span>
                        {l.note && <span className="scansion__note">{l.note}</span>}
                      </li>
                    ))}
                  </ol>
                  <p>{metre.data.summary}</p>
                  <p className="muted">Stressed syllables are marked; a bar divides the feet.</p>
                </>
              )}
            </AiBlock>
          )}

          {tool === 'compare' && (
            <div className="compare">
              <label className="stack">
                <span>Compare with</span>
                <select className="field" value={otherId} onChange={(e) => setOtherId(e.target.value)}>
                  <option value="">Choose another book on your shelf</option>
                  {p.books
                    .filter((b) => b.id !== book.id)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.title}
                        {b.author ? `, ${b.author}` : ''}
                      </option>
                    ))}
                </select>
              </label>
              {p.books.length < 2 && (
                <p className="muted">Add a second translation of this book to your shelf, then pick it here to read the two side by side.</p>
              )}
              {comparing && (
                <>
                  <div className="compare__head">
                    <span className="compare__where">{other!.chapters[otherPassage!.chapter].title}</span>
                    <span>
                      <button className="link" onClick={() => setOtherShift((n) => n - 1)}>
                        Earlier
                      </button>{' '}
                      <button className="link" onClick={() => setOtherShift((n) => n + 1)}>
                        Later
                      </button>
                    </span>
                  </div>
                  <div className="study__text study__text--other" tabIndex={0} aria-label="Other translation">
                    <PassageText paras={passageParas(other!.chapters, otherPassage!)} marks={[]} active={null} onPick={() => {}} />
                  </div>
                  <p className="muted">Matched by book or chapter number, then by how far through it you are. Use Earlier and Later to line them up exactly.</p>
                </>
              )}
            </div>
          )}

          {tool === 'seminar' && <SeminarTool book={book} chapter={passage.chapter} settings={settings} onOpenSettings={p.onOpenSettings} />}
          {tool === 'context' && <ContextTool book={book} settings={settings} onOpenSettings={p.onOpenSettings} />}
          {tool === 'quotes' && <QuotesTool book={book} quotes={p.quotes} onChanged={p.onQuotesChanged} />}
          {tool === 'cards' && <Flashcards book={book} quotes={p.quotes} onChanged={p.onQuotesChanged} />}
          {tool === 'learn' && <Memorise book={book} quotes={p.quotes} onChanged={p.onQuotesChanged} />}
        </section>
      </main>
    </div>
  );
}

/* ---------- Passage rendering with highlights ---------- */

function PassageText({
  paras,
  marks,
  active,
  onPick,
}: {
  paras: StoredBook['chapters'][number]['paras'];
  marks: { text: string; kind: string; note: string }[];
  active: string | null;
  onPick: (t: string | null) => void;
}) {
  const usable = marks.filter((m) => m.text && m.text.length > 1).sort((a, b) => b.text.length - a.text.length);
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const re = usable.length ? new RegExp(`(${usable.map((m) => esc(m.text)).join('|')})`, 'gi') : null;
  const find = (s: string) => usable.find((m) => m.text.toLowerCase().replace(/\s+/g, ' ') === s.toLowerCase().replace(/\s+/g, ' '));
  // Which copy of a term has its gloss open: by position, so a repeated word opens only where it was tapped.
  const [openAt, setOpenAt] = useState<string | null>(null);
  useEffect(() => {
    if (active === null) setOpenAt(null);
  }, [active]);

  const render = (text: string, key: string): ReactNode[] => {
    if (!re) return [text];
    const out: ReactNode[] = [];
    const seen = new Set<string>();
    text.split(re).forEach((part, i) => {
      const m = i % 2 === 1 ? find(part) : undefined;
      if (!m) return out.push(part);
      // Mark each term once per paragraph, so repeated words don't clutter the page.
      if (m.kind === 'gloss' && seen.has(m.text)) return out.push(part);
      seen.add(m.text);
      const at = `${key}-${i}`;
      const on = active === m.text;
      const open = on && openAt === at && m.kind === 'gloss';
      out.push(
        <span key={at} className={`mark mark--${m.kind} ${on ? 'is-active' : ''}`}>
          <button
            type="button"
            onClick={() => {
              const close = on && openAt === at;
              setOpenAt(close ? null : at);
              onPick(close ? null : m.text);
            }}
            aria-expanded={m.kind === 'gloss' ? open : on}
          >
            {part}
          </button>
          {open && <GlossPop note={m.note} />}
        </span>,
      );
    });
    return out;
  };

  return (
    <>
      {paras.map((para, i) =>
        para.heading ? (
          <h2 key={i} className="study__heading" data-u={i}>
            {para.text}
          </h2>
        ) : para.verse ? (
          <p key={i} className="study__verse" data-u={i}>
            {para.text.split('\n').map((l, j) => (
              <span key={j} className="pv__line" data-l={j}>
                {render(l, `${i}-${j}`)}
              </span>
            ))}
          </p>
        ) : (
          <p key={i} data-u={i}>
            {render(para.text, String(i))}
          </p>
        ),
      )}
    </>
  );
}

/** A gloss under its word, nudged left so it stays inside the passage box. */
function GlossPop({ note }: { note: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.closest('.study__text');
    if (!el || !box) return;
    el.style.left = '0px';
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const pad = 8;
    const over = r.right - (b.right - pad);
    if (over > 0) el.style.left = `${-Math.min(over, r.left - (b.left + pad))}px`;
    el.scrollIntoView?.({ block: 'nearest' });
  }, [note]);
  return (
    <span ref={ref} className="mark__pop" role="note">
      {note}
    </span>
  );
}

function Scansion({ marked }: { marked: string }) {
  const parts = marked.split(/([A-Z’'À-Þ]{1,}(?:[A-Z’'À-Þ]*))/);
  return (
    <>
      {parts.map((s, i) =>
        /[A-Z]/.test(s) && i % 2 === 1 ? (
          <b key={i} className="stress">
            {s.toLowerCase()}
          </b>
        ) : (
          <span key={i}>
            {s.split('|').map((f, j, a) =>
              j < a.length - 1
                ? [
                    f,
                    <span key={j} className="foot">
                      |
                    </span>,
                  ]
                : f,
            )}
          </span>
        ),
      )}
    </>
  );
}

/* ---------- Shared AI block ---------- */

function AiBlock<T>({
  ai,
  settings,
  intro,
  action,
  children,
}: {
  ai: ReturnType<typeof useAi<T>>;
  settings: Settings;
  onOpenSettings: () => void;
  intro: string;
  action: string;
  children: ReactNode;
}) {
  const work = useAiWork(settings.aiProvider);
  if (ai.data !== undefined) {
    return (
      <div className="ai">
        {children}
        <p className="ai__again">
          <button className="link" disabled={ai.busy} onClick={() => void ai.start()}>
            {ai.busy ? (work ?? 'Working…') : 'Ask again'}
          </button>
        </p>
        {ai.error && <p className="error">{ai.error}</p>}
      </div>
    );
  }
  return (
    <div className="ai ai--empty">
      <p>{intro}</p>
      {hasAi(settings) ? (
        <button className="btn btn--primary" disabled={ai.busy} onClick={() => void ai.start()}>
          {ai.busy ? (work ?? 'Working…') : action}
        </button>
      ) : (
        <button className="btn" onClick={openAiSettings}>
          Add a free AI key in Settings
        </button>
      )}
      {ai.error && <p className="error">{ai.error}</p>}
    </div>
  );
}

/* ---------- Seminar prep ---------- */

function SeminarTool({ book, chapter, settings, onOpenSettings }: { book: StoredBook; chapter: number; settings: Settings; onOpenSettings: () => void }) {
  const c = book.chapters[chapter];
  const ai = useAi<SeminarBrief>('seminar', book.id, chapter, async (signal) =>
    (await import('../lib/ai')).seminarPrep(aiKeys(settings), book, c.title, chapterText(c), signal),
  );
  const asText = (s: SeminarBrief) =>
    `${book.title}: ${c.title}\n\n${s.brief}\n\nDiscussion questions\n${s.questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}\n\nPassages to bring\n${s.passages.map((x) => `“${x.quote}” ${x.why}`).join('\n')}\n`;
  return (
    <AiBlock
      ai={ai}
      settings={settings}
      onOpenSettings={onOpenSettings}
      intro={`A one-page brief on ${c.title}, six discussion questions, and three passages worth bringing to the seminar.`}
      action="Prepare a seminar brief"
    >
      {ai.data && (
        <article className="seminar">
          <h3>{c.title}</h3>
          {ai.data.brief.split(/\n\s*\n/).map((para, i) => (
            <p key={i}>{para}</p>
          ))}
          <h4>Discussion questions</h4>
          <ol>
            {ai.data.questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
          <h4>Passages to bring</h4>
          <ul className="seminar__passages">
            {ai.data.passages.map((x, i) => (
              <li key={i}>
                <q>{x.quote}</q> {x.why}
                {!quoteInText(x.quote, chapterText(c)) && (
                  <em className="seminar__check"> Not found word for word in this chapter, so check it before quoting.</em>
                )}
              </li>
            ))}
          </ul>
          <div className="row no-print">
            <button className="btn" onClick={() => window.print()}>
              Print or save as PDF
            </button>
            <button className="btn btn--ghost" onClick={() => void navigator.clipboard.writeText(asText(ai.data!))}>
              <Icon name="copy" /> Copy
            </button>
          </div>
        </article>
      )}
    </AiBlock>
  );
}

/* ---------- Critical context ---------- */

function ContextTool({ book, settings, onOpenSettings }: { book: StoredBook; settings: Settings; onOpenSettings: () => void }) {
  const ai = useAi<ContextCard>('context', book.id, 'book', async (signal) => {
    const opening = book.chapters
      .flatMap((c) => c.paras.map((x) => x.text))
      .join('\n\n')
      .slice(0, 6000);
    return (await import('../lib/ai')).contextCard(aiKeys(settings), book, opening, signal);
  });
  return (
    <AiBlock
      ai={ai}
      settings={settings}
      onOpenSettings={onOpenSettings}
      intro="The author, the period, how the book was received, and the critical approaches that get the most out of it."
      action="Write context cards"
    >
      {ai.data && (
        <div className="cards">
          <article className="card">
            <h4>The author</h4>
            <p>{ai.data.author}</p>
          </article>
          <article className="card">
            <h4>The period</h4>
            <p>{ai.data.period}</p>
          </article>
          <article className="card">
            <h4>Reception</h4>
            <p>{ai.data.reception}</p>
          </article>
          <article className="card card--wide">
            <h4>Critical approaches</h4>
            <dl className="notes">
              {ai.data.schools.map((s, i) => (
                <div key={i}>
                  <dt>{s.school}</dt>
                  <dd>{s.angle}</dd>
                </div>
              ))}
            </dl>
          </article>
        </div>
      )}
    </AiBlock>
  );
}

/* ---------- Quotes and theme tags ---------- */

function QuotesTool({ book, quotes, onChanged }: { book: StoredBook; quotes: Quote[]; onChanged: () => void }) {
  const [scope, setScope] = useState<'book' | 'all'>('book');
  const [filter, setFilter] = useState<string[]>([]);
  const pool = scope === 'book' ? quotes.filter((q) => q.bookId === book.id) : quotes;
  const tags = [...new Set(pool.flatMap((q) => q.tags ?? []))].sort((a, b) => a.localeCompare(b));
  const shown = pool.filter((q) => filter.every((t) => q.tags?.includes(t)));
  const name = (ext: string) => `${filter.length ? filter.join('-') : scope === 'book' ? book.title : 'quotes'}.${ext}`.replace(/[\\/:*?"<>|]+/g, '');

  const setTags = async (q: Quote, next: string[]) => {
    await updateQuote(q.id, { tags: [...new Set(next.map((t) => t.trim().toLowerCase()).filter(Boolean))] });
    onChanged();
  };

  return (
    <div className="qt">
      <div className="qt__bar">
        <div className="seg" role="radiogroup">
          <button role="radio" aria-checked={scope === 'book'} className={scope === 'book' ? 'is-on' : ''} onClick={() => setScope('book')}>
            This book
          </button>
          <button role="radio" aria-checked={scope === 'all'} className={scope === 'all' ? 'is-on' : ''} onClick={() => setScope('all')}>
            All books
          </button>
        </div>
        {shown.length > 0 && (
          <span className="qt__export">
            <button className="link" onClick={async () => download(await quotesDocx(shown), name('docx'))}>
              Export to Word
            </button>
            <button className="link" onClick={() => download(new Blob([quotesMarkdown(shown)], { type: 'text/markdown' }), name('md'))}>
              Export to Markdown
            </button>
          </span>
        )}
      </div>
      {tags.length > 0 && (
        <div className="qt__filter" aria-label="Filter by theme">
          {tags.map((t) => (
            <button
              key={t}
              className={`tag ${filter.includes(t) ? 'is-on' : ''}`}
              aria-pressed={filter.includes(t)}
              onClick={() => setFilter((f) => (f.includes(t) ? f.filter((x) => x !== t) : [...f, t]))}
            >
              {t}
            </button>
          ))}
          {filter.length > 0 && (
            <button className="link" onClick={() => setFilter([])}>
              Show all
            </button>
          )}
        </div>
      )}
      {pool.length === 0 ? (
        <p className="muted">No quotes yet. Save one from the passage, or with the quote button while reading.</p>
      ) : shown.length === 0 ? (
        <p className="muted">No quotes have all of those themes.</p>
      ) : (
        <ul className="qt__list">
          {shown.map((q) => (
            <li key={q.id}>
              <blockquote>{q.text}</blockquote>
              <p className="qt__cite">{citation(q)}</p>
              <TagEditor tags={q.tags ?? []} suggestions={tags} onChange={(t) => void setTags(q, t)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TagEditor({ tags, suggestions, onChange }: { tags: string[]; suggestions: string[]; onChange: (t: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const id = useMemo(() => `tags-${Math.random().toString(36).slice(2)}`, []);
  return (
    <div className="tagedit">
      {tags.map((t) => (
        <span key={t} className="tag">
          {t}
          <button aria-label={`Remove ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))}>
            ×
          </button>
        </span>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim()) onChange([...tags, ...draft.split(',')]);
          setDraft('');
        }}
      >
        <input
          className="tagedit__input"
          list={id}
          placeholder="Add a theme"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          aria-label="Add a theme"
        />
        <datalist id={id}>
          {suggestions
            .filter((s) => !tags.includes(s))
            .map((s) => (
              <option key={s} value={s} />
            ))}
        </datalist>
      </form>
    </div>
  );
}

/* ---------- Flashcards ---------- */

function Flashcards({ book, quotes, onChanged }: { book: StoredBook; quotes: Quote[]; onChanged: () => void }) {
  const [scope, setScope] = useState<'book' | 'all'>('book');
  const [shown, setShown] = useState(false);
  const [done, setDone] = useState(0);
  const pool = scope === 'book' ? quotes.filter((q) => q.bookId === book.id) : quotes;
  const due = pool.filter((q) => isDue(q)).sort((a, b) => (a.review?.due ?? 0) - (b.review?.due ?? 0));
  const card = due[0];
  const c = useMemo(() => (card ? cloze(card.text) : null), [card]);
  useEffect(() => setShown(false), [card?.id]);

  const grade = async (g: Grade) => {
    if (!card) return;
    await updateQuote(card.id, { review: schedule(card.review, g) });
    setDone((n) => n + 1);
    onChanged();
  };

  const nextDue = pool.filter((q) => q.review && !isDue(q)).sort((a, b) => a.review!.due - b.review!.due)[0];

  return (
    <div className="fc">
      <div className="qt__bar">
        <div className="seg" role="radiogroup">
          <button role="radio" aria-checked={scope === 'book'} className={scope === 'book' ? 'is-on' : ''} onClick={() => setScope('book')}>
            This book
          </button>
          <button role="radio" aria-checked={scope === 'all'} className={scope === 'all' ? 'is-on' : ''} onClick={() => setScope('all')}>
            All books
          </button>
        </div>
        <span className="muted">{due.length === 1 ? '1 card due' : `${due.length} cards due`}</span>
      </div>

      {pool.length === 0 ? (
        <p className="muted">Flashcards are made from your saved quotes. Save a few and they’ll appear here for revision.</p>
      ) : !card || !c ? (
        <div className="fc__done">
          <p>{done ? `All done: ${done} card${done === 1 ? '' : 's'} reviewed.` : 'Nothing due right now.'}</p>
          {nextDue && (
            <p className="muted">
              The next card is due {new Date(nextDue.review!.due).toLocaleString([], { weekday: 'long', hour: '2-digit', minute: '2-digit' })}.
            </p>
          )}
        </div>
      ) : (
        <article className="fc__card" aria-live="polite">
          <p className="fc__where">{card.chapterTitle}</p>
          <blockquote>
            {c.parts.map((x, i) =>
              x.hidden && !shown ? (
                <span key={i} className="fc__blank" aria-label="hidden word">
                  {x.text.replace(/\p{L}/gu, ' ')}
                </span>
              ) : (
                <span key={i} className={x.hidden ? 'fc__reveal' : ''}>
                  {x.text}
                </span>
              ),
            )}
          </blockquote>
          {shown ? (
            <>
              <p className="qt__cite">{citation(card)}</p>
              {card.note && <p className="quote__note">{card.note}</p>}
              <div className="fc__grades">
                <button className="btn" onClick={() => void grade(0)}>
                  Again
                </button>
                <button className="btn" onClick={() => void grade(1)}>
                  Hard
                </button>
                <button className="btn btn--primary" onClick={() => void grade(2)} autoFocus>
                  Good
                </button>
                <button className="btn" onClick={() => void grade(3)}>
                  Easy
                </button>
              </div>
            </>
          ) : (
            <button className="btn btn--primary" onClick={() => setShown(true)} autoFocus>
              Show the missing words
            </button>
          )}
        </article>
      )}
    </div>
  );
}

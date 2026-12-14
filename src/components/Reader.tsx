import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { headword } from '../lib/define';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import { formatDuration, sentenceEndAfter, sentenceStartBefore, spanMs, tokenize, weightPrefix } from '../lib/rsvp';
import { addQuote, getBookmarks, getProgress, saveProgress, setBookmarks, today, uid, type Bookmark } from '../lib/storage';
import { readingPlan } from '../lib/plan';
import type { Progress } from '../lib/types';
import { useReader } from '../hooks/useReader';
import { ContextLine, PageView, Stage } from './Stage';
import { SpeedSlider } from './SpeedSlider';
import { ChapterDrawer } from './ChapterDrawer';
import { Quiz } from './Quiz';
import { Recap } from './Recap';
import { Icon } from './Icon';
import { Interruption } from './Interruption';
import { Rail } from './Rail';
import { Shortcuts } from './Shortcuts';
import { DefineCard } from './DefineCard';
import { Plainly } from './Plainly';
import { placeLabel } from '../lib/mentions';
import { SPEED_PRESETS, hasAi } from '../lib/settings';

interface Props {
  book: StoredBook;
  initialIndex: number;
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  onExit: () => void;
  onOpenSettings: () => void;
  onStudy?: (index: number) => void;
  onSummarise: (chapter: number | number[]) => void;
  summaryFor: (chapter: number) => string | undefined;
  summaryBusy: number | null;
  summaryError: { chapter: number; message: string } | null;
}

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

export function Reader(p: Props) {
  const { book, settings } = p;
  const work = useAiWork(settings.aiProvider);
  const tk = useMemo(() => tokenize(book.chapters), [book]);
  const r = useReader(tk, settings, p.initialIndex);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState('');
  const [awake, setAwake] = useState(true);
  const [help, setHelp] = useState(false);
  const [quiz, setQuiz] = useState<number | null>(null);
  // Coming back after a couple of days away: offer a reminder of the story so far.
  const [recap, setRecap] = useState(() => p.initialIndex > 300 && !!book.lastOpened && Date.now() - book.lastOpened > 2 * 86_400_000);
  const awakeTimer = useRef<number | undefined>(undefined);

  const chapter = r.chapterOf(r.index);
  const chStart = tk.chapterStart[chapter];
  const chEnd = tk.chapterStart[chapter + 1] ?? tk.tokens.length;
  const chPct = Math.round(((r.index - chStart) / Math.max(1, chEnd - chStart)) * 100);
  const bookPct = (r.index / Math.max(1, tk.tokens.length - 1)) * 100;
  const prefix = useMemo(() => weightPrefix(tk.tokens, settings.pauseStrength), [tk, settings.pauseStrength]);
  const leftInChapter = spanMs(prefix, r.index, chEnd, settings.wpm);
  const leftInBook = spanMs(prefix, r.index, tk.tokens.length, settings.wpm);

  const [prog, setProg] = useState<Progress | undefined>(undefined);
  useEffect(() => {
    void getProgress(book.id).then(setProg);
  }, [book.id]);
  const plan = readingPlan(book, prog ? { ...prog, index: r.index } : undefined, settings.wpm);

  // Save progress regularly and when leaving. Saves run one at a time so two can't race and lose stats,
  // and an idle reader doesn't re-stamp an old place (which would win over newer reading on another device).
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const save = useCallback(() => {
    const run = async () => {
      const prev = await getProgress(book.id);
      const s = r.takeStats();
      if (prev && prev.index === r.index && s.words === 0 && s.ms < 500) return;
      const day = today();
      const daily = { ...(prev?.daily ?? {}) };
      daily[day] = (daily[day] ?? 0) + s.ms / 1000;
      const dailyWords = { ...(prev?.dailyWords ?? {}) };
      dailyWords[day] = (dailyWords[day] ?? 0) + s.words;
      // Keep a year and a bit of history.
      for (const k of Object.keys(daily).sort().slice(0, -400)) delete daily[k];
      for (const k of Object.keys(dailyWords).sort().slice(0, -400)) delete dailyWords[k];
      const next: Progress = {
        ...prev,
        index: r.index,
        updatedAt: Date.now(),
        wordsRead: (prev?.wordsRead ?? 0) + s.words,
        secondsRead: (prev?.secondsRead ?? 0) + s.ms / 1000,
        daily,
        dailyWords,
      };
      await saveProgress(book.id, next);
      setProg(next);
    };
    saveChain.current = saveChain.current.then(run, run);
    return saveChain.current;
  }, [book.id, r]);
  const saveRef = useRef(save);
  saveRef.current = save;
  // Optional: summarise a chapter as soon as the reader reaches its end.
  const endChapter = r.interrupt?.kind === 'chapter-end' ? r.interrupt.chapter : null;
  useEffect(() => {
    if (endChapter === null || !settings.autoSummary || !hasAi(settings) || p.summaryFor(endChapter) || p.summaryBusy !== null) return;
    // Not worth it for title pages and other very short sections.
    const words = (tk.chapterStart[endChapter + 1] ?? tk.tokens.length) - tk.chapterStart[endChapter];
    if (words < 150) return;
    p.onSummarise(endChapter);
  }, [endChapter]); // eslint-disable-line react-hooks/exhaustive-deps
  const pauseOnHide = useRef<(() => void) | null>(null);
  pauseOnHide.current = r.playing && !settings.listen ? () => r.stop() : null;
  useEffect(() => {
    const t = window.setInterval(() => void saveRef.current(), 4000);
    const onHide = () => {
      // Words flashing in a hidden tab are words missed, so pause (unless the voice is reading aloud).
      if (document.hidden && pauseOnHide.current) pauseOnHide.current();
      void saveRef.current();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onHide);
      void saveRef.current();
    };
  }, []);
  useEffect(() => {
    if (!r.playing) void saveRef.current();
  }, [r.playing]);

  // Save the final position before leaving so the shelf shows it.
  const exit = useCallback(async () => {
    r.stop();
    await saveRef.current();
    p.onExit();
  }, [r, p]);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 2200);
  };

  const saveQuote = useCallback(async () => {
    if (pickedRef.current) return savePickedRef.current();
    // On a heading, quote the first sentence of the text after it.
    let i = r.index;
    while (i < tk.tokens.length - 1 && tk.paras[tk.tokens[i].para].heading) i++;
    const a = sentenceStartBefore(tk.tokens, i);
    const b = sentenceEndAfter(tk.tokens, i);
    const text = tk.tokens
      .slice(a, b + 1)
      .map((t) => t.text)
      .join(' ');
    await addQuote({
      id: uid(),
      bookId: book.id,
      bookTitle: book.title,
      author: book.author,
      chapterTitle: book.chapters[tk.tokens[i].chapter].title,
      text,
      createdAt: Date.now(),
      page: tk.tokens[a].page,
    });
    flash('Quote saved to your notebook');
  }, [tk, r.index, book, chapter]);

  // Words selected in the paused page view, as a token range.
  const [picked, setPicked] = useState<[number, number] | null>(null);
  const [lookup, setLookup] = useState<{
    word: string;
    sentence: string;
    at?: number;
  } | null>(null);
  const [tabRequest, setTabRequest] = useState<{
    tab: 'chapters' | 'search';
    n: number;
    q?: string;
  }>();
  // "Say it plainly": the start of the sentence being paraphrased.
  const [plain, setPlain] = useState<number | null>(null);
  // Back to where you were: a far jump remembers the place it left until you read on or go back.
  const [back, setBack] = useState<{ from: number; to: number } | null>(null);
  const jumpTo = useCallback(
    (i: number) => {
      const from = r.index;
      if (Math.abs(i - from) > 400 || tk.tokens[i]?.chapter !== tk.tokens[from]?.chapter) setBack((b) => ({ from: b?.from ?? from, to: i }));
      r.seek(i);
    },
    [r, tk],
  );
  useEffect(() => {
    if (back && (r.index > back.to + 150 || Math.abs(r.index - back.from) < 30)) setBack(null);
  }, [r.index, back]);
  const lookupRef = useRef(lookup);
  lookupRef.current = lookup;
  useEffect(() => {
    if (r.playing) {
      setLookup(null);
      setPlain(null);
    }
  }, [r.playing]);
  useEffect(() => {
    const onSel = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return setPicked(null);
      const idx = (n: Node | null) => {
        const el = (n instanceof Element ? n : n?.parentElement)?.closest('.pv__w') as HTMLElement | null;
        return el?.closest('.pv') ? Number(el.dataset.i) : NaN;
      };
      const range = sel.getRangeAt(0);
      let a = idx(range.startContainer);
      let b = idx(range.endContainer);
      // A selection that starts or ends between words snaps to the nearest word inside it.
      if (Number.isNaN(a) || Number.isNaN(b)) {
        const inside = [...document.querySelectorAll('.pv .pv__w')].filter((w) => sel.containsNode(w, true)).map((w) => Number((w as HTMLElement).dataset.i));
        if (!inside.length) return setPicked(null);
        a = Number.isNaN(a) ? Math.min(...inside) : a;
        b = Number.isNaN(b) ? Math.max(...inside) : b;
      }
      setPicked([Math.min(a, b), Math.max(a, b)]);
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);
  const savePicked = useCallback(async () => {
    if (!picked) return;
    const [a, b] = picked;
    const text = tk.tokens
      .slice(a, b + 1)
      .map((t) => t.text)
      .join(' ');
    await addQuote({
      id: uid(),
      bookId: book.id,
      bookTitle: book.title,
      author: book.author,
      chapterTitle: book.chapters[tk.tokens[a].chapter].title,
      text,
      createdAt: Date.now(),
      page: tk.tokens[a].page,
    });
    window.getSelection()?.removeAllRanges();
    setPicked(null);
    flash('Quote saved to your notebook');
  }, [picked, tk, book]); // eslint-disable-line react-hooks/exhaustive-deps

  // Speed training: step the speed up while reading continuously.
  const training = useRef<{
    base: number;
    steps: number;
    since: number;
  } | null>(null);
  useEffect(() => {
    if (!r.playing || !settings.speedTraining || settings.listen) {
      training.current = null;
      return;
    }
    training.current = { base: settings.wpm, steps: 0, since: Date.now() };
    const t = window.setInterval(() => {
      const tr = training.current;
      if (!tr || tr.steps >= 5 || Date.now() - tr.since < 60_000) return;
      tr.steps++;
      tr.since = Date.now();
      const next = Math.min(1000, tr.base + tr.steps * 20);
      p.update({ wpm: next });
      flash(`Speed training: ${next} words a minute`);
    }, 5000);
    return () => window.clearInterval(t);
  }, [r.playing, settings.speedTraining, settings.listen]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bookmarks: places to come back to, kept at the start of a sentence.
  const [marks, setMarks] = useState<Bookmark[]>([]);
  useEffect(() => {
    void getBookmarks(book.id).then(setMarks);
  }, [book.id]);
  const markAt = sentenceStartBefore(tk.tokens, r.index);
  const marked = marks.find((m) => Math.abs(m.index - markAt) <= 2);
  const toggleMark = useCallback(async () => {
    const at = sentenceStartBefore(tk.tokens, r.index);
    const has = marks.find((m) => Math.abs(m.index - at) <= 2);
    const next = has
      ? marks.filter((m) => m !== has)
      : [
          ...marks,
          {
            index: at,
            createdAt: Date.now(),
            label: tk.tokens
              .slice(at, at + 10)
              .map((t) => t.text)
              .join(' '),
          },
        ];
    setMarks(next);
    await setBookmarks(book.id, next);
    flash(has ? 'Bookmark removed' : 'Bookmarked');
  }, [marks, tk, r.index, book.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleMarkRef = useRef(toggleMark);
  toggleMarkRef.current = toggleMark;
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  const savePickedRef = useRef(savePicked);
  savePickedRef.current = savePicked;

  useEffect(() => {
    if (r.speechFailed) flash('This device couldn’t read aloud, so Matilda carries on silently.');
  }, [r.speechFailed]); // eslint-disable-line react-hooks/exhaustive-deps

  const nudgeSpeed = useCallback(
    (dir: 1 | -1) => {
      const v = settings.wpm;
      const next = dir > 0 ? (SPEED_PRESETS.find((x) => x > v) ?? 1000) : ([...SPEED_PRESETS].reverse().find((x) => x < v) ?? 200);
      p.update({ wpm: next });
      flash(`${next} words a minute`);
    },
    [settings.wpm, p],
  );

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable]')) {
        // Esc in the chapter search box closes the panel.
        if (e.key === 'Escape' && el.closest('.drawer') && !el.closest('.drawer--settings')) {
          setDrawer(false);
          (document.activeElement as HTMLElement | null)?.blur();
        }
        return;
      }
      // Settings panel or a dialog is open on top of the reader.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // Letters work with Caps Lock on too.
      const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (help) {
        if (k === 'Escape' || k === '?') {
          setHelp(false);
          e.preventDefault();
        }
        return;
      }
      if (document.querySelector('.drawer--settings.is-open, .modal')) return;
      if (drawer && k !== 'Escape') return;
      if (k === ' ' || k === 'k') r.toggle();
      else if (k === 'ArrowLeft') e.shiftKey ? r.step(-1) : r.prevSentence();
      else if (k === 'ArrowRight') e.shiftKey ? r.step(1) : r.nextSentence();
      else if (k === 'ArrowUp') nudgeSpeed(1);
      else if (k === 'ArrowDown') nudgeSpeed(-1);
      else if (k === '[') r.goChapter(chapter - 1);
      else if (k === ']') r.goChapter(chapter + 1);
      else if (k === 'b') void toggleMarkRef.current();
      else if (k === 's' && p.onStudy) {
        r.stop();
        void saveRef.current().then(() => p.onStudy!(r.index));
      } else if (k === 'l' && canSpeak) {
        p.update({ listen: !settings.listen });
        flash(settings.listen ? 'Listen along off' : 'Listen along on');
      } else if (k === 'd') {
        // Look up the word under the reader's eye (or the picked word).
        r.stop();
        const i = pickedRef.current ? pickedRef.current[0] : r.index;
        const a = sentenceStartBefore(tk.tokens, i);
        const b = sentenceEndAfter(tk.tokens, i);
        if (headword(tk.tokens[i]?.text ?? ''))
          setLookup({
            at: i,
            word: tk.tokens[i].text,
            sentence: tk.tokens
              .slice(a, b + 1)
              .map((t) => t.text)
              .join(' '),
          });
      } else if (k === 'c') {
        setTabRequest((t) => ({ tab: 'chapters', n: (t?.n ?? 0) + 1 }));
        setDrawer((d) => !d);
      } else if (k === '/' || k === 'f') {
        r.stop();
        setTabRequest((t) => ({ tab: 'search', n: (t?.n ?? 0) + 1 }));
        setDrawer(true);
      } else if (k === 'p') {
        r.stop();
        const at = sentenceStartBefore(tk.tokens, r.index);
        setPlain((x) => (x === at ? null : at));
      } else if (k === 'q') void saveQuote();
      else if (k === '?') setHelp((h) => !h);
      else if (k === 'Escape') {
        if (drawer) setDrawer(false);
        else if (lookupRef.current) setLookup(null);
        else if (r.playing) r.stop();
        else void exit();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [r, chapter, nudgeSpeed, saveQuote, drawer, help, exit, settings.listen, p, flash, tk]);

  // While reading, the controls fade back until the pointer moves.
  const wake = useCallback(() => {
    setAwake(true);
    window.clearTimeout(awakeTimer.current);
    awakeTimer.current = window.setTimeout(() => setAwake(false), 1800);
  }, []);
  useEffect(() => {
    if (r.playing) wake();
    else {
      window.clearTimeout(awakeTimer.current);
      setAwake(true);
    }
  }, [r.playing, wake]);

  // Touch: tap to play or pause, swipe for sentences, optional hold-to-read.
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    touch.current = { x: e.clientX, y: e.clientY, t: Date.now() };
    if (settings.holdToRead && e.pointerType !== 'mouse') r.play();
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = touch.current;
    touch.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (settings.holdToRead && e.pointerType !== 'mouse') {
      r.stop();
      return;
    }
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx > 0) r.prevSentence();
      else r.nextSentence();
    } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) r.toggle();
  };

  const end = r.chunkEnd(r.index);
  const it = r.interrupt;
  const chapters = book.chapters;

  return (
    <div className={`reader ${r.playing ? 'is-playing' : ''} ${r.playing && !awake ? 'is-quiet' : ''}`} onPointerMove={r.playing ? wake : undefined}>
      <header className="reader__bar">
        <button className="btn btn--ghost" onClick={() => void exit()} aria-label="Back to your library">
          <Icon name="back" /> <span className="hide-sm">Library</span>
        </button>
        <div className="reader__where">
          <span className="reader__title">{book.title}</span>
        </div>
        <div className="reader__tools">
          <button className="btn btn--ghost" onClick={() => void saveQuote()} title="Save this sentence (Q)">
            <Icon name="quote" /> <span className="hide-sm">Save quote</span>
          </button>
          {p.onStudy && (
            <button
              className="btn btn--ghost"
              onClick={async () => {
                r.stop();
                await saveRef.current();
                p.onStudy!(r.index);
              }}
              title="Study this passage"
              aria-label="Study"
            >
              <Icon name="study" /> <span className="hide-sm">Study</span>
            </button>
          )}
          {canSpeak && (
            <button
              className={`btn btn--ghost ${settings.listen ? 'is-on' : ''}`}
              aria-pressed={settings.listen}
              onClick={() => p.update({ listen: !settings.listen })}
              title="Listen along (L)"
            >
              <Icon name="listen" /> <span className="hide-sm">Listen</span>
            </button>
          )}
          <button className="btn btn--ghost" onClick={() => setDrawer(true)} title="Chapters (C)">
            <Icon name="chapters" /> <span className="hide-sm">Chapters</span>
          </button>
          <button className="btn btn--ghost" onClick={p.onOpenSettings} aria-label="Reading settings">
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <main className="sheet" style={{ ['--scale' as string]: settings.textScale }}>
        <h1 className="sr-only">{book.title}</h1>
        <p className="sheet__head">{chapters[r.interrupt?.kind === 'chapter-end' ? r.interrupt.chapter : chapter]?.title}</p>

        <div className="sheet__body" onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
          {it ? (
            <Interruption
              it={it}
              chapters={chapters.map((c) => c.title)}
              onContinue={() => {
                r.setInterrupt(null);
                if (it.kind === 'finished') r.seek(0);
                else r.play();
              }}
              onSummarise={(c) => (hasAi(settings) ? p.onSummarise(c) : openAiSettings())}
              summary={it.kind === 'chapter-end' ? p.summaryFor(it.chapter) : undefined}
              busy={it.kind === 'chapter-end' && p.summaryBusy === it.chapter ? (work ?? 'Summarising…') : null}
              error={it.kind === 'chapter-end' && p.summaryError?.chapter === it.chapter ? p.summaryError.message : null}
              onQuiz={(c) => setQuiz(c)}
            />
          ) : r.playing && settings.pageMode ? (
            <div className="sheet__paused sheet__guided">
              <PageView book={tk} index={r.index} end={end} onPick={() => {}} />
            </div>
          ) : (
            <>
              <Stage book={tk} index={r.index} end={end} pivot={settings.pivot} guides={settings.guides} />
              {r.playing ? (
                settings.showContext && <ContextLine book={tk} index={r.index} />
              ) : (
                <div className="sheet__paused" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
                  {recap && (
                    <Recap
                      book={book}
                      tk={tk}
                      index={r.index}
                      settings={settings}
                      summaryFor={p.summaryFor}
                      onClose={() => setRecap(false)}
                      onOpenSettings={p.onOpenSettings}
                    />
                  )}
                  <PageView book={tk} index={r.index} end={end} onPick={(i) => r.seek(i)} />
                  {plain !== null && plain === markAt && <Plainly book={book} tk={tk} start={plain} settings={settings} onClose={() => setPlain(null)} />}
                  {lookup && (
                    <DefineCard
                      word={lookup.word}
                      sentence={lookup.sentence}
                      at={lookup.at}
                      tk={tk}
                      book={book}
                      settings={settings}
                      onClose={() => setLookup(null)}
                      onGo={(i) => {
                        setLookup(null);
                        jumpTo(i);
                      }}
                      onTrace={(q) => {
                        setTabRequest((t) => ({ tab: 'search', n: (t?.n ?? 0) + 1, q }));
                        setDrawer(true);
                      }}
                    />
                  )}
                </div>
              )}
              {!r.playing && (
                <>
                  {/* Outside the scrolling page, so the buttons for a selection are always in view. */}
                  <div className="sheet__actions" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
                    {back && (
                      <p className="backchip">
                        <button
                          className="backchip__btn"
                          onClick={() => {
                            r.seek(back.from);
                            setBack(null);
                          }}
                        >
                          <Icon name="back" /> Back to where you were ({placeLabel(book, tk, back.from)})
                        </button>
                      </p>
                    )}
                    {picked ? (
                      <p className="sheet__hint sheet__hint--action">
                        <button className="btn" onClick={() => void savePicked()}>
                          <Icon name="quote" /> Save {picked[1] - picked[0] + 1 === 1 ? 'this word' : `these ${picked[1] - picked[0] + 1} words`} as a quote
                        </button>
                        {picked[0] === picked[1] && headword(tk.tokens[picked[0]].text) && (
                          <button
                            className="btn btn--ghost"
                            onClick={() => {
                              const i = picked[0];
                              const a = sentenceStartBefore(tk.tokens, i);
                              const b = sentenceEndAfter(tk.tokens, i);
                              setLookup({
                                at: i,
                                word: tk.tokens[i].text,
                                sentence: tk.tokens
                                  .slice(a, b + 1)
                                  .map((t) => t.text)
                                  .join(' '),
                              });
                            }}
                          >
                            Define “{headword(tk.tokens[picked[0]].text)}”
                          </button>
                        )}
                      </p>
                    ) : (
                      <p className="sheet__hint">
                        <span className="sheet__hint-long">Tap any word to start from there. Select a word to look it up, or several to save as a quote.</span>
                        <span className="sheet__hint-short">Tap a word to start there, or select it to look it up.</span>{' '}
                        <button className="link" onClick={() => void toggleMark()}>
                          {marked ? 'Remove bookmark' : 'Bookmark this place'}
                        </button>
                        {' · '}
                        <button
                          className="link"
                          onClick={() => setPlain((x) => (x === markAt ? null : markAt))}
                          title="Say this sentence plainly (P)"
                          aria-pressed={plain === markAt}
                        >
                          Say it plainly
                        </button>
                      </p>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <footer className="sheet__folio">
          <span>
            Chapter {chapter + 1} of {chapters.length}, {tk.tokens[r.index]?.page ? `page ${tk.tokens[r.index].page}` : `${chPct}% through`}
          </span>
          <span>
            {r.playing
              ? `${formatDuration(leftInChapter)} left in chapter`
              : plan && !plan.finished
                ? `Today ${plan.todayMinutes} of ${plan.minutesPerDay} min`
                : `${formatDuration(leftInBook)} left in book`}
          </span>
        </footer>
        <Rail tk={tk} index={r.index} pct={bookPct} titles={chapters.map((c) => c.title)} onSeek={jumpTo} />
      </main>

      <div className="controls" role="region" aria-label="Reading controls">
        <div className="controls__buttons">
          <button
            className="btn btn--round"
            onClick={() => r.goChapter(r.index > chStart + 30 ? chapter : chapter - 1)}
            aria-label="Start of chapter"
            title="Start of chapter ([)"
          >
            <Icon name="chapter-back" />
          </button>
          <button className="btn btn--round" onClick={r.prevSentence} aria-label="Back one sentence" title="Back one sentence (←)">
            <Icon name="rewind" />
          </button>
          <button className="btn btn--play" onClick={r.toggle} aria-label={r.playing ? 'Pause' : 'Read'}>
            <Icon name={r.playing ? 'pause' : 'play'} />
          </button>
          <button className="btn btn--round" onClick={r.nextSentence} aria-label="Forward one sentence" title="Forward one sentence (→)">
            <Icon name="forward" />
          </button>
          <button className="btn btn--round" onClick={() => r.goChapter(chapter + 1)} aria-label="Next chapter" title="Next chapter (])">
            <Icon name="chapter-next" />
          </button>
        </div>
        <SpeedSlider value={settings.wpm} onChange={(wpm) => p.update({ wpm })} compact />
      </div>

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}

      {help && <Shortcuts onClose={() => setHelp(false)} />}
      {quiz !== null && (
        <Quiz
          book={book}
          chapter={quiz}
          settings={settings}
          onClose={() => setQuiz(null)}
          onOpenSettings={() => {
            setQuiz(null);
            p.onOpenSettings();
          }}
        />
      )}

      <ChapterDrawer
        open={drawer}
        tabRequest={tabRequest}
        onClose={() => setDrawer(false)}
        book={book}
        tk={tk}
        prefix={prefix}
        current={chapter}
        settings={settings}
        onJump={(c) => {
          jumpTo(tk.chapterStart[Math.max(0, Math.min(tk.chapterStart.length - 1, c))]);
          setDrawer(false);
        }}
        onJumpTo={(i) => {
          jumpTo(i);
          setDrawer(false);
        }}
        onSummarise={p.onSummarise}
        summaryFor={p.summaryFor}
        summaryBusy={p.summaryBusy}
        summaryError={p.summaryError}
        onOpenSettings={p.onOpenSettings}
        onQuiz={(c) => {
          setDrawer(false);
          setQuiz(c);
        }}
        bookmarks={marks}
        onRemoveBookmark={async (m) => {
          const next = marks.filter((x) => x !== m);
          setMarks(next);
          await setBookmarks(book.id, next);
        }}
        onRecap={
          r.index > 300
            ? () => {
                setDrawer(false);
                r.stop();
                setRecap(true);
              }
            : undefined
        }
      />
    </div>
  );
}

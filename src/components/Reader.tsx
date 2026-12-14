import { openAiSettings } from '../lib/openAi';
import { useAiWork } from '../hooks/useAiWork';
import { headword } from '../lib/define';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Settings, StoredBook } from '../lib/types';
import { formatDuration, rewindTarget, sentenceEndAfter, sentenceStartBefore, skimMs, spanMs, tokenize } from '../lib/rsvp';
import { useWeightPrefix } from '../hooks/usePace';
import { lineSpan } from '../lib/lines';
import { addQuote, getBookmarks, getProgress, saveProgress, setBookmarks, today, uid, type Bookmark } from '../lib/storage';
import { readingPlan } from '../lib/plan';
import type { Progress } from '../lib/types';
import { useReader } from '../hooks/useReader';
import { useBackLayer } from '../hooks/useBackLayer';
import { ContextLine, PageView, Stage } from './Stage';
import { SpeedSlider } from './SpeedSlider';
import { ChapterDrawer } from './ChapterDrawer';
import { Quiz } from './Quiz';
import { Recap } from './Recap';
import { Icon } from './Icon';
import { Interruption } from './Interruption';
import { useAnnouncements } from '../hooks/useAnnouncements';
import { useGamepad } from '../hooks/useGamepad';
import { PAD_KEYS } from '../lib/gamepad';
import { whereText } from '../lib/announce';
import { Rail } from './Rail';
import { Shortcuts } from './Shortcuts';
import { Toast } from './Toast';
import { DefineCard } from './DefineCard';
import { ChapterPreview } from './ChapterPreview';
import { AskPanel } from './AskPanel';
import { BriefPanel } from './Brief';
import { Plainly } from './Plainly';
import { placeLabel } from '../lib/mentions';
import { SPEED_PRESETS, hasAi } from '../lib/settings';
import { TimeBox, timeBoxText, type TimeBoxState } from './TimeBox';
import { PausedExtras } from './Sitting';
import { OnDeviceLock } from './OnDevice';
import { usePlay } from '../hooks/usePlay';
import { PlayContextLine, SpeakerLine } from './Play';
import { MyWords } from './MyWords';

interface Props {
  book: StoredBook;
  initialIndex: number;
  /** Reading in context: the saved place to go back to. Progress isn't saved until the reader presses Read. */
  peekFrom?: number;
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  onExit: () => void;
  onOpenSettings: () => void;
  onStudy?: (index: number) => void;
  onSummarise: (chapter: number | number[]) => void;
  summaryFor: (chapter: number) => string | undefined;
  summaryBusy: number | null;
  summaryError: { chapter: number; message: string } | null;
  /** Open another book at a word (My words). */
  onOpenBook?: (id: string, at: number) => void;
}

const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

export function Reader(p: Props) {
  const { book, settings } = p;
  const work = useAiWork(settings.aiProvider);
  const tk = useMemo(() => tokenize(book.chapters), [book]);
  // Plays: who is speaking, and speaker labels that pass as a beat.
  const play = usePlay(book.id, tk);
  const r = useReader(tk, settings, p.initialIndex, play.speakers?.label);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState('');
  // Bumped by each toast, so the same message twice is shown, and read out, twice.
  const [toastN, setToastN] = useState(0);
  const [awake, setAwake] = useState(true);
  const [help, setHelp] = useState(false);
  const [quiz, setQuiz] = useState<number | null>(null);
  const [ask, setAsk] = useState(false);
  const [words, setWords] = useState(false);
  const [brief, setBrief] = useState(false);
  // Coming back after a couple of days away: offer a reminder of the story so far.
  const [recap, setRecap] = useState(
    () => p.peekFrom === undefined && p.initialIndex > 300 && !!book.lastOpened && Date.now() - book.lastOpened > 2 * 86_400_000,
  );
  const awakeTimer = useRef<number | undefined>(undefined);

  // At an end-of-chapter card the place is already the next chapter's first word, but the chapter
  // being read is still the one that ended: next, previous and the footer work from that.
  const chapter = r.interrupt?.kind === 'chapter-end' ? r.interrupt.chapter : r.chapterOf(r.index);
  const chStart = tk.chapterStart[chapter];
  // The place, for panels that only render when the drawer opens (the timeline).
  const placeRef = useRef(r.index);
  placeRef.current = r.index;
  const chEnd = tk.chapterStart[chapter + 1] ?? tk.tokens.length;
  const chPct = r.interrupt?.kind === 'finished' ? 100 : Math.round(((r.index - chStart) / Math.max(1, chEnd - chStart)) * 100);
  const bookPct = (r.index / Math.max(1, tk.tokens.length - 1)) * 100;
  const prefix = useWeightPrefix(tk, settings, play.speakers?.label);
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
  /** A speed chosen while reading this book, still to be saved with its progress. */
  const pendingWpm = useRef<number | undefined>(undefined);
  const finished = r.interrupt?.kind === 'finished';
  const [peekFrom, setPeekFrom] = useState(p.peekFrom);
  const peekRef = useRef(peekFrom);
  peekRef.current = peekFrom;
  useEffect(() => {
    if (r.playing) setPeekFrom(undefined);
  }, [r.playing]);
  const save = useCallback(() => {
    const run = async () => {
      if (peekRef.current !== undefined) return;
      const prev = await getProgress(book.id);
      const s = r.takeStats();
      const wpm = pendingWpm.current;
      pendingWpm.current = undefined;
      const newlyFinished = finished && !prev?.finishedAt;
      if (prev && prev.index === r.index && s.words === 0 && s.ms < 500 && (wpm === undefined || wpm === prev.wpm) && !newlyFinished) return;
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
      if (wpm !== undefined) next.wpm = wpm;
      if (newlyFinished) next.finishedAt = Date.now();
      await saveProgress(book.id, next);
      setProg(next);
    };
    saveChain.current = saveChain.current.then(run, run);
    return saveChain.current;
  }, [book.id, r, finished]);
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
  useEffect(() => {
    if (finished) void saveRef.current();
  }, [finished]);

  // Each book remembers its own speed: use it on opening, and keep any change made while reading it.
  const bookSpeedReady = useRef(false);
  const bookWpm = useRef<number | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void getProgress(book.id).then((pr) => {
      if (!live) return;
      bookWpm.current = pr?.wpm;
      if (settings.bookSpeed && pr?.wpm && pr.wpm !== settings.wpm) p.update({ wpm: pr.wpm });
      bookSpeedReady.current = true;
    });
    return () => {
      live = false;
    };
  }, [book.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!settings.bookSpeed || !bookSpeedReady.current || settings.wpm === bookWpm.current) return;
    bookWpm.current = settings.wpm;
    pendingWpm.current = settings.wpm;
  }, [settings.wpm, settings.bookSpeed]);

  // Reaching the last word marks the book finished (once), in turn with the other saves.
  const finishedNow = r.interrupt?.kind === 'finished';
  useEffect(() => {
    if (!finishedNow) return;
    void saveRef.current();
    const mark = async () => {
      const prev = await getProgress(book.id);
      if (!prev || prev.finishedAt) return setProg(prev);
      const next = { ...prev, finishedAt: Date.now(), updatedAt: Date.now() };
      await saveProgress(book.id, next);
      setProg(next);
    };
    saveChain.current = saveChain.current.then(mark, mark);
  }, [finishedNow, book.id]);

  // Save the final position before leaving so the shelf shows it.
  const exit = useCallback(async () => {
    r.stop();
    await saveRef.current();
    p.onExit();
  }, [r, p]);

  const toastTimer = useRef<number | undefined>(undefined);
  const flash = (msg: string) => {
    setToast(msg);
    setToastN((n) => n + 1);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2200);
  };
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // Quick tag for the next saved quote (keys 1 to 4).
  const quickTag = useRef<string | undefined>(undefined);
  const saveQuote = useCallback(async () => {
    if (pickedRef.current) return savePickedRef.current();
    const tag = quickTag.current;
    quickTag.current = undefined;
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
      lines: lineSpan(tk.tokens, a, b),
      ...(tag ? { tags: [tag] } : {}),
      at: a,
    });
    flash(tag ? `Saved as ${tag}` : 'Quote saved to your notebook');
  }, [tk, r.index, book, chapter]);

  // Words selected in the paused page view, as a token range.
  const [picked, setPicked] = useState<[number, number] | null>(null);
  const [lookup, setLookup] = useState<{
    word: string;
    sentence: string;
    at?: number;
  } | null>(null);
  const [tabRequest, setTabRequest] = useState<{
    tab: 'chapters' | 'search' | 'timeline' | 'tracker';
    n: number;
    q?: string;
  }>();
  // "Say it plainly": the start of the sentence being paraphrased.
  const [plain, setPlain] = useState<number | null>(null);
  const plainRef = useRef(plain);
  plainRef.current = plain;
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
    const tag = quickTag.current;
    quickTag.current = undefined;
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
      lines: lineSpan(tk.tokens, a, b),
      ...(tag ? { tags: [tag] } : {}),
      at: a,
    });
    window.getSelection()?.removeAllRanges();
    setPicked(null);
    flash(tag ? `Saved as ${tag}` : 'Quote saved to your notebook');
  }, [picked, tk, book]); // eslint-disable-line react-hooks/exhaustive-deps

  // Speed training: step the speed up while reading continuously.
  const training = useRef<{
    base: number;
    steps: number;
    since: number;
  } | null>(null);
  const wpmNow = useRef(settings.wpm);
  wpmNow.current = settings.wpm;
  const [timeBox, setTimeBox] = useState<TimeBoxState | null>(null);
  useEffect(() => {
    // A time limit sets its own speed, so training rests while one runs.
    if (!r.playing || !settings.speedTraining || settings.listen || timeBox) {
      training.current = null;
      return;
    }
    training.current = { base: settings.wpm, steps: 0, since: Date.now() };
    const t = window.setInterval(() => {
      const tr = training.current;
      if (!tr) return;
      // The reader changed the speed: train up from their choice, not over it.
      if (wpmNow.current !== Math.min(1000, tr.base + tr.steps * 20)) {
        training.current = { base: wpmNow.current, steps: 0, since: Date.now() };
        return;
      }
      if (tr.steps >= 5 || Date.now() - tr.since < 60_000) return;
      tr.steps++;
      tr.since = Date.now();
      const next = Math.min(1000, tr.base + tr.steps * 20);
      p.update({ wpm: next });
      flash(`Speed training: ${next} words a minute`);
    }, 5000);
    return () => window.clearInterval(t);
  }, [r.playing, settings.speedTraining, settings.listen, !!timeBox]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Back about 15 seconds of reading, to a sentence start, never before the chapter start.
  const back15 = useCallback(() => {
    const to = rewindTarget(tk.tokens, prefix, r.index, 15000, settings.wpm, tk.chapterStart[chapter]);
    r.seek(to, true);
    flash(to < r.index ? 'Back 15 seconds' : 'Already at the start of the chapter');
  }, [r, tk, prefix, settings.wpm, chapter]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSkim = useCallback(() => {
    const on = !r.skim;
    r.setSkim(on);
    flash(on ? 'Skimming: headings and the first sentence of each paragraph' : 'Skimming off');
  }, [r]); // eslint-disable-line react-hooks/exhaustive-deps

  // Finish in a set time: the chooser, and the countdown it starts.
  const [timeChooser, setTimeChooser] = useState(false);
  const openTimeBox = useCallback(() => {
    r.stop();
    setTimeChooser(true);
  }, [r]);
  const endTimeBox = useCallback(() => {
    setTimeBox((tb) => {
      if (tb?.skim) r.setSkim(false);
      return null;
    });
  }, [r]);
  // The time limit ends when its chapter (or the book) is done.
  useEffect(() => {
    if (!timeBox) return;
    const it = r.interrupt;
    if (
      it?.kind === 'finished' ||
      (timeBox.target === 'chapter' && ((it?.kind === 'chapter-end' && it.chapter === timeBox.chapter) || r.chapterOf(r.index) !== timeBox.chapter))
    )
      endTimeBox();
  }, [timeBox, r.interrupt, r.index]); // eslint-disable-line react-hooks/exhaustive-deps
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!timeBox) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [timeBox]);

  // Read for a set time.
  const sit = useCallback(
    (minutes: number) => {
      p.update({ sittingMinutes: minutes });
      r.startSitting(minutes);
      r.play();
    },
    [r, p],
  );

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      // The speed slider keeps its arrow keys; everything else still reaches the reader.
      if (el.matches('input[type=range]') && /^(Arrow|Home|End)/.test(e.key)) return;
      if (el.closest('input:not([type=range]), textarea, select, [contenteditable]')) {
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
      if (drawer && k !== 'Escape' && k !== 'c') return;
      if (k === ' ' || k === 'k') r.toggle();
      else if (k === 'ArrowLeft') e.shiftKey ? r.step(-1) : r.prevSentence();
      else if (k === 'ArrowRight') e.shiftKey ? r.step(1) : r.nextSentence();
      else if (k === 'ArrowUp') nudgeSpeed(1);
      else if (k === 'ArrowDown') nudgeSpeed(-1);
      // Presentation clickers and page-turner pedals.
      else if (k === 'PageDown') r.toggle();
      else if (k === 'PageUp') r.prevSentence();
      // Where am I (r changes with every word, so the time left is current).
      else if (k === 'i') flash(whereText(tk, r.index, leftInBook));
      else if (k === '[') r.goChapter(r.index > chStart + 30 ? chapter : Math.max(0, chapter - 1));
      else if (k === ']') r.goChapter(chapter + 1);
      else if (k === 'b') void toggleMarkRef.current();
      else if (k === 'r') back15();
      else if (k === 'g') toggleSkim();
      else if (k === 't') openTimeBox();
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
      } else if (k === 'e') {
        // Add this place to the timeline.
        r.stop();
        setTabRequest((t) => ({ tab: 'timeline', n: (t?.n ?? 0) + 1 }));
        setDrawer(true);
      } else if (k === 'w') {
        r.stop();
        setWords(true);
      } else if (k === 'a') {
        r.stop();
        setAsk(true);
      } else if (k === 'p') {
        r.stop();
        const at = sentenceStartBefore(tk.tokens, r.index);
        setPlain((x) => (x === at ? null : at));
      } else if (k === 'q') void saveQuote();
      // Quick tags: 1 to 4 save the sentence with that tag.
      else if (/^Digit[1-4]$/.test(e.code) && !e.shiftKey && settings.quickTags[Number(e.code[5]) - 1]?.trim()) {
        quickTag.current = settings.quickTags[Number(e.code[5]) - 1].trim();
        void saveQuote();
      } else if (k === '?') setHelp((h) => !h);
      else if (k === 'Escape') {
        if (drawer) setDrawer(false);
        else if (lookupRef.current) setLookup(null);
        else if (plainRef.current !== null) setPlain(null);
        else if (r.playing) r.stop();
        else void exit();
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [r, chapter, chStart, nudgeSpeed, saveQuote, drawer, help, exit, settings.listen, settings.quickTags, p, flash, tk, back15, toggleSkim, openTimeBox]);

  // A game controller presses the same keys.
  useGamepad((a) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: PAD_KEYS[a], bubbles: true, cancelable: true })));

  // The phone's Back button closes these first.
  useBackLayer(drawer && 'drawer', () => setDrawer(false));
  useBackLayer(help && 'shortcuts', () => setHelp(false));
  useBackLayer(quiz !== null && 'quiz', () => setQuiz(null));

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
  const hold = (e: React.PointerEvent) => settings.holdToRead && e.pointerType !== 'mouse';
  const onPointerDown = (e: React.PointerEvent) => {
    touch.current = { x: e.clientX, y: e.clientY, t: Date.now() };
    if (hold(e)) {
      // Keep the finger's events even if it drifts off the page.
      try {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      } catch {
        /* not supported */
      }
      r.play();
    }
  };
  // The browser took over the touch (a scroll, a system gesture): in hold mode that is a lift.
  const onPointerCancel = (e: React.PointerEvent) => {
    const was = touch.current;
    touch.current = null;
    if (was && hold(e)) r.stop();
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
  const titles = useMemo(() => book.chapters.map((c) => c.title), [book]);
  useAnnouncements(tk, titles, r.index, r.playing, !!it);

  // A sheet over the page pauses reading: words read behind it are words missed.
  const openSettings = () => {
    r.stop();
    p.onOpenSettings();
  };
  useEffect(() => {
    if (drawer) r.stop();
  }, [drawer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Press and hold the back button to go back 15 seconds instead of a sentence.
  const backHold = useRef<{ timer?: number; fired: boolean }>({ fired: false });
  const backDown = () => {
    window.clearTimeout(backHold.current.timer);
    backHold.current = {
      fired: false,
      timer: window.setTimeout(() => {
        backHold.current.fired = true;
        back15();
      }, 500),
    };
  };
  const backUp = () => window.clearTimeout(backHold.current.timer);

  // Footer: what's left, or the sitting, time limit or skim estimate.
  const sittingLeft = r.sittingOn ? r.sittingLeft() : null;
  const skimLeft = useMemo(
    () => (r.skim ? skimMs(tk, prefix, r.index, r.playing ? chEnd : tk.tokens.length, settings.wpm) : 0),
    [r.skim, tk, prefix, r.index, r.playing, chEnd, settings.wpm],
  );
  const short = (a: string, b: string) => (a.endsWith(' min') && b.endsWith(' min') ? b.slice(0, -4) : b);
  const leftText =
    sittingLeft !== null
      ? `${formatDuration(sittingLeft)} left in this sitting`
      : timeBox
        ? timeBoxText(timeBox, now)
        : r.skim
          ? `Skimming: about ${formatDuration(skimLeft)} instead of ${short(formatDuration(skimLeft), formatDuration(r.playing ? leftInChapter : leftInBook))}`
          : r.playing
            ? `${formatDuration(leftInChapter)} left in chapter`
            : plan && !plan.finished
              ? `Today ${plan.todayMinutes} of ${plan.minutesPerDay} min`
              : `${formatDuration(leftInBook)} left in book`;
  const lastChapter = chapter >= chapters.length - 1;
  // The drawer only changes with the chapter, not with every word (books can have a thousand chapters).
  const canRecap = r.index > 300;
  const drawerEl = useMemo(
    () => (
      <ChapterDrawer
        open={drawer}
        tabRequest={tabRequest}
        onClose={() => setDrawer(false)}
        book={book}
        tk={tk}
        speakers={play.speakers}
        prefix={prefix}
        current={chapter}
        getPlace={() => placeRef.current}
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
        onWords={() => {
          setDrawer(false);
          setWords(true);
        }}
        onAsk={() => {
          setDrawer(false);
          r.stop();
          setAsk(true);
        }}
        onBrief={() => {
          setDrawer(false);
          r.stop();
          setBrief(true);
        }}
        bookmarks={marks}
        onRemoveBookmark={async (m) => {
          const next = marks.filter((x) => x !== m);
          setMarks(next);
          await setBookmarks(book.id, next);
        }}
        onRecap={
          canRecap
            ? () => {
                setDrawer(false);
                r.stop();
                setRecap(true);
              }
            : undefined
        }
      />
    ),
    [
      drawer,
      tabRequest,
      book,
      tk,
      play.speakers,
      prefix,
      chapter,
      settings,
      p.onSummarise,
      p.summaryFor,
      p.summaryBusy,
      p.summaryError,
      p.onOpenSettings,
      marks,
      r.goChapter,
      r.seek,
      r.stop,
      canRecap,
      jumpTo,
    ], // eslint-disable-line react-hooks/exhaustive-deps
  );

  return (
    <div
      className={`reader ${r.playing ? 'is-playing' : ''} ${r.blank ? 'is-blank' : ''} ${r.playing && !awake ? 'is-quiet' : ''} ${settings.holdToRead ? 'is-hold' : ''}`}
      onPointerMove={r.playing ? wake : undefined}
    >
      <header className="reader__bar">
        <button className="btn btn--ghost" onClick={() => void exit()} aria-label="Back to your library">
          <Icon name="back" /> <span className="hide-sm">Library</span>
        </button>
        <div className="reader__where">
          <span className="reader__title">
            {book.confidential && <OnDeviceLock />}
            {book.title}
          </span>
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
          <button className="btn btn--ghost" onClick={openSettings} aria-label="Reading settings">
            <Icon name="settings" />
          </button>
        </div>
      </header>

      <main className="sheet" style={{ ['--scale' as string]: settings.textScale }}>
        <h1 className="sr-only">{book.title}</h1>
        <p className="sheet__head">{chapters[r.interrupt?.kind === 'chapter-end' ? r.interrupt.chapter : chapter]?.title}</p>
        {peekFrom !== undefined && (
          <p className="peek-back">
            <button
              className="btn btn--sm"
              onClick={() => {
                r.seek(peekFrom);
                setPeekFrom(undefined);
              }}
            >
              <Icon name="back" size={16} /> Back to where you were
            </button>
          </p>
        )}

        <div
          className="sheet__body"
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel}
          aria-hidden={r.playing && !it ? true : undefined}
        >
          {it ? (
            <Interruption
              it={it}
              chapters={titles}
              chapterLeftMs={it.kind === 'sitting' ? leftInChapter : undefined}
              onSitting={(c) => {
                if (it.kind !== 'sitting') return;
                if (c === 'stop') return r.setInterrupt(null);
                if (c === 'more') r.startSitting(5, it);
                r.play();
              }}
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
              book={{ id: book.id, title: book.title, wordCount: tk.tokens.length }}
              progress={prog}
              onLibrary={() => void exit()}
              preview={it.kind === 'chapter-end' && <ChapterPreview key={it.chapter} tk={tk} book={book} settings={settings} ended={it.chapter} />}
            />
          ) : r.playing && settings.pageMode ? (
            <div className="sheet__paused sheet__guided">
              <PageView book={tk} index={r.index} end={end} onPick={() => {}} />
            </div>
          ) : (
            <>
              {play.speakers && <SpeakerLine speakers={play.speakers} index={r.index} />}
              {/* While reading, a speaker label is a beat: the name shows above, the word space stays empty. */}
              <Stage
                book={tk}
                index={r.index}
                end={r.playing && play.speakers?.label[r.index] ? r.index : end}
                pivot={settings.pivot}
                guides={settings.guides}
              />
              {r.playing ? (
                settings.showContext &&
                (play.speakers ? <PlayContextLine book={tk} index={r.index} speakers={play.speakers} /> : <ContextLine book={tk} index={r.index} />)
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
                  <PageView book={tk} index={r.index} end={end} onPick={(i) => r.seek(i)} notes />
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
                      onProfile={(q) => {
                        setLookup(null);
                        setTabRequest((t) => ({ tab: 'tracker', n: (t?.n ?? 0) + 1, q }));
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
              {!r.playing && (
                <PausedExtras
                  remembered={settings.sittingMinutes}
                  leftMs={sittingLeft}
                  onSit={sit}
                  onEndSitting={() => r.startSitting(0)}
                  onShortcuts={() => setHelp(true)}
                />
              )}
            </>
          )}
        </div>

        <footer className="sheet__folio">
          <span>
            Chapter {chapter + 1} of {chapters.length},{' '}
            {[tk.tokens[r.index]?.page && `page ${tk.tokens[r.index].page}`, tk.tokens[r.index]?.line && `line ${tk.tokens[r.index].line}`]
              .filter(Boolean)
              .join(', ') || `${chPct}% through`}
          </span>
          <button className="folio__time" onClick={openTimeBox} title="Finish in a set time (T)">
            {leftText}
          </button>
        </footer>
        <Rail tk={tk} index={r.index} pct={bookPct} titles={titles} onSeek={jumpTo} />
      </main>

      <div className="controls" role="region" aria-label="Reading controls">
        <div className="controls__buttons">
          <button
            className="btn btn--round"
            onClick={() => r.goChapter(r.index > chStart + 30 ? chapter : Math.max(0, chapter - 1))}
            aria-label={r.index > chStart + 30 || chapter === 0 ? 'Start of chapter' : 'Previous chapter'}
            title={r.index > chStart + 30 || chapter === 0 ? 'Start of chapter ([)' : 'Previous chapter ([)'}
          >
            <Icon name="chapter-back" />
          </button>
          <button
            className="btn btn--round btn--hold"
            onClick={() => {
              if (backHold.current.fired) backHold.current.fired = false;
              else r.prevSentence();
            }}
            onPointerDown={backDown}
            onPointerUp={backUp}
            onPointerLeave={backUp}
            onPointerCancel={backUp}
            onContextMenu={(e) => e.preventDefault()}
            aria-label="Back one sentence"
            title="Back one sentence (←). Hold to go back 15 seconds (R)"
          >
            <Icon name="rewind" />
          </button>
          <button className="btn btn--play" onClick={r.toggle} aria-label={r.playing ? 'Pause' : 'Read'}>
            <Icon name={r.playing ? 'pause' : 'play'} />
          </button>
          <button className="btn btn--round" onClick={r.nextSentence} aria-label="Forward one sentence" title="Forward one sentence (→)">
            <Icon name="forward" />
          </button>
          <button className="btn btn--round" onClick={() => r.goChapter(chapter + 1)} disabled={lastChapter} aria-label="Next chapter" title="Next chapter (])">
            <Icon name="chapter-next" />
          </button>
        </div>
        <SpeedSlider value={settings.wpm} onChange={(wpm) => p.update({ wpm })} compact />
      </div>

      {toast && <Toast key={toastN}>{toast}</Toast>}

      {help && <Shortcuts onClose={() => setHelp(false)} />}
      {words && (
        <MyWords
          current={book.id}
          onClose={() => setWords(false)}
          onOpen={(id, at) => {
            setWords(false);
            if (id === book.id) jumpTo(at);
            else p.onOpenBook?.(id, at);
          }}
        />
      )}
      {ask && <AskPanel book={book} tk={tk} settings={settings} onClose={() => setAsk(false)} onJumpTo={(i) => r.seek(i)} />}
      {brief && (
        <BriefPanel book={book} tk={tk} settings={settings} onClose={() => setBrief(false)} onSection={(c) => jumpTo(tk.chapterStart[c])} onQuote={jumpTo} />
      )}
      {timeChooser && (
        <TimeBox
          tk={tk}
          prefix={prefix}
          index={r.index}
          chapterEnd={chEnd}
          wpm={settings.wpm}
          active={timeBox}
          onClose={() => setTimeChooser(false)}
          onCancel={() => {
            endTimeBox();
            setTimeChooser(false);
            flash('Time limit stopped');
          }}
          onStart={(target, minutes, wpm, skim) => {
            setTimeChooser(false);
            p.update({ wpm });
            const turnedOn = skim && !r.skim;
            if (skim) r.setSkim(true);
            setNow(Date.now());
            setTimeBox({ target, chapter, minutes, deadline: Date.now() + minutes * 60000, skim: turnedOn });
            flash(`${skim ? 'Skimming at' : 'Reading at'} ${wpm} words a minute to finish in ${minutes} min`);
          }}
        />
      )}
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

      {drawerEl}
    </div>
  );
}

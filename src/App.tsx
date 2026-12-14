import { openAiSettings } from './lib/openAi';
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { BookMeta, Progress, Quote, Settings, StoredBook } from './lib/types';
import { aiKeys, hasAi, loadSettings, saveSettings } from './lib/settings';
import { applyTheme, themeById } from './lib/themes';
import { applyFont, fontById } from './lib/fonts';
import {
  addQuote,
  allProgress,
  keepData,
  deleteBook,
  getProgress,
  getSummary,
  saveProgress,
  listBooks,
  listQuotes,
  loadBook,
  removeQuote,
  renameBook,
  saveBook,
  saveSummary,
  setDeadline,
  shelveNewBook,
  tickOffWant,
  setEdition,
  touchBook,
  uid,
} from './lib/storage';
import { finalize, importFile, pastedBook, textBook } from './lib/importers';
import { forgetPaste, loadPasteLog, pasteKey, recentPaste, rememberPaste, savePasteLog } from './lib/paste';
import { tokenize } from './lib/rsvp';
import { SAMPLE_TEXT, SAMPLE_TITLE } from './lib/sample';
import { Library } from './components/Library';
import { Reader } from './components/Reader';
import { SettingsPanel } from './components/SettingsPanel';
import { PasteDialog } from './components/PasteDialog';
import { detectThread } from './lib/email';
import { FindAnything } from './components/FindAnything';
import { quotePlace } from './lib/search';
import { sameText } from './lib/twin';
import { firstRealChapter } from './lib/study';
import { download, makeBackup, restoreBackup } from './lib/export';
import { useSync } from './hooks/useSync';
import { applyUpdate } from './lib/swUpdate';
import { Toast } from './components/Toast';
import { applyComfort, mediaNow, pickTheme, watchMedia } from './lib/comfort';
import { keepOnDevice } from './lib/onDevice';
import { useBackLayer } from './hooks/useBackLayer';
import { keepFileCover } from './lib/cover';
import { putBackWant } from './components/WantToRead';
import { earlierTitle, sameParagraphs } from './lib/versions';

// The study page is opt-in, so it loads only when opened.
const Study = lazy(() => import('./components/Study').then((m) => ({ default: m.Study })));
// Quote cards draw on a canvas, only when asked for.
const ShareCard = lazy(() => import('./components/ShareCard').then((m) => ({ default: m.ShareCard })));

type View =
  | { kind: 'library' }
  | { kind: 'reader'; book: StoredBook; index: number; peekFrom?: number }
  | { kind: 'study'; book: StoredBook; index: number; fromReader: boolean };

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [view, setView] = useState<View>({ kind: 'library' });
  const [books, setBooks] = useState<BookMeta[]>([]);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // "Add a free AI key" prompts open Settings at the AI section.
  useEffect(() => {
    const on = (e: Event) => {
      setSettingsOpen(true);
      const id = (e as CustomEvent<string>).detail;
      window.setTimeout(
        () =>
          document.getElementById(id)?.scrollIntoView({
            block: 'start',
            behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
          }),
        120,
      );
    };
    window.addEventListener('matilda:open-settings', on);
    return () => window.removeEventListener('matilda:open-settings', on);
  }, []);
  const [pasting, setPasting] = useState(false);
  const [finding, setFinding] = useState(false);
  const [sharing, setSharing] = useState<Quote | null>(null);
  const [importing, setImporting] = useState<{
    name: string;
    pct: number;
  } | null>(null);
  const [error, setError] = useState('');
  const [summaries, setSummaries] = useState<Record<number, string>>({});
  const [summaryBusy, setSummaryBusy] = useState<number | null>(null);
  const [summaryError, setSummaryError] = useState<{
    chapter: number;
    message: string;
  } | null>(null);

  const [notice, setNotice] = useState(() => {
    if (!sessionStorage.getItem('matilda:updated')) return '';
    sessionStorage.removeItem('matilda:updated');
    return 'Matilda is up to date. See What’s new at the foot of Settings.';
  });
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    const on = () => setUpdated(true);
    window.addEventListener('matilda:updated', on);
    return () => window.removeEventListener('matilda:updated', on);
  }, []);
  const installEvt = useRef<(Event & { prompt: () => Promise<void> }) | null>(null);
  const [canInstall, setCanInstall] = useState(false);
  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      installEvt.current = e as Event & { prompt: () => Promise<void> };
      setCanInstall(true);
    };
    const onInstalled = () => setCanInstall(false);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  const [undo, setUndo] = useState<{
    label: string;
    run: () => Promise<void>;
    /** The button's words, when it does more than undo. */
    button?: string;
  } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = window.setTimeout(() => setUndo(null), 6000);
    return () => window.clearTimeout(t);
  }, [undo]);
  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const update = useCallback((p: Partial<Settings>) => setSettings((s) => ({ ...s, ...p })), []);

  const [deviceDark, setDeviceDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const on = () => setDeviceDark(mq.matches);
    mq?.addEventListener('change', on);
    return () => mq?.removeEventListener('change', on);
  }, []);

  // Cloud AI is refused while a book kept on this device only is open. Set while rendering, so it is in place before the reader's own effects run.
  keepOnDevice(view.kind !== 'library' && !!view.book.confidential);

  // Windows contrast themes and "increase contrast" settings can switch Matilda to high contrast.
  const [deviceContrast, setDeviceContrast] = useState(() => mediaNow('(prefers-contrast: more)'));
  useEffect(() => watchMedia('(prefers-contrast: more)', setDeviceContrast), []);

  useEffect(() => {
    saveSettings(settings);
    applyTheme(themeById(pickTheme(settings, { dark: deviceDark, contrast: deviceContrast })));
    applyFont(fontById(settings.font));
    applyComfort(settings);
  }, [settings, deviceDark, deviceContrast]);

  const refresh = useCallback(async () => {
    const list = await listBooks();
    setBooks(list);
    setProgress(await allProgress(list.map((b) => b.id)));
    setQuotes(await listQuotes());
  }, []);

  const sync = useSync(settings, () => void refresh());

  useEffect(() => {
    void refresh();
    // Ask the browser to keep the library even when storage runs low.
    void navigator.storage?.persist?.().catch(() => {});
  }, [refresh]);

  const addBook = useCallback(async (parsed: Awaited<ReturnType<typeof importFile>>, onDevice?: boolean) => {
    const book: StoredBook = {
      id: uid(),
      title: parsed.title,
      author: parsed.author,
      format: parsed.format,
      addedAt: Date.now(),
      wordCount: parsed.wordCount,
      chapterCount: parsed.chapters.length,
      hue: Math.floor(Math.random() * 6),
      chapters: parsed.chapters,
      edition: parsed.edition,
      ...(onDevice ? { confidential: true } : {}),
    };
    await saveBook(book);
    await keepFileCover(book.id, parsed.coverImages);
    const shelf = await shelveNewBook(book.id);
    if (shelf) setNotice(`Added to ${shelf}`);
    keepData();
    return book;
  }, []);

  /** The book on the shelf that holds the same text as a new import, if any (whatever it has been renamed to). */
  const findTwin = useCallback(async (parsed: Awaited<ReturnType<typeof importFile>>): Promise<BookMeta | undefined> => {
    const sameMeta = (b: BookMeta) => b.title === parsed.title && (b.author ?? '') === (parsed.author ?? '');
    const candidates = (await listBooks())
      .filter((b) => b.format === parsed.format && (sameMeta(b) || Math.abs(b.wordCount - parsed.wordCount) <= parsed.wordCount * 0.2))
      .sort((a, b) => Number(sameMeta(b)) - Number(sameMeta(a)) || Math.abs(a.wordCount - parsed.wordCount) - Math.abs(b.wordCount - parsed.wordCount))
      .slice(0, 8);
    for (const c of candidates) {
      const full = await loadBook(c.id);
      if (full && sameText(full.chapters, parsed.chapters)) return c;
    }
    return undefined;
  }, []);

  const onImport = useCallback(
    async (files: FileList | File[]) => {
      setError('');
      for (const file of Array.from(files)) {
        setImporting({ name: file.name, pct: 0 });
        try {
          // A Matilda backup dropped on the shelf is restored, not read as a book.
          if (/\.json$/i.test(file.name)) {
            const r = await restoreBackup(file);
            update(r.settings);
            setNotice(`Restored ${r.books} book${r.books === 1 ? '' : 's'} and ${r.quotes} quote${r.quotes === 1 ? '' : 's'}`);
            continue;
          }
          const parsed = await importFile(file, settings, (pct) => setImporting({ name: file.name, pct }));
          // Adding a book that's already on the shelf refreshes it in place, keeping your place and quotes,
          // but only when the text is the same: a second translation or another memo with the same title is a new book.
          const twin = await findTwin(parsed);
          if (twin) {
            const before = await loadBook(twin.id);
            await saveBook({
              ...twin,
              chapters: parsed.chapters,
              wordCount: parsed.wordCount,
              chapterCount: parsed.chapters.length,
              // Edition details typed on the shelf win over what the file says.
              edition: twin.edition ?? parsed.edition,
              updatedAt: Date.now(),
            });
            await keepFileCover(twin.id, parsed.coverImages);
            // A revised version (a new draft of a contract) is close enough to count as the same text: offer to keep both.
            if (!before || sameParagraphs(before.chapters, parsed.chapters)) setNotice(`${twin.title} was already on your shelf, so it has been refreshed`);
            else
              setUndo({
                label: `${twin.title} was already on your shelf, so it now has this file’s text.`,
                button: 'Keep both versions',
                run: async () => {
                  // The older copy keeps your place and is renamed, so the two can be told apart on the shelf and when comparing.
                  const taken = (await listBooks()).map((b) => b.title);
                  const title = earlierTitle(before.title, taken);
                  await saveBook({ ...before, title, updatedAt: Date.now() });
                  await addBook(parsed);
                  await refresh();
                  setNotice(`Kept both versions. The older one is now called ${title}.`);
                },
              });
            continue;
          }
          await addBook(parsed);
          const ticked = await tickOffWant(parsed.title, parsed.author);
          if (ticked) setUndo({ label: `Ticked ${ticked.item.title} off your want-to-read list`, run: () => putBackWant(ticked.item, ticked.at) });
          if (books.some((b) => b.title === parsed.title))
            setNotice(`Added ${parsed.title} as a new book. One with the same title is already on your shelf, but the text is different.`);
        } catch (e) {
          setError(`Couldn’t add ${file.name}. ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setImporting(null);
      await refresh();
    },
    [settings, addBook, refresh, findTwin, books],
  );

  // Books opened with Matilda (installed app on a computer) or shared to it (Android share sheet).
  useEffect(() => {
    const lq = (
      window as unknown as {
        launchQueue?: {
          setConsumer: (f: (p: { files: FileSystemFileHandle[] }) => void) => void;
        };
      }
    ).launchQueue;
    lq?.setConsumer(async (p) => {
      if (!p.files?.length) return;
      void onImport(await Promise.all(p.files.map((h) => h.getFile())));
    });
    if (new URLSearchParams(location.search).has('shared') && 'caches' in window) {
      history.replaceState(null, '', location.pathname);
      void (async () => {
        const cache = await caches.open('matilda-share');
        const files: File[] = [];
        for (const req of await cache.keys()) {
          const res = await cache.match(req);
          if (res) files.push(new File([await res.blob()], decodeURIComponent(res.headers.get('x-name') ?? 'Shared book')));
          await cache.delete(req);
        }
        if (files.length) void onImport(files);
      })();
    }
    // Run once, at start-up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openBook = useCallback(async (id: string, chapter?: number, at?: number, peek?: boolean) => {
    const book = await loadBook(id);
    if (!book) return;
    const saved = await getProgress(id);
    let index = saved?.index ?? 0;
    // A book opened for the first time starts after the cover, copyright and contents pages.
    if (!saved && chapter === undefined && at === undefined) chapter = firstRealChapter(book.chapters);
    if (chapter !== undefined) index = tokenize(book.chapters.slice(0, chapter)).tokens.length;
    // A search result opens at the very word.
    if (at !== undefined) index = at;
    // A peek ("Read in context") leaves the saved place, and the shelf order, as they were.
    const peekFrom = peek ? (saved?.index ?? tokenize(book.chapters.slice(0, firstRealChapter(book.chapters))).tokens.length) : undefined;
    if (!peek) await touchBook(id);
    const cached: Record<number, string> = {};
    await Promise.all(
      book.chapters.map(async (_, i) => {
        const s = await getSummary(id, i);
        if (s) cached[i] = s;
      }),
    );
    setSummaries(cached);
    setSummaryError(null);
    setView({ kind: 'reader', book, index, peekFrom });
  }, []);

  /** Open a saved quote's book paused at the quote, without moving the saved place. */
  const readInContext = useCallback(
    async (q: Quote) => {
      const book = await loadBook(q.bookId);
      if (!book) {
        setNotice('That book is no longer on your shelf.');
        return;
      }
      const place = quotePlace(
        tokenize(book.chapters),
        book.chapters.map((c) => c.title),
        q,
      );
      if (!place) {
        setNotice('Couldn’t find that quote in the book. It may have been changed since.');
        return;
      }
      await openBook(q.bookId, undefined, place.index, true);
      if (!place.exact) setNotice('Couldn’t find the exact words, so here’s the start of their chapter.');
    },
    [openBook],
  );

  /**
   * Add pasted text as a new document (`open` reads it straight away), or, when the same text was pasted
   * in the last day and is still on the shelf, open that one again.
   */
  const addPasted = useCallback(
    async (text: string, html: string | undefined, title: string, open: boolean, onDevice?: boolean, tidy?: boolean) => {
      const key = pasteKey(text);
      const shelf = await listBooks();
      const again = recentPaste(loadPasteLog(), key, Date.now(), (id) => shelf.some((b) => b.id === id));
      if (again && open && !onDevice) {
        await openBook(again);
        setUndo(null);
        setNotice('You pasted this earlier, so here it is again.');
        return;
      }
      let id: string;
      try {
        id = (await addBook(pastedBook(text, html, settings, title, tidy !== false), onDevice)).id;
      } catch (e) {
        setError((e as Error).message);
        return;
      }
      savePasteLog(rememberPaste(loadPasteLog(), key, id, Date.now()));
      await refresh();
      if (!open) return;
      await openBook(id);
      const emails = tidy === false ? 0 : detectThread(text);
      setUndo({
        label: emails ? `Tidied an email thread: ${emails} messages` : 'Added from the clipboard',
        run: async () => {
          savePasteLog(forgetPaste(loadPasteLog(), key));
          abort.current?.abort();
          setView({ kind: 'library' });
          // Let the reader save its place before the document and everything about it goes.
          await new Promise((r) => window.setTimeout(r, 200));
          await deleteBook(id);
          await refresh();
        },
      });
    },
    [addBook, openBook, refresh, settings],
  );

  /** "Read clipboard" on touch screens, where there's no keyboard to paste with. */
  const readClipboard = useCallback(async () => {
    let text = '';
    let html: string | undefined;
    try {
      for (const item of (await navigator.clipboard.read?.()) ?? []) {
        if (!html && item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (!text && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
      }
    } catch {
      // Some browsers only allow plain text, below.
    }
    if (!text) text = await navigator.clipboard.readText().catch(() => '');
    if (!text && html) text = new DOMParser().parseFromString(html, 'text/html').body?.textContent ?? '';
    if (text.trim()) return void addPasted(text, html, '', true);
    setPasting(true);
    setUndo(null);
    setNotice('Matilda couldn’t read any text on the clipboard. Paste it into the box instead.');
  }, [addPasted]);
  const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !!navigator.clipboard;

  const openStudy = useCallback(async (id: string, index?: number, fromReader = false) => {
    const book = await loadBook(id);
    if (!book) return;
    const at = index ?? (await getProgress(id))?.index ?? 0;
    setView({ kind: 'study', book, index: at, fromReader });
    void listQuotes().then(setQuotes);
  }, []);

  const abort = useRef<AbortController | null>(null);
  /** Summarise one chapter, or several in turn (stopping at the first problem). */
  const summarise = useCallback(
    async (which: number | number[]) => {
      if (view.kind !== 'reader') return;
      if (!hasAi(settings)) {
        openAiSettings();
        return;
      }
      const { book } = view;
      abort.current?.abort();
      const ac = new AbortController();
      abort.current = ac;
      setSummaryBusy(null);
      setSummaryError(null);
      for (const chapter of Array.isArray(which) ? which : [which]) {
        if (ac.signal.aborted) return;
        setSummaryBusy(chapter);
        try {
          const { summarize } = await import('./lib/ai');
          const c = book.chapters[chapter];
          const text = await summarize(aiKeys(settings), book, c.title, c.paras.map((p) => p.text).join('\n\n'), ac.signal);
          await saveSummary(book.id, chapter, text);
          setSummaries((s) => ({ ...s, [chapter]: text }));
        } catch (e) {
          if ((e as Error).name !== 'AbortError')
            setSummaryError({
              chapter,
              message: (e as Error).name === 'AiError' ? (e as Error).message : `Something went wrong: ${(e as Error).message}`,
            });
          return;
        } finally {
          if (abort.current === ac) setSummaryBusy(null);
        }
      }
    },
    [view, settings],
  );

  const exitReader = useCallback(async () => {
    abort.current?.abort();
    setView({ kind: 'library' });
    // Give the reader a moment to save its final position.
    window.setTimeout(() => void refresh(), 150);
  }, [refresh]);

  // The phone's Back button closes the top sheet or dialog, or goes from the reader or study page back to the library.
  useBackLayer(view.kind !== 'library' && view.kind, () => {
    if (view.kind === 'study' && view.fromReader) void openBook(view.book.id);
    else void exitReader();
  });
  useBackLayer(settingsOpen && 'settings', () => setSettingsOpen(false));
  useBackLayer(pasting && 'paste', () => setPasting(false));
  useBackLayer(finding && 'find', () => setFinding(false));
  useBackLayer(sharing && 'share', () => setSharing(null));

  // Find anything: / or Ctrl+K (Cmd+K on a Mac) in the library.
  const libraryFree = view.kind === 'library' && !finding && !pasting && !settingsOpen && !sharing;
  useEffect(() => {
    if (!libraryFree) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]') || document.querySelector('.modal')) return;
      const k = e.key.toLowerCase();
      if ((k === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) || (k === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey)) {
        e.preventDefault();
        setFinding(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [libraryFree]);

  // Paste anywhere: Ctrl+V (Cmd+V on a Mac) in the library, outside fields and dialogs, reads the clipboard at once.
  useEffect(() => {
    if (!libraryFree) return;
    const onPaste = (e: ClipboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable], [role=dialog]') || document.querySelector('.modal')) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      if (!text.trim()) return;
      e.preventDefault();
      void addPasted(text, e.clipboardData?.getData('text/html') || undefined, '', true);
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [libraryFree, addPasted]);

  return (
    <>
      {view.kind === 'study' ? (
        <Suspense fallback={<main className="study" aria-busy="true" />}>
          <Study
            key={view.book.id}
            book={view.book}
            index={view.index}
            books={books}
            quotes={quotes}
            settings={settings}
            fromReader={view.fromReader}
            onBack={() => (view.fromReader ? void openBook(view.book.id) : void exitReader())}
            onRead={async (index) => {
              await saveProgress(view.book.id, {
                ...((await getProgress(view.book.id)) ?? {
                  wordsRead: 0,
                  secondsRead: 0,
                }),
                index,
                updatedAt: Date.now(),
              });
              void openBook(view.book.id);
            }}
            onOpenSettings={() => setSettingsOpen(true)}
            onQuotesChanged={async () => setQuotes(await listQuotes())}
          />
        </Suspense>
      ) : view.kind === 'library' ? (
        <Library
          books={books}
          progress={progress}
          quotes={quotes}
          settings={settings}
          importing={importing}
          error={error}
          onImport={onImport}
          onPaste={() => setPasting(true)}
          onReadClipboard={touch ? () => void readClipboard() : undefined}
          onFind={() => setFinding(true)}
          onSample={async () => {
            const b = await addBook(finalize(textBook(SAMPLE_TEXT, SAMPLE_TITLE), 'txt', settings));
            await refresh();
            void openBook(b.id);
          }}
          onOpen={openBook}
          onDelete={async (id) => {
            await deleteBook(id);
            await refresh();
          }}
          onRename={async (id, title, author) => {
            await renameBook(id, title, author);
            await refresh();
          }}
          onSetDeadline={async (id, d) => {
            await setDeadline(id, d);
            await refresh();
          }}
          onSetEdition={async (id, e) => {
            await setEdition(id, e);
            await refresh();
          }}
          onRemoveQuote={async (id) => {
            const gone = quotes.find((q) => q.id === id);
            await removeQuote(id);
            setQuotes(await listQuotes());
            if (gone)
              setUndo({
                label: 'Quote deleted',
                run: async () => {
                  await addQuote({ ...gone, updatedAt: Date.now() });
                  setQuotes(await listQuotes());
                },
              });
          }}
          onQuotesChanged={async () => setQuotes(await listQuotes())}
          onProgressChanged={() => void refresh()}
          onReadQuote={(q) => void readInContext(q)}
          onShareQuote={setSharing}
          onOpenSettings={() => setSettingsOpen(true)}
          onStudy={settings.studyMode ? (id) => void openStudy(id) : undefined}
          onDismissError={() => setError('')}
          syncStatus={
            sync.email
              ? {
                  busy: sync.busy,
                  lastSynced: sync.lastSynced,
                  error: sync.error,
                  online: sync.online,
                }
              : null
          }
          syncAvailable={sync.available && !sync.email}
        />
      ) : (
        <Reader
          key={view.book.id}
          book={view.book}
          initialIndex={view.index}
          peekFrom={view.peekFrom}
          settings={settings}
          update={update}
          onExit={exitReader}
          onOpenSettings={() => setSettingsOpen(true)}
          onStudy={settings.studyMode ? (index) => void openStudy(view.book.id, index, true) : undefined}
          onSummarise={summarise}
          summaryFor={(c) => summaries[c]}
          summaryBusy={summaryBusy}
          summaryError={summaryError}
          onOpenBook={(id, at) => void openBook(id, undefined, at, true)}
        />
      )}

      <SettingsPanel
        open={settingsOpen}
        settings={settings}
        update={update}
        onClose={() => setSettingsOpen(false)}
        onBackup={async () => {
          download(await makeBackup(settings), `matilda-backup-${new Date().toISOString().slice(0, 10)}.json`);
          setNotice('Backup downloaded');
        }}
        onRestore={async (f) => {
          try {
            const r = await restoreBackup(f);
            update(r.settings);
            await refresh();
            setNotice(`Restored ${r.books} book${r.books === 1 ? '' : 's'} and ${r.quotes} quote${r.quotes === 1 ? '' : 's'}`);
          } catch (e) {
            setNotice((e as Error).message);
          }
        }}
        canInstall={canInstall}
        sync={sync}
        onInstall={async () => {
          await installEvt.current?.prompt();
          installEvt.current = null;
          setCanInstall(false);
        }}
      />

      {updated && view.kind === 'library' && (
        <div className="update-bar" role="status">
          <span>A new version of Matilda is ready.</span>
          <button
            className="btn btn--sm"
            onClick={applyUpdate}
          >
            Reload
          </button>
          <button className="btn btn--ghost btn--sm" onClick={() => setUpdated(false)} aria-label="Later">
            Later
          </button>
        </div>
      )}

      {notice && !undo && <Toast>{notice}</Toast>}
      {undo && (
        <Toast>
          {undo.label}{' '}
          <button
            className="link toast__undo"
            onClick={() => {
              void undo.run();
              setUndo(null);
            }}
          >
            {undo.button ?? 'Undo'}
          </button>
        </Toast>
      )}

      {finding && view.kind === 'library' && (
        <FindAnything
          books={books}
          progress={progress}
          quotes={quotes}
          onClose={() => setFinding(false)}
          onOpen={(id, chapter, at) => {
            setFinding(false);
            // A match inside the text opens as a peek, so your saved place stays where it was.
            void openBook(id, chapter, at, at !== undefined);
          }}
          onQuote={(q) => {
            setFinding(false);
            void readInContext(q);
          }}
        />
      )}

      {pasting && (
        <PasteDialog
          onClose={() => setPasting(false)}
          onSave={(title, text, html, onDevice, tidy) => {
            setPasting(false);
            void addPasted(text, html, title, false, onDevice, tidy);
          }}
        />
      )}

      {sharing && (
        <Suspense fallback={null}>
          <ShareCard quote={sharing} settings={settings} onClose={() => setSharing(null)} />
        </Suspense>
      )}
    </>
  );
}

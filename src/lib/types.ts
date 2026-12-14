export interface Para {
  text: string;
  /** Lines inside the paragraph are meaningful (poetry, drama, letters). */
  verse?: boolean;
  heading?: boolean;
  /** Printed page number where the paragraph starts, when known. */
  page?: string;
  /** For joined verse: the page each line is on. */
  linePages?: (string | undefined)[];
  /** For verse: the printed line number of each line, when the edition numbers its lines. */
  lineNos?: (number | undefined)[];
  /** The edition's own footnotes and endnotes: `at` is the word in the paragraph that carries the note. */
  notes?: ParaNote[];
}

/** One of the edition's notes, kept out of the reading text and shown on the paused page. */
export interface ParaNote {
  /** Word offset in the paragraph (counted as the reader counts words) of the word the note marker follows. */
  at: number;
  text: string;
  /** The edition's own marker: "1", "*", "a". */
  label: string;
}

export interface Chapter {
  title: string;
  paras: Para[];
}

/** Publication details used for references and works cited lists. */
export interface Edition {
  translator?: string;
  editor?: string;
  publisher?: string;
  year?: string;
  edition?: string;
  place?: string;
}

export interface ParsedBook {
  title: string;
  author?: string;
  chapters: Chapter[];
  edition?: Edition;
}

export interface BookMeta {
  id: string;
  title: string;
  author?: string;
  format: string;
  addedAt: number;
  wordCount: number;
  chapterCount: number;
  /** Index into the theme's spine colours. */
  hue: number;
  lastOpened?: number;
  /** Reading plan: finish by this date (YYYY-MM-DD). */
  deadline?: string;
  /** When the title, author or plan last changed (for sync). */
  updatedAt?: number;
  edition?: Edition;
  /** Keep on this device only: never synced, never sent to a cloud AI. */
  confidential?: boolean;
}

export interface StoredBook extends BookMeta {
  chapters: Chapter[];
}

export interface Progress {
  index: number;
  updatedAt: number;
  wordsRead: number;
  secondsRead: number;
  /** Seconds read per day, keyed YYYY-MM-DD. */
  daily?: Record<string, number>;
  /** Words read per day, keyed YYYY-MM-DD. */
  dailyWords?: Record<string, number>;
  /** When the reader reached the last word. */
  finishedAt?: number;
  /** This book's own reading speed, when it differs from the default. */
  wpm?: number;
}

export interface Quote {
  id: string;
  bookId: string;
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  text: string;
  createdAt: number;
  page?: string;
  tags?: string[];
  /** The reader's own note on why the quote matters. */
  note?: string;
  /** Token index of the quote's first word, for "Read in context". */
  at?: number;
  /** Printed line numbers, for verse ("505–512"). */
  lines?: string;
  /** Spaced repetition state for flashcards. */
  review?: { due: number; interval: number; ease: number };
  /** When tags or review state last changed (for sync). */
  updatedAt?: number;
}

/** Punctuation weight that ends a token, used for natural pauses. */
export type Stop = 0 | 1 | 2 | 3 | 4; // none, clause, sentence, paragraph, heading

export interface Token {
  text: string;
  chapter: number;
  para: number; // global paragraph index
  stop: Stop;
  lineEnd: boolean; // end of a verse line
  sentenceStart: boolean;
  page?: string;
  /** Printed line number of the verse line this word is on, when known. */
  line?: number;
}

export interface Settings {
  theme: string;
  /** Dark theme to switch to when the device is in dark mode; empty for never. */
  darkTheme: string;
  /** Speed training: add 20 wpm each minute of reading, up to 100 more than you started. */
  speedTraining: boolean;
  /** Write a summary automatically when the reader reaches the end of a chapter. */
  autoSummary: boolean;
  /** Read with the words highlighted in place on the page, instead of one at a time. */
  pageMode: boolean;
  font: string;
  wpm: number;
  chunk: 1 | 2 | 3;
  pauseStrength: number; // 0..2
  rampUp: boolean;
  autoRewind: number; // words stepped back on resume
  showContext: boolean;
  pivot: boolean;
  guides: boolean;
  textScale: number; // 0.8..1.6
  pauseAtChapterEnd: boolean;
  breakMinutes: number; // 0 = off
  holdToRead: boolean;
  removeLineNumbers: boolean;
  removeFootnoteMarkers: boolean;
  /** Which AI writes summaries and notes. Gemini has a free tier. */
  aiProvider: 'gemini' | 'claude' | 'local' | 'ollama';
  localModel: string;
  ollamaUrl: string;
  ollamaModel: string;
  geminiKey: string;
  geminiModel: string;
  apiKey: string;
  summaryModel: string;
  /** Your own Supabase project, if the site wasn't built with one. */
  syncUrl: string;
  syncKey: string;
  studyMode: boolean;
  listen: boolean;
  voice: string;
  // New in the December feature round (defaults in settings.ts).
  /** With 2 or 3 words at a time, keep small words with the word they belong to. */
  phraseChunks: boolean;
  /** Each book remembers its own speed. */
  bookSpeed: boolean;
  /** 0 standard, 1 roomy, 2 extra roomy letter, word and line spacing. */
  spacing: 0 | 1 | 2;
  /** Line text up on the left instead of justifying it. */
  ragged: boolean;
  /** Switch to a high-contrast theme when the device asks for more contrast. */
  followContrast: boolean;
  /** Labels for the quick tags saved with keys 1 to 4. */
  quickTags: string[];
  /** Last chosen length of a timed sitting, in minutes. */
  sittingMinutes: number;
  /** Weekly goal: days a week to read (0 = off, 7 = every day). */
  goalDays: number;
  /** Weekly goal: minutes that make a day count. */
  goalMinutes: number;
  /** Stop at each chapter end with the names and rare words of the chapter ahead, unfolded. */
  chapterPreview: boolean;
  /** Give words rare in this book a little longer on their first appearances. */
  rareWordPause: boolean;
  /** A very short blank after each sentence, to blink in. */
  blinkGap: boolean;
  /** Keep a list of the words looked up (My words). */
  keepWords: boolean;
}

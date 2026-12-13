export interface Para {
  text: string;
  /** Lines inside the paragraph are meaningful (poetry, drama, letters). */
  verse?: boolean;
  heading?: boolean;
  /** Printed page number where the paragraph starts, when known. */
  page?: string;
  /** For joined verse: the page each line is on. */
  linePages?: (string | undefined)[];
}

export interface Chapter {
  title: string;
  paras: Para[];
}

export interface ParsedBook {
  title: string;
  author?: string;
  chapters: Chapter[];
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
}

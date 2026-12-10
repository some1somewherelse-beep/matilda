export interface Para {
  text: string;
  /** Lines inside the paragraph are meaningful (poetry, drama, letters). */
  verse?: boolean;
  heading?: boolean;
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
}

export interface StoredBook extends BookMeta {
  chapters: Chapter[];
}

export interface Progress {
  index: number;
  updatedAt: number;
  wordsRead: number;
  secondsRead: number;
}

export interface Quote {
  id: string;
  bookId: string;
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  text: string;
  createdAt: number;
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
}

export interface Settings {
  theme: string;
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
  apiKey: string;
  summaryModel: string;
}

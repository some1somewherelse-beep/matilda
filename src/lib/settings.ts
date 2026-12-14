import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'library',
  darkTheme: '',
  speedTraining: false,
  autoSummary: false,
  pageMode: false,
  font: 'calisto',
  wpm: 400,
  chunk: 1,
  pauseStrength: 1,
  rampUp: true,
  autoRewind: 3,
  showContext: true,
  pivot: true,
  guides: true,
  textScale: 1,
  pauseAtChapterEnd: true,
  breakMinutes: 20,
  holdToRead: false,
  removeLineNumbers: true,
  removeFootnoteMarkers: true,
  aiProvider: 'gemini',
  geminiKey: '',
  geminiModel: 'gemini-3.6-flash',
  localModel: 'Qwen3.5-4B-q4f16_1-MLC',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'qwen3:14b',
  apiKey: '',
  summaryModel: 'claude-opus-5-5',
  syncUrl: '',
  syncKey: '',
  studyMode: false,
  listen: false,
  voice: '',
  phraseChunks: true,
  bookSpeed: true,
  spacing: 0,
  ragged: false,
  followContrast: true,
  quickTags: ['Action', 'Decision', 'Risk', 'Question'],
  sittingMinutes: 10,
  goalDays: 0,
  goalMinutes: 10,
  chapterPreview: false,
  rareWordPause: true,
  blinkGap: false,
  keepWords: true,
};

const KEY = 'matilda:settings';

export function loadSettings(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    // People who already added a Claude key keep using Claude.
    if (!saved.aiProvider && saved.apiKey) saved.aiProvider = 'claude';
    return { ...DEFAULT_SETTINGS, ...saved };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export const SPEED_PRESETS = [200, 400, 600, 800, 1000];

export const LOCAL_MODELS = [
  {
    id: 'Qwen3.5-4B-q4f16_1-MLC',
    name: 'Qwen 3.5 4B',
    size: 'about 2.5 GB download',
    note: 'Recommended: the most careful summaries that fit most laptops (needs about 4 GB of graphics memory)',
  },
  {
    id: 'Qwen3.5-2B-q4f16_1-MLC',
    name: 'Qwen 3.5 2B',
    size: 'about 1.3 GB download',
    note: 'Lighter, for phones and older laptops; less reliable on hard texts',
  },
  {
    id: 'Qwen3.5-9B-q4f16_1-MLC',
    name: 'Qwen 3.5 9B',
    size: 'about 5 GB download',
    note: 'Most accurate in the browser; needs a strong graphics card (about 7 GB)',
  },
];

export const GEMINI_MODELS = [
  { id: 'gemini-3.6-flash', name: 'Gemini 3.6 Flash', note: 'Free, good all-rounder' },
  { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash-Lite', note: 'Free, fastest, higher daily limits' },
];

/** The key and model for whichever AI the reader picked. */
export function aiKeys(s: Pick<Settings, 'aiProvider' | 'geminiKey' | 'geminiModel' | 'apiKey' | 'summaryModel' | 'localModel' | 'ollamaUrl' | 'ollamaModel'>) {
  switch (s.aiProvider) {
    case 'claude':
      return { provider: 'claude' as const, apiKey: s.apiKey, model: s.summaryModel };
    case 'local':
      // No key: the model runs on this device.
      return { provider: 'local' as const, apiKey: typeof navigator !== 'undefined' && 'gpu' in navigator ? 'on-device' : '', model: s.localModel };
    case 'ollama':
      return { provider: 'ollama' as const, apiKey: s.ollamaUrl, model: s.ollamaModel };
    default:
      return { provider: 'gemini' as const, apiKey: s.geminiKey, model: s.geminiModel };
  }
}
export const hasAi = (s: Parameters<typeof aiKeys>[0]) => !!aiKeys(s).apiKey;

export const SUMMARY_MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Best insight into themes and character' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: 'Faster, about half the cost' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Fastest and cheapest' },
];

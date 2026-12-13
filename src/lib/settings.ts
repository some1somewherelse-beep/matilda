import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'library',
  darkTheme: '',
  speedTraining: false,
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
  apiKey: '',
  summaryModel: 'claude-opus-5-5',
  syncUrl: '',
  syncKey: '',
  studyMode: false,
  listen: false,
  voice: '',
};

const KEY = 'matilda:settings';

export function loadSettings(): Settings {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

export const SPEED_PRESETS = [200, 400, 600, 800, 1000];

export const SUMMARY_MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', note: 'Best insight into themes and character' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', note: 'Faster, about half the cost' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', note: 'Fastest and cheapest' },
];

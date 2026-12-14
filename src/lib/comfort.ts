import type { Settings } from './types';
import { themeById } from './themes';

/**
 * The theme to show: the reader's own, the dark theme when the device is dark,
 * or high contrast (dark in dark mode) when the device asks for more contrast.
 */
export function pickTheme(s: Pick<Settings, 'theme' | 'darkTheme' | 'followContrast'>, device: { dark: boolean; contrast: boolean }): string {
  const chosen = s.darkTheme && device.dark ? s.darkTheme : s.theme;
  if (!s.followContrast || !device.contrast) return chosen;
  return device.dark || themeById(chosen).dark ? 'contrast-dark' : 'contrast';
}

/** Letter, word and line spacing and left-aligned text for the reading page, as attributes the stylesheet reads. */
export function applyComfort(s: Pick<Settings, 'spacing' | 'ragged'>) {
  const root = document.documentElement;
  root.dataset.spacing = String(s.spacing ?? 0);
  if (s.ragged) root.dataset.ragged = 'true';
  else delete root.dataset.ragged;
}

/** Whether a media query matches now, kept up to date. */
export function watchMedia(query: string, on: (matches: boolean) => void): () => void {
  const mq = typeof window !== 'undefined' ? window.matchMedia?.(query) : undefined;
  if (!mq) return () => {};
  const fn = () => on(mq.matches);
  mq.addEventListener('change', fn);
  return () => mq.removeEventListener('change', fn);
}
export const mediaNow = (query: string) => (typeof window !== 'undefined' && window.matchMedia?.(query).matches) || false;

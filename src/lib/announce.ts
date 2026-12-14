import { sentenceEndAfter, sentenceStartBefore, type Tokenized } from './rsvp';

/**
 * Screen-reader announcements. They go into the one live region the toasts use (mounted for the whole visit),
 * in a visually hidden line of their own. Saying the same text twice is said twice: the line is emptied first
 * and refilled a moment later, so screen readers notice the change.
 */
let timer: ReturnType<typeof setTimeout> | undefined;
export function announce(text: string): void {
  if (typeof document === 'undefined' || !text) return;
  let region = document.getElementById('matilda-live');
  if (!region) {
    region = document.createElement('div');
    region.id = 'matilda-live';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    document.body.appendChild(region);
  }
  let line = document.getElementById('matilda-say');
  if (!line) {
    line = document.createElement('p');
    line.id = 'matilda-say';
    line.className = 'sr-only';
    region.appendChild(line);
  }
  line.textContent = '';
  clearTimeout(timer);
  const el = line;
  timer = setTimeout(() => {
    el.textContent = text;
  }, 80);
}

/** A time to be read aloud: "under a minute", "12 minutes", "about 2 hours" style, without abbreviations. */
export function spokenDuration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'under a minute';
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (min < 60) return plural(min, 'minute');
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${plural(h, 'hour')} ${plural(m, 'minute')}` : plural(h, 'hour');
}

/** The sentence around word `i`, as text. */
export function sentenceText(tk: Tokenized, i: number): string {
  if (!tk.tokens.length) return '';
  const at = Math.max(0, Math.min(tk.tokens.length - 1, i));
  const a = sentenceStartBefore(tk.tokens, at);
  const b = sentenceEndAfter(tk.tokens, at);
  return tk.tokens
    .slice(a, b + 1)
    .map((t) => t.text)
    .join(' ');
}

/** "Book 1, page 12" (or "Chapter 3" when the book has no title for it, and no page when it has none). */
export function placeName(tk: Tokenized, titles: string[], i: number): string {
  const t = tk.tokens[i];
  if (!t) return '';
  const title = titles[t.chapter]?.trim() || `Chapter ${t.chapter + 1}`;
  return t.page ? `${title}, page ${t.page}` : title;
}

/** What pausing says: "Paused. Book 1, page 12: Tell me about a complicated man." */
export function pausedText(tk: Tokenized, titles: string[], i: number): string {
  const place = placeName(tk, titles, i);
  const s = sentenceText(tk, i);
  return `Paused. ${place}${s ? `: ${s}` : '.'}`;
}

/** What I says: "Chapter 3 of 24, page 45, 38% through, about 2 hours left". */
export function whereText(tk: Tokenized, i: number, leftMs: number): string {
  const t = tk.tokens[i];
  if (!t) return '';
  const chapters = tk.chapterStart.length;
  const pct = Math.round((i / Math.max(1, tk.tokens.length - 1)) * 100);
  return [
    chapters > 1 ? `Chapter ${t.chapter + 1} of ${chapters}` : '',
    t.page ? `page ${t.page}` : '',
    `${pct}% through`,
    pct >= 100 ? '' : `about ${spokenDuration(leftMs)} left`,
  ]
    .filter(Boolean)
    .join(', ')
    .replace(/^./, (c) => c.toUpperCase());
}

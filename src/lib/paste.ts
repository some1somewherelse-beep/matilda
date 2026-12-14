/** Helpers for text pasted or read from the clipboard: its title, and spotting the same text pasted twice. */

const MAX_TITLE = 70;

/** A title from a pasted document's first heading, else its first line, cut at a word near 70 letters. */
export function pasteTitle(text: string, heading?: string): string {
  const pick = (heading ?? '').replace(/\s+/g, ' ').trim() || firstLine(text);
  if (!pick) return 'Pasted text';
  if (pick.length <= MAX_TITLE) return pick;
  const cut = pick.slice(0, MAX_TITLE + 1);
  const space = cut.lastIndexOf(' ');
  return (space > 30 ? cut.slice(0, space) : cut.slice(0, MAX_TITLE)).replace(/[\s,;:.–—-]+$/, '') + '…';
}

function firstLine(text: string): string {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .replace(/^\s*(#{1,6}\s+|[-*+•>]\s+|\d+[.)]\s+)/, '')
      .replace(/[*_`]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (/[\p{L}\p{N}]/u.test(line)) return line;
  }
  return '';
}

/** Whether plain text is written in Markdown with headings ("# Title", "## Part one"). */
export function looksLikeMarkdown(text: string): boolean {
  return /^#{1,3}[ \t]+\S/m.test(text);
}

/** A short fingerprint of the words of a text, the same however its spaces and line ends fall. */
export function pasteKey(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}-${t.length.toString(36)}`;
}

export type PasteLog = Record<string, { id: string; at: number }>;

const DAY = 24 * 60 * 60 * 1000;
const LOG_KEY = 'matilda:pastes';

/** The document made from the same text within the last day, if it's still on the shelf. */
export function recentPaste(log: PasteLog, key: string, now: number, onShelf: (id: string) => boolean): string | undefined {
  const hit = log[key];
  return hit && now - hit.at < DAY && onShelf(hit.id) ? hit.id : undefined;
}

/** Note a new paste, and forget any more than a day old. */
export function rememberPaste(log: PasteLog, key: string, id: string, now: number): PasteLog {
  const out: PasteLog = {};
  for (const [k, v] of Object.entries(log)) if (now - v.at < DAY) out[k] = v;
  out[key] = { id, at: now };
  return out;
}

export function forgetPaste(log: PasteLog, key: string): PasteLog {
  const out = { ...log };
  delete out[key];
  return out;
}

export function loadPasteLog(): PasteLog {
  try {
    return JSON.parse(localStorage.getItem(LOG_KEY) ?? '{}') as PasteLog;
  } catch {
    return {};
  }
}

export function savePasteLog(log: PasteLog): void {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(log));
  } catch {
    // Storage full or blocked: a second paste just makes a second copy.
  }
}

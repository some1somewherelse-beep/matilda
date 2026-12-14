/**
 * Email threads: a forwarded or replied thread, pasted or saved as a file, runs newest first, repeats every
 * earlier message, and ends each one with a signature, a disclaimer or "Sent from my iPhone". This finds the
 * messages (Outlook header blocks, "-----Original Message-----", "On …, … wrote:" lines and ">" quotes), tidies
 * each one, and puts them in date order. Also reads saved .eml files.
 */
import type { Chapter, ParsedBook } from './types';
import { parasFromText } from './importers/structure';

export interface EmailMessage {
  /** The sender's name (or address when there's no name); empty for the newest message when nothing says who wrote it. */
  from: string;
  /** When it was sent, in milliseconds, if the date could be read. */
  when?: number;
  /** The date as written. */
  dateText?: string;
  subject?: string;
  /** The tidied text. */
  body: string;
  /** The message at the top of the paste, which has no header of its own: the newest. */
  latest?: boolean;
  /** Its header was a separator ("-----Original Message-----") and header block, or a "wrote:" line. */
  sure?: boolean;
}

export interface EmailThread {
  /** The subject without RE:, FW: or Fwd:, or '' when no message has one. */
  subject: string;
  /** Oldest first. */
  messages: EmailMessage[];
}

interface Head {
  from: string;
  date?: string;
  subject?: string;
  /** Found by a separator ("-----Original Message-----") or a "wrote:" line, so surely an email. */
  sure?: boolean;
}

interface Raw {
  head?: Head;
  lines: string[];
  /** Started by an "On …, … wrote:" line, so the quoted block that follows is this message. */
  wrote?: boolean;
}

/** Marks a line of an inline ">" quote, kept only if it doesn't repeat another message. */
const QUOTE = '\u0001';

// ---------------------------------------------------------------------------------------------------------
// Finding the messages

const KEY = /^\s*\*{0,2}(from|sent|date|to|cc|bcc|subject|reply-to|importance|attachments)\s*:\s*\*{0,2}\s*(.*)$/i;
const SEPARATOR =
  /^\s*(-{2,}\s*(original message|forwarded message|forwarded by .*|message transféré)\s*-{2,}|begin forwarded message:?|_{10,}|-{10,}|={10,})\s*$/i;
const TIME =
  /\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*[ap]\.?m\.?)?(?:\s*(?:GMT|UTC|BST|CET|CEST|EST|EDT|CST|CDT|PST|PDT|IST|AEST|AEDT)\b)?(?:\s*\(?[+-]\d{2}:?\d{2}\)?)?/gi;

const isQuoted = (line: string) => /^ ?>/.test(line);
const unquote = (line: string) => line.replace(/^ ?> ?/, '');
const blank = (line: string) => !line.trim();
const hasWords = (lines: string[]) => lines.some((l) => /[\p{L}\p{N}]/u.test(l));

/** An Outlook-style header block (From:, Sent: or Date:, To:, Subject:) starting at line i. */
function headerBlock(lines: string[], i: number): { head: Head; end: number } | null {
  const first = lines[i]?.match(KEY);
  if (!first || !/^(from|subject|date|sent)$/i.test(first[1])) return null;
  // The middle of a block that began with another field ("To:" first, as in a memo) isn't the start of one.
  if (i > 0 && KEY.test(lines[i - 1])) return null;
  const fields: Record<string, string> = {};
  let last = '';
  let j = i;
  while (j < lines.length && j < i + 16) {
    const m = lines[j].match(KEY);
    if (m) {
      last = m[1].toLowerCase();
      if (!(last in fields)) fields[last] = m[2].trim();
      j++;
      continue;
    }
    // A long To or Cc list wrapped onto the next line.
    if (!blank(lines[j]) && /^(to|cc|bcc)$/.test(last) && /[@;,]/.test(lines[j]) && !/[.!?]$/.test(lines[j].trim())) {
      j++;
      continue;
    }
    // Some copies put a blank line between the fields.
    if (blank(lines[j]) && j + 1 < lines.length && KEY.test(lines[j + 1]) && !/^\s*\*{0,2}from\b/i.test(lines[j + 1])) {
      j++;
      continue;
    }
    break;
  }
  if (!fields.from || !('sent' in fields || 'date' in fields) || !('to' in fields || 'subject' in fields)) return null;
  // Outlook's "Sent:", or an address, says it's an email rather than a memo's heading.
  const sure = 'sent' in fields || fields.from.includes('@') || undefined;
  // Otherwise the lines must read like a header, not like prose that happens to start "From:" and "Date:":
  // a short sender that isn't a sentence, and a date that can be read or has a time in it.
  if (!sure && !plausibleHeader(fields.from, fields.date ?? '')) return null;
  return { head: { from: personName(fields.from), date: fields.sent || fields.date || undefined, subject: fields.subject || undefined, sure }, end: j };
}

/** A From and Date pair that reads like a mail header: "Priya Shah" and "3 December 2024 at 09:14", not "the window of the train, I watched…". */
function plausibleHeader(from: string, date: string): boolean {
  const who = from.trim();
  if (!who || who.split(/\s+/).length > 6 || /[.!?…:;]["”’]?$/.test(who) || /,\s*(i|we|he|she|they|it)\b/i.test(who)) return false;
  return parseEmailDate(date) !== undefined || (date.match(TIME)?.length ?? 0) > 0;
}

/** An "On Tue, 3 Dec 2024 at 09:14, Priya Shah <priya@example.com> wrote:" line, perhaps wrapped over three lines. */
function wroteLine(lines: string[], i: number): { head: Head; end: number } | null {
  if (!/^\s*On\s/i.test(lines[i] ?? '')) return null;
  let joined = '';
  for (let k = 0; k < 3 && i + k < lines.length; k++) {
    if (k && blank(lines[i + k])) return null;
    joined = (joined + ' ' + lines[i + k]).trim();
    if (joined.length > 300) return null;
    if (/\bwrote:\s*$/i.test(joined)) {
      const head = parseWrote(joined);
      return head ? { head, end: i + k + 1 } : null;
    }
  }
  return null;
}

function parseWrote(line: string): Head | null {
  let body = line
    .replace(/^\s*On\s+/i, '')
    .replace(/\s*wrote:\s*$/i, '')
    .trim();
  const mail = body.match(/\s*(?:<\s*([^\s<>]+@[^\s<>]+)\s*>|\(\s*([^\s()]+@[^\s()]+)\s*\)|\b([^\s<>,]+@[^\s<>,]+\.[a-z]{2,}))\s*$/i);
  const address = mail ? mail[1] || mail[2] || mail[3] : '';
  if (mail) body = body.slice(0, mail.index).trim();
  let date = '';
  let name = '';
  const times = [...body.matchAll(TIME)];
  const t = times[times.length - 1];
  if (t && t.index !== undefined) {
    date = body.slice(0, t.index + t[0].length).trim();
    name = body.slice(t.index + t[0].length).trim();
  } else {
    const comma = body.lastIndexOf(',');
    if (comma < 0) return null;
    date = body.slice(0, comma).trim();
    name = body.slice(comma + 1).trim();
  }
  name = name.replace(/^[,\s]+|[,\s]+$/g, '');
  // A date needs a number in it, and a bare "On 3 May, my father wrote:" needs an address or a time to be an email.
  if (!/\d/.test(date) || (!t && !address)) return null;
  const from = personName(name || address);
  if (!from || from.split(/\s+/).length > 8) return null;
  return { from, date: date.replace(/,\s*$/, '') };
}

/** The header that starts a message at line i: a separator line and its header block, a header block, or a "wrote:" line. */
function headerAt(lines: string[], i: number): { head: Head; end: number; wrote?: boolean } | null {
  if (SEPARATOR.test(lines[i])) {
    let j = i + 1;
    while (j < lines.length && j < i + 4 && blank(lines[j])) j++;
    const h = headerBlock(lines, j);
    return h ? { head: { ...h.head, sure: true }, end: h.end } : null;
  }
  const h = headerBlock(lines, i);
  if (h) return h;
  const w = wroteLine(lines, i);
  return w ? { head: { ...w.head, sure: true }, end: w.end, wrote: true } : null;
}

/** Where a ">" quoted block starting at line i ends (blank lines inside it belong to it). */
function quotedEnd(lines: string[], i: number): number {
  let end = i;
  let j = i;
  while (j < lines.length) {
    if (isQuoted(lines[j])) end = ++j;
    else if (blank(lines[j])) j++;
    else break;
  }
  return end;
}

function firstWords(lines: string[]): number {
  return lines.findIndex((l) => !blank(l));
}

/** Walk the lines of one quoting level, adding a message for each header found; quoted blocks are walked in turn. */
function walk(lines: string[], head: Head | undefined, out: Raw[]): void {
  const own: Raw = { head, lines: [] };
  out.push(own);
  let cur = own;
  let before = own;
  let i = 0;
  while (i < lines.length) {
    const h = headerAt(lines, i);
    if (h) {
      before = cur;
      cur = { head: h.head, lines: [], wrote: h.wrote };
      out.push(cur);
      i = h.end;
      continue;
    }
    if (isQuoted(lines[i])) {
      const end = quotedEnd(lines, i);
      const inner = lines.slice(i, end).map((l) => (isQuoted(l) ? unquote(l) : l));
      const start = firstWords(inner);
      if (cur.wrote && !hasWords(cur.lines)) {
        // "On …, Priya wrote:" then her message, quoted.
        out.splice(out.indexOf(cur), 1);
        walk(inner, cur.head, out);
        // Anything after the quote is the reply, written below it.
        cur = before;
      } else if (start >= 0 && headerAt(inner, start)) {
        // Apple Mail quotes the "wrote:" line too.
        walk(inner, undefined, out);
      } else {
        cur.lines.push(...inner.map((l) => QUOTE + l));
      }
      i = end;
      continue;
    }
    cur.lines.push(lines[i]);
    i++;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Tidying one message

const SENT_FROM =
  /^\s*(sent from (my )?[\p{L}\p{N} .'’&-]{1,40}|sent from outlook for \w+|get outlook for (ios|android)( ?<[^>]*>)?|sent (via|with) [\p{L}\p{N} .'’-]{1,30}|sent from yahoo mail.*|sent from mail for windows.*)\s*$/iu;
const PLACEHOLDER = /^\s*(\[cid:[^\]]*\]|<image\d*\.\w+>|\[image:[^\]]*\])\s*$/i;
const EXTERNAL_TAG = /^\s*\[\s*(external|ext)\s*\]\s*:?\s*/i;
const BANNER =
  /(originated|comes?|came) from outside (of )?(the |our |your )?(organi[sz]ation|company|network|firm|university)|do not click (on )?links|don.t often get email from|learn why this is important|^\s*(external (email|sender|message)|caution|warning)\s*[:\-–!]/i;
const SIGN_OFF =
  /^((?:(?:kind(?:est)?|best|warm(?:est)?|many|with (?:kind |best |warm )?|all the)\s*)?(?:regards|wishes)|best|thanks|thank you|thanks (?:so|very) much|thanks again|many thanks|cheers|all the best|sincerely|yours(?: sincerely| faithfully| truly)?|speak soon|talk soon|take care|thx|ta)[,.!]*(?:\s+(.+?))?[.!]?$/i;
const NAME_LINE = /^[\p{Lu}][\p{L}'’.-]*(?:\s+[\p{Lu}][\p{L}'’.-]*){0,3}$/u;

/** A sign-off line ("Kind regards", "Thanks, Tom"), with the name on it if there is one. */
function signOff(line: string): { name?: string } | null {
  const t = line.trim();
  if (t.length > 40) return null;
  const m = t.match(SIGN_OFF);
  if (!m) return null;
  if (!m[2]) return {};
  return NAME_LINE.test(m[2]) ? { name: m[2] } : null;
}

function isDisclaimer(para: string): boolean {
  if (
    /(confidential|privileged)/i.test(para) &&
    /intended (solely |only )?(for )?(the )?(use of the )?(recipient|addressee|individual|person|named)|intended recipient|addressee/i.test(para)
  )
    return true;
  if (para.length < 500 && BANNER.test(para)) return true;
  if (para.length < 60 && /^(confidentiality( notice| statement)?|disclaimer|important notice|legal notice)\s*[:.]?$/i.test(para.trim())) return true;
  if (para.length < 300 && /(scanned (for|by) .{0,40}vir(us|ii)|consider the environment before printing)/i.test(para)) return true;
  return false;
}

/** A line of writing rather than of a signature: five words or more ending like a sentence. */
const prose = (line: string) => line.trim().split(/\s+/).length >= 5 && /[\p{Ll})][.?!:]["”’]?$/u.test(line.trim());

/** Cut a signature: everything after the last sign-off line ("Kind regards", "Thanks,") or a "-- " line, if little follows. */
export function cutSignature(lines: string[]): string[] {
  for (let s = lines.length - 1; s >= 0; s--) {
    const dashes = /^--\s*$/.test(lines[s]);
    const off = dashes ? null : signOff(lines[s]);
    if (!dashes && !off) continue;
    const after = lines.slice(s + 1);
    const filled = after.filter((l) => !blank(l));
    if (!filled.length) return lines;
    // Only a short block may go: never more than eight lines of text, or about ten in all.
    if (filled.length > 8 || after.length > 12 || filled.some((l) => l.trim().length > 70 || prose(l))) return lines;
    if (dashes) return lines.slice(0, s);
    // Keep the name just below "Kind regards", when the sign-off line doesn't already have one.
    const next = after.findIndex((l) => !blank(l));
    const keepName = !off?.name && NAME_LINE.test(after[next].trim()) && after[next].trim().length <= 40;
    return keepName ? [...lines.slice(0, s + 1), after[next].trim()] : lines.slice(0, s + 1);
  }
  return lines;
}

/** One message's text with banners, "Sent from my …" lines, disclaimers and the signature taken out. */
export function tidyBody(lines: string[]): string {
  const kept = lines.map((l) => l.replace(EXTERNAL_TAG, '')).filter((l) => !SENT_FROM.test(l.replace(QUOTE, '')) && !PLACEHOLDER.test(l.replace(QUOTE, '')));
  // Paragraphs, so a disclaimer or banner goes whole.
  const paras: string[][] = [];
  let cur: string[] = [];
  for (const l of kept) {
    if (blank(l.replace(QUOTE, ''))) {
      if (cur.length) paras.push(cur);
      cur = [];
    } else cur.push(l.replace(/\s+$/, ''));
  }
  if (cur.length) paras.push(cur);
  const left = paras.filter((p) => !isDisclaimer(p.map((l) => l.replace(QUOTE, '')).join(' ')));
  const flat: string[] = [];
  left.forEach((p, i) => {
    if (i) flat.push('');
    flat.push(...p);
  });
  return cutSignature(flat).join('\n').trim();
}

const norm = (s: string) =>
  s
    .replace(new RegExp(QUOTE, 'g'), '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Inline ">" quotes go when they repeat another message; otherwise they stay, without the ">". */
function settleQuotes(body: string, others: string): string {
  const lines = body.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; ) {
    if (!lines[i].startsWith(QUOTE)) {
      out.push(lines[i++]);
      continue;
    }
    const block: string[] = [];
    while (i < lines.length && (lines[i].startsWith(QUOTE) || (blank(lines[i]) && lines[i + 1]?.startsWith(QUOTE)))) block.push(lines[i++].replace(QUOTE, ''));
    const n = norm(block.join(' '));
    if (n && !others.includes(n)) out.push(...block);
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------------------------------------------------------------------------------------------------------
// Names, dates and subjects

/** "Priya Shah <priya@example.com>", "Shah, Priya [mailto:…]", '"Priya Shah"' → "Priya Shah". */
export function personName(raw: string): string {
  const address = raw.match(/[^\s<>[\]():;,"]+@[^\s<>[\]():;,"]+/)?.[0] ?? '';
  let name = raw
    .replace(/\[mailto:[^\]]*\]/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\([^)]*@[^)]*\)/g, '')
    .replace(/[^\s<>[\]():;,"]+@[^\s<>[\]():;,"]+/g, '')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // Only the first of several senders' names.
  if (name.includes(';')) name = name.split(';')[0].trim();
  const flipped = name.match(/^([\p{L}'’-]+(?: [\p{L}'’-]+)?),\s*([\p{L}'’.-]+(?: [\p{L}'’.-]+)?)$/u);
  if (flipped) name = `${flipped[2]} ${flipped[1]}`;
  return name || address;
}

/** A subject without "RE:", "FW:", "Fwd:" (however many) and "[EXTERNAL]". */
export function cleanSubject(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim();
  for (let k = 0; k < 10; k++) {
    const next = s.replace(/^\s*(\[(external|ext)\]\s*:?|(re|fw|fwd|aw|wg|sv|tr|antw)\s*(\[\d+\]|\(\d+\))?\s*:)\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s*\[(external|ext)\]\s*/gi, ' ').trim();
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The zone of a date with an offset or GMT/UTC, in minutes east of UTC ("+0100" is 60), else undefined. */
export function zoneOffset(raw: string): number | undefined {
  const m = raw.match(/(?:\b|\s)([+-])(\d{2}):?(\d{2})\b/);
  if (m && /\b\d{4}\b/.test(raw.replace(m[0], ''))) return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]);
  return /\b(GMT|UTC)\b/.test(raw) ? 0 : undefined;
}

/**
 * When an email was sent, from the many ways mail apps write it ("Tuesday, 3 December 2024 09:14",
 * "Tue, Dec 3, 2024 at 9:14 AM", "3 Dec 2024, at 09:14", "03/12/2024 09:14"). A date with a zone offset ("+0000"),
 * as in a saved email's own header, keeps it; one without is read in `zone` (minutes east of UTC) when given,
 * else as the reader's own time. Undefined when it can't be read.
 */
export function parseEmailDate(raw: string, zone?: number): number | undefined {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  if (/[+-]\d{4}\b|\bGMT\b|\bUTC\b/.test(s) && /\b\d{4}\b/.test(s)) {
    const t = Date.parse(s.replace(/\bat\b/gi, '').replace(/,(?=\s*\d{1,2}[:.]\d{2})/, ''));
    if (!Number.isNaN(t)) return t;
  }
  let rest = s.toLowerCase();
  let y: number | undefined;
  let mo: number | undefined;
  let d: number | undefined;
  const iso = rest.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  const num = rest.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (iso) {
    [y, mo, d] = [+iso[1], +iso[2] - 1, +iso[3]];
    rest = rest.replace(iso[0], ' ');
  } else if (num) {
    // British order (day first), unless the first number can't be a month... or the second can't be one.
    let [a, b] = [+num[1], +num[2]];
    if (b > 12 && a <= 12) [a, b] = [b, a];
    [d, mo, y] = [a, b - 1, num[3].length === 2 ? 2000 + +num[3] : +num[3]];
    rest = rest.replace(num[0], ' ');
  }
  let h = 0;
  let mi = 0;
  const time = rest.match(/\b(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([ap])?\.?(m\b\.?)?/);
  if (time) {
    h = +time[1];
    mi = +time[2];
    if (time[4] && time[5] !== undefined) {
      if (time[4] === 'p' && h < 12) h += 12;
      if (time[4] === 'a' && h === 12) h = 0;
    }
    rest = rest.replace(time[0], ' ');
  }
  if (mo === undefined) {
    const m = rest.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/);
    if (!m) return undefined;
    mo = MONTHS.indexOf(m[1]);
    rest = rest.replace(m[0], ' ');
    const yr = rest.match(/\b(\d{4})\b/);
    if (!yr) return undefined;
    y = +yr[1];
    rest = rest.replace(yr[0], ' ');
    const day = rest.match(/\b(\d{1,2})(st|nd|rd|th)?\b/);
    if (!day) return undefined;
    d = +day[1];
  }
  if (y === undefined || d === undefined || mo < 0 || mo > 11 || d < 1 || d > 31 || h > 23 || mi > 59) return undefined;
  const t = zone === undefined ? new Date(y, mo, d, h, mi).getTime() : Date.UTC(y, mo, d, h, mi) - zone * 60_000;
  return Number.isNaN(t) ? undefined : t;
}

/** "Tue 3 Dec, 09:14", with the year when it isn't this year. */
export function formatWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const year = d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}${year}, ${hh}:${mm}`;
}

/** A message's section title: "Priya Shah, Tue 3 Dec, 09:14". */
export function messageTitle(m: EmailMessage, now = Date.now()): string {
  const when = m.when !== undefined ? formatWhen(m.when, now) : (m.dateText ?? '').replace(/\s+/g, ' ').trim();
  if (m.latest && !m.from) return 'Latest message';
  const who = m.from || 'Unknown sender';
  return when ? `${who}, ${when}` : m.latest ? `${who}, latest message` : who;
}

// ---------------------------------------------------------------------------------------------------------
// Putting it together

// Zero-width spaces and joiners, and byte-order marks, left by mail apps.
const ZERO_WIDTH = new RegExp('[\\u200b-\\u200d\\ufeff]', 'g');

/** Every message found in the text, tidied, in the order found (newest first), with repeats and empty ones gone. `head` is the first message's own header, as in a saved email. */
export function findMessages(text: string, head?: Head): EmailMessage[] {
  // A saved email's own date carries its zone ("+0100"); the dates quoted below it were written by the same mail app, in the same zone.
  const zone = head?.date ? zoneOffset(head.date) : undefined;
  const lines = text.replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(ZERO_WIDTH, '').split('\n');
  const raws: Raw[] = [];
  walk(lines, head, raws);
  const bodies = raws.map((r) => tidyBody(r.lines));
  const normed = bodies.map(norm);
  const out: EmailMessage[] = [];
  const seen = new Set<string>();
  raws.forEach((r, i) => {
    const body = bodies[i].includes(QUOTE) ? settleQuotes(bodies[i], normed.filter((_, k) => k !== i).join(' | ')) : bodies[i];
    if (!/[\p{L}\p{N}]/u.test(body)) return;
    const from = r.head?.from ?? signedName(body);
    const key = `${from.toLowerCase()}|${norm(body)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const when = r.head?.date ? parseEmailDate(r.head.date, zone) : undefined;
    out.push({ from, when, dateText: r.head?.date, subject: r.head?.subject, body, latest: r.head ? undefined : true, sure: r.head?.sure });
  });
  // "Sam" signing the newest message is the "Sam Field" of the headers.
  for (const m of out) {
    if (!m.latest || !m.from || m.from.includes(' ')) continue;
    const full = [...new Set(out.filter((o) => !o.latest && o.from.split(' ')[0] === m.from && o.from !== m.from).map((o) => o.from))];
    if (full.length === 1) m.from = full[0];
  }
  return out;
}

/** The name under a sign-off at the end of a message, for the newest message, which has no header. */
function signedName(body: string): string {
  const lines = body.split('\n').map((l) => l.trim());
  const last = lines[lines.length - 1] ?? '';
  const prev = lines[lines.length - 2] ?? '';
  const off = signOff(last);
  if (off?.name) return off.name;
  if (signOff(prev) && !signOff(prev)?.name && NAME_LINE.test(last) && last.length <= 40) return last;
  // Just a name on the last line, under the message.
  if (lines.length > 1 && !off && NAME_LINE.test(last) && last.split(' ').length <= 3 && last.length <= 30) return last;
  return '';
}

/** Oldest first: by date when every dated message's date can be read, else the reverse of the order found. The newest message, with no header, stays last. */
export function sortMessages(found: EmailMessage[]): EmailMessage[] {
  const latest = found.filter((m) => m.latest);
  const dated = found.filter((m) => !m.latest);
  let ordered: EmailMessage[];
  if (dated.length && dated.every((m) => m.when !== undefined)) {
    // Found newest first, so for the same minute the one further down is older.
    ordered = dated
      .map((m, i) => ({ m, i }))
      .sort((a, b) => a.m.when! - b.m.when! || b.i - a.i)
      .map((x) => x.m);
  } else ordered = [...dated].reverse();
  return [...ordered, ...latest.reverse()];
}

/** The messages of an email thread, oldest first, or null when the text isn't one (fewer than two messages). */
export function splitThread(text: string): EmailThread | null {
  if (!/\bwrote:|^\s*\*{0,2}(from|sent|date|subject)\s*:/im.test(text)) return null;
  const found = findMessages(text);
  // A line or two above a bare header block (a memo's "MEMORANDUM") doesn't make a thread.
  const counted = found.some((m) => m.sure) ? found : found.filter((m) => !m.latest || m.body.split(/\s+/).length >= 5);
  if (counted.length < 2 || counted.every((m) => m.latest)) return null;
  return { subject: threadSubject(found), messages: sortMessages(found) };
}

/** How many messages the text holds when it's an email thread, else 0. */
export function detectThread(text: string): number {
  return splitThread(text)?.messages.length ?? 0;
}

/** The subject of the newest message that has one. */
function threadSubject(found: EmailMessage[]): string {
  for (const m of found) if (m.subject && cleanSubject(m.subject)) return cleanSubject(m.subject);
  return '';
}

/** The thread as a document: one section per message, titled with the sender and time. */
export function threadBook(thread: EmailThread, fallbackTitle?: string, now = Date.now()): ParsedBook {
  const names = [...new Set(thread.messages.map((m) => m.from).filter(Boolean))];
  const people =
    names.length > 3
      ? `${names.slice(0, 3).join(', ')} and others`
      : names.length > 1
        ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
        : names[0];
  const title = thread.subject || fallbackTitle || (people ? `Emails with ${people}` : 'Email thread');
  const chapters: Chapter[] = thread.messages.map((m) => ({ title: messageTitle(m, now), paras: parasFromText(m.body) }));
  return { title, chapters };
}

// ---------------------------------------------------------------------------------------------------------
// Saved emails (.eml)

/** Decode "=?UTF-8?B?…?=" and "=?ISO-8859-1?Q?…?=" words in a header. */
export function decodeWords(value: string): string {
  return value
    .replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1')
    .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, charset: string, enc: string, data: string) => {
      const bytes = enc.toLowerCase() === 'b' ? base64Bytes(data) : qpBytes(data.replace(/_/g, ' '));
      return decodeBytes(bytes, charset);
    });
}

function base64Bytes(s: string): Uint8Array {
  try {
    const bin = atob(s.replace(/[^A-Za-z0-9+/=]/g, ''));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return new Uint8Array();
  }
}

function qpBytes(s: string): Uint8Array {
  const out: number[] = [];
  const enc = new TextEncoder();
  const text = s.replace(/=\r?\n/g, '');
  for (let i = 0; i < text.length; i++) {
    const hex = text[i] === '=' ? text.slice(i + 1, i + 3) : '';
    if (/^[0-9a-f]{2}$/i.test(hex)) {
      out.push(parseInt(hex, 16));
      i += 2;
    } else out.push(...enc.encode(text[i]));
  }
  return Uint8Array.from(out);
}

function decodeBytes(bytes: Uint8Array, charset = 'utf-8'): string {
  let d: TextDecoder;
  try {
    d = new TextDecoder(charset.trim().toLowerCase() || 'utf-8');
  } catch {
    d = new TextDecoder('utf-8');
  }
  return d.decode(bytes);
}

function parseHeaders(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  const unfolded = block.replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const m = line.match(/^([\w-]+):\s*(.*)$/);
    if (m && !(m[1].toLowerCase() in out)) out[m[1].toLowerCase()] = decodeWords(m[2].trim());
  }
  return out;
}

const param = (value: string, name: string) =>
  value
    .match(new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i'))
    ?.slice(1)
    .find(Boolean);

/** A MIME part's text: plain text preferred, else simple HTML made plain. */
function partText(headers: Record<string, string>, body: string): { text: string; html: boolean } | null {
  const type = (headers['content-type'] ?? 'text/plain').toLowerCase();
  if (type.startsWith('multipart/')) {
    const boundary = param(headers['content-type'] ?? '', 'boundary');
    if (!boundary) return null;
    const esc = boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pieces = body.split(new RegExp(`^--${esc}(?:--)?[ \\t]*$`, 'm')).slice(1);
    const parts = pieces
      .map((p) => {
        const s = p.replace(/^\r?\n/, '');
        const cut = s.search(/\r?\n\r?\n/);
        if (cut < 0) return null;
        const h = parseHeaders(s.slice(0, cut));
        if (/attachment/i.test(h['content-disposition'] ?? '')) return null;
        return partText(h, s.slice(cut).replace(/^\r?\n\r?\n/, ''));
      })
      .filter((p): p is { text: string; html: boolean } => !!p && /[\p{L}\p{N}]/u.test(p.text));
    return parts.find((p) => !p.html) ?? parts[0] ?? null;
  }
  if (!type.startsWith('text/plain') && !type.startsWith('text/html')) return null;
  const encoding = (headers['content-transfer-encoding'] ?? '').toLowerCase().trim();
  const charset = param(headers['content-type'] ?? '', 'charset') ?? 'utf-8';
  let text = body;
  if (encoding === 'base64') text = decodeBytes(base64Bytes(body), charset);
  else if (encoding === 'quoted-printable') text = decodeBytes(qpBytes(body), charset);
  const html = type.startsWith('text/html');
  return { text: html ? htmlToText(text) : text, html };
}

const ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  pound: '£',
  euro: '€',
  copy: '©',
};

/** Simple HTML (an email body) as plain text: blocks become paragraphs, line breaks stay, quoted blocks get ">". */
export function htmlToText(html: string): string {
  let s = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|h[1-6]|li|tr|table|ul|ol|hr)\b[^>]*>/gi, '\n\n');
  // Mark quoted replies line by line, innermost last, as plain-text mail does.
  for (let k = 0; k < 8 && /<blockquote\b/i.test(s); k++) {
    s = s.replace(
      /<blockquote\b[^>]*>((?:(?!<blockquote\b)[\s\S])*?)<\/blockquote>/gi,
      (_, inner: string) =>
        '\n\n' +
        inner
          .replace(/<[^>]+>/g, '')
          .trim()
          .split('\n')
          .map((l) => ('> ' + l.trim()).trim())
          .join('\n') +
        '\n\n',
    );
  }
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n(?:> ?\n)+(?=> )/g, '\n>\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A saved email's headers and its text. */
export function parseEml(raw: string): { headers: Record<string, string>; text: string } {
  const s = raw.replace(/^﻿/, '');
  const cut = s.search(/\r?\n\r?\n/);
  const headers = parseHeaders(cut < 0 ? s : s.slice(0, cut));
  const body = cut < 0 ? '' : s.slice(cut).replace(/^\r?\n\r?\n/, '');
  return { headers, text: partText(headers, body)?.text ?? '' };
}

/** A saved email as a document: titled with its subject, one section per message (just one when nothing is quoted). */
export function emlBook(raw: string, fallbackTitle: string, now = Date.now()): ParsedBook {
  const { headers, text } = parseEml(raw);
  const head: Head = { from: personName(headers.from ?? ''), date: headers.date, subject: headers.subject };
  const found = findMessages(text, head);
  if (!found.length) throw new Error('This email has no readable text.');
  // The saved message itself is the newest, whatever the dates quoted in it say.
  const own = head.date && found[0].from === head.from && found[0].dateText === head.date && !found[0].latest ? found[0] : undefined;
  const sorted = sortMessages(found);
  const thread: EmailThread = { subject: threadSubject(found), messages: own ? [...sorted.filter((m) => m !== own), own] : sorted };
  const book = threadBook(thread, fallbackTitle, now);
  return { ...book, author: head.from || undefined };
}

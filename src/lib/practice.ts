// Timed essay practice: question shapes, timer maths, attempts kept per book, and reading AI feedback.
// Kept under `practice:<bookId>`; attempts merge one by one on restore and sync.

/* ---- Questions from the book, no AI needed ---- */

export type Slot = 'character' | 'theme' | 'trait';

export interface QuestionShape {
  id: string;
  /** With {writer}, {title}, {character}, {theme}, {Theme} (capitalised) and {trait} to fill. */
  text: string;
  needs: Slot[];
}

export const QUESTION_SHAPES: QuestionShape[] = [
  { id: 'char-trait', text: 'How does {writer} present {character} as {trait}?', needs: ['character', 'trait'] },
  { id: 'char', text: 'How does {writer} present {character} in {title}?', needs: ['character'] },
  { id: 'char-change', text: 'Explore how {character} changes over the course of {title}.', needs: ['character'] },
  { id: 'char-theme', text: 'How does {writer} use {character} to explore ideas about {theme}?', needs: ['character', 'theme'] },
  { id: 'theme', text: 'Explore the significance of {theme} in {title}.', needs: ['theme'] },
  { id: 'theme-ideas', text: 'How does {writer} present ideas about {theme} in {title}?', needs: ['theme'] },
  { id: 'theme-agree', text: '‘{Theme} is at the heart of {title}.’ How far do you agree?', needs: ['theme'] },
  { id: 'setting', text: 'How does {writer} use setting in {title} to shape the reader’s response?', needs: [] },
];

/** Themes common to most set texts, offered when the book gives none of its own. */
export const COMMON_THEMES = ['power', 'love', 'identity', 'loyalty', 'memory', 'justice', 'family', 'freedom'];

export interface QuestionValues {
  title: string;
  /** The author's surname, or empty for "the writer". */
  writer?: string;
  character?: string;
  theme?: string;
  trait?: string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A shape filled in, or null when a blank it needs is empty. */
export function fillQuestion(shape: QuestionShape, v: QuestionValues): string | null {
  const vals: Record<string, string> = {
    writer: v.writer?.trim() || 'the writer',
    title: v.title.trim(),
    character: v.character?.trim() ?? '',
    theme: (v.theme ?? '').trim().toLowerCase(),
    trait: v.trait?.trim().replace(/[.?!]+$/, '') ?? '',
  };
  if (shape.needs.some((s) => !vals[s])) return null;
  const out = shape.text.replace(/\{(\w+)\}/g, (_, k: string) => (k === 'Theme' ? cap(vals.theme) : (vals[k] ?? '')));
  // "the writer" at the start of a sentence.
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Themes for a book's questions: motifs the tracker found, then tags on the reader's quotes, most frequent first,
 * without repeats. Falls back to common themes when there are none.
 */
export function bookThemes(motifs: string[], tags: string[], max = 8): { themes: string[]; common: boolean } {
  const count = new Map<string, { name: string; n: number; first: number }>();
  [...motifs, ...tags].forEach((raw, i) => {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (!name || name.length > 40) return;
    const k = name.toLowerCase();
    const e = count.get(k) ?? { name: name.toLowerCase(), n: 0, first: i };
    e.n++;
    count.set(k, e);
  });
  const themes = [...count.values()]
    .sort((a, b) => b.n - a.n || a.first - b.first)
    .map((e) => e.name)
    .slice(0, max);
  return themes.length ? { themes, common: false } : { themes: COMMON_THEMES.slice(0, max), common: true };
}

/** Names to offer for questions: mentioned at least three times, and not a word of the title ("Odyssey"). At most ten. */
export function questionNames(names: { name: string; count: number }[], title: string): string[] {
  const inTitle = new Set(title.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  return names
    .filter((n) => n.count >= 3 && !inTitle.has(n.name.toLowerCase()))
    .map((n) => n.name)
    .slice(0, 10);
}

/** Questions an AI suggested, kept only if they read as questions or tasks. At most six. */
export function tidyQuestions(raw: unknown): string[] {
  const list = (raw as { questions?: unknown } | null)?.questions ?? raw;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of list) {
    const q = String(typeof x === 'object' && x ? ((x as { question?: unknown }).question ?? '') : x)
      .replace(/\s+/g, ' ')
      .replace(/^\d+[.)]\s*/, '')
      .trim();
    if (q.length < 15 || q.length > 400 || seen.has(q.toLowerCase())) continue;
    seen.add(q.toLowerCase());
    out.push(q);
    if (out.length === 6) break;
  }
  return out;
}

/* ---- Timer ---- */

/** Times on offer, in minutes; null is untimed. */
export const TIMES: (number | null)[] = [15, 30, 45, 60, null];

/** Seconds left (negative once over time), or null when untimed. */
export const secondsLeft = (limitMin: number | null, usedSec: number): number | null => (limitMin === null ? null : limitMin * 60 - usedSec);

/** The quiet clock: whole minutes, rounded up, so it changes once a minute. */
export function clockLabel(left: number | null, usedSec: number): string {
  if (left === null) return `${minutes(usedSec)} so far`;
  if (left <= 0) return left > -60 ? 'Time’s up' : `Time’s up · ${minutes(-left)} over`;
  if (left <= 60) return 'Under a minute left';
  return `${Math.ceil(left / 60)} min left`;
}

/** What to tell a screen reader user when the clock passes a point: five minutes left, or time up. */
export function timerCue(limitMin: number | null, before: number, after: number): 'five' | 'up' | null {
  if (limitMin === null) return null;
  const a = limitMin * 60 - before;
  const b = limitMin * 60 - after;
  if (a > 0 && b <= 0) return 'up';
  if (limitMin > 5 && a > 300 && b <= 300) return 'five';
  return null;
}

/** "under a minute", "1 min", "28 min", "1 hr 5 min". */
export function minutes(sec: number): string {
  const m = Math.floor(Math.max(0, sec) / 60);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}

export const countWords = (text: string) => (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;

/* ---- Attempts ---- */

export const BANDS = ['beginning', 'developing', 'clear', 'thoughtful', 'perceptive'] as const;
export type Band = (typeof BANDS)[number];

/** Mark bands in words, from the common shape of UK English Literature mark schemes. No exam-board grades. */
export const BAND_WORDS: Record<Band, { name: string; says: string }> = {
  beginning: { name: 'Beginning', says: 'Retells more than it argues, with few quotations and little on how the writer works.' },
  developing: { name: 'Developing', says: 'Some relevant points and quotations; comments on language and context are brief.' },
  clear: { name: 'Clear', says: 'A relevant argument backed by apt quotations, with some explanation of the writer’s methods and context.' },
  thoughtful: { name: 'Thoughtful', says: 'A developed, consistent argument; well-chosen quotations looked at closely; context woven in.' },
  perceptive: { name: 'Perceptive', says: 'A critical, exploring argument; precise, embedded quotations; insight into form, structure and context.' },
};

export const AOS = ['AO1', 'AO2', 'AO3'] as const;
export type Ao = (typeof AOS)[number];
export const AO_WORDS: Record<Ao, string> = {
  AO1: 'Argument and quotations',
  AO2: 'Language, form and structure',
  AO3: 'Context',
};

export interface Feedback {
  band: Band;
  /** Why this band, in a sentence or two. */
  why: string;
  aos: Record<Ao, string>;
  strengths: string[];
  nextSteps: string[];
  /** Quotations in the feedback that weren't in the essay or the book, left out. */
  dropped: number;
  at: number;
}

/** A quotation in the essay that doesn't match the book: close (with the book's words) or not found. */
export interface QuoteIssue {
  text: string;
  status: 'close' | 'missing';
  /** The book's wording, for a close match. */
  wording?: string;
}

export interface Attempt {
  id: string;
  question: string;
  /** The time chosen, in minutes; null when untimed. */
  limit: number | null;
  /** Seconds spent writing. */
  used: number;
  text: string;
  startedAt: number;
  /** Set when "Finish" was chosen; an attempt without it can be carried on. */
  finishedAt?: number;
  /** The essay plan it was written from. */
  planId?: string;
  /** Checked against the book when finished. */
  issues?: QuoteIssue[];
  /** How many quotations the check found. */
  quoted?: number;
  feedback?: Feedback;
  updatedAt: number;
}

export interface Practice {
  updatedAt: number;
  attempts: Attempt[];
  /** Deleted attempts, by id, with when, so a merge doesn't bring them back. */
  gone: Record<string, number>;
}

export const NO_PRACTICE: Practice = { updatedAt: 0, attempts: [], gone: {} };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const strs = (v: unknown, max: number) =>
  Array.isArray(v)
    ? v
        .map((x) => String(x ?? '').trim())
        .filter(Boolean)
        .slice(0, max)
    : [];

function tidyFeedback(v: unknown): Feedback | undefined {
  if (!isObj(v) || !BANDS.includes(v.band as Band)) return undefined;
  const aos = isObj(v.aos) ? v.aos : {};
  return {
    band: v.band as Band,
    why: String(v.why ?? ''),
    aos: { AO1: String(aos.AO1 ?? ''), AO2: String(aos.AO2 ?? ''), AO3: String(aos.AO3 ?? '') },
    strengths: strs(v.strengths, 4),
    nextSteps: strs(v.nextSteps, 4),
    dropped: Number(v.dropped) || 0,
    at: Number(v.at) || 0,
  };
}

function tidyAttempt(v: unknown): Attempt | null {
  if (!isObj(v) || typeof v.id !== 'string') return null;
  const limit = v.limit === null || v.limit === undefined ? null : Number(v.limit) || null;
  const issues = Array.isArray(v.issues)
    ? v.issues.filter(isObj).map((x) => ({
        text: String(x.text ?? ''),
        status: x.status === 'close' ? ('close' as const) : ('missing' as const),
        ...(x.wording ? { wording: String(x.wording) } : {}),
      }))
    : undefined;
  const feedback = tidyFeedback(v.feedback);
  return {
    id: v.id,
    question: String(v.question ?? ''),
    limit,
    used: Math.max(0, Number(v.used) || 0),
    text: String(v.text ?? ''),
    startedAt: Number(v.startedAt) || 0,
    ...(Number(v.finishedAt) ? { finishedAt: Number(v.finishedAt) } : {}),
    ...(typeof v.planId === 'string' ? { planId: v.planId } : {}),
    ...(issues ? { issues } : {}),
    ...(Number.isFinite(Number(v.quoted)) && v.quoted !== undefined ? { quoted: Number(v.quoted) } : {}),
    ...(feedback ? { feedback } : {}),
    updatedAt: Number(v.updatedAt) || 0,
  };
}

const newestFirst = (a: Attempt, b: Attempt) => b.startedAt - a.startedAt;

/** Keep a stored or synced record in shape. */
export function tidyPractice(v: unknown): Practice {
  if (!isObj(v)) return { ...NO_PRACTICE, attempts: [], gone: {} };
  const gone: Record<string, number> = {};
  if (isObj(v.gone)) for (const [k, t] of Object.entries(v.gone)) if (Number(t)) gone[k] = Number(t);
  const attempts = (Array.isArray(v.attempts) ? v.attempts : [])
    .map(tidyAttempt)
    .filter((a): a is Attempt => !!a && !(gone[a.id] >= a.updatedAt))
    .sort(newestFirst);
  return { updatedAt: Number(v.updatedAt) || 0, attempts, gone };
}

/** Add or replace one attempt. */
export function putAttempt(p: Practice, a: Attempt, now = Date.now()): Practice {
  const rest = p.attempts.filter((x) => x.id !== a.id);
  const { [a.id]: _was, ...gone } = p.gone;
  void _was;
  return { updatedAt: now, attempts: [a, ...rest].sort(newestFirst), gone };
}

/** Delete one attempt, remembering it so another device's copy doesn't bring it back. */
export function removeAttempt(p: Practice, id: string, now = Date.now()): Practice {
  return { updatedAt: now, attempts: p.attempts.filter((x) => x.id !== id), gone: { ...p.gone, [id]: now } };
}

/**
 * Two copies merged attempt by attempt: the newer copy of each attempt wins, and a deletion wins
 * over any copy made before it. Neither side loses an attempt the other doesn't have.
 */
export function mergePractice(mine: unknown, theirs: unknown): Practice {
  const a = tidyPractice(mine);
  const b = tidyPractice(theirs);
  const gone: Record<string, number> = { ...a.gone };
  for (const [k, t] of Object.entries(b.gone)) gone[k] = Math.max(gone[k] ?? 0, t);
  const byId = new Map<string, Attempt>();
  for (const x of [...a.attempts, ...b.attempts]) {
    const have = byId.get(x.id);
    if (!have || x.updatedAt > have.updatedAt) byId.set(x.id, x);
  }
  const attempts = [...byId.values()].filter((x) => !(gone[x.id] >= x.updatedAt)).sort(newestFirst);
  return { updatedAt: Math.max(a.updatedAt, b.updatedAt), attempts, gone };
}

/** Whether two copies hold the same attempts, each at the same version, and the same deletions. */
export function samePractice(a: Practice, b: Practice): boolean {
  const key = (p: Practice) =>
    JSON.stringify([p.attempts.map((x) => [x.id, x.updatedAt]).sort(), Object.entries(p.gone).sort(([x], [y]) => x.localeCompare(y))]);
  return key(a) === key(b);
}

/* ---- AI feedback ---- */

/**
 * Read the AI's reply into feedback. Quotations in it (in quote marks, three words or more) must be in the essay
 * or, checked by `inBook`, in the book; any that aren't are left out and counted.
 */
export function parseFeedback(raw: unknown, essay: string, inBook: (quote: string) => boolean, now = Date.now()): Feedback {
  const r = isObj(raw) ? raw : {};
  const band = BANDS.includes(r.band as Band) ? (r.band as Band) : null;
  if (!band) throw new Error('The feedback came back in an unexpected shape. Try again.');
  let dropped = 0;
  const check = (s: string) => {
    const out = checkQuotes(s, essay, inBook);
    dropped += out.dropped;
    return out.text;
  };
  const aosIn = Array.isArray(r.aos) ? r.aos.filter(isObj) : [];
  const aos = Object.fromEntries(AOS.map((ao) => [ao, check(String(aosIn.find((x) => x.ao === ao)?.comment ?? '').trim())])) as Record<Ao, string>;
  return {
    band,
    why: check(String(r.why ?? '').trim()),
    aos,
    strengths: strs(r.strengths, 2).map(check),
    nextSteps: strs(r.nextSteps, 2).map(check),
    dropped,
    at: now,
  };
}

const QUOTED = /“([^”]+)”|"([^"]+)"|(?<![\p{L}\p{N}])[‘']([^‘’']+?)[’'](?![\p{L}\p{N}])/gu;
const wordsIn = (s: string) => (s.match(/[\p{L}\p{N}]+/gu) ?? []).length;
const normal = (s: string) =>
  ` ${s
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
    .join(' ')} `;

/** Whether a quotation's words are, in order and unbroken, in a text (punctuation, case and spacing aside). */
export const quotedIn = (quote: string, text: string) => normal(text).includes(normal(quote));

/** Leave out quotations of three words or more that are in neither the essay nor the book. */
export function checkQuotes(s: string, essay: string, inBook: (quote: string) => boolean): { text: string; dropped: number } {
  let dropped = 0;
  const text = s.replace(QUOTED, (all, a?: string, b?: string, c?: string) => {
    const q = (a ?? b ?? c ?? '').trim();
    if (wordsIn(q) < 3 || quotedIn(q, essay) || inBook(q)) return all;
    dropped++;
    return '[a quotation that isn’t in your essay or the book, left out]';
  });
  return { text, dropped };
}

/* ---- Export ---- */

export interface AttemptBook {
  title: string;
  author?: string;
}

const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export const timeTaken = (a: Pick<Attempt, 'used' | 'limit'>) => `${minutes(a.used)}${a.limit ? ` of ${a.limit} min` : ' (untimed)'}`;

function lines(a: Attempt, book: AttemptBook, md: boolean): string[] {
  const h = (s: string) => (md ? `## ${s}` : s);
  const b = (s: string) => (md ? `**${s}**` : s);
  const title = md ? `*${book.title}*` : book.title;
  const out = [md ? `# Practice answer: ${book.title}` : `Practice answer: ${book.title}`, ''];
  out.push(`${b('Question:')} ${a.question.trim() || '(none)'}`, '');
  out.push(`${b('Book:')} ${[book.author, title].filter(Boolean).join(', ')}`);
  out.push(`${b('Date:')} ${day(a.startedAt)}`);
  out.push(`${b('Time taken:')} ${timeTaken(a)}`);
  out.push(`${b('Words:')} ${countWords(a.text)}`, '');
  out.push(h('Answer'), '', a.text.trim() || '(nothing written)', '');
  if (a.issues?.length) {
    out.push(h('Quotations to check against the book'), '');
    for (const x of a.issues) out.push(`- “${x.text}”: ${x.status === 'close' ? `the book has “${x.wording ?? ''}”` : 'not found in the book'}`);
    out.push('');
  }
  const f = a.feedback;
  if (f) {
    out.push(h('Feedback'), '');
    out.push(`${b('Band:')} ${BAND_WORDS[f.band].name}. ${BAND_WORDS[f.band].says}`);
    if (f.why) out.push('', f.why);
    out.push('');
    for (const ao of AOS) if (f.aos[ao]) out.push(`${b(`${ao} ${AO_WORDS[ao].toLowerCase()}:`)} ${f.aos[ao]}`, '');
    if (f.strengths.length) out.push(b('Strengths'), ...f.strengths.map((s) => `- ${s}`), '');
    if (f.nextSteps.length) out.push(b('Next steps'), ...f.nextSteps.map((s) => `- ${s}`), '');
    out.push('AI feedback is a second opinion, not a mark.');
  }
  return out;
}

export const attemptMarkdown = (a: Attempt, book: AttemptBook) => lines(a, book, true).join('\n').trimEnd() + '\n';
export const attemptText = (a: Attempt, book: AttemptBook) => lines(a, book, false).join('\n').trimEnd() + '\n';

export function attemptFileName(a: Attempt, book: AttemptBook, ext: 'md' | 'txt'): string {
  const d = new Date(a.startedAt);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const t = book.title
    .replace(/[^\p{L}\p{N} ,'’-]+/gu, '')
    .trim()
    .slice(0, 50);
  return `Practice answer - ${t || 'Book'} - ${date}.${ext}`;
}

/** The essay as the feedback prompt gives it: clipped for the 8k-context on-device model. */
export function essayBudget(provider?: string): number {
  return provider === 'local' ? 9000 : provider === 'ollama' ? 20000 : 40000;
}

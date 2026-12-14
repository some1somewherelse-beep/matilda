
import { cloudRefusal } from './onDevice';

export class AiError extends Error {
  name = 'AiError';
}

interface Ask {
  provider?: 'claude' | 'gemini' | 'local' | 'ollama';
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  /** JSON schema: when given, the reply is parsed JSON matching it. */
  schema?: Record<string, unknown>;
  effort?: 'low' | 'medium' | 'high';
  signal?: AbortSignal;
  /** Sends no text from a book (the key check), so it may go to a cloud AI even while a book kept on this device is open. */
  bookless?: boolean;
}

/** Drop schema keywords Gemini's structured output doesn't accept. */
function geminiSchema(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(geminiSchema);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (k !== 'additionalProperties') out[k] = geminiSchema(x);
    return out;
  }
  return v;
}

function parseJson<T>(text: string): T {
  const body = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new AiError('The answer came back in an unexpected shape. Try again.');
  }
}

/** Seconds Google asks us to wait before retrying, from its RetryInfo detail. */
export function retryDelay(data: unknown): number | null {
  const details = (data as { error?: { details?: { '@type'?: string; retryDelay?: string }[] } })?.error?.details ?? [];
  const d = details.find((x) => x['@type']?.endsWith('RetryInfo'))?.retryDelay;
  const m = d?.match(/^([\d.]+)s$/);
  return m ? Math.ceil(Number(m[1]) * 1000) : null;
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });
}

/** Models that rejected a thinking level, so we stop sending one. */
const noThinkingLevel = new Set<string>();

/** One request to Google's Gemini API from the browser, using the reader's own free key. */
async function askGemini<T>(a: Ask, attempt = 0): Promise<T> {
  if (!a.apiKey) throw new AiError('Add your free Gemini API key in Settings to use this.');
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(a.model)}:generateContent`, {
      method: 'POST',
      signal: a.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': a.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: a.system }] },
        contents: [{ role: 'user', parts: [{ text: a.prompt }] }],
        generationConfig: {
          maxOutputTokens: 16000,
          // Quick requests (a word, a key check) don't need long thinking.
          ...(a.effort === 'low' && !noThinkingLevel.has(a.model) ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
          ...(a.schema ? { responseMimeType: 'application/json', responseJsonSchema: geminiSchema(a.schema) } : {}),
        },
      }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new AiError('Couldn’t reach the Gemini API. Check your connection.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg: string = data?.error?.message ?? res.statusText;
    if (res.status === 400 && /thinking/i.test(msg) && a.effort === 'low' && !noThinkingLevel.has(a.model)) {
      noThinkingLevel.add(a.model);
      return askGemini<T>(a, attempt);
    }
    if (res.status === 400 && /api key/i.test(msg)) throw new AiError('Your Gemini API key was rejected. Check it in Settings.');
    if (res.status === 403) throw new AiError('Your Gemini API key isn’t allowed to do this. Check it in Google AI Studio.');
    // Model names change as Google releases new versions; fall back to the current Flash alias once.
    if (res.status === 404 && a.model !== 'gemini-flash-latest') return askGemini<T>({ ...a, model: 'gemini-flash-latest' }, attempt);
    if (res.status === 404) throw new AiError('That Gemini model isn’t available. Pick another model in Settings.');
    if (res.status === 429) {
      // The free tier allows only a few requests a minute. A short wait usually clears it; the daily limit doesn't.
      const wait = retryDelay(data);
      if (attempt < 2 && wait !== null && wait <= 65_000 && !/per ?day/i.test(JSON.stringify(data))) {
        await sleep(wait + 500, a.signal);
        return askGemini<T>(a, attempt + 1);
      }
    }
    if (res.status === 429) throw new AiError('You’ve reached the free Gemini limit for now. Wait a minute (or until tomorrow for the daily limit), or switch model in Settings.');
    throw new AiError(`The Gemini API returned an error: ${msg}`);
  }
  if (data?.promptFeedback?.blockReason) throw new AiError('Gemini declined this passage. Try Claude in Settings.');
  const cand = data?.candidates?.[0];
  if (cand?.finishReason === 'MAX_TOKENS') throw new AiError('The answer was too long and got cut off. Try a shorter passage.');
  if (cand?.finishReason && !['STOP', 'MAX_TOKENS'].includes(cand.finishReason) && !cand?.content) throw new AiError('Gemini declined this passage. Try Claude in Settings.');
  const text = ((cand?.content?.parts ?? []) as { text?: string; thought?: boolean }[])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim();
  if (!text) throw new AiError('The answer came back empty. Try again.');
  return (a.schema ? parseJson<T>(text) : text) as T;
}

/** One request to the AI the reader picked, from the browser, using their own key. */
export async function askClaude<T = string>(a: Ask): Promise<T> {
  // A book kept on this device only never goes to a cloud AI.
  const refused = a.bookless ? null : cloudRefusal(a.provider);
  if (refused) throw new AiError(refused);
  if (a.provider === 'gemini') return askGemini<T>(a);
  if (a.provider === 'local' || a.provider === 'ollama') return (await import('./local')).askLocal<T>(a);
  if (!a.apiKey) throw new AiError('Add your Claude API key in Settings to use this.');
  // Loaded only for Claude, so Gemini and open-source readers don't download the SDK.
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: a.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const withFallback = a.model !== 'claude-haiku-5-5';
  try {
    const response = await client.beta.messages.create(
      {
        model: a.model,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: {
          effort: a.effort ?? 'medium',
          ...(a.schema ? { format: { type: 'json_schema' as const, schema: a.schema } } : {}),
        },
        ...(withFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        system: a.system,
        messages: [{ role: 'user', content: a.prompt }],
      },
      { signal: a.signal },
    );
    if (response.stop_reason === 'refusal') throw new AiError('Claude declined this request. Try a different model in Settings.');
    if (response.stop_reason === 'max_tokens') throw new AiError('The answer was too long and got cut off. Try a shorter passage.');
    const text = response.content
      .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    if (!text) throw new AiError('The answer came back empty. Try again.');
    if (a.schema) {
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new AiError('The answer came back in an unexpected shape. Try again.');
      }
    }
    return text as T;
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new AiError('Your API key was rejected. Check it in Settings.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new AiError('Your API key isn’t allowed to use this model. Pick another model in Settings.');
    if (e instanceof Anthropic.RateLimitError) throw new AiError('Too many requests right now. Wait a minute and try again.');
    if (e instanceof Anthropic.BadRequestError) throw new AiError(`The request was refused: ${e.message}`);
    if (e instanceof Anthropic.APIConnectionError) throw new AiError('Couldn’t reach the Claude API. Check your connection.');
    if (e instanceof Anthropic.APIError) throw new AiError(`The Claude API returned an error: ${e.message}`);
    throw e;
  }
}

const esc = (s: string) => s.replace(/"/g, "'");

/** Wrap text with the book and chapter it comes from. */
export function framed(book: { title: string; author?: string }, chapter: string, text: string): string {
  return `<book title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}>\n<chapter title="${esc(chapter)}">\n${text}\n</chapter>\n</book>`;
}

const READER = `The reader is often a university English literature student working through a set text, sometimes a professional reading for work. Write plainly, in British English, without preamble. Never invent anything that isn't in the text you are given or that you aren't confident of.`;

// ---- Main-app features -------------------------------------------------

export function summarize(k: Keys, book: BookRef, chapter: string, text: string, signal?: AbortSignal) {
  return askClaude<string>({
    ...k,
    signal,
    system: `You write chapter summaries. ${READER}\n\nWrite exactly five sentences of plain prose, no heading or list. Cover what happens or is argued, the people involved, and why the chapter matters to the whole work: turning points, shifts in a character, recurring images or themes, or the key claim and evidence for non-fiction. Use names as the text does.`,
    prompt: `${framed(book, chapter, text)}\n\nSummarise this chapter in exactly five sentences.`,
  });
}

/**
 * "Previously…": what has happened up to the reader's place, using any chapter
 * summaries already made plus the text just before the place.
 */
export function recap(k: Keys, book: BookRef, earlier: { title: string; summary?: string }[], current: string, before: string, signal?: AbortSignal) {
  const outline = earlier.map((c) => `<chapter title="${esc(c.title)}">${c.summary ?? ''}</chapter>`).join('\n');
  return askClaude<string>({
    ...k,
    signal,
    system: `You help readers pick a book back up after a break. ${READER}\n\nWrite one short paragraph of four to six sentences, plain prose, no heading. First the story or argument so far in broad strokes, then exactly where the reader has got to and what is happening at that moment. Never reveal anything that comes after the reader's place.`,
    prompt: `<book title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}>\n<earlier_chapters>\n${outline}\n</earlier_chapters>\n<current_chapter title="${esc(current)}">\n${before}\n</current_chapter>\n</book>\n\nThe reader stopped at the end of the text above. Remind them what has happened so far and where they are.`,
  });
}

export interface Tracker {
  characters: { name: string; note: string }[];
  motifs: { motif: string; note: string }[];
}

export function trackChapter(k: Keys, book: BookRef, chapter: string, text: string, signal?: AbortSignal) {
  return askClaude<Tracker>({
    ...k,
    signal,
    system: `You keep a character and theme tracker for a book. ${READER}`,
    prompt: `${framed(book, chapter, text)}\n\nList the characters (or, for non-fiction, the people and groups) who appear or are discussed in this chapter, each with one short sentence on what they do or how they are presented here. Then list up to six recurring motifs, images or themes in this chapter, each with one short sentence on how it shows up. Most important first.`,
    schema: {
      type: 'object',
      properties: {
        characters: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, note: { type: 'string' } }, required: ['name', 'note'], additionalProperties: false } },
        motifs: { type: 'array', items: { type: 'object', properties: { motif: { type: 'string' }, note: { type: 'string' } }, required: ['motif', 'note'], additionalProperties: false } },
      },
      required: ['characters', 'motifs'],
      additionalProperties: false,
    },
  });
}

export interface QuizQuestion {
  question: string;
  options: string[];
  answer: number;
  explanation: string;
}

export async function quizChapter(k: Keys, book: BookRef, chapter: string, text: string, signal?: AbortSignal) {
  const r = await askClaude<{ questions: QuizQuestion[] }>({
    ...k,
    signal,
    system: `You write short comprehension checks. ${READER}`,
    prompt: `${framed(book, chapter, text)}\n\nWrite three multiple-choice questions that check whether someone actually took in this chapter: one on what happens, one on a character's motive or an argument's reasoning, and one on a significant detail, image or line. Each has four options with exactly one correct; wrong options must be plausible to someone who skimmed. "answer" is the index (0 to 3) of the correct option. The explanation is one sentence saying where in the chapter the answer comes from.`,
    schema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              options: { type: 'array', items: { type: 'string' } },
              answer: { type: 'integer' },
              explanation: { type: 'string' },
            },
            required: ['question', 'options', 'answer', 'explanation'],
            additionalProperties: false,
          },
        },
      },
      required: ['questions'],
      additionalProperties: false,
    },
  });
  return r.questions.filter((q) => q.options.length >= 2 && q.answer >= 0 && q.answer < q.options.length).slice(0, 3);
}

// ---- Study page --------------------------------------------------------

export interface Keys {
  provider?: 'claude' | 'gemini' | 'local' | 'ollama';
  apiKey: string;
  model: string;
}
export interface BookRef {
  title: string;
  author?: string;
}

const note = (s: Record<string, unknown>) => ({ type: 'object', properties: s, required: Object.keys(s), additionalProperties: false });
const list = (item: Record<string, unknown>) => ({ type: 'array', items: note(item) });
const str = { type: 'string' };

export interface CloseReading {
  overview: string;
  notes: { device: string; quote: string; comment: string }[];
  metre: string;
}

export function closeReading(k: Keys, book: BookRef, chapter: string, passage: string, signal?: AbortSignal) {
  return askClaude<CloseReading>({
    ...k,
    signal,
    effort: 'high',
    system: `You are a patient literature tutor giving close-reading notes. ${READER}`,
    prompt: `${framed(book, chapter, passage)}\n\nGive close-reading notes on this passage. "overview" is two or three sentences on what the passage does. "notes" picks out the most telling features (imagery, figurative language, sound, syntax, rhetorical devices, tone, narrative voice), each naming the device, quoting the exact words briefly, and saying in one or two sentences what effect it has. "metre" describes the metre and rhythm if it is verse (with any significant variations), or the prose rhythm and sentence shape if it is prose.`,
    schema: note({ overview: str, notes: list({ device: str, quote: str, comment: str }), metre: str }),
  });
}

export interface Gloss {
  term: string;
  meaning: string;
}

export async function glossary(k: Keys, book: BookRef, chapter: string, passage: string, signal?: AbortSignal) {
  const r = await askClaude<{ terms: Gloss[] }>({
    ...k,
    signal,
    effort: 'low',
    system: `You write footnote glosses for readers of older or unusual texts. ${READER}`,
    prompt: `${framed(book, chapter, passage)}\n\nList the words and phrases in this passage that a modern reader might not know or might misread: archaic or dialect words, words whose meaning has shifted, epithets, names of people, places and gods, technical terms. For each, give the term exactly as it appears and a gloss of one short sentence that fits this context. Skip ordinary words. Order them as they appear.`,
    schema: note({ terms: list({ term: str, meaning: str }) }),
  });
  return r.terms;
}

export interface Allusion {
  quote: string;
  source: string;
  explanation: string;
}

export async function allusions(k: Keys, book: BookRef, chapter: string, passage: string, signal?: AbortSignal) {
  const r = await askClaude<{ allusions: Allusion[] }>({
    ...k,
    signal,
    system: `You annotate literary allusions. ${READER}`,
    prompt: `${framed(book, chapter, passage)}\n\nFind the allusions in this passage: biblical, classical, mythological, literary, historical and cultural references, including echoes of other works. For each, quote the words briefly, name the source, and explain in one or two sentences what is being referred to and why it matters here. Only include references you are confident of; an empty list is fine.`,
    schema: note({ allusions: list({ quote: str, source: str, explanation: str }) }),
  });
  return r.allusions;
}

export interface ContextCard {
  author: string;
  period: string;
  reception: string;
  schools: { school: string; angle: string }[];
}

export function contextCard(k: Keys, book: BookRef, opening: string, signal?: AbortSignal) {
  return askClaude<ContextCard>({
    ...k,
    signal,
    system: `You write concise critical context notes for students. ${READER}`,
    prompt: `${framed(book, 'Opening', opening)}\n\nWrite critical context for this book (the opening is included so you can identify it; if it's a translation, cover both the original work and the translator). "author": three or four sentences on the author and why the work was written. "period": three or four sentences on the historical and literary period. "reception": two or three sentences on how the work was received and its standing now. "schools": three to five critical approaches that are especially productive for this work (for example feminist, postcolonial, psychoanalytic, historicist, ecocritical, narratological), each with one or two sentences on the angle it opens up. If you don't recognise the work, say so plainly in "author" and keep the rest general.`,
    schema: note({ author: str, period: str, reception: str, schools: list({ school: str, angle: str }) }),
  });
}

export interface SeminarBrief {
  brief: string;
  questions: string[];
  passages: { quote: string; why: string }[];
}

export function seminarPrep(k: Keys, book: BookRef, chapter: string, text: string, signal?: AbortSignal) {
  return askClaude<SeminarBrief>({
    ...k,
    signal,
    effort: 'high',
    system: `You help students prepare for literature seminars. ${READER}`,
    prompt: `${framed(book, chapter, text)}\n\nPrepare a seminar brief for this chapter. "brief" is a one-page overview (about 300 words, in short paragraphs separated by blank lines) covering what happens, the key ideas and tensions, and how the chapter connects to the wider work. "questions" are six open discussion questions that would start a good argument, not ones with a single right answer. "passages" are three short passages from the chapter worth bringing to the seminar, each quoted exactly with one sentence on why.`,
    schema: note({ brief: str, questions: { type: 'array', items: str }, passages: list({ quote: str, why: str }) }),
  });
}

export async function scanMetre(k: Keys, book: BookRef, chapter: string, lines: string[], signal?: AbortSignal) {
  const r = await askClaude<{ lines: { marked: string; note: string }[]; summary: string }>({
    ...k,
    signal,
    effort: 'high',
    system: `You scan English verse for students. ${READER}`,
    prompt: `${framed(book, chapter, lines.join('\n'))}\n\nScan each line. For "marked", rewrite the line exactly, with every stressed syllable in CAPITALS and the rest in lower case, and a | between feet. "note" is a few words on the line's metre and any variation (for example "iambic pentameter, trochaic opening" or "feminine ending"), or an empty string if it is regular. "summary" is two sentences on the overall metre and its effect. Return one entry per input line, in order.`,
    schema: note({ lines: list({ marked: str, note: str }), summary: str }),
  });
  return r;
}

/** A tiny request that confirms the chosen AI answers, so set-up problems show up in Settings rather than mid-chapter. */
export async function checkAi(k: Keys, signal?: AbortSignal): Promise<string> {
  const reply = await askClaude<string>({
    ...k,
    effort: 'low',
    bookless: true,
    system: 'Reply with exactly the word requested and nothing else.',
    prompt: 'Reply with the word: ready',
    signal,
  });
  return reply.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

/** What one word means in this sentence: for older senses, names and allusions a dictionary misses. */
export function explainWord(k: Keys, book: BookRef, word: string, sentence: string, signal?: AbortSignal) {
  return askClaude<string>({
    ...k,
    effort: 'low',
    signal,
    system: `You explain words to a student reading a literary text. ${READER}\n\nIn one or two plain sentences, say what the word means in this sentence. If it is a name, say who or what it refers to as far as the sentence and the book make clear. If it is an older or unusual sense, say so. Do not repeat the sentence.`,
    prompt: `<book title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}>\n<sentence>${sentence}</sentence>\n</book>\n\nWhat does “${word}” mean here?`,
  });
}

/** One sentence in plain modern English, to help the reader follow (not to quote). `before` is the text just before it, for pronouns. */
export async function plainly(k: Keys, book: BookRef, sentence: string, before: string, signal?: AbortSignal) {
  const reply = await askClaude<string>({
    ...k,
    effort: 'low',
    signal,
    system: `You help a student follow a difficult text. ${READER}\n\nRewrite the sentence you are given in plain modern English, in one or two short sentences. Keep its meaning and who does what to whom, and name who pronouns refer to when the earlier text makes it clear. Don't add interpretation, don't comment on style, and don't use quotation marks.`,
    prompt: `<book title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}>\n<before>${before}</before>\n<sentence>${sentence}</sentence>\n</book>\n\nSay the sentence plainly.`,
  });
  return reply.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

export interface Passage {
  chapter: string;
  quote: string;
  why: string;
}

/** Passages about a theme, quoted word for word from the chapters the reader has reached. */
export async function findPassages(k: Keys, book: BookRef, theme: string, chapters: { title: string; text: string }[], signal?: AbortSignal) {
  const body = chapters.map((c) => `<chapter title="${esc(c.title)}">\n${c.text}\n</chapter>`).join('\n');
  const r = await askClaude<{ passages: Passage[] }>({
    ...k,
    signal,
    system: `You help a student find evidence for an essay. ${READER}\n\nQuote exactly, word for word, from the text given: copy each passage character for character, one to three sentences long. Never paraphrase inside a quote and never quote anything not in the text.`,
    prompt: `<book title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}>\n${body}\n</book>\n\nFind up to eight of the strongest passages about: ${theme}\n\nFor each, give the chapter title exactly as above, the exact quotation, and one sentence on how it relates to the theme. In book order.`,
    schema: {
      type: 'object',
      properties: {
        passages: {
          type: 'array',
          items: { type: 'object', properties: { chapter: { type: 'string' }, quote: { type: 'string' }, why: { type: 'string' } }, required: ['chapter', 'quote', 'why'], additionalProperties: false },
        },
      },
      required: ['passages'],
      additionalProperties: false,
    },
  });
  return r.passages ?? [];
}

// ---- Ask the document --------------------------------------------------

export interface DocAnswer {
  answer: string;
  found: boolean;
  cites: { id: string; quote: string }[];
}

/** Answer a question from passages of the document only, citing each point by excerpt id and exact words. */
export async function askDocument(
  k: Keys,
  book: BookRef,
  question: string,
  excerpts: { id: string; chapter: string; page?: string; text: string }[],
  signal?: AbortSignal,
) {
  const body = excerpts
    .map((x) => `<excerpt id="${x.id}" chapter="${esc(x.chapter)}"${x.page ? ` page="${esc(x.page)}"` : ''}>\n${x.text}\n</excerpt>`)
    .join('\n');
  const r = await askClaude<DocAnswer>({
    ...k,
    signal,
    system: `You answer questions about one document using only the excerpts from it that you are given. Write plainly, in British English, without preamble. Never use outside knowledge, never guess, and never fill gaps with what is usually true: if the excerpts don't answer the question, set "found" to false and say in one sentence that the document doesn't say.\n\n"answer" is two to five sentences. After each claim put a reference number in square brackets, like [1], pointing into "cites". Each cite gives the excerpt id and one short quotation copied exactly, word for word and character for character, from that excerpt (a sentence or part of one) that supports the claim. Never quote anything that isn't in the excerpts, and never change the wording inside a quotation.`,
    prompt: `<document title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}>\n${body}\n</document>\n\nQuestion: ${question}`,
    schema: {
      type: 'object',
      properties: {
        answer: { type: 'string' },
        found: { type: 'boolean' },
        cites: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' }, quote: { type: 'string' } }, required: ['id', 'quote'], additionalProperties: false },
        },
      },
      required: ['answer', 'found', 'cites'],
      additionalProperties: false,
    },
  });
  return { answer: r.answer ?? '', found: r.found !== false, cites: Array.isArray(r.cites) ? r.cites.filter((c) => c && typeof c.quote === 'string') : [] };
}

// ---- Critical lens -----------------------------------------------------

export interface LensReading {
  reading: string;
  observations: { quote: string; comment: string }[];
  counter: string;
  terms: { term: string; meaning: string }[];
}

/** A passage read through one critical approach, with observations tied to its exact words. */
export function lensReading(k: Keys, book: BookRef, chapter: string, passage: string, lens: string, signal?: AbortSignal) {
  return askClaude<LensReading>({
    ...k,
    signal,
    effort: 'high',
    system: `You are a literature tutor showing a student how one critical approach reads a passage. ${READER} Be specific to this passage, not general about the approach, and don't overclaim: say "invites", "can be read as" where a reading is arguable.`,
    prompt: `${framed(book, chapter, passage)}\n\nRead this passage through this critical lens: ${lens}.\n"reading" is a short reading in three or four sentences. "observations" are three or four points, each with "quote": a few exact words from the passage (copied character for character, a phrase up to one sentence) and "comment": one or two sentences on what the lens sees in those words. "counter" is a counter-reading in two or three sentences: how another approach, or a sceptical reader, would push back. "terms" are the critical terms you used, each with a one-sentence plain definition.`,
    schema: note({ reading: str, observations: list({ quote: str, comment: str }), counter: str, terms: list({ term: str, meaning: str }) }),
  });
}

// ---- Brief me ----------------------------------------------------------

export interface Brief {
  bottomLine: string;
  points: { text: string; quote: string }[];
  actions: { who: string; what: string; when: string }[];
  risks: { text: string; quote: string }[];
  read: { section: number; why: string }[];
}

/**
 * A professional briefing on a whole document. Sections are numbered so the
 * answer can point back to them. With `outline`, only titles and summaries or
 * opening words are sent, and the briefing is written from those alone.
 */
export function briefDocument(k: Keys, book: BookRef, sections: { n: number; title: string; text: string }[], outline: boolean, signal?: AbortSignal) {
  const body = sections.map((s) => `<section n="${s.n}" title="${esc(s.title)}">\n${s.text}\n</section>`).join('\n');
  const item = { text: str, quote: str };
  return askClaude<Brief>({
    ...k,
    signal,
    system: `You write briefings on documents for busy professionals and students. Write plainly and precisely, in British English, without preamble, as a careful analyst would. Use only the document you are given. Never invent facts, names, dates, figures, decisions or deadlines: if the document doesn't state something, leave it out.`,
    prompt: `<document title="${esc(book.title)}"${book.author ? ` author="${esc(book.author)}"` : ''}${outline ? ' contents="section titles with summaries or opening words only"' : ''}>\n${body}\n</document>\n\n${outline ? 'You have only each section’s title and a summary or its opening words, not the full text. Brief from these alone, don’t guess at what the sections go on to say, and leave every "quote" empty.\n\n' : ''}Write a briefing. "bottomLine" is the bottom line in exactly two sentences. "points" are three to six key points, most important first: "text" is one or two sentences, and "quote" is a short supporting quotation copied exactly, word for word, from the text, or an empty string if none fits. "actions" are decisions made and actions required, only where the text states them, with "who", "what" and "when" as the text gives them (an empty string where it doesn't say); an empty list if there are none. "risks" are risks, caveats and open questions, each with "text" and an optional exact "quote" as above. "read" lists the two to four sections most worth reading in full, by their n number, each with one sentence on why.`,
    schema: note({ bottomLine: str, points: list(item), actions: list({ who: str, what: str, when: str }), risks: list(item), read: list({ section: { type: 'integer' }, why: str }) }),
  });
}

// ---- Timeline of events ------------------------------------------------

/**
 * The key events of one chapter (or one part of a long chapter), in order, each with a short phrase
 * copied from the text so it can be found in the book. Parsed and checked by lib/timeline.ts.
 */
export function timelineEvents(k: Keys, book: BookRef, chapter: string, text: string, count: number, signal?: AbortSignal) {
  return askClaude<unknown>({
    ...k,
    signal,
    system: `You build a timeline of key events for revision. ${READER}\n\nUse only the text you are given and never mention anything that happens later in the book. Each "phrase" must be copied exactly, word for word and character for character, from the text: five to twelve consecutive words from the sentence where the event happens. Never paraphrase or shorten inside a phrase.`,
    prompt: `${framed(book, chapter, text)}\n\nList up to ${count} key event${count === 1 ? '' : 's'} in this text, in the order they happen. For non-fiction, list the key steps in the argument instead. "event" is one line of at most fifteen words, in the present tense, naming who does what (for example: "Odysseus reveals himself to Telemachus"). "phrase" is the exact words from the text where it happens.`,
    schema: note({ events: list({ event: str, phrase: str }) }),
  });
}

// ---- Character profiles ------------------------------------------------

/**
 * A short profile of one character from the passages that mention them: their role, traits and how
 * they change, each point with a short phrase copied from the passages. Parsed and checked by lib/people.ts.
 */
export function personProfile(k: Keys, book: BookRef, name: string, passages: string, safe: boolean, signal?: AbortSignal) {
  return askClaude<unknown>({
    ...k,
    signal,
    system: `You write short character profiles for revision. ${READER}\n\nUse only the passages you are given${safe ? ': they stop at the reader’s place, so never mention anything that happens later in the book, even if you know it' : ''}. Each "phrase" must be copied exactly, word for word and character for character, from one of the passages: five to twelve consecutive words that show the point. Never paraphrase or shorten inside a phrase, and never join words from two passages.`,
    prompt: `${framed(book, `Passages that mention ${name}`, passages)}\n\nWrite a short profile of ${name}. Give one point of kind "role" (who they are and their part in the story so far), three to five of kind "trait" (what they are like, shown by what they say and do), and one to three of kind "change" (how they change, or how others' view of them changes; leave these out if nothing changes). "text" is one sentence of at most twenty-five words. "phrase" is the exact words from the passages that show it.`,
    schema: note({ points: list({ kind: { type: 'string', enum: ['role', 'trait', 'change'] }, text: str, phrase: str }) }),
  });
}

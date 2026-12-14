// AI help for timed essay practice. Every request goes through lib/ai.ts, so Gemini, the on-device model,
// Ollama and Claude all work. Replies are checked by lib/practice.ts before they're shown.
import { AiError, askClaude, type BookRef, type Keys } from './ai';
import { cloudRefusal } from './onDevice';
import { AOS, BANDS, BAND_WORDS, essayBudget } from './practice';

const PLAIN = `Write plainly, in British English, without preamble. Be honest and specific, like a good tutor. Never invent quotations.`;

const esc = (s: string) => s.replace(/"/g, "'");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const bookTag = (b: BookRef) => `<book title="${esc(b.title)}"${b.author ? ` author="${esc(b.author)}"` : ''} />`;

/** A book kept on this device only never goes to a cloud AI, even as quotations in an essay. */
function guard(k: Keys, confidential: boolean) {
  const refused = cloudRefusal(k.provider, confidential);
  if (refused) throw new AiError(refused);
}

export interface QuestionContext {
  /** Chapter titles read so far (all of them when the book is finished). */
  chapters: string[];
  /** Chapter summaries the reader already has, up to their place. */
  summaries: string[];
  names: string[];
  themes: string[];
  /** The reader hasn't finished: nothing after their place may be mentioned. */
  safe: boolean;
}

/** Exam-style questions on a set text, from what the reader has read. Parsed by tidyQuestions. */
export async function suggestQuestions(k: Keys, book: BookRef, c: QuestionContext, confidential: boolean, signal?: AbortSignal): Promise<unknown> {
  guard(k, confidential);
  const budget = k.provider === 'local' ? 3500 : 16000;
  const summaries = clip(c.summaries.filter(Boolean).join('\n\n'), budget);
  const safe = c.safe
    ? `The reader hasn't finished the book: they have read only the chapters listed. Never mention, hint at or ask about anything that happens after them, even if you know the book.`
    : `The reader has finished the book.`;
  return askClaude<unknown>({
    ...k,
    signal,
    system: `You set practice essay questions for a UK English Literature student revising a set text. ${PLAIN}\n\n${safe}`,
    prompt: `${bookTag(book)}\n<read_so_far>\n${c.chapters.map((t) => `- ${t}`).join('\n') || '(the opening)'}\n</read_so_far>${summaries ? `\n<summaries>\n${summaries}\n</summaries>` : ''}${c.names.length ? `\n<characters>${c.names.join(', ')}</characters>` : ''}${c.themes.length ? `\n<themes>${c.themes.join(', ')}</themes>` : ''}\n\nWrite five essay questions of the kind set in UK English Literature exams on this text: a mix of character, theme and the writer's methods, including one "How far do you agree?" question with a short statement in single quotation marks. Each question is one or two sentences, answerable in 45 minutes, and asks how the writer presents or uses something, not what happens.`,
    schema: { type: 'object', properties: { questions: { type: 'array', items: { type: 'string' } } }, required: ['questions'], additionalProperties: false },
  });
}

/** Feedback on a practice answer against AO1, AO2 and AO3. Parsed and checked by parseFeedback. */
export async function essayFeedback(k: Keys, book: BookRef, question: string, essay: string, confidential: boolean, signal?: AbortSignal): Promise<unknown> {
  guard(k, confidential);
  const bands = BANDS.map((b) => `- "${b}": ${BAND_WORDS[b].says}`).join('\n');
  return askClaude<unknown>({
    ...k,
    signal,
    system: `You give feedback on a UK English Literature student's timed practice essay. ${PLAIN}\n\nJudge it against the common assessment objectives: AO1, a relevant, coherent argument supported by well-chosen quotations; AO2, analysis of how the writer uses language, form and structure to create meaning; AO3, understanding of the contexts in which the text was written and received. Never give an exam board grade, mark or number. When you quote the essay or the book, copy the words exactly, in double quotation marks; quote the book only if you are certain of the exact words.`,
    prompt: `${bookTag(book)}\n<question>${clip(question.trim() || '(not given)', 800)}</question>\n<essay>\n${clip(essay.trim(), essayBudget(k.provider))}\n</essay>\n\nChoose the "band" that best describes the essay as a whole:\n${bands}\n"why" is one or two sentences explaining that band. For each of ${AOS.join(', ')}, give "comment": two or three sentences on how well the essay does it, naming specific parts. "strengths": exactly two things the essay does well. "nextSteps": exactly two specific, practical things to do next time. Each strength and next step is one sentence. Remember it was written against the clock.`,
    schema: {
      type: 'object',
      properties: {
        band: { type: 'string', enum: [...BANDS] },
        why: { type: 'string' },
        aos: {
          type: 'array',
          items: {
            type: 'object',
            properties: { ao: { type: 'string', enum: [...AOS] }, comment: { type: 'string' } },
            required: ['ao', 'comment'],
            additionalProperties: false,
          },
        },
        strengths: { type: 'array', items: { type: 'string' } },
        nextSteps: { type: 'array', items: { type: 'string' } },
      },
      required: ['band', 'why', 'aos', 'strengths', 'nextSteps'],
      additionalProperties: false,
    },
  });
}

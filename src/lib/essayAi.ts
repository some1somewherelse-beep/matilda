// AI help for the essay planner and passage comparison. Every request goes through lib/ai.ts,
// so Gemini, the on-device model, Ollama and Claude all work.
import { AiError, askClaude, type Keys } from './ai';
import { quoteInText } from './locate';
import { cloudRefusal } from './onDevice';

const PLAIN = `Write plainly, in British English, without preamble. Be honest and specific, like a good tutor: say what works and what doesn't. Never invent quotations.`;

const esc = (s: string) => s.replace(/"/g, "'");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Refuse a cloud AI when any of the text comes from a book kept on this device only. */
function guard(k: Keys, confidential: boolean) {
  const refused = cloudRefusal(k.provider, confidential);
  if (refused) throw new AiError(refused.replace(/^This book is/, 'A quote here comes from a book'));
}

/* ---- Check my argument ---- */

export interface PlanForAi {
  question: string;
  argument: string;
  paras: { point: string; quotes: { text: string; ref: string }[] }[];
}

export interface ArgumentCheck {
  overall: string;
  paragraphs: { n: number; verdict: 'supports' | 'partly' | 'off'; comment: string }[];
}

/** The plan as the prompt gives it, kept short enough for the 8k on-device model. */
export function planPrompt(p: PlanForAi, budget = 9000): string {
  const perQuote = Math.max(120, Math.floor(budget / Math.max(1, p.paras.reduce((n, x) => n + x.quotes.length, 0) + 2)));
  const body = p.paras
    .map((x, i) => {
      const qs = x.quotes.map((q) => `  <quote ref="${esc(q.ref)}">${clip(q.text.replace(/\s+/g, ' '), Math.min(600, perQuote))}</quote>`).join('\n');
      return `<paragraph n="${i + 1}">\n  <point>${clip(x.point.trim() || '(no point written yet)', 600)}</point>\n${qs}\n</paragraph>`;
    })
    .join('\n');
  return `<plan>\n<question>${clip(p.question.trim() || '(none given)', 800)}</question>\n<argument>${clip(p.argument.trim() || '(none given)', 1200)}</argument>\n${body}\n</plan>`;
}

export async function checkArgument(k: Keys, plan: PlanForAi, confidential: boolean, signal?: AbortSignal): Promise<ArgumentCheck> {
  guard(k, confidential);
  const r = await askClaude<ArgumentCheck>({
    ...k,
    signal,
    system: `You give brief feedback on an English literature student's essay plan. ${PLAIN}`,
    prompt: `${planPrompt(plan)}\n\n"overall" is two or three sentences: does the argument answer the question, and is it arguable rather than a plain fact? For each paragraph, by its n, give "verdict": "supports" if its point clearly supports the argument and its quotes back the point up, "partly" if the link is loose or a quote doesn't quite fit, or "off" if it drifts from the argument; and "comment": one or two sentences saying why and what to change, naming any quote that doesn't fit.`,
    schema: {
      type: 'object',
      properties: {
        overall: { type: 'string' },
        paragraphs: {
          type: 'array',
          items: {
            type: 'object',
            properties: { n: { type: 'integer' }, verdict: { type: 'string', enum: ['supports', 'partly', 'off'] }, comment: { type: 'string' } },
            required: ['n', 'verdict', 'comment'],
            additionalProperties: false,
          },
        },
      },
      required: ['overall', 'paragraphs'],
      additionalProperties: false,
    },
  });
  const paragraphs = (Array.isArray(r?.paragraphs) ? r.paragraphs : [])
    .filter((x) => x && Number.isInteger(x.n) && x.n >= 1 && x.n <= plan.paras.length && typeof x.comment === 'string')
    .map((x) => ({ n: x.n, verdict: (['supports', 'partly', 'off'] as const).includes(x.verdict) ? x.verdict : 'partly', comment: x.comment.trim() }));
  return { overall: String(r?.overall ?? '').trim(), paragraphs };
}

/* ---- Compare these ---- */

export interface Side {
  ref: string;
  text: string;
}

export interface ComparePoint {
  aspect: 'theme' | 'language' | 'form';
  kind: 'alike' | 'different';
  point: string;
  /** Exact words from each passage the point rests on; left out when they aren't found word for word. */
  first?: string;
  second?: string;
}

export interface CompareResult {
  points: ComparePoint[];
  /** How many quoted phrases were left out because they weren't in the passage word for word. */
  dropped: number;
}

/** Keep only phrases found word for word in their own passage (lib/locate.ts). */
export function verifyPoints(raw: unknown, a: string, b: string): CompareResult {
  let dropped = 0;
  const check = (phrase: unknown, text: string) => {
    const s = typeof phrase === 'string' ? phrase.trim().replace(/^[“"‘']+|[”"’']+$/g, '') : '';
    if (!s) return undefined;
    if (quoteInText(s, text)) return s;
    dropped++;
    return undefined;
  };
  const list = Array.isArray((raw as { points?: unknown })?.points) ? (raw as { points: Record<string, unknown>[] }).points : [];
  const points = list
    .filter((x) => x && typeof x.point === 'string' && x.point.trim())
    .map((x) => {
      const aspect = (['theme', 'language', 'form'] as const).find((s) => s === x.aspect) ?? 'theme';
      const kind = x.kind === 'different' ? 'different' : 'alike';
      const first = check(x.first, a);
      const second = check(x.second, b);
      return { aspect, kind, point: String(x.point).trim(), ...(first ? { first } : {}), ...(second ? { second } : {}) } as ComparePoint;
    });
  return { points, dropped };
}

export async function comparePassagesAi(k: Keys, a: Side, b: Side, confidential: boolean, signal?: AbortSignal): Promise<CompareResult> {
  guard(k, confidential);
  const r = await askClaude<unknown>({
    ...k,
    signal,
    system: `You help an English literature student compare two passages. ${PLAIN} Quote only words that appear in the passage, copied exactly.`,
    prompt: `<passage n="1" ref="${esc(a.ref)}">\n${clip(a.text, 3500)}\n</passage>\n<passage n="2" ref="${esc(b.ref)}">\n${clip(b.text, 3500)}\n</passage>\n\nCompare these two passages in four to six points covering theme, language and form (structure, metre, sentence shape, point of view). For each point give "aspect" ("theme", "language" or "form"), "kind" ("alike" or "different"), "point": one or two sentences, and "first" and "second": three to eight words copied exactly, word for word, from passage 1 and passage 2 that show it (an empty string if none fits).`,
    schema: {
      type: 'object',
      properties: {
        points: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              aspect: { type: 'string', enum: ['theme', 'language', 'form'] },
              kind: { type: 'string', enum: ['alike', 'different'] },
              point: { type: 'string' },
              first: { type: 'string' },
              second: { type: 'string' },
            },
            required: ['aspect', 'kind', 'point', 'first', 'second'],
            additionalProperties: false,
          },
        },
      },
      required: ['points'],
      additionalProperties: false,
    },
  });
  return verifyPoints(r, a.text, b.text);
}

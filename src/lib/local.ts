import { AiError } from './ai';

/**
 * Free, open-source models that run on the reader's own device.
 *
 * "local": in the browser with WebLLM (WebGPU). The model downloads once and is
 * cached, then works offline. Small models have short memories (a few thousand
 * words), so long chapters are read in parts: each part is noted down on its own,
 * strictly from its text, and the answer is written from those notes.
 *
 * "ollama": a model served by the free Ollama app on the reader's computer, which
 * can run larger models with much longer context.
 */

export { LOCAL_MODELS } from './settings';

interface Ask {
  provider?: string;
  apiKey: string;
  model: string;
  system: string;
  prompt: string;
  schema?: Record<string, unknown>;
  signal?: AbortSignal;
}

type Msg = { role: 'system' | 'user' | 'assistant'; content: string };

/* ---------------- In the browser (WebLLM) ---------------- */

export const webGpuAvailable = () => typeof navigator !== 'undefined' && 'gpu' in navigator;

type Engine = import('@mlc-ai/web-llm').WebWorkerMLCEngine;
let engine: Engine | null = null;
let engineModel = '';
let loading: Promise<Engine> | null = null;

export interface LoadState {
  model: string;
  progress: number;
  text: string;
  ready: boolean;
  error?: string;
}
const listeners = new Set<(s: LoadState) => void>();
let state: LoadState | null = null;
const emit = (s: LoadState) => {
  state = s;
  listeners.forEach((f) => f(s));
};
export const onLoadState = (f: (s: LoadState) => void) => {
  listeners.add(f);
  if (state) f(state);
  return () => void listeners.delete(f);
};

/** What an open-source model is doing right now, for the busy labels ("Downloading the model, 40%"). */
const workers = new Set<(t: string | null) => void>();
let work: string | null = null;
const setWork = (t: string | null) => {
  work = t;
  workers.forEach((f) => f(t));
};
export const onWork = (f: (t: string | null) => void) => {
  workers.add(f);
  f(work);
  return () => void workers.delete(f);
};

// Room for about 2,500 words of text plus instructions and the answer.
const CONTEXT = 8192;
const PART_WORDS = 2400;

export async function loadLocal(model: string): Promise<Engine> {
  if (engine && engineModel === model) return engine;
  if (loading && engineModel === model) return loading;
  if (!webGpuAvailable())
    throw new AiError('This browser can’t run models on the device. Use Chrome or Edge on a laptop or desktop, or pick Gemini in Settings.');
  engineModel = model;
  emit({ model, progress: 0, text: 'Starting…', ready: false });
  loading = (async () => {
    const webllm = await import('@mlc-ai/web-llm');
    try {
      if (engine) await engine.unload();
      engine = await webllm.CreateWebWorkerMLCEngine(
        new Worker(new URL('./llm.worker.ts', import.meta.url), { type: 'module' }),
        model,
        {
          initProgressCallback: (r) => {
            emit({ model, progress: r.progress, text: r.text, ready: false });
            setWork(r.progress < 1 ? `Getting the model ready, ${Math.round(r.progress * 100)}%` : null);
          },
        },
        { context_window_size: CONTEXT },
      );
      emit({ model, progress: 1, text: 'Ready', ready: true });
      setWork(null);
      return engine;
    } catch (e) {
      engine = null;
      loading = null;
      const m = (e as Error).message ?? String(e);
      const error = /memory|OOM|allocat/i.test(m)
        ? 'Your device ran out of graphics memory for this model. Pick a smaller one in Settings.'
        : /fetch|network/i.test(m)
          ? 'The model couldn’t be downloaded. Check your connection and try again.'
          : `The model couldn’t start: ${m}`;
      emit({ model, progress: 0, text: error, ready: false, error });
      setWork(null);
      throw new AiError(error);
    }
  })();
  return loading;
}

export async function isDownloaded(model: string): Promise<boolean> {
  const { hasModelInCache } = await import('@mlc-ai/web-llm');
  return hasModelInCache(model).catch(() => false);
}
export async function removeDownload(model: string): Promise<void> {
  const { deleteModelAllInfoInCache } = await import('@mlc-ai/web-llm');
  if (engineModel === model && engine) {
    await engine.unload();
    engine = null;
    loading = null;
    state = null;
  }
  await deleteModelAllInfoInCache(model);
}

const clean = (t: string) =>
  t
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^<think>[\s\S]*$/, '')
    .trim();

async function chatLocal(model: string, messages: Msg[], schema?: Record<string, unknown>, maxTokens = 900, signal?: AbortSignal): Promise<string> {
  const e = await loadLocal(model);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const stop = () => e.interruptGenerate();
  signal?.addEventListener('abort', stop);
  try {
    const r = await e.chat.completions.create({
      messages,
      temperature: 0.3,
      top_p: 0.9,
      max_tokens: maxTokens,
      extra_body: { enable_thinking: false },
      ...(schema ? { response_format: { type: 'json_object' as const, schema: JSON.stringify(schema) } } : {}),
    });
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    return clean(r.choices[0]?.message?.content ?? '');
  } catch (err) {
    if (/context.?window|exceed|too long|prompt tokens/i.test((err as Error)?.message ?? ''))
      throw new AiError('That’s too much text for the model on this device. Try a shorter passage, or pick Gemini or Ollama in Settings.');
    throw err;
  } finally {
    signal?.removeEventListener('abort', stop);
    // Each request stands alone: forget the conversation.
    await e.resetChat().catch(() => {});
  }
}

/* ---------------- Ollama on the reader's computer ---------------- */

async function chatOllama(base: string, model: string, messages: Msg[], schema?: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${base.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, stream: false, think: false, format: schema, options: { temperature: 0.3, num_ctx: 32768 } }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new AiError('Couldn’t reach Ollama. Check it is running, and that it allows this site (see the steps in Settings).');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) throw new AiError(`Ollama doesn’t have ${model} yet. Run “ollama pull ${model}” on your computer.`);
    throw new AiError(`Ollama returned an error: ${data?.error ?? res.statusText}`);
  }
  return clean(data?.message?.content ?? '');
}

/* ---------------- Shared: long texts in parts ---------------- */

const words = (t: string) => t.split(/\s+/).filter(Boolean).length;

function splitText(text: string, size: number): string[] {
  const paras = text.split(/\n\s*\n/);
  const parts: string[] = [];
  let cur: string[] = [];
  let n = 0;
  for (const p of paras) {
    const w = words(p);
    if (n + w > size && cur.length) {
      parts.push(cur.join('\n\n'));
      cur = [];
      n = 0;
    }
    // A single huge paragraph (verse often arrives as one) is cut by lines.
    if (w > size) {
      const lines = p.split('\n');
      let buf: string[] = [];
      let bn = 0;
      for (const l of lines) {
        const lw = words(l);
        if (bn + lw > size && buf.length) {
          parts.push(buf.join('\n'));
          buf = [];
          bn = 0;
        }
        buf.push(l);
        bn += lw;
      }
      if (buf.length) {
        cur = [buf.join('\n')];
        n = bn;
      }
      continue;
    }
    cur.push(p);
    n += w;
  }
  if (cur.length) parts.push(cur.join('\n\n'));
  return parts;
}

/** Drop the oldest chapter summaries from an <earlier_chapters> outline until it fits in `room` words. */
export function trimOutline(prompt: string, room: number): string {
  const m = prompt.match(/(<earlier_chapters>\n)([\s\S]*?)(\n<\/earlier_chapters>)/);
  if (!m || words(m[2]) <= room) return prompt;
  const items = m[2].match(/<chapter\b[\s\S]*?<\/chapter>/g) ?? [];
  const kept: string[] = [];
  let n = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const w = words(items[i]);
    if (n + w > room) break;
    kept.unshift(items[i]);
    n += w;
  }
  const gone = items.length - kept.length;
  const note = `[${gone} earlier chapter${gone === 1 ? ' was' : 's were'} left out to fit. These are the most recent.]`;
  return prompt.replace(m[0], () => `${m[1]}${note}\n${kept.join('\n')}${m[3]}`);
}

const NOTES_SYSTEM = `You take careful reading notes on one part of a longer text. Write 5 to 8 short factual sentences covering what happens or is argued in this part, in order: who does what, key events, turning points, and any striking images or claims. Use only what is written in this part. Use names exactly as the text does. Never guess, never add outside knowledge, never mention later events.`;

/**
 * Answer a request with an open-source model. If the text is too long for the
 * model's memory, read it in parts first and answer from the notes.
 */
export async function askLocal<T>(a: Ask): Promise<T> {
  try {
    return await askLocalInner<T>(a);
  } finally {
    if (!work?.startsWith('Getting')) setWork(null);
  }
}

async function askLocalInner<T>(a: Ask): Promise<T> {
  const chat = (messages: Msg[], schema?: Record<string, unknown>, max?: number) =>
    a.provider === 'ollama' ? chatOllama(a.apiKey, a.model, messages, schema, a.signal) : chatLocal(a.model, messages, schema, max, a.signal);

  const limit = a.provider === 'ollama' ? 18000 : PART_WORDS;
  let prompt = a.prompt;
  const m = prompt.match(/(<chapter title="[^"]*">\n)([\s\S]*?)(\n<\/chapter>)/);
  if (m && words(m[2]) > limit) {
    const parts = splitText(m[2], limit);
    const notes: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      setWork(`Reading part ${i + 1} of ${parts.length}`);
      const n = await chat(
        [
          { role: 'system', content: NOTES_SYSTEM },
          { role: 'user', content: `Part ${i + 1} of ${parts.length}:\n\n${parts[i]}\n\nWrite the notes for this part.` },
        ],
        undefined,
        500,
      );
      notes.push(`Part ${i + 1}: ${n}`);
    }
    prompt = prompt.replace(
      m[0],
      `${m[1]}[The chapter was too long to include in full. These are careful notes on each part, in order. Treat them as the text.]\n\n${notes.join('\n\n')}${m[3]}`,
    );
  }

  // A recap's earlier chapters: keep the most recent summaries that fit in half the room, so a long book doesn't overflow the model's memory.
  prompt = trimOutline(prompt, Math.floor(limit / 2));

  // A recap's recent text: keep only the end, which is what matters, so it fits the model's memory.
  const cur = prompt.match(/(<current_chapter title="[^"]*">\n)([\s\S]*?)(\n<\/current_chapter>)/);
  if (cur) {
    const room = Math.max(800, limit - words(prompt.replace(cur[0], '')));
    const w = cur[2].split(/\s+/).filter(Boolean);
    if (w.length > room) prompt = prompt.replace(cur[0], `${cur[1]}…${w.slice(-room).join(' ')}${cur[3]}`);
  }
  setWork(work?.startsWith('Reading part') ? 'Writing it up' : work);
  const system = `${a.system}\n\nStay strictly faithful to the text you are given. If something isn’t in it, leave it out.${a.schema ? ' Reply with JSON only.' : ''}`;
  const out = await chat(
    [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ],
    a.schema,
    a.schema ? 2000 : 700,
  );
  if (!out) throw new AiError('The answer came back empty. Try again.');
  if (!a.schema) return out as T;
  try {
    return JSON.parse(out.replace(/^```(?:json)?\s*|\s*```$/g, '')) as T;
  } catch {
    throw new AiError('The answer came back in an unexpected shape. Try again.');
  }
}

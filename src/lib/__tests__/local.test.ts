import { afterEach, describe, expect, it, vi } from 'vitest';
import { askLocal, onWork } from '../local';
import { framed } from '../ai';

describe('open-source models on long chapters', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('reads a long chapter in parts and answers from the notes', async () => {
    const calls: { system: string; user: string }[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string);
      calls.push({ system: body.messages[0].content, user: body.messages[1].content });
      const notes = body.messages[0].content.startsWith('You take careful reading notes');
      return new Response(JSON.stringify({ message: { content: notes ? `<think>hmm</think>Notes ${calls.length}.` : 'Five sentences.' } }), { status: 200 });
    });
    const para = 'Odysseus sails on and the sea is wine-dark tonight. '.repeat(40); // 400 words
    const text = Array.from({ length: 120 }, () => para).join('\n\n'); // 48,000 words
    const seen: (string | null)[] = [];
    const off = onWork((t) => seen.push(t));
    const out = await askLocal<string>({ provider: 'ollama', apiKey: 'http://localhost:11434', model: 'qwen3:14b', system: 'You write chapter summaries.', prompt: framed({ title: 'The Odyssey' }, 'Book 5', text) });
    expect(out).toBe('Five sentences.');
    const parts = calls.length - 1;
    expect(parts).toBe(3); // 18,000-word parts
    const last = calls.at(-1)!;
    expect(last.user).toContain('Part 1: Notes 1.');
    expect(last.user).not.toContain('<think>');
    expect(last.user).not.toContain('wine-dark');
    expect(last.system).toContain('Stay strictly faithful');
    off();
    expect(seen).toEqual([null, 'Reading part 1 of 3', 'Reading part 2 of 3', 'Reading part 3 of 3', 'Writing it up', null]);
  });
  it('sends a short passage in one go', async () => {
    let n = 0;
    vi.stubGlobal('fetch', async () => {
      n++;
      return new Response(JSON.stringify({ message: { content: '{"terms":[]}' } }), { status: 200 });
    });
    const out = await askLocal<{ terms: unknown[] }>({ provider: 'ollama', apiKey: 'http://x', model: 'm', system: 's', prompt: framed({ title: 'B' }, 'C', 'Short text.'), schema: { type: 'object' } });
    expect(out.terms).toEqual([]);
    expect(n).toBe(1);
  });
});

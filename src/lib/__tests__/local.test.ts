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
    const out = await askLocal<string>({
      provider: 'ollama',
      apiKey: 'http://localhost:11434',
      model: 'qwen3:14b',
      system: 'You write chapter summaries.',
      prompt: framed({ title: 'The Odyssey' }, 'Book 5', text),
    });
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
    const out = await askLocal<{ terms: unknown[] }>({
      provider: 'ollama',
      apiKey: 'http://x',
      model: 'm',
      system: 's',
      prompt: framed({ title: 'B' }, 'C', 'Short text.'),
      schema: { type: 'object' },
    });
    expect(out.terms).toEqual([]);
    expect(n).toBe(1);
  });
  it('keeps only the end of a long recap passage', async () => {
    let sent = '';
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string).messages[1].content;
      return new Response(JSON.stringify({ message: { content: 'Recap.' } }), { status: 200 });
    });
    const { recap } = await import('../ai');
    const before = Array.from({ length: 30000 }, (_, i) => `w${i}`).join(' ');
    await recap({ provider: 'ollama', apiKey: 'http://x', model: 'm' }, { title: 'B' }, [], 'Ch', before);
    expect(sent).toContain('w29999');
    expect(sent).not.toContain('w100 ');
    expect(sent.split(/\s+/).length).toBeLessThan(18500);
  });
});

import { trimOutline } from '../local';
describe('recap outline on small models', () => {
  const summary = (i: number) => `Chapter ${i} summary. ` + 'Something happens to someone somewhere in the story. '.repeat(13);
  it('keeps the most recent summaries that fit and says how many were left out', async () => {
    const { recap } = await import('../ai');
    let sent = '';
    vi.stubGlobal('fetch', async (_u: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string).messages[1].content;
      return new Response(JSON.stringify({ message: { content: 'Recap.' } }), { status: 200 });
    });
    const earlier = Array.from({ length: 300 }, (_, i) => ({ title: `Chapter ${i + 1}`, summary: summary(i + 1) }));
    await recap({ provider: 'ollama', apiKey: 'http://x', model: 'm' }, { title: 'B' }, earlier, 'Ch 301', 'The reader is here.');
    expect(sent).toContain('Chapter 300 summary');
    expect(sent).not.toContain('Chapter 1 summary');
    expect(sent).toMatch(/\[\d+ earlier chapters were left out to fit/);
    expect(sent.split(/\s+/).length).toBeLessThan(18000);
    vi.unstubAllGlobals();
  });
  it('fits the in-browser model’s budget', () => {
    const outline = Array.from({ length: 60 }, (_, i) => `<chapter title="C${i}">${summary(i)}</chapter>`).join('\n');
    const out = trimOutline(`<earlier_chapters>\n${outline}\n</earlier_chapters>`, 1200);
    expect(out.split(/\s+/).length).toBeLessThan(1300);
    expect(out).toContain('Chapter 59 summary');
  });
});

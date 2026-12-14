import { describe, expect, it, vi } from 'vitest';

const asked: { system: string; prompt: string; provider?: string }[] = [];
vi.mock('../ai', async (orig) => ({
  ...(await orig<typeof import('../ai')>()),
  askClaude: async (a: { system: string; prompt: string; provider?: string }) => {
    asked.push(a);
    return {};
  },
}));

const { essayFeedback, suggestQuestions } = await import('../practiceAi');
const gemini = { provider: 'gemini' as const, apiKey: 'k', model: 'm' };
const local = { provider: 'local' as const, apiKey: 'on-device', model: 'm' };
const book = { title: 'The Odyssey', author: 'Homer' };

describe('practice AI', () => {
  it('keeps suggested questions to what the reader has read', async () => {
    asked.length = 0;
    await suggestQuestions(
      gemini,
      book,
      { chapters: ['Book 1', 'Book 2'], summaries: ['Book 1: Telemachus sets out.'], names: ['Telemachus'], themes: [], safe: true },
      false,
    );
    expect(asked[0].system).toMatch(/hasn't finished the book/);
    expect(asked[0].prompt).toContain('- Book 2');
    expect(asked[0].prompt).toContain('Telemachus sets out');
    await suggestQuestions(gemini, book, { chapters: [], summaries: [], names: [], themes: [], safe: false }, false);
    expect(asked[1].system).toMatch(/has finished the book/);
  });
  it('never sends a book kept on this device to a cloud AI, but may use the on-device model', async () => {
    asked.length = 0;
    await expect(essayFeedback(gemini, book, 'Q', 'An essay', true)).rejects.toThrow(/kept on this device only/);
    await expect(suggestQuestions(gemini, book, { chapters: [], summaries: [], names: [], themes: [], safe: true }, true)).rejects.toThrow(/Gemini/);
    expect(asked).toHaveLength(0);
    await essayFeedback(local, book, 'Q', 'x'.repeat(20000), true);
    expect(asked[0].prompt.length).toBeLessThan(12000);
    expect(asked[0].system).toMatch(/Never give an exam board grade/);
  });
});

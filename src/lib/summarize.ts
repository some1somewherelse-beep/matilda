import Anthropic from '@anthropic-ai/sdk';


const SYSTEM = `You write chapter summaries for a reader who has just finished (or is about to read) a chapter, often a university English literature student working through a set text, sometimes a professional reading a report.

Write exactly five sentences of plain prose, no heading, list or preamble. Cover what happens or is argued, the people involved, and why the chapter matters to the work as a whole: turning points, shifts in a character, recurring images or themes, or the key claim and evidence for non-fiction. Use names as the text does. Do not quote at length and do not invent anything that is not in the chapter.`;

export class SummaryError extends Error {
  name = 'SummaryError';
}

export async function summarizeChapter(opts: {
  apiKey: string;
  model: string;
  bookTitle: string;
  author?: string;
  chapterTitle: string;
  text: string;
  signal?: AbortSignal;
}): Promise<string> {
  const client = new Anthropic({ apiKey: opts.apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const withFallback = opts.model !== 'claude-haiku-5-5';
  try {
    const response = await client.beta.messages.create(
      {
        model: opts.model,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        ...(withFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        system: SYSTEM,
        messages: [
          {
            role: 'user',
            content: `<book title="${opts.bookTitle.replace(/"/g, "'")}"${opts.author ? ` author="${opts.author.replace(/"/g, "'")}"` : ''}>\n<chapter title="${opts.chapterTitle.replace(/"/g, "'")}">\n${opts.text}\n</chapter>\n</book>\n\nSummarise this chapter in exactly five sentences.`,
          },
        ],
      },
      { signal: opts.signal },
    );
    if (response.stop_reason === 'refusal') {
      throw new SummaryError('Claude declined to summarise this chapter. Try a different model in Settings.');
    }
    const text = response.content
      .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    if (!text) throw new SummaryError('The summary came back empty. Try again.');
    return text;
  } catch (e) {
    if (e instanceof SummaryError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new SummaryError('Your API key was rejected. Check it in Settings.');
    if (e instanceof Anthropic.PermissionDeniedError) throw new SummaryError('Your API key isn’t allowed to use this model. Pick another model in Settings.');
    if (e instanceof Anthropic.RateLimitError) throw new SummaryError('Too many requests right now. Wait a minute and try again.');
    if (e instanceof Anthropic.BadRequestError) throw new SummaryError(`The request was refused: ${e.message}`);
    if (e instanceof Anthropic.APIConnectionError) throw new SummaryError('Couldn’t reach the Claude API. Check your connection.');
    if (e instanceof Anthropic.APIError) throw new SummaryError(`The Claude API returned an error: ${e.message}`);
    throw e;
  }
}

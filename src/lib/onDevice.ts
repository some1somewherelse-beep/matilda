/**
 * Whether the open book is kept on this device only. The app sets it for the book on screen;
 * lib/ai.ts reads it so that book's text never goes to a cloud AI (Gemini or Claude).
 * Kept apart from lib/ai.ts so setting it doesn't load the AI code.
 */
let current = false;

export function keepOnDevice(on: boolean) {
  current = on;
}

export const onDeviceOnly = () => current;

type Provider = 'claude' | 'gemini' | 'local' | 'ollama' | undefined;

/** The plain refusal for a cloud AI while a book kept on this device is open, or null when the request may go ahead. */
export function cloudRefusal(provider: Provider, on = current): string | null {
  if (!on || provider === 'local' || provider === 'ollama') return null;
  const name = provider === 'gemini' ? 'Gemini' : 'Claude';
  return `This book is kept on this device only, so Matilda won’t send it to ${name}. To use AI with it, choose the on-device model or Ollama in Settings › AI, or turn off “Keep on this device only” on the book’s page.`;
}

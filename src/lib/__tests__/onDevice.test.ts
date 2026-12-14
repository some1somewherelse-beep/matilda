import { afterEach, describe, expect, it } from 'vitest';
import { cloudRefusal, keepOnDevice, onDeviceOnly } from '../onDevice';
import { askClaude, checkAi } from '../ai';

afterEach(() => keepOnDevice(false));

describe('cloudRefusal', () => {
  it('lets everything through when no book kept on this device is open', () => {
    expect(cloudRefusal('gemini', false)).toBeNull();
    expect(cloudRefusal(undefined, false)).toBeNull();
  });
  it('refuses Gemini and Claude, naming them, but not the on-device model or Ollama', () => {
    expect(cloudRefusal('gemini', true)).toMatch(/won’t send it to Gemini/);
    expect(cloudRefusal('claude', true)).toMatch(/won’t send it to Claude/);
    expect(cloudRefusal(undefined, true)).toMatch(/Claude/);
    expect(cloudRefusal('local', true)).toBeNull();
    expect(cloudRefusal('ollama', true)).toBeNull();
  });
  it('follows the open book', () => {
    keepOnDevice(true);
    expect(onDeviceOnly()).toBe(true);
    expect(cloudRefusal('gemini')).not.toBeNull();
    keepOnDevice(false);
    expect(cloudRefusal('gemini')).toBeNull();
  });
});

describe('the AI dispatch', () => {
  it('refuses a cloud AI before any request while the open book is kept on this device', async () => {
    keepOnDevice(true);
    await expect(askClaude({ provider: 'gemini', apiKey: 'AIza', model: 'm', system: '', prompt: 'text' })).rejects.toThrow(/kept on this device only/);
    await expect(askClaude({ provider: 'claude', apiKey: 'sk', model: 'm', system: '', prompt: 'text' })).rejects.toThrow(/kept on this device only/);
  });
  it('still lets the key check through (it sends no book text)', async () => {
    keepOnDevice(true);
    // No key, so it fails on the key, not on the book.
    await expect(checkAi({ provider: 'claude', apiKey: '', model: 'm' })).rejects.toThrow(/Claude API key/);
  });
});

export interface Sense {
  pos: string;
  text: string;
  example?: string;
}
export interface Definition {
  word: string;
  phonetic?: string;
  senses: Sense[];
}

/** The bare word a reader picked: no quotes, brackets or trailing punctuation, possessive dropped. */
export function headword(raw: string): string {
  return raw
    .replace(/[‘’]/g, "'")
    .replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')
    .replace(/'s$/i, '')
    .toLowerCase();
}

const cache = new Map<string, Definition | null>();

/** Look a word up in the free Dictionary API. Null when it has no entry. */
export async function define(word: string, signal?: AbortSignal): Promise<Definition | null> {
  const w = headword(word);
  if (!w) return null;
  if (cache.has(w)) return cache.get(w)!;
  const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(w)}`, { signal });
  if (res.status === 404) {
    cache.set(w, null);
    return null;
  }
  if (!res.ok) throw new Error('The dictionary isn’t answering right now. Try again in a moment.');
  const data = (await res.json()) as { word: string; phonetic?: string; phonetics?: { text?: string }[]; meanings?: { partOfSpeech: string; definitions: { definition: string; example?: string }[] }[] }[];
  const senses: Sense[] = [];
  // Up to two senses for each part of speech, at most five in all.
  for (const e of data) for (const m of e.meanings ?? []) for (const d of m.definitions.slice(0, 2)) if (senses.length < 5 && !senses.some((s) => s.text === d.definition)) senses.push({ pos: m.partOfSpeech, text: d.definition, example: d.example });
  const def: Definition = { word: data[0]?.word ?? w, phonetic: data[0]?.phonetic ?? data[0]?.phonetics?.find((p) => p.text)?.text, senses };
  cache.set(w, senses.length ? def : null);
  return senses.length ? def : null;
}

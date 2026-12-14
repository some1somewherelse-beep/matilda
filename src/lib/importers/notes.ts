import type { Para, ParaNote } from '../types';
import { normalizeChars } from '../clean';

/**
 * The edition's own notes (footnotes and endnotes in EPUB, web pages and Word files).
 *
 * Before a document is walked, `buildNoteIndex` finds every note reference (a linked marker in the text)
 * and the note it points to. The walker then leaves the note bodies out of the reading text and puts a
 * placeholder character where each marker was; `placeNotes` turns the placeholders into word offsets once
 * all the text clean-up (which can merge, split and trim paragraphs) is done.
 *
 * Only plain DOM calls are used (no `closest`, `querySelector` or `contains`), so the same code runs on
 * browser documents and on the XML DOM used in unit tests.
 */

/** Placeholder for a note marker inside paragraph text, between walking and `placeNotes`. */
export const NOTE_MARK = '';
const MARKS = //g;

export interface NoteIndex {
  /** Note references (the link, and the superscript around it) and the note each points to. */
  refs: Map<Element, { label: string; text: string }>;
  /** Note bodies, and containers holding nothing else: kept out of the reading text. */
  skip: Set<Element>;
}

/** Finds the element a link points to; `from` is the document the link is in. */
export type NoteResolver = (from: Document, href: string) => Element | null;

const NOTEREF_TYPE = /(^|\s)(doc-)?noteref(\s|$)/i;
const BACKLINK_TYPE = /(^|\s)(doc-)?backlink(\s|$)/i;
const NOTE_TYPE = /(^|\s)(doc-)?(foot|end|rear)?notes?(\s|$)/i;
const NOTE_CLASS = /(^|[\s_-])(foot|end|rear|side)?notes?([\s_-]|$)|(^|\s)(fn|ftn)\d*(\s|$)/i;
const NOTE_ID = /^(fn|ftn|footnote|endnote|note|n|en|edn)[_-]?\d|^(foot|end)note|[_-](foot|end)?note[_-]?\d/i;
const REF_LIKE = /noteref|fnanchor|anchor|(foot|end)?note-?ref|fn-?ref|ftnref|ednref|(^|[\s_-])ref([\s_-]|\d|$)|backlink|return/i;
const LABEL = /^\s*[[(]?\s*(\d{1,3}|[a-z]|[ivx]{1,4}|[*†‡§¶]{1,3})\s*[\])]?\s*$/i;
const BACK_TEXT = /^\s*([↩↑⤴^←⇑⮌]|\[?\s*(back|return|go back|up)\b.*\]?)\s*$/i;
const BLOCK = /^(P|DIV|LI|ASIDE|SECTION|ARTICLE|BLOCKQUOTE|DD|DT|DL|OL|UL|TABLE|TR|TD|TH|H[1-6]|FOOTER|HEADER|FIGURE|FIGCAPTION|PRE|ADDRESS|CENTER|HR|BR)$/;

const attr = (el: Element, name: string) => el.getAttribute(name) || '';
const tagOf = (el: Element) => (el.localName || el.tagName || '').toUpperCase();
const typeOf = (el: Element) => `${attr(el, 'epub:type')} ${attr(el, 'role')}`;
const isEl = (n: Node | null | undefined): n is Element => !!n && n.nodeType === 1;

/** An element that holds a note: by its EPUB type or ARIA role, class or id. A note reference never counts. */
function noteish(el: Element): boolean {
  const type = typeOf(el);
  const cls = attr(el, 'class');
  const id = attr(el, 'id') || attr(el, 'name');
  if (NOTEREF_TYPE.test(type) || BACKLINK_TYPE.test(type) || REF_LIKE.test(cls) || REF_LIKE.test(id)) return false;
  return NOTE_TYPE.test(type) || NOTE_CLASS.test(cls) || NOTE_ID.test(id);
}

/** The element a target sits in, up to (not including) the page body. */
function chain(el: Element, max = 8): Element[] {
  const out: Element[] = [];
  let cur: Node | null = el;
  while (isEl(cur) && out.length < max && !/^(BODY|HTML)$/.test(tagOf(cur))) {
    out.push(cur);
    cur = cur.parentNode;
  }
  return out;
}

function hasHeading(el: Element): boolean {
  for (const h of ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']) if (el.getElementsByTagName(h).length) return true;
  return false;
}

/** Ids (and old-style names) of a document, looked up once. */
const idCache = new WeakMap<Document, Map<string, Element>>();
export function byId(doc: Document, id: string): Element | null {
  let ids = idCache.get(doc);
  if (!ids) {
    ids = new Map();
    const all = doc.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      const key = el.getAttribute('id') || (tagOf(el) === 'A' ? el.getAttribute('name') : '');
      if (key && !ids.has(key)) ids.set(key, el);
    }
    idCache.set(doc, ids);
  }
  return ids.get(id) ?? null;
}

/** Links within one document: "#fn1". */
export const sameDocument: NoteResolver = (from, href) => {
  const hash = href.indexOf('#');
  if (hash !== 0) return null;
  let id = href.slice(1);
  try {
    id = decodeURIComponent(id);
  } catch {
    /* keep it as written */
  }
  return id ? byId(from, id) : null;
};

/** Find the notes in a set of documents (the chapters of one book). */
export function buildNoteIndex(docs: Document[], resolve: NoteResolver = sameDocument): NoteIndex {
  const refs = new Map<Element, { label: string; text: string }>();
  const skip = new Set<Element>();

  // 1. Links that look like note markers, and what they point to.
  const found: { link: Element; target: Element; label: string }[] = [];
  for (const doc of docs) {
    const links = doc.getElementsByTagName('a');
    for (let i = 0; i < links.length; i++) {
      const a = links[i];
      const href = attr(a, 'href');
      if (!href.includes('#') || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      const text = (a.textContent ?? '').trim();
      const typed = NOTEREF_TYPE.test(typeOf(a));
      if (BACKLINK_TYPE.test(typeOf(a))) continue;
      const m = text.match(LABEL);
      if (!typed && !m) continue;
      const target = resolve(doc, href);
      if (!target || target === a) continue;
      found.push({ link: a, target, label: m ? m[1] : '' });
    }
  }

  // 2. Keep those whose target is a note (a back-link from a note points into the prose, which isn't).
  const accepted = found.filter((f) => chain(f.target).some(noteish));
  if (!accepted.length) return { refs, skip };

  // Count the note targets and references inside each element, to tell one note from a list of them.
  const targets = new Map<Node, number>();
  const refCount = new Map<Node, number>();
  const bump = (m: Map<Node, number>, el: Element) => {
    for (let cur: Node | null = el; cur; cur = cur.parentNode) m.set(cur, (m.get(cur) ?? 0) + 1);
  };
  for (const t of new Set(accepted.map((f) => f.target))) bump(targets, t);
  for (const f of accepted) bump(refCount, f.link);

  // 3. Each note's body: the largest element around the target that holds this note and nothing else.
  const bodies = new Map<Element, Element>();
  const bodyFor = (target: Element): Element | null => {
    if (bodies.has(target)) return bodies.get(target)!;
    let best: Element | null = null;
    for (const el of chain(target)) {
      if ((targets.get(el) ?? 0) > 1 || (refCount.get(el) ?? 0) > 0) break;
      if (el !== target && hasHeading(el)) break;
      best = el;
    }
    // A bare anchor with nothing around it isn't a note we can show.
    if (best && !BLOCK.test(tagOf(best)) && !(best.textContent ?? '').trim()) best = null;
    if (best && /^H[1-6]$/.test(tagOf(best))) best = null;
    bodies.set(target, best!);
    return best;
  };

  let n = 0;
  for (const f of accepted) {
    const body = bodyFor(f.target);
    if (!body) continue;
    n++;
    const label = f.label || String(n);
    const text = noteText(body, label);
    if (!text) continue;
    const note = { label, text };
    refs.set(f.link, note);
    // The superscript (or span) wrapped round the link is part of the marker.
    const parent = f.link.parentNode;
    if (isEl(parent) && /^(SUP|SPAN|SMALL|B|I|EM|STRONG)$/.test(tagOf(parent)) && (parent.textContent ?? '').trim() === (f.link.textContent ?? '').trim())
      refs.set(parent, note);
    skip.add(body);
  }

  // 4. Notes no marker links to, beside ones that are linked and made the same way, aren't prose either.
  for (const body of Array.from(skip)) {
    const key = `${tagOf(body)}|${attr(body, 'class')}|${typeOf(body)}`;
    if (!noteish(body) || key.endsWith('|| ')) continue;
    for (let c = body.parentNode?.firstChild; c; c = c.nextSibling)
      if (isEl(c) && !skip.has(c) && `${tagOf(c)}|${attr(c, 'class')}|${typeOf(c)}` === key && noteish(c) && !(refCount.get(c) ?? 0)) skip.add(c);
  }

  // 5. Containers left with nothing but a heading ("Notes", "FOOTNOTES:") go too.
  for (const body of Array.from(skip)) {
    let cur: Node | null = body.parentNode;
    for (let k = 0; k < 4 && isEl(cur) && !/^(BODY|HTML)$/.test(tagOf(cur)); k++, cur = cur.parentNode) {
      if (skip.has(cur)) continue;
      if ((refCount.get(cur) ?? 0) > 0) break;
      if (!noteish(cur) && !/^(OL|UL|DL)$/.test(tagOf(cur))) continue;
      if (restText(cur, skip).length > 40) break;
      skip.add(cur);
    }
  }

  // 6. A "Notes" heading straight before the notes (with nothing else between) isn't a chapter of its own.
  for (const body of Array.from(skip)) {
    let prev = body.previousSibling;
    while (prev && (!isEl(prev) ? !(prev.nodeValue ?? '').trim() : skip.has(prev))) prev = prev.previousSibling;
    if (isEl(prev) && /^H[1-6]$/.test(tagOf(prev)) && NOTES_HEADING.test(prev.textContent ?? '')) skip.add(prev);
  }
  return { refs, skip };
}

const NOTES_HEADING = /^[\s\p{P}]*((foot|end)?notes?|(explanatory|editor[’']?s|textual|translator[’']?s) notes)[\s\p{P}]*$/iu;

/** Text of an element outside the skipped parts. */
function restText(el: Element, skip: Set<Element>): string {
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === 3) out += n.nodeValue ?? '';
    else if (isEl(n) && !skip.has(n)) for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
  };
  walk(el);
  return out.replace(/\s+/g, ' ').trim();
}

/** A note's text: its paragraphs on separate lines, without its back-links, page markers or leading number. */
export function noteText(body: Element, label: string): string {
  let out = '';
  // Whether the note opened with its back-link (the number), which may leave a "." or ":" behind it.
  let leadLink = false;
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      out += (n.nodeValue ?? '').replace(/\s+/g, ' ');
      return;
    }
    if (!isEl(n)) return;
    const tag = tagOf(n);
    if (/^(SCRIPT|STYLE|IMG|SVG|MATH)$/.test(tag)) return;
    const type = typeOf(n);
    if (/pagebreak/.test(type) || /(^|\s)page-?(num|break)/i.test(attr(n, 'class'))) return;
    if (tag === 'A' && isBackLink(n)) {
      if (!out.trim()) leadLink = true;
      return;
    }
    if (tag === 'BR') {
      out += '\n';
      return;
    }
    const block = BLOCK.test(tag);
    if (block) out += '\n';
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
    if (block) out += '\n';
  };
  walk(body);
  const lines = normalizeChars(out)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (!lines.length) return '';
  // "1. The goddess…", "[1] The goddess…", "1 The goddess…": the number is already on the marker.
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  lines[0] = lines[0].replace(new RegExp(`^[[(]?${esc}[\\])]?[.:)]?\\s+`, 'i'), '');
  // <a href="#r1">1</a>. The goddess…: the link is gone, its full stop isn't.
  if (leadLink) lines[0] = lines[0].replace(/^[.:)\]]+\s*/, '');
  return lines.join('\n').slice(0, 6000).trim();
}

function isBackLink(a: Element): boolean {
  const href = attr(a, 'href');
  if (!href.includes('#')) return false;
  if (BACKLINK_TYPE.test(typeOf(a))) return true;
  const text = (a.textContent ?? '').trim();
  return !text || LABEL.test(text) || BACK_TEXT.test(text) || /(^|\s)(back|return)/i.test(attr(a, 'class'));
}

/**
 * Turn the placeholders in each paragraph into word offsets and take them out of the text. A paragraph's
 * placeholders are in the same order as its notes.
 */
export function placeNotes(paras: Para[]): Para[] {
  return paras.map((p) => (p.notes?.length || p.text.includes(NOTE_MARK) ? placeIn(p) : p));
}

function placeIn(p: Para): Para {
  const pending = p.notes ?? [];
  const notes: ParaNote[] = [];
  let real = 0;
  let k = 0;
  for (const m of p.text.matchAll(/\S+/g)) {
    const w = m[0];
    const count = w.split(NOTE_MARK).length - 1;
    const isWord = w.replace(MARKS, '').length > 0;
    // A marker that lost its word (cleaned away) goes with the word before.
    const at = isWord ? real : Math.max(0, real - 1);
    for (let c = 0; c < count && k < pending.length; c++, k++) notes.push({ ...pending[k], at });
    if (isWord) real++;
  }
  // Markers before any word, in a paragraph that had none.
  const text = p.text.includes(NOTE_MARK)
    ? p.text
        .split('\n')
        .map((l) => (l.includes(NOTE_MARK) ? l.replace(MARKS, '').replace(/ {2,}/g, ' ').trim() : l))
        .join('\n')
    : p.text;
  const next: Para = { ...p, text };
  const kept = notes.filter((n) => n.at < real);
  if (kept.length) next.notes = kept;
  else delete next.notes;
  return next;
}

/** Text with the note placeholders taken out (for titles). */
export const withoutMarks = (s: string) => (s.includes(NOTE_MARK) ? s.replace(MARKS, '') : s);

/** True when a document's paragraphs, once its notes are out, are only a heading or two ("Notes"). */
export function onlyNotesLeft(paras: Para[]): boolean {
  const words = paras.reduce((n, p) => n + (p.heading ? 0 : p.text.split(/\s+/).filter(Boolean).length), 0);
  return words <= 12;
}

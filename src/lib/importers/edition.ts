import type { Edition } from '../types';

// Publication details for references, read only from what a file states.
// Nothing is guessed: a field the file doesn't give stays empty.

const DC = 'http://purl.org/dc/elements/1.1/';
const OPF = 'http://www.idpf.org/2007/opf';

/** A four-digit year from a date string, if it's a plausible publication year. */
export function yearOf(date?: string | null): string | undefined {
  const y = date?.trim().match(/^(\d{4})(?:$|[-/T ])/)?.[1] ?? date?.trim().match(/^D:(\d{4})/)?.[1];
  // Calibre writes 0101-01-01 for "no date".
  return y && Number(y) >= 1400 && Number(y) <= new Date().getFullYear() + 1 ? y : undefined;
}

/** Drop empty fields; undefined when nothing is known. */
export function tidyEdition(e: Edition): Edition | undefined {
  const out: Edition = {};
  for (const [k, v] of Object.entries(e) as [keyof Edition, string | undefined][]) {
    const t = v?.replace(/\s+/g, ' ').trim();
    if (t) out[k] = t;
  }
  return Object.keys(out).length ? out : undefined;
}

const names = (xs: string[]) => [...new Set(xs.map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean))].join(' and ') || undefined;

/** A creator's or contributor's MARC role ("aut", "trl", "edt"): EPUB 2 opf:role or an EPUB 3 refines meta. */
function epubRole(opf: Document, el: Element): string {
  const r = el.getAttributeNS(OPF, 'role') || el.getAttribute('opf:role') || el.getAttribute('role');
  if (r) return r.trim().toLowerCase();
  const id = el.getAttribute('id');
  const refined = id
    ? Array.from(opf.getElementsByTagName('meta')).find((m) => m.getAttribute('refines') === `#${id}` && m.getAttribute('property') === 'role')
    : undefined;
  return refined?.textContent?.trim().toLowerCase() ?? '';
}

/** The book's author: the first dc:creator that isn't marked as a translator, editor or other contributor. */
export function epubAuthor(opf: Document): string | undefined {
  const creators = Array.from(opf.getElementsByTagNameNS(DC, 'creator'));
  const author = creators.find((c) => ['', 'aut'].includes(epubRole(opf, c))) ?? creators[0];
  return author?.textContent?.replace(/\s+/g, ' ').trim() || undefined;
}

/**
 * EPUB package metadata: dc:publisher, translators and editors (EPUB 2
 * opf:role or EPUB 3 refines), and the date only when it is marked as the
 * publication date (not the date a converter such as Calibre made the file).
 */
export function epubEdition(opf: Document): Edition | undefined {
  const dc = (tag: string) => Array.from(opf.getElementsByTagNameNS(DC, tag));
  const metas = Array.from(opf.getElementsByTagName('meta'));
  const roleOf = (el: Element) => epubRole(opf, el);
  const people = [...dc('creator'), ...dc('contributor')];
  const byRole = (role: string) => names(people.filter((p) => roleOf(p) === role).map((p) => p.textContent ?? ''));

  const version = opf.documentElement.getAttribute('version') ?? '';
  const converted = metas.some((m) => /^calibre:/i.test(m.getAttribute('name') ?? '')) || people.some((p) => /calibre/i.test(p.textContent ?? ''));
  let year: string | undefined;
  for (const d of dc('date')) {
    const event = (d.getAttributeNS(OPF, 'event') || d.getAttribute('opf:event') || d.getAttribute('event') || '').toLowerCase();
    // EPUB 2 marks the kind of date; in EPUB 3 dc:date is by definition the publication date.
    if (/publication/.test(event) || (!event && version.startsWith('3') && !converted)) year = yearOf(d.textContent) ?? year;
    if (year) break;
  }
  if (!year) year = yearOf(metas.find((m) => m.getAttribute('property') === 'dcterms:issued')?.textContent);

  return tidyEdition({
    translator: byRole('trl'),
    editor: byRole('edt'),
    publisher: names(dc('publisher').map((p) => p.textContent ?? '')),
    year,
  });
}

/** A named document property ("Publisher", "Translator", "Year"…) into its edition field; other names are ignored. */
function fromProperty(e: Edition, rawName: string, value: string) {
  const name = rawName.trim().toLowerCase();
  if (name === 'publisher') e.publisher = value;
  else if (name === 'translator' || name === 'translated by') e.translator = value;
  else if (name === 'editor' || name === 'edited by') e.editor = value;
  else if (name === 'edition') e.edition = value;
  else if (/^(year|publication ?(year|date)|published|date published)$/.test(name)) e.year = yearOf(value) ?? e.year;
  else if (/^(place|place of publication)$/.test(name)) e.place = value;
}

/** Word's document properties: a publisher, and custom properties such as Translator or Year, when they're set. */
export function docxEdition(core?: Document | null, custom?: Document | null): Edition | undefined {
  const e: Edition = {};
  const pub = core?.getElementsByTagNameNS(DC, 'publisher')[0]?.textContent;
  if (pub) e.publisher = pub;
  for (const p of Array.from(custom?.getElementsByTagName('property') ?? [])) {
    const value = p.textContent?.trim();
    if (value) fromProperty(e, p.getAttribute('name') ?? '', value);
  }
  return tidyEdition(e);
}

/**
 * A PDF's metadata: dc:publisher and a publication date from its XMP, and custom
 * document information entries such as Publisher or Translator when the file has them.
 */
export function pdfEdition(xmp?: { get(name: string): unknown } | null, custom?: Record<string, unknown> | null): Edition | undefined {
  const str = (name: string): string | undefined => {
    const v = xmp?.get(name);
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' and ') : typeof v === 'string' ? v : undefined;
  };
  const e: Edition = { publisher: str('dc:publisher'), year: yearOf(str('prism:publicationdate') ?? str('prism:coverdate')) };
  for (const [k, raw] of Object.entries(custom ?? {})) {
    const value = typeof raw === 'string' ? raw.trim() : undefined;
    if (value) fromProperty(e, k, value);
  }
  return tidyEdition(e);
}

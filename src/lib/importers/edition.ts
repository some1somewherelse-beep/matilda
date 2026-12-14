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

/**
 * EPUB package metadata: dc:publisher, translators and editors (EPUB 2
 * opf:role or EPUB 3 refines), and the date only when it is marked as the
 * publication date (not the date a converter such as Calibre made the file).
 */
export function epubEdition(opf: Document): Edition | undefined {
  const dc = (tag: string) => Array.from(opf.getElementsByTagNameNS(DC, tag));
  const metas = Array.from(opf.getElementsByTagName('meta'));
  const roleOf = (el: Element): string => {
    const r = el.getAttributeNS(OPF, 'role') ?? el.getAttribute('opf:role') ?? el.getAttribute('role');
    if (r) return r.toLowerCase();
    const id = el.getAttribute('id');
    const refined = id ? metas.find((m) => m.getAttribute('refines') === `#${id}` && m.getAttribute('property') === 'role') : undefined;
    return refined?.textContent?.trim().toLowerCase() ?? '';
  };
  const people = [...dc('creator'), ...dc('contributor')];
  const byRole = (role: string) => names(people.filter((p) => roleOf(p) === role).map((p) => p.textContent ?? ''));

  const version = opf.documentElement.getAttribute('version') ?? '';
  const converted =
    metas.some((m) => /^calibre:/i.test(m.getAttribute('name') ?? '')) || people.some((p) => /calibre/i.test(p.textContent ?? ''));
  let year: string | undefined;
  for (const d of dc('date')) {
    const event = (d.getAttributeNS(OPF, 'event') ?? d.getAttribute('opf:event') ?? d.getAttribute('event') ?? '').toLowerCase();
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

/** Word's document properties: a publisher, and custom properties such as Translator or Year, when they're set. */
export function docxEdition(core?: Document | null, custom?: Document | null): Edition | undefined {
  const e: Edition = {};
  const pub = core?.getElementsByTagNameNS(DC, 'publisher')[0]?.textContent;
  if (pub) e.publisher = pub;
  for (const p of Array.from(custom?.getElementsByTagName('property') ?? [])) {
    const name = (p.getAttribute('name') ?? '').toLowerCase();
    const value = p.textContent?.trim();
    if (!value) continue;
    if (name === 'publisher') e.publisher = value;
    else if (name === 'translator') e.translator = value;
    else if (name === 'editor') e.editor = value;
    else if (name === 'edition') e.edition = value;
    else if (/^(year|publication ?(year|date)|published)$/.test(name)) e.year = yearOf(value);
    else if (/^(place|place of publication)$/.test(name)) e.place = value;
  }
  return tidyEdition(e);
}

/** A PDF's XMP metadata: dc:publisher and a publication date, when the file has them. */
export function pdfEdition(xmp?: { get(name: string): unknown } | null): Edition | undefined {
  if (!xmp) return undefined;
  const str = (name: string): string | undefined => {
    const v = xmp.get(name);
    return Array.isArray(v) ? v.join(' and ') : typeof v === 'string' ? v : undefined;
  };
  return tidyEdition({ publisher: str('dc:publisher'), year: yearOf(str('prism:publicationdate') ?? str('prism:coverdate')) });
}

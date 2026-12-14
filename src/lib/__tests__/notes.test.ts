import { describe, expect, it } from 'vitest';
import { DOMParser } from '@xmldom/xmldom';
import { walkHtml } from '../importers/html';
import { buildNoteIndex, byId, NOTE_MARK, noteText, placeNotes } from '../importers/notes';
import { finalize } from '../importers';
import type { Para } from '../types';
import { tokenize } from '../rsvp';
import { notesByWord, searchNotes } from '../editionNotes';

const o = { removeLineNumbers: true, removeFootnoteMarkers: true };
const XHTML = (body: string) =>
  `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>t</title></head><body>${body}</body></html>`;
const parse = (s: string, type = 'application/xhtml+xml') => new DOMParser().parseFromString(s, type) as unknown as Document;
const bodyOf = (d: Document) => d.getElementsByTagName('body')[0];
const walk = (d: Document, notes = buildNoteIndex([d])) => placeNotes(walkHtml(bodyOf(d), { ...o, notes }));
const wordAt = (p: Para, i: number) => p.text.split(/\s+/).filter(Boolean)[i];

describe('edition notes', () => {
  it('keeps EPUB 3 noterefs and footnote asides, out of the reading text', () => {
    const d = parse(
      XHTML(
        '<p>Tell me about a complicated man,<a epub:type="noteref" id="r1" href="#n1">1</a> Muse, tell me how he wandered.</p>' +
          '<aside epub:type="footnote" id="n1"><p><a href="#r1">1</a> Wilson’s “complicated” translates <i>polytropos</i>.</p></aside>' +
          '<p>Next paragraph.</p>',
      ),
    );
    const paras = walk(d);
    expect(paras.map((p) => p.text)).toEqual(['Tell me about a complicated man, Muse, tell me how he wandered.', 'Next paragraph.']);
    expect(paras[0].notes).toEqual([{ at: 5, label: '1', text: 'Wilson’s “complicated” translates polytropos.' }]);
    expect(wordAt(paras[0], 5)).toBe('man,');
    expect(paras[1].notes).toBeUndefined();
  });

  it('finds class-based EPUB 2 endnotes in another file, and drops the notes file', () => {
    const ch = parse(XHTML('<p>The wine-dark sea<a class="noteref" id="r1" href="notes.xhtml#n1"><sup>1</sup></a> lay calm.</p>'));
    const notesDoc = parse(
      XHTML(
        '<h2>Notes</h2><p class="note" id="n1"><a href="ch1.xhtml#r1">1.</a> A Homeric epithet.</p><p class="note" id="n2"><a href="ch1.xhtml#r2">2.</a> Unused.</p>',
      ),
    );
    const files = new Map<string, Document>([
      ['ch1.xhtml', ch],
      ['notes.xhtml', notesDoc],
    ]);
    const hrefOf = new Map(Array.from(files, ([k, v]) => [v, k]));
    const index = buildNoteIndex([ch, notesDoc], (from, href) => {
      const [file, frag] = href.split('#');
      const doc = file ? files.get(file) : from;
      return doc && frag && hrefOf.has(from) ? byId(doc, frag) : null;
    });
    const paras = walk(ch, index);
    expect(paras[0].text).toBe('The wine-dark sea lay calm.');
    expect(paras[0].notes).toEqual([{ at: 2, label: '1', text: 'A Homeric epithet.' }]);
    // Nothing is left of the notes file, not even its heading.
    expect(walk(notesDoc, index).map((p) => p.text)).toEqual([]);
  });

  it('drops the full stop after a linked note number (Calibre and Kindle style)', () => {
    const d = parse(
      XHTML(
        '<p id="n1"><a href="ch1.html#r1">1</a>. A comprehensive account of world myth, never finished.</p><p id="n2"><a href="ch1.html#r2">[2]</a>: Unused.</p><p id="n3">3. Plain, with no link.</p>',
      ),
    );
    expect(noteText(byId(d, 'n1')!, '1')).toBe('A comprehensive account of world myth, never finished.');
    expect(noteText(byId(d, 'n2')!, '2')).toBe('Unused.');
    expect(noteText(byId(d, 'n3')!, '3')).toBe('Plain, with no link.');
  });

  it('reads Gutenberg [1] footnotes and drops the FOOTNOTES block', () => {
    const d = parse(
      XHTML(
        '<p>Emma Woodhouse, handsome,<a id="FNanchor_1_1" href="#Footnote_1_1" class="fnanchor">[1]</a> clever, and rich.</p>' +
          '<p>She was the youngest<a id="FNanchor_2_2" href="#Footnote_2_2" class="fnanchor">[2]</a> of two daughters.</p>' +
          '<div class="footnotes"><h3>FOOTNOTES:</h3>' +
          '<div class="footnote"><p><a id="Footnote_1_1" href="#FNanchor_1_1"><span class="label">[1]</span></a> Handsome was then said of women too.</p></div>' +
          '<div class="footnote"><p><a id="Footnote_2_2" href="#FNanchor_2_2"><span class="label">[2]</span></a> First line.</p><p>Second line.</p></div>' +
          '</div>',
      ),
    );
    const paras = walk(d);
    expect(paras.map((p) => p.text)).toEqual(['Emma Woodhouse, handsome, clever, and rich.', 'She was the youngest of two daughters.']);
    expect(paras[0].notes).toEqual([{ at: 2, label: '1', text: 'Handsome was then said of women too.' }]);
    expect(paras[1].notes).toEqual([{ at: 3, label: '2', text: 'First line.\nSecond line.' }]);
  });

  it('reads Word footnotes as mammoth writes them', () => {
    const d = parse(
      '<html><body><p>The report<sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup> was late.</p>' +
        '<ol><li id="footnote-1"><p> Filed in March. <a href="#footnote-ref-1">↑</a></p></li></ol></body></html>',
      'text/html',
    );
    const paras = walk(d);
    expect(paras.map((p) => p.text)).toEqual(['The report was late.']);
    expect(paras[0].notes).toEqual([{ at: 1, label: '1', text: 'Filed in March.' }]);
  });

  it('leaves ordinary links alone: index entries, contents, back-links', () => {
    const d = parse(
      XHTML(
        '<p id="page_403">A page of the poem.</p>' +
          '<p>Achilles, <a href="#page_403">403</a>; see also <a href="#ch2">2</a>.</p>' +
          '<h2 id="ch2">Chapter 2</h2><p>More text.</p>',
      ),
    );
    const paras = walk(d);
    expect(paras.some((p) => p.notes)).toBe(false);
    expect(paras.map((p) => p.text)).toContain('Achilles, 403; see also 2.');
  });

  it('keeps notes through verse merging and line-number clean-up', () => {
    const lines = ['Sing to me of the man', 'and of the sea', 'that took him far', 'from home and wife'];
    const paras: Para[] = lines.map((text) => ({ text }));
    paras[1] = { text: `and of the sea${NOTE_MARK}`, notes: [{ at: -1, label: '*', text: 'The sea.' }] };
    paras[3] = { text: `from home${NOTE_MARK} and wife`, notes: [{ at: -1, label: '2', text: 'Ithaca.' }] };
    const book = finalize({ title: 'Poem', chapters: [{ title: 'One', paras }] }, 'epub', o);
    const p = book.chapters[0].paras[0];
    expect(p.text).toBe(lines.join('\n'));
    expect(p.notes?.map((n) => [n.label, wordAt(p, n.at)])).toEqual([
      ['*', 'sea'],
      ['2', 'home'],
    ]);
  });

  it('places notes on headings straight away, so chapter titles stay clean', () => {
    const d = parse(
      XHTML('<h2>Chapter One<a epub:type="noteref" href="#n1">*</a></h2><p>Text.</p><aside epub:type="footnote" id="n1">Written in 1815.</aside>'),
    );
    const paras = walkHtml(bodyOf(d), o);
    expect(paras[0]).toMatchObject({ text: 'Chapter One', heading: true, notes: [{ at: 1, label: '*', text: 'Written in 1815.' }] });
  });
});

describe('notes in the reader', () => {
  const tk = tokenize([
    {
      title: 'One',
      paras: [
        { text: 'Tell me about a complicated man.', notes: [{ at: 5, label: '1', text: 'The Greek word is polytropos, “of many turns”.' }] },
        {
          text: 'Athena went to Ithaca.',
          notes: [
            { at: 0, label: '2', text: 'Goddess of wisdom.' },
            { at: 3, label: '3', text: 'An island of many turns.' },
          ],
        },
      ],
    },
  ]);
  it('carries notes onto the tokenised paragraphs', () => {
    expect(tk.paras[1].notes?.length).toBe(2);
    expect(notesByWord(tk.paras[1].notes)).toEqual(
      new Map([
        [0, [0]],
        [3, [1]],
      ]),
    );
  });
  it('searches the notes and points at the word that carries each one', () => {
    const hits = searchNotes(tk, 'many turns');
    expect(hits.map((h) => [h.label, tk.tokens[h.index].text])).toEqual([
      ['1', 'man.'],
      ['3', 'Ithaca.'],
    ]);
    expect(hits[0].hit).toBe('many turns');
    expect(searchNotes(tk, 'xy')).toEqual([]);
  });
});

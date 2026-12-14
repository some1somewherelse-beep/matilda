import { describe, expect, it } from 'vitest';
import { DOMParser } from '@xmldom/xmldom';
import { docxEdition, epubAuthor, epubEdition, pdfEdition, tidyEdition, yearOf } from '../importers/edition';
import { citeAs, worksCited } from '../export';
import type { Quote } from '../types';

const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml') as unknown as Document;

const epub2 = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>The Odyssey</dc:title>
    <dc:creator opf:role="trl">Emily Wilson</dc:creator>
    <dc:creator opf:role="aut">Homer</dc:creator>
    <dc:publisher>W. W. Norton</dc:publisher>
    <dc:date opf:event="modification">2024-03-02</dc:date>
    <dc:date opf:event="publication">2018-11-06</dc:date>
  </metadata>
</package>`;

const epub3 = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Pride and Prejudice</dc:title>
    <dc:creator id="c1">Jane Austen</dc:creator>
    <dc:contributor id="c2">Vivien Jones</dc:contributor>
    <meta refines="#c2" property="role" scheme="marc:relators">edt</meta>
    <dc:contributor id="c3">Tony Tanner</dc:contributor>
    <meta refines="#c3" property="role" scheme="marc:relators">aui</meta>
    <dc:publisher>Penguin Classics</dc:publisher>
    <dc:date>2003-01-30</dc:date>
  </metadata>
</package>`;

// A Calibre conversion: its dc:date is when the file was made, not when the book came out.
const calibre = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>The Odyssey by Emily Wilson</dc:title>
    <dc:contributor opf:role="bkp">calibre (8.5.0) [https://calibre-ebook.com]</dc:contributor>
    <dc:date>2026-02-09T01:35:03+00:00</dc:date>
    <meta name="calibre:timestamp" content="2026-10-27T13:32:16.479303+00:00"/>
    <dc:creator opf:role="aut">Unknown</dc:creator>
  </metadata>
</package>`;

describe('edition details from files', () => {
  it('reads years only when they are plausible', () => {
    expect(yearOf('2018-11-06')).toBe('2018');
    expect(yearOf('2018')).toBe('2018');
    expect(yearOf('D:20180101120000')).toBe('2018');
    expect(yearOf('0101-01-01T00:00:00+00:00')).toBeUndefined();
    expect(yearOf('Spring')).toBeUndefined();
    expect(yearOf(undefined)).toBeUndefined();
  });
  it('drops empty fields', () => {
    expect(tidyEdition({ publisher: '  Penguin  ', year: ' ', editor: '' })).toEqual({ publisher: 'Penguin' });
    expect(tidyEdition({ translator: '' })).toBeUndefined();
  });
  it('reads EPUB 2 roles and only the publication date', () => {
    const opf = xml(epub2);
    expect(epubEdition(opf)).toEqual({ translator: 'Emily Wilson', publisher: 'W. W. Norton', year: '2018' });
    // The translator listed first is not taken for the author.
    expect(epubAuthor(opf)).toBe('Homer');
  });
  it('reads EPUB 3 refines and dc:date', () => {
    const opf = xml(epub3);
    expect(epubEdition(opf)).toEqual({ editor: 'Vivien Jones', publisher: 'Penguin Classics', year: '2003' });
    expect(epubAuthor(opf)).toBe('Jane Austen');
  });
  it('ignores a converter’s date and invents nothing', () => {
    expect(epubEdition(xml(calibre))).toBeUndefined();
    // An EPUB 2 date without an event could be anything.
    expect(epubEdition(xml(epub2.replace(/<dc:date opf:event="publication">[^<]*<\/dc:date>/, '<dc:date>2018</dc:date>')))?.year).toBeUndefined();
  });
  it('reads Word document properties', () => {
    const core = xml(
      `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"><dc:title>Memo</dc:title><dcterms:created>2024-01-01T00:00:00Z</dcterms:created></cp:coreProperties>`,
    );
    const custom = xml(
      `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><property name="Publisher"><vt:lpwstr>Faber</vt:lpwstr></property><property name="Translator"><vt:lpwstr>Anthea Bell</vt:lpwstr></property><property name="Year"><vt:lpwstr>2009</vt:lpwstr></property><property name="Client"><vt:lpwstr>Acme</vt:lpwstr></property></Properties>`,
    );
    expect(docxEdition(core, custom)).toEqual({ publisher: 'Faber', translator: 'Anthea Bell', year: '2009' });
    // The date the file was created is not a publication date.
    expect(docxEdition(core, null)).toBeUndefined();
  });
  it('reads PDF XMP and custom information', () => {
    const xmp = new Map<string, unknown>([
      ['dc:publisher', ['Oxford University Press']],
      ['prism:publicationdate', '2008-05-01'],
    ]);
    expect(pdfEdition(xmp, { Translator: 'Robert Fagles' })).toEqual({ publisher: 'Oxford University Press', year: '2008', translator: 'Robert Fagles' });
    expect(pdfEdition(null, null)).toBeUndefined();
    expect(pdfEdition(new Map(), { Company: 'Acme' })).toBeUndefined();
  });
});

describe('works cited from edition details', () => {
  const q = {
    id: '1',
    bookId: 'b',
    bookTitle: 'Pride and Prejudice',
    author: 'Jane Austen',
    chapterTitle: 'Chapter I',
    text: 'A truth.',
    createdAt: 0,
    page: '5',
  } as Quote;
  const books = [
    { id: 'b', title: 'Pride and Prejudice', author: 'Jane Austen', edition: { editor: 'Vivien Jones', publisher: 'Penguin', place: 'London', year: '2003' } },
  ];
  it('puts the year in Harvard in-text references only when known', () => {
    expect(citeAs(q, 'harvard', books[0].edition)).toBe('“A truth.” (Austen, 2003, p. 5)');
    expect(citeAs(q, 'harvard')).toBe('“A truth.” (Austen, p. 5)');
  });
  it('lists each book once in each style', () => {
    expect(worksCited(books, 'mla')).toBe('Works Cited\n\nAusten, Jane. Pride and Prejudice. Edited by Vivien Jones, Penguin, 2003.');
    expect(worksCited(books, 'harvard')).toBe('Reference list\n\nAusten, J. (2003) Pride and Prejudice. Edited by Vivien Jones. London: Penguin.');
    expect(worksCited(books, 'chicago')).toBe('Bibliography\n\nAusten, Jane. Pride and Prejudice. Edited by Vivien Jones. London: Penguin, 2003.');
    // Missing details stay missing.
    expect(worksCited([{ title: 'Notes' }], 'harvard')).toBe('Reference list\n\nNotes.');
  });
});

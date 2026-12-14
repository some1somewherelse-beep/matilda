import { useState } from 'react';
import type { BookMeta, Edition, Quote } from '../lib/types';
import { CITE_STYLES, referenceParts, refsForQuotes, worksCited, worksCitedHeading, type CiteStyle } from '../lib/export';
import { tidyEdition } from '../lib/importers/edition';

/** The citation style chosen in the notebook. */
export const savedCiteStyle = (): CiteStyle => (localStorage.getItem('matilda:citeStyle') as CiteStyle) || 'full';

const FIELDS: [keyof Edition, string][] = [
  ['translator', 'Translator'],
  ['editor', 'Editor'],
  ['publisher', 'Publisher'],
  ['place', 'Place of publication'],
  ['year', 'Year'],
  ['edition', 'Edition, if not the first'],
];

/**
 * The folded "Edition details" part of the book's edit form, with a live preview
 * of the book's entry in the reader's citation style. Empty fields are left out of references.
 */
export function EditionFields({ title, author, value, onChange }: { title: string; author: string; value: Edition; onChange: (e: Edition) => void }) {
  const style = savedCiteStyle();
  // Unfolded when the book already has details; after that the reader decides (clearing every field doesn't fold it away).
  const [startOpen] = useState(() => !!tidyEdition(value));
  const [before, t, after] = referenceParts({ title: title.trim() || 'Untitled', author: author.trim() || undefined, edition: tidyEdition(value) }, style);
  const styleName = style === 'full' ? 'MLA' : (CITE_STYLES.find(([id]) => id === style)?.[1] ?? '').replace(' footnote', '');
  return (
    <details className="edition" open={startOpen}>
      <summary>Edition details (for references)</summary>
      <p className="edition__hint">
        From the book’s title page or copyright page. Leave a field empty if you don’t know it: Matilda leaves it out rather than guess.
      </p>
      <div className="edition__fields">
        {FIELDS.map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              className="field"
              value={value[key] ?? ''}
              inputMode={key === 'year' ? 'numeric' : undefined}
              onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="edition__preview" aria-live="polite">
        <p className="edition__label">
          {worksCitedHeading(style)} entry ({styleName})
        </p>
        <p className="edition__entry">
          {before}
          <em>{t}</em>
          {after}
        </p>
      </div>
    </details>
  );
}

/** "Copy works cited": a reference list for the books whose quotes are shown, in the chosen style. */
export function CopyWorksCited({
  quotes,
  books,
  style,
}: {
  quotes: Quote[];
  books: Pick<BookMeta, 'id' | 'title' | 'author' | 'edition'>[];
  style: CiteStyle;
}) {
  const [copied, setCopied] = useState(false);
  if (!quotes.length) return null;
  return (
    <button
      className="link"
      onClick={async () => {
        await navigator.clipboard.writeText(worksCited(refsForQuotes(quotes, books), style));
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? 'Copied' : 'Copy works cited'}
    </button>
  );
}

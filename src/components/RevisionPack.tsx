import { useState } from 'react';
import { download } from '../lib/export';

const fileBase = (t: string) => t.replace(/[^\w ]+/g, '').trim() || 'Book';

/** "Download revision pack: Word, Markdown": everything saved for the book in one document, with no AI calls. */
export function RevisionPack({
  book,
  className = 'toc__recap',
}: {
  book: { id: string; title: string; author?: string; chapters: { title: string }[] };
  className?: string;
}) {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const make = async (kind: 'docx' | 'md') => {
    setBusy(true);
    setMsg('');
    try {
      const { loadPackData, revisionPack, packDocx, packMarkdown } = await import('../lib/revision');
      const data = await loadPackData(book);
      const sections = revisionPack(data);
      if (!sections.length) return setMsg('Nothing saved for this book yet. Summaries, quotes, tracker notes and study notes gather here as you make them.');
      const name = `${fileBase(book.title)} revision pack.${kind}`;
      if (kind === 'md') download(new Blob([packMarkdown(data, sections)], { type: 'text/markdown' }), name);
      else download(await packDocx(data, sections), name);
      setMsg(`Downloaded: ${sections.map((s) => s.heading.toLowerCase()).join(', ')}.`);
    } catch (e) {
      setMsg(`The revision pack couldn’t be made: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <p className={`pack ${className}`}>
      Download revision pack:{' '}
      <button className="link" disabled={busy} onClick={() => void make('docx')}>
        Word
      </button>{' '}
      <button className="link" disabled={busy} onClick={() => void make('md')}>
        Markdown
      </button>
      {msg && (
        <span className="pack__msg muted" role="status">
          {' '}
          {msg}
        </span>
      )}
    </p>
  );
}

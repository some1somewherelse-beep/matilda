import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Settings, StoredBook } from '../lib/types';
import { chapterText, formatDuration, spanMs, weightPrefix, type Tokenized } from '../lib/rsvp';
import { aiKeys, hasAi } from '../lib/settings';
import { briefSections } from '../lib/retrieve';
import { briefText, checkBrief, whereOf, type BriefPoint, type Briefing } from '../lib/brief';
import { getAi, getSummary } from '../lib/storage';
import { openAiSettings } from '../lib/openAi';
import { useAi } from '../hooks/useAi';
import { useAiWork } from '../hooks/useAiWork';
import { useDialog } from '../hooks/useDialog';
import { useBackLayer } from '../hooks/useBackLayer';
import { keptLocal } from './AskPanel';

/**
 * "Brief me": the bottom line, key points, decisions and actions, risks, and the sections worth reading,
 * written by AI from the whole document (or its outline, for smaller models), with every quotation checked.
 */
export function BriefPanel({
  book,
  tk,
  settings,
  onClose,
  onSection,
  onQuote,
}: {
  book: StoredBook;
  tk: Tokenized;
  settings: Settings;
  onClose: () => void;
  /** Open the document at the start of a chapter. */
  onSection: (chapter: number) => void;
  /** Open the document at a word. */
  onQuote: (index: number) => void;
}) {
  const work = useAiWork(settings.aiProvider);
  const card = useRef<HTMLDivElement>(null);
  useDialog(card);
  useBackLayer('brief', onClose);
  const [copied, setCopied] = useState('');
  const usable = hasAi(settings) && !keptLocal(book, settings);
  const titles = useMemo(() => book.chapters.map((c) => c.title), [book]);

  const ai = useAi<Briefing>('brief', book.id, 'book', async (signal) => {
    const summaries = await Promise.all(book.chapters.map((_, i) => getSummary(book.id, i)));
    const { outline, sections } = briefSections(
      book.chapters.map((c) => ({ title: c.title, text: chapterText(c) })),
      summaries,
      settings.aiProvider,
    );
    const { briefDocument } = await import('../lib/ai');
    const raw = await briefDocument(aiKeys(settings), book, sections, outline, signal);
    return checkBrief(raw, tk, outline);
  });

  // Write the briefing straight away unless one is already saved for this document.
  const { start } = ai;
  useEffect(() => {
    if (!usable) return;
    let live = true;
    void getAi<Briefing>('brief', book.id, 'book').then((v) => {
      if (live && v === undefined) void start();
    });
    return () => {
      live = false;
    };
  }, [usable, book.id, start]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Reading time for a section at the reader's speed, with the same pauses as the reader.
  const prefix = useMemo(() => weightPrefix(tk.tokens, settings.pauseStrength), [tk, settings.pauseStrength]);
  const timeOf = (c: number) => formatDuration(spanMs(prefix, tk.chapterStart[c], tk.chapterStart[c + 1] ?? tk.tokens.length, settings.wpm));

  const b = ai.data;
  const copy = async () => {
    if (!b) return;
    try {
      await navigator.clipboard.writeText(briefText(b, book, titles, timeOf));
      setCopied('Copied the briefing as text.');
    } catch {
      setCopied('Couldn’t copy. Your browser may not allow it here.');
    }
  };

  const point = (p: BriefPoint) => (
    <>
      <p>{p.text}</p>
      {p.quote && (
        <>
          <blockquote>“{p.quote}”</blockquote>
          <p className="ask__where">
            {whereOf(p, titles)}{' '}
            <button
              className="link"
              onClick={() => {
                onQuote(p.index!);
                onClose();
              }}
            >
              Go there
            </button>
          </p>
        </>
      )}
    </>
  );

  // On the body, so a sliding drawer or the book spread can't clip or offset it.
  return createPortal(
    <div className="modal" onClick={onClose}>
      <div
        ref={card}
        className="modal__card modal__card--wide brief"
        role="dialog"
        aria-modal="true"
        aria-labelledby="brief-title"
        onClick={(e) => e.stopPropagation()}
      >
        <p className="pause-card__kicker">Briefing</p>
        <h2 id="brief-title">{book.title}</h2>
        {!hasAi(settings) ? (
          <>
            <p>A briefing is written by AI from the document. Add a free Gemini key, or choose another AI, in Settings to use this.</p>
            <button
              className="btn btn--primary"
              onClick={() => {
                onClose();
                openAiSettings();
              }}
            >
              Open Settings
            </button>
          </>
        ) : !usable ? (
          <p>
            This document is kept on this device only, so it isn’t sent to Gemini or Claude. Choose the model on this device or Ollama in Settings for a
            briefing.
          </p>
        ) : ai.busy ? (
          <p className="muted" role="status">
            {work ?? 'Reading the document and writing the briefing…'}
          </p>
        ) : ai.error ? (
          <>
            <p className="error" role="alert">
              {ai.error}
            </p>
            <button className="btn" onClick={() => void ai.start()}>
              Try again
            </button>
          </>
        ) : b ? (
          <div className="brief__body" aria-live="polite">
            {b.outline && <p className="brief__basis">Based on section openings and summaries.</p>}
            <section>
              <h3>Bottom line</h3>
              <p className="brief__bottom">{b.bottomLine}</p>
            </section>
            {b.points.length > 0 && (
              <section>
                <h3>Key points</h3>
                <ol className="brief__list">
                  {b.points.map((p, i) => (
                    <li key={i}>{point(p)}</li>
                  ))}
                </ol>
              </section>
            )}
            {b.actions.length > 0 && (
              <section>
                <h3>Decisions and actions</h3>
                <ul className="brief__list">
                  {b.actions.map((a, i) => (
                    <li key={i}>
                      <p>{a.what}</p>
                      {(a.who || a.when) && (
                        <p className="ask__where">
                          {a.who && <>Who: {a.who}</>}
                          {a.who && a.when && ' · '}
                          {a.when && <>When: {a.when}</>}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {b.risks.length > 0 && (
              <section>
                <h3>Risks and caveats</h3>
                <ul className="brief__list">
                  {b.risks.map((p, i) => (
                    <li key={i}>{point(p)}</li>
                  ))}
                </ul>
              </section>
            )}
            {b.read.length > 0 && (
              <section>
                <h3>Read these sections</h3>
                <ul className="brief__list brief__read">
                  {b.read.map((r) => (
                    <li key={r.chapter}>
                      <p>
                        <button
                          className="link"
                          onClick={() => {
                            onSection(r.chapter);
                            onClose();
                          }}
                        >
                          {titles[r.chapter]}
                        </button>{' '}
                        <span className="muted">({timeOf(r.chapter)})</span>
                      </p>
                      {r.why && <p className="ask__where">{r.why}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <p className="muted brief__note">
              {b.outline
                ? 'Written by AI from each section’s title and summary or opening words, not the full text.'
                : 'Written by AI from the whole document.'}{' '}
              Quotations are checked against it word for word.
              {b.dropped > 0 &&
                ` ${b.dropped === 1 ? '1 quotation' : `${b.dropped} quotations`} couldn’t be found in the document, so ${b.dropped === 1 ? 'it’s' : 'they’re'} left out.`}
            </p>
            <div className="row brief__actions">
              <button className="btn" onClick={() => void copy()}>
                Copy as text
              </button>
              <button className="btn" onClick={() => void ai.start()}>
                Write it again
              </button>
            </div>
            {copied && (
              <p className="muted brief__note" role="status">
                {copied}
              </p>
            )}
          </div>
        ) : null}
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>,
    document.body,
  );
}

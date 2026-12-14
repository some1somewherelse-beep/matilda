import { useEffect, useRef, useState } from 'react';
import type { Quote, Settings } from '../lib/types';
import { themeById } from '../lib/themes';
import { fontById } from '../lib/fonts';
import { cardAlt, drawCard, fontReady } from '../lib/card';
import { useDialog } from '../hooks/useDialog';
import { Icon } from './Icon';

/** The light and dark pages a card can be drawn on: the reader's own themes, or a near match. */
function pages(s: Settings) {
  const main = themeById(s.theme);
  const alt = s.darkTheme ? themeById(s.darkTheme) : undefined;
  return {
    light: main.dark ? themeById('ivory') : main,
    dark: main.dark ? main : alt?.dark ? alt : themeById('navy'),
    darkNow: alt && matchMedia('(prefers-color-scheme: dark)').matches ? alt.dark : main.dark,
  };
}

const fileName = (q: Quote) =>
  `${
    q.bookTitle
      .replace(/[^\p{L}\p{N} ]+/gu, '')
      .trim()
      .slice(0, 40) || 'Matilda'
  } quote.png`;

/** "Share as image": a quote card to preview, then share, save or copy. */
export function ShareCard({ quote, settings, onClose }: { quote: Quote; settings: Settings; onClose: () => void }) {
  const p = pages(settings);
  const [dark, setDark] = useState(p.darkNow);
  const [png, setPng] = useState<{ blob: Blob; url: string } | null>(null);
  const [status, setStatus] = useState('');
  const card = useRef<HTMLDivElement>(null);
  useDialog(card, true);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    let gone = false;
    let url = '';
    void (async () => {
      const stack = fontById(settings.font).stack;
      await fontReady(stack);
      if (gone) return;
      const canvas = document.createElement('canvas');
      drawCard(canvas, quote, dark ? p.dark : p.light, stack);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
      if (gone || !blob) return;
      url = URL.createObjectURL(blob);
      setPng({ blob, url });
    })();
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
    // Redraw when the page colour changes; the quote and fonts are fixed while the card is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dark]);

  const file = png ? new File([png.blob], fileName(quote), { type: 'image/png' }) : null;
  const canShare = !!file && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
  const canCopy = typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function';
  const say = (s: string) => {
    setStatus(s);
    window.setTimeout(() => setStatus((now) => (now === s ? '' : now)), 2500);
  };

  return (
    <div className="modal" onClick={onClose}>
      <div className="modal__card share" ref={card} role="dialog" aria-modal="true" aria-labelledby="share-title" onClick={(e) => e.stopPropagation()}>
        <div className="share__head">
          <h2 id="share-title">Share as image</h2>
          <button className="btn btn--ghost btn--sm share__close" onClick={onClose} aria-label="Close">
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="share__preview" aria-busy={!png}>
          {png ? <img src={png.url} alt={cardAlt(quote)} width={1080} height={1350} /> : <span className="muted">Drawing the card…</span>}
        </div>
        <div className="seg share__pages" role="group" aria-label="Page colour">
          <button type="button" className={!dark ? 'is-on' : ''} aria-pressed={!dark} onClick={() => setDark(false)}>
            Light page
          </button>
          <button type="button" className={dark ? 'is-on' : ''} aria-pressed={dark} onClick={() => setDark(true)}>
            Dark page
          </button>
        </div>
        <div className="share__actions">
          {canShare && (
            <button
              className="btn btn--primary"
              onClick={() =>
                file &&
                navigator.share({ files: [file], title: quote.bookTitle }).catch((e: Error) => {
                  if (e.name !== 'AbortError') say('Couldn’t share the image. Try saving it instead.');
                })
              }
            >
              <Icon name="share" size={18} /> Share
            </button>
          )}
          <button
            className={`btn ${canShare ? '' : 'btn--primary'}`}
            disabled={!png}
            onClick={() => {
              if (!png) return;
              const a = document.createElement('a');
              a.href = png.url;
              a.download = fileName(quote);
              a.click();
              say('Image saved');
            }}
          >
            <Icon name="download" size={18} /> Save image
          </button>
          {canCopy && (
            <button
              className="btn"
              disabled={!png}
              onClick={async () => {
                if (!png) return;
                try {
                  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png.blob })]);
                  say('Image copied');
                } catch {
                  say('Couldn’t copy the image. Try saving it instead.');
                }
              }}
            >
              <Icon name="copy" size={18} /> Copy image
            </button>
          )}
        </div>
        <p className="muted small share__status" role="status">
          {status}
        </p>
      </div>
    </div>
  );
}

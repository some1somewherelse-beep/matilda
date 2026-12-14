import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { splitAtPivot, type Tokenized } from '../lib/rsvp';
import { notesByWord } from '../lib/editionNotes';
import { NoteCard, NoteMarker } from './EditionNotes';

interface Props {
  book: Tokenized;
  index: number;
  end: number;
  pivot: boolean;
  guides: boolean;
}

/** The word (or chunk) on the page, with its pivot letter held at a fixed point. */
export const Stage = memo(function Stage({ book, index, end, pivot, guides }: Props) {
  const words = book.tokens.slice(index, end).map((t) => t.text);
  const text = words.join(' ');
  // For chunks, pivot on the longest word so the eye lands mid-phrase.
  let left = '';
  let mid = '';
  let right = '';
  if (words.length <= 1) {
    [left, mid, right] = splitAtPivot(text);
  } else {
    const longest = words.reduce((a, w, i) => (w.length > words[a].length ? i : a), 0);
    const [l, m, r] = splitAtPivot(words[longest]);
    left = (longest > 0 ? words.slice(0, longest).join(' ') + ' ' : '') + l;
    mid = m;
    right = r + (longest < words.length - 1 ? ' ' + words.slice(longest + 1).join(' ') : '');
  }
  const size = text.length > 22 ? 'is-long' : text.length > 14 ? 'is-mid' : '';
  // Shrink a word that would run off the page (long words, capitals, large text, narrow phones).
  const wordRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => fitWord(wordRef.current), [text, size]);
  useEffect(() => {
    const el = wordRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let w = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== w) fitWord(el);
      w = el.clientWidth;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className={`stage ${guides ? 'stage--guides' : ''}`} aria-live="off">
      {guides && <span className="stage__tick stage__tick--top" aria-hidden="true" />}
      <div className={`stage__word ${size}`} ref={wordRef} role="text" aria-label={left + mid + right}>
        <span className="stage__left" aria-hidden="true">{left}</span>
        <span className={pivot ? 'stage__pivot' : 'stage__mid'} aria-hidden="true">{mid}</span>
        <span className="stage__right" aria-hidden="true">{right}</span>
      </div>
      {guides && <span className="stage__tick stage__tick--bottom" aria-hidden="true" />}
    </div>
  );
});

/** Scale the word down until both halves fit beside the fixed pivot. */
function fitWord(el: HTMLElement | null) {
  if (!el) return;
  el.style.fontSize = '';
  const [left, , right] = Array.from(el.children) as HTMLElement[];
  if (!left || !right) return;
  const fit = Math.min(1, left.clientWidth / Math.max(1, left.scrollWidth), right.clientWidth / Math.max(1, right.scrollWidth));
  if (fit < 1) el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * Math.max(0.3, fit * 0.96)}px`;
}

/** The surrounding paragraph, shown faintly while reading and fully when paused. */
export function PageView({
  book,
  index,
  end,
  onPick,
  notes,
}: {
  book: Tokenized;
  index: number;
  /** End of the word group on the stage, so the whole group is marked. */
  end?: number;
  onPick: (i: number) => void;
  /** Show the edition's note markers (on the paused page, not while reading). */
  notes?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // The note open below its paragraph: global paragraph and the note's place in its list.
  const [openNote, setOpenNote] = useState<{ para: number; k: number } | null>(null);
  // Keep the current word in view, even inside a very long verse passage.
  useLayoutEffect(() => {
    const centre = () => {
      const here = ref.current?.querySelector('.is-here');
      const box = ref.current?.closest('.sheet__paused');
      if (here && box) {
        const h = here as HTMLElement;
        box.scrollTop = h.offsetTop - box.clientHeight / 2;
      }
    };
    centre();
    // Turning the phone (or resizing the window) changes the box: find the word again.
    const box = ref.current?.closest('.sheet__paused');
    if (!box || typeof ResizeObserver === 'undefined') return;
    let size = `${box.clientWidth}x${box.clientHeight}`;
    const ro = new ResizeObserver(() => {
      const now = `${box.clientWidth}x${box.clientHeight}`;
      // An open note grows the box: leave the reader where the note is.
      if (now !== size && !box.querySelector('.note-card')) centre();
      size = now;
    });
    ro.observe(box);
    return () => ro.disconnect();
  }, [index]);
  const p = book.tokens[index]?.para ?? 0;
  const ch = book.paras[p]?.chapter;
  // Neighbouring paragraphs, but never from another chapter.
  const from = p > 0 && book.paras[p - 1].chapter === ch ? p - 1 : p;
  let to = p;
  // Show the next paragraph, and past any headings so the text itself shows.
  while (to + 1 < book.paras.length && book.paras[to + 1].chapter === ch && (to === p || book.paras[to].heading) && to - p < 3) to++;
  const out = [];
  for (let k = from; k <= to; k++) {
    const para = book.paras[k];
    let start = book.paraStart[k];
    let stop = k + 1 < book.paraStart.length ? book.paraStart[k + 1] : book.tokens.length;
    // Long passages (a whole book of verse can be one block): show a window.
    const WINDOW = 160;
    if (k === p && stop - start > WINDOW * 2) {
      start = Math.max(start, index - WINDOW);
      while (start > book.paraStart[k] && !book.tokens[start - 1].lineEnd && book.tokens[start - 1].stop < 2) start--;
      stop = Math.min(stop, index + WINDOW);
    } else if (k !== p && stop - start > WINDOW) {
      if (k < p) start = stop - Math.min(stop - start, 40);
      else stop = start + 40;
    }
    const words: React.ReactNode[] = [];
    let line: React.ReactNode[] = [];
    const marks = notes ? notesByWord(para.notes) : undefined;
    for (let i = start; i < stop; i++) {
      const t = book.tokens[i];
      const mine = marks?.get(i - book.paraStart[k]);
      line.push(
        <span
          key={i}
          data-i={i}
          className={`pv__w ${i === index ? 'is-here' : i > index && i < (end ?? 0) ? 'is-here-too' : ''}`}
          aria-current={i === index ? 'true' : undefined}
          onClick={() => !window.getSelection()?.toString() && onPick(i)}
        >
          {t.text}
        </span>,
        ...(mine ?? []).map((n) => (
          <NoteMarker
            key={`n${i}-${n}`}
            id={`${k}-${n}`}
            note={para.notes![n]}
            open={openNote?.para === k && openNote.k === n}
            onToggle={() => setOpenNote((o) => (o?.para === k && o.k === n ? null : { para: k, k: n }))}
          />
        )),
        ' ',
      );
      // Verse lines are blocks with a hanging indent, so a wrapped line
      // on a narrow screen doesn't look like a new line of the poem.
      if (t.lineEnd || i === stop - 1) {
        if (para.verse)
          words.push(
            <span key={`l${i}`} className="pv__line">
              {line}
            </span>,
          );
        else words.push(...line, t.lineEnd ? <br key={`b${i}`} /> : null);
        line = [];
      }
    }
    out.push(
      <p key={k} className={`pv__p ${para.verse ? 'is-verse' : ''} ${para.heading ? 'is-heading' : ''} ${k === p ? 'is-current' : ''}`}>
        {words}
      </p>,
    );
    const open = notes && openNote?.para === k ? para.notes?.[openNote.k] : undefined;
    if (open)
      out.push(
        <NoteCard
          key={`note${k}`}
          note={open}
          onClose={() => {
            const id = `${k}-${openNote!.k}`;
            setOpenNote(null);
            requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-note="${id}"]`)?.focus({ preventScroll: true }));
          }}
        />,
      );
  }
  return (
    <div className="pv" ref={ref}>
      {out}
    </div>
  );
}

/** One faint line of context under the word: the current sentence. */
export function ContextLine({ book, index }: { book: Tokenized; index: number }) {
  const t = book.tokens;
  let a = index;
  while (a > 0 && !t[a].sentenceStart && index - a < 14) a--;
  let b = index;
  while (b < t.length - 1 && t[b].stop < 2 && b - index < 14) b++;
  return (
    <p className="context" aria-hidden="true">
      {t.slice(a, b + 1).map((w, i) => (
        <span key={a + i} className={a + i === index ? 'is-here' : ''}>
          {w.text}{' '}
        </span>
      ))}
    </p>
  );
}

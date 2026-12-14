import { useId, useMemo, useState } from 'react';
import { castList, openingWords, type Speakers } from '../lib/drama';
import type { Tokenized } from '../lib/rsvp';
import type { PlayState } from '../hooks/usePlay';

/** “Read as a play” on a book’s page. Shown for plays, and for books where speaker names could be found. */
export function PlaySwitch({ play }: { play: PlayState }) {
  const hint = useId();
  if (!play.possible && play.choice === undefined) return null;
  const on = !!play.speakers;
  return (
    <div className="playswitch">
      <label className="toggle">
        <span>Read as a play</span>
        <input type="checkbox" role="switch" checked={on} aria-describedby={hint} onChange={(e) => play.setChoice(e.target.checked)} />
        <span className="toggle__ui" aria-hidden="true" />
      </label>
      <small className="hint" id={hint}>
        {play.detected
          ? 'This looks like a play: the reader shows who is speaking, and speaker names pass in a moment.'
          : 'Show who is speaking above the word, and let speaker names pass in a moment.'}
      </small>
    </div>
  );
}

/** The current speaker, in small capitals, above the word. Keeps its height when no one is speaking, so the word never jumps. */
export function SpeakerLine({ speakers, index }: { speakers: Speakers; index: number }) {
  const id = speakers.who[index] ?? -1;
  return (
    <p className={`speaker ${speakers.label[index] ? 'is-new' : ''}`}>
      {id >= 0 && (
        <>
          <span className="sr-only">Speaking: </span>
          {speakers.names[id]}
        </>
      )}
    </p>
  );
}

/** The context line for a play: the speaker, then the sentence without the speaker label. */
export function PlayContextLine({ book, index, speakers }: { book: Tokenized; index: number; speakers: Speakers }) {
  const t = book.tokens;
  // At a label, the context is the first sentence of the speech that follows.
  let here = index;
  while (speakers.label[here] && here < t.length - 1) here++;
  let a = here;
  while (a > 0 && !t[a].sentenceStart && here - a < 14 && !speakers.label[a - 1]) a--;
  let b = here;
  while (b < t.length - 1 && t[b].stop < 2 && b - here < 14 && !speakers.label[b + 1]) b++;
  const id = speakers.who[here] ?? -1;
  return (
    <p className="context" aria-hidden="true">
      {id >= 0 && <span className="context__who">{speakers.names[id]} </span>}
      {t.slice(a, b + 1).map((w, i) => (
        <span key={a + i} className={a + i === index ? 'is-here' : ''}>
          {w.text}{' '}
        </span>
      ))}
    </p>
  );
}

/** Who speaks: each character with their speeches and words; choose one to list their speeches. */
export function WhoSpeaks({
  speakers,
  tk,
  titles,
  onJumpTo,
  onPerson,
}: {
  speakers: Speakers;
  tk: Tokenized;
  titles: string[];
  onJumpTo: (i: number) => void;
  /** Open someone's character profile. */
  onPerson?: (name: string) => void;
}) {
  const cast = useMemo(() => castList(speakers), [speakers]);
  const [open, setOpen] = useState<number | null>(null);
  const listId = useId();
  if (!cast.length) return null;
  return (
    <section className="whospeaks" aria-labelledby={`${listId}-h`}>
      <h3 id={`${listId}-h`}>Who speaks</h3>
      <ul className="whospeaks__cast">
        {cast.map((c) => {
          const isOpen = open === c.id;
          return (
            <li key={c.id}>
              <button
                className={`whospeaks__who ${isOpen ? 'is-open' : ''}`}
                aria-expanded={isOpen}
                aria-controls={isOpen ? `${listId}-${c.id}` : undefined}
                onClick={() => setOpen(isOpen ? null : c.id)}
              >
                <span className="whospeaks__name">{c.name}</span>
                <span className="whospeaks__count">
                  {c.speeches.toLocaleString()} {c.speeches === 1 ? 'speech' : 'speeches'}, {c.words.toLocaleString()} {c.words === 1 ? 'word' : 'words'}
                </span>
              </button>
              {isOpen && onPerson && (
                <p className="whospeaks__profile">
                  <button className="link" onClick={() => onPerson(c.name)}>
                    See {c.name}’s profile
                  </button>
                </p>
              )}
              {isOpen && <Speeches id={`${listId}-${c.id}`} who={c.id} speakers={speakers} tk={tk} titles={titles} onJumpTo={onJumpTo} />}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Speeches({
  id,
  who,
  speakers,
  tk,
  titles,
  onJumpTo,
}: {
  id: string;
  who: number;
  speakers: Speakers;
  tk: Tokenized;
  titles: string[];
  onJumpTo: (i: number) => void;
}) {
  const list = speakers.speeches.filter((s) => s.who === who);
  let lastChapter = -1;
  return (
    <ol className="whospeaks__speeches" id={id}>
      {list.map((s) => {
        const ch = tk.tokens[s.at]?.chapter ?? 0;
        const newChapter = ch !== lastChapter;
        lastChapter = ch;
        return (
          <li key={s.at}>
            {newChapter && <span className="whospeaks__where">{titles[ch]}</span>}
            <button className="whospeaks__jump" onClick={() => onJumpTo(s.at)}>
              {openingWords(tk.tokens, s) || '…'}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

import { useRef } from 'react';
import { useDialog } from '../hooks/useDialog';

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  useDialog(card);
  const rows: [string, string][] = [
    ['Space', 'Read or pause'],
    ['← →', 'Back or forward a sentence'],
    ['Shift ← →', 'Back or forward a word'],
    ['↑ ↓', 'Faster or slower'],
    ['R', 'Back 15 seconds (or hold the back button)'],
    ['[ ]', 'Start of the chapter (twice: previous chapter), or next chapter'],
    ['G', 'Skim on or off: headings and the first sentence of each paragraph'],
    ['T', 'Finish the chapter or the book in a set time'],
    ['C', 'Chapters'],
    ['F or /', 'Search the book, or go to a page'],
    ['Q', 'Save the current sentence as a quote'],
    ['1 2 3 4', 'Save the sentence with a quick tag (set them in Settings)'],
    ['D', 'Look up the current word'],
    ['W', 'My words: the words you’ve looked up, and a review'],
    ['A', 'Ask a question about this document'],
    ['P', 'Say the current sentence plainly'],
    ['B', 'Bookmark this place, or remove the bookmark'],
    ['E', 'Add this place to the timeline of events'],
    ['L', 'Listen along on or off'],
    ['S', 'Study this passage (when the study page is on)'],
    ['I', 'Where am I: chapter, page, how far through and time left'],
    ['Page Down', 'Read or pause (presentation clickers and page-turner pedals)'],
    ['Page Up', 'Back a sentence'],
    ['Esc', 'Pause, close, or go back'],
  ];
  return (
    <div className="modal" onClick={onClose}>
      <div ref={card} className="modal__card" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <h2>Keyboard shortcuts</h2>
        <dl className="keys">
          {rows.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="muted">
          On a phone: tap the page to read or pause, swipe right to go back a sentence, swipe left to skip one. Hold the back button to go back 15 seconds, and
          drag along the line under the page to move through the book.
        </p>
        <p className="muted">
          With a game controller: A reads or pauses, B or left goes back a sentence, right goes forward, up and down change the speed, X saves a quote and Y
          bookmarks the place.
        </p>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

/** A dictionary entry for one word picked on the paused page. */

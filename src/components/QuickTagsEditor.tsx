import { useState } from 'react';
import { DEFAULT_SETTINGS } from '../lib/settings';

/** Labels for the quick tags saved with keys 1 to 4 in the reader. */
export function QuickTagsEditor({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  // Saved as you type; spaces at the ends are tidied when you leave the field.
  const [draft, setDraft] = useState(() => [0, 1, 2, 3].map((i) => tags[i] ?? ''));
  const commit = (next: string[], tidy = false) => {
    const out = next.map((t) => (tidy ? t.trim() : t).slice(0, 24));
    setDraft(out);
    onChange(out);
  };
  return (
    <fieldset className="quicktags">
      <legend className="quicktags__head">Quick tags for keys 1 to 4</legend>
      <p className="muted small">While reading, press a number to save the sentence as a quote with that tag. Leave one empty to turn its key off.</p>
      <div className="quicktags__grid">
        {draft.map((t, i) => (
          <label key={i}>
            <kbd>{i + 1}</kbd>
            <input
              className="field field--inline"
              value={t}
              maxLength={24}
              aria-label={`Quick tag for key ${i + 1}`}
              onChange={(e) => commit(draft.map((x, j) => (j === i ? e.target.value : x)))}
              onBlur={() => commit(draft, true)}
            />
          </label>
        ))}
      </div>
      <button className="link small" type="button" onClick={() => commit(DEFAULT_SETTINGS.quickTags)}>
        Use the standard tags
      </button>
    </fieldset>
  );
}

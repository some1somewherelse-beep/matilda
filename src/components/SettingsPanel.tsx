import { useEffect, useState } from 'react';
import type { Settings } from '../lib/types';
import { THEMES } from '../lib/themes';
import { FONTS, loadFont } from '../lib/fonts';
import { SUMMARY_MODELS } from '../lib/settings';
import { SpeedSlider } from './SpeedSlider';
import { Icon } from './Icon';

interface Props {
  open: boolean;
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  onClose: () => void;
}

export function SettingsPanel({ open, settings: s, update, onClose }: Props) {
  const [showKey, setShowKey] = useState(false);

  // Load every font so each name can be shown in its own face.
  useEffect(() => {
    if (open) FONTS.forEach(loadFont);
  }, [open]);

  // Don't leave keyboard focus inside the closed panel.
  useEffect(() => {
    if (!open && document.activeElement instanceof HTMLElement && document.activeElement.closest('.drawer--settings')) {
      document.activeElement.blur();
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <>
      <div className={`scrim ${open ? 'is-open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`drawer drawer--settings ${open ? 'is-open' : ''}`} aria-label="Settings" aria-hidden={!open} inert={!open}>
        <div className="drawer__head">
          <h2>Settings</h2>
          <button className="btn btn--ghost" onClick={onClose} aria-label="Close settings">
            <Icon name="close" />
          </button>
        </div>

        <div className="settings">
          <section>
            <h3>Speed</h3>
            <SpeedSlider value={s.wpm} onChange={(wpm) => update({ wpm })} />
            <Choice
              label="Words at a time"
              value={s.chunk}
              options={[
                [1, 'One'],
                [2, 'Up to two'],
                [3, 'Up to three'],
              ]}
              onChange={(chunk) => update({ chunk })}
              hint="Short words are grouped together; long words always show alone."
            />
            <Range
              label="Pauses at punctuation"
              min={0}
              max={2}
              step={0.25}
              value={s.pauseStrength}
              onChange={(pauseStrength) => update({ pauseStrength })}
              display={s.pauseStrength === 0 ? 'None' : s.pauseStrength < 0.8 ? 'Short' : s.pauseStrength <= 1.2 ? 'Natural' : 'Long'}
            />
            <Toggle label="Ease into speed when you press read" checked={s.rampUp} onChange={(rampUp) => update({ rampUp })} />
            <Choice
              label="Step back when resuming"
              value={s.autoRewind}
              options={[
                [0, 'Off'],
                [3, '3 words'],
                [6, '6 words'],
                [10, '10 words'],
              ]}
              onChange={(autoRewind) => update({ autoRewind })}
            />
          </section>

          <section>
            <h3>Reading</h3>
            <Toggle label="Mark the focus letter" checked={s.pivot} onChange={(pivot) => update({ pivot })} />
            <Toggle label="Show guide marks above and below" checked={s.guides} onChange={(guides) => update({ guides })} />
            <Toggle label="Show the sentence faintly beneath the word" checked={s.showContext} onChange={(showContext) => update({ showContext })} />
            <Toggle label="Stop at the end of each chapter" checked={s.pauseAtChapterEnd} onChange={(pauseAtChapterEnd) => update({ pauseAtChapterEnd })} />
            <Toggle
              label="Hold to read (touch screens)"
              hint="Read only while your finger is on the page."
              checked={s.holdToRead}
              onChange={(holdToRead) => update({ holdToRead })}
            />
            <Choice
              label="Rest reminder"
              value={s.breakMinutes}
              options={[
                [0, 'Off'],
                [10, '10 min'],
                [20, '20 min'],
                [40, '40 min'],
              ]}
              onChange={(breakMinutes) => update({ breakMinutes })}
            />
          </section>

          <section>
            <h3>Theme</h3>
            <div className="themes">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  className={`swatch ${s.theme === t.id ? 'is-on' : ''}`}
                  style={{ background: t.desk, color: t.ink }}
                  onClick={() => update({ theme: t.id })}
                  aria-pressed={s.theme === t.id}
                >
                  <span className="swatch__page" style={{ background: t.paper }}>
                    A<span style={{ color: t.accent }}>a</span>
                  </span>
                  <span className="swatch__name">{t.name}</span>
                </button>
              ))}
            </div>
          </section>

          <section>
            <h3>Typeface</h3>
            <Range
              label="Text size"
              min={0.8}
              max={1.6}
              step={0.05}
              value={s.textScale}
              onChange={(textScale) => update({ textScale })}
              display={`${Math.round(s.textScale * 100)}%`}
            />
            <div className="fonts" role="radiogroup" aria-label="Typeface">
              {FONTS.map((f) => (
                <button
                  key={f.id}
                  role="radio"
                  aria-checked={s.font === f.id}
                  className={`font ${s.font === f.id ? 'is-on' : ''}`}
                  style={{ fontFamily: f.stack }}
                  onClick={() => update({ font: f.id })}
                >
                  {f.name}
                </button>
              ))}
            </div>
            <p className="hint">
              Calisto MT is used when it’s installed on your device (it comes with Microsoft Office). Otherwise Matilda shows Crimson Pro, a free
              typeface in the same old-style tradition.
            </p>
          </section>

          <section>
            <h3>Cleaning up imported text</h3>
            <Toggle
              label="Remove line numbers"
              hint="For verse translations and plays printed with a number every few lines."
              checked={s.removeLineNumbers}
              onChange={(removeLineNumbers) => update({ removeLineNumbers })}
            />
            <Toggle
              label="Remove footnote markers"
              hint="Superscript numbers and symbols that point to notes."
              checked={s.removeFootnoteMarkers}
              onChange={(removeFootnoteMarkers) => update({ removeFootnoteMarkers })}
            />
            <p className="hint">Applies to books you add from now on. Page numbers, running headers and words split across lines are always tidied.</p>
          </section>

          <section>
            <h3>Chapter summaries</h3>
            <label className="stack">
              <span>Claude API key</span>
              <span className="row">
                <input
                  className="field"
                  type={showKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="sk-ant-…"
                  value={s.apiKey}
                  onChange={(e) => update({ apiKey: e.target.value.trim() })}
                />
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowKey((v) => !v)}>
                  {showKey ? 'Hide' : 'Show'}
                </button>
              </span>
            </label>
            <p className="hint">
              <a href="https://platform.claude.com/docs/en/get-api-key" target="_blank" rel="noreferrer">
                How to get a key
              </a>
              . It’s stored only in this browser and sent only to Anthropic, along with the chapter you ask to summarise. Each summary costs a few
              cents at most.
            </p>
            <label className="stack">
              <span>Model</span>
              <select className="field" value={s.summaryModel} onChange={(e) => update({ summaryModel: e.target.value })}>
                {SUMMARY_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}: {m.note}
                  </option>
                ))}
              </select>
            </label>
            {s.apiKey && (
              <button className="link link--danger" onClick={() => update({ apiKey: '' })}>
                Forget my key
              </button>
            )}
          </section>
        </div>
      </aside>
    </>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle__ui" aria-hidden="true" />
    </label>
  );
}

function Choice<T extends number>({
  label,
  value,
  options,
  onChange,
  hint,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  hint?: string;
}) {
  return (
    <fieldset className="choice">
      <legend>{label}</legend>
      <div className="choice__opts">
        {options.map(([v, l]) => (
          <button key={v} type="button" className={v === value ? 'is-on' : ''} aria-pressed={v === value} onClick={() => onChange(v)}>
            {l}
          </button>
        ))}
      </div>
      {hint && <small className="hint">{hint}</small>}
    </fieldset>
  );
}

function Range({
  label,
  min,
  max,
  step,
  value,
  onChange,
  display,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
  display: string;
}) {
  return (
    <label className="range">
      <span className="row row--between">
        <span>{label}</span>
        <span className="muted">{display}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

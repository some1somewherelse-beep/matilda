import { WHATS_NEW } from '../lib/whatsnew';
import { SpeedTest } from './SpeedTest';
import { useEffect, useRef, useState } from 'react';
import type { SyncState } from '../hooks/useSync';
import type { Settings } from '../lib/types';
import { THEMES } from '../lib/themes';
import { FONTS, loadFont } from '../lib/fonts';
import { SpeedSlider } from './SpeedSlider';
import { AiSettings } from './AiSettings';
import { Icon } from './Icon';
import { useDialog } from '../hooks/useDialog';
import { QuickTagsEditor } from './QuickTagsEditor';
import { markSpeedFound } from '../lib/firstSteps';

interface Props {
  open: boolean;
  settings: Settings;
  update: (p: Partial<Settings>) => void;
  onClose: () => void;
  onBackup: () => void;
  onRestore: (f: File) => void;
  canInstall: boolean;
  onInstall: () => void;
  sync: SyncState;
}

export function SettingsPanel({ open, settings: s, update, onClose, onBackup, onRestore, canInstall, onInstall, sync }: Props) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const restoreInput = useRef<HTMLInputElement>(null);
  const [test, setTest] = useState(false);
  // "Find your speed" from First steps opens Settings with the test running (once the panel is open, so the test sits on top).
  const [testNext, setTestNext] = useState(false);
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<string>).detail === 'settings-speed' && setTestNext(true);
    window.addEventListener('matilda:open-settings', on);
    return () => window.removeEventListener('matilda:open-settings', on);
  }, []);
  useEffect(() => {
    if (!open || !testNext) return;
    setTestNext(false);
    setTest(true);
  }, [open, testNext]);

  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const load = () => setVoices(speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang)));
    load();
    speechSynthesis.addEventListener('voiceschanged', load);
    return () => speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);
  const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches;
  // iPadOS reports itself as a Mac, but a Mac has no touch screen.
  const ios = typeof navigator !== 'undefined' && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  // Load every font so each name can be shown in its own face.
  useEffect(() => {
    if (open) FONTS.forEach(loadFont);
  }, [open]);

  // Focus moves in when the panel opens, stays inside, and goes back to what opened it.
  const sheet = useRef<HTMLElement>(null);
  useDialog(sheet, open);

  useEffect(() => {
    if (!open || test) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, test]);

  return (
    <>
      <div className={`scrim ${open ? 'is-open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside
        ref={sheet}
        className={`drawer drawer--settings ${open ? 'is-open' : ''}`}
        aria-label="Settings"
        aria-hidden={!open}
        inert={!open}
        role={open ? 'dialog' : undefined}
        aria-modal={open || undefined}
      >
        <div className="drawer__head">
          <h2>Settings</h2>
          <button className="btn btn--ghost" onClick={onClose} aria-label="Close settings">
            <Icon name="close" />
          </button>
        </div>

        <div className="settings">
          <SyncSection sync={sync} settings={s} update={update} />

          <section id="settings-speed">
            <h3>Speed</h3>
            <SpeedSlider value={s.wpm} onChange={(wpm) => update({ wpm })} />
            <p className="hint">
              Not sure where to start?{' '}
              <button className="link" onClick={() => setTest(true)}>
                Find my speed
              </button>
            </p>
            {test && (
              <SpeedTest
                onClose={() => setTest(false)}
                onUse={(wpm) => {
                  update({ wpm });
                  markSpeedFound();
                  setTest(false);
                }}
              />
            )}
            <Toggle
              label="Each book remembers its own speed"
              hint="Change the speed while reading a book and it opens at that speed next time."
              checked={s.bookSpeed}
              onChange={(bookSpeed) => update({ bookSpeed })}
            />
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
            {s.chunk > 1 && (
              <Toggle
                label="Keep small words with the word they belong to"
                hint="Words like “the”, “of” and “his” go with the next word, and a new group starts at words like “into” and “but”."
                checked={s.phraseChunks}
                onChange={(phraseChunks) => update({ phraseChunks })}
              />
            )}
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
            <Toggle
              label="Give rare words a little longer"
              hint="Words used only once or twice in a long book stay on screen a moment longer, so a hard word isn’t gone before it registers."
              checked={s.rareWordPause}
              onChange={(rareWordPause) => update({ rareWordPause })}
            />
            <Toggle
              label="Leave a blink between sentences"
              hint="A very short blank after each sentence, so you can blink without missing a word."
              checked={s.blinkGap}
              onChange={(blinkGap) => update({ blinkGap })}
            />
            <Toggle
              label="Speed training"
              hint="Adds 20 words a minute for each minute you keep reading, up to 100 more than you started at. Drop back down whenever it feels too quick."
              checked={s.speedTraining}
              onChange={(speedTraining) => update({ speedTraining })}
            />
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
            <Toggle
              label="Guided page"
              hint="Highlight each word in place on the page as you read, instead of showing one word at a time."
              checked={s.pageMode}
              onChange={(pageMode) => update({ pageMode })}
            />
            <Toggle label="Mark the focus letter" checked={s.pivot} onChange={(pivot) => update({ pivot })} />
            <Toggle label="Show guide marks above and below" checked={s.guides} onChange={(guides) => update({ guides })} />
            <Toggle label="Show the sentence faintly beneath the word" checked={s.showContext} onChange={(showContext) => update({ showContext })} />
            <Toggle label="Stop at the end of each chapter" checked={s.pauseAtChapterEnd} onChange={(pauseAtChapterEnd) => update({ pauseAtChapterEnd })} />
            <Toggle
              label="Preview each chapter before you start"
              hint="Stops before each chapter with the names you’ll meet and its rarest words. A name marked new can give a little away."
              checked={s.chapterPreview}
              onChange={(chapterPreview) => update({ chapterPreview })}
            />
            <Toggle
              label="Hold to read (touch screens)"
              hint="Read only while your finger is on the page."
              checked={s.holdToRead}
              onChange={(holdToRead) => update({ holdToRead })}
            />
            <Toggle
              label="Keep a list of words I look up"
              hint="Each word you look up goes into My words with its meaning and the sentence it was in, ready to review."
              checked={s.keepWords}
              onChange={(keepWords) => update({ keepWords })}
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
            <QuickTagsEditor tags={s.quickTags} onChange={(quickTags) => update({ quickTags })} />
            <Choice
              label="Weekly goal"
              hint="Read on this many days a week. A busy day doesn’t break anything."
              value={s.goalDays}
              options={[
                [0, 'Off'],
                [3, '3 days'],
                [4, '4 days'],
                [5, '5 days'],
                [7, 'Every day'],
              ]}
              onChange={(goalDays) => update({ goalDays })}
            />
            {s.goalDays > 0 && (
              <Choice
                label="At least"
                hint="A day counts towards the goal once you’ve read this long."
                value={s.goalMinutes}
                options={[
                  [5, '5 minutes'],
                  [10, '10 minutes'],
                  [20, '20 minutes'],
                  [30, '30 minutes'],
                ]}
                onChange={(goalMinutes) => update({ goalMinutes })}
              />
            )}
          </section>

          <section>
            <h3>Listen along</h3>
            <Toggle
              label="Read aloud while the words show"
              hint="Uses your device’s voices. Speech tops out around 350 words a minute, so the reader slows to match."
              checked={s.listen}
              onChange={(listen) => update({ listen })}
            />
            {voices.length > 0 && (
              <label className="stack">
                <span>Voice</span>
                <select className="field" value={s.voice} onChange={(e) => update({ voice: e.target.value })}>
                  <option value="">Device default</option>
                  {voices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </label>
            )}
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
            <Toggle
              label="Go dark when my device does"
              hint="Follows your phone or computer’s dark mode, for reading at night."
              checked={!!s.darkTheme}
              onChange={(on) => update({ darkTheme: on ? THEMES.find((t) => t.dark && t.id === s.theme)?.id ?? 'bodleian' : '' })}
            />
            {!!s.darkTheme && (
              <label className="stack">
                <span>Dark theme</span>
                <select className="field" value={s.darkTheme} onChange={(e) => update({ darkTheme: e.target.value })}>
                  {THEMES.filter((t) => t.dark).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Toggle
              label="Use high contrast when my device asks for it"
              hint="Switches to High contrast (or High contrast dark at night) when your device’s increase contrast or contrast theme setting is on."
              checked={s.followContrast}
              onChange={(followContrast) => update({ followContrast })}
            />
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
            <Choice
              label="Spacing"
              value={s.spacing}
              options={[
                [0, 'Standard'],
                [1, 'Roomy'],
                [2, 'Extra roomy'],
              ]}
              onChange={(spacing) => update({ spacing })}
              hint="More room between letters, words and lines on the reading page. Many readers with dyslexia find roomier text easier."
            />
            <Toggle
              label="Line text up on the left"
              hint="Keeps the gaps between words even, with no words broken across lines."
              checked={s.ragged}
              onChange={(ragged) => update({ ragged })}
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
            <h3>Study tools</h3>
            <Toggle
              label="Show the study page"
              hint="Close reading notes, glossary, allusions, metre, seminar prep, context cards, translation compare, quote tags and flashcards. Off by default to keep reading uncluttered."
              checked={s.studyMode}
              onChange={(studyMode) => update({ studyMode })}
            />
          </section>

          <AiSettings s={s} update={update} />
          <section>
            <h3>Your library</h3>
            <p className="hint">
              Books, progress, quotes, bookmarks, summaries and notes are kept in this browser. Move them to another device with a backup file: download it
              here, then restore it on the other device. Your AI keys and sync details are never put in the file, and restoring never changes them.
            </p>
            <StorageUse open={open} />
            <div className="row">
              <button className="btn" onClick={onBackup}>
                <Icon name="download" /> Download a backup
              </button>
              <button className="btn btn--ghost" onClick={() => restoreInput.current?.click()}>
                Restore from a backup
              </button>
              <input
                ref={restoreInput}
                type="file"
                accept=".json,application/json"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onRestore(f);
                  e.target.value = '';
                }}
              />
            </div>
          </section>

          {!standalone && (
            <section>
              <h3>Install Matilda</h3>
              {canInstall ? (
                <>
                  <p className="hint">Add Matilda to your home screen or dock. It opens in its own window and works offline.</p>
                  <button className="btn" onClick={onInstall}>
                    Install as an app
                  </button>
                </>
              ) : ios ? (
                <p className="hint">In Safari, tap the Share button, then “Add to Home Screen”. Matilda then opens like an app and works offline.</p>
              ) : (
                <p className="hint">
                  In Chrome or Edge, use the install icon in the address bar. In Safari on a Mac, choose File, then Add to Dock. Once installed,
                  Matilda works offline.
                </p>
              )}
            </section>
          )}

          <section>
            <details className="whatsnew">
              <summary>
                <h3>What’s new</h3>
              </summary>
              {WHATS_NEW.map((g) => (
                <div key={g.date}>
                  <p className="whatsnew__date">{g.date}</p>
                  <ul>
                    {g.items.map((it) => (
                      <li key={it}>{it}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </details>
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

function SyncSection({ sync, settings: s, update }: { sync: SyncState; settings: Settings; update: (p: Partial<Settings>) => void }) {
  const [email, setEmail] = useState('');
  const [own, setOwn] = useState(false);
  return (
    <section>
      <h3>Sync across devices</h3>
      {!sync.available ? (
        <p className="hint">Sync isn’t switched on for this copy of Matilda yet. You can still move your library with a backup file below.</p>
      ) : sync.email ? (
        <>
          <p className="hint">
            Signed in as <strong>{sync.email}</strong>. Books, reading positions, quotes and summaries sync on their own.
            {sync.lastSynced && <> Last synced at {new Date(sync.lastSynced).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.</>}
          </p>
          <div className="row">
            <button className="btn" disabled={sync.busy} onClick={() => void sync.syncNow()}>
              {sync.busy ? 'Syncing…' : 'Sync now'}
            </button>
            <button className="btn btn--ghost" onClick={() => void sync.signOut()}>
              Sign out
            </button>
          </div>
        </>
      ) : sync.linkSentTo ? (
        <p className="hint">
          We’ve emailed a sign-in link to <strong>{sync.linkSentTo}</strong>. Open it on this device and Matilda will start syncing.
        </p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (email.trim()) void sync.sendLink(email.trim());
          }}
        >
          <p className="hint">Sign in with the same email on each device. No password: we email you a link.</p>
          <input className="field" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn" type="submit" disabled={!email.trim()}>
            Email me a sign-in link
          </button>
        </form>
      )}
      {sync.error && <p className="hint hint--error">{sync.error}</p>}
      {!sync.builtIn && (
        <details className="advanced" open={own || undefined} onToggle={(e) => setOwn((e.target as HTMLDetailsElement).open)}>
          <summary>Use your own Supabase project</summary>
          <label className="stack">
            <span>Project URL</span>
            <input className="field" placeholder="https://abcd.supabase.co" value={s.syncUrl} onChange={(e) => update({ syncUrl: e.target.value })} />
          </label>
          <label className="stack">
            <span>Publishable key</span>
            <input className="field" value={s.syncKey} onChange={(e) => update({ syncKey: e.target.value })} />
          </label>
        </details>
      )}
    </section>
  );
}

/** How much space the library takes on this device, and whether the browser has promised to keep it. */
function StorageUse({ open }: { open: boolean }) {
  const [info, setInfo] = useState<{ used: number; kept: boolean } | null>(null);
  useEffect(() => {
    if (!open || !navigator.storage?.estimate) return;
    void Promise.all([navigator.storage.estimate(), navigator.storage.persisted?.() ?? Promise.resolve(false)]).then(([e, kept]) => setInfo({ used: e.usage ?? 0, kept }));
  }, [open]);
  if (!info) return null;
  const mb = info.used / 1048576;
  return (
    <p className="hint">
      Using {mb < 1 ? 'under 1 MB' : `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`} on this device.{' '}
      {info.kept ? 'The browser has agreed to keep it.' : 'The browser may clear it if the device runs short of space, so keep a backup or turn on sync.'}
    </p>
  );
}

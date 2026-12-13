import { useEffect, useState } from 'react';
import type { Settings } from '../lib/types';
import { GEMINI_MODELS, LOCAL_MODELS, SUMMARY_MODELS, aiKeys } from '../lib/settings';

const PROVIDERS: { id: Settings['aiProvider']; label: string; blurb: string }[] = [
  { id: 'gemini', label: 'Gemini (free)', blurb: 'Google’s Gemini with a free key. Long chapters in one go, and no cost within the free daily limits.' },
  { id: 'local', label: 'On this device', blurb: 'A free open-source model (Qwen) that runs in your browser. Nothing leaves your device and it works offline once downloaded.' },
  { id: 'ollama', label: 'Ollama', blurb: 'A free open-source model running in the Ollama app on your computer. Bigger models and long chapters, fully private.' },
  { id: 'claude', label: 'Claude', blurb: 'Anthropic’s Claude with your own paid key. The most insightful notes on themes and character.' },
];

/** Which AI writes summaries, quizzes, the tracker and the study notes. */
export function AiSettings({ s, update }: { s: Settings; update: (p: Partial<Settings>) => void }) {
  const [show, setShow] = useState(false);
  const p = PROVIDERS.find((x) => x.id === s.aiProvider) ?? PROVIDERS[0];
  return (
    <section id="settings-ai">
      <h3>AI for summaries and notes</h3>
      <fieldset className="choice">
        <legend>Use</legend>
        <div className="choice__opts choice__opts--wrap">
          {PROVIDERS.map((x) => (
            <button key={x.id} type="button" className={x.id === s.aiProvider ? 'is-on' : ''} aria-pressed={x.id === s.aiProvider} onClick={() => update({ aiProvider: x.id })}>
              {x.label}
            </button>
          ))}
        </div>
        <small className="hint">{p.blurb}</small>
      </fieldset>

      {s.aiProvider === 'gemini' && (
        <>
          <KeyField label="Gemini API key" placeholder="AIza…" value={s.geminiKey} show={show} onShow={setShow} onChange={(geminiKey) => update({ geminiKey })} />
          {s.geminiKey && !/^AIza[\w-]{30,}$/.test(s.geminiKey) && (
            <p className="hint hint--error">
              {s.geminiKey.startsWith('sk-ant') ? 'That looks like a Claude key. Choose Claude above to use it.' : 'Gemini keys start with “AIza” and are 39 characters long. Check you copied the whole key.'}
            </p>
          )}
          <p className="hint">
            Get a free key in{' '}
            <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
              Google AI Studio
            </a>{' '}
            (sign in with a Google account, then Create API key). It’s stored only in this browser and sent only to Google with the text you ask about. On the free
            tier Google may use what you send to improve its products.
          </p>
          <label className="stack">
            <span>Model</span>
            <select className="field" value={s.geminiModel} onChange={(e) => update({ geminiModel: e.target.value })}>
              {GEMINI_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}: {m.note}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      {s.aiProvider === 'local' && <LocalModel s={s} update={update} />}

      {s.aiProvider === 'ollama' && (
        <>
          <label className="stack">
            <span>Ollama address</span>
            <input className="field" value={s.ollamaUrl} onChange={(e) => update({ ollamaUrl: e.target.value.trim() })} spellCheck={false} />
          </label>
          <label className="stack">
            <span>Model</span>
            <input className="field" value={s.ollamaModel} onChange={(e) => update({ ollamaModel: e.target.value.trim() })} spellCheck={false} />
          </label>
          <ol className="hint steps">
            <li>
              Install{' '}
              <a href="https://ollama.com/download" target="_blank" rel="noreferrer">
                Ollama
              </a>{' '}
              on your computer.
            </li>
            <li>
              In a terminal, run <code>ollama pull {s.ollamaModel || 'qwen3:14b'}</code>. Qwen 3 14B needs about 10 GB of memory; use <code>qwen3:8b</code> on smaller machines.
            </li>
            <li>
              Let this site talk to it: set <code>OLLAMA_ORIGINS={location.origin}</code> and restart Ollama. Works in Chrome and Edge.
            </li>
          </ol>
        </>
      )}

      {s.aiProvider === 'claude' && (
        <>
          <KeyField label="Claude API key" placeholder="sk-ant-…" value={s.apiKey} show={show} onShow={setShow} onChange={(apiKey) => update({ apiKey })} />
          {s.apiKey && !s.apiKey.startsWith('sk-ant-') && (
            <p className="hint hint--error">
              {s.apiKey.startsWith('AIza') ? 'That looks like a Gemini key. Choose Gemini above to use it.' : 'Claude keys start with “sk-ant-”. Check you copied the whole key.'}
            </p>
          )}
          <p className="hint">
            <a href="https://platform.claude.com/docs/en/get-api-key" target="_blank" rel="noreferrer">
              How to get a key
            </a>
            . It’s stored only in this browser and sent only to Anthropic, along with the text you ask about. Each summary costs a few cents at most.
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
        </>
      )}
      {s.aiProvider !== 'local' && <CheckAi s={s} />}
      <label className="toggle">
        <span>
          Summarise each chapter as I finish it
          <small>The summary is ready on the end-of-chapter card. Needs “Stop at the end of each chapter”, under Reading.</small>
        </span>
        <input type="checkbox" role="switch" checked={s.autoSummary} onChange={(e) => update({ autoSummary: e.target.checked })} />
        <span className="toggle__ui" aria-hidden="true" />
      </label>
      <p className="hint">Every AI can make mistakes. Summaries are written only from the book’s text, but check anything you plan to quote or rely on.</p>
    </section>
  );
}

function KeyField({ label, placeholder, value, show, onShow, onChange }: { label: string; placeholder: string; value: string; show: boolean; onShow: (v: boolean) => void; onChange: (v: string) => void }) {
  return (
    <label className="stack">
      <span>{label}</span>
      <span className="row">
        <input className="field" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value.trim())} />
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => onShow(!show)}>
          {show ? 'Hide' : 'Show'}
        </button>
        {value && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onChange('')}>
            Forget
          </button>
        )}
      </span>
    </label>
  );
}

function LocalModel({ s, update }: { s: Settings; update: (p: Partial<Settings>) => void }) {
  const [mod, setMod] = useState<typeof import('../lib/local') | null>(null);
  const [state, setState] = useState<import('../lib/local').LoadState | null>(null);
  const [cached, setCached] = useState<boolean | null>(null);
  const gpu = typeof navigator !== 'undefined' && 'gpu' in navigator;

  useEffect(() => {
    let off = () => {};
    void import('../lib/local').then((m) => {
      setMod(m);
      off = m.onLoadState((st) => st.model === s.localModel && setState(st));
      void m.isDownloaded(s.localModel).then(setCached);
    });
    return () => off();
  }, [s.localModel]);

  const models = LOCAL_MODELS;
  const busy = state && !state.ready && !state.error && state.progress < 1;
  return (
    <>
      {!gpu && <p className="hint hint--error">This browser can’t run models on the device. Use Chrome or Edge on a laptop or desktop, or choose Gemini.</p>}
      <label className="stack">
        <span>Model</span>
        <select className="field" value={s.localModel} onChange={(e) => update({ localModel: e.target.value })}>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} ({m.size})
            </option>
          ))}
        </select>
      </label>
      <p className="hint">{models.find((m) => m.id === s.localModel)?.note}</p>
      {gpu && (
        <div className="local">
          {state?.ready || (cached && !busy) ? (
            <p className="hint">
              {state?.ready ? 'Loaded and ready.' : 'Downloaded. It loads the first time you ask for a summary.'}{' '}
              <button
                className="link link--danger"
                onClick={async () => {
                  await mod?.removeDownload(s.localModel);
                  setState(null);
                  setCached(false);
                }}
              >
                Remove download
              </button>
            </p>
          ) : busy ? (
            <>
              <div className="progressbar" aria-hidden="true">
                <span style={{ width: `${Math.round((state?.progress ?? 0) * 100)}%` }} />
              </div>
              <p className="hint">{state?.text}</p>
            </>
          ) : (
            <>
              <button className="btn" onClick={() => void mod?.loadLocal(s.localModel).then(() => setCached(true), () => {})}>
                Download the model now
              </button>
              <p className="hint">Best on Wi-Fi. It’s saved in this browser, so it downloads only once.</p>
            </>
          )}
          {state?.error && <p className="hint hint--error">{state.error}</p>}
        </div>
      )}
    </>
  );
}

/** Sends a one-word request so the reader knows the key or app works before they need it. */
function CheckAi({ s }: { s: Settings }) {
  const k = aiKeys(s);
  const [state, setState] = useState<{ busy?: boolean; ok?: boolean; msg?: string }>({});
  const sig = `${k.provider}|${k.apiKey}|${k.model}`;
  useEffect(() => setState({}), [sig]);
  if (!k.apiKey) return null;
  return (
    <p className="hint check">
      <button
        type="button"
        className="btn btn--ghost btn--sm"
        disabled={state.busy}
        onClick={async () => {
          setState({ busy: true });
          try {
            const { checkAi } = await import('../lib/ai');
            await checkAi(k, AbortSignal.timeout(60_000));
            setState({ ok: true, msg: 'Working. Summaries are ready to go.' });
          } catch (e) {
            const err = e as Error;
            setState({ ok: false, msg: err.name === 'TimeoutError' ? 'No answer after a minute. Check the address and that the app is running.' : err.message });
          }
        }}
      >
        {state.busy ? 'Checking…' : 'Check it works'}
      </button>{' '}
      <span role="status" className={state.ok === false ? 'hint--error' : ''}>
        {state.msg}
      </span>
    </p>
  );
}

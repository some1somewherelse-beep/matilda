import { useEffect, useState } from 'react';
import type { Quote } from '../lib/types';
import { another, dailyFor, loadDaily, saveDaily, type DailyState } from '../lib/dailyQuote';
import { today } from '../lib/storage';

const LONG = 280;

/** "From your notebook": one saved quote a day, once there are three or more. */
export function DailyQuote({ quotes }: { quotes: Quote[] }) {
  const date = today();
  const [state, setState] = useState<DailyState | null>(() => (quotes.length >= 3 ? dailyFor(quotes, date, loadDaily()) : null));
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (quotes.length < 3) return setState(null);
    setState((s) => dailyFor(quotes, date, s ?? loadDaily()));
  }, [quotes, date]);
  useEffect(() => {
    if (state) saveDaily(state);
  }, [state]);
  if (!state || state.hidden === date) return null;
  const q = quotes.find((x) => x.id === state.id);
  if (!q) return null;
  const long = q.text.length > LONG;
  return (
    <section className="daily" aria-labelledby="daily-head">
      <h2 id="daily-head" className="daily__head">
        From your notebook
      </h2>
      <blockquote className={`daily__text ${long && !all ? 'is-clamped' : ''}`}>{q.text}</blockquote>
      <p className="daily__src">
        {q.author ? `${q.author}, ` : ''}
        <em>{q.bookTitle}</em>
        {q.page ? `, p. ${q.page}` : ''}
      </p>
      {q.note && <p className="daily__note">{q.note}</p>}
      <p className="daily__links">
        {long && (
          <button className="link" aria-expanded={all} onClick={() => setAll((a) => !a)}>
            {all ? 'Show less' : 'Show all'}
          </button>
        )}
        <button
          className="link"
          onClick={() => {
            setAll(false);
            setState(another(quotes, state));
          }}
        >
          Another
        </button>
        <button className="link" onClick={() => window.dispatchEvent(new CustomEvent('matilda:show-quote', { detail: q.id }))}>
          Open in notebook
        </button>
        <button className="link" onClick={() => setState({ ...state, hidden: date })}>
          Hide for today
        </button>
      </p>
    </section>
  );
}

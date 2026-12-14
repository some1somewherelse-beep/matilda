import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './styles/reader.css';

import './styles/lookup.css';

import './styles/library.css';

import './styles/find.css';

import './styles/importers.css';

import './styles/ai.css';

import './styles/access.css';

import './styles/essay.css';
import './styles/figures.css';
import './styles/notes.css';
import './styles/sr.css';
import './styles/shelf.css';
import './styles/goals.css';
import './styles/email.css';
import './styles/onboard.css';
import './styles/play.css';
import './styles/pace.css';
import './styles/essay2.css';
import './styles/lists.css';
import './styles/vocab.css';
import './styles/exams.css';
import './styles/timeline.css';
import './styles/people.css';
import './styles/practice.css';
import App from './App.tsx'
import { isApplyingUpdate, watchForUpdates } from './lib/swUpdate'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Offline support: only in the built site, so development always shows fresh code.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const hadController = !!navigator.serviceWorker.controller
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(watchForUpdates).catch(() => {})
    // A newer version took over (another tab chose Reload): let the app offer a reload.
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !isApplyingUpdate()) window.dispatchEvent(new Event('matilda:updated'))
    })
  })
}

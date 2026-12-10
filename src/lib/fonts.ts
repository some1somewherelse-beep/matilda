export interface FontChoice {
  id: string;
  name: string;
  stack: string;
  /** Google Fonts family spec, if it needs loading. */
  google?: string;
  kind: 'serif' | 'sans';
}

export const DEFAULT_FONT = 'calisto';

/**
 * Calisto MT is a Monotype font that can't be served from a website. If it's
 * installed (it ships with Microsoft Office) the browser uses it; otherwise
 * Crimson Pro, a free old-style serif with a similar feel, takes its place.
 */
export const FONTS: FontChoice[] = [
  { id: 'calisto', name: 'Calisto MT', stack: '"Calisto MT", "Calisto", "Crimson Pro", Georgia, serif', google: 'Crimson+Pro:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'georgia', name: 'Georgia', stack: 'Georgia, "Gelasio", serif', kind: 'serif' },
  { id: 'times', name: 'Times New Roman', stack: '"Times New Roman", Times, "Tinos", serif', kind: 'serif' },
  { id: 'garamond', name: 'EB Garamond', stack: '"EB Garamond", Garamond, serif', google: 'EB+Garamond:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'baskerville', name: 'Libre Baskerville', stack: '"Libre Baskerville", Baskerville, serif', google: 'Libre+Baskerville:ital,wght@0,400;0,700;1,400', kind: 'serif' },
  { id: 'merriweather', name: 'Merriweather', stack: '"Merriweather", serif', google: 'Merriweather:ital,wght@0,400;0,700;1,400', kind: 'serif' },
  { id: 'lora', name: 'Lora', stack: '"Lora", serif', google: 'Lora:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'literata', name: 'Literata', stack: '"Literata", serif', google: 'Literata:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'crimson', name: 'Crimson Pro', stack: '"Crimson Pro", serif', google: 'Crimson+Pro:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'playfair', name: 'Playfair Display', stack: '"Playfair Display", serif', google: 'Playfair+Display:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'sourceserif', name: 'Source Serif', stack: '"Source Serif 4", serif', google: 'Source+Serif+4:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'ptserif', name: 'PT Serif', stack: '"PT Serif", serif', google: 'PT+Serif:ital,wght@0,400;0,700;1,400', kind: 'serif' },
  { id: 'notoserif', name: 'Noto Serif', stack: '"Noto Serif", serif', google: 'Noto+Serif:ital,wght@0,400;0,600;1,400', kind: 'serif' },
  { id: 'arial', name: 'Arial', stack: 'Arial, Helvetica, "Arimo", sans-serif', kind: 'sans' },
  { id: 'roboto', name: 'Roboto', stack: '"Roboto", sans-serif', google: 'Roboto:ital,wght@0,400;0,600;1,400', kind: 'sans' },
  { id: 'opensans', name: 'Open Sans', stack: '"Open Sans", sans-serif', google: 'Open+Sans:ital,wght@0,400;0,600;1,400', kind: 'sans' },
  { id: 'lato', name: 'Lato', stack: '"Lato", sans-serif', google: 'Lato:ital,wght@0,400;0,700;1,400', kind: 'sans' },
  { id: 'montserrat', name: 'Montserrat', stack: '"Montserrat", sans-serif', google: 'Montserrat:ital,wght@0,400;0,600;1,400', kind: 'sans' },
  { id: 'inter', name: 'Inter', stack: '"Inter", sans-serif', google: 'Inter:ital,wght@0,400;0,600;1,400', kind: 'sans' },
  { id: 'atkinson', name: 'Atkinson Hyperlegible', stack: '"Atkinson Hyperlegible", sans-serif', google: 'Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400', kind: 'sans' },
  { id: 'lexend', name: 'Lexend', stack: '"Lexend", sans-serif', google: 'Lexend:wght@400;600', kind: 'sans' },
];

export const fontById = (id: string) => FONTS.find((f) => f.id === id) ?? FONTS[0];

const loaded = new Set<string>();

export function loadFont(f: FontChoice) {
  if (!f.google || loaded.has(f.google)) return;
  loaded.add(f.google);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${f.google}&display=swap`;
  document.head.appendChild(link);
}

export function applyFont(f: FontChoice) {
  loadFont(f);
  document.documentElement.style.setProperty('--font', f.stack);
}

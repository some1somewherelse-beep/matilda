export interface Theme {
  id: string;
  name: string;
  dark: boolean;
  /** Page the words sit on. */
  paper: string;
  /** Surround: the desk or table the book lies on. */
  desk: string;
  ink: string;
  soft: string; // secondary text
  rule: string; // hairlines, track of slider
  accent: string; // pivot letter, active controls
  /** Cloth colours for book spines on the shelf. */
  spines: string[];
}

export const THEMES: Theme[] = [
  {
    id: 'library', name: 'Library paper', dark: false,
    paper: '#EEF0E7', desk: '#D9DDD0', ink: '#1D2620', soft: '#566258', rule: '#BCC3B4', accent: '#2C4F93',
    spines: ['#2F4A3A', '#6B2E2E', '#2C3F66', '#7A6A3A', '#4B3B5C', '#355E5B'],
  },
  {
    id: 'ivory', name: 'Ivory and oxblood', dark: false,
    paper: '#FAF7EF', desk: '#E9E2D2', ink: '#24201C', soft: '#6B6257', rule: '#D6CCB8', accent: '#8C1D2C',
    spines: ['#8C1D2C', '#2E3B4E', '#4F5D3A', '#5A3E2B', '#7B6B4A', '#3E2C41'],
  },
  {
    id: 'sepia', name: 'Sepia folio', dark: false,
    paper: '#EADDC4', desk: '#CDBB98', ink: '#3A2918', soft: '#5C472C', rule: '#C2AC85', accent: '#783A10',
    spines: ['#5B3A1E', '#7D4E22', '#3F4A2A', '#6A2B1F', '#2E3A3F', '#8B6A2F'],
  },
  {
    id: 'slate', name: 'Slate office', dark: false,
    paper: '#F6F7F9', desk: '#E1E5EB', ink: '#1A2230', soft: '#5A6576', rule: '#CBD2DC', accent: '#1F5ECE',
    spines: ['#1F3B63', '#3A4A5E', '#245C5A', '#5A4C7A', '#6B5032', '#2B2F38'],
  },
  {
    id: 'lavender', name: 'Lavender margin', dark: false,
    paper: '#F1EDF5', desk: '#DDD5E6', ink: '#2A2236', soft: '#625773', rule: '#C9BEDA', accent: '#6A3FB0',
    spines: ['#4A3270', '#7A4A6E', '#2F4A66', '#5E6B3E', '#6B3A3A', '#3A3A5E'],
  },
  {
    id: 'endpaper', name: 'Rose endpaper', dark: false,
    paper: '#F7E9E6', desk: '#E6CFCA', ink: '#3A2125', soft: '#715256', rule: '#DBBDB8', accent: '#A42F44',
    spines: ['#7A2E3B', '#3F4F6B', '#5F6B4A', '#8A5A3A', '#4A2F4F', '#2F5550'],
  },
  {
    id: 'butter', name: 'Butter and cornflower', dark: false,
    paper: '#FFF7DC', desk: '#F1E2A8', ink: '#22304A', soft: '#57637D', rule: '#E2D193', accent: '#2E5DC3',
    spines: ['#2F62D0', '#C2412E', '#2E7A5A', '#7A4BB0', '#D08A1F', '#22304A'],
  },
  {
    id: 'bodleian', name: 'Bodleian green', dark: true,
    paper: '#1E3A2F', desk: '#142820', ink: '#ECE7D4', soft: '#AFB8A4', rule: '#3E5A4C', accent: '#E3BC55',
    spines: ['#C9A24A', '#8C3B3B', '#4E7A9A', '#B98C5A', '#6F5A8C', '#D8CFB0'],
  },
  {
    id: 'navy', name: 'Oxford navy', dark: true,
    paper: '#16223A', desk: '#0E1728', ink: '#E7EAF1', soft: '#A3ADC2', rule: '#33415E', accent: '#F0B54A',
    spines: ['#F0B54A', '#B04A4A', '#5E9A8C', '#9A7AC2', '#D9D2C0', '#6E8BC2'],
  },
  {
    id: 'lamplight', name: 'Lamplight', dark: true,
    paper: '#1C1A17', desk: '#12110F', ink: '#D9D2C3', soft: '#9C9384', rule: '#3A362F', accent: '#F09A4A',
    spines: ['#A8562A', '#5E7A5A', '#5A6A8C', '#8C6A3A', '#7A4A5A', '#B8A88A'],
  },
  {
    // For low vision and bright sunlight: the strongest contrast the page can have.
    id: 'contrast', name: 'High contrast', dark: false,
    paper: '#FFFFFF', desk: '#E6E6E6', ink: '#000000', soft: '#333333', rule: '#767676', accent: '#0033CC',
    spines: ['#000000', '#0033CC', '#8A0000', '#005A00', '#4B0082', '#333333'],
  },
  {
    id: 'contrast-dark', name: 'High contrast dark', dark: true,
    paper: '#000000', desk: '#111111', ink: '#FFFFFF', soft: '#D0D0D0', rule: '#8A8A8A', accent: '#FFD400',
    spines: ['#FFD400', '#00C8FF', '#FF6B6B', '#7CFC00', '#FFFFFF', '#FF9F1C'],
  },
];

export const themeById = (id: string) => THEMES.find((t) => t.id === id) ?? THEMES[0];

export function applyTheme(t: Theme) {
  const r = document.documentElement.style;
  r.setProperty('--paper', t.paper);
  r.setProperty('--desk', t.desk);
  r.setProperty('--ink', t.ink);
  r.setProperty('--soft', t.soft);
  r.setProperty('--rule', t.rule);
  r.setProperty('--accent', t.accent);
  document.documentElement.dataset.dark = String(t.dark);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.desk);
}

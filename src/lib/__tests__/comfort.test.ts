import { describe, expect, it } from 'vitest';
import { pickTheme } from '../comfort';

const s = { theme: 'library', darkTheme: 'bodleian', followContrast: true };
describe('pickTheme', () => {
  it('keeps the chosen theme, or the dark one in dark mode', () => {
    expect(pickTheme(s, { dark: false, contrast: false })).toBe('library');
    expect(pickTheme(s, { dark: true, contrast: false })).toBe('bodleian');
    expect(pickTheme({ ...s, darkTheme: '' }, { dark: true, contrast: false })).toBe('library');
  });
  it('switches to high contrast when the device asks', () => {
    expect(pickTheme(s, { dark: false, contrast: true })).toBe('contrast');
    expect(pickTheme(s, { dark: true, contrast: true })).toBe('contrast-dark');
    expect(pickTheme({ ...s, theme: 'navy', darkTheme: '' }, { dark: false, contrast: true })).toBe('contrast-dark');
  });
  it('can be turned off', () => {
    expect(pickTheme({ ...s, followContrast: false }, { dark: false, contrast: true })).toBe('library');
  });
});

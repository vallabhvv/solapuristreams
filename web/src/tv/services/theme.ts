// Settings > Appearance: colours and text size, for the TV and phone layouts.
import type { AppSettings } from '../types';

/** Sets the colours; returns how much larger or smaller everything should be drawn. */
export function applyTheme(settings: AppSettings): number {
  const root = document.documentElement;
  const bgMap: Record<string, { bg: string; surface: string; raised: string }> = {
    brand: { bg: '#121115', surface: '#1A191E', raised: '#232228' },
    slate: { bg: '#0F131A', surface: '#171D27', raised: '#202836' },
    midnight: { bg: '#0B1020', surface: '#12192E', raised: '#1A2340' },
    black: { bg: '#000000', surface: '#0E0E11', raised: '#19191E' },
    charcoal: { bg: '#161414', surface: '#201D1D', raised: '#2B2727' },
  };
  const accMap: Record<string, { primary: string; accent: string; onPrimary: string }> = {
    brand: { primary: '#A48FD8', accent: '#C3B4EA', onPrimary: '#17131F' },
    blue: { primary: '#6BA4F8', accent: '#99C2FF', onPrimary: '#08182E' },
    indigo: { primary: '#838CF5', accent: '#ACB3FF', onPrimary: '#0E1236' },
    teal: { primary: '#4DB6AC', accent: '#80CBC4', onPrimary: '#04201D' },
    green: { primary: '#5CC689', accent: '#8DE0AE', onPrimary: '#082213' },
    amber: { primary: '#E2A545', accent: '#F2C374', onPrimary: '#241604' },
    rose: { primary: '#E6688B', accent: '#F499B2', onPrimary: '#290814' },
  };
  const scaleMap: Record<string, number> = {
    small: 0.9,
    normal: 1,
    medium: 1.08,
    large: 1.15,
    xlarge: 1.25,
  };
  const bg = bgMap[settings.themeBackground] ?? bgMap.brand;
  const acc = accMap[settings.themeAccent] ?? accMap.brand;
  root.style.setProperty('--bg', bg.bg);
  root.style.setProperty('--surface', bg.surface);
  root.style.setProperty('--raised', bg.raised);
  root.style.setProperty('--primary', settings.selectionWhite ? '#FFFFFF' : acc.primary);
  root.style.setProperty('--focus', settings.selectionWhite ? '#FFFFFF' : acc.accent);
  root.style.setProperty('--accent-text', acc.accent);
  root.style.setProperty('--on-primary', settings.selectionWhite ? '#111111' : acc.onPrimary);
  return scaleMap[settings.fontSize] ?? 1;
}

// What Samsung's own player (AVPlay) needs translated: display modes, speeds and subtitle text.
import type { DisplayMode } from '../types';

/** The part of the 16:9 screen a display mode fills (width, height). */
const SHARE: Partial<Record<DisplayMode, [number, number]>> = {
  reduced: [0.9, 0.9],
  r43: [0.75, 1],
  r235: [1, 16 / 9 / 2.35],
};

/** The rectangle for AVPlay inside the player's box. */
export function avBox(mode: DisplayMode, left: number, top: number, width: number, height: number): [number, number, number, number] {
  const [w, h] = SHARE[mode] ?? [1, 1];
  return [
    Math.max(0, Math.round(left + (width * (1 - w)) / 2)),
    Math.max(0, Math.round(top + (height * (1 - h)) / 2)),
    Math.max(1, Math.round(width * w)),
    Math.max(1, Math.round(height * h)),
  ];
}

/** Normal and Reduced keep the picture's shape; the others fill their rectangle (AVPlay cannot cut edges off, so Zoom = Full). */
export function avDisplayMethod(mode: DisplayMode): string {
  return mode === 'normal' || mode === 'reduced' ? 'PLAYER_DISPLAY_MODE_LETTER_BOX' : 'PLAYER_DISPLAY_MODE_FULL_SCREEN';
}

/** AVPlay only plays at whole speeds. */
export const AV_SPEEDS = [1, 2];
export const wholeSpeed = (speed: number): number => (speed >= 2 ? 2 : 1);

/** Subtitle text as AVPlay hands it over (SRT / SAMI markup) without its markup. */
export function plainSubtitle(text: string): string {
  return String(text ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .trim();
}

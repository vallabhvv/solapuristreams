// Which of the three layouts a browser gets: TV (Android TV app), PC (Windows app), or phone / tablet (Android app).
export type Layout = 'tv' | 'pc' | 'mobile';

const LAYOUT_KEY = 'solapuri.layout';
/** A PC window narrower than this shows the phone layout. */
export const NARROW_PX = 600;

const TV_UA =
  /smart-?tv|smarttv|web0s|netcast|hbbtv|vidaa|bravia|google ?tv|android ?tv|\baft[a-z]+\b|crkey|apple ?tv|roku|viera|hisense|\bdtv\b|xbox|playstation|tv ?bro|puffin.*tv|mibox|mitv|chromecast|\btv\b|tizen.+\btv\b/i;
const HANDHELD_UA = /android|iphone|ipad|ipod|mobile|silk|kindle|windows phone/i;

export function detectLayout(ua: string, touchPoints: number, width: number): Layout {
  if (TV_UA.test(ua)) return 'tv';
  if (/iphone|ipad|ipod/i.test(ua)) return 'mobile';
  // Android without a touch screen is a TV box whose browser does not say so.
  if (/android/i.test(ua)) return touchPoints > 0 ? 'mobile' : 'tv';
  // iPads ask for the desktop site: a "Mac" with a touch screen.
  if (/macintosh/i.test(ua) && touchPoints > 1) return 'mobile';
  if (HANDHELD_UA.test(ua) || width < NARROW_PX) return 'mobile';
  return 'pc';
}

export type LayoutChoice = Layout | 'auto';

const isLayout = (v: unknown): v is Layout => v === 'tv' || v === 'pc' || v === 'mobile';

export function layoutChoice(): LayoutChoice {
  try {
    const saved = localStorage.getItem(LAYOUT_KEY);
    return isLayout(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

/** The user's own choice (Settings, or ?layout=tv|pc|mobile|auto in the address) wins over what was detected. */
export function chooseLayout(choice: LayoutChoice): void {
  try {
    if (choice === 'auto') localStorage.removeItem(LAYOUT_KEY);
    else localStorage.setItem(LAYOUT_KEY, choice);
  } catch {
    // Storage is off: the address below still carries the choice.
  }
  location.replace(`${location.pathname}?layout=${choice}`);
}

export function currentLayout(): Layout {
  const asked = new URLSearchParams(location.search).get('layout');
  if (isLayout(asked) || asked === 'auto') {
    try {
      if (asked === 'auto') localStorage.removeItem(LAYOUT_KEY);
      else localStorage.setItem(LAYOUT_KEY, asked);
    } catch {
      // ignore
    }
    if (asked !== 'auto') return asked;
  }
  const choice = layoutChoice();
  return choice === 'auto' ? detectLayout(navigator.userAgent, navigator.maxTouchPoints ?? 0, window.innerWidth) : choice;
}

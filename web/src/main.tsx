import { currentLayout, detectLayout, layoutChoice, NARROW_PX } from './device';

// Missing on http pages, which is how this website is normally opened (net.ts).
if (!crypto.randomUUID) {
  crypto.randomUUID = () => {
    const b = crypto.getRandomValues(new Uint8Array(16));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    const hex = Array.from(b, (n) => n.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  };
}

const layout = currentLayout();
document.documentElement.dataset.layout = layout;

const start = {
  tv: () => import('./tv/main'),
  pc: () => import('./pc/main'),
  mobile: () => import('./mobile/main'),
}[layout];

start().catch((err: unknown) => {
  console.error(err);
  const root = document.getElementById('root');
  if (root) root.textContent = 'Solapuri Streams could not start. Check the internet connection and reload the page.';
});

// A PC window made narrow (or wide again) gets the layout that fits. A reload, because each layout has its own styles.
if (layoutChoice() === 'auto' && layout !== 'tv') {
  const fits = window.matchMedia(`(min-width: ${NARROW_PX}px)`);
  let timer = 0;
  const check = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (detectLayout(navigator.userAgent, navigator.maxTouchPoints ?? 0, window.innerWidth) !== layout) location.reload();
    }, 800);
  };
  if (fits.addEventListener) fits.addEventListener('change', check);
}

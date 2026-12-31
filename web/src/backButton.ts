// Browsers turn the Back button of a remote or phone into "previous page". The app keeps pages of its own in front
// and hands Back to the screen that is open (as the Back key the TV code already knows).
const BACK_KEY = 461;
/** More than one: browsers skip a page that was added without a key or tap since, and Back can be pressed several times in a row. */
const PAGES = 6;

let leaving = false;

export function sendBackKey(): void {
  const target = document.activeElement ?? document.body;
  for (const type of ['keydown', 'keyup']) {
    const e = new KeyboardEvent(type, { key: 'GoBack', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: () => BACK_KEY });
    target.dispatchEvent(e);
  }
}

/** `page`: how many of the app's pages Back can still use; `all`: how many lie before this one, with those that browsers skip. */
interface Mark {
  solapuri: 'app' | 'start';
  page: number;
  all: number;
}
const here = (): Mark => (history.state?.solapuri ? { page: 0, all: 0, ...history.state } : { solapuri: 'start', page: 0, all: 0 });

export function installBackButton(onBack: () => void = sendBackKey): void {
  const fill = () => {
    if (leaving) return;
    for (let { page, all } = here(); page < PAGES; ) history.pushState({ solapuri: 'app', page: ++page, all: ++all } satisfies Mark, '');
  };
  fill();
  let first = true;
  const used = () => {
    // Pages from before the first key or tap may be skipped, so all are added again then.
    if (first) history.replaceState({ solapuri: 'start', page: 0, all: here().all } satisfies Mark, '');
    first = false;
    fill();
  };
  window.addEventListener('pointerdown', used, true);
  window.addEventListener('keydown', (e) => e.isTrusted && used(), true);
  window.addEventListener('popstate', () => {
    if (leaving) return;
    if (here().page === 0) fill();
    onBack();
  });
}

/** Leaves the app: closes the tab where the browser allows it, otherwise goes back to the page before. */
export function leaveApp(): void {
  leaving = true;
  window.close();
  setTimeout(() => history.go(-Math.min(here().all + 1, history.length - 1)), 150);
}

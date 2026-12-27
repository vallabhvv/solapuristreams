// Browsers turn the Back button of a remote or phone into "previous page". The app keeps one page of its own in front
// and hands Back to the screen that is open (as the Back key the TV code already knows).
const BACK_KEY = 461;

let leaving = false;

export function sendBackKey(): void {
  const target = document.activeElement ?? document.body;
  for (const type of ['keydown', 'keyup']) {
    const e = new KeyboardEvent(type, { key: 'GoBack', bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: () => BACK_KEY });
    target.dispatchEvent(e);
  }
}

export function installBackButton(onBack: () => void = sendBackKey): void {
  const arm = () => {
    if (!leaving && history.state?.solapuri !== 'app') history.pushState({ solapuri: 'app' }, '');
  };
  arm();
  // Some browsers skip pages added before the first key or tap, so it is added again then.
  const again = () => {
    window.removeEventListener('pointerdown', again, true);
    window.removeEventListener('keydown', again, true);
    history.replaceState({ solapuri: 'start' }, '');
    arm();
  };
  window.addEventListener('pointerdown', again, true);
  window.addEventListener('keydown', again, true);
  window.addEventListener('popstate', () => {
    if (leaving) return;
    arm();
    onBack();
  });
}

/** Leaves the app: closes the tab where the browser allows it, otherwise goes back to the page before. */
export function leaveApp(): void {
  leaving = true;
  window.close();
  setTimeout(() => history.go(-Math.min(3, history.length - 1)), 150);
}

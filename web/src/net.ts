// How the web app reaches playlist servers: always straight from the viewer's browser. Nothing goes through this website,
// so its server pays for the page only. In return the browser's rules apply (see whyNot).

export const WEB_VERSION = '1.0.2';
/** The licence of the PC layout (AGPL-3.0) asks for this: visitors can get the code of the version they use (server/pack.mjs). */
export const SOURCE_CODE = '/solapuri-streams-web-source.zip';

export const isTv = (): boolean => document.documentElement.dataset.layout === 'tv';

const originOf = (url: string): string => {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
};

/** Servers whose lists a page may not read. */
const unreadable = new Set<string>();
const isReadable = (url: string): boolean => !unreadable.has(originOf(url));

// Many providers allow websites to read their lists, but hand the streams to other servers that do not. Only the browser's
// own player works with those. Remembered, so that every channel after the first starts at once.
const REFUSED = 'solapuri.refused-streams';
function refusedStreams(): string[] {
  try {
    return JSON.parse(localStorage.getItem(REFUSED) ?? '[]') as string[];
  } catch {
    return [];
  }
}
export const canReadStreams = (url: string): boolean => !refusedStreams().includes(originOf(url));
export function noteStreams(url: string, ok: boolean): void {
  const origin = originOf(url);
  if (!origin || canReadStreams(url) === ok) return;
  const others = refusedStreams().filter((o) => o !== origin);
  try {
    localStorage.setItem(REFUSED, JSON.stringify(ok ? others : [...others, origin]));
  } catch {
    // no storage: asked again next time
  }
}

// The https page asks everything over https, also what a playlist calls http (Content-Security-Policy in deploy/nginx.conf):
// a browser would block it otherwise. A server without https can only be used on the http page. That one has a name of its own,
// because browsers turn http into https by themselves wherever https works.
const overHttps = (url: string): boolean => location.protocol === 'https:' && /^http:\/\/(?!localhost[:/]|127\.)/i.test(url);
const httpSite = (): string => `http://${location.host.replace(/^[^.]+/, '$&-http')}`;
const httpPage = (): string => `Your provider does not answer over https, and this secure page may not use http. Open ${httpSite()} and add it there.`;

const withHttps = new Map<string, Promise<boolean>>();
function hasHttps(url: string): Promise<boolean> {
  const origin = originOf(url);
  let answer = withHttps.get(origin);
  if (!answer) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 8000);
    answer = fetch(`${origin}/`, { method: 'HEAD', mode: 'no-cors', credentials: 'omit', signal: stop.signal }).then(() => true, () => false).then((ok) => {
      clearTimeout(timer);
      if (!ok) withHttps.delete(origin);
      return ok;
    });
    withHttps.set(origin, answer);
  }
  return answer;
}

/** A way to the http page, in every layout. */
function offerHttpSite(): void {
  if (typeof document === 'undefined' || document.querySelector('.http-site')) return;
  const note = document.createElement('div');
  note.className = 'http-site';
  note.setAttribute('role', 'alert');
  note.style.cssText = 'position:fixed;z-index:2147483646;left:50%;bottom:88px;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 32px);box-sizing:border-box;display:flex;align-items:center;gap:14px;padding:12px 16px;border-radius:16px;background:#2a2733;color:#f1eff4;box-shadow:0 8px 30px rgba(0,0,0,.5);font-size:15px';
  const link = document.createElement('a');
  link.href = httpSite();
  link.textContent = 'Open the http page';
  link.style.cssText = 'flex-shrink:0;padding:8px 14px;border-radius:999px;background:#a48fd8;color:#17131f;font-weight:600;text-decoration:none';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '\u2715';
  close.setAttribute('aria-label', 'Close');
  close.style.cssText = 'flex-shrink:0;border:0;padding:8px;background:none;color:inherit;font:inherit;cursor:pointer';
  close.onclick = () => note.remove();
  note.append('This provider only works on our http page.', link, close);
  document.body.append(note);
}

/** The provider works, but does not let websites read its answers (no CORS permission). */
export class ProviderBlocksWebsites extends Error {}

async function whyNot(url: string): Promise<Error> {
  const advice = typeof document === 'undefined' ? '' : isTv()
    ? ' Ask your provider to allow web players, or use the Solapuri Streams TV app.'
    : ' Download its playlist file (M3U) and add that file here instead.';
  const blocked = () => new ProviderBlocksWebsites(`Your provider does not allow websites to read its lists.${advice}`);
  if (!isReadable(url)) return blocked();
  // Without asking to read the answer, the browser only says whether there was one.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    await fetch(url, { mode: 'no-cors', credentials: 'omit', signal: stop.signal });
    unreadable.add(originOf(url));
    report(`LIST REFUSED for websites: ${new URL(url).pathname.split('/').pop()}`);
    return blocked();
  } catch {
    return new Error(navigator.onLine === false ? 'No internet connection' : 'Unable to reach the playlist server. Check your internet connection and the address.');
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

/** fetch for playlist servers, with a plain reason when the browser refuses. */
export async function openDirect(url: string, init: RequestInit = {}): Promise<Response> {
  if (overHttps(url) && !(await hasHttps(url))) {
    offerHttpSite();
    throw new Error(httpPage());
  }
  try {
    const res = await fetch(url, { credentials: 'omit', ...init });
    unreadable.delete(originOf(url));
    return res;
  } catch (err) {
    throw err instanceof TypeError ? await whyNot(url) : err;
  }
}

/** While the page is tried at home (Start-Web.cmd), the reason also goes to logs/playback.log there. Never online. */
export function report(text: string, url?: string): void {
  if (!/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname)) return;
  const layout = typeof document === 'undefined' ? '' : document.documentElement.dataset.layout;
  const browser = /(Firefox|Edg|OPR|SamsungBrowser|CriOS|Chrome|Version)\/[\d.]+/.exec(navigator.userAgent)?.[0] ?? '';
  // With the address, the server on this PC can find out more (server/check.mjs). It does not write it down.
  const body = JSON.stringify({ text: `[${WEB_VERSION} ${layout} ${browser} ${location.protocol}] ${text.replace(/https?:\S+/g, '')}`, url });
  // The page hides its address everywhere else; here the server checks that the note comes from its own page.
  void fetch('/note', { method: 'POST', body, referrerPolicy: 'same-origin' }).catch(() => {});
}

/** What to tell when no player could open a stream. `tried` holds one line per player; it never contains the address. */
export function whyNotPlaying(url: string, tried: string[]): string {
  const reason = reasonFor(url, tried);
  // The kind of address, not the address.
  const kind = [new URL(url, location.href).protocol, /\/(live|movie|series|timeshift)\//.exec(url)?.[1] ?? 'other', /\.(\w{2,5})(?:$|\?)/.exec(url)?.[1] ?? 'no ending'].join(' ');
  report(`FAILED (${kind}) ${reason}`, url);
  if (overHttps(url)) void hasHttps(url).then((ok) => ok || offerHttpSite());
  return reason;
}

function reasonFor(url: string, tried: string[]): string {
  if (/^(?!https?:)[a-z][\w+.-]*:\/\//i.test(url)) return 'Browsers cannot play this kind of address (RTSP, RTMP, UDP). The Solapuri Streams app can.';
  const details = tried.map((t) => t.replace(/https?:\S+/g, '')).join(' · ');
  const status = /HTTP (\d{3})/.exec(details)?.[1];
  let reason = 'This browser does not know the picture or sound format of this stream. The Solapuri Streams app can play it.';
  if (status) reason = `Your provider refused this stream (HTTP ${status}). Often the account is in use on another device, or the channel is off.`;
  else if (/protected \(DRM\)/.test(details)) reason = 'This stream is protected (DRM) and cannot be played in a browser.';
  else if (/web page/.test(details)) reason = 'Your provider sent a message instead of the stream. Often the account has ended or is in use on another device.';
  else if (/refused for websites/.test(details)) {
    reason = 'Your provider sends this stream from a server that does not allow websites, and the browser\'s own player could not open it either. The Solapuri Streams app can play it.';
  } else if (/timed out/.test(details)) reason = 'Your provider did not send this stream in time.';
  return `${reason} [${details}]`;
}

/** For browsers that cannot save a file here: a video they can play opens in the new tab first. */
export function openFile(url: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.download = '';
  a.click();
}

/** Plays with sound; where the browser only allows silent autoplay, the sound comes with the first tap or key. */
export async function playVideo(video: HTMLVideoElement, onSilent?: (silent: boolean) => void): Promise<void> {
  try {
    await video.play();
  } catch (err) {
    if (!(err instanceof DOMException) || err.name !== 'NotAllowedError' || video.muted) throw err;
    video.muted = true;
    onSilent?.(true);
    const restore = () => {
      window.removeEventListener('pointerdown', restore, true);
      window.removeEventListener('keydown', restore, true);
      video.muted = false;
      onSilent?.(false);
    };
    window.addEventListener('pointerdown', restore, true);
    window.addEventListener('keydown', restore, true);
    await video.play();
  }
}

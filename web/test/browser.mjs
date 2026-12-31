// Drives a real (headless) Edge or Chrome for the layout tests, without any package.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PROGRAM = [
  process.env.BROWSER, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
].find((p) => p && existsSync(p));

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEYS = {
  Enter: [13, '\r'], Escape: [27], Backspace: [8], Tab: [9], ArrowLeft: [37], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40], PageUp: [33], PageDown: [34], GoBack: [461],
};

export async function openBrowser({ width, height, ua, touch = false, scale = 1, shots, args = [] }) {
  const profile = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'solapuri-web-'));
  // BROWSER=<electron.exe>: the engine of an old TV (Electron 4 is Chromium 69, 6 is 76, 10 is 85, 11 is 87).
  const old = /electron(\.exe)?$/i.test(PROGRAM);
  const child = spawn(PROGRAM, [
    ...(old ? [fileURLToPath(new URL('./old-engine', import.meta.url))] : ['--headless=new']), '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${width},${height}`, '--autoplay-policy=no-user-gesture-required',
    '--no-first-run', '--no-default-browser-check', '--mute-audio', '--disable-features=msSmartScreenProtection,OptimizationHints,Translate',
    // Nothing of its own on the disk: a busy hard disk makes the first start of a profile very slow.
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--disable-breakpad', '--no-pings', '--disk-cache-size=1', ...args, ...(old ? [] : ['about:blank']),
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error(`The browser did not start: ${text}`)), 60_000);
    child.stderr.on('data', (d) => {
      text += d;
      const m = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(text);
      if (m) (clearTimeout(timer), resolve(`http://127.0.0.1:${m[1]}`));
    });
  });
  // MEMORY=1: a private window. What the page saves stays in memory, so a busy disk does not decide the test.
  let context;
  if (process.env.MEMORY && !old) {
    const own = new WebSocket((await (await fetch(`${address}/json/version`)).json()).webSocketDebuggerUrl);
    await new Promise((res, rej) => ((own.onopen = res), (own.onerror = rej)));
    const ask = (id, method, params) => new Promise((res) => { own.addEventListener('message', ({ data }) => { const m = JSON.parse(data); if (m.id === id) res(m.result); }); own.send(JSON.stringify({ id, method, params })); });
    const { browserContextId } = await ask(1, 'Target.createBrowserContext', {});
    context = browserContextId;
    await ask(2, 'Target.createTarget', { url: 'about:blank#memory', browserContextId, width, height });
  }
  const pages = (await (await fetch(`${address}/json/list`)).json()).filter((t) => t.type === 'page');
  const page = pages.find((t) => t.url.endsWith('#memory')) ?? pages[0];
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = rej)));

  let seq = 0;
  const waiting = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) return waiting.get(m.id)?.(m);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    return undefined;
  };
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = ++seq;
      // Now and then a browser without a window never answers, mostly for a picture.
      const late = setTimeout(() => rej(new Error(`: no answer`)), 60_000);
      waiting.set(id, (m) => (clearTimeout(late), waiting.delete(id), m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params: context && method === 'Browser.setDownloadBehavior' ? { ...params, browserContextId: context } : params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  if (ua) await send('Emulation.setUserAgentOverride', { userAgent: ua });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: touch });
  if (touch) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n  in: ${expression.slice(0, 160)}`);
    return r.result.value;
  };

  const b = {
    errors,
    send,
    js,
    async goto(url) {
      const loaded = new Promise((r) => {
        const old = ws.onmessage;
        ws.onmessage = (e) => (old(e), JSON.parse(e.data).method === 'Page.loadEventFired' && ((ws.onmessage = old), r()));
      });
      await send('Page.navigate', { url });
      await loaded;
    },
    async until(what, expression, ms = 15_000) {
      const end = Date.now() + ms * (Number(process.env.SLOW) || 1);
      for (;;) {
        const value = await js(`(async () => { const v = await (${expression}); return v instanceof Node ? true : v; })()`).catch(() => null);
        if (value) return value;
        if (Date.now() > end) {
          await b.shot(`failed-${what.replace(/\W+/g, '-').slice(0, 40)}`);
          throw new Error(`Did not happen: ${what}`);
        }
        await sleep(120);
      }
    },
    /** Finds a visible element by CSS selector, or by its exact (then partial) text. */
    find: (target, inside = 'body') => `(() => {
      const t = ${JSON.stringify(target)}, root = document.querySelector(${JSON.stringify(inside)}) ?? document.body;
      const seen = (e) => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return r.width > 0 && r.height > 0 && x > 0 && y > 0 && x < innerWidth && y < innerHeight && getComputedStyle(e).visibility !== 'hidden'; };
      if (/^[.#[]/.test(t)) return [...root.querySelectorAll(t)].find(seen);
      const all = [...root.querySelectorAll('button,a,[role],label,h1,h2,h3,b,small,span,div,p,input')].filter(seen);
      const label = (e) => (e.getAttribute('aria-label') || e.innerText || '').trim();
      return all.filter((e) => label(e) === t).pop() ?? all.filter((e) => label(e).includes(t)).sort((a, b) => label(b).length - label(a).length).pop();
    })()`,
    async click(target, { inside, button = 'left', count = 1 } = {}) {
      const at = await b.until(`see "${target}"`, `(async () => { const at = () => { const e = ${b.find(target, inside)}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }; const moving = () => { const e = ${b.find(target, inside)}; return document.getAnimations?.().some((a) => a.playState === 'running' && a.effect.getComputedTiming().endTime !== Infinity && a.effect.target?.contains(e)); }; const a = at(); if (!a || moving()) return null; await new Promise((r) => setTimeout(r, 60)); const z = at(); return z && !moving() && Math.abs(a.x - z.x) + Math.abs(a.y - z.y) < 1 ? z : null; })()`);
      if (touch && button === 'left') {
        for (let i = 0; i < count; i++) {
          await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
          await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        }
      } else {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
        for (let i = 1; i <= count; i++) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, ...at, button, clickCount: i });
      }
      await sleep(150);
    },
    async hold(target, { inside, ms = 700 } = {}) {
      const at = await b.until(`see "${target}"`, `(() => { const e = ${b.find(target, inside)}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await sleep(ms);
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(200);
    },
    async type(text) {
      // Chromium 69 has no insertText.
      await send('Input.insertText', { text }).catch(async () => {
        for (const c of text) await send('Input.dispatchKeyEvent', { type: 'char', text: c });
      });
    },
    async fill(target, text, inside) {
      await b.click(target, { inside });
      await b.type(text);
      await sleep(80);
    },
    async key(name, { times = 1, hold = 40, gap = 160 } = {}) {
      const [code, text] = KEYS[name] ?? [name.toUpperCase().charCodeAt(0), name];
      for (let i = 0; i < times; i++) {
        await send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key: name, code: name, text, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
        await sleep(hold);
        await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
        await sleep(gap);
      }
    },
    /** Does what opens the file window, and picks this file in it. */
    async pickFile(file, action) {
      await send('Page.setInterceptFileChooserDialog', { enabled: true });
      const opened = new Promise((r) => {
        const old = ws.onmessage;
        ws.onmessage = (e) => (old(e), JSON.parse(e.data).method === 'Page.fileChooserOpened' && ((ws.onmessage = old), r(JSON.parse(e.data).params)));
      });
      await action();
      const input = await Promise.race([opened, sleep(10_000)]);
      if (!input) throw new Error('No file window opened.');
      await send('DOM.setFileInputFiles', { files: [file], backendNodeId: input.backendNodeId });
      await sleep(200);
    },
    /** The tone that is heard, in Hz. Only where the page plays the data itself, not the browser's own player. */
    tone: () => js(`(async () => {
      const v = [...document.querySelectorAll('video')].find((x) => x.videoWidth);
      const c = window.__sound ??= new AudioContext();
      await c.resume();
      const from = c.createMediaStreamSource(v.captureStream()), look = c.createAnalyser();
      look.fftSize = 8192;
      from.connect(look);
      await new Promise((r) => setTimeout(r, 900));
      const d = new Float32Array(look.frequencyBinCount);
      look.getFloatFrequencyData(d);
      from.disconnect();
      const top = d.indexOf(Math.max(...d.subarray(1)));
      return d[top] < -90 ? 0 : (top * c.sampleRate) / look.fftSize;
    })()`),
    /** A finger that moves from one place to another. */
    async swipe(from, to, steps = 8) {
      const at = (i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
      for (let i = 1; i <= steps; i++) {
        await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(i)] });
        await sleep(30);
      }
      // Rests before it lifts: after a throw Chrome itself swallows the next tap.
      await sleep(200);
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    },
    /** True once sound is really decoded, not only a silent picture. */
    sounding: (ms = 12_000) => b.until('there is sound', `[...document.querySelectorAll('video')].some((v) => v.videoWidth && !v.paused && v.currentTime > 1 && v.webkitAudioDecodedByteCount > 0)`, ms),
    /** True once a video on the page really moves forward and has a picture. */
    playing: (ms = 20_000) =>
      b.until('video plays', `(async () => { const v = [...document.querySelectorAll('video')].find((x) => x.videoWidth && !x.paused); if (!v) return false; const a = v.currentTime; await new Promise((r) => setTimeout(r, 400)); return v.currentTime > a + 0.1; })()`, ms),
    async shot(name) {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      const { data } = await Promise.race([send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }), sleep(15_000).then(() => ({}))]).catch(() => ({}));
      if (data) writeFileSync(path.join(shots, `${name}.jpg`), Buffer.from(data, 'base64'));
    },
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(5000)]);
      ws.close();
      await Promise.race([new Promise((r) => (child.exitCode === null ? child.once('exit', r) : r())), sleep(8000)]);
      child.kill();
      for (let i = 0; i < 10; i++) {
        try {
          rmSync(profile, { recursive: true, force: true });
          break;
        } catch {
          await sleep(200);
        }
      }
      // Electron makes these empty folders for the user, whatever it is told. rmdir leaves a folder with anything in it.
      for (const d of old ? ['Electron/Dictionaries', 'Electron/logs', 'Electron', 'old-engine/Dictionaries', 'old-engine'] : []) {
        try {
          rmdirSync(path.join(process.env.APPDATA ?? profile, d));
        } catch {
          // Not there, or in use.
        }
      }
    },
  };
  return b;
}

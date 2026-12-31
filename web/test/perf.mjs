// Speed with a huge playlist, on a processor slowed down as on a TV or phone. The middle value of the runs is printed. Two builds can
// only be compared when they were measured one after the other, on a quiet PC.
//   node test/perf.mjs <tv|mobile|pc> [app folder] [channels] [runs]        SHOTS=<folder> for pictures
import { openBrowser, sleep } from './browser.mjs';
import { startProvider } from './mock-provider.mjs';

const { createServer, loadFiles } = await import('../server/server.mjs');
const [layout = 'tv', folder, n = '100000', runs = '3'] = process.argv.slice(2);
const CHANNELS = Number(n);
const UA = {
  tv: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/94.0.4606.31 TV Safari/537.36',
  mobile: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
};
const SCREEN = { tv: { width: 1920, height: 1080 }, mobile: { width: 390, height: 844, scale: 2, touch: true }, pc: { width: 1440, height: 860 } }[layout];
const SLOWER = { tv: 6, mobile: 4, pc: 4 }[layout];
/** A slow mobile network, for the first visit. */
const NETWORK = { offline: false, latency: 150, downloadThroughput: (1.6e6 / 8), uploadThroughput: (0.75e6 / 8) };
const PROBE = `window.__long = []; try { new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] }); } catch {}`;
const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const now = () => performance.now();

async function once() {
  const provider = await startProvider({ channels: CHANNELS, movies: CHANNELS / 2, host: 'provider.test' });
  const app = createServer(loadFiles(folder));
  const port = await new Promise((r) => app.listen(0, '127.0.0.1', () => r(app.address().port)));
  const page = `http://web.test:${port}/`;
  const b = await openBrowser({ ...SCREEN, ua: UA[layout], shots: process.env.SHOTS, args: ['--host-resolver-rules=MAP *.test 127.0.0.1'] });
  const m = {};
  const longest = async () => Math.max(0, ...(await b.js('window.__long.splice(0)')));
  const heap = async () => (await b.send('HeapProfiler.collectGarbage'), Math.round((await b.send('Runtime.getHeapUsage')).usedSize / 1048576));
  const until = async (what, expression, ms = 120_000) => {
    const t = now();
    for (; now() - t < ms; await sleep(15)) if (await b.js(`Boolean(${expression})`).catch(() => false)) return Math.round(now() - t);
    await b.shot(`perf-failed-${layout}`);
    throw new Error(`Did not happen: ${what}`);
  };
  /** Runs `act` in the page and counts until `seen` is drawn. */
  const react = (act, seen, ms = 8000) =>
    b.js(`new Promise((done) => { const t = performance.now(); ${act}; const look = () => ((${seen}) ? requestAnimationFrame(() => done(Math.round(performance.now() - t))) : performance.now() - t > ${ms} ? done(${ms}) : requestAnimationFrame(look)); look(); })`);
  /** The PC layout does not list 100,000 channels at once: a category is picked. */
  const pickGroup = async () => {
    await until('the guide', `/Channel \\d|Too Many Channels/.test(document.body.innerText)`);
    if (!(await b.js(`document.body.innerText.includes('Too Many Channels')`))) return;
    await b.click('BIG');
    await b.click('News');
    await until('channels', `/Channel \\d/.test(document.body.innerText)`);
  };
  const introOver = `!document.querySelector('.brand-intro')`;
  const form = { tv: `document.querySelector('[data-modal-scope="add-playlist"]')`, mobile: `document.querySelector('.m-add')`, pc: `document.querySelector('[title="Settings"]')` }[layout];
  const home = { tv: `document.querySelector('[data-row]')`, mobile: `document.body.innerText.replace(/[^\\dA-Za-z]/g, '').includes('${CHANNELS}channels')`, pc: form }[layout];
  try {
    await b.send('HeapProfiler.enable');
    await b.send('Network.enable');
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
    await b.send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
    if (layout !== 'tv') await b.send('Network.emulateNetworkConditions', NETWORK);
    const t0 = now();
    await b.goto(page);
    await until('the first screen', form);
    m['First visit until the first screen, ms'] = Math.round(now() - t0);
    await b.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

    // The playlist, typed in as a viewer does.
    if (layout !== 'pc') await until('the start animation ends', introOver);
    const set = (el, text) => b.js(`(() => { const e = ${el}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    if (layout === 'pc') {
      await b.click('[title="Settings"]');
      await b.click('+ Add Playlist');
      await sleep(600);
      await b.click('Xtream Codes');
      for (const [hint, text] of [['My IPTV Provider', 'Big'], ['http://provider.com:8080', provider.url], ['username', 'demo'], ['password', 'demo']]) await b.fill(`[placeholder="${hint}"]`, text);
    } else {
      const boxes = layout === 'tv' ? [provider.url, 'demo', 'demo', 'Big'] : ['Big', provider.url, 'demo', 'demo'];
      for (const [i, text] of boxes.entries()) await set(`document.querySelectorAll('${layout === 'tv' ? '[data-modal-scope="add-playlist"] input.tv-focusable' : '.m-field input'}')[${i}]`, text);
    }
    await sleep(300);
    await longest();
    const t1 = now();
    if (layout === 'pc') await b.key('Enter');
    else await b.js(`document.querySelector('${layout === 'tv' ? '[data-modal-scope="add-playlist"]' : '.m-add'} button[type=submit]').click()`);
    if (layout === 'pc') {
      for (let i = 0; i < 1500 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
      await sleep(3000);
      await b.click('✕');
      await b.click('Live TV', { inside: '.title-bar' });
      await pickGroup();
    } else await until('the playlist', home);
    m['Adding the playlist, s'] = Math.round((now() - t1) / 100) / 10;
    m['Adding: longest freeze, ms'] = await longest();
    await sleep(6000);
    m['Reading the guide: longest freeze, ms'] = await longest();

    // The next start, with everything saved.
    // Straight from page to page: a private window forgets everything while no page of the website is open.
    if (!process.env.MEMORY) await b.goto('about:blank');
    const t2 = now();
    await b.js('window.__old = true');
    await b.send('Page.navigate', { url: page });
    // A TV can start with the last channel in full screen: then until that channel is opened.
    await until('the first screen of the next start', `!window.__old && (${home}${layout === 'tv' ? ` || [...document.querySelectorAll('video')].some((v) => v.src)` : ''})`);
    m['Next start until the first screen, ms'] = Math.round(now() - t2);
    if (layout !== 'pc') {
      await until('the start animation ends', introOver);
      m['Next start until it can be used (start animation), ms'] = Math.round(now() - t2);
    }
    await sleep(3000);
    m['Next start: longest freeze, ms'] = await longest();
    m['Memory after the start, MB'] = await heap();
    await b.shot(`perf-${layout}-start`);

    if (layout === 'tv') {
      await b.key('Escape', { times: 2, gap: 500 });
      await until('the guide', `document.querySelector('.tv-grid')`);
      await sleep(800);
      await longest();
      // A held key.
      const key = (type, code, name) => b.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
      const from = await b.js(`document.querySelector('[data-marked-name]')?.innerText`);
      const t = now();
      let steps = 0;
      while (now() - t < 4000) (await key('rawKeyDown', 40, 'ArrowDown'), steps++, await sleep(25));
      await key('keyUp', 40, 'ArrowDown');
      m['Held Down in the guide: steps a second'] = Math.round(steps / 4);
      m['Held Down in the guide: longest freeze, ms'] = await longest();
      await sleep(400);
      if ((await b.js(`document.querySelector('[data-marked-name]')?.innerText`)) === from) throw new Error('the guide did not move');
      m['OK on a channel until the app reacts, ms'] = await react(`const g = document.querySelector('.tv-grid'), k = (type) => { const e = new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true }); Object.defineProperty(e, 'keyCode', { get: () => 13 }); g.dispatchEvent(e); }; k('keydown'); k('keyup')`, `[...document.querySelectorAll('[data-marked-name]')].some((x) => x.innerText.includes('▶'))`);
      for (let i = 0; i < 4 && !(await b.js(`Boolean(document.querySelector('[data-nav-id="search"]'))`)); i++) await b.key('ArrowLeft', { gap: 700 });
      await b.js(`document.querySelector('[data-nav-id="search"]').click()`);
      await until('search', `document.querySelector('input[placeholder^="Search"]')`);
    }
    if (layout === 'mobile') {
      await b.click('Live TV', { inside: '.m-nav' });
      await b.click('All channels');
      await until('channels', `document.querySelectorAll('.m-channel').length > 5`);
      await sleep(800);
      await longest();
      await b.js(`new Promise((done) => { const e = [...document.querySelectorAll('.m-layer:not([inert]) .m-scroll')].pop(); let i = 0; const go = () => (e.scrollTop += 900, ++i < 120 ? requestAnimationFrame(go) : done()); go(); })`);
      m['Scrolling through the list: longest freeze, ms'] = await longest();
      await sleep(500);
      m['Tap on a channel until the app reacts, ms'] = await react(`[...document.querySelectorAll('.m-layer:not([inert]) .m-channel')][4].click()`, `document.querySelector('.m-channel.is-on')`);
      await b.click('Search', { inside: '.m-nav' });
      await until('search', `document.querySelector('.m-search input')`);
    }
    if (layout === 'pc') {
      if (!(await b.js(`Boolean(document.querySelector('.guide-panel.visible'))`))) await b.click('Live TV', { inside: '.title-bar' });
      await pickGroup();
      await sleep(1500);
      await longest();
      const wheel = (deltaY) => b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 900, y: 650, deltaX: 0, deltaY });
      for (let i = 0; i < 80; i++) (await wheel(900), await sleep(16));
      m['Scrolling through the guide: longest freeze, ms'] = await longest();
      await sleep(800);
    }
    const input = { tv: `document.querySelector('input[placeholder^="Search"]')`, mobile: `document.querySelector('.m-search input')`, pc: `document.querySelector('.title-bar-search-input')` }[layout];
    // Title 49,xxx: far down the list. Each letter counts until a title with all of it is shown.
    const found = [];
    const letters = [];
    await b.js(`${input}.focus()`);
    for (const [i, text] of ['Test Movie', 'Test Movie 4', 'Test Movie 49', 'Test Movie 499'].entries()) {
      const type = `const e = ${input}; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(text)}); e.dispatchEvent(new Event('input', { bubbles: true }))`;
      // Counts results that were not on the screen before.
      await b.js(`window.__before = document.body.innerText`);
      const took = await react(type, `document.body.innerText !== window.__before && /${text} ?\\d* [(]/i.test(document.body.innerText)`);
      (i ? letters : found).push(took);
      await sleep(900);
    }
    m['Search: the first results, ms'] = found[0];
    m['Search: results after one more letter, ms'] = mid(letters);
    m['Search: longest freeze, ms'] = await longest();
    await b.shot(`perf-${layout}-search`);
    m['Memory at the end, MB'] = await heap();
    if (process.env.ERRORS && b.errors.length) console.log(b.errors.slice(0, 5).join('\n'));
  } finally {
    await b.close();
    app.closeAllConnections();
    app.close();
    provider.close();
  }
  return m;
}

console.log(`${folder ?? 'dist'}: ${layout}, ${CHANNELS.toLocaleString('en')} channels, ${(CHANNELS / 2).toLocaleString('en')} movies, processor ${SLOWER} times slower`);
const all = [];
for (let i = 0; i < Number(runs); i++) await once().then((m) => all.push(m), (err) => console.log(`run ${i + 1} failed: ${err.message}`));
for (const k of Object.keys(all[0] ?? {})) console.log(`${k.padEnd(56)} ${mid(all.map((m) => m[k]))}   (${all.map((m) => m[k]).join(', ')})`);
process.exit(all.length ? 0 : 1);

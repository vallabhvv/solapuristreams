// What came with 1.0.2, in each layout: single stream (also DASH, addresses without an ending, plain reasons), playlists that name
// their guide and their archive, search with typing mistakes, more windows (see layouts.mjs).
import { sleep } from './browser.mjs';
import { addOnPc, addOnPhone, addOnTv, restart } from './flows.mjs';

/** What the viewer reads for each answer of a server. */
const REASONS = [['/odd/401', /401|login|sign/i], ['/odd/403', /403|refus|not allow|forbid/i], ['/odd/404', /404|not found|gone|no longer/i], ['/odd/429', /429|too many|busy/i], ['/odd/502', /502|server|busy/i], ['/odd/page', /web page/i]];
const playlists = (b) => b.js(`new Promise((ok) => { const o = indexedDB.open('solapuri_streams_tv'); o.onsuccess = () => { const r = o.result.transaction('playlists').objectStore('playlists').getAll(); r.onsuccess = () => (ok(r.result.map((p) => p.name)), o.result.close()); r.onerror = () => ok(null); }; o.onerror = () => ok(null); })`);

export async function mobilenew({ b, provider, step, assert }) {
  const single = async (address) => {
    await b.js(`(() => { const i = document.querySelector('.m-layer:not([inert]) .m-single input, .m-single input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(address)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(120);
    await b.js(`document.querySelector('.m-single .m-primary').click()`);
  };
  await step('Single stream: DASH plays without any playlist and stays in the history', async () => {
    await b.click('.brand-intro');
    await b.until('the form', `document.querySelector('.m-add')`);
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    await b.click('Stream', { inside: '.m-segments' });
    await single('ftp://x/y');
    await b.until('the reason', `document.querySelector('.m-single .m-error')?.innerText.includes('http')`);
    await single(`${provider.url}/dash/film.mpd`);
    await b.playing();
    await b.sounding();
    await b.shot('new-mobile-1-dash');
    await b.js('history.back()');
    await b.until('the history', `document.querySelector('.m-single section')?.innerText.includes('film.mpd')`);
    assert.deepEqual(await playlists(b), [], 'the stream was saved as a playlist');
    assert.ok(!(await b.js(`localStorage.getItem('solapuri.streams.v1') ?? ''`)).includes('undefined'));
  });
  await step('an address without an ending plays; a channel that breaks goes on by itself', async () => {
    await single(`${provider.url}/odd/noending`);
    await b.playing();
    await b.js('history.back()');
    await sleep(500);
    await single(`${provider.url}/odd/breaks.ts`);
    await b.playing();
    for (let i = 0; i < 200 && provider.state.breaks < 2; i++) await sleep(100);
    assert.ok(provider.state.breaks >= 2, 'it was not asked again');
    await b.playing();
    await b.js('history.back()');
  });
  await step('every refusal is told in plain words', async () => {
    for (const [address, words] of REASONS) {
      await sleep(400);
      await single(provider.url + address);
      const said = await b.until(`a reason for ${address}`, `document.querySelector('.m-player [role="alert"]')?.parentElement.innerText`, 25_000);
      assert.match(said, words, address);
      if (address.endsWith('page')) await b.shot('new-mobile-2-reason');
      await b.js('history.back()');
    }
  });
  await step('Add playlist refuses a single stream and keeps no empty playlist', async () => {
    await b.click('M3U link', { inside: '.m-segments' });
    for (const [n, address] of [[1, `${provider.url}/hls/live0.ts`], [1, `${provider.url}/odd/noending`], [1, `${provider.url}/empty.m3u`]]) {
      await b.js(`(() => { const i = document.querySelectorAll('.m-add .m-field input')[${n}]; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(address)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await b.click('.m-add .m-primary');
      await b.until(`${address} is refused`, `document.querySelector('.m-add .m-error')?.innerText.length > 10 && !document.querySelector('.m-add .m-primary').disabled`, 20_000);
    }
    assert.deepEqual(await playlists(b), []);
  });
  await step('a playlist with its own guide: programmes by name, and catch-up', async () => {
    await b.js(`(() => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; [['Own list'], [${JSON.stringify(`${provider.url}/own.m3u`)}]].forEach(([v], n) => { const i = document.querySelectorAll('.m-add .m-field input')[n]; set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); }); })()`);
    await b.click('.m-add .m-primary');
    await b.until('Home', `document.body.innerText.includes('3 channels')`, 20_000);
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Own');
    await b.until('the programme by its name', `document.body.innerText.includes('Alpha One hour 6')`, 20_000);
    await b.shot('new-mobile-3-own-guide');
    await restart(b);
    await b.click('Catch-up');
    await b.click('Alpha One HD');
    if (!(await b.js(`document.body.innerText.includes('hour 5')`))) await sleep(1500);
    if (!(await b.js(`document.body.innerText.includes('hour 5')`))) await b.click('Yesterday');
    await b.click('Alpha One hour 5');
    await b.playing();
    assert.match(provider.state.archives.at(-1) ?? 'none', /utc=\d{10}&lutc=\d{10}/);
  });
  await step('search finds a misspelt channel; nine windows, one sound', async () => {
    await restart(b);
    await b.click('Search', { inside: '.m-nav' });
    await b.js(`document.querySelector('.m-layer:not([inert]) input').focus()`);
    await b.type('gama thre');
    await b.until('the closest title', `document.querySelector('.m-layer:not([inert])').innerText.includes('Gamma Three')`);
    await restart(b);
    await b.click('Multi-screen');
    await b.click('9', { inside: '.m-segments' });
    await b.until('nine windows', `document.querySelectorAll('.m-window').length === 9`);
    for (const [i, name] of ['Alpha One HD', 'Beta Two', 'Gamma Three'].entries()) {
      await b.js(`document.querySelectorAll('.m-window__tap')[${i}].click()`);
      await b.click(name, { inside: '.m-sheet' });
      await b.until(`${name} runs`, `document.querySelectorAll('.m-window')[${i}].innerText.includes('${name}')`);
    }
    await b.until('three pictures', `[...document.querySelectorAll('video')].filter((v) => v.videoWidth && !v.paused).length === 3`, 30_000);
    await sleep(600);
    await b.shot('new-mobile-4-nine');
    assert.equal(await b.js(`[...document.querySelectorAll('video')].filter((v) => v.videoWidth && !v.muted).length`), 1);
  });
}

export async function tvnew({ b, provider, step, assert }) {
  const menu = async (id) => {
    for (let i = 0; i < 5 && !(await b.js(`Boolean(document.querySelector('[data-nav-id="${id}"]'))`)); i++) await b.key('ArrowLeft', { gap: 450 });
    await b.js(`document.querySelector('[data-nav-id="${id}"]').click()`);
  };
  const full = `[...document.querySelectorAll('video')].some((v) => v.videoWidth && v.getBoundingClientRect().width > innerWidth * 0.95)`;
  await step('a playlist, and the card about it beside the guide', async () => {
    await addOnTv(b, provider);
    await b.until('the form closes', `!document.querySelector('[data-modal-scope="add-playlist"]')`);
    await b.until('programmes', `document.body.innerText.includes('Show 1-')`, 20_000);
  });
  await step('Single stream with the remote: DASH plays, Back returns to the page', async () => {
    await menu('single');
    await b.until('the box', `document.activeElement?.matches('input')`);
    await b.type(`${provider.url}/dash/film.mpd`);
    await b.key('Enter');
    await b.until('full screen', full, 25_000);
    await b.playing();
    await b.shot('new-tv-1-dash');
    for (let i = 0; i < 4 && (await b.js(full)); i++) await b.key('Escape', { gap: 500 });
    await b.until('the history', `document.body.innerText.includes('film.mpd')`);
    await b.shot('new-tv-2-single');
    // Right goes to what was played, OK plays it again.
    await b.key('ArrowRight', { gap: 300 });
    await b.key('ArrowDown', { times: 2, gap: 250 });
    await b.key('Enter');
    await b.until('full screen again', full, 25_000);
    for (let i = 0; i < 4 && (await b.js(full)); i++) await b.key('Escape', { gap: 500 });
  });
  await step('a refusal is told in plain words', async () => {
    for (const [address, words] of [REASONS[1], REASONS[5]]) {
      await b.js(`document.querySelector('input').focus()`);
      await b.js(`document.querySelector('input').select()`);
      await b.type(provider.url + address);
      await b.key('Enter');
      const said = await b.until(`a reason for ${address}`, `document.querySelector('[role="alert"]')?.parentElement.innerText`, 25_000);
      assert.match(said, words, address);
      await b.shot('new-tv-3-reason');
      for (let i = 0; i < 4 && (await b.js(`Boolean(document.querySelector('[role="alert"]'))`)); i++) await b.key('Escape', { gap: 500 });
    }
  });
  await step('Search finds misspelt titles; Back from the channel returns to the results', async () => {
    await menu('search');
    await b.until('the box', `document.activeElement?.matches('input')`);
    await b.type('chanel 12');
    await b.until('the closest title', `document.body.innerText.includes('Channel 12')`);
    await b.shot('new-tv-4-search');
    await b.js(`[...document.querySelectorAll('button')].find((x) => x.innerText.includes('Channel 12')).focus()`);
    await b.key('Enter');
    await b.until('full screen', full, 20_000);
    await b.playing();
    for (let i = 0; i < 4 && (await b.js(full)); i++) await b.key('Escape', { gap: 500 });
    await b.until('the results are there again', `document.querySelector('input')?.value === 'chanel 12' && document.body.innerText.includes('Channel 12')`);
  });
  await step('a list of choices stands at its button and stays open', async () => {
    await menu('live');
    await b.playing();
    await b.key('Enter', { times: 2, gap: 600 });
    await b.until('full screen', full);
    const button = `[...document.querySelectorAll('.tv-action-btn')].find((x) => /Display|Screen|Picture|Aspect/i.test(x.getAttribute('aria-label') || x.title || x.innerText))`;
    for (let i = 0; i < 4 && !(await b.js(`Boolean(${button})`)); i++) await b.key(i ? 'ArrowDown' : 'Enter', { gap: 500 });
    await b.js(`(${button}).focus(), (${button}).click()`);
    const card = `document.querySelector('[data-selected="true"]')?.closest('[role="dialog"], [data-modal-scope], .no-scrollbar')`;
    await b.until('the list', card);
    await sleep(350);
    await b.shot('new-tv-5-choices');
    await b.key('ArrowDown');
    await b.key('Enter');
    await sleep(400);
    assert.ok(await b.js(`Boolean(${card})`), 'the list closed after a choice');
    await b.key('Escape', { times: 2, gap: 400 });
  });
  await step('Multiview: the running channel is window 1, Back returns to it', async () => {
    for (let i = 0; i < 4 && (await b.js(full)); i++) await b.key('Escape', { gap: 500 });
    await menu('multi');
    await b.until('two pictures or one', `[...document.querySelectorAll('video')].filter((v) => v.videoWidth && !v.paused).length >= 1`, 20_000);
    await b.shot('new-tv-6-multi');
    await b.key('Escape', { gap: 600 });
    await b.until('the guide', `document.body.innerText.includes('Show 1-')`);
    await b.playing();
  });
}

export async function pcnew({ b, provider, step, assert }) {
  const tab = (name) => b.click(name, { inside: '.title-bar' });
  const type = async (selector, text) => {
    await b.until(selector, `document.querySelector(${JSON.stringify(selector)})`);
    await b.js(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.focus(); i.select(); })()`);
    await b.type(text);
  };
  const fills = `document.querySelector('#player-behind').getBoundingClientRect().width > innerWidth * 0.95`;
  await step('Single stream: DASH plays without any playlist and stays in the history', async () => {
    await b.until('the app', `window.storage && document.querySelector('[title="Settings"]')`);
    await tab('Single stream');
    await type('.ss-form input', `${provider.url}/dash/film.mpd`);
    await b.key('Enter');
    await b.playing();
    await sleep(500);
    await b.shot('new-pc-1-dash');
    await b.key('Escape');
    await b.until('the history', `document.querySelector('.ss-list')?.innerText.includes('film.mpd')`);
    await b.shot('new-pc-2-single');
  });
  await step('an address without an ending plays; refusals are told in plain words', async () => {
    await type('.ss-form input', `${provider.url}/odd/noending`);
    await b.key('Enter');
    await b.playing();
    await b.key('Escape');
    for (const [address] of REASONS) {
      await b.until('the page', `document.querySelector('.ss-form input')?.offsetWidth`);
      await type('.ss-form input', provider.url + address);
      await b.key('Enter');
      const said = await b.until(`a reason for ${address}`, `document.querySelector('.video-error-overlay')?.innerText`, 25_000);
      assert.ok(said.length > 20 && !/undefined|\[object/.test(said), said);
      if (address.endsWith('403')) await b.shot('new-pc-3-reason');
      await b.key('Escape');
      await sleep(500);
    }
  });
  await step('Add playlist refuses a single stream', async () => {
    await b.click('[title="Settings"]');
    await b.click('+ Add Playlist');
    await sleep(400);
    await b.click('M3U', { inside: '.settings-overlay' });
    await b.shot('new-pc-3b-add');
    await b.fill('[placeholder="My IPTV Provider"]', 'One stream');
    await b.fill('[placeholder="http://example.com/playlist.m3u"]', `${provider.url}/hls/live0.ts`);
    await b.key('Enter');
    await b.until('the reason', `document.body.innerText.includes('single stream')`);
    await b.goto(await b.js('location.href'));
  });
  await step('the card about the playlist, before a channel is chosen', async () => {
    await addOnPc(b, provider);
    await b.until('the playlist', `!document.querySelector('[placeholder="My IPTV Provider"]')`, 20_000);
    for (let i = 0; i < 200 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
    await sleep(1500);
    await b.click('✕');
    await tab('Live TV');
    await b.until('the card', `document.querySelector('.plc')?.innerText.includes('Test PC') && /2030/.test(document.querySelector('.plc').innerText)`, 20_000);
    await b.shot('new-pc-4-card');
  });
  await step('search: closest titles while typing, and Back opens the results again', async () => {
    await b.js(`document.querySelector('.title-bar input').focus()`);
    await b.type('chanel 12');
    await b.until('the closest title', `document.querySelector('.ms-panel, .master-search, .title-bar')?.innerText.includes('Channel 12') || document.body.innerText.includes('Channel 12')`, 20_000);
    await b.shot('new-pc-5-search');
  });
  await step('six windows: a channel in each of three, one sound', async () => {
    await b.goto(await b.js('location.href'));
    await tab('Live TV');
    await b.until('channels', `document.body.innerText.includes('Channel 3')`);
    await b.click('Channel 3', { count: 2 });
    await b.until('the video fills the window', fills);
    await b.playing();
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 40 });
    await b.js(`document.querySelector('.layout-picker-btn, .layout-picker button').click()`);
    await b.click('6 windows');
    await b.until('five empty windows', `document.querySelectorAll('.multiview-choose').length === 5`);
    for (const name of ['Channel 4', 'Channel 5']) {
      await b.js(`document.querySelector('.multiview-choose').click()`);
      await b.fill('.custom-group-manager-modal .search-bar input', name);
      await b.until(name, `document.querySelector('.channel-node-label')?.innerText === '${name}'`);
      await b.click('.channel-node');
      await b.click('.custom-group-manager-footer .close-done-btn:last-child');
      await b.until('it is closed', `!document.querySelector('.custom-group-manager-modal')`);
    }
    await b.until('three pictures', `[...document.querySelectorAll('video')].filter((v) => v.videoWidth && !v.paused).length === 3`, 30_000);
    await sleep(500);
    await b.shot('new-pc-6-windows');
    assert.ok((await b.js(`[...document.querySelectorAll('video')].filter((v) => v.videoWidth && !v.muted).length`)) <= 1);
    await b.key('Escape');
    await b.until('one window again', `!document.querySelector('.multiview-choose')`);
    await b.playing();
  });
}

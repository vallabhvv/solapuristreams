// What is tried in each layout (see layouts.mjs).
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sleep } from './browser.mjs';
import { MEDIA } from './mock-provider.mjs';

/** Movie 2 has three sound tracks, see mock-provider.mjs. */
const TRACKS = [['Tamil', 1320], ['Hindi', 880], ['English', 440]];
const near = (heard, hz) => Math.abs(heard - hz) < 15;

async function tv({ b, provider, step, assert }) {
  await step('adds an Xtream playlist with the remote', async () => {
    await b.until('the form', `document.querySelector('[data-modal-scope="add-playlist"]')`);
    // Any key ends the start animation.
    await b.key('ArrowDown');
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    await b.shot('tv-1-add');
    const inputs = `document.querySelectorAll('[data-modal-scope="add-playlist"] input')`;
    for (const [i, text] of [[0, 'Test TV'], [1, provider.url], [2, 'demo'], [3, 'demo']]) {
      await b.js(`${inputs}[${i}].focus()`);
      await b.send('Input.insertText', { text });
    }
    await b.key('Enter');
    await b.until('the form closes', `!document.querySelector('[data-modal-scope="add-playlist"]')`);
  });
  await step('plays live TV in the guide preview', async () => {
    await b.playing();
    await b.until('programmes', `document.body.innerText.includes('Show 1-')`);
    await b.shot('tv-2-guide');
  });
  await step('OK opens the channel full screen, Down changes it', async () => {
    await b.key('Enter');
    await b.key('Enter');
    await b.until('full screen', `[...document.querySelectorAll('video')].some((v) => v.getBoundingClientRect().width > innerWidth * 0.95)`);
    await b.playing();
    await b.shot('tv-3-full');
    const before = provider.state.requests.length;
    await b.key('Escape');
    await b.key('ArrowDown');
    await b.until('another stream is asked', `true`);
    await sleep(900);
    assert.ok(provider.state.requests.slice(before).some((r) => r.startsWith('/live/')), 'the next channel was not opened');
    await b.playing();
  });
  await step('the browser Back button goes back to the guide', async () => {
    await b.js('history.back()');
    await sleep(500);
    await b.js('history.back()');
    await b.until('the guide', `[...document.querySelectorAll('video')].every((v) => v.getBoundingClientRect().width < innerWidth * 0.6)`);
  });
  await step('About tells where the source code is', async () => {
    for (let i = 0; i < 4 && !(await b.js(`Boolean(document.querySelector('[data-nav-id="settings"]'))`)); i++) await b.key('ArrowLeft', { gap: 450 });
    await b.js(`document.querySelector('[data-nav-id="settings"]').click()`);
    await b.until('settings', `document.querySelector('[data-link-page="about"]')`);
    await b.js(`document.querySelector('[data-link-page="about"]').click()`);
    await b.until('the address', `document.body.innerText.includes(location.host + '/solapuri-streams-web-source.zip')`);
    await b.shot('tv-3b-about');
    await b.key('Escape', { times: 2, gap: 400 });
  });
  await step('Movies: opens and plays one', async () => {
    for (let i = 0; i < 4 && !(await b.js(`Boolean(document.querySelector('[data-nav-id="movies"]'))`)); i++) await b.key('ArrowLeft', { gap: 450 });
    await b.shot('tv-4-menu');
    await b.js(`document.querySelector('[data-nav-id="movies"]').click()`);
    await b.until('movie groups', `document.body.innerText.includes('Action')`);
    await b.click('Action');
    await b.until('posters', `document.body.innerText.includes('Test Movie')`);
    await b.shot('tv-5-movies');
    await b.click('Test Movie 1 (2000)');
    await b.until('details', `/Play|Resume/.test(document.body.innerText)`);
    await b.shot('tv-6-details');
    await b.click('Play');
    await b.playing();
  });
  await step('a film with several sound tracks: each can be picked', async () => {
    for (let i = 0; i < 5 && !(await b.js(`Boolean(${b.find('Test Movie 2 (2001)')})`)); i++) await b.key('Escape', { gap: 700 });
    await b.click('Test Movie 2 (2001)');
    await b.until('details', `/Play|Resume/.test(document.body.innerText)`);
    await b.click('Play');
    await b.playing();
    for (const [name, hz] of TRACKS) {
      const button = `[...document.querySelectorAll('button')].find((x) => [x.getAttribute('aria-label'), x.title, x.innerText.trim()].includes('Audio'))`;
      // OK shows the controls, Down goes to the row of buttons.
      if (name !== TRACKS[0][0]) await b.key('Enter', { gap: 500 });
      for (let i = 0; i < 4 && !(await b.js(`Boolean(${button})`)); i++) await b.key('ArrowDown', { gap: 400 });
      await b.js(`${button}.click()`);
      const choice = `[...document.querySelectorAll('button')].find((x) => x.innerText.startsWith('${name}'))`;
      await b.until(name, choice);
      if (name === 'Hindi') await b.shot('tv-7-tracks');
      await b.js(`${choice}.click()`);
      await sleep(1200);
      await b.playing();
      const heard = await b.tone();
      assert.ok(near(heard, hz), `${name}: heard ${heard} Hz`);
      // The list closes by itself; this closes the controls.
      await b.key('Escape', { gap: 400 });
    }
  });
}

async function addOnPc(b, provider) {
  await b.until('the app', `window.storage && document.querySelector('[title="Settings"]')`);
  await b.click('[title="Settings"]');
  await b.click('+ Add Playlist');
  await sleep(400);
  await b.click('Xtream Codes');
  await b.fill('[placeholder="My IPTV Provider"]', 'Test PC');
  await b.fill('[placeholder="http://provider.com:8080"]', provider.url);
  await b.fill('[placeholder="username"]', 'demo');
  await b.fill('[placeholder="password"]', 'demo');
  await b.key('Enter');
}

/** Clicks a channel in the PC list, wherever it is scrolled to. */
async function pickOnPc(b, provider, name) {
  const wheel = (deltaY) => b.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 900, y: 650, deltaX: 0, deltaY });
  const there = `(${b.find(name)})?.innerText.trim() === ${JSON.stringify(name)}`;
  await wheel(-9000);
  await sleep(400);
  for (let i = 0; i < 12 && !(await b.js(there)); i++) {
    await wheel(130);
    await sleep(250);
  }
  await b.click(name);
  const stream = `${999 + Number(name.split(' ')[1])}`;
  for (let i = 0; i < 60 && !provider.state.requests.at(-1).includes(stream); i++) await sleep(100);
  if (!provider.state.requests.at(-1).includes(stream)) throw new Error(`${name} was not opened: ${provider.state.requests.at(-1)}`);
  await sleep(900);
  await b.playing();
}

async function pc({ b, provider, step, assert }) {
  const settings = `document.querySelector('.settings-overlay')`;
  await step('adds an Xtream playlist', async () => {
    await b.until('the app', `window.storage && document.querySelector('[title="Settings"]')`);
    await b.click('[title="Settings"]');
    await b.click('+ Add Playlist');
    await sleep(400);
  await b.click('Xtream Codes');
    await b.fill('[placeholder="My IPTV Provider"]', 'Test PC');
    await b.fill('[placeholder="http://provider.com:8080"]', provider.url);
    await b.fill('[placeholder="username"]', 'demo');
    await b.fill('[placeholder="password"]', 'demo');
    await b.key('Enter');
    await b.until('the playlist in the list', `!document.querySelector('[placeholder="My IPTV Provider"]') && ${settings}.innerText.toUpperCase().includes('TEST PC')`, 20_000);
  });
  await step('downloads channels, movies and the guide', async () => {
    await b.until('the requests', 'true');
    for (const wanted of ['/player_api.php?get_live_streams', '/player_api.php?get_vod_streams', '/player_api.php?get_series', '/xmltv.php']) {
      for (let i = 0; i < 400 && !provider.state.requests.includes(wanted); i++) await sleep(100);
      assert.ok(provider.state.requests.includes(wanted), `not asked: ${wanted}`);
    }
    await sleep(1500);
    await b.shot('pc-1-sources');
    await b.click('About', { inside: '.settings-overlay' });
    await b.until('the source code', `document.querySelector('.settings-overlay').innerText.includes('Source code (AGPL-3.0)')`);
    await b.shot('pc-1b-about');
    await b.click('✕');
  });
  await step('Live TV: channels, guide and the preview', async () => {
    await b.click('Live TV', { inside: '.title-bar' });
    await b.until('channels', `document.body.innerText.includes('Channel 3')`);
    await b.until('programmes', `document.body.innerText.includes('Show 3-')`, 20_000);
    await b.shot('pc-2-guide');
    await b.click('Channel 3');
    await b.playing();
    await sleep(500);
    await b.shot('pc-3-preview');
  });
  await step('MP2 and AC3 sound are heard', async () => {
    for (const channel of ['Channel 8', 'Channel 9', 'Channel 3']) {
      await pickOnPc(b, provider, channel);
      await b.sounding();
    }
    // Long enough for a note about how it plays (net.ts, report).
    await sleep(4500);
  });
  await step('Info shows what is playing', async () => {
    await pickOnPc(b, provider, 'Channel 8');
    await b.key('i');
    await b.until('the panel', `/H\\.264[^]*640 × 360[^]*from MP2/.test(document.querySelector('.player-stats')?.innerText)`);
    await sleep(2200);
    await b.shot('pc-3b-info');
    assert.match(await b.js(`document.querySelector('.player-stats').innerText`), /Video bitrate\s*[\d.]+ (k|M)bit/);
    await b.key('i');
    assert.equal(await b.js(`document.querySelector('.player-stats')`), null);
    await b.key('o');
    await b.until('the connection', `document.querySelector('.conn-info-card')?.innerText.includes('Test PC')`);
    await b.shot('pc-3c-connection');
    await b.key('o');
    await b.until('it closes', `!document.querySelector('.conn-info-card')`);
    await pickOnPc(b, provider, 'Channel 3');
  });
  await step('double click opens the whole window, Escape-free full view plays on', async () => {
    await b.click('Channel 3', { count: 2 });
    await b.until('the video fills the window', `document.querySelector('#player-behind').getBoundingClientRect().width > innerWidth * 0.95`);
    await b.playing();
    await sleep(400);
    await b.shot('pc-4-full');
  });
  await step('Movies: a movie opens and plays', async () => {
    await b.click('Movies', { inside: '.title-bar' });
    await b.until('movies', `document.body.innerText.includes('Test Movie')`);
    await sleep(500);
    await b.shot('pc-5-movies');
    await b.click('Test Movie 1');
    await sleep(900);
    await b.shot('pc-6-movie');
    await b.click('Play');
    await b.until('the movie is asked', 'true');
    for (let i = 0; i < 80 && !provider.state.requests.some((r) => r.startsWith('/movie/')); i++) await sleep(100);
    assert.ok(provider.state.requests.some((r) => r.startsWith('/movie/')), 'the movie was not opened');
    await b.playing();
    await sleep(500);
    await b.shot('pc-7-playing');
  });
  await step('a film with several sound tracks: each can be picked', async () => {
    await b.key('Escape');
    await b.goto(await b.js('location.href'));
    await b.click('Movies', { inside: '.title-bar' });
    await b.until('movies', `document.body.innerText.includes('Test Movie 2')`);
    await sleep(500);
    await b.click('Test Movie 2 (2001)');
    await sleep(900);
    await b.click('Play');
    await b.playing();
    for (const [name, hz] of TRACKS) {
      await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 600 + Math.random() * 50 });
      await b.js(`[...document.querySelectorAll('[title="Audio / Language (A)"], [title="Select audio track (A)"]')].find((x) => x.offsetWidth).click()`);
      await b.until(name, `document.querySelector('.track-modal')?.innerText.includes('${name}')`);
      if (name === 'Hindi') await b.shot('pc-8-tracks');
      const before = await b.js(`document.querySelector('#player-behind video').currentTime`);
      await b.click(name, { inside: '.track-modal' });
      await sleep(1200);
      await b.playing();
      const heard = await b.tone();
      assert.ok(near(heard, hz), `${name}: heard ${heard} Hz`);
      const now = await b.js(`document.querySelector('#player-behind video').currentTime`);
      assert.ok(now >= before && now < before + 12, `the film went from ${before} to ${now}`);
    }
  });
  await step('Catch-up: the bar shows the whole programme and jumps forwards and back', async () => {
    await b.goto(await b.js('location.href'));
    await b.click('Catch-up', { inside: '.title-bar' });
    await b.click('Channel 1');
    await b.click('Past show 2');
    await b.playing();
    const move = (at) => b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
    const times = async () => {
      const read = `[...document.querySelectorAll('.npb-clean-time-elapsed, .npb-clean-time-remaining')].map((x) => x.innerText.replace('-', '').split(':').reduce((a, n) => a * 60 + Number(n), 0))`;
      return b.until('the times', `(() => { const t = ${read}; return t.length === 2 && t; })()`);
    };
    const check = async (from, to) => {
      const [done, left] = await times();
      assert.ok(done >= from && done <= to, `at ${done} s instead of ${from}-${to}`);
      assert.ok(Math.abs(done + left - 3600) <= 2, `${done} + ${left} is not an hour`);
    };
    await move({ x: 700, y: 640 });
    await check(0, 20);
    for (const [part, minute] of [[0.5, 30], [0.1, 5]]) {
      await move({ x: 700, y: 600 + Math.random() * 50 });
      const bar = await b.until('the bar', `(() => { const r = document.querySelector('.npb-clean-progressbar')?.getBoundingClientRect(); return r?.width && { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`);
      const at = { x: bar.x + bar.w * part, y: bar.y };
      await move(at);
      for (const type of ['mousePressed', 'mouseReleased']) await b.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
      await sleep(300);
      await check(part * 3600 - 6, part * 3600 + 6);
      for (let i = 0; i < 60 && !provider.state.recordings.at(-1).startsWith(`${60 - minute} `); i++) await sleep(100);
      assert.ok(provider.state.recordings.at(-1).startsWith(`${60 - minute} `), `opened: ${provider.state.recordings}`);
      await sleep(1500);
      await b.playing();
      await check(part * 3600 - 6, part * 3600 + 15);
    }
    await b.shot('pc-9-catchup');
  });
  await step('everything is still there after a reload', async () => {
    const asked = () => provider.state.requests.filter((r) => r.endsWith('get_live_streams')).length;
    const before = asked();
    await b.goto(await b.js('location.href'));
    await b.click('Live TV', { inside: '.title-bar' });
    await b.until('channels', `document.body.innerText.includes('Channel 3')`);
    assert.equal(asked(), before, 'the channels were downloaded again instead of kept');
  });
  if (await b.js('isSecureContext')) await step('a second tab says so, and can take over', async () => {
    await b.js(`void (window.__second = document.createElement('iframe'), __second.src = '/', __second.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:2147483647', document.body.append(__second))`);
    await b.until('the note', `__second.contentDocument?.querySelector('.in-use')`, 25_000);
    await b.js(`__second.contentDocument.querySelector('.in-use button').click()`);
    await b.until('the first one lets go', `document.querySelector('.in-use')`);
    await b.until('the second one works', `__second.contentDocument?.body?.innerText.includes('Live TV') && !__second.contentDocument.querySelector('.in-use')`, 20_000);
  });
  else await step('a second tab takes over, and the first one says so', async () => {
    await b.js(`void (window.__second = document.createElement('iframe'), __second.src = '/', __second.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:9', document.body.append(__second))`);
    await b.until('the second one works', `__second.contentDocument?.body?.innerText.includes('Live TV')`, 20_000);
    // The first one learns it when it wants to save something, here the channel that is opened.
    await b.js(`window.__second.style.display = 'none'`);
    if (!(await b.js(`Boolean(document.querySelector('.in-use'))`))) await b.click('Channel 3');
    await b.until('the note', `document.querySelector('.in-use')`);
  });
  await step('the phone layout takes the playlist over', async () => {
    await b.goto(`${await b.js('location.origin')}/?layout=mobile`);
    await b.click('.brand-intro');
    await b.until('Home with the channels', `document.body.innerText.includes('300 channels')`, 25_000);
    await b.goto(`${await b.js('location.origin')}/?layout=auto`);
  });
}

export async function restart(b) {
  await b.goto(await b.js('location.href'));
  if (await b.js(`Boolean(!document.querySelector('.brand-intro') && document.querySelector('.title-bar'))`)) return;
  await b.click('.brand-intro');
  await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
}

async function addOnPhone(b, provider, name) {
  await b.until('the form', `document.querySelector('.m-add')`);
  await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
  const field = async (n, text) => {
    await b.js(`document.querySelectorAll('.m-field input')[${n}].focus()`);
    await b.send('Input.insertText', { text });
  };
  await field(0, name);
  await field(1, provider.url);
  await field(2, 'demo');
  await field(3, 'demo');
  await b.click('.m-add .m-primary');
  await b.until('Home', `document.body.innerText.includes('300 channels')`);
}

async function mobile({ b, provider, step, assert }) {
  await step('adds an Xtream playlist and shows Home', async () => {
    await b.click('.brand-intro');
    await addOnPhone(b, provider, 'Test Phone');
    await sleep(600);
    await b.shot('mobile-1-home');
  });
  await step('Live TV: group, channel, preview with the programme', async () => {
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.until('channels', `document.body.innerText.includes('Channel 7')`);
    await b.click('Channel 7');
    await b.playing();
    await b.until('the programme', `document.querySelector('.m-nownext')?.innerText.includes('Show 7-')`, 20_000);
    await b.shot('mobile-2-live');
  });
  await step('MP2 and AC3 sound are heard', async () => {
    await b.js('history.back()');
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    const row = (channel) => `[...document.querySelectorAll('.m-layer:not([inert]) .m-channel')].find((r) => r.innerText.startsWith('${channel}\\n'))`;
    for (const channel of ['Channel 8', 'Channel 9']) {
      // Only a few rows are on the screen: scrolled to first, as a finger would.
      await b.until(channel, `(() => { const r = ${row(channel)}; r?.scrollIntoView({ block: 'center' }); return r; })()`);
      await sleep(300);
      await b.js(`${row(channel)}.click()`);
      await b.until(`${channel} in the player`, `document.querySelector('.m-player').innerText.includes('${channel}')`);
      await sleep(600);
      await b.playing();
      await b.sounding();
    }
    await restart(b);
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await b.playing();
  });
  await step('second tap: full screen with controls; Back returns to the list', async () => {
    await b.click('Channel 7', { inside: '.m-layer:not([inert])' });
    await b.until('full screen', `document.querySelector('.m-player--full')`);
    await b.playing();
    await b.shot('mobile-3-full');
    await b.js('history.back()');
    await b.until('small again', `document.querySelector('.m-player--live') && document.body.innerText.includes('Channel 12')`);
    assert.ok(provider.state.most <= 1 || provider.state.open <= 1, 'more than one stream at a time');
  });
  await step('long press opens the options and adds to My list', async () => {
    await b.hold('Channel 12');
    await b.until('the menu', `document.querySelector('.m-sheet')?.innerText.includes('Channel 12')`);
    await b.shot('mobile-4-menu');
    // The same finger that is lifted over the new menu chooses nothing in it.
    await b.js(`document.querySelector('.m-sheet__item').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))`);
    assert.ok(await b.js(`Boolean(document.querySelector('.m-sheet'))`), 'the menu took the lifted finger for a tap');
    await b.click('Add to My list');
    await b.until('the message', `document.querySelector('.m-toast')?.innerText.includes('Added')`);
  });
  await step('Movies: grid, details, plays, and Back keeps the place', async () => {
    await b.click('Movies', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.until('posters', `document.querySelectorAll('.m-poster').length > 6`);
    await sleep(400);
    await b.shot('mobile-5-movies');
    await b.js(`[...document.querySelectorAll('.m-layer:not([inert]) .m-scroll')].pop().scrollTop = 900`);
    await sleep(300);
    const name = await b.js(`(() => { const e = [...document.querySelectorAll('.m-poster')].find((p) => { const r = p.getBoundingClientRect(); return r.top > 160 && r.bottom < innerHeight - 90; }); e.click(); return e.querySelector('.m-poster__name').innerText; })()`);
    await b.until('details', `document.querySelector('.m-details h1')?.innerText === ${JSON.stringify(name)}`);
    await b.until('the plot', `document.body.innerText.includes('A movie made for tests')`);
    await b.shot('mobile-6-details');
    await b.click('.m-details .m-primary');
    await b.playing();
    // The controls hide by themselves: a tap brings them back.
    if (!(await b.js(`Boolean(document.querySelector('.m-controls.is-shown'))`))) await b.click('.m-controls');
    for (let i = 0; i < 3; i++) await b.click('[aria-label="Forward 10 seconds"]');
    await b.until('the seek', `document.querySelector('.m-player video').currentTime > 29`);
    await b.playing();
    await b.shot('mobile-7-movie');
    await sleep(4300);
    await b.js('history.back()');
    await b.until('details again', `!document.querySelector('.m-player--full')`);
    await b.until('Resume', `/Resume/.test(document.querySelector('.m-details .m-primary').innerText)`, 3000);
    await b.js('history.back()');
    await b.until('the same place', `!document.querySelector('.m-details') && [...document.querySelectorAll('.m-layer:not([inert]) .m-scroll')].pop().scrollTop > 700`);
  });
  await step('Series: an episode plays', async () => {
    await b.click('Series', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.click('.m-layer:not([inert]) .m-grid-row .m-poster');
    await b.until('episodes', `document.querySelectorAll('.m-episode').length === 3`);
    await b.click('Season 2');
    await b.shot('mobile-8-series');
    await b.click('.m-episode__open');
    await b.playing();
    await b.js('history.back()');
  });
  await step('Catch-up plays a past programme', async () => {
    await restart(b);
    await b.click('Catch-up');
    await b.click('News, Weather & Sport HD');
    await b.until('the days', `document.querySelector('.m-chiprow .m-chip')`);
    // Just after midnight today has none yet.
    if (!(await b.js(`document.body.innerText.includes('Past show')`))) await b.click('Yesterday');
    await b.until('past programmes', `document.body.innerText.includes('Past show')`);
    await b.shot('mobile-9-catchup');
    await b.click('Past show 1');
    await b.playing();
    assert.ok(provider.state.requests.some((r) => r.startsWith('/timeshift/')), 'the archive was not asked');
    await b.js('history.back()');
  });
  await step('Search and Settings', async () => {
    await restart(b);
    await b.click('Search', { inside: '.m-nav' });
    await b.js(`document.querySelector('.m-layer:not([inert]) input').focus()`);
    await b.send('Input.insertText', { text: 'test' });
    await b.until('results', `document.body.innerText.includes('Test Show 1') && document.body.innerText.includes('Test Movie 1')`);
    await b.shot('mobile-10-search');
    await b.click('Settings', { inside: '.m-nav' });
    await b.until('settings', `document.body.innerText.includes('Playback')`);
    await sleep(300);
    await b.shot('mobile-11-settings');
    await b.click('Playlists', { inside: '[aria-label="Settings panel"]' });
    await b.until('the playlist page', `document.body.innerText.includes('Update all playlists')`);
    await b.js('history.back()');
    await b.until('back on the first page', `document.body.innerText.includes('Playback')`);
    await b.click('About', { inside: '[aria-label="Settings panel"]' });
    await b.until('the source code', `document.querySelector('[data-link-page="about/source"]')`);
    await b.shot('mobile-12-about');
  });
  await step('a film with several sound tracks: each can be picked; one with only AC3 is heard', async () => {
    const film = async (name) => {
      await restart(b);
      await b.click('Movies', { inside: '.m-nav' });
      await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
      await b.click(name);
      await b.click('.m-details .m-primary');
      await b.playing();
    };
    await film('Test Movie 2 (2001)');
    for (const [name, hz] of TRACKS) {
      await b.until('the sound button', `document.querySelector('[aria-label="Audio"]')`);
      await b.js(`document.querySelector('[aria-label="Audio"]').click()`);
      await b.until(name, `[...document.querySelectorAll('.m-sheet button')].some((x) => x.innerText.startsWith('${name}'))`);
      await sleep(400);
      if (name === 'Hindi') await b.shot('mobile-13-tracks');
      await b.click(name, { inside: '.m-sheet' });
      await sleep(1200);
      await b.playing();
      const heard = await b.tone();
      assert.ok(near(heard, hz), `${name}: heard ${heard} Hz`);
    }
    await b.js(`document.querySelector('video').currentTime = 120`);
    await sleep(800);
    await b.playing();
    assert.ok(near(await b.tone(), 440), 'another sound after a jump');
    await film('Test Movie 3 (2002)');
    assert.ok(near(await b.tone(), 660), 'AC3 is not heard');
  });
  await step('Download opens the movie straight from the provider', async () => {
    await restart(b);
    await b.click('Movies', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.click('.m-poster');
    const asked = () => provider.state.requests.filter((r) => r.startsWith('/movie/')).length;
    const before = asked();
    await b.click('Download', { inside: '.m-details' });
    for (let i = 0; i < 100 && asked() === before; i++) await sleep(100);
    assert.ok(asked() > before, 'the movie was not asked');
  });
}

async function tablet({ b, provider, step }) {
  await step('adds a playlist and shows the wide Home', async () => {
    await b.click('.brand-intro');
    await addOnPhone(b, provider, 'Test Tablet');
    await sleep(600);
    await b.shot('tablet-1-home');
  });
  await step('Live TV is the guide with a preview', async () => {
    await b.click('.m-tile--big');
    await b.until('programmes', `document.querySelector('.m-grid')?.innerText.includes('Show 3-')`, 20_000);
    await b.click('Channel 3', { inside: '.m-grid' });
    await b.playing();
    await sleep(300);
    await b.shot('tablet-2-guide');
    await b.until('the player lies on its place', `(() => { const a = document.querySelector('.m-player').getBoundingClientRect(), s = document.querySelector('.m-slot').getBoundingClientRect(); return Math.abs(a.left - s.left) < 3 && Math.abs(a.top - s.top) < 3 && Math.abs(a.width - s.width) < 4; })()`, 3000);
  });
  await step('Movies with the groups beside the posters', async () => {
    await b.click('Movies', { inside: '.m-nav' });
    await b.until('posters', `document.querySelectorAll('.m-poster').length > 10`);
    await sleep(400);
    await b.shot('tablet-3-movies');
    await b.click('.m-poster');
    await sleep(700);
    await b.shot('tablet-4-details');
  });
}

// ---- Providers that do not allow websites ----------------------------------------------------------------------------

async function playlistFile(provider) {
  const file = path.join(process.env.TEMP || os.tmpdir(), `solapuri-test-${process.pid}-${Math.random().toString(36).slice(2)}.m3u`);
  const at = provider.url.replace('provider.test', '127.0.0.1');
  writeFileSync(file, await (await fetch(`${at}/get.php?username=demo&password=demo&type=m3u_plus&output=ts`)).text());
  return file;
}

async function mobileblocked({ b, provider, step, assert }) {
  const file = await playlistFile(provider);
  try {
    await step('says that the provider blocks websites and offers its playlist file', async () => {
      await b.click('.brand-intro');
      await b.until('the form', `document.querySelector('.m-add') && !document.querySelector('.brand-intro')`);
      for (const [n, text] of [[0, 'Test File'], [1, provider.url], [2, 'demo'], [3, 'demo']]) {
        await b.js(`document.querySelectorAll('.m-field input')[${n}].focus()`);
        await b.send('Input.insertText', { text });
      }
      await b.click('.m-add .m-primary');
      await b.until('the reason', `document.querySelector('.m-error')?.innerText.includes('does not allow websites')`);
      const link = await b.js(`document.querySelector('.m-add a[download]').href`);
      assert.equal(link, `${provider.url}/get.php?username=demo&password=demo&type=m3u_plus&output=ts`);
      await b.shot('mobileblocked-1-offer');
    });
    await step('adds the file', async () => {
      await b.pickFile(file, () => b.click('.m-file'));
      await b.click('.m-add .m-primary');
      await b.until('Home', `document.body.innerText.includes('300 channels')`);
    });
    await step('live TV and a movie play in the browser\'s own player', async () => {
      await b.click('Live TV', { inside: '.m-nav' });
      await b.click('Sport');
      await b.click('Channel 7');
      await b.playing();
      await b.shot('mobileblocked-2-live');
      const t = Date.now();
      await b.click('Channel 12');
      await sleep(300);
      await b.playing();
      assert.ok(Date.now() - t < 5000, 'the second channel should start at once');
      await b.click('Movies', { inside: '.m-nav' });
      await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
      await b.click('A Film');
      await b.click('.m-details .m-primary');
      await b.playing();
      assert.ok(provider.state.requests.some((r) => r.startsWith('/movie/')), 'the movie was not asked');
    });
  } finally {
    rmSync(file);
  }
}

async function tvblocked({ b, provider, step }) {
  await step('says that the provider blocks websites', async () => {
    await b.until('the form', `document.querySelector('[data-modal-scope="add-playlist"]')`);
    await b.key('ArrowDown');
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    for (const [i, text] of [[0, 'Test TV'], [1, provider.url], [2, 'demo'], [3, 'demo']]) {
      await b.js(`document.querySelectorAll('[data-modal-scope="add-playlist"] input')[${i}].focus()`);
      await b.send('Input.insertText', { text });
    }
    await b.key('Enter');
    await b.until('the reason', `document.querySelector('[data-modal-scope="add-playlist"]').innerText.includes('does not allow websites')`);
    await b.shot('tvblocked-1');
  });
}

async function pcblocked({ b, provider, step }) {
  const file = await playlistFile(provider);
  try {
    await step('says that the provider blocks websites', async () => {
      await addOnPc(b, provider);
      await b.until('the reason', `document.body.innerText.includes('does not allow websites')`);
      await b.shot('pcblocked-1');
    });
    await step('adds the playlist file instead', async () => {
      await b.goto(await b.js('location.href'));
      await b.click('[title="Settings"]');
      await b.click('+ Add Playlist');
      await b.click('M3U Playlist');
      await b.pickFile(file, () => b.click('Import from File...'));
      await b.fill('[placeholder="My IPTV Provider"]', 'Test File');
      await b.shot('pcblocked-2-file');
      await b.key('Enter');
      await b.until('the playlist in the list', `!document.querySelector('[placeholder="My IPTV Provider"]') && document.querySelector('.settings-overlay').innerText.toUpperCase().includes('TEST FILE')`);
      await b.shot('pcblocked-3-added');
      await b.click('✕');
    });
    const watch = async () => {
      await b.click('Live TV', { inside: '.title-bar' });
      await b.click('Channel 3');
      await b.playing();
    };
    await step('a channel plays in the browser\'s own player', watch);
    await sleep(1500);
    await step('the file is still there after a reload', async () => {
      await b.goto(await b.js('location.href'));
      await watch();
      await b.shot('pcblocked-4-live');
    });
  } finally {
    rmSync(file);
  }
}

// ---- Providers whose stream servers do not allow websites ------------------------------------------------------------

async function pcmoved({ b, provider, step, assert }) {
  await step('adds the playlist', async () => {
    await addOnPc(b, provider);
    for (let i = 0; i < 400 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
    await sleep(1500);
    await b.click('✕');
    await b.click('Live TV', { inside: '.title-bar' });
  });
  await step('live TV plays in the browser\'s own player, the next channel at once', async () => {
    await b.click('Channel 3');
    await b.playing();
    await b.sounding();
    const before = provider.state.requests.length;
    await b.click('Channel 5');
    await sleep(900);
    await b.playing();
    assert.ok(!provider.state.requests.slice(before).some((r) => /^\/live\/.*\.ts$/.test(r)), 'the refused way was tried again');
    await b.shot('pcmoved-1-live');
  });
  await step('a channel that cannot play says why', async () => {
    provider.state.broken = true;
    await b.click('Channel 6');
    await b.until('the reason', `document.body.innerText.includes('does not allow websites, and the browser')`, 30_000);
    await b.shot('pcmoved-2-reason');
  });
}

/** A channel that takes 8 seconds to start must not be given up or started over. */
async function pcslow({ b, provider, step, assert }) {
  await step('adds the playlist', async () => {
    await addOnPc(b, provider);
    for (let i = 0; i < 400 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
    await sleep(1500);
    await b.click('✕');
    await b.click('Live TV', { inside: '.title-bar' });
  });
  const lists = () => provider.state.requests.filter((r) => /^\/live\/.*\.m3u8$/.test(r)).length;
  await step('a slow channel plays, asked for once', async () => {
    await b.click('Channel 3');
    await sleep(9500);
    // Two: the provider's own server, and the one it hands the stream to.
    assert.equal(lists(), 2, 'the channel was started over');
    await b.playing();
    await b.sounding();
  });
}

async function mobileslow({ b, provider, step }) {
  await step('a slow channel plays', async () => {
    await b.click('.brand-intro');
    await addOnPhone(b, provider, 'Test Phone');
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await sleep(9500);
    await b.playing();
    await b.sounding();
  });
}

async function mobilemoved({ b, provider, step, assert }) {
  await step('live TV plays in the browser\'s own player, the next channel at once', async () => {
    await b.click('.brand-intro');
    await addOnPhone(b, provider, 'Test Phone');
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await b.playing();
    await b.sounding();
    const before = provider.state.requests.length;
    await b.click('Channel 12');
    await sleep(500);
    await b.playing();
    assert.ok(!provider.state.requests.slice(before).some((r) => /^\/live\/.*\.ts$/.test(r)), 'the refused way was tried again');
  });
  await step('a movie plays', async () => {
    await b.click('Movies', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.click('.m-poster');
    await b.click('.m-details .m-primary');
    await b.playing();
    await b.js('history.back()');
    await sleep(400);
  });
  await step('a channel that cannot play says why', async () => {
    provider.state.broken = true;
    await restart(b);
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await b.until('the reason', `document.body.innerText.includes('does not allow websites, and the browser')`, 30_000);
    await b.shot('mobilemoved-1-reason');
  });
}

async function tvmoved({ b, provider, step }) {
  await step('live TV plays in the browser\'s own player', async () => {
    await b.until('the form', `document.querySelector('[data-modal-scope="add-playlist"]')`);
    await b.key('ArrowDown');
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    for (const [i, text] of [[0, 'Test TV'], [1, provider.url], [2, 'demo'], [3, 'demo']]) {
      await b.js(`document.querySelectorAll('[data-modal-scope="add-playlist"] input')[${i}].focus()`);
      await b.send('Input.insertText', { text });
    }
    await b.key('Enter');
    await b.until('the form closes', `!document.querySelector('[data-modal-scope="add-playlist"]')`);
    await b.playing();
    await b.sounding();
    await b.shot('tvmoved-1-live');
  });
}

// ---- The website on https --------------------------------------------------------------------------------------------

const leadsToHttp = async (b, assert) => {
  await b.until('the way to the http page', `document.querySelector('.http-site a')`, 25_000);
  const [link, host] = await b.js(`[document.querySelector('.http-site a').href, location.host]`);
  assert.equal(link, `http://${host.replace('web.', 'web-http.')}/`);
};

async function pchttps({ b, provider, step, assert }) {
  await step('a provider without https: a link leads to the http page', async () => {
    await addOnPc(b, { url: 'http://old.test' });
    await leadsToHttp(b, assert);
    await b.shot('pchttps-1-link');
    await b.goto(await b.js('location.href'));
  });
  await step('a provider with https plays, though its lists say http', async () => {
    await addOnPc(b, provider);
    for (let i = 0; i < 400 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
    assert.ok(provider.state.requests.includes('/xmltv.php'), 'the TV guide was not asked');
    await sleep(1500);
    await b.click('✕');
    await b.click('Live TV', { inside: '.title-bar' });
    await b.until('programmes', `document.body.innerText.includes('Show 3-')`, 20_000);
    await sleep(1000);
    for (const channel of ['Channel 3', 'Channel 4']) {
      await b.click(channel);
      await sleep(900);
      await b.playing();
      await b.sounding();
    }
    await b.shot('pchttps-2-live');
    assert.ok(!(await b.js(`Boolean(document.querySelector('.http-site'))`)), 'the link to the http page is shown without need');
  });
  await step('Download saves the film on the device', async () => {
    await b.click('Movies', { inside: '.title-bar' });
    await b.click('All Movies');
    await b.until('the film', b.find('Test Movie 1 (2000)'));
    await sleep(500);
    await b.click('Test Movie 1 (2000)');
    await b.until('its details', b.find('Download'));
    await b.shot('pchttps-3-movie');
    await saves(b, provider, assert, () => b.click('Download'));
  });
  await step('the Downloads page lists it', async () => {
    await b.key('Escape');
    await b.click('Downloads', { inside: '.title-bar' });
    await b.until('the film', `/1 downloaded[^]*Test Movie 1/.test(document.querySelector('.dl-dashboard')?.innerText)`);
    await b.shot('pchttps-4-downloads');
    await b.click('[title="Remove from list"]');
    await b.until('it is gone', `document.querySelector('.dl-dashboard').innerText.includes('0 downloads')`);
  });
  await step('the TV Calendar opens', async () => {
    await b.click('[title="TV Calendar"]');
    await b.until('the page', `document.querySelector('.tvcp-search-tab, [class^="tvcp-"]')`);
    // Follows a show for real: needs the internet, so only when asked for.
    if (process.env.ONLINE) {
      await b.js(`[...document.querySelectorAll('[class^="tvcp-"] button')].find((x) => /Search/.test(x.innerText))?.click()`);
      await b.fill('.tvcp-search-box input', 'The Simpsons');
      await b.key('Enter');
      await b.until('found', `document.querySelector('.tvcp-search-tab').innerText.includes('The Simpsons')`, 20_000);
      await sleep(800);
      await b.shot('pchttps-5-calendar-search');
      await b.js(`[...document.querySelectorAll('.tvcp-search-tab button')].find((x) => /Track Show/.test(x.innerText)).click()`);
      await sleep(4000);
      await b.shot('pchttps-6-calendar-shows');
      await b.js(`[...document.querySelectorAll('[class^="tvcp-"] button')].find((x) => /Calendar/.test(x.innerText))?.click()`);
      await sleep(1500);
    }
    await b.shot('pchttps-7-calendar');
  });
}

/** Presses Download and compares the saved file with the provider's. */
async function saves(b, provider, assert, press) {
  const folder = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'solapuri-web-save-'));
  await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
  const where = async () => [await b.js('location.href'), (await b.send('Target.getTargets')).targetInfos.filter((x) => x.type === 'page').length];
  const before = await where();
  await press();
  await b.until('it says so', `document.body.innerText.includes('Downloading. Keep')`);
  let files = [];
  for (let i = 0; i < 150 && !(files.length === 1 && !/\.(crdownload|tmp)$/.test(files[0])); i++) {
    await sleep(100);
    files = readdirSync(folder);
  }
  const wanted = readFileSync(path.join(MEDIA, 'movie.mp4'));
  assert.deepEqual(files, ['Test Movie 1 (2000).mp4']);
  assert.ok(readFileSync(path.join(folder, files[0])).equals(wanted), 'the saved film is not the same');
  assert.deepEqual(await where(), before, 'the page went somewhere else, or a new tab opened');
  rmSync(folder, { recursive: true });
}

async function mobilehttps({ b, provider, step, assert }) {
  await step('a provider without https: a link leads to the http page', async () => {
    await b.click('.brand-intro');
    await b.until('the form', `document.querySelector('.m-add')`);
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    for (const [i, text] of [[1, 'http://old.test'], [2, 'demo'], [3, 'demo']]) {
      await b.js(`document.querySelectorAll('.m-field input')[${i}].focus()`);
      await b.send('Input.insertText', { text });
    }
    await b.click('.m-add .m-primary');
    await leadsToHttp(b, assert);
    assert.ok(await b.js(`document.querySelector('.m-error').innerText.includes('does not answer over https')`));
    await b.shot('mobilehttps-1-link');
    await b.goto(await b.js('location.href'));
  });
  await step('a provider with https plays, though its lists say http', async () => {
    await b.click('.brand-intro');
    await addOnPhone(b, provider, 'Test Phone');
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await b.playing();
    await b.sounding();
    await b.until('the programme', `document.querySelector('.m-nownext')?.innerText.includes('Show 7-')`, 20_000);
    await b.shot('mobilehttps-2-live');
  });
  await step('a movie plays', async () => {
    await b.click('Movies', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.click('.m-poster');
    await b.click('.m-details .m-primary');
    await b.playing();
  });
  await step('Download saves the film on the device', async () => {
    await restart(b);
    await b.click('Movies', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.click('.m-poster');
    await saves(b, provider, assert, () => b.click('Download', { inside: '.m-details' }));
  });
}

/** What the Android app can do and a browser can too. */
async function mobilemore({ b, provider, step, assert }) {
  const folder = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'solapuri-web-save-'));
  await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
  const saved = async (ending) => {
    for (let i = 0; i < 100; i++) {
      const file = readdirSync(folder).find((f) => f.endsWith(ending));
      if (file) return path.join(folder, file);
      await sleep(100);
    }
    throw new Error(`no ${ending} was saved: ${readdirSync(folder)}`);
  };
  const sheet = (label) => b.click(label, { inside: '.m-sheet' });
  const home = async () => {
    await restart(b);
    await b.until('Home', `document.querySelector('.m-quick')`);
    await sleep(900);
  };
  await step('adds a playlist; Home has every shortcut of the app', async () => {
    await b.click('.brand-intro');
    await addOnPhone(b, provider, 'Test Phone');
    await sleep(900);
    for (const name of ['TV Guide', 'Catch-up', 'Multi-screen', 'Downloads', 'My list', 'Playlists', 'Settings']) assert.ok(await b.js(`document.querySelector('.m-quick').innerText.includes('${name}')`), name);
    await b.shot('more-1-home');
  });
  await step('Multi-screen: two channels at once, a tap moves the sound', async () => {
    await b.click('Multi-screen');
    for (const channel of ['Channel 3', 'Channel 4']) {
      await b.click('Add channel');
      await b.fill('.m-sheet input', channel);
      await sleep(500);
      await b.click('.m-sheet .m-channel');
      await sleep(600);
    }
    const videos = `[...document.querySelectorAll('.m-window video')]`;
    await b.until('both play', `(async () => { const v = ${videos}; const a = v.map((x) => x.currentTime); await new Promise((r) => setTimeout(r, 500)); return v.length === 2 && v.every((x, i) => x.videoWidth && x.currentTime > a[i]); })()`, 25_000);
    // The first channel has the sound (it was put in the lower window).
    assert.deepEqual(await b.js(`${videos}.map((v) => v.muted)`), [true, false]);
    await b.js(`document.querySelectorAll('.m-window__tap')[0].click()`);
    await b.until('the sound moved', `${videos}.map((v) => v.muted).join() === 'false,true'`);
    assert.equal(provider.state.open, 2);
    await b.shot('more-2-multi');
    await b.js('history.back()');
    await b.until('Home again', `document.querySelector('.m-layer:not([inert]) .m-quick')`);
    await sleep(600);
    assert.equal(provider.state.open, 0, 'the windows still hold connections');
  });
  await step('Record: the channel that is watched, to a file, over one connection', async () => {
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await b.playing();
    await b.hold('Channel 7', { inside: '.m-channel.is-on' });
    await b.until('the menu', `document.querySelector('.m-sheet')?.innerText.includes('Record until')`);
    await b.shot('more-3-channel-menu');
    await b.click('Record until', { inside: '.m-sheet' });
    await b.until('REC', `document.querySelector('.m-player').innerText.includes('REC')`);
    await sleep(3500);
    assert.equal(provider.state.open, 1, 'the recording took a second connection');
    await b.playing();
    await b.hold('Channel 7', { inside: '.m-channel.is-on' });
    await sheet('Stop recording');
    const file = readFileSync(await saved('.ts'));
    assert.ok(file.length > 100_000 && file[0] === 0x47 && file[188] === 0x47, `not a recording: ${file.length} bytes`);
  });
  await step('the player: channel list, swipes for brightness and volume, display mode for all', async () => {
    await home();
    await b.click('Live TV', { inside: '.m-nav' });
    await b.click('Sport');
    await b.click('Channel 7');
    await b.playing();
    await b.click('Channel 7', { inside: '.m-channel.is-on' });
    await b.until('full screen', `document.querySelector('.m-player--full')`);
    const press = (label) => b.js(`document.querySelector('.m-controls [aria-label="${label}"]').click()`);
    await press('Channels');
    await b.until('the list', `document.querySelector('.m-sheet--tall')?.innerText.includes('Channel 12')`);
    await sleep(400);
    await b.shot('more-4-channels');
    await sheet('Channel 12');
    await b.until('it switched', `document.querySelector('.m-controls__title').innerText.includes('Channel 12')`);
    await sleep(700);
    await b.playing();
    const size = await b.js(`({ w: innerWidth, h: innerHeight })`);
    await b.swipe({ x: size.w * 0.8, y: size.h * 0.35 }, { x: size.w * 0.8, y: size.h * 0.6 });
    const volume = await b.js(`document.querySelector('.m-player video').volume`);
    assert.ok(volume < 0.8 && volume > 0.2, `volume ${volume}`);
    await b.swipe({ x: size.w * 0.2, y: size.h * 0.35 }, { x: size.w * 0.2, y: size.h * 0.6 });
    assert.ok(Number(await b.js(`document.querySelector('.m-dimmer')?.style.opacity`)) > 0.2, 'not darker');
    await b.shot('more-5-player');
    await press('Display mode');
    await sheet('16:9');
    await press('Display mode');
    await sheet('Apply to all channels');
    assert.equal(await b.js(`JSON.parse(localStorage.getItem('solapuri.settings.v1')).displayMode`), 'r169');
    await press('Multi-screen');
    await b.until('Multi-screen', `document.querySelector('.m-layer:not([inert]) .m-multi')`);
    await home();
  });
  await step('a reminder: set in the guide, pops up, opens the channel', async () => {
    await b.click('TV Guide');
    await b.until('the guide', `document.querySelector('.m-grid')?.innerText.includes('Show 3-')`, 20_000);
    const later = `[...document.querySelectorAll('.m-grid__row')].find((r) => r.innerText.includes('Channel 3')).querySelectorAll('.m-cell:not(.past):not(.now)')[0]`;
    await b.js(`${later}.click()`);
    await b.until('its menu', `document.querySelector('.m-sheet')?.innerText.includes('Schedule recording')`);
    await b.shot('more-6-programme');
    await sheet('Set reminder');
    await sleep(300);
    await sheet('When it starts');
    await b.until('the bell', `${later}.querySelector('svg')`);
    // The time is moved, not the clock.
    await b.js(`localStorage.setItem('solapuri.reminders.v1', localStorage.getItem('solapuri.reminders.v1').replace(/"atMs":\\d+/, '"atMs":1'))`);
    await home();
    await b.until('the pop-up', `document.querySelector('.m-sheet')?.innerText.includes('Channel 3')`, 15_000);
    await b.shot('more-7-reminder');
    await sheet('Watch');
    await b.playing();
    await home();
  });
  await step('a planned recording starts by itself and is saved', async () => {
    await home();
    await b.click('TV Guide');
    await b.until('the guide', `document.querySelector('.m-grid')?.innerText.includes('Show 4-')`, 20_000);
    await b.js(`[...document.querySelectorAll('.m-grid__row')].find((r) => r.innerText.includes('Channel 4')).querySelectorAll('.m-cell:not(.past):not(.now)')[0].click()`);
    await sheet('Schedule recording');
    await b.until('it is planned', `JSON.parse(localStorage.getItem('solapuri.downloads.v1')).some((s) => s.state === 'waiting' && s.from > Date.now())`);
    // Its time is moved, not the clock.
    await b.js(`localStorage.setItem('solapuri.downloads.v1', JSON.stringify(JSON.parse(localStorage.getItem('solapuri.downloads.v1')).map((s) => (s.state === 'waiting' ? { ...s, from: 1 } : s))))`);
    const had = readdirSync(folder).filter((f) => f.endsWith('.ts')).length;
    await home();
    await b.click('Downloads', { inside: '.m-quick' });
    await b.click('Recordings');
    await b.until('it records', `/Recording · [\\d.]+ MB/.test(document.querySelector('.m-layer:not([inert])').innerText)`, 25_000);
    await sleep(2500);
    await b.shot('more-9-recording');
    await b.click('[aria-label="Stop recording"]');
    for (let i = 0; i < 80 && readdirSync(folder).filter((f) => f.endsWith('.ts')).length === had; i++) await sleep(100);
    assert.equal(readdirSync(folder).filter((f) => f.endsWith('.ts')).length, had + 1, `not saved: ${readdirSync(folder)}`);
    await home();
  });
  await step('Parental controls: a locked group needs the PIN', async () => {
    const settings = `[aria-label="Settings panel"]`;
    const type = async (text) => {
      await b.until('the question', `document.querySelector('input[type="password"]')`);
      await sleep(150);
      await b.send('Input.insertText', { text });
      await b.click('Save');
      await sleep(400);
    };
    await b.click('Settings', { inside: '.m-nav' });
    await sleep(500);
    await b.click('Parental controls', { inside: settings });
    await b.click('Off · set a PIN', { inside: settings });
    await type('1234');
    await type('1234');
    await b.until('it is on', `document.querySelector('${settings}').innerText.includes('On · unlocked')`);
    await b.shot('more-8-parental');
    await b.click('Locked groups', { inside: settings });
    await b.click('News', { inside: settings });
    await home();
    await b.click('Live TV', { inside: '.m-nav' });
    await b.until('one group less', `/240/.test(document.querySelector('.m-groups').innerText)`);
    await b.click('News');
    await b.until('the PIN', `document.querySelector('.m-pin input')`);
    for (const [pin, right] of [['9999', false], ['1234', true]]) {
      await b.js(`document.querySelector('.m-pin input').focus()`);
      await b.send('Input.insertText', { text: pin });
      await b.click('Unlock');
      await b.until(right ? 'open' : 'refused', right ? `document.body.innerText.includes('Channel 6')` : `document.querySelector('.m-pin').innerText.includes('Wrong PIN')`);
    }
  });
  await step('Back up and restore', async () => {
    await b.click('Settings', { inside: '.m-nav' });
    await sleep(500);
    const settings = `[aria-label="Settings panel"]`;
    // Settings > Playlists asks for the PIN after a reload; General does not.
    await b.click('General', { inside: settings });
    await b.click('Back up data', { inside: settings });
    await b.click('Include logins', { inside: settings });
    const file = await saved('.json');
    const made = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(made.format, 'solapuri-streams-backup');
    assert.deepEqual([made.playlists[0].type, made.playlists[0].username, made.playlists[0].password], ['XTREAM', 'demo', 'demo']);
    assert.deepEqual(made.lockedCategories.map((l) => [l.kind, l.categoryId]), [['LIVE', '1']]);
    // As the Android app writes it: another number for the playlist, a favourite and a watch position.
    writeFileSync(file, JSON.stringify({ ...made, playlists: [{ ...made.playlists[0], id: 7 }], favorites: [{ playlist: 7, kind: 'LIVE', itemId: '1002' }], progress: [{ playlist: 7, kind: 'MOVIE', itemId: '5003', title: 'x', positionMs: 30000, durationMs: 60000, updatedAt: Date.now() }], lockedCategories: [] }));
    await b.pickFile(file, () => b.click('Restore data', { inside: settings }));
    await b.until('it tells', `document.body.innerText.includes('1 matched, 1 favourites, 1 watch positions')`);
    await home();
    await b.until('the film to go on with', `document.body.innerText.includes('Continue watching') && document.body.innerText.includes('Test Movie 4')`);
    if (!(await b.js('isSecureContext'))) {
      // A playlist that is not here yet is made, and loads when it is opened.
      writeFileSync(file, JSON.stringify({ ...made, playlists: [{ ...made.playlists[0], id: 9, name: 'Second', serverUrl: provider.url.replace('provider.test', 'second.test') }], favorites: [], progress: [], lockedCategories: [] }));
      await b.click('Settings', { inside: '.m-nav' });
      await sleep(500);
      await b.click('General', { inside: settings });
      await b.pickFile(file, () => b.click('Restore data', { inside: settings }));
      await b.until('it tells', `document.body.innerText.includes('1 new playlist')`);
      await home();
      await b.click('Playlists', { inside: '.m-quick' });
      await sheet('Second');
      await b.until('it loads', `/Second/.test(document.body.innerText) && /300 channels/.test(document.body.innerText) && !document.querySelector('.m-sheet')`, 20_000);
      await b.click('Playlists', { inside: '.m-quick' });
      await sheet('Test Phone');
      await sleep(1500);
    }
    await b.click('My list');
    await b.until('the favourite', `document.querySelector('.m-layer:not([inert])').innerText.includes('Channel 3')`);
  });
  await step('every page of the settings opens', async () => {
    await home();
    await b.click('Settings', { inside: '.m-nav' });
    await sleep(500);
    const list = `[...document.querySelectorAll('[aria-label="Settings panel"] [data-link-page]')].map((x) => x.dataset.linkPage)`;
    const seen = new Set();
    const visit = async (deep) => {
      await sleep(160);
      for (const page of await b.js(list)) {
        if (seen.has(page) || page === 'about/source' || page.includes('/order')) continue;
        seen.add(page);
        await b.js(`document.querySelector('[data-link-page="${page}"]').click()`);
        await sleep(160);
        assert.ok((await b.js(`document.querySelectorAll('[aria-label="Settings panel"] .tv-focusable, [aria-label="Settings panel"] div').length`)) > 3, `${page} is empty`);
        if (deep < 4) await visit(deep + 1);
        await b.js('history.back()');
        await sleep(160);
      }
    };
    await visit(0);
    assert.ok(seen.size >= 20, `only ${seen.size} pages: ${[...seen]}`);
  });
  rmSync(folder, { recursive: true, force: true });
}

/** A folder for saved files, and waiting for one that is complete. */
async function saving(b) {
  const folder = mkdtempSync(path.join(process.env.TEMP || os.tmpdir(), 'solapuri-web-save-'));
  await b.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: folder });
  return {
    folder,
    async saved(ending) {
      for (let i = 0; i < 150; i++) {
        const file = readdirSync(folder).find((f) => f.endsWith(ending));
        if (file) return path.join(folder, file);
        await sleep(100);
      }
      throw new Error(`no ${ending} was saved: ${readdirSync(folder)}`);
    },
  };
}

/** What the Android TV app can do and a TV browser can too. */
async function tvmore({ b, provider, step, assert }) {
  const { folder, saved } = await saving(b);
  const menu = `[...document.querySelectorAll('.tv-row-focus')].map((x) => x.innerText).join('|')`;
  const pick = (label) => b.js(`[...document.querySelectorAll('button')].filter((x) => (x.getAttribute('aria-label') || x.innerText).trim().startsWith(${JSON.stringify(label)})).pop().click()`);
  const section = async (id) => {
    for (let i = 0; i < 5 && !(await b.js(`Boolean(document.querySelector('[data-nav-id="${id}"]'))`)); i++) await b.key('ArrowLeft', { gap: 450 });
    await b.js(`document.querySelector('[data-nav-id="${id}"]').click()`);
    await sleep(500);
  };
  const focused = () => b.js(`document.activeElement?.innerText || document.activeElement?.getAttribute('aria-label')`);
  await step('adds a playlist', async () => {
    await b.until('the form', `document.querySelector('[data-modal-scope="add-playlist"]')`);
    await b.key('ArrowDown');
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    const inputs = `document.querySelectorAll('[data-modal-scope="add-playlist"] input')`;
    for (const [i, text] of [[0, 'Test TV'], [1, provider.url], [2, 'demo'], [3, 'demo']]) {
      await b.js(`${inputs}[${i}].focus()`);
      await b.send('Input.insertText', { text });
    }
    await b.key('Enter');
    await b.playing();
    await b.until('programmes', `document.body.innerText.includes('Show 1-')`);
  });
  await step('holding OK on a channel: record it, over the same connection', async () => {
    await b.key('Enter', { hold: 650 });
    await b.until('the menu', `/Record until[^]*Set reminder/.test(${menu})`);
    await b.shot('tvmore-1-menu');
    await pick('Record until');
    await sleep(3500);
    assert.equal(provider.state.open, 1, 'the recording took a second connection');
    await b.key('Enter', { hold: 650 });
    await b.until('the menu', `/Stop recording/.test(${menu})`);
    await pick('Stop recording');
    const file = readFileSync(await saved('.ts'));
    assert.ok(file.length > 100_000 && file[0] === 0x47 && file[188] === 0x47, `not a recording: ${file.length} bytes`);
  });
  await step('a reminder: set in the menu, pops up, opens the channel', async () => {
    await b.key('Enter', { hold: 650 });
    await b.until('the menu', `/Set reminder/.test(${menu})`);
    await pick('Set reminder');
    await b.js(`localStorage.setItem('solapuri.reminders.v1', localStorage.getItem('solapuri.reminders.v1').replace(/"atMs":\\d+/, '"atMs":1'))`);
    await restart(b);
    await b.until('the pop-up', `/Starts at .* on /.test(document.body.innerText)`, 15_000);
    await b.shot('tvmore-2-reminder');
    assert.equal((await focused())?.trim(), 'Watch', 'the pop-up has not got the focus');
    await b.key('Enter');
    await b.until('full screen', `[...document.querySelectorAll('video')].some((v) => v.getBoundingClientRect().width > innerWidth * 0.95)`);
    await b.playing();
  });
  await step('the player: Record card and Multiview', async () => {
    for (let i = 0; i < 4 && !(await b.js(`Boolean(document.querySelector('[aria-label="Multiview"]'))`)); i++) await b.key(i ? 'ArrowDown' : 'Enter', { gap: 500 });
    await b.shot('tvmore-3-player');
    await pick('Record');
    await b.until('the card', `/Until I stop it/.test(document.body.innerText)`);
    await b.key('Escape', { gap: 400 });
    for (let i = 0; i < 4 && !(await b.js(`Boolean(document.querySelector('[aria-label="Multiview"]'))`)); i++) await b.key(i ? 'ArrowDown' : 'Enter', { gap: 500 });
    await pick('Multiview');
    await b.until('the windows', `document.querySelectorAll('.tv-window').length === 2`);
    await sleep(500);
    // With the remote: OK on a window, OK on a channel; Right; OK, Down, OK.
    await b.key('Enter', { gap: 700 });
    await b.key('Enter', { gap: 700 });
    await b.key('ArrowRight', { gap: 300 });
    await b.key('Enter', { gap: 700 });
    await b.key('ArrowDown', { gap: 300 });
    await b.key('Enter', { gap: 700 });
    const videos = `[...document.querySelectorAll('video')]`;
    await b.until('both play', `(async () => { const v = ${videos}; const a = v.map((x) => x.currentTime); await new Promise((r) => setTimeout(r, 500)); return v.length === 2 && v.every((x, i) => x.videoWidth && x.currentTime > a[i]); })()`, 25_000);
    assert.deepEqual(await b.js(`${videos}.map((v) => v.muted)`), [false, true]);
    await b.key('Enter', { gap: 400 });
    assert.deepEqual(await b.js(`${videos}.map((v) => v.muted)`), [true, false]);
    assert.equal(provider.state.open, 2);
    await b.shot('tvmore-4-multi');
    await b.key('Enter', { hold: 650 });
    await b.until('its menu', `/Change channel[^]*Remove from this window/.test(${menu})`);
    await b.key('Escape', { gap: 400 });
    await b.key('Escape', { gap: 700 });
    await b.until('the guide', `document.body.innerText.includes('Show 1-') && !document.querySelector('.tv-window')`);
  });
  await step('a film is downloaded and listed under Recordings', async () => {
    await section('movies');
    await b.click('Action');
    await b.click('Test Movie 1 (2000)');
    await b.until('details', `/Download/.test(document.body.innerText)`);
    await b.shot('tvmore-5-details');
    await pick('Download');
    assert.ok(readFileSync(await saved('.mp4')).equals(readFileSync(path.join(MEDIA, 'movie.mp4'))), 'the saved film is not the same');
    await b.key('Escape', { gap: 600 });
    await section('downloads');
    await b.until('both', `/Recordings[^]*MB[^]*Movies[^]*Test Movie 1/.test(document.querySelector('main').innerText)`);
    await b.shot('tvmore-6-recordings');
  });
  await step('a locked group is gone until the PIN is entered', async () => {
    const panel = `[aria-label="Settings panel"]`;
    const type = async (text) => {
      await b.until('the question', `document.querySelector('input[type="password"]')`);
      await sleep(150);
      await b.send('Input.insertText', { text });
      await pick('Save');
      await sleep(400);
    };
    await b.key('Escape', { times: 2, gap: 700 });
    await section('settings');
    await b.click('Parental controls', { inside: panel });
    await b.click('Off · set a PIN', { inside: panel });
    await type('1234');
    await type('1234');
    await b.click('Locked groups', { inside: panel });
    await b.click('News', { inside: panel });
    await restart(b);
    await b.playing();
    // Starts full screen on the last channel; Back goes to the guide.
    await b.key('Escape', { times: 2, gap: 700 });
    const groups = async () => {
      for (let i = 0; i < 3 && !/All channels/.test(await b.js('document.body.innerText')); i++) await b.key('ArrowLeft', { gap: 500 });
      return b.js('document.body.innerText');
    };
    const locked = await groups();
    assert.ok(/Sport/.test(locked) && !/\bNews\n/.test(locked), 'News is still in the list');
    await section('settings');
    await b.click('Parental controls', { inside: panel });
    await b.click('Unlock now', { inside: panel });
    await type('1234');
    await b.key('Escape', { times: 2, gap: 500 });
    assert.ok(/\bNews\n/.test(await groups()), 'News did not come back');
  });
  rmSync(folder, { recursive: true, force: true });
}

// The same on the http page, where a browser allows less.
/**
 * A provider as slow as real ones: lists come bit by bit, and reading the tracks of a film takes longer than anybody waits.
 * The film starts anyway, the list of tracks comes later.
 */
function likeReal(provider) {
  Object.assign(provider.state, { max: '5', filmDelay: 3000, slowLists: true });
}
async function mobilereal({ b, provider, step, assert }) {
  likeReal(provider);
  // Longer than a film waits for its list (film.ts): it starts without, and gets it later.
  provider.state.filmDelay = 10_000;
  const card = `document.querySelector('.loading-card')?.innerText.replace(/\\s+/g, ' ')`;
  await step('adding a playlist tells how far it is', async () => {
    await b.click('.brand-intro');
    // Every state of the card: the last ones are over in a moment.
    await b.js(`void (window.__seen = [], new MutationObserver(() => window.__seen.push(${card} ?? '')).observe(document.body, { subtree: true, childList: true, characterData: true }))`);
    const adding = addOnPhone(b, provider, 'Real');
    await b.until('the card with megabytes', `/Adding your playlist \\d+% .*Signing in.*Movies \\d+\\.\\d MB/.test(${card})`, 60_000);
    await b.shot('real-1-adding');
    await adding;
    const seen = await b.js('window.__seen');
    for (const part of [/Channels 300/, /Movies 60/, /Series 20/, /Saving on this device [\d,]+ of [\d,]+/]) assert.ok(seen.some((x) => part.test(x)), `never told: ${part}`);
    assert.equal(await b.js(`Boolean(document.querySelector('.loading-card'))`), false);
  });
  const film = async (name) => {
    await restart(b);
    await b.click('Movies', { inside: '.m-nav' });
    await b.click('All', { inside: '.m-layer:not([inert]) .m-groups' });
    await b.click(name);
    await b.click('.m-details .m-primary');
  };
  const sheet = `document.querySelector('.m-sheet')?.innerText`;
  await step('a film that is slow to read: starts, says that it looks, then offers every language', async () => {
    const t = Date.now();
    await film('Test Movie 2 (2001)');
    await b.playing(30_000);
    assert.ok(Date.now() - t < 25_000, `started after ${Date.now() - t} ms`);
    await b.js(`document.querySelector('[aria-label="Audio"]').click()`);
    await b.until('it looks', `/Looking for the languages/.test(${sheet})`, 3000);
    await b.shot('real-2-looking');
    await b.until('the languages, in the open list', `/English[^]*Hindi[^]*Tamil/.test(${sheet})`, 30_000);
    await b.shot('real-3-languages');
    await b.click('Hindi', { inside: '.m-sheet' });
    await sleep(11_000);
    await b.playing(30_000);
    const heard = await b.tone();
    assert.ok(near(heard, 880), `heard ${heard} Hz`);
    assert.equal(await b.js(`document.querySelector('[aria-label="Audio"]').textContent.trim()`), 'Hindi');
  });
  await step('a film with only AC3 that is slow to read gets its sound', async () => {
    await film('Test Movie 3 (2002)');
    await b.playing(30_000);
    await b.until('it plays with sound', `document.querySelector('.m-player video').src.startsWith('blob:')`, 40_000);
    await sleep(11_000);
    await b.playing(30_000);
    const heard = await b.tone();
    assert.ok(near(heard, 660), `heard ${heard} Hz`);
  });
  await step('updating tells how far it is, and a tap shows all of it', async () => {
    await restart(b);
    await b.click('Live TV', { inside: '.m-nav' });
    await b.js(`document.querySelector('[aria-label="Update playlist"]').click()`);
    await b.until('the line', `/Updating Real · \\d+%/.test(document.querySelector('.m-sync')?.innerText)`, 5000);
    await b.click('.m-sync');
    await b.until('all of it', `/Updating Real \\d+%/.test(${card})`, 3000);
    await b.shot('real-4-updating');
    await b.until('it is over', `!document.querySelector('.loading-card') && document.body.innerText.includes('Real updated')`, 25_000);
  });
}
async function tvreal({ b, provider, step, assert }) {
  likeReal(provider);
  await step('adding a playlist tells how far it is', async () => {
    await b.until('the form', `document.querySelector('[data-modal-scope="add-playlist"]')`);
    await b.key('ArrowDown');
    await b.until('the start animation ends', `!document.querySelector('.brand-intro')`);
    const inputs = `document.querySelectorAll('[data-modal-scope="add-playlist"] input')`;
    for (const [i, text] of [[0, 'Real'], [1, provider.url], [2, 'demo'], [3, 'demo']]) {
      await b.js(`${inputs}[${i}].focus()`);
      await b.send('Input.insertText', { text });
    }
    await b.key('Enter');
    await b.until('the card with megabytes', `/Movies\\s+\\d+\\.\\d MB/.test(document.querySelector('.loading-card')?.innerText)`, 15_000);
    await b.shot('tvreal-1-adding');
    await b.playing(30_000);
  });
  await step('a film that is slow to read: starts, then offers every language', async () => {
    for (let i = 0; i < 4 && !(await b.js(`Boolean(document.querySelector('[data-nav-id="movies"]'))`)); i++) await b.key('ArrowLeft', { gap: 450 });
    await b.js(`document.querySelector('[data-nav-id="movies"]').click()`);
    await b.click('Comedy');
    await b.click('Test Movie 2 (2001)');
    await b.until('details', `/Play|Resume/.test(document.body.innerText)`);
    await b.click('Play');
    await b.playing();
    const button = `[...document.querySelectorAll('button')].find((x) => [x.getAttribute('aria-label'), x.title, x.innerText.trim()].includes('Audio'))`;
    for (let i = 0; i < 4 && !(await b.js(`Boolean(${button})`)); i++) await b.key(i ? 'ArrowDown' : 'Enter', { gap: 400 });
    await b.js(`${button}.click()`);
    const choice = `[...document.querySelectorAll('button')].find((x) => x.innerText.startsWith('Hindi'))`;
    await b.until('Hindi', `Boolean(${choice})`, 30_000);
    await b.shot('tvreal-2-languages');
    await b.js(`${choice}.click()`);
    await sleep(8000);
    await b.playing(20_000);
    const heard = await b.tone();
    assert.ok(near(heard, 880), `heard ${heard} Hz`);
  });
}
async function pcreal({ b, provider, step, assert }) {
  likeReal(provider);
  await step('adding a playlist tells what it is doing', async () => {
    await addOnPc(b, provider);
    await b.until('the line', `/\\d+\\.\\d MB/.test(document.querySelector('.sync-line')?.innerText)`, 20_000);
    await b.shot('pcreal-1-adding');
    for (let i = 0; i < 400 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
    await b.until('the line is gone', `!document.querySelector('.sync-line')`, 30_000);
    await b.click('✕');
  });
  await step('a film that is slow to read: starts, then offers every language', async () => {
    await b.click('Movies', { inside: '.title-bar' });
    await b.until('movies', `document.body.innerText.includes('Test Movie 2')`);
    await sleep(500);
    await b.click('Test Movie 2 (2001)');
    await sleep(900);
    await b.click('Play');
    await b.playing();
    await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 620 });
    await b.js(`[...document.querySelectorAll('[title="Audio / Language (A)"], [title="Select audio track (A)"]')].find((x) => x.offsetWidth).click()`);
    await b.until('the languages', `/English[^]*Hindi[^]*Tamil/.test(document.querySelector('.track-modal')?.innerText)`, 30_000);
    await b.shot('pcreal-2-languages');
    await b.click('Hindi', { inside: '.track-modal' });
    await sleep(8000);
    await b.playing(20_000);
    const heard = await b.tone();
    assert.ok(near(heard, 880), `heard ${heard} Hz`);
  });
}

export const flows = { mobilereal, tvreal, pcreal, mobilemore, mobileplain: mobilemore, tvmore, pchttps, mobilehttps, pcslow, mobileslow, tvmoved, pcmoved, mobilemoved, tv, oldtv: tv, pc, pcsecure: pc, tablet, mobile, tvblocked, pcblocked, mobileblocked };

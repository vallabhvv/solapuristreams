// An update keeps everything: the old build gets a playlist, favourites and settings, then the new build opens at the same address.
//   node test/update.mjs <tv|mobile|pc> <folder of the old build> [folder of the new build]
import assert from 'node:assert/strict';
import { openBrowser, sleep } from './browser.mjs';
import { addOnPc, addOnPhone, addOnTv } from './flows.mjs';
import { startProvider } from './mock-provider.mjs';

const { createServer, loadFiles } = await import('../server/server.mjs');
const [layout, before, after] = process.argv.slice(2);
const UA = {
  tv: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/94.0.4606.31 TV Safari/537.36',
  mobile: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
};
const provider = await startProvider({ host: 'provider.test' });
const builds = [loadFiles(before), loadFiles(after)].map((f) => createServer(f));
let now = 0;
const { createServer: listen } = await import('node:http');
const site = listen((req, res) => builds[now].emit('request', req, res));
const port = await new Promise((r) => site.listen(0, '127.0.0.1', () => r(site.address().port)));
const page = `http://web.test:${port}/`;
const b = await openBrowser({ width: layout === 'mobile' ? 390 : 1440, height: 860, touch: layout === 'mobile', ua: UA[layout], shots: process.env.SHOTS, args: ['--host-resolver-rules=MAP *.test 127.0.0.1'] });
/** Everything the app keeps outside its databases. */
const kept = () => b.js(`Object.fromEntries(Object.keys(localStorage).sort().map((k) => [k, localStorage.getItem(k)]))`);
/** Rows in the database of the TV and phone layout. */
const rows = () => b.js(`new Promise((ok) => { const o = indexedDB.open('solapuri_streams_tv'); o.onsuccess = async () => { const out = {}; for (const s of o.result.objectStoreNames) out[s] = await new Promise((r) => { const q = o.result.transaction(s).objectStore(s).count(); q.onsuccess = () => r(q.result); }); o.result.close(); ok(out); }; })`);
try {
  await b.goto(page);
  if (layout === 'pc') {
    await addOnPc(b, provider);
    for (let i = 0; i < 400 && !provider.state.requests.includes('/xmltv.php'); i++) await sleep(100);
    await sleep(3000);
    await b.click('✕');
    await b.click('Live TV', { inside: '.title-bar' });
    await b.until('channels', `document.body.innerText.includes('Channel 3')`);
    await b.js(`[...document.querySelectorAll('.guide-panel [class*="favorite"], .guide-panel [class*="star"]')].find((x) => x.closest('button') || x.tagName === 'BUTTON')?.click()`);
    // Longer than the copy of the database needs (db.worker.ts).
    await sleep(6000);
    const favourites = `(/Favorites\\s*(\\d+)/.exec(document.body.innerText) || [])[1]`;
    const had = [await b.js(favourites), await kept()];
    now = 1;
    await b.goto(page);
    await b.until('the app', `document.querySelector('.title-bar')`);
    await sleep(2500);
    await b.click('Get Started'); // what is new in this version
    if (!(await b.js(`Boolean(document.querySelector('.guide-panel.visible'))`))) await b.click('Live TV', { inside: '.title-bar' });
    await b.until('the channels are still there', `document.body.innerText.includes('Channel 3') && /All Channels\\s*300/.test(document.body.innerText)`, 20_000);
    await sleep(800);
    assert.equal(await b.js(favourites), had[0], 'favourites');
    // Every setting of before is there; new ones may have come.
    const has = await kept();
    for (const [k, v] of Object.entries(had[1])) {
      if (!/settings|theme|sources/i.test(k)) continue;
      if (v.startsWith('{')) for (const [s, x] of Object.entries(JSON.parse(v))) assert.deepEqual(JSON.parse(has[k])[s], x, `: ${s}`);
      else assert.equal(has[k], v, k);
    }
    console.log(`passed  update pc: 300 channels, ${had[0]} favourite(s), ${Object.keys(had[1]).length} saved values`);
  } else {
    if (layout === 'mobile') {
      await b.click('.brand-intro');
      await addOnPhone(b, provider, 'Test');
    } else await addOnTv(b, provider);
    await sleep(4000);
    // As the app writes them.
    await b.js(`(async () => {
      const o = await new Promise((r) => { const q = indexedDB.open('solapuri_streams_tv'); q.onsuccess = () => r(q.result); });
      const all = (s) => new Promise((r) => { const q = o.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
      const [ch, mv, pl] = [await all('channels'), await all('movies'), await all('playlists')];
      localStorage.setItem('solapuri.favourites.v1', JSON.stringify([ch[4].id, mv[1].id]));
      localStorage.setItem('solapuri.renames.v1', JSON.stringify({ [ch[6].id]: 'My own name' }));
      const s = JSON.parse(localStorage.getItem('solapuri.settings.v1') || '{}');
      localStorage.setItem('solapuri.settings.v1', JSON.stringify({ ...s, theme: 'emerald', displayMode: 'zoom', bufferSize: 'large', activePlaylistId: pl[0].id }));
      o.transaction('watchProgress', 'readwrite').objectStore('watchProgress').put({ id: mv[0].id, playlistId: pl[0].id, kind: 'movie', title: mv[0].name, positionMs: 30000, durationMs: 60000, updatedAt: Date.now() });
      await new Promise((r) => setTimeout(r, 300));
      o.close();
    })()`);
    const had = [await kept(), await rows()];
    now = 1;
    await b.goto(page);
    await sleep(6000);
    const has = [await kept(), await rows()];
    for (const k of ['solapuri.favourites.v1', 'solapuri.renames.v1']) assert.equal(has[0][k], had[0][k], k);
    const [old, fresh] = [had, has].map((x) => JSON.parse(x[0]['solapuri.settings.v1']));
    for (const k of ['theme', 'displayMode', 'bufferSize', 'activePlaylistId']) assert.equal(fresh[k], old[k], k);
    for (const k of Object.keys(old)) assert.ok(k in fresh, `the setting ${k} is gone`);
    for (const s of ['playlists', 'channels', 'movies', 'series', 'watchProgress']) assert.equal(has[1][s], had[1][s], s);
    assert.ok(await b.js(`!document.querySelector('.m-add, [data-modal-scope="add-playlist"]')`), 'it asks for a playlist again');
    await b.shot(`update-${layout}`);
    // An update of the playlist keeps them as well.
    console.log(`passed  update ${layout}: ${JSON.stringify(has[1])}`);
  }
} catch (err) {
  console.log(`FAILED  update ${layout}: ${err.message}`);
  await b.shot(`update-${layout}-failed`);
  process.exitCode = 1;
}
await b.close();
process.exit();

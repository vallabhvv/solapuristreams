// node --test server/
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from './server.mjs';

const files = new Map([
  ['/index.html', { body: Buffer.from('<p>page</p>'), type: 'text/html', gz: null }],
  ['/assets/a.js', { body: Buffer.from('1'), type: 'text/javascript', gz: null }],
]);
const app = createServer(files);
const url = await new Promise((r) => app.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${app.address().port}`)));
after(() => app.close());

test('gives out the page and its files', async () => {
  assert.equal(await (await fetch(`${url}/?layout=tv`)).text(), '<p>page</p>');
  assert.match((await fetch(`${url}/assets/a.js`)).headers.get('cache-control'), /immutable/);
});

test('takes notes only where a log is kept, and only from its own page', async () => {
  const notes = [];
  const home = createServer(() => files, (...note) => notes.push(note));
  const at = await new Promise((r) => home.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${home.address().port}`)));
  const post = (to, origin) => fetch(`${to}/note`, { method: 'POST', body: JSON.stringify({ text: 'FAILED\nx', url: 'http://p/live/u/p/1.ts' }), headers: { origin } });
  assert.equal((await post(at, at)).status, 204);
  assert.equal((await post(at, 'http://evil.example')).status, 404);
  assert.equal((await post(url, url)).status, 404);
  assert.equal((await fetch(`${at}/note`, { method: 'POST', body: 'nonsense', headers: { origin: at } })).status, 204);
  assert.deepEqual(notes, [['FAILED x', 'http://p/live/u/p/1.ts']]);
  home.close();
});

test('and nothing else: no relay, no other files', async () => {
  for (const path of ['/relay?u=http%3A%2F%2Fexample.com%2F', '/pass', '/%2e%2e/package.json', '/assets/']) assert.equal((await fetch(url + path)).status, 404, path);
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
});

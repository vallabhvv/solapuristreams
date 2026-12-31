// Opens the built app in a real browser at TV, PC and phone sizes, adds a playlist from the fake provider and uses it.
//   node test/layouts.mjs [tv] [oldtv] [pc] [tablet] [mobile] [pcsecure] [tvblocked] [pcblocked] [mobileblocked]
//                         [tvmoved] [pcmoved] [mobilemoved] [pcslow] [mobileslow] [pchttps] [mobilehttps] [mobilemore] [mobileplain] [tvmore]
//                         [tvreal] [pcreal] [mobilereal] [tvpointer] [tvnew] [pcnew] [mobilenew]   another build: APP=<folder>
// The page and the provider are two different http websites, as they are online. "blocked": the provider does not allow
// websites (no CORS). "moved": it does, but the server it hands the streams to does not. "pcsecure": as on https.
// "https": website and provider answer over https only, as set up in deploy/nginx.conf (OPENSSL=<program> makes a certificate for
// the test). Screenshots: SHOTS=<folder>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { openBrowser, sleep } from './browser.mjs';
import { startProvider } from './mock-provider.mjs';

const { createServer, loadFiles } = await import('../server/server.mjs');
const { flows, restart } = await import('./flows.mjs');
const wanted = process.argv.slice(2);

const DEVICES = {
  tv: { width: 1920, height: 1080, ua: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 7.0) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/4.0 Chrome/94.0.4606.31 TV Safari/537.36' },
  pcsecure: { width: 1440, height: 860, site: 'localhost' },
  oldtv: { width: 1920, height: 1080, old: true, ua: 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 4.0) AppleWebKit/538.1 (KHTML, like Gecko) Version/4.0 TV Safari/538.1' },
  pc: { width: 1440, height: 860 },
  tablet: { width: 1180, height: 820, scale: 1, touch: true, ua: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  mobile: { width: 390, height: 844, scale: 2, touch: true, ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' },
};

for (const name of ['tv', 'pc', 'mobile']) {
  DEVICES[`${name}blocked`] = { ...DEVICES[name], cors: false };
  DEVICES[`${name}moved`] = { ...DEVICES[name], streamCors: false };
  if (name !== 'tv') DEVICES[`${name}slow`] = { ...DEVICES[name], streamCors: false, startDelay: 8000 };
}

for (const name of ['pc', 'mobile']) DEVICES[`${name}https`] = { ...DEVICES[name], secure: true };
DEVICES.mobilemore = { ...DEVICES.mobile, secure: true };
DEVICES.mobileplain = DEVICES.mobile;
// What came with 1.0.2 (new.mjs).
for (const name of ['tv', 'pc', 'mobile']) DEVICES[`${name}new`] = DEVICES[name];
for (const name of ['tv', 'pc', 'mobile']) DEVICES[`${name}real`] = DEVICES[name];
DEVICES.tvmore = { ...DEVICES.tv, secure: true, ua: 'Mozilla/5.0 (Linux; Android 12; Android TV; BRAVIA 4K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36' };

// A TV browser's own bar takes height.
DEVICES.tvpointer = { ...DEVICES.tv, height: 960 };

let certificate;
function testCertificate() {
  if (certificate) return certificate;
  const at = path.join(process.env.TEMP || os.tmpdir(), `solapuri-web-${process.pid}`);
  execFileSync(process.env.OPENSSL || 'openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', `${at}.key`, '-out', `${at}.crt`], { stdio: 'ignore' });
  certificate = { key: readFileSync(`${at}.key`), cert: readFileSync(`${at}.crt`) };
  rmSync(`${at}.key`);
  rmSync(`${at}.crt`);
  return certificate;
}

/** What a TV browser without module support sees: only the second, older build. */
function onlyOldScripts(files) {
  const page = files.get('/index.html');
  const html = page.body.toString().replace(/<script\b[^>]*type="module"[^>]*>[\s\S]*?<\/script>/g, '').replace(/\bnomodule\b/g, '');
  files.set('/index.html', { body: Buffer.from(html), type: page.type, gz: null });
}

async function run(name) {
  const { site = 'web.test', cors = true, streamCors, startDelay, secure } = DEVICES[name];
  const tls = secure ? testCertificate() : undefined;
  const provider = await startProvider({ cors, streamCors, startDelay, host: 'provider.test', streamHost: 'streams.test', tls });
  const files = loadFiles(process.env.APP);
  if (DEVICES[name].old) onlyOldScripts(files);
  const notes = [];
  const app = createServer(files, (t) => notes.push(t));
  const strangers = [];
  let sent = 0;
  app.prependListener('request', (req, res) => {
    const before = req.socket.bytesWritten;
    res.on('close', () => (sent += req.socket.bytesWritten - before));
    const path = new URL(req.url, 'http://x').pathname;
    if (path !== '/' && !files.has(path) && !(path === '/note' && site === 'localhost')) strangers.push(path);
  });
  const door = secure
    ? https.createServer(tls, (req, res) => {
      res.setHeader('content-security-policy', 'upgrade-insecure-requests');
      app.emit('request', req, res);
    })
    : app;
  const port = await new Promise((r) => door.listen(0, '127.0.0.1', () => r(door.address().port)));
  const browser = await openBrowser({ ...DEVICES[name], shots: process.env.SHOTS, args: secure
    ? ['--ignore-certificate-errors', `--host-resolver-rules=MAP provider.test:443 127.0.0.1:${provider.ports[0]}, MAP streams.test:443 127.0.0.1:${provider.ports[1]}, MAP old.test 127.0.0.1:9, MAP *.test 127.0.0.1`]
    : ['--host-resolver-rules=MAP *.test 127.0.0.1'] });
  const done = [];
  let failure = null;
  const step = async (title, work) => {
    if (process.env.STEPS && done.length && !new RegExp(process.env.STEPS).test(title)) return;
    const t = Date.now();
    try {
      await work();
    } catch (err) {
      if (!process.env.GO_ON) throw err;
      // Looking for faults: tells this one and goes on with the next step from a fresh page.
      failure ??= err;
      done.push(`  >>  ${title}: ${err.message}`);
      await browser.shot(`${name}-failed-${done.length}`).catch(() => {});
      await restart(browser).catch(() => {});
      await sleep(900);
      return;
    }
    done.push(`  ok  ${title} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  };
  try {
    await browser.goto(`${secure ? 'https' : 'http'}://${site}:${port}/`);
    assert.equal(await browser.js('isSecureContext'), site === 'localhost' || Boolean(secure));
    await flows[name]({ b: browser, provider, step, assert, sleep });
    assert.deepEqual(strangers, [], 'the website was asked for more than its own files');
    assert.equal(notes.some((n) => /plays: picture 640x360, sound yes/.test(n)), site === 'localhost', `notes: ${notes}`);
    assert.ok(!notes.some((n) => /demo|provider\.test/.test(n)), 'a note contains the address or login');
    done.push(`  ok  the website sent ${(sent / 1e6).toFixed(1)} MB (its own files), the provider ${(provider.state.sent / 1e6).toFixed(1)} MB`);
  } catch (err) {
    failure = err;
    if (process.env.ERRORS) browser.errors.push(`provider was asked: ${[...new Set(provider.state.requests)].slice(-12).join('  ')}`);
    await browser.shot(`${name}-failed`).catch(() => {});
  }
  await browser.close();
  door.closeAllConnections();
  door.close();
  await sleep(300);
  if (!failure && provider.state.open !== 0) failure = new Error(`${provider.state.open} live streams were left open at the provider`);
  provider.close();
  return { name, done, failure, errors: browser.errors };
}

const names = Object.keys(DEVICES).filter((n) => (wanted.length === 0 ? !(DEVICES[n].old && process.env.QUICK) : wanted.includes(n)));
// A busy PC: AT_ONCE=2 opens fewer browsers together, SLOW=3 waits three times as long.
const AT_ONCE = Number(process.env.AT_ONCE) || 5;
const results = [];
for (let i = 0; i < names.length; i += AT_ONCE) results.push(...(await Promise.all(names.slice(i, i + AT_ONCE).map(run))));
for (const r of results) {
  console.log(`${r.failure ? 'FAILED' : 'passed'}  ${r.name}`);
  console.log(r.done.join('\n'));
  if (r.failure) console.log(`  >>  ${r.failure.message}`);
  if (process.env.ERRORS) console.log(r.errors.map((e) => `  !!  ${String(e).slice(0, 220)}`).join('\n'));
}
process.exit(results.some((r) => r.failure) ? 1 : 0);

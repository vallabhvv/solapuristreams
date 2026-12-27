// Hands out the built page, for trying it on this PC (Start-Web.cmd) and for the tests. Online, nginx does this by itself
// (deploy/nginx.conf). Playlists and streams never pass here: the viewer's browser gets them itself. (At home only, a stream
// that failed is asked for once more, to note why: check.mjs.)
//   node server/server.mjs      http://localhost:8080   (PORT and HOST can be set in the environment)
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};
const SQUEEZE = /^(text\/|application\/(json|wasm|manifest)|font\/ttf|image\/svg)/;

export function loadFiles(dir = DIST, base = '') {
  const files = new Map();
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      for (const [k, v] of loadFiles(full, `${base}/${name}`)) files.set(k, v);
      continue;
    }
    const body = readFileSync(full);
    const type = TYPES[path.extname(name).toLowerCase()] ?? 'application/octet-stream';
    files.set(`${base}/${name}`, { body, type, gz: SQUEEZE.test(type) ? zlib.gzipSync(body) : null });
  }
  return files;
}

/** `files` may be a function, for a page that can be built again while this runs. `onReport` gets what the player tells. */
export function createServer(files = loadFiles(), onReport) {
  return http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://app');
    if (pathname === '/note' && req.method === 'POST' && onReport && req.headers.origin === `http://${req.headers.host}`) {
      let body = '';
      req.on('data', (d) => body.length < 6000 && (body += d));
      req.on('end', () => {
        let note = {};
        try {
          note = JSON.parse(body);
        } catch {
          // not from the player
        }
        if (typeof note.text === 'string') onReport(note.text.slice(0, 1000).replace(/[^\x20-\x7e\u00b7]/g, ' '), /^https?:\/\//.test(note.url) ? note.url : undefined);
        res.writeHead(204).end();
      });
      return undefined;
    }
    return answer(typeof files === 'function' ? files(pathname) : files, pathname, req, res);
  });
}

function answer(files, pathname, req, res) {
    const file = files.get(pathname === '/' ? '/index.html' : pathname);
    if (!file || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(file ? 405 : 404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end(file ? 'Method not allowed.' : 'Not found.');
    }
    const gz = file.gz && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
    const body = gz ? file.gz : file.body;
    res.writeHead(200, {
      'content-type': file.type,
      'content-length': body.length,
      'cache-control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      'x-content-type-options': 'nosniff',
      vary: 'accept-encoding',
      ...(gz ? { 'content-encoding': 'gzip' } : {}),
    });
    return res.end(req.method === 'HEAD' ? undefined : body);
}

/** Start-Web was opened again while an older one still runs: the new one takes its place. */
function stopOlder(port) {
  const find = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) } | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*server\\server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; 'stopped' }`;
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', find], { encoding: 'utf8' }).includes('stopped');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 8080;
  const page = path.join(DIST, 'index.html');
  let built = 0;
  let files;
  const current = (pathname) => {
    if (!files || pathname === '/') {
      try {
        const time = statSync(page).mtimeMs;
        if (time !== built) (files = loadFiles()), (built = time);
      } catch (err) {
        // being built at this moment: the last version goes on
        if (!files) throw err;
      }
    }
    return files;
  };
  current('/');

  // Why streams play or not, for support. Only on this PC, without addresses and logins.
  const logs = process.env.LOGS || path.resolve(DIST, '../../logs');
  const write = (text) => {
    const line = `${new Date().toLocaleString('sv')}  ${text}`;
    console.log(line);
    mkdirSync(logs, { recursive: true });
    appendFileSync(path.join(logs, 'playback.log'), `${line}\n`);
  };
  let checking = false;
  const report = (text, url) => {
    write(text);
    // One at a time, and after the player let go: many accounts allow only one stream.
    if (!url || checking) return;
    checking = true;
    setTimeout(async () => {
      const { check } = await import('./check.mjs');
      for (const line of await check(url).catch((err) => [`the check failed: ${err.name}`])) write(`    ${line}`);
      checking = false;
    }, 1500);
  };

  const server = createServer(current, report);
  let tries = 0;
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE' && tries++ < 5 && (tries > 1 || (process.platform === 'win32' && stopOlder(port)))) return setTimeout(listen, 400);
    console.error(err.code === 'EADDRINUSE' ? `Another program already uses port ${port}. Close it and try again.` : err);
    return process.exit(1);
  });
  const listen = () => server.listen(port, process.env.HOST || '0.0.0.0');
  server.on('listening', () => {
    console.log(`Solapuri Streams web: http://localhost:${port}   (close this window to stop it)`);
    if (process.env.OPEN_BROWSER === '1') spawn('cmd.exe', ['/c', 'start', '', `http://localhost:${port}`], { stdio: 'ignore' });
  });
  listen();
}

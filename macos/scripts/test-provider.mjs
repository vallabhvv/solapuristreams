// A pretend TV provider for the Mac tests: every kind of stream the app plays, and the usual failures.
// Usage: node test-provider.mjs <media-dir> <port>   (macos-stream-test.sh makes the media)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const [media, port] = [process.argv[2], Number(process.argv[3])];
const base = `http://127.0.0.1:${port}`;
const HLS = 'application/x-mpegurl';
const HOUR = 3600;

const channels = Array.from({ length: 30 }, (_, i) => ({
  num: i + 1, name: ['Maharashtra News', 'Solapur Movies', 'Cricket One', 'Marathi Music', 'Kids World'][i % 5] + (i < 5 ? '' : ` ${i + 1}`),
  stream_type: 'live', stream_id: i + 1, stream_icon: '', epg_channel_id: `ch${i + 1}`, category_id: String(1 + (i % 3)), tv_archive: 1, tv_archive_duration: 7,
}));
const movies = ['Test Movie One', 'Test Movie Two', 'Test Movie Three'].map((name, i) => ({
  num: i + 1, name, stream_id: 500 + i, stream_icon: '', rating: '7.5', added: '1760000000', category_id: '10', container_extension: 'mp4',
}));
const cats = (names, from) => names.map((category_name, i) => ({ category_id: String(from + i), category_name, parent_id: 0 }));

function xtream(action) {
  const now = Math.floor(Date.now() / 1000);
  const hour = Math.floor(now / HOUR) * HOUR;
  const text = (s) => Buffer.from(s).toString('base64');
  switch (action) {
    case null: return {
      user_info: { auth: 1, status: 'Active', username: 'demo', password: 'demo', exp_date: String(now + 30 * 24 * HOUR), max_connections: '3', active_cons: '1', allowed_output_formats: ['ts'] },
      server_info: { url: '127.0.0.1', port: String(port), server_protocol: 'http', timezone: 'UTC', timestamp_now: now },
    };
    case 'get_live_categories': return cats(['News', 'Movies', 'Sport'], 1);
    case 'get_live_streams': return channels;
    case 'get_vod_categories': return cats(['Action'], 10);
    case 'get_vod_streams': return movies;
    case 'get_vod_info': return { info: { plot: 'Made for tests.', duration_secs: 120 }, movie_data: {} };
    case 'get_simple_data_table': return { epg_listings: Array.from({ length: 30 }, (_, i) => ({ id: String(i), title: text(`Past show ${i + 1}`), description: text('Seen.'), start_timestamp: hour - (i + 1) * HOUR, stop_timestamp: hour - i * HOUR, has_archive: 1 })) };
    default: return [];
  }
}

http.createServer((req, res) => {
  const url = new URL(req.url, base);
  const p = url.pathname;
  const h = req.headers;
  console.log(req.method, req.url, `UA=${h['user-agent']};`, h.range ?? '');
  const send = (type, body, code = 200, extra = {}) => res.writeHead(code, { 'content-type': type, 'content-length': Buffer.byteLength(body), ...extra }).end(body);
  const text = (name) => fs.readFileSync(path.join(media, name), 'utf8');
  const file = (name, type) => {
    const full = path.join(media, name);
    if (!fs.existsSync(full)) return send('text/plain', 'no such file', 404);
    const size = fs.statSync(full).size;
    const range = /bytes=(\d+)-(\d*)/.exec(h.range ?? '');
    const from = range ? Number(range[1]) : 0;
    const to = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (from >= size) return res.writeHead(416).end();
    res.writeHead(range ? 206 : 200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(range ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) });
    fs.createReadStream(full, { start: from, end: to }).pipe(res);
  };

  if (p === '/player_api.php') return send('application/json', JSON.stringify(xtream(url.searchParams.get('action'))));
  if (p === '/xmltv.php') return send('application/xml', '<?xml version="1.0"?><tv></tv>');
  if (/^\/(live|movie|timeshift)\//.test(p)) return p.startsWith('/movie/') ? file('movie.mp4', 'video/mp4') : file('plain.ts', 'video/mp2t');

  if (p === '/plain.ts' || p === '/interlaced.ts') return file(p.slice(1), 'video/mp2t');
  if (p === '/movie.mp4') return file('movie.mp4', 'video/mp4');
  // The addresses below have no usual ending, and the server does not say what they are.
  if (p === '/noext/hls') return send('text/plain', text('hls/index.m3u8').replace(/^index/gm, '/hls/index'));
  if (p.startsWith('/hls/')) return file(p.slice(1), 'video/mp2t');
  if (p === '/noext/dash') return send('text/plain', text('dash/index.mpd').replace('<Period', `<BaseURL>${base}/dash/</BaseURL><Period`));
  if (p.startsWith('/dash/')) return file(p.slice(1), 'video/mp4');
  if (p === '/headers.ts') {
    const ok = h['user-agent'] === 'Box/1' && h.referer === 'http://site.example/' && h.origin === 'http://site.example';
    return ok ? file('plain.ts', 'video/mp2t') : send('text/plain', 'headers missing', 403);
  }
  if (p === '/cookie/index.m3u8') return send(HLS, text('hls/index.m3u8').replace(/^index/gm, '/cookie/index'), 200, { 'set-cookie': 'pass=abc; Path=/' });
  if (p.startsWith('/cookie/')) return /pass=abc/.test(h.cookie ?? '') ? file(`hls/${p.slice(8)}`, 'video/mp2t') : send('text/plain', 'cookie missing', 403);
  if (p === '/clearkey.mpd') return send('application/dash+xml', `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT120S" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4" codecs="avc1.42c01e"><Representation id="1" bandwidth="500000" width="640" height="360"><BaseURL>${base}/encrypted.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>`);
  if (p === '/encrypted.mp4') return file('encrypted.mp4', 'video/mp4');
  if (p === '/page.ts') return send('text/html', '<html><body>Sorry</body></html>');
  if (p === '/empty.ts') return send('video/mp2t', '');
  if (p === '/refused.ts') return send('text/plain', 'no', 403);
  return send('text/plain', 'not here', 404);
}).listen(port, '127.0.0.1', () => console.log('ready', base));

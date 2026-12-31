// A fake IPTV provider on this PC for tests: Xtream login, M3U list, TV guide, live streams, movies, episodes, catch-up.
// Every stream request is handed on to a second server, as real panels do. cors: false = the provider allows no websites at
// all; streamCors: false = only its streams do not; startDelay = ms until a channel starts to come; tls = { key, cert }: it answers over https only, while its lists still say http. Channel 8 has MP2 sound, channel 9 AC3.
// Movie 2 has three sound tracks (440, 880 and 1320 Hz), movie 3 only AC3. Recordings come as fast as possible, without a length and
// without parts, as many panels do. Alone: node test/mock-provider.mjs [port] [channels]  (login demo / demo)
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MEDIA = process.env.TEST_MEDIA || path.join(HERE, 'media');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const HOUR = 3600_000;

function clip(name, args, input) {
  const file = path.join(MEDIA, name);
  if (!existsSync(file)) {
    mkdirSync(path.dirname(file), { recursive: true });
    // In the folder of the clip: a DASH film puts its pieces where ffmpeg runs.
    execFileSync(FFMPEG, input ? [...input, ...args, path.basename(file)] : [
      '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
      '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '50', '-c:a', 'aac', '-b:a', '64k', ...args, path.basename(file),
    ], { cwd: path.dirname(file) });
  }
  return file;
}

export function startProvider({ port = 0, channels = 300, movies = 60, cors = true, streamCors = cors, startDelay = 0, host = '127.0.0.1', streamHost = host, tls } = {}) {
  const normal = readFileSync(clip('live.ts', ['-f', 'mpegts']));
  const odd = { 1007: readFileSync(clip('mp2.ts', ['-c:a', 'mp2', '-f', 'mpegts'])), 1008: readFileSync(clip('ac3.ts', ['-c:a', 'ac3', '-b:a', '192k', '-f', 'mpegts'])) };
  const mp4 = readFileSync(clip('movie.mp4', ['-movflags', '+faststart']));
  const sounds = (...args) => ['-map', '0:v', ...args, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50'];
  const tone = (hz) => ['-f', 'lavfi', '-i', `sine=frequency=${hz}:sample_rate=48000`];
  const film = (name, tones, args) => clip(name, args, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', ...tones.flatMap(tone), '-t', '180', '-pix_fmt', 'yuv420p']);
  const tracks = readFileSync(film('tracks.mkv', [440, 880, 1320], [...sounds('-map', '1:a', '-map', '2:a', '-map', '3:a'), '-c:a:0', 'aac', '-c:a:1', 'eac3', '-c:a:2', 'ac3', '-ac:a:2', '6',
    '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=hin', '-metadata:s:a:2', 'language=tam', '-bf', '2']));
  const ac3 = readFileSync(film('ac3.mkv', [660], [...sounds('-map', '1:a'), '-c:a', 'ac3', '-metadata:s:a:0', 'language=hin']));
  // One hour, small: 5 pictures a second.
  const hour = readFileSync(clip('hour.ts', ['-f', 'mpegts'], ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=5', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100', '-t', '3600', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-pix_fmt', 'yuv420p', '-g', '10', '-c:a', 'aac', '-b:a', '32k']));
  clip('hls/live.m3u8', ['-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod']);
  clip('dash/film.mpd', ['-t', '40', '-f', 'dash', '-seg_duration', '4', '-use_template', '1', '-use_timeline', '1']);
  const poster = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#7a5fc0"/></svg>');

  const state = { open: 0, most: 0, requests: [], recordings: [], sent: 0, archives: [], breaks: 0,
    // How many times the connection breaks in the middle of a film.
    cuts: 0, failMovies: false, broken: false,
    // As real servers are: how many connections the account has, ms until a part of a film comes, lists that come bit by bit.
    max: '1', filmDelay: 0, slowLists: false };
  let base = '';
  let streams = '';
  const started = new Map();
  /** A live list: only the last pieces, moving on. */
  const liveList = (token) => {
    if (!started.has(token)) started.set(token, Date.now());
    const first = Math.floor((Date.now() - started.get(token)) / 4000);
    const pieces = [0, 1, 2, 3].map((i) => first + i).filter((i) => i < 15);
    return `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-MEDIA-SEQUENCE:${first}\n#EXT-X-TARGETDURATION:5\n${pieces.map((i) => `#EXTINF:4.0,\n/hls/live${i}.ts\n`).join('')}`;
  };
  const GROUPS = ['News', 'Sport', 'Movies TV', 'Music', 'Kids'];
  const LIVE = Array.from({ length: channels }, (_, i) => ({
    num: i + 1, name: i === 1 ? 'News, Weather & Sport HD' : `Channel ${i + 1}`, stream_type: 'live', stream_id: 1000 + i, stream_icon: i % 3 ? `${base}/logo.svg` : '',
    epg_channel_id: i < 200 ? `ch${i}.test` : null, category_id: String(1 + (i % GROUPS.length)), tv_archive: i < 2 ? 1 : 0, tv_archive_duration: i < 2 ? 3 : 0,
  }));
  const MOVIES = Array.from({ length: movies }, (_, i) => ({ num: i + 1, name: `Test Movie ${i + 1} (${2000 + (i % 25)})`, stream_id: 5000 + i, stream_icon: '/poster.svg', rating: '7.5', added: '1760000000', category_id: String(10 + (i % 3)), container_extension: i === 1 || i === 2 ? 'mkv' : 'mp4' }));
  const SERIES = Array.from({ length: 20 }, (_, i) => ({ num: i + 1, name: `Test Show ${i + 1}`, series_id: 7000 + i, cover: '/poster.svg', plot: 'A show made for tests.', genre: 'Drama', releaseDate: '2024-01-01', rating: '8', category_id: '20' }));
  const cats = (names, from) => names.map((category_name, i) => ({ category_id: String(from + i), category_name, parent_id: 0 }));
  const absolute = (list, key) => list.map((x) => (x[key] ? { ...x, [key]: `${base}${x[key].replace(base, '')}` } : x));
  const b64 = (s) => Buffer.from(s).toString('base64');

  const stamp = (ms) => `${new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
  const guide = () => {
    const start = Math.floor(Date.now() / HOUR) * HOUR - 3 * HOUR;
    let xml = '<?xml version="1.0"?>\n<tv>';
    for (let c = 0; c < Math.min(200, channels); c++) xml += `<channel id="ch${c}.test"><display-name>Channel ${c + 1}</display-name></channel>\n`;
    for (let c = 0; c < Math.min(200, channels); c++) {
      for (let h = 0; h < 24; h++) {
        xml += `<programme start="${stamp(start + h * HOUR)}" stop="${stamp(start + (h + 1) * HOUR)}" channel="ch${c}.test"><title>Show ${c + 1}-${h} &amp; more</title><desc>About show ${h}.</desc></programme>\n`;
      }
    }
    return `${xml}</tv>`;
  };

  const api = (q) => {
    if (q.get('username') !== 'demo' || q.get('password') !== 'demo') return { user_info: { auth: 0 } };
    switch (q.get('action')) {
      case null:
        return {
          user_info: { auth: 1, status: 'Active', username: 'demo', password: 'demo', exp_date: '1900000000', max_connections: state.max, active_cons: '0', allowed_output_formats: ['m3u8', 'ts'] },
          server_info: { url: new URL(base).hostname, port: new URL(base).port, server_protocol: 'http', timezone: 'UTC', time_now: new Date().toISOString().slice(0, 19).replace('T', ' ') },
        };
      case 'get_live_categories': return cats(GROUPS, 1);
      case 'get_live_streams': return absolute(LIVE, 'stream_icon');
      case 'get_vod_categories': return cats(['Action', 'Comedy', 'Family'], 10);
      case 'get_vod_streams': return state.failMovies ? null : absolute(MOVIES, 'stream_icon');
      case 'get_series_categories': return cats(['Drama'], 20);
      case 'get_series': return absolute(SERIES, 'cover');
      case 'get_vod_info': return { info: { plot: 'A movie made for tests.', genre: 'Test', director: 'Nobody', cast: 'Some, People', duration_secs: 60 }, movie_data: {} };
      case 'get_series_info': {
        const list = (season) => [1, 2, 3].map((n) => ({ id: String(9000 + season * 10 + n), episode_num: n, title: `Episode ${n}`, container_extension: 'mp4', season, info: { duration_secs: 60 } }));
        return { info: { name: 'Test Show', plot: 'A show made for tests.' }, seasons: [{ season_number: 1 }, { season_number: 2 }], episodes: { 1: list(1), 2: list(2) } };
      }
      case 'get_simple_data_table': {
        const now = Math.floor(Date.now() / HOUR) * HOUR;
        return { epg_listings: Array.from({ length: 40 }, (_, i) => ({ id: String(i), title: b64(`Past show ${i + 1}`), description: b64('Seen before.'), start_timestamp: (now - (i + 1) * HOUR) / 1000, stop_timestamp: (now - i * HOUR) / 1000, start: '', end: '', has_archive: 1 })) };
      }
      case 'get_short_epg': return { epg_listings: [] };
      default: return [];
    }
  };

  const answer = (second) => (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    state.requests.push(p + (url.searchParams.get('action') ? `?${url.searchParams.get('action')}` : ''));
    if (url.searchParams.has('utc')) state.archives.push(`${p}?${url.searchParams}`);
    const stream = /^\/(live|movie|series|timeshift)\//.test(p) || /^\/demo\/demo\/\d+$/.test(p);
    if (second || stream ? streamCors : cors) res.setHeader('access-control-allow-origin', '*');
    res.on('close', () => (state.sent += req.socket.bytesWritten - before));
    const before = req.socket.bytesWritten;
    const send = (type, body) => res.writeHead(200, { 'content-type': type, 'content-length': Buffer.byteLength(body) }).end(body);
    const list = (type, body) => {
      if (!state.slowLists) return send(type, body);
      const data = Buffer.from(body);
      res.writeHead(200, { 'content-type': type });
      let at = 0;
      const more = () => (res.write(data.subarray(at, (at += Math.ceil(data.length / 8)))), at < data.length ? setTimeout(more, 300) : res.end());
      more();
      return undefined;
    };
    const file = (type, body) => {
      if (req.method === 'HEAD') return res.writeHead(200, { 'content-type': type, 'content-length': 0 }).end();
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
      if (!m) return res.writeHead(200, { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': body.length }).end(body);
      const from = Number(m[1]);
      const to = m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
      return res.writeHead(206, { 'content-type': type, 'content-range': `bytes ${from}-${to}/${body.length}`, 'content-length': to - from + 1 }).end(body.subarray(from, to + 1));
    };
    if (stream && !second) return res.writeHead(302, { location: `${streams}${p}?token=${Math.random().toString(36).slice(2)}` }).end();
    if (stream && state.broken) return res.writeHead(200, { 'content-type': 'text/html' }).end('gone');
    if (p === '/player_api.php') return (url.searchParams.get('action') ? list : send)('application/json', JSON.stringify(api(url.searchParams)));
    if (p === '/xmltv.php') return send('application/xml', guide());
    if (p === '/list.m3u') return send('text/plain', `#EXTM3U\n${LIVE.map((c) => `#EXTINF:-1 tvg-id="${c.epg_channel_id ?? ''}" tvg-name="${c.name}" group-title="${GROUPS[c.category_id - 1]}",${c.name}\n${base}/live/demo/demo/${c.stream_id}.ts`).join('\n')}\n#EXTINF:-1 group-title="Films",A Film\n${base}/movie/demo/demo/5000.mp4\n`);
    // As real panels write it: live channels with the short address.
    if (p === '/get.php') return send('audio/x-mpegurl', `#EXTM3U\n${LIVE.map((c) => `#EXTINF:-1 tvg-id="${c.epg_channel_id ?? ''}" group-title="${GROUPS[c.category_id - 1]}",${c.name}\n${base}/demo/demo/${c.stream_id}`).join('\n')}\n#EXTINF:-1 group-title="Films",A Film\n${base}/movie/demo/demo/5000.mp4\n`);
    // A playlist without the provider's panel: the guide has only names, two channels have an archive.
    if (p === '/own.m3u') return send('audio/x-mpegurl', `#EXTM3U x-tvg-url="${base}/named.xml"
#EXTINF:-1 group-title="Own" catchup="append" catchup-days="3" catchup-source="?utc={utc}&lutc={lutc}",Alpha One HD
${base}/live/demo/demo/1003.m3u8
#EXTINF:-1 group-title="Own" catchup="shift" catchup-days="3",Beta Two
${base}/live/demo/demo/1004.m3u8
#EXTINF:-1 group-title="Own",Gamma Three
${base}/live/demo/demo/1005.ts
`);
    if (p === '/empty.m3u') return send('audio/x-mpegurl', '');
    if (p === '/named.xml') {
      const start = Math.floor(Date.now() / HOUR) * HOUR - 6 * HOUR;
      const names = ['Alpha One', 'Beta Two', 'Gamma Three'];
      return send('application/xml', `<?xml version="1.0"?><tv>${names.map((n, c) => `<channel id="own${c}"><display-name>${n}</display-name></channel>${Array.from({ length: 12 }, (_, h) => `<programme start="${stamp(start + h * HOUR)}" stop="${stamp(start + (h + 1) * HOUR)}" channel="own${c}"><title>${n} hour ${h}</title></programme>`).join('')}`).join('')}</tv>`);
    }
    // Answers that are not what the address looks like.
    if (p === '/odd/noending') return send('application/x-mpegurl', liveList('noending'));
    if (p === '/odd/page') return send('text/html', '<!doctype html><html><body>Please sign in</body></html>');
    if (/^\/odd\/\d{3}$/.test(p)) return res.writeHead(Number(p.slice(5))).end();
    if (p === '/odd/breaks.ts') {
      // A live channel whose server goes away after some seconds, once.
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      const once = state.breaks++ === 0;
      let at = Math.ceil(normal.length / 15 / 188) * 188;
      res.write(normal.subarray(0, at));
      const step = Math.ceil(normal.length / 300 / 188) * 188;
      const timer = setInterval(() => (at < normal.length && !(once && at > normal.length / 6) ? res.write(normal.subarray(at, (at += step))) : res.destroy()), 200);
      return void res.on('close', () => clearInterval(timer));
    }
    if (p.startsWith('/dash/')) return file(p.endsWith('.mpd') ? 'application/dash+xml' : 'video/iso.segment', readFileSync(path.join(MEDIA, p)));
    if (p === '/logo.svg' || p === '/poster.svg') return send('image/svg+xml', poster);
    if (p.startsWith('/live/') && p.endsWith('.m3u8')) {
      const token = url.searchParams.get('token');
      return void setTimeout(() => send('application/x-mpegurl', liveList(token)), started.has(token) ? 0 : startDelay);
    }
    if (p.startsWith('/hls/')) return file('video/mp2t', readFileSync(path.join(MEDIA, p)));
    if (/\/500[12]\.mkv$/.test(p) && state.filmDelay && /^bytes=/.test(req.headers.range ?? '') && !/^bytes=0-$/.test(req.headers.range)) return void setTimeout(() => file('video/x-matroska', p.endsWith('5001.mkv') ? tracks : ac3), state.filmDelay);
    if (/\/500[12]\.mkv$/.test(p)) return file('video/x-matroska', p.endsWith('5001.mkv') ? tracks : ac3);
    if (p.startsWith('/movie/') && state.cuts > 0 && req.method !== 'HEAD') {
      state.cuts--;
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
      res.writeHead(req.headers.range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': mp4.length - from, ...(req.headers.range && { 'content-range': `bytes ${from}-${mp4.length - 1}/${mp4.length}` }) });
      res.write(mp4.subarray(from, from + 200_000));
      return void setTimeout(() => res.destroy(), 300);
    }
    if (p.startsWith('/movie/') || p.startsWith('/series/')) return file('video/mp4', mp4);
    if (p.startsWith('/timeshift/')) {
      const minutes = Math.min(60, Number(p.split('/')[4]));
      state.recordings.push(p.split('/').slice(4, 6).join(' '));
      let at = Math.floor((hour.length * (1 - minutes / 60)) / 188) * 188;
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      const more = () => {
        while (at < hour.length && !res.destroyed) if (!res.write(hour.subarray(at, (at += 188 * 300)))) return void res.once('drain', more);
        if (!res.destroyed) res.end();
      };
      return more();
    }
    if (p.startsWith('/live/') || /^\/demo\/demo\/\d+$/.test(p)) {
      state.open++;
      state.most = Math.max(state.most, state.open);
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      const ts = odd[/(\d+)(\.ts)?$/.exec(p)[1]] ?? normal;
      const step = Math.ceil(ts.length / 60 / 5 / 188) * 188;
      let at = step * 15;
      res.write(ts.subarray(0, at));
      const timer = setInterval(() => (at < ts.length ? res.write(ts.subarray(at, (at += step))) : res.end()), 200);
      res.on('close', () => (clearInterval(timer), state.open--));
      return undefined;
    }
    return res.writeHead(404).end();
  };
  const open = (listener) => (tls ? createSecureServer(tls, listener) : createServer(listener));
  const server = open(answer(false));
  const streamServer = open(answer(true));
  return new Promise((resolve) =>
    streamServer.listen(0, '127.0.0.1', () => server.listen(port, '127.0.0.1', () => {
      const ports = [server.address().port, streamServer.address().port];
      base = tls ? `http://${host}` : `http://${host}:${ports[0]}`;
      streams = tls ? `http://${streamHost}` : `http://${streamHost}:${ports[1]}`;
      resolve({ url: base, ports, state, close: () => [server, streamServer].forEach((s) => (s.closeAllConnections(), s.close())) });
    })),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const p = await startProvider({ port: Number(process.argv[2]) || 8085, channels: Number(process.argv[3]) || 300 });
  if (!existsSync(path.join(MEDIA, 'README.txt'))) writeFileSync(path.join(MEDIA, 'README.txt'), 'Test clips made by mock-provider.mjs. Safe to delete.\n');
  console.log(`Fake provider: ${p.url}  (Xtream demo / demo, M3U ${p.url}/list.m3u)`);
}

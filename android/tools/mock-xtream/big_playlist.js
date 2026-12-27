// Pretend Xtream provider with a very large playlist, for speed tests and for checking the User-Agent the app sends.
//   node big_playlist.js [channels=100000] [port=8086]
//   adb reverse tcp:8086 tcp:8086     then in the app: http://127.0.0.1:8086, username demo (or demo2, ...), password demo
// The User-Agents seen so far (per path, without the login): http://127.0.0.1:8086/ua
const http = require('http');
const COUNT = Number(process.argv[2] || 100000);
const PORT = Number(process.argv[3] || 8086);
const GROUPS = 400;
const BIG_GROUP = Math.floor(COUNT * 0.3); // the first group alone is huge
const GUIDE_CHANNELS = Math.min(3000, COUNT);
const STREAM = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
const RECORDING = 'https://test-streams.mux.dev/x36xhzz/url_0/url_465/193039199_mp4_h264_aac_hd_7.ts'; // catch-up is asked for as .ts
const seen = {};

const group = (i) => (i < BIG_GROUP ? 1 : 2 + (i % (GROUPS - 1)));
const channel = (i) => ({
  num: i + 1, name: `CH ${String(i + 1).padStart(6, '0')} ${['News', 'Movies', 'Sports', 'Music', 'Kids'][i % 5]} HD`,
  stream_type: 'live', stream_id: i + 1, stream_icon: '', epg_channel_id: i < GUIDE_CHANNELS ? `ch${i + 1}` : '',
  category_id: String(group(i)), tv_archive: i % 2 ? 0 : 1, tv_archive_duration: i % 2 ? 0 : 7,
});

function api(action, user) {
  const now = Math.floor(Date.now() / 1000);
  if (!action) {
    return {
      user_info: { username: user, auth: 1, status: 'Active', exp_date: String(now + 30 * 86400), is_trial: '0', active_cons: '0', max_connections: '2', allowed_output_formats: ['m3u8'] },
      server_info: { url: '127.0.0.1', port: String(PORT), server_protocol: 'http', timestamp_now: now, timezone: 'Asia/Kolkata' },
    };
  }
  if (action === 'get_live_categories') return Array.from({ length: GROUPS }, (_, g) => ({ category_id: String(g + 1), category_name: `Group ${g + 1}`, parent_id: 0 }));
  return [];
}

// Written in pieces: a million channels do not fit in one string.
async function sendChannels(res) {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.write('[');
  for (let i = 0; i < COUNT; i += 1000) {
    const part = [];
    for (let k = i; k < Math.min(COUNT, i + 1000); k++) part.push(JSON.stringify(channel(k)));
    if (!res.write((i ? ',' : '') + part.join(','))) await new Promise((r) => res.once('drain', r));
  }
  res.end(']');
}

// Half-hour programmes from 8 hours ago to 16 hours ahead.
async function sendGuide(res) {
  const half = 1800000;
  const start = Math.floor(Date.now() / half) * half - 16 * half;
  const fmt = (t) => new Date(t).toISOString().replace(/[-:T]/g, '').slice(0, 14) + ' +0000';
  res.writeHead(200, { 'Content-Type': 'application/xml' });
  res.write('<?xml version="1.0" encoding="UTF-8"?><tv>');
  for (let c = 1; c <= GUIDE_CHANNELS; c++) {
    let out = '';
    for (let k = 0; k < 48; k++) out += `<programme start="${fmt(start + k * half)}" stop="${fmt(start + (k + 1) * half)}" channel="ch${c}"><title>Show ${k + 1} on ${c}</title><desc>Test programme.</desc></programme>`;
    if (!res.write(out)) await new Promise((r) => res.once('drain', r));
  }
  res.end('</tv>');
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/ua') return res.end(JSON.stringify(seen, null, 1));
  const parts = url.pathname.split('/').filter(Boolean);
  const kind = parts.length >= 4 ? parts[0] : url.pathname;
  const user = parts.length >= 4 ? parts[1] : url.searchParams.get('username') || '';
  (seen[`${kind} (${user})`] ??= {})[req.headers['user-agent'] || '(none)'] = true;
  if (!user.startsWith('demo')) { res.statusCode = 404; return res.end(); }
  if (url.pathname === '/player_api.php') {
    if (url.searchParams.get('password') !== 'demo') return res.end(JSON.stringify({ user_info: { auth: 0 } }));
    const action = url.searchParams.get('action');
    if (action === 'get_live_streams') return sendChannels(res);
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(api(action, user)));
  }
  if (url.pathname === '/xmltv.php') return sendGuide(res);
  if (parts.length >= 4) { res.writeHead(302, { Location: kind === 'timeshift' ? RECORDING : STREAM }); return res.end(); }
  res.statusCode = 404;
  res.end();
}).listen(PORT, '127.0.0.1', () => console.log(`${COUNT} channels on http://127.0.0.1:${PORT}`));

// node --test test/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectLayout } from '../src/device.ts';
import { buildLookup, normalizeChannelName, readGuide, unescapeXml, XmltvReader, xmltvToIso } from '../src/pc/bridge/epg.ts';
import { hlsTwin, planFor, toVtt } from '../src/streams.ts';

test('each device gets its layout', () => {
  const cases = [
    ['tv', 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.0) AppleWebKit/537.36 SamsungBrowser/4.0 Chrome/76.0.3809.146 TV Safari/537.36', 0, 1920],
    ['tv', 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 Chrome/79.0.3945.79 Safari/537.36 WebAppManager', 0, 1920],
    ['tv', 'Mozilla/5.0 (Linux; Android 9; AFTSSS) AppleWebKit/537.36 Silk/120.4.1 like Chrome/120.0 Safari/537.36', 0, 960],
    ['tv', 'Mozilla/5.0 (Linux; Android 12; BRAVIA 4K VH2) AppleWebKit/537.36 Chrome/120.0 Safari/537.36', 0, 960],
    ['tv', 'Mozilla/5.0 (Linux; Android 11; X96Max) AppleWebKit/537.36 Chrome/110.0 Safari/537.36', 0, 1280],
    ['tv', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox Series X) AppleWebKit/537.36 Edge/44.18363.8131', 0, 1920],
    ['mobile', 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36', 5, 412],
    ['mobile', 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 Chrome/140.0 Safari/537.36', 5, 1280],
    ['mobile', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1', 5, 393],
    ['mobile', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 5, 1180],
    ['pc', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', 0, 1440],
    ['pc', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0', 10, 1536],
    ['pc', 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 0, 1920],
    ['mobile', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36', 0, 480],
  ];
  for (const [want, ua, touch, width] of cases) assert.equal(detectLayout(ua, touch, width), want, ua);
});

test('guide times become UTC', () => {
  assert.equal(xmltvToIso('20260914080000 +0530'), '2026-09-14T02:30:00.000Z');
  assert.equal(xmltvToIso('20260914080000 -0400'), '2026-09-14T12:00:00.000Z');
  assert.equal(xmltvToIso('20260914080000'), '2026-09-14T08:00:00.000Z');
  assert.equal(xmltvToIso('soon'), '');
});

test('text of the guide is unpacked once', () => {
  assert.equal(unescapeXml('Tom &amp; Jerry &#8211; &quot;A&quot; &amp;lt;'), 'Tom & Jerry – "A" &lt;');
  assert.equal(normalizeChannelName('##News: HD+'), 'newshd+');
});

const GUIDE = `<tv><channel id="bbc1.uk"><display-name>BBC One</display-name><icon src="http://x/a.png"/></channel>
<channel id="77"><display-name>Sky &amp; Sea</display-name></channel>
<programme start="20260914080000 +0000" stop="20260914090000 +0000" channel="BBC1.uk"><title lang="en">News &amp; Views</title><desc><![CDATA[<b>All</b> of it]]></desc></programme>
<programme channel='77' stop='20260914100000' start='20260914090000'><title>Waves</title></programme>
<programme start="20260914080000" stop="20260914090000" channel="nobody"><title>Lost</title></programme></tv>`;

const mappings = [
  { epg_channel_id: 'bbc1.uk', stream_id: 's1', channel_name: 'BBC 1' },
  { epg_channel_id: 'bbc1.uk', stream_id: 's2', channel_name: 'BBC 1 backup' },
  { epg_channel_id: '', stream_id: 's3', channel_name: 'Sky & Sea' },
];

test('programmes reach every channel with that id, however the file is cut', () => {
  for (const size of [1, 7, 64, GUIDE.length]) {
    const reader = new XmltvReader(buildLookup(mappings), true);
    for (let i = 0; i < GUIDE.length; i += size) reader.push(GUIDE.slice(i, i + size));
    const { programs, total, matched, unmatchedChannels, channels } = reader.out;
    assert.deepEqual([total, matched, unmatchedChannels.size, channels.length], [3, 2, 1, 2], `pieces of ${size}`);
    assert.deepEqual(programs.map((p) => [p.stream_id, p.title]), [['s1', 'News & Views'], ['s2', 'News & Views'], ['s3', 'Waves']]);
    assert.equal(programs[0].description, '<b>All</b> of it');
  }
});

test('names only match with advanced matching', () => {
  const reader = new XmltvReader(buildLookup(mappings), false);
  reader.push(GUIDE);
  assert.equal(reader.out.programs.some((p) => p.stream_id === 's3'), false);
});

test('gzip guides are read', async () => {
  for (const gzip of [false, true]) {
    const plain = new Blob([GUIDE]).stream();
    let text = '';
    for await (const part of readGuide(gzip ? plain.pipeThrough(new CompressionStream('gzip')) : plain, () => {})) text += part;
    assert.equal(text, GUIDE);
  }
});

test('players are tried in a useful order', () => {
  const all = { mse: true, ts: true, nativeHls: true, readable: true };
  const show = (url, can = all, hint) => planFor(url, can, hint).map((p) => `${p.engine} ${p.url.replace('http://h/', '')}`);
  const engines = (url, can = all, hint) => planFor(url, can, hint).map((p) => p.engine).join(' ');
  assert.deepEqual(show('http://h/live/u/p/1.ts'), ['ts live/u/p/1.ts', 'hls live/u/p/1.m3u8', 'native live/u/p/1.m3u8', 'native live/u/p/1.ts']);
  // A provider that blocks websites: the browser's own player first, with the HLS address.
  const blocked = { ...all, readable: false };
  assert.deepEqual(show('http://h/live/u/p/1.ts', blocked).slice(0, 2), ['native live/u/p/1.m3u8', 'native live/u/p/1.ts']);
  assert.equal(show('http://h/u/p/123', blocked)[0], 'native live/u/p/123.m3u8');
  assert.equal(show('http://h/live/u/p/1.m3u8', blocked)[0], 'native live/u/p/1.m3u8');
  // Firefox does not play HLS itself.
  assert.equal(engines('http://h/live/u/p/1.ts', { ...all, nativeHls: false }), 'ts hls native');
  assert.equal(engines('http://h/x', all, 'mpd'), 'dash native');
  assert.equal(engines('http://h/live/u/p/1.m3u8?token=a.b'), 'hls ts native');
  assert.equal(engines('http://h/movie/u/p/1.mkv'), 'native');
  assert.equal(engines('http://h/u/p/123'), 'ts hls native native');
  assert.equal(engines('http://h/stream'), 'ts hls native');
  // iPhones without media source support get the HLS address of a live channel.
  assert.equal(show('http://h/live/u/p/1.ts', { ...all, mse: false, ts: false })[0], 'native live/u/p/1.m3u8');
});

test('the HLS address of an Xtream stream', () => {
  assert.equal(hlsTwin('http://h:80/live/u/p/1.ts?token=a.ts'), 'http://h:80/live/u/p/1.m3u8?token=a.ts');
  assert.equal(hlsTwin('http://h/timeshift/u/p/60/2026-01-01:10-00/7.ts'), 'http://h/timeshift/u/p/60/2026-01-01:10-00/7.m3u8');
  assert.equal(hlsTwin('http://h:8080/user/pass/123'), 'http://h:8080/live/user/pass/123.m3u8');
  for (const other of ['http://h/u/p/abc', 'http://h/a/u/p/123', 'http://h/live/u/p/1.m3u8', 'http://h/movie/u/p/1.mp4']) assert.equal(hlsTwin(other), null, other);
});

test('SRT subtitles become WebVTT', () => {
  assert.equal(toVtt('\uFEFF1\r\n00:00:01,500 --> 00:00:02,000\r\nHi, you\r\n'), 'WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nHi, you\n');
  assert.throws(() => toVtt('[Script Info]\nTitle: x'));
});

test('the PIN is kept as in the Android app', async () => {
  const { checkPin, hashPin, hiddenByPin, isPin } = await import('../src/parental.ts');
  const kept = await hashPin('1234');
  assert.match(kept, /^v1:40000:[0-9a-f]{32}:[0-9a-f]{64}$/);
  assert.ok(await checkPin('1234', kept));
  assert.ok(!(await checkPin('1235', kept)));
  assert.deepEqual(['123', '1234', '12345678', '123456789', '12a4'].map(isPin), [false, true, true, false, false]);
  const p = { pinSet: true, unlocked: false, locked: { a: ['LIVE:a:g:1', 'MOVIE:a:mg:1'] } };
  assert.deepEqual([...hiddenByPin(p, 'a', 'LIVE')], ['a:g:1']);
  assert.equal(hiddenByPin({ ...p, unlocked: true }, 'a', 'LIVE').size, 0);
});

test('addresses for another app keep the stream address', async () => {
  const { outsideAddress } = await import('../src/externalPlayer.ts');
  assert.equal(outsideAddress('http://x.test:80/live/a/b/1.ts', true), 'intent://x.test:80/live/a/b/1.ts#Intent;scheme=http;action=android.intent.action.VIEW;type=video/*;end');
  assert.equal(outsideAddress('https://x.test/1.mp4', false), 'vlc://https://x.test/1.mp4');
});

test('names of sound tracks: advertisements are left out', async () => {
  const { usefulName } = await import('../src/streams.ts');
  assert.deepEqual(['www.example.cloud - [DD+ 5.1 - 192Kbps]', 'Commentary', 'example.com', '  Hindi (Original) ', '', null, 'A very long text that nobody needs to read here'].map(usefulName), [undefined, 'Commentary', undefined, 'Hindi (Original)', undefined, undefined, undefined]);
});

test('a film is read right, wherever it jumps, over one connection that goes on', async () => {
  const { reader } = await import('../src/fileReader.ts');
  const size = 60 * 1024 * 1024;
  const whole = new Uint8Array(size);
  for (let i = 0; i < size; i += 4) whole[i] = (i * 31) >> 9;
  let asked = 0;
  let open = 0;
  let most = 0;
  let breakAfter = Infinity;
  let slow = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async (_url, { headers = {}, signal } = {}) => {
    asked++;
    const m = /bytes=(\d+)-(\d*)/.exec(headers.range ?? '');
    let at = m ? Number(m[1]) : 0;
    const end = m?.[2] ? Number(m[2]) + 1 : size;
    most = Math.max(most, ++open);
    let over = false;
    const gone = () => (over || open--, (over = true));
    signal?.addEventListener('abort', gone);
    let given = 0;
    const body = new ReadableStream({
      async pull(c) {
        if (slow) await new Promise((ok) => setTimeout(ok, slow));
        if (signal?.aborted) return c.error(new Error('aborted'));
        if (given > breakAfter) return gone(), c.error(new Error('broken'));
        if (at >= end) return gone(), c.close();
        const n = Math.min(end - at, 40_000 + ((at * 7) % 90_000));
        c.enqueue(whole.slice(at, (at += n)));
        given += n;
        return undefined;
      },
    });
    return new Response(body, { status: m ? 206 : 200, headers: { 'content-length': String(end - (m ? Number(m[1]) : 0)) } });
  };
  try {
    const stop = new AbortController();
    const r = reader('http://x/film.mkv', stop.signal);
    assert.equal(await r.getSize(), size);
    const same = async (from, to) => assert.ok(Buffer.from(await r.read(from, to)).equals(Buffer.from(whole.subarray(from, to))), `${from}-${to}`);
    await same(0, 40);
    await same(size - 200, size);
    r.follow();
    // Picture and sound: two places that go on side by side, each looking back a little now and then.
    let seed = 7;
    const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
    for (const start of [0, 41_000_000, 5_000_000, 30_000_000]) {
      const before = asked;
      for (let at = start, k = 0; k < 250; k++) {
        await same(at, at + 1 + random(60_000));
        await same(Math.max(0, at - random(400_000)), at + 500);
        at += random(90_000);
      }
      assert.ok(asked - before <= 4, `${asked - before} questions for one place`);
    }
    // Far behind what is kept, just behind the open connection, and over broken connections.
    await same(100, 5000);
    for (let k = 0; k < 40; k++) {
      const at = random(size - 100_000);
      await same(at, at + 1 + random(90_000));
    }
    breakAfter = 3_000_000;
    for (let at = 20_000_000; at < 34_000_000; at += 700_000) await same(at, at + 650_000);
    assert.ok(most <= 2, `${most} connections at once`);
    // A jump ends what is still being read for the old place, and only that.
    breakAfter = Infinity;
    slow = 5;
    const old = [r.read(50_000_000, 50_900_000), r.read(51_000_000, 51_900_000)].map((p) => p.then(() => 'read', (e) => e.message));
    await new Promise((ok) => setTimeout(ok, 20));
    r.jump();
    slow = 0;
    const before = asked;
    await same(3_000_000, 3_500_000);
    assert.deepEqual(await Promise.all(old), ['not needed any more', 'not needed any more']);
    assert.ok(asked - before <= 1);
    r.forget();
    assert.equal(open, 0, 'a connection was left open');
  } finally {
    globalThis.fetch = real;
  }
});

test('the sound tracks of an MP4 file, from small pieces', async () => {
  const { mp4Sounds } = await import('../src/mp4Tracks.ts');
  const box = (type, ...inside) => {
    const body = Buffer.concat(inside.map((x) => Buffer.from(x)));
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length + 8);
    head.write(type, 4);
    return Buffer.concat([head, body]);
  };
  const code = (l) => ((l.charCodeAt(0) - 96) << 10) | ((l.charCodeAt(1) - 96) << 5) | (l.charCodeAt(2) - 96);
  const track = (kind, format, lang, channels) => {
    const mdhd = Buffer.alloc(24);
    mdhd.writeUInt16BE(lang ? code(lang) : 0, 20);
    const entry = Buffer.alloc(36);
    entry.writeUInt32BE(36);
    entry.write(format, 4);
    entry.writeUInt16BE(channels, 24);
    return box('trak', box('tkhd', Buffer.alloc(84)), box('mdia', box('mdhd', mdhd), box('hdlr', Buffer.alloc(8), kind, Buffer.alloc(13)), box('minf', box('smhd', Buffer.alloc(8)), box('stbl', box('stsd', Buffer.alloc(8), entry), box('stsz', Buffer.alloc(700_000))))));
  };
  const file = Buffer.concat([box('ftyp', 'isomiso2'), box('mdat', Buffer.alloc(3_000_000)), box('moov', box('mvhd', Buffer.alloc(100)), track('vide', 'avc1', 'und', 0), track('soun', 'mp4a', 'hin', 2), track('soun', 'ec-3', 'tam', 6), box('udta', Buffer.alloc(40)))]);
  let bytes = 0;
  const read = async (a, b) => ((bytes += b - a), new Uint8Array(file.subarray(a, b)));
  assert.deepEqual(await mp4Sounds(read, file.length), [{ format: 'mp4a', lang: 'hin', channels: 2 }, { format: 'ec-3', lang: 'tam', channels: 6 }]);
  assert.ok(bytes < 3000, `${bytes} bytes read`);
  assert.equal(await mp4Sounds(async (a, b) => new Uint8Array(b - a), 1000), null);
});

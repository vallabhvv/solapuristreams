// The rules of Android 0.2.1 that 1.0.2 brings to the web: M3U catch-up, search with typing mistakes, guide by name, single streams.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archiveAddress, catchupOf, catchupTags, guideLinks } from '../src/catchupAddress.ts';
import { GuideMatcher, guideKey } from '../src/guideNames.ts';
import { distance, findTitles } from '../src/titleSearch.ts';
import { isSingleStream, joinStreamAddress, manifestType, parseStreamAddress, saveable } from '../src/tv/services/streamAddress.ts';

const start = 1_767_106_800_000; // 2025-12-30 15:00 UTC, 20:30 in India
const archive = (url, rule = {}) => archiveAddress(url, rule, start, start + 90 * 60_000, start + 10 * 3600_000, () => 5.5 * 3600_000);

test('M3U catch-up addresses', () => {
  assert.equal(archive('https://c/x/i.mpd?a=1', { mode: 'append', source: '?begin={utc:YmdTHMS}&end={utcend:YmdTHMS}' }), 'https://c/x/i.mpd?a=1&begin=20251230T150000&end=20251230T163000');
  assert.equal(archive('http://h/live', { mode: 'default', source: 'http://h/a/${start}/{duration}.m3u8' }), 'http://h/a/1767106800/5400.m3u8');
  assert.equal(archive('http://h/live', { source: 'http://h/a?s={Y}-{m}-{d}:{H}-{M}&n={offset:60}' }), 'http://h/a?s=2025-12-30:20-30&n=600');
  assert.equal(archive('http://h/1.m3u8?t=5', { mode: 'shift' }), 'http://h/1.m3u8?t=5&utc=1767106800&lutc=1767142800');
  assert.equal(archive('http://h/1.m3u8', { mode: 'shift', correction: '-1' }), 'http://h/1.m3u8?utc=1767110400&lutc=1767142800');
  assert.equal(archive('http://h/ch/index.m3u8?token=t', { mode: 'flussonic' }), 'http://h/ch/index-1767106800-5400.m3u8?token=t');
  assert.equal(archive('http://h/ch/mpegts?token=t', { mode: 'fs' }), 'http://h/ch/timeshift_abs-1767106800.ts?token=t');
  assert.equal(archive('http://h/u/p/7'), 'http://h/timeshift/u/p/90/2025-12-30:20-30/7.ts');
});

test('catch-up settings of the first line and of a channel', () => {
  const header = catchupTags('#EXTM3U catchup="append" catchup-source="?utc={utc}" catchup-days=3');
  assert.deepEqual(catchupOf(header, {}), { catchupDays: 3, catchup: { mode: 'append', source: '?utc={utc}' } });
  assert.equal(catchupOf(header, catchupTags('#EXTINF:-1 catchup-type="shift",X')).catchup.mode, 'shift');
  assert.deepEqual(catchupOf(header, catchupTags('#EXTINF:-1 catchup="none",X')), {});
  assert.deepEqual(catchupOf({}, {}), {});
  assert.deepEqual(guideLinks('#EXTM3U url-tvg="http://a/1.xml,http://b/2.xml.gz"'), ['http://a/1.xml', 'http://b/2.xml.gz']);
});

test('search forgives typing mistakes, and finds nothing for unrelated text', () => {
  const list = ['Avengers: Endgame (2019)', 'The Avengers', 'Spider-Man: No Way Home', 'Baahubali 2: The Conclusion', 'Sholay', 'Money Heist', 'Indian Singer Sonu Nigam 4K', 'The Batman'].map((name) => ({ name }));
  const first = (q) => findTitles(list, q, 40)[0]?.name;
  const typed = { 'avngers endgam': 0, bahubli: 3, sholey: 4, 'mony hiest': 5, spiderman: 2, 'bat man': 7, 'endgame avengers': 0 };
  for (const [q, at] of Object.entries(typed)) assert.equal(first(q), list[at].name, q);
  assert.ok(!findTitles(list, 'avngers endgam', 40).some((x) => x.name.includes('Sonu')));
  assert.equal(first('football'), undefined);
  assert.equal(distance('heist', 'hiest'), 1);
});

test('titles that begin with the text come first, and 200,000 of them are searched in a moment', () => {
  const list = Array.from({ length: 200_000 }, (_, i) => ({ name: `Channel number ${i} of the big list` }));
  list[150_000].name = 'Zebra TV';
  list[10].name = 'My Zebra';
  findTitles(list, 'zz', 5);
  const t = performance.now();
  assert.deepEqual(findTitles(list, 'zebra', 5, false).map((x) => x.name), ['Zebra TV', 'My Zebra']);
  assert.ok(performance.now() - t < 200);
});

test('the guide is found by id, else by name', () => {
  const m = new GuideMatcher([{ epgId: '173', name: 'Colors HD' }, { epgId: 'zee.in', name: 'Zee TV' }, { epgId: guideKey(undefined, 'Sony SAB'), name: 'Sony SAB' }]);
  m.channel('jtv173', ['Colors']);
  m.channel('Zee.in', ['Zee']);
  m.channel('sab', ['Sony SAB HD']);
  assert.deepEqual([m.keysFor('jtv173'), m.keysFor('zee.in'), m.keysFor('sab')], [['173'], ['zee.in'], ['name:sonysab']]);
});

test('kinds of streams, and what can be saved', () => {
  assert.deepEqual([manifestType('<?xml?><MPD'), manifestType('#EXTM3U\n'), manifestType('G@')], ['mpd', 'hls', null]);
  assert.deepEqual(['http://h/a.mpd', 'rtsp://h/a', 'http://h/list.m3u', 'http://h/get.php?type=m3u'].map(isSingleStream), [true, true, false, false]);
  assert.deepEqual(['http://h/live/u/p/1.ts', 'http://h/a.m3u8', 'http://h/a.mpd'].map((streamUrl) => saveable({ streamUrl })), [true, false, false]);
  const p = parseStreamAddress('http://h/a|User-Agent=X&drmScheme=widevine&drmLicense=http://l/?a=1&b=2&manifest_type=mpd');
  assert.deepEqual(p, { url: 'http://h/a', headers: { 'User-Agent': 'X' }, manifest: 'mpd', drm: true });
  assert.deepEqual(parseStreamAddress(joinStreamAddress(p)), p);
});

test('a title that begins with the query comes first, also far down in a long list', () => {
  const list = Array.from({ length: 60_000 }, (_, i) => ({ name: `Film ${100_000 - i}` }));
  assert.equal(findTitles(list, 'film 400', 5)[0].name, 'Film 40099');
  assert.equal(findTitles([...list, { name: 'Film 4' }], '4', 5).length, 5);
  assert.deepEqual(findTitles([{ name: 'The Cat' }, { name: 'Cat People' }], 'cat', 5).map((x) => x.name), ['Cat People', 'The Cat']);
});

test('plain names are read the quick way with the same result', async () => {
  const { normalName } = await import('../src/guideNames.ts');
  // The é keeps a name out of the quick way.
  for (const n of ['Canal+ HD', 'A&E', 'Star Plus 4K (India)', 'FHD | Sony-SAB 1080p', 'News 24x7', 'HDNet', '']) assert.equal(normalName(n), normalName(`${n} é`).slice(0, -1), n);
});

test('the playlist card and the reasons of the computer layout', async () => {
  const { accountFacts } = await import('../src/pc/ui/utils/accountFacts.ts');
  const { describePlaybackError } = await import('../src/pc/ui/utils/playbackError.ts');
  const now = Date.UTC(2026, 11, 31);
  const fresh = accountFacts({ exp_date: String(now / 1000 + 30 * 86_400), active_cons: '1', max_connections: '2' }, { max_connections: '5' }, now);
  assert.deepEqual([fresh.daysLeft, fresh.max, fresh.active], [30, 2, 1]);
  assert.deepEqual(accountFacts(null, null, now), { expires: null, daysLeft: null, never: false, max: null, active: null });
  const title = (error) => describePlaybackError(error, true).title;
  assert.deepEqual(['refused (HTTP 401)', 'HTTP 404', 'HTTP Error (429)', 'HTTP 502', 'Stream Error: x'].map(title), ['unauthorizedAccess', 'streamNotFound', 'serverBusy', 'serverBusy', 'notPlayable']);
  assert.equal(describePlaybackError('HTTP 404', false).title, 'noInternet');
});

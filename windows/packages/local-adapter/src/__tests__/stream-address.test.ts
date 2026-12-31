import { describe, expect, it } from 'vitest';
import { parseM3U } from '../m3u-parser';
import { buildM3uCatchupUrl } from '../m3u-catchup';
import { isSaveable, isSingleStream, needsMpv, parseStreamAddress, streamProblem, withStreamProps } from '../stream-address';

const KEY = '00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100';
const list = (...lines: string[]) => parseM3U(['#EXTM3U', ...lines].join('\n'), 's').channels;

describe('stream address', () => {
  it('keeps headers from playlist lines with the address; they win over its own', () => {
    const [first, second] = list(
      '#EXTINF:-1,A, B',
      '#EXTVLCOPT:http-user-agent=Vlc/1',
      '#EXTHTTP:{"cookie":"a=b; c=d"}',
      'https://h/x.m3u8|User-Agent=Pipe&Referer=http://r/',
      '#EXTINF:-1,Plain',
      'rtsp://h/1'
    );
    expect(first.name).toBe('A, B');
    expect(parseStreamAddress(first.direct_url)).toEqual({
      url: 'https://h/x.m3u8',
      props: { 'User-Agent': 'Vlc/1', Referer: 'http://r/', Cookie: 'a=b; c=d' },
    });
    expect(second.direct_url).toBe('rtsp://h/1');
  });

  it('plays published keys, and says what it cannot play', () => {
    const [clear, locked] = list(
      '#EXTINF:-1,C',
      '#KODIPROP:inputstream.adaptive.license_type=clearkey',
      `#KODIPROP:inputstream.adaptive.license_key=${KEY}`,
      'https://h/a.mpd',
      '#EXTINF:-1,W',
      'https://h/a.mpd|drmScheme=widevine&drmLicense=https://lic/wv?id=7&provider=x&Referer=http://r/'
    );
    expect(streamProblem(clear.direct_url)).toBeNull();
    expect(streamProblem(locked.direct_url)).toBe('drm');
    const kind = (type: string, key: string) => streamProblem(withStreamProps('https://h/a.mpd', { license_type: type, license_key: key }));
    expect(kind('clearkey', 'https://k/key.php?id=7&token=x')).toBeNull();
    expect(kind('org.w3.clearkey', '{"keys":[{"kid":"a","k":"b"}]}')).toBeNull();
    expect(kind('clearkey', 'nonsense')).toBe('drm');
    expect(kind('', 'https://lic/any')).toBe('drm');
    expect(kind('com.widevine.alpha', 'https://lic/wv')).toBe('drm');
    expect(streamProblem('http://h/a.ism/Manifest')).toBe('smooth');
    expect(parseStreamAddress(locked.direct_url).props).toMatchObject({ license_key: 'https://lic/wv?id=7&provider=x', Referer: 'http://r/' });
  });

  it('knows what can be saved, and what is one stream', () => {
    expect(['http://h/1.ts', 'http://h/x.m3u8|Referer=r', 'http://h/a.mpd', 'http://h/a.m3u8|license_type=clearkey'].map(isSaveable)).toEqual([true, true, false, false]);
    expect(['http://h/a.mpd?t=1', 'rtmp://h/1', 'http://h/list.m3u', 'http://h/get.php?output=ts'].map(isSingleStream)).toEqual([true, true, false, false]);
    expect(['http://h/1.ts', 'http://h/1.ts|Referer=r'].map(needsMpv)).toEqual([false, true]);
  });
});

describe('catch-up like the Android app', () => {
  const make = (directUrl: string, catchupType?: string, catchupSource?: string) =>
    buildM3uCatchupUrl({ directUrl, catchupType, catchupSource, startTimeMs: 1_767_106_800_000, durationMinutes: 90 });

  it('fills every kind of archive address', () => {
    expect(make('https://c/i.mpd?a=1|User-Agent=Box', 'append', '?b={utc:YmdTHMS}&e={utcend}')).toBe('https://c/i.mpd?a=1&b=20251230T150000&e=1767112200|User-Agent=Box');
    expect(make('http://h/ch/index.m3u8?token=t', 'flussonic')).toBe('http://h/ch/index-1767106800-5400.m3u8?token=t');
    expect(make('http://h/ch/mpegts', 'fs')).toBe('http://h/ch/timeshift_abs-1767106800.ts');
    expect(make('http://h/1.m3u8|catchup_correction=-1', 'shift')).toContain('utc=1767110400&lutc=');
    expect(make('http://h/u/p/7')).toMatch(/^http:\/\/h\/timeshift\/u\/p\/90\/.+\/7\.ts$/);
  });

  it('keeps the guide links of all headers, and "none" means no archive', () => {
    const joined = parseM3U(
      ['#EXTM3U url-tvg="http://a/1.xml,http://a/2.xml" catchup="append"', '#EXTINF:-1 catchup="none",A', 'http://h/1', '#EXTM3U x-tvg-url="http://b/3.xml"', '#EXTINF:-1,B', 'http://h/2'].join('\n'),
      's'
    );
    expect(joined.epgUrl).toBe('http://a/1.xml,http://a/2.xml,http://b/3.xml');
    expect(joined.channels[0].tv_archive).toBe(0);
  });
});

import { expect, it } from 'vitest';
import { videoExtension } from '../videoExtension';

it('keeps the ending of the file', () => {
  expect(videoExtension('http://h/movie/u/p/1.mkv', 'ts')).toBe('mkv');
  expect(videoExtension('http://h/a.MP4?token=x.mkv', 'ts')).toBe('mp4');
  expect(videoExtension('http://h/a.avi|User-Agent=B', 'ts')).toBe('avi');
  expect(videoExtension('http://h/live/index.m3u8?a=1', 'mkv')).toBe('mkv');
  expect(videoExtension('http://h/movie/77', 'ts')).toBe('mp4');
});

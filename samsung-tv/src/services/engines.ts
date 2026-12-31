// The built-in players behind Samsung's own (AVPlay). Each is a file of its own, read when the first stream needs it
// and not when the app starts. Plain <script> files: module imports do not work from the TV's file:// pages.
import type HlsPlayer from 'hls.js';
import hlsFile from 'hls.js/dist/hls.min.js?url';
import type mpegtsPlayer from 'mpegts.js';
import mpegtsFile from 'mpegts.js/dist/mpegts.js?url';

const loading = new Map<string, Promise<unknown>>();

function loadScript<T>(file: string, name: 'Hls' | 'mpegts'): Promise<T> {
  let job = loading.get(file);
  if (!job) {
    job = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = file;
      el.onload = () => resolve((window as unknown as Record<string, unknown>)[name]);
      el.onerror = () => {
        loading.delete(file);
        reject(new Error(`${name} did not load`));
      };
      document.head.appendChild(el);
    });
    loading.set(file, job);
  }
  return job as Promise<T>;
}

export const loadHls = () => loadScript<typeof HlsPlayer>(hlsFile, 'Hls');
export const loadMpegts = () => loadScript<typeof mpegtsPlayer>(mpegtsFile, 'mpegts');

export const hasMediaSource = typeof window !== 'undefined' && 'MediaSource' in window;

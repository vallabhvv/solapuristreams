/** What a saved video is called: its own ending, `hls` for a stream that is put together from pieces. */
export const videoExtension = (url: string, hls: string): string =>
  url.includes('.m3u8') ? hls : /\.(mp4|mkv|avi|mov|webm|m4v|ts)(?=$|[?#|])/i.exec(url)?.[1].toLowerCase() ?? 'mp4';

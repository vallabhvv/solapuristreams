// The panel of the Info button (i): what mpv's own statistics page shows in the Windows app, from what a browser can tell.
export interface Facts {
  video: HTMLVideoElement;
  /** Which player, and the formats when it knows them. */
  player: string;
  picture?: string;
  sound?: string;
  fps?: number;
  tracks?: string;
  /** Bytes a second that come in, when the player measures it. */
  speed?: number;
  live: boolean;
}

type Counted = HTMLVideoElement & { webkitVideoDecodedByteCount?: number; webkitAudioDecodedByteCount?: number };
const kbps = (bytes: number): string => (bytes > 125_000 ? `${((bytes * 8) / 1e6).toFixed(2)} Mbit/s` : `${Math.round((bytes * 8) / 1000)} kbit/s`);
const codec = (c?: string): string | undefined => {
  if (!c) return undefined;
  const names: Array<[RegExp, string]> = [[/^avc/, 'H.264'], [/^(hvc|hev)/, 'H.265'], [/^av01/, 'AV1'], [/^vp0?9/, 'VP9'], [/^mp4a\.40/, 'AAC'], [/^(mp3|mp4a\.6[9b])/i, 'MP3'], [/^ec-3/, 'E-AC3'], [/^ac-3/, 'AC3'], [/^opus/i, 'Opus']];
  const name = names.find(([re]) => re.test(c))?.[1];
  return name ? `${name} (${c})` : c;
};

export function createStats(box: HTMLElement, facts: () => Facts | null): { toggle: () => void } {
  let panel: HTMLElement | null = null;
  let timer = 0;
  let last = { at: 0, video: 0, audio: 0, frames: 0 };

  const rows = (): Array<[string, string]> => {
    const f = facts();
    if (!f) return [['Player', 'Nothing is playing']];
    const v = f.video as Counted;
    const now = performance.now();
    const q = v.getVideoPlaybackQuality?.();
    const count = { at: now, video: v.webkitVideoDecodedByteCount ?? 0, audio: v.webkitAudioDecodedByteCount ?? 0, frames: q?.totalVideoFrames ?? 0 };
    const seconds = (now - last.at) / 1000;
    const known = last.at > 0 && seconds < 5 && count.video >= last.video;
    const rate = (a: number, b: number) => (known && a > b ? kbps((a - b) / seconds) : '–');
    const fps = known ? (count.frames - last.frames) / seconds : 0;
    let ahead = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.end(i) > v.currentTime && v.buffered.start(i) <= v.currentTime + 0.5) ahead = v.buffered.end(i) - v.currentTime;
    const out: Array<[string, string]> = [
      ['Player', `${f.player}${f.live ? ' · live' : ''}`],
      ['Video', codec(f.picture) ?? (v.videoWidth ? 'known to the browser' : 'none')],
      ['Resolution', v.videoWidth ? `${v.videoWidth} × ${v.videoHeight}  shown as ${Math.round(v.clientWidth * devicePixelRatio)} × ${Math.round(v.clientHeight * devicePixelRatio)}` : '–'],
      ['Frame rate', `${f.fps ? `${f.fps.toFixed(2)} fps` : '–'}${fps ? `  now ${fps.toFixed(1)}` : ''}`],
      ['Video bitrate', rate(count.video, last.video)],
      ['Audio', codec(f.sound) ?? (count.audio ? 'known to the browser' : 'none')],
      ['Audio bitrate', rate(count.audio, last.audio)],
      ['Buffer', `${ahead.toFixed(1)} s`],
      ['Dropped frames', q ? `${q.droppedVideoFrames} of ${q.totalVideoFrames}` : '–'],
    ];
    if (f.tracks) out.push(['Tracks', f.tracks]);
    if (f.speed) out.push(['Coming in', kbps(f.speed)]);
    last = count;
    return out;
  };

  const draw = () => {
    if (!panel) return;
    panel.replaceChildren(
      ...rows().map(([name, text]) => {
        const row = document.createElement('div');
        const b = document.createElement('b');
        b.textContent = name;
        row.append(b, text);
        return row;
      }),
    );
  };

  return {
    toggle: () => {
      if (panel) {
        window.clearInterval(timer);
        panel.remove();
        panel = null;
        return;
      }
      panel = document.createElement('div');
      panel.className = 'player-stats';
      box.append(panel);
      last = { at: 0, video: 0, audio: 0, frames: 0 };
      draw();
      timer = window.setInterval(draw, 1000);
    },
  };
}

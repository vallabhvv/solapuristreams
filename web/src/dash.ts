// DASH and SmoothStreaming, with Shaka Player (Apache 2.0). Browsers know neither themselves. Loaded only when such a stream is opened.
import { report } from './net';
import type { Manifest } from './tv/services/streamAddress';

export interface Pick {
  label: string;
  detail?: string;
  active: boolean;
  pick: () => void;
}
export interface Dash {
  video: () => Pick[];
  audio: () => Pick[];
  text: () => Pick[];
  close: () => void;
}

const MIME: Partial<Record<Manifest, string>> = { mpd: 'application/dash+xml', ism: 'application/vnd.ms-sstr+xml' };

function why(err: unknown): { text: string; refused: boolean } {
  const e = err as { code?: number; category?: number; data?: unknown[]; message?: string };
  if (e.code === 1001) return { text: `HTTP ${e.data?.[1]}`, refused: false };
  if (e.code === 1002) return { text: 'refused for websites', refused: true };
  if (e.code === 1003) return { text: 'timed out', refused: false };
  if (e.category === 6) return { text: 'protected (DRM)', refused: false };
  return { text: e.code ? `DASH error ${e.code}` : (e.message ?? 'DASH player failed'), refused: false };
}

const language = (code: string | null | undefined): string | undefined => {
  if (!code || code === 'und') return undefined;
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
  } catch {
    return code.toUpperCase();
  }
};

/** Gives the player at once; `failed` tells later when the stream does not open or breaks. */
export function openDash(video: HTMLVideoElement, url: string, kind: Manifest | undefined, headers: Record<string, string> | undefined, failed: (why: string, refused: boolean) => void, changed: () => void): Dash {
  let over = false;
  // The types of this package do not fit how it is loaded.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let player: any = null;
  let auto = true;
  const fail = (err: unknown) => {
    if (over) return;
    const w = why(err);
    failed(w.text, w.refused);
  };
  void (async () => {
    const { default: shaka } = await import('shaka-player');
    if (over) return;
    shaka.polyfill.installAll();
    // Shaka asks what the browser can play. Edge needs 10 seconds for that answer in a private window; this one comes at once.
    if (navigator.mediaCapabilities) {
      navigator.mediaCapabilities.decodingInfo = async (c) => {
        const ok = [c.video, c.audio].every((x) => !x || MediaSource.isTypeSupported(x.contentType));
        return { supported: ok, smooth: ok, powerEfficient: ok, configuration: c } as unknown as MediaCapabilitiesDecodingInfo;
      };
    }
    player = new shaka.Player();
    player.configure({
      manifest: { retryParameters: { maxAttempts: 2, timeout: 10_000 } },
      streaming: { bufferingGoal: 20, rebufferingGoal: 1, bufferBehind: 15, retryParameters: { maxAttempts: 3, timeout: 15_000 } },
    });
    player.addEventListener('error', (e: { detail?: unknown }) => fail(e.detail));
    for (const type of ['trackschanged', 'variantchanged', 'textchanged', 'adaptation']) player.addEventListener(type, changed);
    if (headers) player.getNetworkingEngine().registerRequestFilter((_type: unknown, request: { headers: Record<string, string> }) => void Object.assign(request.headers, headers));
    await player.attach(video);
    await player.load(url, undefined, kind && MIME[kind]);
    changed();
  })().catch(fail);

  type Variant = { id: number; active: boolean; height: number | null; bandwidth: number; language: string };
  const variants = (): Variant[] => player?.getVariantTracks() ?? [];
  return {
    video: () => {
      const all = variants();
      const now = all.find((v) => v.active);
      const best = new Map<number, Variant>();
      for (const v of all) if (v.height && v.language === now?.language && (best.get(v.height)?.bandwidth ?? 0) < v.bandwidth) best.set(v.height, v);
      if (best.size < 2) return [];
      return [
        { label: 'Auto', detail: now?.height ? `(${now.height}p)` : undefined, active: auto, pick: () => ((auto = true), player.configure({ abr: { enabled: true } })) },
        ...[...best.values()].sort((a, b) => b.height! - a.height!).map((v) => ({
          label: `${v.height}p`, detail: `${Math.round(v.bandwidth / 1000)} kbps`, active: !auto && v.height === now?.height,
          pick: () => {
            auto = false;
            player.configure({ abr: { enabled: false } });
            // What is loaded plays on: the picture does not stop.
            player.selectVariantTrack(v, false);
          },
        })),
      ];
    },
    audio: () => {
      const all = variants();
      const now = all.find((v) => v.active)?.language;
      return [...new Set(all.map((v) => v.language))].map((lang, i) => ({ label: language(lang) ?? `Audio ${i + 1}`, active: lang === now, pick: () => player.selectAudioLanguage(lang) }));
    },
    text: () => {
      const list: Array<{ id: number; language: string; label: string | null; active: boolean }> = player?.getTextTracks() ?? [];
      if (!list.length) return [];
      const on = Boolean(player.isTextTrackVisible());
      return [
        { label: 'Off', active: !on, pick: () => player.setTextTrackVisibility(false) },
        ...list.map((t, i) => ({ label: t.label || language(t.language) || `Subtitle ${i + 1}`, active: on && t.active, pick: () => (player.selectTextTrack(t), player.setTextTrackVisibility(true)) })),
      ];
    },
    close: () => {
      over = true;
      void player?.destroy().catch((err: unknown) => report(`DASH player did not close: ${String(err)}`));
    },
  };
}

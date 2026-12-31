// Reads an M3U playlist file (Android M3uReader parity).
import type { M3uCatchup } from './catchupAddress';
import { parseStreamAddress, type PropLine, type StreamProps } from './streamAddress';

export interface M3uEntry {
  name: string;
  group?: string;
  logo?: string;
  epgId?: string;
  stream: StreamProps;
  catchup?: M3uCatchup;
  catchupDays?: number;
}

const GUIDE_NAMES = ['url-tvg', 'x-tvg-url', 'tvg-url', 'url-epg', 'epg-url', 'url-xml'];
const CATCHUP_NAMES = ['catchup', 'catchup-type', 'catchup-source', 'catchup-days', 'catchup-correction'];
/** The playlist gives a way to play the archive but not its length. */
const DEFAULT_ARCHIVE_DAYS = 7;

type Attrs = Record<string, string>;

function attributes(text: string, loose = false): Attrs {
  const out: Attrs = {};
  // The first line of the file may also use single quotes or none (it has no title to mix them up with).
  const re = loose ? /([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g : /([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out[m[1].toLowerCase()] = (m[2] ?? m[3] ?? m[4] ?? '').trim();
  // "catchup-type" is another name for "catchup": under one name, a channel's own setting replaces the header's.
  if (out['catchup-type'] && !out.catchup) out.catchup = out['catchup-type'];
  return out;
}

/** Where the title starts: after the first comma outside quotes, so names and attributes may contain commas. */
function titleAt(line: string): number {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (c === ',' && !inQuotes) return i;
  }
  return line.length;
}

function archiveOf(a: Attrs): Pick<M3uEntry, 'catchup' | 'catchupDays'> {
  const mode = a.catchup || undefined;
  const source = a['catchup-source'] || undefined;
  if (/^(0|none|disabled)$/i.test(mode ?? '')) return {};
  const given = ['catchup-days', 'tvg-rec', 'timeshift'].map((k) => parseInt(a[k], 10)).find((n) => Number.isFinite(n));
  const catchupDays = given ?? (mode || source ? DEFAULT_ARCHIVE_DAYS : 0);
  if (!(catchupDays > 0)) return {};
  const catchup: M3uCatchup = {};
  if (mode) catchup.mode = mode;
  if (source) catchup.source = source;
  const correction = parseFloat(a['catchup-correction']);
  if (correction) catchup.correction = correction;
  return { catchup, catchupDays };
}

export async function readM3u(text: string): Promise<{ entries: M3uEntry[]; guideUrls: string[] }> {
  const entries: M3uEntry[] = [];
  const guideUrls = new Set<string>();
  let defaults: Attrs = {};
  let info: string | null = null;
  let group: string | undefined;
  let props: PropLine[] = [];

  const lines = text.split('\n');
  for (let n = 0; n < lines.length; n++) {
    // A huge playlist is read in steps, so the screen keeps answering.
    if (n % 5000 === 4999) await new Promise((r) => setTimeout(r, 0));
    const line = lines[n].replace('\uFEFF', '').trim();
    if (!line) continue;
    if (line[0] === '#') {
      const tag = line.slice(0, 11).toUpperCase();
      if (tag.startsWith('#EXTINF')) {
        info = line;
        props = [];
      } else if (tag.startsWith('#EXTM3U')) {
        // Several playlists in one file have a header each: the guide links of all are kept.
        const head = attributes(line, true);
        for (const name of GUIDE_NAMES) {
          for (const url of (head[name] ?? '').split(',')) if (/^https?:\/\//i.test(url.trim())) guideUrls.add(url.trim());
        }
        defaults = Object.fromEntries(CATCHUP_NAMES.filter((k) => head[k]).map((k) => [k, head[k]]));
      } else if (tag.startsWith('#EXTGRP:')) group = line.slice(8).trim() || undefined;
      else if (tag.startsWith('#EXTVLCOPT:')) props.push(['vlc', line.slice(11)]);
      else if (tag.startsWith('#KODIPROP:')) props.push(['kodi', line.slice(10)]);
      else if (tag.startsWith('#EXTHTTP:')) props.push(['http', line.slice(9)]);
      continue;
    }
    const at = info ? titleAt(info) : 0;
    const own = info ? attributes(info.slice(0, at)) : {};
    entries.push({
      name: (info ? info.slice(at + 1).trim() : '') || own['tvg-name'] || `Item ${entries.length + 1}`,
      group: own['group-title'] || group,
      logo: own['tvg-logo'] || own.logo || undefined,
      epgId: own['tvg-id'] || undefined,
      stream: parseStreamAddress(line, props),
      // The channel's own length wins over the header's, under whichever name it is written.
      ...archiveOf({ ...defaults, ...(own['tvg-rec'] || own.timeshift ? { 'catchup-days': '' } : {}), ...own }),
    });
    info = null;
    group = undefined;
    props = [];
  }
  return { entries, guideUrls: [...guideUrls] };
}

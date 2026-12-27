// Only at home (Start-Web.cmd): asks once more for a stream that did not play, without the rules a browser has, and tells what
// the servers answer. Never tells addresses or logins.
import { hlsTwin } from '../src/streams.ts';

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36';
/** As the Windows app calls itself: a server may answer its own apps only. */
const APP = 'PC | SolapuriStreams v1.0.0';
const ANSWER_MS = 25_000;
const LISTEN_MS = 8000;
const TRACKS = { 1: 'MPEG-1 picture', 2: 'MPEG-2 picture', 3: 'MP2 or MP3 sound', 4: 'MP2 or MP3 sound', 6: 'other track', 15: 'AAC sound', 17: 'AAC (LATM) sound', 27: 'H.264 picture', 36: 'H.265 picture', 129: 'AC3 sound', 135: 'E-AC3 sound' };

/** What is inside an MPEG-TS stream, from its list of tracks. */
export function tracksIn(data) {
  let start = 0;
  while (start < 188 && !(data[start] === 0x47 && data[start + 188] === 0x47)) start++;
  let list = -1;
  for (let at = start; at + 188 <= data.length; at += 188) {
    const p = data.subarray(at, at + 188);
    const pid = ((p[1] & 31) << 8) | p[2];
    if (!(p[1] & 0x40) || (pid !== 0 && pid !== list)) continue;
    let i = p[3] & 0x20 ? 5 + p[4] : 4;
    i += 1 + p[i];
    if (pid === 0) {
      for (i += 8; i + 4 <= 188 && p[i] === 0 && p[i + 1] === 0; ) i += 4;
      list = ((p[i + 2] & 31) << 8) | p[i + 3];
      continue;
    }
    const end = Math.min(188, i + 3 + (((p[i + 1] & 15) << 8) | p[i + 2]) - 4);
    const found = [];
    for (i += 12 + (((p[i + 10] & 15) << 8) | p[i + 11]); i + 5 <= end; i += 5 + (((p[i + 3] & 15) << 8) | p[i + 4])) found.push(TRACKS[p[i]] ?? `type ${p[i]}`);
    return found.join(', ');
  }
  return 'no list of tracks';
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms, 'late'));

async function ask(url, agent) {
  const began = Date.now();
  const stop = new AbortController();
  const tooLate = setTimeout(() => stop.abort(), ANSWER_MS);
  const steps = [];
  let at = url;
  try {
    for (let hop = 0; hop < 7; hop++) {
      const res = await fetch(at, { redirect: 'manual', headers: { 'user-agent': agent, origin: 'http://localhost:8080' }, signal: stop.signal });
      const to = res.headers.get('location');
      steps.push(`${res.status} ${new URL(at).protocol.slice(0, -1)} ${res.headers.has('access-control-allow-origin') ? 'allows websites' : 'does NOT allow websites'}`);
      if (res.status >= 300 && res.status < 400 && to) {
        await res.body?.cancel();
        const next = new URL(to, at);
        steps.push(next.host === new URL(at).host ? 'sends on to itself' : 'sends on to another server');
        at = next.href;
        continue;
      }
      clearTimeout(tooLate);
      const answered = ((Date.now() - began) / 1000).toFixed(1);
      // Listens for a while: how much comes says as much as what comes.
      const parts = [];
      let size = 0;
      let end = 'then more';
      const until = Date.now() + LISTEN_MS;
      const reader = res.body?.getReader();
      while (reader && size < 600_000) {
        const part = await Promise.race([reader.read().catch(() => ({ done: true })), wait(Math.max(0, until - Date.now()))]);
        if (part === 'late') end = `then silence for the rest of ${LISTEN_MS / 1000} s`;
        if (part.done) end = 'then the end';
        if (part === 'late' || part.done) break;
        parts.push(part.value);
        size += part.value.length;
      }
      stop.abort();
      return { url: at, type: res.headers.get('content-type') ?? 'no type', data: Buffer.concat(parts), tell: `${steps.join(', ')}, answered after ${answered} s, ${Math.round(size / 1000)} KB ${end}` };
    }
    return { tell: `${steps.join(', ')}, too many times` };
  } catch (err) {
    clearTimeout(tooLate);
    return { tell: `${[...steps, stop.signal.aborted ? 'NO ANSWER AT ALL' : `no answer (${err.cause?.code ?? err.name})`].join(', ')}, ${((Date.now() - began) / 1000).toFixed(1)} s` };
  }
}

async function look(name, url, agent, deep = 0) {
  const a = await ask(url, agent);
  if (!a.data) return [`${name}: ${a.tell}`];
  const text = a.data.subarray(0, 60_000).toString('latin1');
  if (/^\s*(\u00ef\u00bb\u00bf)?#EXTM3U/.test(text)) {
    const first = text.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'));
    const lines = [`${name}: ${a.tell}, an HLS list (${a.type}) with ${(text.match(/#EXTINF/g) ?? []).length} pieces${/#EXT-X-KEY/.test(text) ? ', encrypted' : ''}`];
    return first && deep < 2 ? [...lines, ...(await look(/#EXT-X-STREAM-INF/.test(text) ? 'its first quality' : 'its first piece', new URL(first.trim(), a.url).href, agent, deep + 1))] : lines;
  }
  const what = a.data.length === 0 ? 'nothing in it' : a.data[0] === 0x47 || a.data[188] === 0x47 ? `MPEG-TS with ${tracksIn(a.data)}` : text.slice(4, 8) === 'ftyp' ? 'an MP4 file' : /^\s*</.test(text) ? 'a web page instead of a stream' : `unknown data (${a.data.length} bytes)`;
  return [`${name}: ${a.tell}, ${a.type}: ${what}`];
}

export async function check(url) {
  const out = await look('the stream', url, BROWSER);
  const twin = hlsTwin(url);
  if (twin) out.push(...(await look('the same as HLS', twin, BROWSER)));
  if (!/MPEG-TS with|an HLS list|an MP4 file/.test(out[0])) out.push(...(await look('the stream, asked as the app', url, APP)));
  return out.map((l) => l.replace(/https?:\S+/g, ''));
}

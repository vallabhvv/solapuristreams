import { openDirect } from '../../net';

/** Lists of the provider that are being downloaded now, and how much of them has come: shown in SyncLine.tsx. */
let state = { active: 0, bytes: 0 };
const listeners = new Set<() => void>();
export const lists = (): typeof state => state;
export function onLists(l: () => void): () => void {
  listeners.add(l);
  return () => void listeners.delete(l);
}
let told = 0;
function change(active: number, bytes: number): void {
  // A new load starts to count from zero.
  state = { active: state.active + active, bytes: (state.active === 0 && active > 0 ? 0 : state.bytes) + bytes };
  if (active === 0 && Date.now() - told < 200) return;
  told = Date.now();
  listeners.forEach((l) => l());
}

/** The same answer, counted while it is read. */
function counted(res: Response): Response {
  if (!res.body || typeof TransformStream === 'undefined') return res;
  change(1, 0);
  let over = false;
  const end = () => {
    if (!over) change(-1, 0);
    over = true;
  };
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          end();
          c.close();
          return;
        }
        change(0, value.length);
        c.enqueue(value);
      } catch (err) {
        end();
        c.error(err);
      }
    },
    cancel(why) {
      end();
      return reader.cancel(why);
    },
  });
  const copy = new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
  Object.defineProperty(copy, 'url', { value: res.url });
  return copy;
}

/** The browser sets its own User-Agent; asking for another one only makes it ask the server for permission first. */
export async function fetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.delete('user-agent');
  if (!/^https?:/i.test(url)) return window.fetch(url, init);
  const res = await openDirect(url, { ...init, headers });
  return res.ok && /[?&]action=get_(live_streams|vod_streams|series)(&|$)|\/get\.php\?|\.m3u8?(\?|$)/.test(url) ? counted(res) : res;
}

// Saves films, episodes and recordings (src/downloads.ts). A browser plays a video from another server instead of saving it,
// whatever the page asks for. So the page asks for an address below /save/, and this answers with the film, marked as a file to
// save. The film comes straight from the viewer's provider; nothing goes to the website's server. It only runs for /save/, and
// only on https. It also shows reminders while the page is in the background.
const ready = new Map();
const running = new Map();

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

function asFile(body, name, size) {
  const headers = {
    'content-type': 'application/octet-stream',
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
  };
  if (size) headers['content-length'] = String(size);
  return new Response(body, { headers });
}

/** Kept until the browser asks for it, at most 20 seconds. */
function hold(id, response) {
  return new Promise((taken) => {
    ready.set(id, { response, taken });
    setTimeout(taken, 20000);
  }).then(() => ready.delete(id));
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
/** Tries to go on this long after the connection broke, without anything coming. */
const GIVE_UP_MS = 30 * 60000;

async function film({ id, url, name, headers }, port) {
  const stop = new AbortController();
  running.set(id, stop);
  const ask = (from) => fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal, headers: { ...headers, ...(from ? { range: `bytes=${from}-` } : {}) } });
  let res;
  let first;
  let reader;
  try {
    res = await ask(0);
    reader = res.ok && res.body && res.body.getReader();
    first = reader && (await reader.read());
  } catch {
    running.delete(id);
    port.postMessage({ status: 0 });
    return undefined;
  }
  // A message of the server (a web page) or nothing at all is no film.
  const page = first && !first.done && (/text\/html|application\/json/.test(res.headers.get('content-type') || '') || /^\s*(<!doctype|<html|\{)/i.test(new TextDecoder().decode(first.value.subarray(0, 60))));
  if (!reader || first.done || page) {
    running.delete(id);
    port.postMessage(res.ok ? { status: page ? 'page' : 'empty' } : { status: res.status });
    stop.abort();
    return undefined;
  }
  const size = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  let told = 0;
  let alive = Date.now();
  /** The connection broke: asks for the rest, a little later each time. A server that sends all of it again is read up to the same place. */
  const goOn = async () => {
    for (let wait = 1500; !stop.signal.aborted && Date.now() - alive < GIVE_UP_MS; wait = Math.min(wait * 2, 30000)) {
      port.postMessage({ done, waiting: true });
      await pause(wait);
      try {
        const more = await ask(done);
        // Not 403: where one connection is allowed, the broken one counts for a while.
        if ([401, 404, 410].includes(more.status)) return false;
        if (!more.ok || !more.body) continue;
        reader = more.body.getReader();
        for (let skip = more.status === 206 ? 0 : done; skip > 0; ) {
          const part = await reader.read();
          if (part.done) return false;
          if (part.value.length > skip) first = { done: false, value: part.value.subarray(skip) };
          skip -= part.value.length;
        }
        return true;
      } catch {
        // still broken
      }
    }
    return false;
  };
  const end = (how) => {
    running.delete(id);
    port.postMessage({ done, end: how });
  };
  const body = new ReadableStream({
    async pull(c) {
      try {
        let part = first;
        first = null;
        while (!part || (part.done && size && done < size)) {
          part = await reader.read().catch(() => null);
          if (part && !(part.done && size && done < size)) break;
          if (stop.signal.aborted || !(await goOn())) throw new Error('cut');
          part = first;
          first = null;
        }
        alive = Date.now();
        if (part.done) {
          c.close();
          end('saved');
          return;
        }
        done += part.value.length;
        c.enqueue(part.value);
        if (Date.now() - told > 500) {
          told = Date.now();
          port.postMessage({ done });
        }
      } catch (err) {
        c.error(err);
        end(stop.signal.aborted ? 'stopped' : 'failed');
      }
    },
    cancel() {
      stop.abort();
      end('stopped');
    },
  });
  const kept = hold(id, asFile(body, name, size));
  port.postMessage({ status: 200, size });
  return kept;
}

/** The page sends the pieces itself, and nothing at the end. */
function recording({ id, name }, port) {
  let control;
  const body = new ReadableStream({
    start: (c) => void (control = c),
    cancel: () => port.postMessage({ end: 'stopped' }),
  });
  port.onmessage = ({ data }) => {
    try {
      if (data) control.enqueue(new Uint8Array(data));
      else control.close();
    } catch {
      // the browser already gave it up
    }
  };
  const kept = hold(id, asFile(body, name));
  port.postMessage({ status: 200 });
  return kept;
}

self.addEventListener('message', (e) => {
  const { type, id } = e.data;
  if (type === 'film') e.waitUntil(film(e.data, e.ports[0]));
  else if (type === 'recording') e.waitUntil(recording(e.data, e.ports[0]));
  else if (type === 'stop' && running.has(id)) running.get(id).abort();
  // Anything else only keeps this awake while the page saves something.
});

self.addEventListener('fetch', (e) => {
  const id = new URL(e.request.url).pathname.split('/save/')[1];
  if (!id) return;
  const file = ready.get(id);
  if (file) file.taken();
  e.respondWith(file ? file.response : new Response('', { status: 404 }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((pages) => (pages[0] ? pages[0].focus() : self.clients.openWindow('/'))));
});

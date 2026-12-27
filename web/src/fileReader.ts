// Reads a film from the provider for film.ts: any piece of it, over as few connections as possible.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What is asked at least, and what comes with the very first answer: often the whole list of tracks is in it. */
const PIECE = 64 * 1024;
const START = 256 * 1024;
/** Read ahead without waiting for the next question: a connection that pauses all the time stays slow. */
const LEAD = 6 * 1024 * 1024;
/** What stays in memory of a film that plays: picture and sound are read at slightly different places. */
const KEEP = 24 * 1024 * 1024;
/** A gap that is read over instead of asking again. */
const GAP = 2 * 1024 * 1024;

type Bytes = Uint8Array<ArrayBuffer>;

/** What was being read is not needed any more, because the film went on somewhere else. */
export class Outdated extends Error {}

/** A connection that went silent is as good as gone. */
const inTime = <T>(work: Promise<T>): Promise<T> => {
  let timer = 0;
  return Promise.race([work, new Promise<T>((_, no) => (timer = setTimeout(() => no(new Error('nothing came')), 15_000)))]).finally(() => clearTimeout(timer));
};

/**
 * Reads a file, one connection at a time: many accounts allow only one. The list of tracks needs a few small pieces. A film
 * that plays comes over one connection that goes on, as with the browser's own player: every question to a server takes a
 * third of a second.
 */
export function reader(url: string, stop: AbortSignal) {
  const options: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer' };
  let turn: Promise<unknown> = Promise.resolve();
  const one = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = turn.then(work);
    turn = mine.catch(() => {});
    return mine;
  };
  let size = 0;
  let playing = false;
  /** Counts the jumps: what was asked before the last one is not needed any more. */
  let jumps = 0;
  let kept: Array<{ at: number; data: Bytes }> = [];
  const keep = (at: number, data: Bytes) => {
    const last = kept.at(-1);
    if (last && last.at + last.data.length === at && last.data.length < 512 * 1024) {
      const both = new Uint8Array(last.data.length + data.length);
      both.set(last.data);
      both.set(data, last.data.length);
      last.data = both;
    } else kept.push({ at, data });
    for (let all = kept.reduce((n, k) => n + k.data.length, 0); all > KEEP && kept.length > 1; ) all -= kept.shift()!.data.length;
  };
  /** The bytes when all of them are in memory, otherwise the place of the first one that is not. */
  const held = (start: number, end: number): Bytes | number => {
    const out = new Uint8Array(end - start);
    for (let at = start; at < end; ) {
      const k = kept.find((x) => at >= x.at && at < x.at + x.data.length);
      if (!k) return at;
      const part = k.data.subarray(at - k.at, Math.min(k.data.length, end - k.at));
      out.set(part, at - start);
      at += part.length;
    }
    return out;
  };

  interface Flow {
    at: number;
    body: ReadableStreamDefaultReader<Bytes>;
    end: () => void;
    filling: boolean;
    failed: unknown;
  }
  let flow: Flow | null = null;
  /** The end of what was asked last. */
  let wanted = 0;
  let waiting: Array<() => void> = [];
  const wake = () => {
    const all = waiting;
    waiting = [];
    all.forEach((w) => w());
  };
  const rest = () => {
    flow?.end();
    flow = null;
    wake();
  };
  const fill = async (f: Flow) => {
    f.filling = true;
    try {
      while (flow === f && f.at < Math.min(size, wanted + LEAD)) {
        const { done, value } = await inTime(f.body.read());
        if (flow !== f) return;
        if (done) throw new Error('the film ended early');
        keep(f.at, value);
        f.at += value.length;
        wake();
      }
    } catch (err) {
      f.failed = err;
    } finally {
      f.filling = false;
      wake();
    }
  };
  const request = async (range: string, whole = false) => {
    const own = new AbortController();
    const end = () => own.abort();
    stop.addEventListener('abort', end, { once: true });
    const res = await fetch(url, { ...options, headers: whole ? {} : { range }, signal: own.signal });
    if (!whole && res.status !== 206) {
      end();
      throw new Error(`HTTP ${res.status}`);
    }
    return { res, end };
  };
  /** Goes on with the open connection when it is just before that place, otherwise from there with a new one. */
  const flowTo = async (from: number, end: number) => {
    if (!flow || flow.failed || from < flow.at || from > flow.at + GAP) {
      rest();
      const { res, end: over } = await inTime(request(`bytes=${from}-`));
      flow = { at: from, body: res.body!.getReader() as ReadableStreamDefaultReader<Bytes>, end: over, filling: false, failed: null };
    }
    const mine = flow;
    wanted = end;
    while (mine.at < end) {
      if (flow !== mine) throw new Error('aborted');
      if (mine.failed && !mine.filling) throw mine.failed;
      if (!mine.filling) void fill(mine);
      await new Promise<void>((w) => waiting.push(w));
    }
    if (!mine.filling && !mine.failed && mine.at < size) void fill(mine);
  };

  return {
    /** From now on the film plays. */
    follow: () => void (playing = true),
    /** Nothing is needed for now: the connection is given back. */
    rest,
    /** The film goes on somewhere else: whatever is still being read ends with an error, or it would take turns with the new place. */
    jump: () => {
      jumps++;
      rest();
    },
    getSize: () =>
      one(async () => {
        if (size) return size;
        // The length of the whole file is what every server tells. The start of the file comes with the same answer.
        const { res, end } = await request('', true);
        size = res.ok ? Number(res.headers.get('content-length')) : 0;
        const body = size ? (res.body?.getReader() as ReadableStreamDefaultReader<Bytes> | undefined) : undefined;
        for (let got = 0; body && got < START; ) {
          const { done, value } = await body.read();
          if (done) break;
          keep(got, value);
          got += value.length;
        }
        end();
        if (size) return size;
        const part = await request('bytes=0-0');
        part.end();
        size = Number(/\/(\d+)$/.exec(part.res.headers.get('content-range') ?? '')?.[1]);
        if (!size) throw new Error(`no size: ${res.status} ${part.res.status}`);
        return size;
      }),
    read: (start: number, end: number) => {
      const mine = jumps;
      return one(async () => {
        for (let attempt = 0; ; attempt++) {
          try {
            if (mine !== jumps) throw new Outdated('not needed any more');
            const have = held(start, end);
            if (typeof have !== 'number') return have;
            // More at once than stays in memory: cannot be.
            if (attempt > 8) throw new Error(`cannot read ${end - start} bytes`);
            if (playing && end - start < KEEP / 2) await flowTo(have, end);
            else {
              const { res } = await inTime(request(`bytes=${start}-${Math.min(size, Math.max(end, start + PIECE)) - 1}`));
              const data = new Uint8Array(await res.arrayBuffer());
              // Larger than what is kept (the index of a long film): given straight on.
              if (data.length > KEEP / 2) return data.subarray(0, end - start);
              keep(start, data);
            }
          } catch (err) {
            if (mine !== jumps) throw new Outdated('not needed any more');
            if (stop.aborted) throw err;
            rest();
            if (attempt >= 4) throw err;
            await sleep(500 * 2 ** attempt);
          }
        }
      });
    },
    forget: () => {
      rest();
      kept = [];
    },
  };
}

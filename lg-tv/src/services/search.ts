// Search over titles held in memory (Android TitleIndex + FuzzySearch parity): titles that contain the text first; when
// there are few, the closest ones although the words are misspelt, joined, split or in another order.

/** How alike a title must be, 0..1 (lower finds wrong names: see tools/test-logic.mjs). */
const CLOSE_ENOUGH = 0.74;
const MAX_GROUPS = 24;
/** Titles compared word by word for one search. */
const CANDIDATES = 400;
/** Titles read before the app gets a moment to answer the remote. */
const STEP = 4000;

/** Small letters, everything but letters and digits as one space; "K.G.F" is one word. */
export function normalised(text: string): string {
  return text
    .toLowerCase()
    .replace(/(^|[^\p{L}\p{N}])((?:[\p{L}\p{N}]\.)+[\p{L}\p{N}]?)(?![\p{L}\p{N}])/gu, (_m, before: string, letters: string) => before + letters.split('.').join(''))
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

/** The query's letter groups: three letters, or two for short words. */
function groupsOf(text: string): string[] {
  const out = new Set<string>();
  for (const w of text.split(' ')) {
    const n = w.length <= 4 ? 2 : 3;
    if (w.length < 2) continue;
    if (w.length <= n) out.add(w);
    else for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n));
  }
  return [...out].slice(0, MAX_GROUPS);
}

/** Letters to change, add, remove or swap with their neighbour to get from `a` to `b`. */
export function distance(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    before = last;
    last = row;
  }
  return last[b.length];
}

/** 1 = the same; the beginning of a longer word counts almost as much (still typing). */
function alike(a: string, b: string): number {
  if (a === b) return 1;
  const whole = 1 - distance(a, b) / Math.max(a.length, b.length);
  if (b.length <= a.length || a.length < 3) return whole;
  return Math.max(whole, 1 - distance(a, b.slice(0, a.length)) / a.length - 0.05);
}

/** How well the title has every word of the query, longer words counting more. */
function likeness(wanted: string[], title: string[]): number {
  if (wanted.length === 0 || title.length === 0) return 0;
  // "spiderman" also finds "Spider-Man", and "spider man" finds "Spiderman".
  const names = title.concat(title.slice(1).map((w, i) => title[i] + w));
  const best = (w: string) => Math.max(...names.map((n) => alike(w, n)));
  const letters = wanted.reduce((n, w) => n + w.length, 0);
  const byWord = wanted.reduce((sum, w) => sum + best(w) * w.length, 0) / letters;
  return wanted.length > 1 ? Math.max(byWord, best(wanted.join(''))) : byWord;
}

/** The titles of one list as one text, a line each: going through 100,000 takes a few milliseconds. */
export class TitleIndex {
  private constructor(
    private readonly text: string,
    private readonly starts: Int32Array,
  ) {}

  static async build(names: Array<{ name: string }>): Promise<TitleIndex> {
    const starts = new Int32Array(names.length + 1);
    const parts: string[] = [];
    let at = 0;
    for (let i = 0; i < names.length; i += STEP) {
      if (i > 0) await new Promise((r) => setTimeout(r, 0));
      const lines: string[] = [];
      for (let k = i; k < Math.min(names.length, i + STEP); k++) {
        const line = normalised(names[k].name);
        starts[k] = at;
        at += line.length + 1;
        lines.push(line);
      }
      parts.push(lines.join('\n'), '\n');
    }
    starts[names.length] = at;
    return new TitleIndex(parts.join(''), starts);
  }

  /** Places in the list with `query` in the title: those where a word starts with it first, then in list order. */
  containing(query: string, limit: number): number[] {
    const wanted = normalised(query);
    if (!wanted) return [];
    const wordStarts: number[] = [];
    const inside: number[] = [];
    let title = 0;
    for (let i = this.text.indexOf(wanted); i >= 0 && wordStarts.length < limit; i = this.text.indexOf(wanted, this.starts[title + 1])) {
      title = this.titleAt(i, title);
      if (i === this.starts[title] || this.text[i - 1] === ' ') wordStarts.push(title);
      else if (inside.length < limit) inside.push(title);
    }
    return wordStarts.concat(inside).slice(0, limit);
  }

  private titleAt(pos: number, from: number): number {
    let lo = from;
    let hi = this.starts.length - 2;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (this.starts[m] <= pos) lo = m;
      else hi = m - 1;
    }
    return lo;
  }

  /** Places whose title looks like `query` although it is misspelt, best first. */
  close(query: string, limit: number): number[] {
    const wanted = normalised(query);
    const groups = groupsOf(wanted);
    if (groups.length === 0) return [];
    // How many of the query's letter groups each title has; the few hundred with most are compared word by word.
    const hits = new Uint8Array(this.starts.length - 1);
    for (const g of groups) {
      for (let i = this.text.indexOf(g), title = 0; i >= 0; i = this.text.indexOf(g, this.starts[title + 1])) {
        title = this.titleAt(i, title);
        hits[title]++;
      }
    }
    const byHits: number[][] = groups.map(() => []);
    const enough = Math.max(1, Math.floor((groups.length + 2) / 3));
    for (let t = 0; t < hits.length; t++) if (hits[t] >= enough) byHits[hits[t] - 1].push(t);
    const size = (t: number) => this.starts[t + 1] - this.starts[t];
    const candidates: number[] = [];
    for (let n = groups.length; n >= enough && candidates.length < CANDIDATES; n--) candidates.push(...byHits[n - 1].sort((a, b) => size(a) - size(b)).slice(0, CANDIDATES - candidates.length));
    const words = wanted.split(' ');
    return candidates
      .map((t) => ({ t, like: likeness(words, this.text.slice(this.starts[t], this.starts[t + 1] - 1).split(' ')) }))
      .filter((c) => c.like >= CLOSE_ENOUGH)
      .sort((a, b) => b.like - a.like || size(a.t) - size(b.t))
      .slice(0, limit)
      .map((c) => c.t);
  }
}

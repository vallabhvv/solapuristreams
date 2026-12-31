// Search while typing (Android TitleIndex and FuzzySearch). The titles are held in memory as one long text, so even 200,000 of
// them are searched in a few milliseconds. When only few match as typed, the closest titles follow: misspelt, joined, split or
// swapped words ("avngers endgam", "spiderman", "bat man").

/** How alike a title must be, 0 to 1. Lower finds wrong names (see the test). */
const CLOSE_ENOUGH = 0.74;
const MAX_GROUPS = 24;
/** So many titles that share the most letter groups with the query are compared word by word. */
const CANDIDATES = 400;
const NOT_WORD = /[^\p{L}\p{N}]+/u;

const wordsOf = (text: string): string[] => text.toLowerCase().split(NOT_WORD).filter(Boolean);

/** The query's letter groups: three letters, or two for short words. */
export function groupsOf(text: string): string[] {
  const all = wordsOf(text).flatMap((w) => {
    const n = w.length <= 4 ? 2 : 3;
    return w.length <= n ? [w] : Array.from({ length: w.length - n + 1 }, (_, i) => w.slice(i, i + n));
  });
  return [...new Set(all.filter((g) => g.length >= 2))].slice(0, MAX_GROUPS);
}

/** Letters to change, add, remove or swap with their neighbour to get from one word to the other. */
export function distance(a: string, b: string): number {
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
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

/** 1: the same. The beginning of a longer word counts almost as much: still typing. */
function alike(a: string, b: string): number {
  if (a === b) return 1;
  const whole = 1 - distance(a, b) / Math.max(a.length, b.length);
  if (b.length <= a.length || a.length < 3) return whole;
  return Math.max(whole, 1 - distance(a, b.slice(0, a.length)) / a.length - 0.05);
}

/** How well a title has every word of the query, longer words counting more. */
export function likeness(wanted: string[], title: string[]): number {
  if (!wanted.length || !title.length) return 0;
  // "spiderman" also finds "Spider-Man", and "spider man" finds "Spiderman".
  const names = [...title, ...title.slice(1).map((w, i) => title[i] + w)];
  const best = (w: string) => Math.max(...names.map((n) => alike(w, n)));
  const byWord = wanted.reduce((sum, w) => sum + best(w) * w.length, 0) / wanted.reduce((sum, w) => sum + w.length, 0);
  return wanted.length > 1 ? Math.max(byWord, best(wanted.join(''))) : byWord;
}

/** The titles of one list. `at` answers with places in that list. */
export class TitleIndex {
  private readonly text: string;
  private readonly starts: Uint32Array;

  constructor(names: string[]) {
    this.starts = new Uint32Array(names.length + 1);
    const lines = names.map((n) => n.toLowerCase().replace(/\n/g, ' '));
    let at = 0;
    lines.forEach((l, i) => {
      this.starts[i] = at;
      at += l.length + 1;
    });
    this.starts[lines.length] = at;
    this.text = lines.join('\n');
  }

  private rowAt(place: number): number {
    let low = 0;
    let high = this.starts.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (this.starts[middle] <= place) low = middle;
      else high = middle;
    }
    return low;
  }

  private *rowsWith(part: string): Generator<number> {
    for (let at = this.text.indexOf(part); at >= 0; ) {
      const row = this.rowAt(at);
      yield row;
      at = this.text.indexOf(part, this.starts[row + 1]);
    }
  }

  /** Places of the titles that have every word as typed; those that begin with the query first. */
  exact(query: string, limit: number): number[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const words = q.split(/\s+/).sort((a, b) => b.length - a.length);
    // Titles that begin with the query, wherever they stand in the list.
    const first: number[] = this.text.startsWith(q) ? [0] : [];
    for (let at = this.text.indexOf(`\n${q}`); at >= 0 && first.length < limit; at = this.text.indexOf(`\n${q}`, at + 1)) first.push(this.rowAt(at + 1));
    if (first.length >= limit) return first;
    const others: number[] = [];
    for (const row of this.rowsWith(words[0])) {
      const title = this.text.slice(this.starts[row], this.starts[row + 1] - 1);
      if (!words.every((w) => title.includes(w))) continue;
      if (!title.startsWith(q)) others.push(row);
      if (first.length + others.length >= limit) break;
    }
    return [...first, ...others].slice(0, limit);
  }

  /** Places of the closest titles, best first. */
  close(query: string, limit: number): number[] {
    const groups = groupsOf(query);
    if (!groups.length) return [];
    const shared = new Map<number, number>();
    for (const g of groups) for (const row of this.rowsWith(g)) shared.set(row, (shared.get(row) ?? 0) + 1);
    const least = Math.max(1, Math.floor((groups.length + 2) / 3));
    const wanted = wordsOf(query);
    return [...shared]
      .filter(([, n]) => n >= least)
      .sort((a, b) => b[1] - a[1])
      .slice(0, CANDIDATES)
      .map(([row]) => {
        const title = this.text.slice(this.starts[row], this.starts[row + 1] - 1);
        return { row, length: title.length, like: likeness(wanted, wordsOf(title)) };
      })
      .filter((x) => x.like >= CLOSE_ENOUGH)
      .sort((a, b) => b.like - a.like || a.length - b.length)
      .slice(0, limit)
      .map((x) => x.row);
  }
}

const indexes = new WeakMap<object, TitleIndex>();
/** The index of a list, made once and kept as long as the list. */
export function indexOf(list: Array<{ name: string }>): TitleIndex {
  let index = indexes.get(list);
  if (!index) indexes.set(list, (index = new TitleIndex(list.map((x) => x.name))));
  return index;
}

/** Fewer exact ones than this: the closest titles follow them. */
export const FEW = 6;

export function findTitles<T extends { name: string }>(list: T[], query: string, limit: number, close = true): T[] {
  const index = indexOf(list);
  const rows = index.exact(query, limit);
  if (close && rows.length < FEW && query.trim().length >= 3) {
    const have = new Set(rows);
    for (const r of index.close(query, limit)) if (!have.has(r) && rows.length < limit) rows.push(r);
  }
  return rows.map((r) => list[r]);
}

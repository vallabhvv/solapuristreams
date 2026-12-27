import { describe, expect, it } from 'vitest';
import { parseArchiveListings } from '../xtream-client';

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const entry = (title: string, start: number, over = {}) => ({
  title: b64(title), description: b64(''), start: 'panel time', start_timestamp: String(start), stop_timestamp: String(start + 1800), has_archive: 1, ...over,
});

describe('provider archive list', () => {
  it('reads titles in any script and uses the timestamps', () => {
    const list = parseArchiveListings([entry('बिग बॉस मराठी', 2000), entry('News', 100)]);
    expect(list).toEqual([
      { title: 'News', description: '', startMs: 100_000, endMs: 1_900_000 },
      { title: 'बिग बॉस मराठी', description: '', startMs: 2_000_000, endMs: 3_800_000 },
    ]);
  });

  it('keeps the newest plan where two versions of a day overlap', () => {
    const list = parseArchiveListings([
      entry('Old 19:00', 0 + 3600, { id: '10' }), entry('Old 19:30', 1800 + 3600, { id: '11' }), entry('Old 20:00', 3600 + 3600, { id: '12' }),
      entry('New 19:00', 0 + 3600, { id: '20', stop_timestamp: String(3600 + 2100) }), entry('New 19:35', 2100 + 3600, { id: '21', stop_timestamp: String(3600 + 3600) }),
    ]);
    expect(list.map((e) => e.title)).toEqual(['New 19:00', 'New 19:35', 'Old 20:00']);
  });

  it('leaves out shows that are not archived, unless the panel never marks any', () => {
    expect(parseArchiveListings([entry('Kept', 1), entry('Gone', 2, { has_archive: 0 })]).map((e) => e.title)).toEqual(['Kept']);
    expect(parseArchiveListings([entry('A', 1, { has_archive: 0 }), entry('B', 5000, { has_archive: 0 })])).toHaveLength(2);
  });

  it('skips broken entries', () => {
    expect(parseArchiveListings([null, entry('', 1), entry('No time', 0), entry('Backwards', 5, { stop_timestamp: '1' })])).toEqual([]);
  });
});

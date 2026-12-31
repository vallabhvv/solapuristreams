import { describe, expect, it } from 'vitest';
import { maxWindows } from '../useMultiview';

describe('maxWindows', () => {
  it('offers as many windows as the computer can play', () => {
    expect(maxWindows({ hardwareConcurrency: 4 }, true)).toBe(4);
    expect(maxWindows({ hardwareConcurrency: 8 }, false)).toBe(6);
    expect(maxWindows({ hardwareConcurrency: 8 }, true)).toBe(9);
    expect(maxWindows({ hardwareConcurrency: 16 }, false)).toBe(9);
  });
});

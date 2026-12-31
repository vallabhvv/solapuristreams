import { describe, expect, it } from 'vitest';
import { tickSeconds } from '../playbackTick';

describe('tickSeconds', () => {
  it('changes once per second', () => {
    expect(tickSeconds(12.1, 12.9)).toBe(12.1);
    expect(tickSeconds(12.9, 13.1)).toBe(13.1);
    expect(tickSeconds(100.5, 3.2)).toBe(3.2);
  });

  it('shows the start and the reset of a stream at once', () => {
    expect(tickSeconds(0, 0.25)).toBe(0.25);
    expect(tickSeconds(0.25, 0)).toBe(0);
  });
});

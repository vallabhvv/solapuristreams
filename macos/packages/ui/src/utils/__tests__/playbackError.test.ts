import { describe, expect, it } from 'vitest';
import { describePlaybackError } from '../playbackError';

describe('describePlaybackError', () => {
  it('puts the player\'s words into plain ones', () => {
    const title = (error: string) => describePlaybackError(error, true).title;
    expect(title('Access Denied (401): Authentication required')).toBe('unauthorizedAccess');
    expect(title('Access Denied (403): Stream blocked by server')).toBe('accessForbidden');
    expect(title('Stream Not Found (404)')).toBe('streamNotFound');
    expect(title('HTTP Error (429): Unable to load stream')).toBe('serverBusy');
    expect(title('HTTP Error (502): Unable to load stream')).toBe('serverBusy');
    expect(title('Stream Error: loading failed')).toBe('notPlayable');
  });

  it('says first that there is no internet, and keeps sentences of the app', () => {
    expect(describePlaybackError('Stream Error: loading failed', false).title).toBe('noInternet');
    expect(describePlaybackError('This stream is protected (DRM).', true).advice).toBeNull();
  });
});

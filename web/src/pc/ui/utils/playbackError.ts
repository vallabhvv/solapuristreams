/**
 * What an error of the player means for the viewer, as text keys of the `player` namespace. The player's own words
 * ("Stream Error: loading failed", see mpv_error_parse.rs) help nobody. `advice` is null when the text itself is
 * already a plain sentence of the app.
 */
export function describePlaybackError(error: string, online: boolean) {
  if (!online) return { title: 'noInternet', advice: 'noInternetAdvice' } as const;
  if (/\b401\b/.test(error)) return { title: 'unauthorizedAccess', advice: 'sessionExpiredAdvice' } as const;
  if (/\b403\b/.test(error)) return { title: 'accessForbidden', advice: 'accessForbiddenAdvice' } as const;
  if (/\b(404|410)\b/.test(error)) return { title: 'streamNotFound', advice: 'streamNotFoundAdvice' } as const;
  if (/\b(429|5\d\d)\b/.test(error)) return { title: 'serverBusy', advice: 'serverBusyAdvice' } as const;
  if (/network|connection|timed? ?out/i.test(error)) return { title: 'connectionError', advice: 'connectionErrorAdvice' } as const;
  if (/^Stream (Error|Unavailable)|^HTTP Error/.test(error)) return { title: 'notPlayable', advice: 'notPlayableAdvice' } as const;
  return { title: 'playbackError', advice: null } as const;
}

// Opens a stream in another app on a phone, like "Use external player" in the Android app: the phone asks which app on Android, and
// VLC on an iPhone.
const android = (): boolean => /Android/i.test(navigator.userAgent);
const apple = (): boolean => /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const canOpenOutside = (): boolean => android() || apple();

export function outsideAddress(url: string, forAndroid: boolean): string {
  if (!forAndroid) return `vlc://${url}`;
  const [, scheme, rest] = /^(https?):\/\/(.*)$/i.exec(url)!;
  return `intent://${rest}#Intent;scheme=${scheme.toLowerCase()};action=android.intent.action.VIEW;type=video/*;end`;
}
export function openOutside(url: string): void {
  location.href = outsideAddress(url, android());
}

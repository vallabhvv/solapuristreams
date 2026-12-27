import { WEB_VERSION as version } from '../../net';

/**
 * What the app calls itself: "PC | Playlist name | SolapuriStreams v1.0.1", like the Mac and Android apps.
 * Headers carry plain ASCII only: accents are dropped, other scripts left out.
 */
export function appUserAgent(playlistName?: string): string {
  const name = (playlistName ?? '').normalize('NFKD').replace(/[^ -~]/g, '').trim();
  return ['PC', name, `SolapuriStreams v${version}`].filter(Boolean).join(' | ');
}

export const DEFAULT_USER_AGENT = appUserAgent();

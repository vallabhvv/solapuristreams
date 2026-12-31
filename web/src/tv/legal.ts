// Terms and privacy text of the web version, shown in Settings > About (TV and phone layouts).
import { WEB_VERSION } from '../net';

export const APP_VERSION = WEB_VERSION;

export const SUPPORT_EMAIL = 'solapuristreams@gmail.com';
const EFFECTIVE = '27 December 2026';

export interface LegalSection {
  heading?: string;
  text: string;
}

export const TERMS_OF_USE: LegalSection[] = [
  { text: `Effective ${EFFECTIVE}. These terms are between you and the developer of Solapuri Streams ("we"). By using this website you accept them.` },
  { heading: '1. A player only', text: 'Solapuri Streams is a media player. It does not include, sell, host or provide any channels, videos, playlists or other content. You add your own playlists. You are solely responsible for the content you add and for having the right to view it. Do not use the player to access content illegally.' },
  { heading: '2. Fair use', text: 'Your browser connects to your own provider with your own internet connection. Follow your provider\'s rules, for example about how many devices may watch at once.' },
  { heading: '3. No warranty', text: 'The player is provided "as is" and "as available", without warranties of any kind, to the extent permitted by law. We do not guarantee that any stream or playlist will work, as these are provided by third parties.' },
  { heading: '4. Limitation of liability', text: 'To the extent permitted by law, we are not liable for any indirect, incidental or consequential damages arising from your use of the player or of content you access with it.' },
  { heading: '5. Contact', text: `Questions about these terms: ${SUPPORT_EMAIL}` },
];

export const PRIVACY_POLICY: LegalSection[] = [
  { text: `Effective ${EFFECTIVE}. This policy explains what the web version of Solapuri Streams does with information.` },
  { heading: 'No account, no tracking', text: 'There is no account, sign-up, advertising, analytics or tracking.' },
  { heading: 'Stored in your browser', text: 'Playlists you add (addresses and, for Xtream Codes, the username and password from your provider), favourites, watch positions, search history, reminders, the single streams you played, the list of downloads and settings are saved in this browser only. The list of single streams is stored encrypted where the browser allows it, and can be switched off or cleared. Downloads and recordings are files in your browser\'s download folder.' },
  { heading: 'Straight to your provider', text: 'Your browser connects directly to the addresses you enter to load playlists, TV guides, pictures and streams. Your provider sees your internet address, as with any player. None of this passes through this website\'s server, and your logins are never sent to it.' },
  { heading: 'Only when you use them', text: 'Search by voice uses the speech recognition of your browser, which may send the sound to the browser\'s maker. The TV Calendar of the computer layout asks tvmaze.com for the shows you search for or follow.' },
  { heading: 'No cookies', text: 'This website sets no cookies. Its server only sends the page itself to your browser.' },
  { heading: 'Deleting your data', text: 'Delete a playlist in Settings > Playlists, or clear this website\'s data in your browser to remove everything.' },
  { heading: 'Changes and contact', text: `We may update this policy; the date above shows the latest version. Questions: ${SUPPORT_EMAIL}` },
];

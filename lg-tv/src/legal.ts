// App version shown in Settings > About (keep equal to public/appinfo.json and package.json).
export const APP_VERSION = '1.0.3';

export const SUPPORT_EMAIL = 'solapuristreams@gmail.com';
const EFFECTIVE = '31 December 2026';

export interface LegalSection {
  heading?: string;
  text: string;
}

/**
 * End User License Agreement shown inside the app (LG Seller Agreement §7.1: excludes the LG Parties from liability,
 * names them third-party beneficiaries, and states country limitations).
 */
export const TERMS_OF_USE: LegalSection[] = [
  { text: `Effective ${EFFECTIVE}. This End User License Agreement ("Agreement") is between you and the developer of Solapuri Streams ("we"). By installing or using the app you accept this Agreement.` },
  { heading: '1. Licence', text: 'We grant you a personal, non-exclusive, non-transferable, revocable licence to install and use Solapuri Streams on LG Smart TVs that you own or control, for your own non-commercial use. You may not copy, modify, reverse engineer, rent or redistribute the app, except as allowed by law.' },
  { heading: '2. A player only', text: 'Solapuri Streams is a media player. It does not include, sell, host or provide any channels, videos, playlists or other content. You add your own playlists (M3U links or Xtream Codes logins from your provider). You are solely responsible for the content you add and for having the right to view it. Do not use the app to access content illegally.' },
  { heading: '3. Countries', text: 'The app may only be installed and used in the countries and territories where it is offered in the LG Content Store. Availability and features may differ by country, and the app may not be available in every country.' },
  { heading: '4. No warranty', text: 'The app is provided "as is" and "as available", without warranties of any kind, to the extent permitted by law. We do not guarantee that any stream or playlist will work, as these are provided by third parties.' },
  { heading: '5. Limitation of liability', text: 'To the extent permitted by law, we are not liable for any indirect, incidental or consequential damages arising from your use of the app or of content you access with it.' },
  { heading: '6. LG Electronics', text: 'LG Electronics Inc. and its affiliates, and each of their officers, directors, employees, agents, representatives, licensees, successors and assigns (the "LG Parties"), are not responsible for the app and have no liability whatsoever in connection with or related to the app, including its sale, distribution, use, performance or non-performance. The LG Parties are third-party beneficiaries of this Agreement in respect of these provisions and may enforce them.' },
  { heading: '7. Changes and ending', text: 'We may update the app and this Agreement. This Agreement ends if you breach it; you may end it at any time by deleting the app.' },
  { heading: '8. Contact', text: `Questions about this Agreement: ${SUPPORT_EMAIL}` },
];

/** Privacy policy shown inside the app (LG Seller Agreement §10.2, including the network use disclosure). */
export const PRIVACY_POLICY: LegalSection[] = [
  { text: `Effective ${EFFECTIVE}. This policy explains what Solapuri Streams does with information. In short: we do not collect any personal information.` },
  { heading: 'No account, no data collection', text: 'The app has no account, sign-up or sign-in. It does not send any personal information, usage data, viewing history or analytics to us or to anyone else. It shows no advertising and does no tracking.' },
  { heading: 'Stored only on your TV', text: 'Playlists you add (addresses and, for Xtream Codes, the username and password from your provider), favourites, watch positions, channel names you change, search history, the single streams you play and settings are stored only on this TV, inside the app. They are not shared.' },
  { heading: 'Internet connection', text: 'The app uses your TV\'s internet connection and bandwidth only to download the playlists and TV guides you add and to play their streams and pictures. It connects directly to the servers of the addresses you enter (your provider). Like any internet request, those servers receive your TV\'s IP address and the requests needed to deliver the content; they are run by third parties under their own policies. Video streaming can use a large amount of data.' },
  { heading: 'Deleting your data', text: 'Delete a playlist in Settings > Playlists, clear search history in Settings > General, delete the single stream history in Settings > Other, or uninstall the app to remove everything it stored.' },
  { heading: 'Children', text: 'The app does not knowingly collect information from anyone, including children.' },
  { heading: 'Changes and contact', text: `We may update this policy; the effective date above shows the latest version. Questions: ${SUPPORT_EMAIL}` },
];

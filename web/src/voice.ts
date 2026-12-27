// Search by voice, with the speech recognition of the browser itself (Chrome, Edge, Safari; only on https).
interface Recognition {
  lang: string;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start: () => void;
}
const maker = (): (new () => Recognition) | undefined => {
  const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
};
export const canListen = (): boolean => isSecureContext && Boolean(maker());

/** What was said; empty when nothing was. */
export function listen(): Promise<string> {
  return new Promise((said, failed) => {
    const r = new (maker()!)();
    r.lang = navigator.language;
    r.interimResults = false;
    r.onresult = (e) => said(e.results[0][0].transcript);
    r.onerror = (e) => failed(new Error(e.error === 'not-allowed' ? 'Allow the microphone for this website to search by voice' : e.error === 'no-speech' ? 'Nothing was heard' : 'Voice search is not available now'));
    r.onend = () => said('');
    r.start();
  });
}

// What the Windows app finds in place before its screens start.
import { takePlaylistsForPc } from '../sharedPlaylists';

export async function prepare(): Promise<void> {
  await takePlaylistsForPc().catch((err: unknown) => console.warn('[Playlists]', err));

  // The playlist clients ask for their network helper only when this exists.
  (window as unknown as { __TAURI__: object }).__TAURI__ = {};

  // The copy buttons: http pages have no clipboard of their own.
  if (!navigator.clipboard) {
    const writeText = async (text: string) => {
      const box = document.createElement('textarea');
      box.value = text;
      document.body.append(box);
      box.select();
      const ok = document.execCommand('copy');
      box.remove();
      if (!ok) throw new Error('The browser did not allow copying.');
    };
    Object.defineProperty(navigator, 'clipboard', { value: { writeText } });
  }

  window.addEventListener('solapuri:in-use', () => {
    const note = document.createElement('div');
    note.className = 'in-use';
    note.setAttribute('role', 'alert');
    note.innerHTML = '<p>Solapuri Streams is open in another tab.</p><button type="button">Use it here</button>';
    note.querySelector('button')!.onclick = () => {
      new BroadcastChannel('solapuri-database').postMessage('release');
      setTimeout(() => location.reload(), 300);
    };
    document.body.append(note);
  }, { once: true });
}

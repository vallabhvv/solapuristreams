// Single stream (Android SingleStreamScreen): plays any stream by its address, without a playlist. Cookie, referer, origin, User-Agent
// and DRM are missing here: a browser cannot send or open them.
import { Pencil, Play, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { addStream, clearStreams, linkName, linkProblem, removeStream, useStreamHistory } from '../streamHistory';
import { useLibrary } from './library';
import { usePlayer } from './Player';
import { IconButton, Sheet, TopBar } from './ui';

const ago = (ms: number): string => new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** The address box and what was played before; also a tab on the Add playlist page. */
export function SingleStreamForm() {
  const { settings } = useLibrary();
  const { playSingle } = usePlayer();
  const history = useStreamHistory();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const play = (address: string) => {
    const problem = linkProblem(address);
    setError(problem);
    if (problem) return;
    if (settings.streamHistory) void addStream(address.trim());
    playSingle(address.trim());
  };
  return (
    <div className="m-single">
      {/* Not a form: this also stands inside the one of Add playlist. */}
      <label className="m-field">
        <span>Media stream URL</span>
        <div className="m-single__box">
          <input value={url} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://…  .m3u8  .mpd  .ts  .mp4" onChange={(e) => (setUrl(e.target.value), setError(null))} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), play(url))} />
          {url && <IconButton icon={X} label="Clear the address" onClick={() => setUrl('')} />}
        </div>
      </label>
      {error && <p className="m-error" role="alert">{error}</p>}
      <button type="button" className="m-primary" disabled={!url.trim()} onClick={() => play(url)}><Play size={18} fill="currentColor" /> Play</button>
      <p className="m-small">It is not saved as a playlist. The address goes straight from this browser to its server.</p>
      {settings.streamHistory && history.length > 0 && (
        <section>
          <header className="m-single__head"><h2>History</h2><button type="button" className="m-text-btn" onClick={() => setClearing(true)}>Delete all</button></header>
          {history.map((h) => (
            <div key={h.url} className="m-row">
              <button type="button" className="m-channel" onClick={() => play(h.url)}>
                <Play size={18} className="m-accent" />
                <span className="m-channel__text"><b>{linkName(h.url)}</b><small>{ago(h.playedAt)}</small></span>
              </button>
              <IconButton icon={Pencil} label="Edit" onClick={() => setUrl(h.url)} />
              <IconButton icon={Trash2} label="Delete" onClick={() => void removeStream(h.url)} />
            </div>
          ))}
        </section>
      )}
      {clearing && <Sheet title="Delete the whole history?" items={[{ label: 'Delete all', icon: Trash2, onClick: () => void clearStreams() }, { label: 'Cancel', onClick: () => {} }]} onClose={() => setClearing(false)} />}
    </div>
  );
}

export function SingleStreamScreen({ onBack }: { onBack: () => void }) {
  return (
    <div className="m-page">
      <TopBar title="Single stream" onBack={onBack} />
      <div className="m-scroll m-add"><SingleStreamForm /></div>
    </div>
  );
}

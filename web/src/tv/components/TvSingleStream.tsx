// Single stream (TvSingleStreamScreen.kt): plays any stream by its address, without a playlist. What was played before is on the
// right. Only the address: a browser cannot send cookie, referer, origin or User-Agent, and opens no DRM.
import { Pencil, Play, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { addStream, clearStreams, linkName, linkProblem, removeStream, useStreamHistory } from '../../streamHistory';
import { createHeldOkState, heldOkHandlers } from '../services/heldOk';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

const pill: React.CSSProperties = { height: 40, border: 'none', borderRadius: 999, padding: '0 22px', fontSize: 15, fontWeight: 600, background: 'var(--raised)', color: 'var(--text)' };

export function TvSingleStream({ saves, onPlay, inForm = false }: { saves: boolean; onPlay: (url: string) => void; inForm?: boolean }) {
  const history = useStreamHistory();
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ title: string; items: TvMenuItem[] } | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const held = useRef(createHeldOkState());
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (inForm) return undefined;
    const t = window.setTimeout(() => box.current?.focus(), 160);
    return () => window.clearTimeout(t);
  }, [inForm]);
  const play = (address: string) => {
    const problem = linkProblem(address);
    setError(problem);
    if (problem) return;
    if (saves) void addStream(address.trim());
    onPlay(address.trim());
  };
  const open = (title: string, items: TvMenuItem[]) => {
    last.current = document.activeElement as HTMLElement | null;
    setMenu({ title, items });
  };
  return (
    <div style={inForm ? undefined : { display: 'flex', height: '100%', padding: '22px 28px 20px' }}>
      <div style={{ flex: '1.5 1 0', minWidth: 0 }}>
        {!inForm && <h1 style={{ fontSize: 24, lineHeight: '30px', fontWeight: 700, marginBottom: 14 }}>Single stream</h1>}
        <label style={{ display: 'block' }}>
          <span style={{ display: 'block', padding: '0 0 3px 2px', fontSize: 13, lineHeight: '18px', fontWeight: 500, color: 'var(--text2)' }}>Media stream URL</span>
          <input
            ref={box} type="text" value={url} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://…  .m3u8  .mpd  .ts  .mp4"
            onChange={(e) => (setUrl(e.target.value), setError(null))}
            onKeyDown={(e) => {
              if (e.keyCode !== 13) return;
              e.preventDefault();
              if (url.trim()) play(url);
            }}
            className="tv-focusable"
            style={{ display: 'block', width: '100%', height: 42, borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)', background: 'var(--surface)', color: 'var(--text)', padding: '0 12px', fontSize: 15 }}
          />
        </label>
        {error && <div role="alert" style={{ marginTop: 8, fontSize: 14, color: '#ff9ca0' }}>{error}</div>}
        <button type="button" disabled={!url.trim()} onClick={() => play(url)} className="tv-focusable tv-pill-focus" style={{ ...pill, marginTop: 12, opacity: url.trim() ? 1 : 0.45, display: 'flex', alignItems: 'center' }}>
          <Play size={17} style={{ marginRight: 8 }} /> Play
        </button>
        <p style={{ marginTop: 12, fontSize: 12, lineHeight: '17px', color: 'var(--text3)' }}>It is not saved as a playlist.</p>
      </div>
      {saves && !inForm && (
        <div style={{ flex: '1 1 0', minWidth: 0, marginLeft: 24, display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', height: 40 }}>
            <h2 style={{ flex: 1, fontSize: 18, fontWeight: 600 }}>History</h2>
            {history.length > 0 && <button type="button" onClick={() => open('Delete the whole history?', [{ id: 'no', label: 'Cancel', onClick: () => {} }, { id: 'all', label: 'Delete all', icon: Trash2, danger: true, onClick: () => void clearStreams() }])} className="tv-focusable tv-pill-focus" style={{ ...pill, height: 32, padding: '0 14px', fontSize: 13 }}>Delete all</button>}
          </div>
          {history.length === 0 && <p style={{ fontSize: 13, color: 'var(--text3)' }}>The streams you play here are listed on this side.</p>}
          <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 3 }}>
            {history.map((h) => (
              <button
                key={h.url} type="button" className="tv-focusable tv-row-focus"
                {...heldOkHandlers(held.current, () => play(h.url), () => open(linkName(h.url), [
                  { id: 'play', label: 'Play', icon: Play, onClick: () => play(h.url) },
                  { id: 'edit', label: 'Edit', icon: Pencil, onClick: () => (setUrl(h.url), window.setTimeout(() => box.current?.focus(), 90)) },
                  { id: 'delete', label: 'Delete', icon: Trash2, danger: true, onClick: () => void removeStream(h.url) },
                ]))}
                style={{ display: 'block', width: '100%', padding: '8px 12px', marginBottom: 3, borderRadius: 10, border: 'none', background: 'transparent', color: 'var(--text)', textAlign: 'left' }}
              >
                <span className="tv-line" style={{ display: 'block', fontSize: 14, fontWeight: 500 }}>{linkName(h.url)}</span>
                <span className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text3)' }}>{new Date(h.playedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              </button>
            ))}
          </div>
          {history.length > 0 && <p style={{ marginTop: 6, fontSize: 11, color: 'var(--text3)' }}>Hold OK: edit or delete</p>}
        </div>
      )}
      {menu && <TvOptionsMenu title={menu.title} items={menu.items} onDismiss={() => (setMenu(null), window.setTimeout(() => (last.current?.isConnected ? last.current : box.current)?.focus(), 60))} />}
    </div>
  );
}

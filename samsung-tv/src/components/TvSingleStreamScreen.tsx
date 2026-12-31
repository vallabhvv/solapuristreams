import { useEffect, useRef, useState } from 'react';
import { Pencil, Play, Trash2 } from 'lucide-react';
import { createHeldOkState, heldOkHandlers } from '../services/heldOk';
import { joinAddress, splitAddress, streamName } from '../services/streamAddress';
import type { StreamLink } from '../services/streamHistory';
import { isImeDoneKey, mapRemoteKey } from '../services/tizen';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

interface Props {
  history: StreamLink[];
  showHistory: boolean;
  onPlay: (url: string) => void;
  onRemove: (url: string) => void;
  onClear: () => void;
}

/** Why the address cannot be played as typed, or null. */
function problemOf(url: string): string | null {
  if (!url) return 'Enter the stream address.';
  return /^[a-z][a-z0-9+.-]*:\/\/[^\s/]/i.test(url) ? null : 'The address must start with http:// or https://';
}

/**
 * Plays one stream by its address, without a playlist (Android TvSingleStreamScreen). Of Android's extra fields only
 * the two Samsung's player can send: no referer, origin or DRM.
 */
export function TvSingleStreamScreen({ history, showHistory, onPlay, onRemove, onClear }: Props) {
  const [url, setUrl] = useState('');
  const [userAgent, setUserAgent] = useState('');
  const [cookie, setCookie] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ title: string; items: TvMenuItem[] } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const playRef = useRef<HTMLButtonElement | null>(null);
  const heldRef = useRef(createHeldOkState());
  const lastFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 140);
    return () => window.clearTimeout(t);
  }, []);

  const play = () => {
    const clean = url.trim();
    const problem = problemOf(clean);
    setError(problem);
    if (!problem) onPlay(joinAddress(clean, userAgent, cookie));
  };
  const openMenu = (title: string, items: TvMenuItem[]) => {
    lastFocusRef.current = document.activeElement as HTMLElement | null;
    setMenu({ title, items });
  };
  const options = (link: StreamLink) =>
    openMenu(streamName(link.url), [
      { id: 'play', label: 'Play', icon: Play, onClick: () => onPlay(link.url) },
      {
        id: 'edit',
        label: 'Edit',
        icon: Pencil,
        onClick: () => {
          const parts = splitAddress(link.url);
          setUrl(parts.url);
          setUserAgent(parts.userAgent);
          setCookie(parts.cookie);
          setError(null);
          lastFocusRef.current = inputRef.current;
        },
      },
      { id: 'delete', label: 'Delete', icon: Trash2, danger: true, onClick: () => onRemove(link.url) },
    ]);

  return (
    <div style={{ display: 'flex', gap: 32, height: '100%', padding: '22px 28px 20px' }}>
      <div style={{ flex: 1.4, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800 }}>Single stream</h1>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 14, color: 'var(--text2)', fontWeight: 500 }}>Media stream URL</span>
          <input
            ref={inputRef}
            type="text"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && !isImeDoneKey(e)) return;
              e.preventDefault();
              inputRef.current?.blur();
              playRef.current?.focus();
            }}
            placeholder="https://…  .m3u8  .mpd  .ts  .mp4"
            className="tv-focusable"
            style={{ background: 'var(--surface)', border: '1px solid var(--divider)', borderRadius: 10, padding: '12px 16px', fontSize: 16, color: 'var(--text)' }}
          />
        </label>
        {(
          [
            ['User-Agent (optional)', userAgent, setUserAgent],
            ['Cookie (optional)', cookie, setCookie],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 14, color: 'var(--text2)', fontWeight: 500 }}>{label}</span>
            <input
              type="text"
              value={value}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && !isImeDoneKey(e)) return;
                e.preventDefault();
                playRef.current?.focus();
              }}
              className="tv-focusable"
              style={{ background: 'var(--surface)', border: '1px solid var(--divider)', borderRadius: 10, padding: '10px 16px', fontSize: 15, color: 'var(--text)' }}
            />
          </label>
        ))}
        {error && (
          <div role="alert" style={{ fontSize: 14, color: '#ff9ca0' }}>
            {error}
          </div>
        )}
        <div>
          <button
            ref={playRef}
            type="button"
            onClick={play}
            className="tv-focusable tv-pill-focus"
            style={{ background: 'var(--primary)', color: 'var(--on-primary)', border: 'none', borderRadius: 999, padding: '11px 28px', fontSize: 16, fontWeight: 700 }}
          >
            ▶ Play
          </button>
        </div>
        <p style={{ fontSize: 13, color: 'var(--text3)', lineHeight: 1.5, maxWidth: 520 }}>
          Plays one link to a video or live stream. It is not saved as a playlist.
        </p>
      </div>

      {showHistory && (
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', minHeight: 40, marginBottom: 6 }}>
            <h2 style={{ fontSize: 18, fontWeight: 600 }}>History</h2>
            {history.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  openMenu('Delete the whole history?', [
                    { id: 'cancel', label: 'Cancel', onClick: () => {} },
                    {
                      id: 'all',
                      label: 'Delete all',
                      icon: Trash2,
                      danger: true,
                      onClick: () => {
                        lastFocusRef.current = inputRef.current;
                        onClear();
                      },
                    },
                  ])
                }
                className="tv-focusable tv-pill-focus"
                style={{ background: 'var(--surface)', border: '1px solid var(--divider)', borderRadius: 999, padding: '5px 14px', fontSize: 13, fontWeight: 600 }}
              >
                Delete all
              </button>
            )}
          </div>
          {history.length === 0 ? (
            <div style={{ fontSize: 14, color: 'var(--text3)' }}>The streams you play here are listed on this side.</div>
          ) : (
            <>
              <div className="no-scrollbar" style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, padding: 3 }}>
                {history.map((link) => (
                  <button
                    key={link.url}
                    type="button"
                    {...heldOkHandlers(
                      heldRef.current,
                      () => onPlay(link.url),
                      () => options(link),
                      (e) => {
                        if (mapRemoteKey(e.nativeEvent) !== 'MENU') return;
                        e.preventDefault();
                        e.stopPropagation();
                        options(link);
                      },
                    )}
                    className="tv-focusable tv-row-focus"
                    style={{ padding: '8px 14px', borderRadius: 10, border: 'none', background: 'var(--surface)', textAlign: 'left', flexShrink: 0 }}
                  >
                    <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{streamName(link.url)}</div>
                    <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>
                      {new Date(link.playedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                    </div>
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 8 }}>Hold OK: edit or delete</div>
            </>
          )}
        </div>
      )}

      {menu && (
        <TvOptionsMenu
          title={menu.title}
          items={menu.items}
          onDismiss={() => {
            setMenu(null);
            window.setTimeout(() => {
              const back = lastFocusRef.current;
              (back?.isConnected ? back : inputRef.current)?.focus();
            }, 60);
          }}
        />
      )}
    </div>
  );
}

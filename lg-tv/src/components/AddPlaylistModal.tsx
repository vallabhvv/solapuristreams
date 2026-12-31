import { useEffect, useRef, useState } from 'react';
import { syncPlaylist } from '../services/clients';
import { savePlaylistData } from '../services/storage';
import type { Playlist, PlaylistKind } from '../types';

interface Props {
  open: boolean;
  canClose: boolean;
  onClose: () => void;
  onSynced: (playlist: Playlist) => void;
  /** Play one stream without adding a playlist. */
  onSingleStream: () => void;
}

export function AddPlaylistModal({ open, canClose, onClose, onSynced, onSingleStream }: Props) {
  const [kind, setKind] = useState<PlaylistKind>('xtream');
  const [name, setName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const firstTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setTimeout(() => firstTabRef.current?.focus(), 40);
    }
  }, [open]);

  if (!open) return null;

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await syncPlaylist({
        name,
        kind,
        serverUrl,
        username,
        password,
      });
      await savePlaylistData(
        result.playlist,
        result.groups,
        result.channels,
        result.vodGroups,
        result.movies,
        result.series,
      );
      onSynced(result.playlist);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect playlist.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(10, 9, 13, 0.86)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 40,
      }}
    >
      <form
        data-modal-scope="add-playlist"
        onSubmit={submit}
        style={{
          width: '100%',
          maxWidth: 720,
          background: 'var(--surface)',
          border: '1px solid var(--divider)',
          borderRadius: 18,
          padding: 36,
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h2 style={{ fontSize: 28, fontWeight: 700 }}>Add Playlist</h2>
            <p style={{ fontSize: 15, color: 'var(--text2)', marginTop: 4 }}>
              Enter your provider login or playlist URL directly on your TV.
            </p>
          </div>
          {canClose && (
            <button
              type="button"
              onClick={onClose}
              className="tv-focusable"
              style={{
                background: 'var(--raised)',
                border: '1px solid var(--divider)',
                borderRadius: 999,
                padding: '10px 20px',
                fontSize: 15,
                fontWeight: 600,
              }}
            >
              Close
            </button>
          )}
        </div>

        {/* Source tabs */}
        <div style={{ display: 'flex', gap: 10 }}>
          {(
            [
              ['xtream', 'Xtream Codes'],
              ['m3u', 'M3U Link'],
            ] as const
          ).map(([value, label], idx) => {
            const active = kind === value;
            return (
              <button
                key={value}
                ref={idx === 0 ? firstTabRef : undefined}
                type="button"
                onClick={() => {
                  setKind(value);
                  setError(null);
                }}
                className="tv-focusable tv-pill-focus"
                style={{
                  background: active ? 'var(--selected-bg)' : 'var(--raised)',
                  border: active ? '1.5px solid var(--primary)' : '1px solid var(--divider)',
                  color: active ? 'var(--accent-text)' : 'var(--text2)',
                  borderRadius: 999,
                  padding: '10px 22px',
                  fontSize: 16,
                  fontWeight: 600,
                }}
              >
                {label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onSingleStream}
            className="tv-focusable tv-pill-focus"
            style={{
              background: 'var(--raised)',
              border: '1px solid var(--divider)',
              color: 'var(--text2)',
              borderRadius: 999,
              padding: '10px 22px',
              fontSize: 16,
              fontWeight: 600,
            }}
          >
            Single stream
          </button>
        </div>

        <Field
          label="Playlist name (optional)"
          value={name}
          onChange={setName}
          placeholder="My TV Playlist"
        />

        <Field
          label={kind === 'm3u' ? 'M3U URL' : 'Server URL'}
          value={serverUrl}
          onChange={setServerUrl}
          placeholder={kind === 'm3u' ? 'https://example.com/playlist.m3u' : 'http://server.example.com:8080'}
        />

        {kind === 'xtream' && (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
            <Field label="Username" value={username} onChange={setUsername} placeholder="Username" />
            <Field label="Password" value={password} onChange={setPassword} placeholder="Password" type="password" />
          </div>
        )}

        {error && (
          <div
            style={{
              background: 'rgba(229, 72, 77, 0.14)',
              border: '1px solid var(--live)',
              color: '#ff9ca0',
              borderRadius: 10,
              padding: '12px 16px',
              fontSize: 15,
            }}
          >
            {error}
          </div>
        )}

        <div
          style={{
            fontSize: 13,
            color: 'var(--text3)',
            lineHeight: 1.4,
            borderTop: '1px solid var(--divider)',
            paddingTop: 14,
          }}
        >
          Solapuri Streams is a media player only and provides no channels, playlists, or streaming content.
          <br />
          Connecting uses your TV&apos;s internet connection to download this playlist and play its streams from the
          address you enter. Your playlists stay on this TV; no personal data is collected. Terms of use and Privacy
          policy: Settings &gt; About.
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
          <button
            type="submit"
            disabled={busy}
            className="tv-focusable tv-pill-focus"
            style={{
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              border: 'none',
              borderRadius: 999,
              padding: '13px 32px',
              fontSize: 17,
              fontWeight: 700,
              opacity: busy ? 0.65 : 1,
            }}
          >
            {busy ? 'Loading channels…' : 'Connect & Load Channels'}
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  type?: string;
}) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontSize: 14, color: 'var(--text2)', fontWeight: 500 }}>{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="tv-focusable"
        style={{
          background: 'var(--raised)',
          border: '1px solid var(--divider)',
          borderRadius: 10,
          padding: '13px 16px',
          fontSize: 17,
          color: 'var(--text)',
        }}
      />
    </label>
  );
}

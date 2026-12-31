// Add playlist: a whole page, after TvOnboardingScreen.kt of the Android TV app. Without what a TV browser cannot do (portals, files).
import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { restoreBackup } from '../../backup';
import { canSave } from '../../downloads';
import { LayoutLinks } from '../../LayoutLinks';
import { endLoading } from '../../loading';
import { LoadingCard } from '../../LoadingCard';
import { syncPlaylist } from '../services/clients';
import { savePlaylistData } from '../services/storage';
import type { Playlist, PlaylistKind } from '../types';
import { TvSingleStream } from './TvSingleStream';

interface Props {
  open: boolean;
  /** Not the first playlist: the page can be closed. */
  canClose: boolean;
  onClose: () => void;
  onSynced: (playlist: Playlist) => void;
  onRestored: (tell: string) => void;
  onPlaySingle: (url: string) => void;
  savesStreams: boolean;
}

const pill: React.CSSProperties = { height: 36, border: 'none', borderRadius: 999, padding: '0 16px', background: 'var(--raised)', color: 'var(--text)', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 };

export function AddPlaylistModal({ open, canClose, onClose, onSynced, onRestored, onPlaySingle, savesStreams }: Props) {
  const [kind, setKind] = useState<PlaylistKind>('xtream');
  const [stream, setStream] = useState(false);
  const [name, setName] = useState('');
  const [serverUrl, setServerUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [live, setLive] = useState(true);
  const [vod, setVod] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tab = useRef<HTMLButtonElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    setError(null);
    const t = window.setTimeout(() => tab.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [open]);
  if (!open) return null;

  const ready = !busy && (live || vod) && Boolean(serverUrl.trim()) && (kind === 'm3u' || Boolean(username.trim() && password));
  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const r = await syncPlaylist({ name, kind, serverUrl, username, password, includeLive: live, includeVod: vod });
      await savePlaylistData(r.playlist, r.groups, r.channels, r.vodGroups, r.movies, r.series);
      onSynced(r.playlist);
    } catch (err) {
      endLoading();
      setError(err instanceof Error ? err.message : 'Failed to connect playlist.');
    } finally {
      setBusy(false);
    }
  };
  /** "Next" on the TV's keyboard: the next empty box, after the last one the button. */
  const next = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.keyCode !== 13) return;
    e.preventDefault();
    const boxes = [...(form.current?.querySelectorAll<HTMLInputElement>('input.tv-focusable') ?? [])];
    const empty = boxes.slice(boxes.indexOf(e.currentTarget) + 1).find((b) => !b.value && !b.dataset.optional);
    (empty ?? form.current?.querySelector<HTMLElement>('button[type=submit]:not(:disabled)') ?? e.currentTarget).focus();
  };
  const box = (label: string, value: string, set: (v: string) => void, placeholder: string, more: { type?: string; optional?: boolean } = {}) => (
    <label style={{ display: 'block', flex: 1, minWidth: 0 }}>
      <span style={{ display: 'block', padding: '0 0 3px 2px', fontSize: 13, lineHeight: '18px', fontWeight: 500, color: 'var(--text2)' }}>{label}</span>
      <input
        type={more.type ?? 'text'}
        value={value}
        disabled={busy}
        data-optional={more.optional || undefined}
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder={placeholder}
        onChange={(e) => set(e.target.value)}
        onKeyDown={next}
        className="tv-focusable"
        style={{ display: 'block', width: '100%', height: 42, borderRadius: 8, border: '1px solid rgba(255,255,255,0.14)', background: 'var(--surface)', color: 'var(--text)', padding: '0 12px', fontSize: 15 }}
      />
    </label>
  );
  const tick = (label: string, on: boolean, set: (v: boolean) => void) => (
    <button type="button" role="checkbox" aria-checked={on} disabled={busy} onClick={() => set(!on)} className="tv-focusable tv-pill-focus" style={{ ...pill, display: 'flex', alignItems: 'center', padding: '0 14px 0 10px', marginRight: 8 }}>
      <span style={{ width: 18, height: 18, marginRight: 9, borderRadius: 3, border: '2px solid currentColor', background: on ? 'currentColor' : 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{on && <Check size={14} strokeWidth={4} color="var(--raised)" />}</span>
      {label}
    </button>
  );

  return (
    <div className="no-scrollbar" style={{ position: 'fixed', top: 0, right: 0, bottom: 0, left: 0, zIndex: 60, background: 'var(--bg)', overflowY: 'auto', padding: '16px 24px 20px' }}>
      <form ref={form} data-modal-scope="add-playlist" data-nav-rows="yes" onSubmit={submit} style={{ maxWidth: 680, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <img src="./brand_logo.png" alt="" style={{ width: 40, height: 40, borderRadius: '50%', marginRight: 12 }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{ fontSize: 20, lineHeight: '26px', fontWeight: 600 }}>Add playlist</h2>
            <p style={{ fontSize: 13, lineHeight: '18px', color: 'var(--text2)' }}>{canClose ? 'Add another playlist from your provider.' : "Sign in with your provider's details to start watching."}</p>
          </div>
          {!canClose && canSave() && (
            <>
              <button type="button" disabled={busy} onClick={() => file.current?.click()} className="tv-focusable tv-pill-focus" style={pill}>Restore backup</button>
              <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = '';
                void picked?.text().then(restoreBackup).then((r) => onRestored(r.tell), (err: unknown) => setError(err instanceof Error ? err.message : 'The backup could not be restored'));
              }} />
            </>
          )}
        </div>

        <div style={{ display: 'flex', margin: '12px 0 8px' }}>
          {([['xtream', 'Xtream Codes'], ['m3u', 'M3U link'], ['single', 'Single stream']] as const).map(([value, label], i) => {
            const on = stream ? value === 'single' : kind === value;
            return <button key={value} ref={i === 0 ? tab : undefined} type="button" aria-pressed={on} disabled={busy} onClick={() => (setStream(value === 'single'), value !== 'single' && setKind(value), setError(null))} className="tv-focusable" style={{ ...pill, marginRight: 8, background: on ? 'var(--primary)' : 'var(--raised)', color: on ? 'var(--on-primary)' : 'var(--text)' }}>{label}</button>;
          })}
        </div>
        {stream && <TvSingleStream inForm saves={savesStreams} onPlay={onPlaySingle} />}
        {!stream && <>

        {kind === 'xtream' ? (
          <>
            {box('Server address', serverUrl, setServerUrl, 'http://host:port')}
            <div style={{ display: 'flex', margin: '8px 0' }}>
              {box('Username', username, setUsername, '')}
              <span style={{ width: 14, flexShrink: 0 }} />
              {box('Password', password, setPassword, '', { type: 'password' })}
            </div>
          </>
        ) : <div style={{ marginBottom: 8 }}>{box('Playlist URL', serverUrl, setServerUrl, 'http://…/playlist.m3u')}</div>}
        {box('Playlist name (optional)', name, setName, 'My playlist', { optional: true })}

        <div style={{ display: 'flex', margin: '10px 0 0' }}>
          {tick('Include TV channels', live, setLive)}
          {tick('Include VOD', vod, setVod)}
        </div>
        {/^http:/i.test(serverUrl.trim()) && <div style={{ marginTop: 6, fontSize: 13, lineHeight: '18px', color: 'var(--text3)' }}>This address uses http://, so your details are not encrypted in transit.</div>}
        {error && <div role="alert" style={{ marginTop: 8, fontSize: 15, lineHeight: '21px', color: '#ff9ca0' }}>{error}</div>}
        {busy && <div style={{ marginTop: 10 }}><LoadingCard /></div>}

        <div style={{ display: 'flex', margin: '10px 0 0' }}>
          <button type="submit" disabled={!ready} className="tv-focusable tv-pill-focus" style={{ ...pill, height: 40, opacity: ready ? 1 : 0.45, background: ready ? 'var(--primary)' : 'var(--raised)', color: ready ? 'var(--on-primary)' : 'var(--text)' }}>{busy ? 'Adding…' : 'Add playlist'}</button>
          {canClose && <button type="button" onClick={onClose} className="tv-focusable tv-pill-focus" style={{ ...pill, height: 40, marginLeft: 10, background: 'transparent', border: '1px solid var(--divider)' }}>Cancel</button>}
        </div>
        </>}

        {!busy && (
          <div style={{ marginTop: 12, fontSize: 12, lineHeight: '17px', color: 'var(--text3)' }}>
            A media player only: no channels, playlists or content. Your playlists stay in this browser. Terms and privacy: Settings &gt; About.
            {!canClose && <LayoutLinks />}
          </div>
        )}
      </form>
    </div>
  );
}

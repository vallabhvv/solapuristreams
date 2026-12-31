// Add playlist (Android OnboardingScreen): Xtream login, M3U link or M3U file.
import { useState } from 'react';
import { LayoutLinks } from '../LayoutLinks';
import { endLoading } from '../loading';
import { LoadingCard } from '../LoadingCard';
import { ProviderBlocksWebsites } from '../net';
import { normaliseBaseUrl, syncPlaylist } from '../tv/services/clients';
import { savePlaylistData } from '../tv/services/storage';
import { useLibrary } from './library';
import { SingleStreamForm } from './SingleStream';

type Mode = 'xtream' | 'm3u' | 'file' | 'single';
const MODES: Array<[Mode, string]> = [['xtream', 'Xtream'], ['m3u', 'M3U link'], ['file', 'M3U file'], ['single', 'Stream']];

export function AddPlaylistScreen({ first = false, onDone, onCancel }: { first?: boolean; onDone: () => void; onCancel?: () => void }) {
  const { open, notify } = useLibrary();
  const [mode, setMode] = useState<Mode>('xtream');
  const [form, setForm] = useState({ name: '', server: '', username: '', password: '', link: '' });
  const [file, setFile] = useState<File | null>(null);
  const [live, setLive] = useState(true);
  const [vod, setVod] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The address of the provider's playlist file, once the provider refused this website. */
  const [listFile, setListFile] = useState<string | null>(null);

  const ready = mode === 'xtream' ? form.server && form.username && form.password : mode === 'm3u' ? form.link : file;
  const field = (key: keyof typeof form, label: string, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="m-field">
      <span>{label}</span>
      <input value={form[key]} disabled={busy} autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} />
    </label>
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    setListFile(null);
    try {
      const r = await syncPlaylist({
        name: form.name.trim(),
        kind: mode === 'xtream' ? 'xtream' : 'm3u',
        serverUrl: mode === 'xtream' ? form.server.trim() : mode === 'm3u' ? form.link.trim() : `file:${file!.name}`,
        username: form.username,
        password: form.password,
        m3uText: mode === 'file' ? await file!.text() : undefined,
        includeLive: live,
        includeVod: vod,
      });
      await savePlaylistData(r.playlist, r.groups, r.channels, r.vodGroups, r.movies, r.series);
      await open(r.playlist.id);
      notify(`${r.channels.length.toLocaleString()} channels · ${r.movies.length.toLocaleString()} movies · ${r.series.length.toLocaleString()} series`);
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The playlist could not be added.');
      if (err instanceof ProviderBlocksWebsites) {
        const login = `username=${encodeURIComponent(form.username.trim())}&password=${encodeURIComponent(form.password.trim())}`;
        setListFile(mode === 'xtream' ? `${normaliseBaseUrl(form.server)}/get.php?${login}&type=m3u_plus&output=ts` : normaliseBaseUrl(form.link));
        setMode('file');
      }
      setBusy(false);
    } finally {
      endLoading();
    }
  };

  return (
    <div className="m-page">
      <form className="m-scroll m-add" onSubmit={submit}>
        <header>
          <img src="./brand_logo.png" alt="" />
          <div>
            <h1>Solapuri Streams</h1>
            <p className="m-dim">{first ? 'Add your playlist to start watching' : 'Add another playlist'}</p>
          </div>
        </header>
        <div className="m-segments" role="tablist">
          {MODES.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={mode === id} className={mode === id ? 'is-on' : ''} disabled={busy} onClick={() => (setMode(id), setError(null), setListFile(null))}>{label}</button>
          ))}
        </div>
        {mode === 'single' && <SingleStreamForm />}
        {mode !== 'single' && field('name', 'Name (optional)', { autoCapitalize: 'words' })}
        {mode === 'xtream' && (
          <>
            {field('server', 'Server address', { inputMode: 'url', placeholder: 'http://example.com:8080' })}
            {field('username', 'Username', { autoComplete: 'off' })}
            {field('password', 'Password', { type: 'password', autoComplete: 'off' })}
          </>
        )}
        {mode === 'm3u' && field('link', 'Playlist URL (.m3u / .m3u8)', { inputMode: 'url', placeholder: 'https://example.com/playlist.m3u' })}
        {mode === 'file' && (
          <label className="m-secondary m-file">
            {file?.name ?? 'Choose an .m3u file'}
            <input type="file" accept=".m3u,.m3u8,audio/x-mpegurl,application/x-mpegurl,text/plain" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </label>
        )}
        {mode !== 'single' && <div className="m-checks">
          <label><input type="checkbox" checked={live} disabled={busy} onChange={(e) => setLive(e.target.checked)} /> Include TV channels</label>
          <label><input type="checkbox" checked={vod} disabled={busy} onChange={(e) => setVod(e.target.checked)} /> Include VOD</label>
        </div>}
        <LoadingCard />
        {error && <p className="m-error" role="alert">{error}</p>}
        {listFile && <a className="m-secondary" href={listFile} target="_blank" rel="noopener noreferrer" download>1. Download the playlist file</a>}
        {listFile && <p className="m-dim">2. Choose that file above, then Add playlist.</p>}
        {mode !== 'single' && <button type="submit" className="m-primary" disabled={busy || !ready}>{busy ? 'Loading…' : 'Add playlist'}</button>}
        {onCancel && <button type="button" className="m-text-btn" disabled={busy} onClick={onCancel}>Cancel</button>}
        <p className="m-small">
          Solapuri Streams is a player only and provides no channels or playlists. Your playlists are saved in this browser, which connects
          straight to the address you enter. Nothing goes through this website.
        </p>
        {first && <LayoutLinks />}
      </form>
    </div>
  );
}

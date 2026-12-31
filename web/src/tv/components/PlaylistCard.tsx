// In place of an empty preview (Android PlaylistInfoCard, the small form): the playlist in use, when it ends, its connections.
import { useAccount } from '../../account';
import type { Playlist } from '../types';

export function TvPlaylistCard({ playlist }: { playlist: Playlist | null }) {
  const info = useAccount(playlist);
  if (!playlist || !info) return null;
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: '8px 16px', background: 'var(--surface)' }}>
      <div className="tv-line" style={{ fontSize: 15, lineHeight: '20px', fontWeight: 600, marginBottom: 4 }}>{playlist.name}</div>
      {info.tiles.map((t) => <div key={t.label} className="tv-line" style={{ fontSize: 12, lineHeight: '18px', color: 'var(--text2)' }}>{t.label}: {t.value}{t.note ? ` · ${t.note}` : ''}</div>)}
    </div>
  );
}

import type { Playlist } from '../types';

const DAY = 86_400_000;

/** In the preview box before a channel is chosen: what the provider says about this playlist, and nothing else. */
export function PlaylistCard({ playlist: pl }: { playlist: Playlist }) {
  const days = pl.expiresMs ? Math.ceil((pl.expiresMs - Date.now()) / DAY) : null;
  const left = days === null ? '' : days <= 0 ? ' (ended)' : ` (${days} ${days === 1 ? 'day' : 'days'} left)`;
  const rows: Array<[string, string]> = [];
  if (pl.expiresAt) rows.push(['Valid until', pl.expiresAt + left]);
  if (pl.maxConnections) rows.push(['Connections', pl.activeConnections ? `${pl.activeConnections} of ${pl.maxConnections} in use` : `${pl.maxConnections} allowed`]);
  rows.push(['Channels', pl.channelCount.toLocaleString()], ['Last update', new Date(pl.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })]);
  return (
    <div
      style={{
        height: '100%',
        padding: '14px 18px',
        background: 'var(--surface)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: 8,
      }}
    >
      <div style={{ fontSize: 17, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{pl.name}</div>
      {rows.map(([name, value]) => (
        <div key={name} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13 }}>
          <span style={{ color: 'var(--text2)', flexShrink: 0 }}>{name}</span>
          <span style={{ fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</span>
        </div>
      ))}
    </div>
  );
}

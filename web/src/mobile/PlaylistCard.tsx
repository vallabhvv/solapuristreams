// Before a channel is chosen (Android PlaylistInfoCard): the playlist in use, when it ends, how many connections are taken. What is
// known from the last update shows at once; the provider is asked for the rest. Only what it sends is shown.
import { useAccount } from '../account';
import { useLibrary } from './library';

export function PlaylistCard() {
  const { playlist } = useLibrary();
  const info = useAccount(playlist);
  if (!playlist || !info) return null;
  return (
    <div className="m-plcard">
      <header>
        <div>
          <b>{playlist.name}</b>
          <small>{info.type}</small>
        </div>
        {info.status && <span className="m-meta">{info.status}</span>}
      </header>
      <div className="m-plcard__tiles">
        {info.tiles.map((t) => (
          <div key={t.label}>
            <small>{t.label}</small>
            <b>{t.value}</b>
            {t.note && <small>{t.note}</small>}
          </div>
        ))}
      </div>
      <p>Choose a channel to start watching</p>
    </div>
  );
}

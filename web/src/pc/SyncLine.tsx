// What the PC layout is loading, always in sight at the bottom. The Windows app only tells it on a small button in Settings.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { megabytes } from '../loading';
import { lists, onLists } from './bridge/http';
import { useChannelSyncing, useSyncStatusMessage, useVodSyncing } from './ui/stores/uiStore';

export function SyncLine() {
  const channels = useChannelSyncing();
  const vod = useVodSyncing();
  const message = useSyncStatusMessage();
  const { active, bytes } = useSyncExternalStore(onLists, lists);
  const on = channels || vod || Boolean(message) || active > 0;
  // Short questions to the provider (the details of a film) are not worth a line.
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setShown(on), on ? 400 : 600);
    return () => window.clearTimeout(id);
  }, [on]);
  if (!shown) return null;
  return (
    <div className="sync-line" role="status">
      <span className="sync-line__turn" />
      <b>{message ?? (vod ? 'Loading movies and series…' : channels ? 'Loading channels…' : 'Loading…')}</b>
      {bytes > 0 && <span>{megabytes(bytes)}</span>}
      <i />
    </div>
  );
}

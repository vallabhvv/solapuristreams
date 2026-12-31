// The settings of the phone layout: a page of their own, or beside the video while that goes on.
import { useEffect } from 'react';
import { TvSettingsPanel } from '../tv/components/TvSettingsPanel';
import { useLibrary } from './library';
import { PHONE_MENU } from './Player';
import { useBack } from './ui';

export function SettingsScreen({ onClose, onAdd, beside }: { onClose: () => void; onAdd: () => void; beside?: boolean }) {
  const lib = useLibrary();
  // The panel handles its own Back key, page by page; the phone's Back button is passed on to it.
  useBack(true, () => {
    const panel = document.querySelector('[aria-label="Settings panel"]');
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    if (panel) panel.dispatchEvent(e);
    else onClose();
  });
  useEffect(() => void document.querySelector<HTMLElement>('[aria-label="Settings panel"]')?.focus(), []);
  return (
    <div className={beside ? 'm-settings m-beside' : 'm-page m-settings'}>
      <TvSettingsPanel
        open
        phone
        playlists={lib.playlists}
        activePlaylist={lib.playlist}
        settings={lib.settings}
        programmeCount={lib.programmes.length}
        syncingId={lib.syncingId}
        epgSyncing={lib.epgSyncing}
        onClose={onClose}
        onAddPlaylist={onAdd}
        onUsePlaylist={(id) => void lib.open(id)}
        onRenamePlaylist={lib.renamePlaylist}
        onUpdatePlaylistOptions={lib.changePlaylist}
        onRefreshPlaylist={(p) => lib.refreshPlaylist(p)}
        onRefreshAllPlaylists={lib.refreshAll}
        onDeletePlaylist={lib.removePlaylist}
        onUpdateSettings={lib.updateSettings}
        onGroupCustomChanged={lib.groupsChanged}
        onRefreshEpg={() => void lib.refreshGuide()}
        onClearEpg={() => void lib.clearGuide()}
        onNotify={lib.notify}
        onRestored={() => void lib.restored()}
        phoneMenu={PHONE_MENU}
      />
    </div>
  );
}

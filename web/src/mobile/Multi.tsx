// Multi-screen (Android MultiScreen): up to nine live channels at once; tap a window to give it the sound. The channel that was
// playing is the first window and plays on: the player itself moves there (Player.tsx).
import { Expand, Pencil, Plus, Volume2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { MAX_WINDOWS, overLimit, useAllChannels, useWindows, WINDOW_COUNTS } from '../shared';
import { findTitles } from '../titleSearch';
import { ChannelLogo } from '../tv/components/ChannelLogo';
import { LiveVideoPlayer } from '../tv/components/LiveVideoPlayer';
import type { Channel } from '../tv/types';
import { ALL, useLibrary } from './library';
import { PlayerSlot, usePlayer } from './Player';
import { Empty, IconButton, RowList, Sheet, TopBar } from './ui';

export function MultiScreen({ onBack }: { onBack: () => void }) {
  const { channels, playlist, settings } = useLibrary();
  const { channel: running, watch, leave, showFull, muteSlot, fromFull } = usePlayer();
  const w = useWindows(channels);
  const { count, shown, active, sound, setSound, away, put, setCount } = w;
  const [picking, setPicking] = useState<number | null>(null);
  const limit = overLimit(playlist, active);

  // What was playing goes to window 1, and the player shows whatever is chosen there.
  useEffect(() => {
    if (running) put(0, running);
    setSound(0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const first = shown[0];
  useEffect(() => {
    if (first && first.id !== running?.id) watch(first, channels);
  }, [first?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => muteSlot(sound !== 0), [muteSlot, sound]);
  useEffect(() => () => muteSlot(false), [muteSlot]);

  const chosen = shown[sound];
  const full = (c: Channel) => (c.id === running?.id ? showFull() : watch(c, channels, true));
  // Opened from the full screen player: Back is that channel again.
  const back = () => {
    onBack();
    if (fromFull && first) showFull();
    else leave();
  };

  return (
    <div className="m-page m-page--multi">
      <TopBar title="Multi-screen" onBack={back}>
        {chosen && <IconButton icon={Expand} label="Full screen" onClick={() => (onBack(), full(chosen))} />}
        <div className="m-segments m-segments--small" role="group" aria-label="Windows">
          {WINDOW_COUNTS.filter((n) => n <= MAX_WINDOWS).map((n) => <button key={n} type="button" className={n === count ? 'is-on' : ''} aria-pressed={n === count} onClick={() => setCount(n)}>{n}</button>)}
        </div>
      </TopBar>
      {limit && <p className="m-error m-multi__limit">{limit}</p>}
      <div className={`m-multi m-multi--${count}`}>
        {shown.map((c, i) => (
          <div key={i} className={`m-window${c && sound === i ? ' is-on' : ''}`}>
            {c && (i === 0
              ? <PlayerSlot kind="multi" />
              : <LiveVideoPlayer channel={away ? null : c} displayMode="normal" fullscreen={false} muted={sound !== i} paused={false} bufferSize={settings.bufferSize} reloadKey={0} />)}
            <button type="button" className="m-window__tap" aria-label={c ? `Turn sound on: ${c.name}` : 'Add channel'} onClick={() => (c ? setSound(i) : setPicking(i))}>
              {!c && <span><Plus size={20} /> Add channel</span>}
            </button>
            {c && (
              <div className="m-window__bar">
                {sound === i && active > 1 && <Volume2 size={15} aria-label="Sound" />}
                <b>{c.name}</b>
                <IconButton icon={Pencil} label="Change channel" onClick={() => setPicking(i)} />
                <IconButton icon={X} label="Remove channel" onClick={() => (put(i, null), i === 0 && leave())} />
              </div>
            )}
          </div>
        ))}
      </div>
      {picking !== null && <ChannelPicker onPick={(c) => (put(picking, c), setPicking(null))} onClose={() => setPicking(null)} />}
    </div>
  );
}

function ChannelPicker({ onPick, onClose }: { onPick: (c: Channel) => void; onClose: () => void }) {
  const lib = useLibrary();
  const [text, setText] = useState('');
  const [group, setGroup] = useState(ALL);
  const query = text.trim();
  const several = lib.playlists.filter((p) => !p.disabled).length > 1;
  // A search looks in every playlist.
  const everywhere = useAllChannels(query.length >= 2 && several ? lib.playlists : null, lib.playlist?.id, lib.channels);
  const list = useMemo(() => (query.length >= 2 ? findTitles(everywhere, query, 200) : lib.channelsIn(group)), [everywhere, group, lib, query]);
  const named = (c: Channel) => (several && query.length >= 2 ? lib.playlists.find((p) => p.id === c.playlistId)?.name : undefined);
  return (
    <Sheet title="Choose a channel" onClose={onClose} tall>
      <label className="m-search"><input type="search" value={text} placeholder={several ? 'Search channels in all playlists' : 'Search channels'} aria-label="Search channels" onChange={(e) => setText(e.target.value)} /></label>
      {query.length < 2 && (
        <div className="m-chiprow">
          {lib.liveGroups.filter((g) => !g.locked).map((g) => <button key={g.id} type="button" className={`m-chip${g.id === group ? ' is-on' : ''}`} onClick={() => setGroup(g.id)}>{g.name}</button>)}
        </div>
      )}
      {list.length === 0 ? <Empty title={query.length >= 2 ? `No channel found for "${query}"` : 'No channels'} /> : (
        <RowList
          key={query.length >= 2 ? query : group}
          items={list}
          rowHeight={60}
          keyOf={(c) => c.id}
          render={(c) => (
            <button type="button" className="m-channel" onClick={() => onPick(c)}>
              <ChannelLogo name={c.name} logo={c.logo} size={40} />
              <span className="m-channel__text"><b>{c.name}</b>{named(c) && <small>{named(c)}</small>}</span>
            </button>
          )}
        />
      )}
    </Sheet>
  );
}

// Multi-screen (Android MultiScreen): 2 to 4 live channels at once; tap a window to give it the sound.
import { Pencil, Plus, Volume2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { overLimit, useWindows } from '../shared';
import { ChannelLogo } from '../tv/components/ChannelLogo';
import { LiveVideoPlayer } from '../tv/components/LiveVideoPlayer';
import type { Channel } from '../tv/types';
import { ALL, useLibrary } from './library';
import { usePlayer } from './Player';
import { Empty, IconButton, RowList, Sheet, TopBar } from './ui';

export function MultiScreen({ onBack }: { onBack: () => void }) {
  const { channels, playlist, settings } = useLibrary();
  const { leave } = usePlayer();
  const { count, shown, active, sound, setSound, away, put, setCount } = useWindows(channels);
  const [picking, setPicking] = useState<number | null>(null);
  const limit = overLimit(playlist, active);

  // The channel of the small player would need a connection too.
  useEffect(leave, [leave]);

  return (
    <div className="m-page">
      <TopBar title="Multi-screen" onBack={onBack}>
        <div className="m-segments m-segments--small" role="group" aria-label="Windows">
          {[2, 3, 4].map((n) => <button key={n} type="button" className={n === count ? 'is-on' : ''} aria-pressed={n === count} onClick={() => setCount(n)}>{n}</button>)}
        </div>
      </TopBar>
      {limit && <p className="m-error m-multi__limit">{limit}</p>}
      <div className={`m-multi m-multi--${count}`}>
        {shown.map((c, i) => (
          <div key={i} className={`m-window${c && sound === i ? ' is-on' : ''}`}>
            {c && (
              <LiveVideoPlayer channel={away ? null : c} displayMode="normal" fullscreen muted={sound !== i} paused={false} bufferSize={settings.bufferSize} reloadKey={0} />
            )}
            <button type="button" className="m-window__tap" aria-label={c ? `Turn sound on: ${c.name}` : 'Add channel'} onClick={() => (c ? setSound(i) : setPicking(i))}>
              {!c && <span><Plus size={20} /> Add channel</span>}
            </button>
            {c && (
              <div className="m-window__bar">
                {sound === i && active > 1 && <Volume2 size={15} aria-label="Sound" />}
                <b>{c.name}</b>
                <IconButton icon={Pencil} label="Change channel" onClick={() => setPicking(i)} />
                <IconButton icon={X} label="Remove channel" onClick={() => put(i, null)} />
              </div>
            )}
          </div>
        ))}
      </div>
      {picking !== null && <ChannelPicker onPick={(c) => (put(picking, c.id), setPicking(null))} onClose={() => setPicking(null)} />}
    </div>
  );
}

function ChannelPicker({ onPick, onClose }: { onPick: (c: Channel) => void; onClose: () => void }) {
  const lib = useLibrary();
  const [text, setText] = useState('');
  const [group, setGroup] = useState(ALL);
  const query = text.trim().toLowerCase();
  const list = useMemo(() => (query.length >= 2 ? lib.channels.filter((c) => c.name.toLowerCase().includes(query)) : lib.channelsIn(group)), [group, lib, query]);
  return (
    <Sheet title="Choose a channel" onClose={onClose} tall>
      <label className="m-search"><input type="search" value={text} placeholder="Search channels" aria-label="Search channels" onChange={(e) => setText(e.target.value)} /></label>
      {query.length < 2 && (
        <div className="m-chiprow">
          {lib.liveGroups.filter((g) => !g.locked).map((g) => <button key={g.id} type="button" className={`m-chip${g.id === group ? ' is-on' : ''}`} onClick={() => setGroup(g.id)}>{g.name}</button>)}
        </div>
      )}
      {list.length === 0 ? <Empty title="No channels" /> : (
        <RowList
          key={query.length >= 2 ? query : group}
          items={list}
          rowHeight={60}
          keyOf={(c) => c.id}
          render={(c) => (
            <button type="button" className="m-channel" onClick={() => onPick(c)}>
              <ChannelLogo name={c.name} logo={c.logo} size={40} />
              <span className="m-channel__text"><b>{c.name}</b></span>
            </button>
          )}
        />
      )}
    </Sheet>
  );
}

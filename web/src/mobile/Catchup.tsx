// Catch-up (Android CatchUpScreen): channels with an archive, then the programmes of the past days.
import { Download, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ChannelLogo } from '../tv/components/ChannelLogo';
import { download } from '../downloads';
import { catchupUrls } from '../tv/services/catchup';
import { saveable } from '../tv/services/streamAddress';
import { fetchCatchup } from '../tv/services/clients';
import type { Channel, Programme } from '../tv/types';
import { useLibrary } from './library';
import { usePlayer } from './Player';
import { clock, Empty, IconButton, RowList, TopBar, useBack, useWide } from './ui';

function dayName(ms: number): string {
  const day = new Date(ms).toDateString();
  if (day === new Date().toDateString()) return 'Today';
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

export function CatchupScreen({ first, onBack }: { first?: Channel; onBack: () => void }) {
  const lib = useLibrary();
  const wide = useWide();
  const [picked, setPicked] = useState<Channel | null>(first ?? null);
  const [text, setText] = useState('');
  const channels = useMemo(() => lib.channels.filter((c) => c.catchupDays && c.name.toLowerCase().includes(text.trim().toLowerCase())), [lib.channels, text]);
  // Opened for one channel, Back leaves; otherwise it returns to the list of channels.
  const toList = !wide && picked !== null && !first;
  useBack(toList, () => setPicked(null));
  const list = (
    <div className="m-column">
      <label className="m-search"><input type="search" value={text} placeholder="Search channels" aria-label="Search channels" onChange={(e) => setText(e.target.value)} /></label>
      {channels.length === 0 ? (
        <Empty title={text ? 'No channel found' : 'No channel in this playlist offers catch-up'} />
      ) : (
        <RowList
          items={channels}
          rowHeight={62}
          keyOf={(c) => c.id}
          render={(c) => (
            <button type="button" className={`m-channel${c.id === picked?.id ? ' is-on' : ''}`} onClick={() => setPicked(c)}>
              <ChannelLogo name={c.name} logo={c.logo} size={40} />
              <span className="m-channel__text"><b>{c.name}</b><small>{c.catchupDays} days</small></span>
            </button>
          )}
        />
      )}
    </div>
  );
  return (
    <div className="m-page">
      <TopBar title={!wide && picked ? picked.name : 'Catch-up'} subtitle={picked && !wide ? `${picked.catchupDays} days archive` : `${channels.length} channels with catch-up`} onBack={toList ? () => setPicked(null) : onBack} />
      {wide ? <div className="m-split">{list}{picked ? <Programmes key={picked.id} channel={picked} /> : <Empty title="Choose a channel" />}</div> : picked ? <Programmes key={picked.id} channel={picked} /> : list}
    </div>
  );
}

export function Programmes({ channel, onPick }: { channel: Channel; onPick?: () => void }) {
  const { playlist, notify, programmes } = useLibrary();
  const { playCatchup } = usePlayer();
  const [list, setList] = useState<Programme[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    if (playlist) void fetchCatchup(playlist, channel, programmes).then((l) => on && setList([...l].reverse()));
    return () => void (on = false);
    // The list is read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, playlist]);
  const days = useMemo(() => [...new Set((list ?? []).map((p) => dayName(p.startMs)))], [list]);
  if (!list) return <div className="spinner m-spinner" />;
  if (list.length === 0) return <Empty title="No past programmes for this channel" />;
  const shown = day ?? days[0];
  // One rule with the player: only what comes as one file can be saved.
  const canFile = Boolean(playlist && saveable({ streamUrl: catchupUrls(playlist, channel, list[0].startMs, list[0].stopMs).url, drm: channel.drm }));
  return (
    <div className="m-column">
      <div className="m-chiprow">
        {days.map((d) => <button key={d} type="button" className={`m-chip${d === shown ? ' is-on' : ''}`} onClick={() => setDay(d)}>{d}</button>)}
      </div>
      <RowList
        key={shown}
        items={list.filter((p) => dayName(p.startMs) === shown)}
        rowHeight={60}
        keyOf={(p) => p.id}
        render={(p) => (
          <div className="m-row">
            <button type="button" className="m-channel" onClick={() => (onPick?.(), playCatchup(channel, p))}>
              <Play size={18} className="m-accent" />
              <span className="m-channel__text"><b>{p.title}</b><small>{clock(p.startMs)} – {clock(p.stopMs)}{p.description ? ` · ${p.description}` : ''}</small></span>
            </button>
            {canFile && <IconButton icon={Download} label={`Download ${p.title}`} onClick={() => playlist && notify(download(catchupUrls(playlist, channel, p.startMs, p.stopMs).url, `${p.title} ${channel.name}`, 'catchup'))} />}
          </div>
        )}
      />
    </div>
  );
}

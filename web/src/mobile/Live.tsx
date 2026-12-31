// Live TV: preview, groups and channels in portrait (Android LiveTvScreen); preview and guide grid when wide (GuideScreen).
import { ArrowLeft, Bell, BellOff, CalendarDays, Circle, CircleStop, Clock, Heart, History, Info, Lock, Pencil, Play, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChannelLogo } from '../tv/components/ChannelLogo';
import { record, recordingOf, removeSaved, schedule as scheduleRecording, scheduledOf, stopSaving, useDownloads } from '../downloads';
import { hasReminder, removeReminder, setReminder, useReminders } from '../reminders';
import type { Channel, Programme } from '../tv/types';
import { ALL, schedule, useLibrary, type GroupItem } from './library';
import { canRecord, recordAddress } from '../shared';
import { PlayerSlot, usePlayer } from './Player';
import { PlaylistCard } from './PlaylistCard';
import { PinDialog } from './Popups';
import { clock, Empty, IconButton, press, RowList, Sheet, TopBar, useBack, type SheetItem } from './ui';

export function GroupList({ groups, selected, onPick }: { groups: GroupItem[]; selected: string; onPick: (id: string) => void }) {
  const { playlist } = useLibrary();
  const [asking, setAsking] = useState<string | null>(null);
  const list = useRef<HTMLElement>(null);
  // Opens at the group in use; after that the list stays where the finger left it.
  // void: newer Chrome versions answer a scroll with a promise, which is no clean-up.
  useEffect(() => void list.current?.querySelector('.is-on')?.scrollIntoView({ block: 'center' }), []);
  return (
    <nav ref={list} className="m-scroll m-groups" aria-label="Groups">
      <h2>{playlist?.name}</h2>
      {groups.map((g) => (
        <button key={g.id} type="button" className={g.id === selected ? 'is-on' : ''} aria-current={g.id === selected} onClick={() => (g.locked ? setAsking(g.id) : onPick(g.id))}>
          {g.locked && <Lock size={15} aria-label="Locked" />}
          <span>{g.name}</span>
          {g.count > 0 && <small>{g.count.toLocaleString()}</small>}
        </button>
      ))}
      {asking && <PinDialog onDone={() => (setAsking(null), onPick(asking))} onClose={() => setAsking(null)} />}
    </nav>
  );
}

/** When to be reminded of a programme. */
export function RemindSheet({ channel, programme, onClose }: { channel: Channel; programme: Programme; onClose: () => void }) {
  const { notify } = useLibrary();
  const remind = (m: number) => notify(setReminder({ playlistId: channel.playlistId, itemId: channel.id, place: channel.name, title: programme.title, startMs: programme.startMs }, m));
  return (
    <Sheet
      title="Remind me"
      subtitle={`${programme.title} · ${clock(programme.startMs)}`}
      items={[0, 1, 2, 5, 10, 15, 30, 60].filter((m) => m === 0 || programme.startMs - m * 60_000 > Date.now()).map((m) => ({ label: m ? `${m} min before` : 'When it starts', icon: Bell, onClick: () => remind(m) }))}
      onClose={onClose}
    />
  );
}

/** Long press on a channel (Android ChannelOptionsSheet). */
export function ChannelSheet({ channel, order, onClose, onCatchup }: { channel: Channel; order: Channel[]; onClose: () => void; onCatchup?: (c: Channel) => void }) {
  const { guide, now, favouriteSet, toggleFavourite, notify, settings, renameChannel } = useLibrary();
  const { watch } = usePlayer();
  const saved = useDownloads();
  const reminders = useReminders();
  const [remind, setRemind] = useState<Programme | null>(null);
  const [name, setName] = useState<string | null>(null);
  const plan = schedule(guide, channel, now);
  const on = plan.now;
  const next = plan.next[0];
  const running = recordingOf(saved, recordAddress(channel));
  const until = (on?.stopMs ?? Date.now() + 3600_000) + (on ? settings.recordAfterMin * 60_000 : 0);
  if (remind) return <RemindSheet channel={channel} programme={remind} onClose={onClose} />;
  if (name !== null) {
    return (
      <Sheet title="Rename channel" subtitle={channel.name} onClose={onClose}>
        <form className="m-pin" onSubmit={(e) => (e.preventDefault(), renameChannel(channel.id, name.trim()), onClose())}>
          <input value={name} aria-label="Channel name" autoFocus onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="m-primary">Save</button>
        </form>
      </Sheet>
    );
  }
  const items: SheetItem[] = [
    { label: 'Watch', icon: Play, onClick: () => watch(channel, order, true) },
  ];
  if (running) items.push({ label: 'Stop recording', icon: CircleStop, onClick: () => stopSaving(running.id) });
  else if (canRecord(channel)) items.push({ label: `Record until ${clock(until)}`, icon: Circle, onClick: () => void record(recordAddress(channel), channel.name, on?.title, until).then(notify) });
  if (next) {
    items.push(hasReminder(reminders, channel.id, next.startMs)
      ? { label: 'Remove the reminder', icon: BellOff, detail: next.title, onClick: () => removeReminder(channel.id, next.startMs) }
      : { label: `Set reminder · ${clock(next.startMs)}`, icon: Bell, detail: next.title, keepOpen: true, onClick: () => setRemind(next) });
  }
  items.push({ label: favouriteSet.has(channel.id) ? 'Remove from My list' : 'Add to My list', icon: Heart, onClick: () => toggleFavourite(channel.id) });
  if (channel.catchupDays && onCatchup) items.push({ label: 'Catch-up', icon: History, detail: `${channel.catchupDays} days`, onClick: () => onCatchup(channel) });
  if (settings.guideNamesEditor) items.push({ label: 'Rename channel', icon: Pencil, keepOpen: true, onClick: () => setName(channel.name) });
  return <Sheet title={channel.name} subtitle={on && `${on.title} · ${clock(on.startMs)} – ${clock(on.stopMs)}`} items={items} onClose={onClose} />;
}

/** A programme in the guide that has not started (Android GuideScreen). */
function ProgrammeSheet({ channel, programme: p, onWatch, onClose }: { channel: Channel; programme: Programme; onWatch: () => void; onClose: () => void }) {
  const { favouriteSet, toggleFavourite, notify, settings, now } = useLibrary();
  const saved = useDownloads();
  const reminders = useReminders();
  const [remind, setRemind] = useState(false);
  if (remind) return <RemindSheet channel={channel} programme={p} onClose={onClose} />;
  const later = p.startMs > now;
  const reminded = hasReminder(reminders, channel.id, p.startMs);
  const planned = scheduledOf(saved, recordAddress(channel), p.title);
  const items: SheetItem[] = later
    ? [
        reminded
          ? { label: 'Reminder set', detail: 'tap to remove', icon: BellOff, onClick: () => removeReminder(channel.id, p.startMs) }
          : { label: 'Set reminder', icon: Bell, keepOpen: true, onClick: () => setRemind(true) },
        ...(planned
          ? [{ label: 'Recording scheduled', detail: 'tap to remove', icon: Clock, onClick: () => removeSaved(planned.id) }]
          : !canRecord(channel) ? [] : [{ label: 'Schedule recording', icon: Circle, onClick: () => notify(scheduleRecording(recordAddress(channel), channel.name, p.title, p.startMs - settings.recordBeforeMin * 60_000, p.stopMs + settings.recordAfterMin * 60_000)) }]),
      ]
    : [];
  return (
    <Sheet
      title={p.title}
      subtitle={`${channel.name} · ${clock(p.startMs)} – ${clock(p.stopMs)}`}
      items={[...items, { label: 'Watch this channel', icon: Info, onClick: onWatch }, { label: favouriteSet.has(channel.id) ? 'Remove channel from My list' : 'Add channel to My list', icon: Heart, onClick: () => toggleFavourite(channel.id) }]}
      onClose={onClose}
    >
      <p className="m-sheet__text">{later ? 'Starts later.' : 'Catch-up is not available for this programme.'} {p.description}</p>
    </Sheet>
  );
}

export function ChannelRow({ channel, playing, onTap, onHold }: { channel: Channel; playing?: boolean; onTap: () => void; onHold?: () => void }) {
  const { guide, now, favouriteSet, settings } = useLibrary();
  const on = settings.listShowPrograms ? schedule(guide, channel, now).now : undefined;
  return (
    <button type="button" className={`m-channel${playing ? ' is-on' : ''}`} {...press(onTap, onHold)}>
      <ChannelLogo name={channel.name} logo={channel.logo} size={44} />
      <span className="m-channel__text">
        <b>{channel.name}</b>
        {on && (
          <>
            <small>{on.title}</small>
            <span className="m-progress"><i style={{ width: `${((now - on.startMs) / (on.stopMs - on.startMs)) * 100}%` }} /></span>
          </>
        )}
      </span>
      {channel.catchupDays ? <History size={15} aria-label="Catch-up" className="m-dim" /> : null}
      {favouriteSet.has(channel.id) && <Heart size={15} fill="currentColor" aria-label="In My list" className="m-accent" />}
      <span className="m-channel__number">{channel.number}</span>
    </button>
  );
}

function NowNext({ channel }: { channel: Channel }) {
  const { guide, now } = useLibrary();
  const { playCatchup } = usePlayer();
  const s = schedule(guide, channel, now);
  if (!s.now && s.next.length === 0) return null;
  const canReplay = (p: Programme) => Boolean(channel.catchupDays && p.startMs > now - channel.catchupDays * 86_400_000);
  return (
    <div className="m-nownext">
      {s.now && (
        <>
          <div className="m-nownext__now">
            <span className="m-tag m-tag--now">Now</span>
            <b>{s.now.title}</b>
            <small>{clock(s.now.startMs)} – {clock(s.now.stopMs)}</small>
          </div>
          <span className="m-progress"><i style={{ width: `${((now - s.now.startMs) / (s.now.stopMs - s.now.startMs)) * 100}%` }} /></span>
        </>
      )}
      {s.next.map((p, i) => (
        <div key={p.id} className="m-nownext__row">
          <small>{clock(p.startMs)}</small>
          {i === 0 && <span className="m-tag">Next</span>}
          <span>{p.title}</span>
        </div>
      ))}
      {s.earlier.some(canReplay) && <small className="m-dim">Earlier · tap to watch</small>}
      {s.earlier.filter(canReplay).map((p) => (
        <button key={p.id} type="button" className="m-nownext__row" onClick={() => playCatchup(channel, p)}>
          <small>{clock(p.startMs)}</small>
          <span className="m-tag"><Play size={9} fill="currentColor" /></span>
          <span>{p.title}</span>
        </button>
      ))}
    </div>
  );
}

export function LiveScreen({ onHome, onGuide, onCatchup }: { onHome: () => void; onGuide: () => void; onCatchup: (c: Channel) => void }) {
  const lib = useLibrary();
  const { channel: playing, watch, showFull } = usePlayer();
  const [group, setGroup] = useState(ALL);
  const [listOpen, setListOpen] = useState(false);
  const [menu, setMenu] = useState<Channel | null>(null);
  const channels = useMemo(() => lib.channelsIn(group), [group, lib]);
  useBack(listOpen, () => setListOpen(false));

  return (
    <div className="m-page">
      <TopBar title="Live TV" subtitle={lib.playlist?.name} home onBack={onHome}>
        <IconButton icon={CalendarDays} label="TV Guide" onClick={onGuide} />
        <IconButton icon={RefreshCw} label="Update playlist" onClick={() => lib.playlist && void lib.refreshPlaylist(lib.playlist)} />
      </TopBar>
      <PlayerSlot kind="live">{!playing && <PlaylistCard />}</PlayerSlot>
      {playing && <NowNext channel={playing} />}
      {listOpen ? (
        <>
          <button type="button" className="m-back-row" onClick={() => setListOpen(false)}>
            <ArrowLeft size={20} /> {lib.liveGroups.find((g) => g.id === group)?.name ?? 'Channels'}
          </button>
          {channels.length === 0 ? (
            <Empty title="No channels here" body="Long-press a channel and choose Add to My list, or pick another group." />
          ) : (
            <RowList
              key={group}
              items={channels}
              rowHeight={66}
              keyOf={(c) => c.id}
              scrollToKey={playing?.id}
              render={(c) => <ChannelRow channel={c} playing={c.id === playing?.id} onTap={() => (c.id === playing?.id ? showFull() : watch(c, channels))} onHold={() => setMenu(c)} />}
            />
          )}
        </>
      ) : (
        <GroupList groups={lib.liveGroups} selected={group} onPick={(id) => (setGroup(id), setListOpen(true))} />
      )}
      {menu && <ChannelSheet channel={menu} order={channels} onClose={() => setMenu(null)} onCatchup={onCatchup} />}
    </div>
  );
}

const HOUR = 3600_000;

/** The guide as a grid: channels down, time across. Used for Live TV on tablets and sideways phones, and as TV Guide. */
export function GuideScreen({ wide, onBack, onCatchup }: { wide: boolean; onBack: () => void; onCatchup: (c: Channel) => void }) {
  const lib = useLibrary();
  const { channel: playing, watch, showFull, playCatchup } = usePlayer();
  const [group, setGroup] = useState(ALL);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const reminders = useReminders();
  const [menu, setMenu] = useState<Channel | null>(null);
  const [details, setDetails] = useState<{ channel: Channel; programme: Programme } | null>(null);
  const channels = useMemo(() => lib.channelsIn(group), [group, lib]);
  const scroller = useRef<HTMLDivElement>(null);
  const perHour = wide ? 260 : 190;
  const ROW = wide ? 56 : 68;
  const from = useRef(Math.floor((Date.now() - HOUR) / (HOUR / 2)) * (HOUR / 2)).current;
  const hours = 13;
  const x = (ms: number) => ((ms - from) / HOUR) * perHour;
  const rows = useVirtualizer({ count: channels.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 6 });
  useBack(groupsOpen, () => setGroupsOpen(false));

  // Opens a little before now, on the channel that is playing.
  useEffect(() => {
    scroller.current?.scrollTo({ left: Math.max(0, x(Date.now()) - perHour / 2) });
    const at = channels.findIndex((c) => c.id === playing?.id);
    if (at > 2) rows.scrollToIndex(at, { align: 'center' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group]);

  const tapProgramme = (c: Channel, p: Programme) => {
    const replay = p.stopMs <= lib.now && c.catchupDays && p.startMs > lib.now - c.catchupDays * 24 * HOUR;
    if (replay) playCatchup(c, p);
    else if (p.startMs <= lib.now && p.stopMs > lib.now) tapChannel(c);
    else setDetails({ channel: c, programme: p });
  };
  const tapChannel = (c: Channel) => (c.id === playing?.id ? showFull() : watch(c, channels));
  const on = schedule(lib.guide, playing, lib.now).now;
  const groupName = lib.liveGroups.find((g) => g.id === group)?.name ?? 'Channels';
  const s = lib.settings;
  const looks = [s.guideTwoLineNames && 'two-names', s.guideTwoLineTitles && 'two-titles', !s.guideHighlightNow && 'plain-now', s.guideHighlightNow && s.guideProgressOnly && 'progress', !s.guideDimPast && 'bright-past', !s.guideShowNowLine && 'short-line', !s.guideHighlightChannel && 'plain-channel'].filter(Boolean).join(' ');
  const jump = (hours: number | null) => {
    const el = scroller.current;
    el?.scrollTo({ left: hours === null ? Math.max(0, x(Date.now()) - perHour / 2) : el.scrollLeft + hours * perHour, behavior: 'smooth' });
  };
  const channelName = (c: Channel) => (s.guideShowNames ? c.name : '');

  return (
    <div className="m-page m-guide">
      {!wide && <TopBar title="TV Guide" subtitle={groupName} onBack={onBack} />}
      <div className="m-guide__head">
        {s.guideShowPreview && <PlayerSlot kind="guide">{!playing && <PlaylistCard />}</PlayerSlot>}
        <div className="m-guide__info">
          {playing ? (
            <>
              <h1>{on?.title ?? playing.name}</h1>
              {on && <p className="m-dim">{playing.name} · {clock(on.startMs)} – {clock(on.stopMs)}</p>}
              {on?.description && <p className="m-guide__about">{on.description}</p>}
            </>
          ) : (
            !s.guideShowPreview && <p className="m-hint">Choose a channel to start watching</p>
          )}
          <div className="m-guide__chips">
            <button type="button" className="m-chip is-on" onClick={() => setGroupsOpen(true)}>{groupName}</button>
            <button type="button" className="m-chip" onClick={() => jump(-2)}>Earlier</button>
            <button type="button" className="m-chip" onClick={() => jump(null)}>Now</button>
            <button type="button" className="m-chip" onClick={() => jump(2)}>Later</button>
            <button type="button" className="m-chip" disabled={lib.epgSyncing} onClick={() => void lib.refreshGuide()}>{lib.epgSyncing ? 'Updating…' : 'Update guide'}</button>
          </div>
        </div>
      </div>
      {channels.length === 0 ? (
        <Empty title="No channels here" body="Pick another group." />
      ) : (
        <div className={`m-scroll m-grid ${looks}`} ref={scroller}>
          <div style={{ width: `calc(var(--name-width) + ${hours * perHour}px)`, height: rows.getTotalSize() + 32, position: 'relative' }}>
            <div className="m-grid__times">
              <div className="m-grid__corner">{new Date(lib.now).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</div>
              {Array.from({ length: hours * 2 }, (_, i) => (
                <span key={i} style={{ width: perHour / 2 }}>{clock(from + (i * HOUR) / 2)}</span>
              ))}
            </div>
            <i className="m-grid__now" style={{ left: `calc(var(--name-width) + ${x(lib.now)}px)` }} />
            {rows.getVirtualItems().map((row) => {
              const c = channels[row.index];
              const list = (c.epgId && lib.guide.get(c.epgId)) || [];
              return (
                <div key={c.id} className="m-grid__row" style={{ transform: `translateY(${row.start + 32}px)` }}>
                  <button type="button" className={`m-grid__name${c.id === playing?.id ? ' is-on' : ''}`} {...press(() => tapChannel(c), () => setMenu(c))}>
                    {s.guideShowNumbers && <small>{c.number}</small>}
                    <ChannelLogo name={c.name} logo={c.logo} size={34} />
                    <span>{channelName(c)}</span>
                    {c.catchupDays ? <History size={13} aria-label="Catch-up" className="m-dim" /> : null}
                  </button>
                  {list.filter((p) => p.stopMs > from && p.startMs < from + hours * HOUR).map((p) => {
                    const left = Math.max(0, x(p.startMs));
                    const state = p.stopMs <= lib.now ? 'past' : p.startMs <= lib.now ? 'now' : '';
                    return (
                      <button key={p.id} type="button" className={`m-cell ${state}`} style={{ left: `calc(var(--name-width) + ${left}px)`, width: x(p.stopMs) - left - 3, '--done': `${((lib.now - p.startMs) / (p.stopMs - p.startMs)) * 100}%` } as React.CSSProperties} onClick={() => tapProgramme(c, p)}>
                        {hasReminder(reminders, c.id, p.startMs) && <Bell size={12} aria-label="Reminder" />}
                        {p.title}
                      </button>
                    );
                  })}
                  {list.length === 0 && <span className="m-cell m-cell--none" style={{ left: 'var(--name-width)', width: hours * perHour }}>No information</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {groupsOpen && (
        <div className="m-drawer-back" onClick={(e) => e.target === e.currentTarget && setGroupsOpen(false)}>
          <GroupList groups={lib.liveGroups} selected={group} onPick={(id) => (setGroup(id), setGroupsOpen(false))} />
        </div>
      )}
      {menu && <ChannelSheet channel={menu} order={channels} onClose={() => setMenu(null)} onCatchup={onCatchup} />}
      {details && <ProgrammeSheet {...details} onWatch={() => watch(details.channel, channels)} onClose={() => setDetails(null)} />}
    </div>
  );
}

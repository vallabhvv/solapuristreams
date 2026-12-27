import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import type { StoredChannel, StoredProgram } from '../db';
import { useEnabledSources, useSourceNameMap } from '../hooks/useChannels';
import { loadPastPrograms, searchProviderArchives } from '../services/catchup';
import { listCatchupChannels, searchCatchup, type ProgramHit } from '../services/mediaSearch';
import { useEpgClockFormat, useUIStore } from '../stores/uiStore';
import { formatDate, formatTime } from '../utils/dateTime';
import { matchesSearch } from '../utils/searchNormalization';
import { ChannelLogo } from './ChannelLogo';
import { VirtualList } from './common/VirtualList';
import './DownloadsPage.css';
import './ViewAllProgramsModal.css';
import './CatchupPage.css';

const MAX_SHOWS = 300;

interface CatchupPageProps {
  onPlay: (channel: StoredChannel, program: StoredProgram) => void;
  onClose: () => void;
}

/** Past shows: pick a channel, then a day, then a show. The search looks for both shows and channels. */
export function CatchupPage({ onPlay, onClose }: CatchupPageProps) {
  useTranslation();
  const clock = useEpgClockFormat();
  const query = useUIStore((s) => s.catchupSearchQuery);
  const setQuery = useUIStore((s) => s.setCatchupSearchQuery);
  const enabledSources = useEnabledSources();
  const sourceNames = useSourceNameMap();
  const sourceKey = enabledSources ? JSON.stringify([...enabledSources].sort()) : null;

  const [channels, setChannels] = useState<StoredChannel[] | null>(null);
  const [playlist, setPlaylist] = useState('');
  const [selected, setSelected] = useState<StoredChannel | null>(null);
  const [programs, setPrograms] = useState<StoredProgram[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [shows, setShows] = useState<ProgramHit[] | null>(null);
  const [asking, setAsking] = useState(false);
  const channelListRef = useRef<HTMLDivElement>(null);
  const showListRef = useRef<HTMLDivElement>(null);

  const term = query.trim();
  const searching = term.length >= 2;

  // Escape closes the page (same as the other full-screen views)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (sourceKey === null) return;
    let stale = false;
    listCatchupChannels(JSON.parse(sourceKey))
      .catch((err) => {
        console.error('[Catchup] Failed to load channels:', err);
        return [];
      })
      .then((rows) => { if (!stale) setChannels(rows); });
    return () => { stale = true; };
  }, [sourceKey]);

  useEffect(() => {
    setPrograms(null);
    setDay(null);
    if (!selected) return;
    let stale = false;
    loadPastPrograms(selected).then((rows) => { if (!stale) setPrograms(rows); });
    return () => { stale = true; };
  }, [selected]);

  useEffect(() => {
    setShows(null);
    setAsking(false);
    if (!searching || sourceKey === null || channels === null) return;
    let stale = false;
    const timer = setTimeout(async () => {
      setAsking(true);
      const add = (rows: ProgramHit[]) =>
        setShows((prev) => [...(prev ?? []), ...rows].sort((a, b) => +new Date(b.start) - +new Date(a.start)).slice(0, MAX_SHOWS));
      try {
        const rows = await searchCatchup(term, playlist ? [playlist] : JSON.parse(sourceKey), MAX_SHOWS);
        if (stale) return;
        add(rows);
        // Channels missing from the TV guide: their provider knows.
        await searchProviderArchives(term, channels.filter((c) => !playlist || c.source_id === playlist), add, () => stale);
      } catch (err) {
        console.error('[Catchup] Search failed:', err);
      }
      if (!stale) {
        setShows((prev) => prev ?? []);
        setAsking(false);
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [searching, term, playlist, sourceKey, channels]);

  const playlists = useMemo(() => [...new Set((channels ?? []).map((c) => c.source_id))], [channels]);
  const visibleChannels = useMemo(
    () => (channels ?? []).filter((c) => (!playlist || c.source_id === playlist) && (!searching || matchesSearch(c.name, term))),
    [channels, playlist, searching, term]
  );

  // Newest day first, like the shows in it.
  const days = useMemo(() => {
    const byDay = new Map<string, StoredProgram[]>();
    for (const p of programs ?? []) {
      const key = new Date(p.start).toDateString();
      byDay.set(key, [...(byDay.get(key) ?? []), p]);
    }
    return byDay;
  }, [programs]);
  const activeDay = day ?? days.keys().next().value;

  const dayLabel = (date: Date) => {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (date.toDateString() === new Date().toDateString()) return i18n.t('time:today');
    if (date.toDateString() === yesterday.toDateString()) return i18n.t('time:yesterday');
    return formatDate(date, { weekday: 'short', day: 'numeric', month: 'short' });
  };
  const time = (value: Date | string) =>
    formatTime(new Date(value), { hour: '2-digit', minute: '2-digit', hour12: clock !== '24h' });

  const pickChannel = (channel: StoredChannel) => {
    setQuery('');
    setSelected(channel);
  };

  const showRow = (channel: StoredChannel, p: StoredProgram, withChannel: boolean) => (
    <button type="button" className="vap-card clickable cu-show" onClick={() => onPlay(channel, p)} title={i18n.t('epg:clickPlayCatchup')}>
      <span className="vap-time-badge">
        {withChannel && `${dayLabel(new Date(p.start))} `}{time(p.start)} – {time(p.end)}
      </span>
      <span className="vap-card-main">
        <span className={`vap-card-title${p.title ? '' : ' cu-unknown'}`}>{p.title || i18n.t('common:noProgramInfo')}</span>
        {withChannel && (
          <span className="vap-card-subtitle">{[channel.name, sourceNames?.get(channel.source_id)].filter(Boolean).join(' • ')}</span>
        )}
        {!withChannel && p.subtitle && <span className="vap-card-subtitle">{p.subtitle}</span>}
        {p.description && <span className="vap-card-desc">{p.description}</span>}
      </span>
      <svg className="cu-play" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <polygon points="6 3 20 12 6 21 6 3" />
      </svg>
    </button>
  );

  const note = (text: string) => <div className="cu-note" role="status">{text}</div>;

  const showList = (rows: { channel: StoredChannel; program: StoredProgram }[], withChannel: boolean) => (
    <div className="cu-show-list" ref={showListRef} key={withChannel ? 'search' : `${selected?.stream_id}-${activeDay}`}>
      <VirtualList
        items={rows}
        scrollRef={showListRef}
        estimateItemHeight={66}
        getKey={(r) => String(r.program.id)}
        renderItem={(r) => <div className="cu-show-row">{showRow(r.channel, r.program, withChannel)}</div>}
      />
    </div>
  );

  const content = () => {
    if (searching) {
      if (!shows?.length) return note(i18n.t(shows === null || asking ? 'masterSearch:searching' : 'common:noResultsFound'));
      return (
        <>
          {asking && <div className="cu-more" role="status">{i18n.t('masterSearch:searching')}</div>}
          {showList(shows.map((program) => ({ channel: program.channel, program })), true)}
        </>
      );
    }
    if (!selected) return note(i18n.t('catchup:pickChannel'));
    if (programs === null) return note(i18n.t('common:loading'));
    return (
      <>
        <div className="vap-day-chips cu-days" role="group">
          {[...days].map(([key, list]) => (
            <button key={key} type="button" className={`vap-day-chip ${key === activeDay ? 'active' : ''}`} onClick={() => setDay(key)}>
              <span>{dayLabel(new Date(key))}</span>
              <span className="vap-day-chip-count">{list.length}</span>
            </button>
          ))}
        </div>
        {showList((days.get(activeDay ?? '') ?? []).map((program) => ({ channel: selected, program })), false)}
      </>
    );
  };

  return (
    <div className="dl-dashboard cu-page">
      <header className="cu-toolbar">
        <h2 className="cu-title">{i18n.t('nav:items.catchup')}</h2>
        <div className="cu-search">
          <input
            type="text"
            className="cu-field"
            placeholder={i18n.t('catchup:search')}
            aria-label={i18n.t('catchup:search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="cu-clear" onClick={() => setQuery('')} title={i18n.t('common:clearSearch')}>✕</button>
          )}
        </div>
        <select
          className="cu-field cu-playlist"
          value={playlist}
          onChange={(e) => setPlaylist(e.target.value)}
          aria-label={i18n.t('catchup:allPlaylists')}
        >
          <option value="">{i18n.t('catchup:allPlaylists')}</option>
          {playlists.map((id) => (
            <option key={id} value={id}>{sourceNames?.get(id) ?? id}</option>
          ))}
        </select>
      </header>

      {channels === null ? (
        note(i18n.t('common:loading'))
      ) : channels.length === 0 ? (
        note(i18n.t('catchup:noChannels'))
      ) : (
        <div className="cu-body">
          <div className="cu-channels" ref={channelListRef}>
            {visibleChannels.length === 0 ? (
              note(i18n.t('common:noResultsFound'))
            ) : (
              <VirtualList
                items={visibleChannels}
                scrollRef={channelListRef}
                estimateItemHeight={52}
                getKey={(c) => c.stream_id}
                renderItem={(c) => (
                  <button
                    type="button"
                    className={`cu-channel ${!searching && c.stream_id === selected?.stream_id ? 'active' : ''}`}
                    onClick={() => pickChannel(c)}
                  >
                    <span className="cu-logo"><ChannelLogo src={c.stream_icon} name={c.name} /></span>
                    <span className="cu-channel-text">
                      <span className="cu-channel-name">{c.name}</span>
                      <span className="cu-channel-source">{sourceNames?.get(c.source_id)}</span>
                    </span>
                  </button>
                )}
              />
            )}
          </div>
          <div className="cu-shows">
            {!searching && selected && <h3 className="cu-selected">{selected.name}</h3>}
            {content()}
          </div>
        </div>
      )}
    </div>
  );
}

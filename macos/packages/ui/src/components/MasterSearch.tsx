import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n';
import type { StoredChannel, StoredMovie, StoredSeries } from '../db';
import { useEnabledSources, useSourceNameMap } from '../hooks/useChannels';
import { useSearchHistory } from '../hooks/useSearchHistory';
import {
  clearTitles,
  loadTitles,
  searchCatchup,
  searchChannels,
  searchGuide,
  searchMovies,
  searchSeries,
  searchTitles,
  type ProgramHit,
} from '../services/mediaSearch';
import { useDownloadStore } from '../stores/downloadStore';
import { useEpgClockFormat } from '../stores/uiStore';
import { formatDate, formatTime } from '../utils/dateTime';
import { matchesSearch } from '../utils/searchNormalization';
import type { DownloadedFile } from './DownloadsPage';
import './MasterSearch.css';

const PER_SECTION = 3;
const MIN_LETTERS = 2;

export type SearchSection = 'channels' | 'movies' | 'series' | 'guide' | 'catchup' | 'downloads';

interface Results {
  channels?: StoredChannel[];
  movies?: StoredMovie[];
  series?: StoredSeries[];
  guide?: ProgramHit[];
  catchup?: ProgramHit[];
}

interface MasterSearchProps {
  inputRef: RefObject<HTMLInputElement | null>;
  /** The search Live TV is showing, if any ("See all" or the advanced search). */
  guideQuery: string;
  onClearGuideQuery: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdvancedSearch: () => void;
  onSeeAll: (section: SearchSection, query: string) => void;
  onOpenChannel: (channel: StoredChannel) => void;
  onOpenMovie: (movie: StoredMovie) => void;
  onOpenSeries: (series: StoredSeries) => void;
  onPlayCatchup: (hit: ProgramHit) => void;
  onPlayDownload: (file: DownloadedFile) => void;
}

/** Top bar search: results drop down under the box, the page behind stays as it is. */
export function MasterSearch({
  inputRef,
  guideQuery,
  onClearGuideQuery,
  open,
  onOpenChange,
  onAdvancedSearch,
  onSeeAll,
  onOpenChannel,
  onOpenMovie,
  onOpenSeries,
  onPlayCatchup,
  onPlayDownload,
}: MasterSearchProps) {
  useTranslation();
  const clock = useEpgClockFormat();
  const boxRef = useRef<HTMLDivElement>(null);
  const [text, setText] = useState(guideQuery);
  const [results, setResults] = useState<Results>({});
  const [busy, setBusy] = useState(false);
  const { history, addToHistory, removeFromHistory, clearHistory } = useSearchHistory('titlebar');
  const enabledSources = useEnabledSources();
  const sourceNames = useSourceNameMap();
  const downloads = useDownloadStore((s) => s.downloads);

  const query = text.trim();
  const searching = query.length >= MIN_LETTERS;
  const sourceKey = enabledSources ? JSON.stringify([...enabledSources].sort()) : null;

  // The advanced search fills the box, leaving search mode in Live TV empties it.
  useEffect(() => setText(guideQuery), [guideQuery]);

  // Titles are in memory while the search is open. They stay a minute longer: Back from a result opens it again.
  const titlesRef = useRef<Promise<boolean>>(Promise.resolve(false));
  useEffect(() => {
    if (sourceKey === null) return;
    if (open) {
      titlesRef.current = loadTitles(JSON.parse(sourceKey)).then(() => true, (err) => {
        console.error('[MasterSearch] Titles could not be read, asking the database instead:', err);
        return false;
      });
      return;
    }
    const timer = setTimeout(() => void clearTitles().catch(() => {}), 60_000);
    return () => clearTimeout(timer);
  }, [open, sourceKey]);

  // Quick lists first; the TV guide has millions of rows and follows.
  const loadedRef = useRef('');
  useEffect(() => {
    if (!open || !searching || sourceKey === null) return;
    const key = `${query}\n${sourceKey}`;
    if (loadedRef.current === key) return;
    loadedRef.current = '';
    setBusy(true);
    let stale = false;
    const sources: string[] = JSON.parse(sourceKey);
    // Channels, movies and series answer while typing; the rows of the last letters stay until the new ones are there.
    const titles = (async () => {
      if (!(await titlesRef.current) || stale) return false;
      const [channels, movies, series] = await Promise.all([
        searchTitles<StoredChannel>('channels', query, PER_SECTION),
        searchTitles<StoredMovie>('movies', query, PER_SECTION),
        searchTitles<StoredSeries>('series', query, PER_SECTION),
      ]);
      if (!channels || !movies || !series) return false;
      if (!stale) setResults({ channels, movies, series });
      return true;
    })().catch(() => false);
    const timer = setTimeout(async () => {
      const found = await titles;
      if (stale) return;
      if (!found) setResults({});
      type Step = [keyof Results, typeof searchChannels | typeof searchMovies | typeof searchSeries | typeof searchGuide];
      const fromDatabase: Step[] = [['channels', searchChannels], ['movies', searchMovies], ['series', searchSeries]];
      const steps: Step[] = [...(found ? [] : fromDatabase), ['guide', searchGuide], ['catchup', searchCatchup]];
      for (const [section, find] of steps) {
        try {
          const rows = await find(query, sources, PER_SECTION);
          if (stale) return;
          setResults((prev) => ({ ...prev, [section]: rows }));
        } catch (err) {
          console.error(`[MasterSearch] ${section} failed:`, err);
        }
        if (stale) return;
      }
      loadedRef.current = key;
      setBusy(false);
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, searching, query, sourceKey]);

  const downloadHits = useMemo(
    () =>
      searching
        ? (downloads ?? []).filter((d) => d.status === 'completed' && matchesSearch(d.title, query)).slice(0, PER_SECTION)
        : [],
    [downloads, query, searching]
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, onOpenChange]);

  const change = (value: string) => {
    setText(value);
    onOpenChange(true);
    if (!value.trim()) onClearGuideQuery();
  };

  /** Leave the drop-down for the picked result. */
  const pick = (action: () => void) => {
    addToHistory(query);
    onOpenChange(false);
    inputRef.current?.blur();
    action();
  };

  const when = (hit: ProgramHit) => {
    const start = new Date(hit.start);
    const time = formatTime(start, { hour: '2-digit', minute: '2-digit', hour12: clock !== '24h' });
    if (start.toDateString() === new Date().toDateString()) return time;
    return `${formatDate(start, { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
  };
  const playlist = (sourceId: string) => sourceNames?.get(sourceId);
  const line = (...parts: (string | undefined | null)[]) => parts.filter(Boolean).join(' • ');

  const row = (key: string, icon: string | undefined, poster: boolean, title: string, sub: string, onClick: () => void, live = false) => (
    <button type="button" key={key} className="ms-row" onClick={() => pick(onClick)} title={line(title, sub)}>
      <span className={`ms-thumb${poster ? ' poster' : ''}`}>
        {icon && <img src={icon} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />}
      </span>
      <span className="ms-row-text">
        <span className="ms-row-title">
          {title}
          {live && <span className="ms-live">{i18n.t('common:live')}</span>}
        </span>
        <span className="ms-row-sub">{sub}</span>
      </span>
    </button>
  );

  const program = (hit: ProgramHit, onClick: () => void) => {
    const live = new Date(hit.start).getTime() <= Date.now() && new Date(hit.end).getTime() > Date.now();
    return row(
      String(hit.id), hit.channel.stream_icon, false, hit.title,
      line(hit.channel.name, when(hit), playlist(hit.channel.source_id)), onClick, live
    );
  };

  const section = (id: SearchSection, label: string, rows: ReactNode[] | undefined) =>
    rows && rows.length > 0 && (
      <section key={id} className="ms-section">
        <header className="ms-section-head">
          <span>{label}</span>
          <button type="button" className="ms-see-all" onClick={() => pick(() => onSeeAll(id, query))}>
            {i18n.t('masterSearch:seeAll')}
          </button>
        </header>
        {rows}
      </section>
    );

  const sections = [
    section('channels', i18n.t('masterSearch:liveChannels'), results.channels?.map((c) =>
      row(c.stream_id, c.stream_icon, false, c.name, line(playlist(c.source_id)), () => onOpenChannel(c)))),
    section('movies', i18n.t('nav:items.movies'), results.movies?.map((m) =>
      row(m.stream_id, m.stream_icon, true, m.title || m.name, line(m.year, playlist(m.source_id)), () => onOpenMovie(m)))),
    section('series', i18n.t('nav:items.series'), results.series?.map((s) =>
      row(s.series_id, s.cover, true, s.title || s.name, line(s.year, playlist(s.source_id)), () => onOpenSeries(s)))),
    section('guide', i18n.t('masterSearch:onGuide'), results.guide?.map((hit) => program(hit, () => onOpenChannel(hit.channel)))),
    section('catchup', i18n.t('nav:items.catchup'), results.catchup?.map((hit) => program(hit, () => onPlayCatchup(hit)))),
    section('downloads', i18n.t('nav:items.downloads'), downloadHits.map((d) =>
      row(d.id, d.poster ?? undefined, true, d.title, '', () => onPlayDownload({ path: d.savePath, title: d.title })))),
  ].filter(Boolean);

  return (
    <div className="title-bar-search-integrated" ref={boxRef}>
      <svg className="title-bar-search-icon" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="11" cy="11" r="8"></circle>
        <path d="m21 21-4.3-4.3"></path>
      </svg>
      <input
        ref={inputRef}
        type="text"
        className="title-bar-search-input"
        placeholder={i18n.t('common:searchPlaceholder')}
        aria-label={i18n.t('common:searchPlaceholder')}
        value={text}
        onChange={(e) => change(e.target.value)}
        onFocus={() => onOpenChange(true)}
        onClick={() => onOpenChange(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && query) addToHistory(query);
          if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation();
            onOpenChange(false);
          }
        }}
      />
      {text && (
        <button className="title-bar-search-clear" onClick={() => change('')} title={i18n.t('common:clearSearch')}>
          ✕
        </button>
      )}
      <button
        className="title-bar-advanced-search-btn"
        onClick={() => {
          onOpenChange(false);
          onAdvancedSearch();
        }}
        title={i18n.t('epg:advancedSearch')}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="11" cy="11" r="8"></circle>
          <path d="m21 21-4.3-4.3"></path>
          <line x1="21" y1="3" x2="21" y2="7"></line>
          <line x1="19" y1="5" x2="23" y2="5"></line>
        </svg>
      </button>

      {open && searching && (
        <div className="ms-panel">
          {sections}
          {busy ? (
            <div className="ms-note" role="status">{i18n.t('masterSearch:searching')}</div>
          ) : (
            sections.length === 0 && <div className="ms-note" role="status">{i18n.t('common:noResultsFound')}</div>
          )}
        </div>
      )}

      {open && !searching && history.length > 0 && (
        <div className="title-bar-search-history">
          {history.map((item) => (
            <div key={item} className="title-bar-search-history-item" onMouseDown={(e) => { e.preventDefault(); change(item); }}>
              <svg className="title-bar-search-history-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <span className="title-bar-search-history-text">{item}</span>
              <button
                className="title-bar-search-history-remove"
                onMouseDown={(e) => {
                  e.stopPropagation();
                  removeFromHistory(item);
                }}
                title={i18n.t('common:remove')}
              >
                ✕
              </button>
            </div>
          ))}
          <div className="title-bar-search-history-clear-all" onMouseDown={clearHistory}>
            Clear search history
          </div>
        </div>
      )}
    </div>
  );
}

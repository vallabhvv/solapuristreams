// Movies, Series, their details, Search and My list (Android VodScreens, DetailsScreens, SearchScreen, MyListScreen).
import { ArrowLeft, Bell, Download, Heart, Info, Mic, Play, RefreshCw, RotateCcw, Search as SearchIcon, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { download as save } from '../downloads';
import { downloadSeries, remindLater } from '../shared';
import { FEW, findTitles } from '../titleSearch';
import { canListen, listen } from '../voice';
import { Artwork } from '../tv/components/Artwork';
import { fetchMovieDetails, fetchSeriesDetails } from '../tv/services/clients';
import { saveable } from '../tv/services/streamAddress';
import type { Channel, Episode, Movie, MovieDetails, Series, SeriesDetails, VodPlaybackRequest, WatchProgress } from '../tv/types';
import { ALL, FAVOURITES, RECENT, useLibrary } from './library';
import { ChannelRow, ChannelSheet, GroupList } from './Live';
import { usePlayer } from './Player';
import { Empty, IconButton, plural, Poster, PosterGrid, Sheet, TopBar, useBack, useWide, type PosterItem, type SheetItem } from './ui';

export type Title = { kind: 'movie'; item: Movie } | { kind: 'series'; item: Series };

const rating = (r?: string): string | undefined => {
  const n = Number(r);
  return n > 0 ? n.toFixed(1) : undefined;
};
const share = (w?: WatchProgress): number | undefined => (w && w.durationMs > 0 ? Math.min(1, w.positionMs / w.durationMs) : undefined);
const finished = (w?: WatchProgress): boolean => (share(w) ?? 0) > 0.92;

const movieRequest = (m: Movie): VodPlaybackRequest => ({
  kind: 'movie', id: m.id, playlistId: m.playlistId, title: m.name, streamUrl: m.streamUrl, headers: m.headers, manifest: m.manifest, drm: m.drm,
});

function useDownload(): (url: string, title: string, episode?: boolean) => void {
  const { notify } = useLibrary();
  return (url, title, episode) => notify(save(url, title, episode ? 'episode' : 'movie'));
}

/** Started movies and shows, newest first. */
export function useContinue(): Array<Title & { progress: WatchProgress }> {
  const { progress, movies, series } = useLibrary();
  return useMemo(() => {
    const started = [...progress.values()].filter((w) => w.positionMs > 10_000 && !finished(w)).sort((a, b) => b.updatedAt - a.updatedAt);
    if (!started.length) return [];
    const wanted = new Set(started.map((w) => w.seriesId ?? w.id));
    const byMovie = new Map(movies.filter((m) => wanted.has(m.id)).map((m) => [m.id, m]));
    const bySeries = new Map(series.filter((s) => wanted.has(s.id)).map((s) => [s.id, s]));
    const seen = new Set<string>();
    const out: Array<Title & { progress: WatchProgress }> = [];
    for (const w of started) {
      const id = w.seriesId ?? w.id;
      if (seen.has(id)) continue;
      seen.add(id);
      const movie = byMovie.get(id);
      const show = bySeries.get(id);
      if (movie) out.push({ kind: 'movie', item: movie, progress: w });
      else if (show) out.push({ kind: 'series', item: show, progress: w });
    }
    return out;
  }, [movies, progress, series]);
}

export function TitleSheet({ title, onOpen, onClose }: { title: Title; onOpen: (t: Title) => void; onClose: () => void }) {
  const download = useDownload();
  const { favouriteSet, toggleFavourite, progress, forgetProgress, playlist, notify } = useLibrary();
  const { playVod } = usePlayer();
  const [remind, setRemind] = useState(false);
  const { id, name } = title.item;
  if (remind) {
    return (
      <Sheet
        title="Remind me to watch"
        subtitle={name}
        items={remindLater(title.kind, title.item).map((r) => ({ label: r.label, icon: Bell, onClick: () => notify(r.set()) }))}
        onClose={onClose}
      />
    );
  }
  const started = [...progress.values()].filter((w) => w.id === id || w.seriesId === id).map((w) => w.id);
  const items: SheetItem[] = [{ label: title.kind === 'movie' ? 'Movie details' : 'Show details', icon: Info, onClick: () => onOpen(title) }];
  if (title.kind === 'movie') items.unshift({ label: started.length ? 'Resume' : 'Play', icon: Play, onClick: () => playVod(movieRequest(title.item)) });
  items.push({ label: favouriteSet.has(id) ? 'Remove from My list' : 'Add to My list', icon: Heart, onClick: () => toggleFavourite(id) });
  items.push({ label: 'Set reminder', icon: Bell, keepOpen: true, onClick: () => setRemind(true) });
  if (title.kind === 'series' || saveable(title.item)) items.push(title.kind === 'movie' ? { label: 'Download', icon: Download, onClick: () => download(title.item.streamUrl, name) } : { label: 'Download all episodes', icon: Download, onClick: () => title.kind === 'series' && playlist && void downloadSeries(playlist, title.item, notify) });
  if (started.length) items.push({ label: 'Remove from Continue watching', icon: Trash2, onClick: () => forgetProgress(started) });
  return <Sheet title={name} subtitle={title.kind === 'movie' ? 'Movie' : 'Show'} items={items} onClose={onClose} />;
}

function useTitlePoster() {
  const { progress } = useLibrary();
  return (t: Title): PosterItem => ({
    id: t.item.id,
    name: t.item.name,
    image: t.kind === 'movie' ? t.item.poster : t.item.cover,
    badge: rating(t.item.rating),
    meta: t.kind === 'series' ? t.item.genre : undefined,
    watched: t.kind === 'movie' && !finished(progress.get(t.item.id)) ? share(progress.get(t.item.id)) : undefined,
  });
}

export function VodScreen({ kind, onHome, onOpen }: { kind: Title['kind']; onHome: () => void; onOpen: (t: Title) => void }) {
  const lib = useLibrary();
  const wide = useWide();
  const [group, setGroup] = useState(ALL);
  const [gridOpen, setGridOpen] = useState(false);
  const [menu, setMenu] = useState<Title | null>(null);
  const toPoster = useTitlePoster();
  const continued = useContinue();
  const groups = useMemo(() => lib.vodGroups(kind), [kind, lib]);
  useBack(gridOpen && !wide, () => setGridOpen(false));

  const titles = useMemo((): Title[] => {
    if (group === RECENT) return continued.filter((t) => t.kind === kind);
    const all: Title[] = kind === 'movie' ? lib.movies.map((item) => ({ kind: 'movie', item })) : lib.series.map((item) => ({ kind: 'series', item }));
    if (group === ALL) return all;
    return all.filter((t) => (group === FAVOURITES ? lib.favouriteSet.has(t.item.id) : t.item.groupId === group));
  }, [continued, group, kind, lib.favouriteSet, lib.movies, lib.series]);

  const featured = useMemo((): Title[] => {
    if (kind === 'movie') return [...lib.movies].sort((a, b) => (b.added ?? 0) - (a.added ?? 0)).filter((m) => m.poster).slice(0, 8).map((item) => ({ kind: 'movie', item }));
    return [...lib.series].sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0)).filter((s) => s.cover).slice(0, 8).map((item) => ({ kind: 'series', item }));
  }, [kind, lib.movies, lib.series]);

  const name = groups.find((g) => g.id === group)?.name ?? 'All';
  const what = kind === 'movie' ? 'movies' : 'series';
  const grid =
    titles.length === 0 ? (
      <Empty title={lib.vodLoading ? 'Loading…' : group === RECENT ? 'Nothing started yet' : `No ${what} here`} body={group === FAVOURITES ? 'Long-press a poster and choose Add to My list.' : undefined} />
    ) : (
      <PosterGrid
        key={group}
        items={titles}
        toPoster={toPoster}
        favourites={lib.favouriteSet}
        onTap={onOpen}
        onHold={setMenu}
        header={group === ALL && !wide && featured.length > 0 ? <Featured label={kind === 'movie' ? 'Recently added' : 'Top rated'} titles={featured} onOpen={onOpen} /> : undefined}
      />
    );

  return (
    <div className="m-page">
      <TopBar title={kind === 'movie' ? 'Movies' : 'Series'} subtitle={lib.playlist?.name} home onBack={onHome}>
        <IconButton icon={RefreshCw} label="Update playlist" onClick={() => lib.playlist && void lib.refreshPlaylist(lib.playlist)} />
      </TopBar>
      {wide ? (
        <div className="m-split">
          <GroupList groups={groups} selected={group} onPick={setGroup} />
          {grid}
        </div>
      ) : gridOpen ? (
        <>
          <button type="button" className="m-back-row" onClick={() => setGridOpen(false)}>
            <ArrowLeft size={20} /> {name}
          </button>
          {grid}
        </>
      ) : (
        <GroupList groups={groups} selected={group} onPick={(id) => (setGroup(id), setGridOpen(true))} />
      )}
      {menu && <TitleSheet title={menu} onOpen={onOpen} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Featured({ label, titles, onOpen }: { label: string; titles: Title[]; onOpen: (t: Title) => void }) {
  return (
    <section className="m-featured">
      <h2>{label}</h2>
      <div className="m-featured__row">
        {titles.map((t) => {
          const image = t.kind === 'movie' ? t.item.poster : t.item.cover;
          return (
            <button key={t.item.id} type="button" onClick={() => onOpen(t)}>
              <span className="m-featured__blur" style={{ backgroundImage: image ? `url("${image}")` : undefined }} />
              <span className="m-featured__text">
                <b>{t.item.name}</b>
                {rating(t.item.rating) && <small>★ {rating(t.item.rating)}</small>}
                <em>View details</em>
              </span>
              <span className="m-featured__poster"><Artwork url={image} title={t.item.name} /></span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

// ---- Details ---------------------------------------------------------------------------------------------------------

function DetailsPage({ title, name, backdrop, poster, chips, genre, onBack, children }: {
  title: Title;
  name: string;
  backdrop?: string;
  poster?: string;
  chips: Array<string | undefined>;
  genre?: string;
  onBack: () => void;
  children: ReactNode;
}) {
  const { favouriteSet, toggleFavourite } = useLibrary();
  const fav = favouriteSet.has(title.item.id);
  return (
    <div className="m-page m-details">
      <div className="m-details__bar">
        <IconButton icon={ArrowLeft} label="Back" onClick={onBack} />
        <IconButton icon={Heart} label={fav ? 'Remove from My list' : 'Add to My list'} active={fav} onClick={() => toggleFavourite(title.item.id)} />
      </div>
      <div className="m-scroll">
        <div className="m-details__backdrop"><Artwork url={backdrop ?? poster} fallbackUrl={poster} title={name} backdrop /></div>
        <div className="m-details__head">
          <span className="m-details__poster"><Artwork url={poster} title={name} /></span>
          <div>
            <h1>{name}</h1>
            <div className="m-chips">{chips.filter(Boolean).map((c) => <span key={c} className="m-meta">{c}</span>)}</div>
            {genre && <p className="m-dim">{genre}</p>}
          </div>
        </div>
        <div className="m-details__body">{children}</div>
      </div>
    </div>
  );
}

function About({ text }: { text?: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <button type="button" className={`m-about${open ? ' is-open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
      <span>{text}</span>
      {text.length > 180 && <b>{open ? 'Show less' : 'Show more'}</b>}
    </button>
  );
}

const Credit = ({ label, text }: { label: string; text?: string }) => (text ? <p className="m-credit"><small>{label}</small>{text}</p> : null);

export function MovieScreen({ movie, onBack }: { movie: Movie; onBack: () => void }) {
  const download = useDownload();
  const { playlist, progress } = useLibrary();
  const { playVod } = usePlayer();
  const [d, setD] = useState<MovieDetails>({ movie });
  useEffect(() => {
    if (playlist) fetchMovieDetails(playlist, movie).then(setD, () => {});
  }, [movie, playlist]);
  const seen = progress.get(movie.id);
  const resume = seen && seen.positionMs > 10_000 && !finished(seen);
  const minutes = d.durationSecs ? Math.round(d.durationSecs / 60) : 0;
  return (
    <DetailsPage
      title={{ kind: 'movie', item: movie }}
      name={movie.name}
      backdrop={d.backdrop}
      poster={d.movie.poster}
      chips={[(d.releaseDate ?? movie.year)?.slice(0, 4), minutes ? (minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`) : undefined, rating(movie.rating) && `★ ${rating(movie.rating)}`]}
      genre={d.genre}
      onBack={onBack}
    >
      <button type="button" className="m-primary" onClick={() => playVod(movieRequest(movie))}>
        <Play size={18} fill="currentColor" /> {resume ? `Resume · ${Math.max(1, Math.round((seen.durationMs - seen.positionMs) / 60_000))} min left` : 'Play'}
      </button>
      {resume && (
        <button type="button" className="m-secondary" onClick={() => playVod({ ...movieRequest(movie), startPositionMs: 0 })}>
          <RotateCcw size={18} /> Play from the start
        </button>
      )}
      {saveable(movie) && (
        <button type="button" className="m-secondary" onClick={() => download(movie.streamUrl, movie.name)}>
          <Download size={18} /> Download
        </button>
      )}
      <About text={d.plot} />
      <Credit label="Director" text={d.director} />
      <Credit label="Cast" text={d.cast} />
    </DetailsPage>
  );
}

export function SeriesScreen({ series, onBack }: { series: Series; onBack: () => void }) {
  const download = useDownload();
  const { playlist, progress } = useLibrary();
  const { playEpisode } = usePlayer();
  const [d, setD] = useState<SeriesDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!playlist) return;
    setError(null);
    fetchSeriesDetails(playlist, series).then(setD, (e: unknown) => setError(e instanceof Error ? e.message : 'The episodes could not be loaded.'));
  }, [playlist, series, tries]);

  const episodes = d?.episodes ?? [];
  const last = episodes.filter((e) => progress.has(e.id)).sort((a, b) => progress.get(b.id)!.updatedAt - progress.get(a.id)!.updatedAt)[0];
  const upNext: Episode | undefined = last && finished(progress.get(last.id)) ? (episodes[episodes.indexOf(last) + 1] ?? last) : (last ?? episodes[0]);
  const season = picked ?? upNext?.season ?? d?.seasons[0];
  return (
    <DetailsPage
      title={{ kind: 'series', item: series }}
      name={series.name}
      backdrop={d?.backdrop}
      poster={d?.series.cover ?? series.cover}
      chips={[series.releaseDate?.slice(0, 4), rating(series.rating) && `★ ${rating(series.rating)}`, d?.seasons.length ? plural(d.seasons.length, 'season') : undefined]}
      genre={d?.genre ?? series.genre}
      onBack={onBack}
    >
      {upNext && (
        <button type="button" className="m-primary" onClick={() => playEpisode(series, upNext, episodes)}>
          <Play size={18} fill="currentColor" /> {last ? 'Continue' : 'Play'} S{upNext.season} · E{upNext.number}
        </button>
      )}
      <About text={d?.plot ?? series.plot} />
      {!d && !error && <div className="spinner m-spinner" />}
      {error && <Empty title={error}><button type="button" className="m-secondary" onClick={() => setTries(tries + 1)}>Retry</button></Empty>}
      {d && episodes.length === 0 && <Empty title="No episodes found" body="Try again later or update the playlist." />}
      {(d?.seasons.length ?? 0) > 1 && (
        <div className="m-chiprow">
          {d!.seasons.map((s) => (
            <button key={s} type="button" className={`m-chip${s === season ? ' is-on' : ''}`} onClick={() => setPicked(s)}>Season {s}</button>
          ))}
        </div>
      )}
      <div className="m-episodes">
        {episodes.filter((e) => e.season === season).map((e) => (
          <div key={e.id} className={`m-episode${e.id === upNext?.id ? ' is-on' : ''}`}>
            <button type="button" className="m-episode__open" onClick={() => playEpisode(series, e, episodes)}>
              <span className="m-episode__picture">
                <Artwork url={e.image} fallbackUrl={series.cover} title={e.title} />
                <Play size={20} fill="currentColor" />
                {share(progress.get(e.id)) !== undefined && <span className="m-progress"><i style={{ width: `${share(progress.get(e.id))! * 100}%` }} /></span>}
              </span>
              <span>
                <b>{e.number}. {e.title}</b>
                {e.durationSecs ? <small>{Math.round(e.durationSecs / 60)} min</small> : null}
                {e.plot && <small className="m-episode__plot">{e.plot}</small>}
              </span>
            </button>
            {saveable(e) && <IconButton icon={Download} label={`Download episode ${e.number}`} onClick={() => download(e.streamUrl, `${series.name} S${e.season} E${e.number}`, true)} />}
          </div>
        ))}
      </div>
    </DetailsPage>
  );
}

// ---- Search and My list ----------------------------------------------------------------------------------------------

function Results({ channels, movies, series, onOpen }: { channels: Channel[]; movies: Movie[]; series: Series[]; onOpen: (t: Title) => void }) {
  const { favouriteSet } = useLibrary();
  const { watch } = usePlayer();
  const toPoster = useTitlePoster();
  const [title, setTitle] = useState<Title | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  const row = (label: string, list: Title[]) =>
    list.length > 0 && (
      <section>
        <h2 className="m-section">{label}</h2>
        <div className="m-posters">
          {list.map((t) => <Poster key={t.item.id} item={toPoster(t)} favourite={favouriteSet.has(t.item.id)} onTap={() => onOpen(t)} onHold={() => setTitle(t)} />)}
        </div>
      </section>
    );
  return (
    <div className="m-scroll" onTouchMove={() => (document.activeElement as HTMLElement | null)?.matches?.('input') && (document.activeElement as HTMLElement).blur()}>
      {channels.length > 0 && (
        <section>
          <h2 className="m-section">Channels</h2>
          {channels.map((c) => <ChannelRow key={c.id} channel={c} onTap={() => watch(c, channels, true)} onHold={() => setChannel(c)} />)}
        </section>
      )}
      {row('Movies', movies.map((item) => ({ kind: 'movie', item })))}
      {row('Series', series.map((item) => ({ kind: 'series', item })))}
      {title && <TitleSheet title={title} onOpen={onOpen} onClose={() => setTitle(null)} />}
      {channel && <ChannelSheet channel={channel} order={channels} onClose={() => setChannel(null)} />}
    </div>
  );
}

const MAX_RESULTS = 40;
/** The TV layout keeps its searches here too. */
const SEARCHES = 'solapuri_tv_search_history';
function loadSearches(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SEARCHES) ?? '[]') as string[];
  } catch {
    return [];
  }
}
function keepSearch(text: string): string[] {
  const next = [text, ...loadSearches().filter((s) => s.toLowerCase() !== text.toLowerCase() && !text.toLowerCase().startsWith(s.toLowerCase()))].slice(0, 12);
  localStorage.setItem(SEARCHES, JSON.stringify(next));
  return next;
}

export function SearchScreen({ onHome, onOpen }: { onHome: () => void; onOpen: (t: Title) => void }) {
  const lib = useLibrary();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [close, setClose] = useState(false);
  const [hearing, setHearing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // The keyboard opens by itself, and goes away while the results are looked through. Not again when Back returns here.
  useEffect(() => input.current?.focus(), []);
  const [history, setHistory] = useState(loadSearches);
  useEffect(() => {
    setQuery(text.trim().toLowerCase());
    // The closest titles need longer: they follow when the typing rests.
    setClose(false);
    const id = window.setTimeout(() => setClose(true), 180);
    // What was searched and left standing is remembered.
    const keep = window.setTimeout(() => text.trim().length > 2 && lib.settings.searchShowHistory && setHistory(keepSearch(text.trim())), 2500);
    return () => (window.clearTimeout(id), window.clearTimeout(keep));
  }, [text, lib.settings.searchShowHistory]);
  const speak = () => {
    setHearing(true);
    listen().then((said) => said && setText(said), (err: unknown) => lib.notify(err instanceof Error ? err.message : 'Nothing was heard')).finally(() => setHearing(false));
  };
  const found = useMemo(() => {
    if (query.length < 2) return { channels: [], movies: [], series: [] };
    const pick = <T extends { name: string }>(list: T[], near: boolean): T[] => findTitles(list, query, MAX_RESULTS, near);
    const exact = { channels: pick(lib.channels, false), movies: pick(lib.movies, false), series: pick(lib.series, false) };
    // Misspelt: only when there is little as typed, over all three lists.
    const few = close && exact.channels.length + exact.movies.length + exact.series.length < FEW;
    const out = few ? { channels: pick(lib.channels, true), movies: pick(lib.movies, true), series: pick(lib.series, true) } : exact;
    if (lib.settings.searchFavoritesFirst) out.channels.sort((a, b) => Number(lib.favouriteSet.has(b.id)) - Number(lib.favouriteSet.has(a.id)));
    return out;
  }, [close, lib.channels, lib.favouriteSet, lib.movies, lib.series, lib.settings.searchFavoritesFirst, query]);
  const none = found.channels.length + found.movies.length + found.series.length === 0;
  const clear = () => (localStorage.removeItem(SEARCHES), setHistory([]));
  return (
    <div className="m-page">
      <TopBar title="Search" subtitle={lib.playlist?.name} home onBack={onHome} />
      <label className="m-search">
        <SearchIcon size={20} />
        <input ref={input} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={hearing ? 'Listening…' : 'Channels, movies, series'} aria-label="Search" enterKeyHint="search" />
        {canListen() && <IconButton icon={Mic} label="Search by voice" active={hearing} onClick={speak} />}
      </label>
      {query.length < 2 ? (lib.settings.searchShowHistory && history.length > 0 ? (
        <div className="m-scroll">
          <div className="m-single__head"><h2 className="m-section">Recent searches</h2><button type="button" className="m-text-btn" onClick={clear}>Clear</button></div>
          <div className="m-chiprow m-chiprow--wrap">
            {history.map((h) => <button key={h} type="button" className="m-chip" onClick={() => setText(h)}>{h}</button>)}
          </div>
        </div>
      ) : <Empty title="Search your playlist" body="Type at least 2 letters." />) : none && !close ? null : none ? <Empty title={`Nothing found for "${text.trim()}"`} body="Try another word or check the spelling." /> : <Results {...found} onOpen={onOpen} />}
    </div>
  );
}

export function MyListScreen({ onBack, onOpen }: { onBack: () => void; onOpen: (t: Title) => void }) {
  const { channels, movies, series, favouriteSet, vodLoading } = useLibrary();
  const mine = useMemo(() => {
    const own = <T extends { id: string }>(list: T[]) => list.filter((x) => favouriteSet.has(x.id));
    return { channels: own(channels), movies: own(movies), series: own(series) };
  }, [channels, favouriteSet, movies, series]);
  const none = mine.channels.length + mine.movies.length + mine.series.length === 0;
  return (
    <div className="m-page">
      <TopBar title="My list" onBack={onBack} />
      {none ? !vodLoading && <Empty title="Your list is empty" body="Long-press a channel, movie or show and choose Add to My list." /> : <Results {...mine} onOpen={onOpen} />}
    </div>
  );
}

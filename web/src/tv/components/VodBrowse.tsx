import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Play, Trash2 } from 'lucide-react';
import { fetchMovieDetails } from '../services/clients';
import { createHeldOkState, heldOkHandlers, type HeldOkState } from '../services/heldOk';
import { byPointer } from '../services/pointer';
import { useRows } from '../services/rows';
import { moveSpatialFocus } from '../services/spatialNav';
import { mapRemoteKey } from '../services/webos';
import type { Movie, MovieDetails, Playlist, Series, VodGroup, WatchProgress } from '../types';
import { Artwork } from './Artwork';
import { MarqueeText } from './MarqueeText';
import { vodExtras } from './TvExtras';
import { TvGroups, type TvGroupsHandle } from './TvGroups';
import { TvOptionsMenu } from './TvOptionsMenu';

export type VodItem =
  | { kind: 'movie'; item: Movie }
  | { kind: 'series'; item: Series };

interface HeroInfo {
  title: string;
  meta: string | null;
  cast?: string;
  director?: string;
  plot?: string;
  backdrop?: string;
}

interface Props {
  mode: 'movie' | 'series';
  playlist: Playlist | null;
  /** The films are still being read. */
  loading: boolean;
  groups: VodGroup[];
  movies: Movie[];
  series: Series[];
  favourites: string[];
  progressMap: Map<string, WatchProgress>;
  onOpenMovie: (movie: Movie) => void;
  onOpenSeries: (series: Series) => void;
  onToggleFavourite?: (itemId: string) => void;
  /** Long press › Remove from Continue watching (a show forgets all its episodes). */
  onRemoveContinue?: (kind: 'movie' | 'series', itemId: string) => void;
  onReturnToRail: () => void;
  playlists: Playlist[];
  onUsePlaylist: (id: string) => void;
}

/** The least width of a poster with the gap beside it; its picture is 1.5 times as high as wide (index.css). */
const POSTER_COL = 106;
const POSTER_GAP = 10;
/** The name under a poster and the gap to the next row. */
const POSTER_TEXT = 33;
/** Past this it counts as seen. */
const FINISHED = 0.92;

function formatMovieDuration(secs?: number): string | null {
  if (!secs || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

interface PosterProps {
  entry: VodItem;
  index: number;
  columns: number;
  rowHeight: number;
  fav: boolean;
  active: boolean;
  held: HeldOkState;
  act: React.MutableRefObject<{ focus: (index: number, entry: VodItem) => void; open: (entry: VodItem) => void; options: (entry: VodItem) => void }>;
}
const Poster = memo(function Poster({ entry, index, columns, rowHeight, fav, active, held, act }: PosterProps) {
  const title = entry.item.name;
  const image = entry.kind === 'movie' ? entry.item.poster : entry.item.cover;
  const { rating } = entry.item;
  const keys = heldOkHandlers(held, () => act.current.open(entry), () => act.current.options(entry), (e) => {
    // The Menu key opens the poster's options, like a held OK.
    if (mapRemoteKey(e.nativeEvent) !== 'MENU') return;
    e.preventDefault();
    e.stopPropagation();
    act.current.options(entry);
  });
  const width = 100 / columns;
  return (
    <button
      type="button"
      data-index={index}
      onFocus={() => act.current.focus(index, entry)}
      {...keys}
      className="tv-focusable tv-poster-focus"
      style={{ position: 'absolute', top: Math.floor(index / columns) * rowHeight, left: `${(index % columns) * width}%`, width: `calc(${width}% - ${POSTER_GAP}px)`, background: 'transparent', border: 'none', borderRadius: 8, display: 'flex', flexDirection: 'column', textAlign: 'left', padding: 0 }}
    >
      <div className="tv-poster-box" style={{ position: 'relative', height: 140, borderRadius: 5, overflow: 'hidden', background: 'var(--raised)' }}>
        <Artwork url={image} title={title} />
        {rating && <div style={{ position: 'absolute', left: 4, bottom: 4, background: 'var(--primary)', color: 'var(--on-primary)', borderRadius: 3, padding: '0 4px', fontSize: 12, fontWeight: 700 }}>{rating}</div>}
        {fav && <div style={{ position: 'absolute', top: 6, right: 6, background: 'rgba(0,0,0,0.78)', color: 'var(--accent-text)', borderRadius: 999, padding: '1px 6px', fontSize: 11, fontWeight: 700 }}>♥</div>}
      </div>
      <MarqueeText text={title} active={active} style={{ marginTop: 4, fontSize: 12, lineHeight: '17px', fontWeight: 500, color: 'var(--text)', padding: '0 2px' }} />
    </button>
  );
});

/**
 * Matches Android TV TvVodBrowse:
 * - Left 224px groups list; Right/OK opens posters and collapses groups (Back restores groups).
 * - Top 36% seamless Hero details (right 62% fading backdrop, left title/meta/cast/director/plot).
 * - Group header + index/total counter + responsive poster grid.
 */
export function VodBrowse({
  mode,
  playlist,
  loading,
  groups,
  movies,
  series,
  favourites,
  progressMap,
  onOpenMovie,
  onOpenSeries,
  onToggleFavourite,
  onRemoveContinue,
  onReturnToRail,
  playlists,
  onUsePlaylist,
}: Props) {
  const [selectedGroupId, setSelectedGroupId] = useState('__all__');
  const [entered, setEntered] = useState(false);
  const [{ columns, rowHeight }, setGrid] = useState({ columns: 6, rowHeight: 190 });
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [focusedItem, setFocusedItem] = useState<VodItem | null>(null);
  const [heroInfo, setHeroInfo] = useState<HeroInfo | null>(null);
  const [menuEntry, setMenuEntry] = useState<VodItem | null>(null);
  const heldOkRef = useRef(createHeldOkState());
  const [gridHasFocus, setGridHasFocus] = useState(false);

  const heroTimerRef = useRef<number | null>(null);
  const groupsRef = useRef<TvGroupsHandle>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const movieCacheRef = useRef<Map<string, MovieDetails>>(new Map());

  const rawItems: VodItem[] = useMemo(
    () =>
      mode === 'movie'
        ? movies.map((m) => ({ kind: 'movie' as const, item: m }))
        : series.map((s) => ({ kind: 'series' as const, item: s })),
    [mode, movies, series],
  );

  const favSet = useMemo(() => new Set(favourites), [favourites]);

  /** Started and not finished, the newest first. */
  const continued = useMemo(() => {
    const ids = [...progressMap.values()]
      .filter((w) => w.positionMs > 10_000 && w.positionMs < w.durationMs * FINISHED && w.kind === (mode === 'movie' ? 'movie' : 'episode'))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((w) => w.seriesId ?? w.id);
    return [...new Set(ids)];
  }, [mode, progressMap]);

  const categoryRows = useMemo(() => {
    const relevant = groups.filter((g) => g.kind === mode);
    return [{ id: '__all__', name: 'All' }, { id: '__fav__', name: 'Favourites' }, { id: '__continue__', name: 'Continue watching' }, ...relevant.map((g) => ({ id: g.id, name: g.name }))];
  }, [groups, mode]);

  const filteredItems = useMemo(() => {
    if (selectedGroupId === '__all__') return rawItems;
    if (selectedGroupId === '__fav__') return rawItems.filter((e) => favSet.has(e.item.id));
    if (selectedGroupId === '__continue__') {
      const wanted = new Set(continued);
      const byId = new Map(rawItems.filter((e) => wanted.has(e.item.id)).map((e) => [e.item.id, e]));
      return continued.map((id) => byId.get(id)).filter((e): e is VodItem => Boolean(e));
    }
    return rawItems.filter((e) => e.item.groupId === selectedGroupId);
  }, [favSet, continued, rawItems, selectedGroupId]);
  const rows = useRows(Math.ceil(filteredItems.length / columns), rowHeight);
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      if (!width) return;
      const n = Math.max(3, Math.floor((width + POSTER_GAP) / POSTER_COL));
      const high = Math.ceil((width / n - POSTER_GAP) * 1.5) + POSTER_TEXT;
      setGrid((g) => (g.columns === n && g.rowHeight === high ? g : { columns: n, rowHeight: high }));
    };
    measure();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => (ro?.disconnect(), window.removeEventListener('resize', measure));
  }, [entered, filteredItems.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setSelectedGroupId('__all__');
    setEntered(false);
  }, [mode]);

  useEffect(() => {
    rows.show(0);
    setFocusedIndex(0);
    const first = filteredItems[0] ?? null;
    setFocusedItem(first);
  }, [mode, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus transition between Groups panel and Poster grid (just like TvVodBrowse.kt).
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (entered) {
        if (!gridRef.current?.contains(document.activeElement)) {
          gridRef.current?.querySelector<HTMLElement>('[data-index="0"]')?.focus();
        }
      } else if (!byPointer()) groupsRef.current?.focus();
    }, 70);
    return () => window.clearTimeout(t);
  }, [entered]); // eslint-disable-line react-hooks/exhaustive-deps

  // Debounced Hero spotlight + movie backdrop/plot enrichment (150ms settle delay).
  useEffect(() => {
    if (heroTimerRef.current !== null) window.clearTimeout(heroTimerRef.current);
    const current = focusedItem;
    if (!current) {
      setHeroInfo(null);
      return;
    }

    if (current.kind === 'series') {
      const s = current.item;
      heroTimerRef.current = window.setTimeout(() => {
        setHeroInfo({
          title: s.name,
          meta: [s.releaseDate?.slice(0, 4), s.rating ? `★ ${s.rating}` : null, s.genre].filter(Boolean).join('  ·  ') || null,
          plot: s.plot,
          backdrop: s.cover,
        });
      }, 150);
    } else {
      const m = current.item;
      const cached = movieCacheRef.current.get(m.id);
      if (cached) {
        setHeroInfo({
          title: m.name,
          meta: [cached.releaseDate?.slice(0, 4), formatMovieDuration(cached.durationSecs), m.rating ? `★ ${m.rating}` : null, cached.genre]
            .filter(Boolean)
            .join('  ·  ') || null,
          cast: cached.cast,
          director: cached.director,
          plot: cached.plot,
          backdrop: cached.backdrop ?? m.poster,
        });
        return;
      }

      heroTimerRef.current = window.setTimeout(() => {
        setHeroInfo({
          title: m.name,
          meta: [m.year, m.rating ? `★ ${m.rating}` : null].filter(Boolean).join('  ·  ') || null,
          backdrop: m.poster,
        });
        if (playlist && playlist.kind === 'xtream') {
          void fetchMovieDetails(playlist, m)
            .then((d) => {
              movieCacheRef.current.set(m.id, d);
              setHeroInfo((cur) =>
                cur && cur.title === m.name
                  ? {
                      title: m.name,
                      meta:
                        [d.releaseDate?.slice(0, 4), formatMovieDuration(d.durationSecs), m.rating ? `★ ${m.rating}` : null, d.genre]
                          .filter(Boolean)
                          .join('  ·  ') || null,
                      cast: d.cast,
                      director: d.director,
                      plot: d.plot,
                      backdrop: d.backdrop ?? m.poster,
                    }
                  : cur,
              );
            })
            .catch(() => {});
        }
      }, 160);
    }

    return () => {
      if (heroTimerRef.current !== null) window.clearTimeout(heroTimerRef.current);
    };
  }, [focusedItem, playlist]);

  // The same functions for every poster, so that a step of the highlight draws two of them again and not all.
  const act = useRef({ focus: (_: number, __: VodItem) => {}, open: (_: VodItem) => {}, options: (_: VodItem) => {} });
  act.current = {
    focus: (index, entry) => {
      setFocusedIndex(index);
      setFocusedItem(entry);
      if (!entered && !byPointer()) setEntered(true);
    },
    open: (entry) => (entry.kind === 'movie' ? onOpenMovie(entry.item) : onOpenSeries(entry.item)),
    options: setMenuEntry,
  };
  const activeGroupName = categoryRows.find((r) => r.id === selectedGroupId)?.name ?? 'All';

  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden' }}>
      {/* The groups: gone while the posters are browsed with the keys, Back brings them again */}
      {!entered && (
        <TvGroups
          ref={groupsRef}
          playlists={playlists}
          playlist={playlist}
          groups={categoryRows}
          selected={selectedGroupId}
          onSettle={setSelectedGroupId}
          onOpen={(id) => {
            setSelectedGroupId(id);
            // With the pointer the groups stay: it can go back to them.
            if (!byPointer()) setEntered(true);
          }}
          onUsePlaylist={onUsePlaylist}
          onLeft={onReturnToRail}
        />
      )}

      {/* Main Column: Seamless Top 36% Hero Details + Bottom Poster Grid */}
      <div
        onKeyDown={(e) => {
          if (!entered) return;
          if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8 || e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setEntered(false);
            return;
          }
          if (e.keyCode === 37) {
            e.preventDefault();
            e.stopPropagation();
            const movedLeft =
              gridRef.current && gridRef.current.contains(document.activeElement)
                ? moveSpatialFocus('LEFT', gridRef.current)
                : false;
            if (!movedLeft) {
              setEntered(false);
            }
          }
        }}
        style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        {/* Top 36%: Full-bleed Android TV VodDetails spotlight */}
        <div style={{ position: 'relative', height: '36%', flexShrink: 0, width: '100%', overflow: 'hidden' }}>
          {heroInfo?.backdrop && (
            <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: '62%' }}>
              <Artwork url={heroInfo.backdrop} title={heroInfo.title} backdrop />
              <div
                style={{
                  position: 'absolute',
                  top: 0, right: 0, bottom: 0, left: 0,
                  background: 'linear-gradient(90deg, var(--bg) 0%, rgba(18,17,21,0.18) 45%, transparent 100%)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  top: 0, right: 0, bottom: 0, left: 0,
                  background: 'linear-gradient(180deg, transparent 55%, var(--bg) 100%)',
                }}
              />
            </div>
          )}

          {heroInfo && (
            <div
              style={{
                position: 'relative',
                zIndex: 2,
                width: '50%',
                padding: '22px 0 0 18px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <h1
                style={{
                  fontSize: 26,
                  fontWeight: 600,
                  lineHeight: 1.18,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {heroInfo.title}
              </h1>
              {heroInfo.meta && <div style={{ fontSize: 13, color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{heroInfo.meta}</div>}
              {heroInfo.cast && <div style={{ fontSize: 12, color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Cast  {heroInfo.cast}</div>}
              {heroInfo.director && <div style={{ fontSize: 12, color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>Director  {heroInfo.director}</div>}
              {heroInfo.plot && (
                <p
                  style={{
                    fontSize: 13,
                    color: 'var(--text2)',
                    lineHeight: 1.38,
                    display: '-webkit-box',
                    WebkitLineClamp: 3,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                    marginTop: 2,
                  }}
                >
                  {heroInfo.plot}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Group Label & Position Counter */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 24px 6px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 15, lineHeight: '20px', fontWeight: 600 }}>
              {activeGroupName}
            </span>
          </div>
          {filteredItems.length > 0 && (
            <span style={{ fontSize: 13, color: 'var(--text3)' }}>
              {focusedIndex + 1} / {filteredItems.length}
            </span>
          )}
        </div>

        {/* Poster grid: only the rows in view exist */}
        <div ref={rows.list} className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '4px 24px 24px 16px' }}>
          {filteredItems.length === 0 ? (
            <div style={{ fontSize: 14, color: 'var(--text3)', padding: '8px 0' }}>
              {loading ? 'Loading…' : rawItems.length === 0
                ? `No ${mode === 'movie' ? 'movies' : 'shows'} found in this playlist.`
                : selectedGroupId === '__continue__' ? 'Nothing started yet.' : 'Nothing in this group.'}
            </div>
          ) : (
            <div
              ref={gridRef}
              onFocus={() => setGridHasFocus(true)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGridHasFocus(false);
              }}
              style={{ position: 'relative', height: Math.ceil(filteredItems.length / columns) * rowHeight }}
            >
              {filteredItems.slice(rows.from * columns, rows.to * columns).map((entry, i) => {
                const index = rows.from * columns + i;
                return (
                  <Poster
                    key={entry.item.id}
                    entry={entry}
                    index={index}
                    columns={columns}
                    rowHeight={rowHeight}
                    fav={favSet.has(entry.item.id)}
                    active={gridHasFocus && focusedIndex === index}
                    held={heldOkRef.current}
                    act={act}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {menuEntry && (
        <TvOptionsMenu
          title={menuEntry.item.name}
          subtitle={menuEntry.kind === 'movie' ? 'Movie' : 'Show'}
          items={[
            {
              id: 'open',
              label: 'Open details',
              icon: Play,
              onClick: () => {
                if (menuEntry.kind === 'movie') onOpenMovie(menuEntry.item);
                else onOpenSeries(menuEntry.item);
              },
            },
            ...(onToggleFavourite
              ? [
                  {
                    id: 'fav',
                    label: favSet.has(menuEntry.item.id) ? 'Remove from favourites' : 'Add to favourites',
                    icon: Heart,
                    onClick: () => onToggleFavourite(menuEntry.item.id),
                  },
                ]
              : []),
            ...vodExtras(menuEntry.kind, menuEntry.item),
            ...(selectedGroupId === '__continue__' && onRemoveContinue
              ? [
                  {
                    id: 'continue',
                    label: 'Remove from Continue watching',
                    icon: Trash2,
                    onClick: () => onRemoveContinue(menuEntry.kind, menuEntry.item.id),
                  },
                ]
              : []),
          ]}
          onDismiss={() => {
            setMenuEntry(null);
            // The highlight returns to the poster (or the nearest one when it left the group).
            window.setTimeout(() => {
              const tile = (n: number) => gridRef.current?.querySelector<HTMLElement>(`[data-index="${n}"]`);
              (tile(Math.min(focusedIndex, filteredItems.length - 1)) ?? tile(0))?.focus();
            }, 60);
          }}
        />
      )}
    </div>
  );
}

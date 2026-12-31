import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Play, Trash2 } from 'lucide-react';
import { fetchMovieDetails } from '../services/clients';
import { createHeldOkState, heldOkHandlers, type HeldOkState } from '../services/heldOk';
import { continueWatching } from '../services/progress';
import { mapRemoteKey } from '../services/webos';
import type { Movie, MovieDetails, Playlist, Series, VodGroup, WatchProgress } from '../types';
import { Artwork } from './Artwork';
import { GroupList } from './DrawnList';
import { MarqueeText } from './MarqueeText';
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
}

const PAGE_STEP = 70;
const NONE: VodItem[] = [];

function formatMovieDuration(secs?: number): string | null {
  if (!secs || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

interface PosterProps {
  entry: VodItem;
  index: number;
  favourite: boolean;
  highlighted: boolean;
  held: HeldOkState;
  onHighlight: (index: number, byPointer: boolean) => void;
  onOpen: (index: number) => void;
  onOptions: (index: number) => void;
}

/** One poster. Moving the highlight redraws two of these, not the whole grid. */
const PosterCell = memo(function PosterCell({ entry, index, favourite, highlighted, held, onHighlight, onOpen, onOptions }: PosterProps) {
  const pointerRef = useRef(false);
  const { name: title, rating } = entry.item;
  const keys = heldOkHandlers(
    held,
    () => onOpen(index),
    () => onOptions(index),
    (e) => {
      // The Menu key opens the poster's options, like a held OK.
      if (mapRemoteKey(e.nativeEvent) === 'MENU') {
        e.preventDefault();
        e.stopPropagation();
        onOptions(index);
      }
    },
  );
  return (
    <button
      type="button"
      onPointerDown={() => {
        pointerRef.current = true;
        window.setTimeout(() => {
          pointerRef.current = false;
        }, 300);
      }}
      onFocus={() => onHighlight(index, pointerRef.current)}
      {...keys}
      className="tv-focusable tv-poster-focus tv-poster-cell"
      style={{
        background: 'transparent',
        border: 'none',
        borderRadius: 8,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        textAlign: 'left',
        padding: 0,
      }}
    >
      <div
        className="tv-poster-box"
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '2 / 3',
          borderRadius: 8,
          overflow: 'hidden',
          background: 'var(--raised)',
          transition: 'transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 140ms ease',
        }}
      >
        <Artwork url={entry.kind === 'movie' ? entry.item.poster : entry.item.cover} title={title} />
        {rating && (
          <div
            style={{
              position: 'absolute',
              left: 6,
              bottom: 6,
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              borderRadius: 5,
              padding: '2px 6px',
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            {rating}
          </div>
        )}
        {favourite && (
          <div
            style={{
              position: 'absolute',
              top: 6,
              right: 6,
              background: 'rgba(0,0,0,0.78)',
              color: 'var(--accent-text)',
              borderRadius: 999,
              padding: '1px 6px',
              fontSize: 11,
              fontWeight: 700,
            }}
          >
            ♥
          </div>
        )}
      </div>
      <MarqueeText
        text={title}
        active={highlighted}
        style={{ fontSize: 12, fontWeight: 500, color: 'var(--text)', padding: '0 2px' }}
      />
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
}: Props) {
  const [selectedGroupId, setSelectedGroupId] = useState('__all__');
  const [entered, setEntered] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [focusedItem, setFocusedItem] = useState<VodItem | null>(null);
  const [heroInfo, setHeroInfo] = useState<HeroInfo | null>(null);
  const [menuEntry, setMenuEntry] = useState<VodItem | null>(null);
  const heldOkRef = useRef(createHeldOkState());
  const [gridHasFocus, setGridHasFocus] = useState(false);

  const heroTimerRef = useRef<number | null>(null);
  const groupsRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const groupsPillRef = useRef<HTMLButtonElement | null>(null);
  const movieCacheRef = useRef<Map<string, MovieDetails>>(new Map());

  const rawItems: VodItem[] = useMemo(
    () =>
      mode === 'movie'
        ? movies.map((m) => ({ kind: 'movie' as const, item: m }))
        : series.map((s) => ({ kind: 'series' as const, item: s })),
    [mode, movies, series],
  );

  const favSet = useMemo(() => new Set(favourites), [favourites]);

  // Started and not finished, newest first.
  const progressIds = useMemo(() => continueWatching(progressMap.values(), mode), [mode, progressMap]);

  const byGroup = useMemo(() => {
    const map = new Map<string, VodItem[]>();
    for (const entry of rawItems) {
      const list = map.get(entry.item.groupId);
      if (list) list.push(entry);
      else map.set(entry.item.groupId, [entry]);
    }
    return map;
  }, [rawItems]);
  const favItems = useMemo(() => rawItems.filter((e) => favSet.has(e.item.id)), [favSet, rawItems]);
  const continueItems = useMemo(() => {
    const place = new Map(progressIds.map((id, i) => [id, i]));
    return rawItems.filter((e) => place.has(e.item.id)).sort((a, b) => place.get(a.item.id)! - place.get(b.item.id)!);
  }, [progressIds, rawItems]);

  const categoryRows = useMemo(
    () => [
      { id: '__all__', name: 'All', count: rawItems.length },
      { id: '__fav__', name: 'Favourites', count: favItems.length },
      { id: '__continue__', name: 'Continue watching', count: continueItems.length },
      ...groups.filter((g) => g.kind === mode).map((g) => ({ id: g.id, name: g.name, count: byGroup.get(g.id)?.length ?? 0 })),
    ],
    [byGroup, continueItems.length, favItems.length, groups, mode, rawItems.length],
  );

  const filteredItems =
    selectedGroupId === '__all__' ? rawItems : selectedGroupId === '__fav__' ? favItems : selectedGroupId === '__continue__' ? continueItems : (byGroup.get(selectedGroupId) ?? NONE);

  useEffect(() => {
    setSelectedGroupId('__all__');
    setEntered(false);
  }, [mode]);

  useEffect(() => {
    setVisibleCount(PAGE_STEP);
    setFocusedIndex(0);
    const first = filteredItems[0] ?? null;
    setFocusedItem(first);
  }, [mode, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  const posterAt = (i: number) => gridRef.current?.children[i] as HTMLElement | undefined;

  // Focus transition between Groups panel and Poster grid (just like TvVodBrowse.kt).
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (entered) {
        if (!gridRef.current?.contains(document.activeElement)) {
          (posterAt(0) ?? groupsPillRef.current)?.focus();
        }
      } else {
        groupsRef.current?.focus();
      }
    }, 70);
    return () => window.clearTimeout(t);
  }, [entered]); // eslint-disable-line react-hooks/exhaustive-deps

  // Nothing (left) in the group, for example after the last started film was finished: back to the groups.
  useEffect(() => {
    if (entered && filteredItems.length === 0) setEntered(false);
  }, [entered, filteredItems.length]);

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

  // Stable for the posters; they always see the list of now.
  const nowRef = useRef({ items: filteredItems, entered, visibleCount });
  nowRef.current = { items: filteredItems, entered, visibleCount };
  const highlight = useCallback((i: number, byPointer: boolean) => {
    const { items, entered: inside, visibleCount: shown } = nowRef.current;
    setFocusedIndex(i);
    setFocusedItem(items[i] ?? null);
    if (!inside && !byPointer) setEntered(true);
    if (i >= shown - 14 && shown < items.length) setVisibleCount(Math.min(items.length, shown + PAGE_STEP));
  }, []);
  const openRef = useRef({ onOpenMovie, onOpenSeries });
  openRef.current = { onOpenMovie, onOpenSeries };
  const openAt = useCallback((i: number) => {
    const entry = nowRef.current.items[i];
    if (!entry) return;
    setEntered(true);
    if (entry.kind === 'movie') openRef.current.onOpenMovie(entry.item);
    else openRef.current.onOpenSeries(entry.item);
  }, []);
  const optionsAt = useCallback((i: number) => setMenuEntry(nowRef.current.items[i] ?? null), []);

  const shownItems = useMemo(() => filteredItems.slice(0, visibleCount), [filteredItems, visibleCount]);
  const activeGroupName = categoryRows.find((r) => r.id === selectedGroupId)?.name ?? 'All';

  return (
    <div style={{ display: 'flex', width: '100%', height: '100%', minHeight: 0, overflow: 'hidden' }}>
      {/* Collapsing Groups List (visible when !entered, collapses cleanly when browsing posters) */}
      {!entered && (
        <div
          style={{
            width: 224,
            minWidth: 224,
            height: '100%',
            padding: '18px 8px',
            borderRight: '1px solid var(--divider)',
            display: 'flex',
            flexDirection: 'column',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              fontSize: 13,
              fontWeight: 700,
              color: 'var(--text)',
              padding: '0 10px 10px',
            }}
          >
            {mode === 'movie' ? 'Movies' : 'Shows'}
          </div>
          <GroupList
            groups={categoryRows}
            selectedId={selectedGroupId}
            listRef={groupsRef}
            onSettle={setSelectedGroupId}
            onEnter={(id) => {
              setSelectedGroupId(id);
              setEntered(true);
            }}
            onLeft={onReturnToRail}
          />
        </div>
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
          const dir = e.keyCode;
          if (dir < 37 || dir > 40) return;
          // By place in the grid: looking at every poster's position took longer the more of them were loaded.
          const grid = gridRef.current;
          const inGrid = grid?.contains(document.activeElement) ?? false;
          if (!inGrid) {
            if (dir === 37) setEntered(false);
            else if (dir === 40) (posterAt(focusedIndex) ?? posterAt(0))?.focus();
            else return;
          } else if (grid) {
            const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
            const col = focusedIndex % cols;
            if (dir === 37 && col === 0) setEntered(false);
            else if (dir === 38 && focusedIndex < cols) groupsPillRef.current?.focus();
            else {
              const to = dir === 37 ? focusedIndex - 1 : dir === 38 ? focusedIndex - cols : dir === 39 ? (col === cols - 1 ? focusedIndex : focusedIndex + 1) : Math.min(focusedIndex + cols, grid.children.length - 1);
              const next = posterAt(to);
              next?.focus({ preventScroll: true });
              next?.scrollIntoView({ block: 'nearest' });
            }
          }
          e.preventDefault();
          e.stopPropagation();
        }}
        style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        {/* Top 36%: Full-bleed Android TV VodDetails spotlight */}
        <div style={{ position: 'relative', height: '36%', minHeight: 200, width: '100%', overflow: 'hidden' }}>
          {heroInfo?.backdrop && (
            <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: '62%' }}>
              <Artwork url={heroInfo.backdrop} title={heroInfo.title} backdrop />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  background: 'linear-gradient(90deg, var(--bg) 0%, rgba(18,17,21,0.18) 45%, transparent 100%)',
                }}
              />
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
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
                width: '52%',
                padding: '22px 18px 8px 20px',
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
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 24px 6px 18px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {entered && (
              <button
                ref={groupsPillRef}
                type="button"
                onClick={() => setEntered(false)}
                className="tv-focusable tv-pill-focus"
                style={{
                  background: 'var(--raised)',
                  border: '1px solid var(--divider)',
                  borderRadius: 999,
                  padding: '4px 12px',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                Groups
              </button>
            )}
            <span style={{ fontSize: 14, fontWeight: 600 }}>
              {activeGroupName}
            </span>
          </div>
          {filteredItems.length > 0 && (
            <span style={{ fontSize: 13, color: 'var(--text3)' }}>
              {focusedIndex + 1} / {filteredItems.length}
            </span>
          )}
        </div>

        {/* Poster Grid */}
        <div
          className="no-scrollbar"
          onScroll={(e) => {
            // Magic Remote wheel: more posters load as the grid nears its end (as they do for the highlight).
            const el = e.currentTarget;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 400 && visibleCount < filteredItems.length) {
              setVisibleCount((v) => Math.min(filteredItems.length, v + PAGE_STEP));
            }
          }}
          style={{ flex: 1, overflowY: 'auto', padding: '6px 24px 24px 18px' }}
        >
          {filteredItems.length === 0 ? (
            <div style={{ fontSize: 14, color: 'var(--text3)', padding: '8px 0' }}>
              {rawItems.length === 0
                ? `No ${mode === 'movie' ? 'movies' : 'shows'} found in this playlist.`
                : 'Nothing in this group.'}
            </div>
          ) : (
            <>
              <div
                ref={gridRef}
                onFocus={() => setGridHasFocus(true)}
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGridHasFocus(false);
                }}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(126px, 1fr))',
                  gap: 14,
                  alignContent: 'start',
                }}
              >
                {shownItems.map((entry, idx) => (
                  <PosterCell
                    key={entry.item.id}
                    entry={entry}
                    index={idx}
                    favourite={favSet.has(entry.item.id)}
                    highlighted={focusedIndex === idx && gridHasFocus}
                    held={heldOkRef.current}
                    onHighlight={highlight}
                    onOpen={openAt}
                    onOptions={optionsAt}
                  />
                ))}
              </div>

              {visibleCount < filteredItems.length && (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 18 }}>
                  <button
                    type="button"
                    onClick={() => setVisibleCount((v) => Math.min(filteredItems.length, v + PAGE_STEP))}
                    className="tv-focusable tv-pill-focus"
                    style={{
                      background: 'var(--raised)',
                      border: '1px solid var(--divider)',
                      borderRadius: 999,
                      padding: '9px 22px',
                      fontSize: 14,
                      fontWeight: 600,
                    }}
                  >
                    Load more ({filteredItems.length - visibleCount} remaining)
                  </button>
                </div>
              )}
            </>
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
              const tiles = gridRef.current?.querySelectorAll<HTMLElement>('.tv-poster-focus');
              if (!tiles || tiles.length === 0) return;
              (tiles[Math.min(focusedIndex, tiles.length - 1)] ?? tiles[0]).focus();
            }, 60);
          }}
        />
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Play, Trash2 } from 'lucide-react';
import { fetchMovieDetails } from '../services/clients';
import { createHeldOkState, heldOkHandlers } from '../services/heldOk';
import { moveFocusInList, moveSpatialFocus } from '../services/spatialNav';
import { mapRemoteKey } from '../services/webos';
import type { Movie, MovieDetails, Playlist, Series, VodGroup, WatchProgress } from '../types';
import { Artwork } from './Artwork';
import { MarqueeText } from './MarqueeText';
import { vodExtras } from './TvExtras';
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

function formatMovieDuration(secs?: number): string | null {
  if (!secs || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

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
  const groupTimerRef = useRef<number | null>(null);
  const groupRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const gridRef = useRef<HTMLDivElement | null>(null);
  const firstPosterRef = useRef<HTMLButtonElement | null>(null);
  const groupsPillRef = useRef<HTMLButtonElement | null>(null);
  const movieCacheRef = useRef<Map<string, MovieDetails>>(new Map());
  const pointerDownInGridRef = useRef(false);

  const rawItems: VodItem[] = useMemo(
    () =>
      mode === 'movie'
        ? movies.map((m) => ({ kind: 'movie' as const, item: m }))
        : series.map((s) => ({ kind: 'series' as const, item: s })),
    [mode, movies, series],
  );

  const favSet = useMemo(() => new Set(favourites), [favourites]);

  const progressIds = useMemo(() => {
    const ids = new Set<string>();
    for (const w of progressMap.values()) {
      if (w.positionMs > 10_000) {
        if (mode === 'movie' && w.kind === 'movie') ids.add(w.id);
        if (mode === 'series' && w.kind === 'episode' && w.seriesId) ids.add(w.seriesId);
      }
    }
    return ids;
  }, [mode, progressMap]);

  const categoryRows = useMemo(() => {
    const relevant = groups.filter((g) => g.kind === mode);
    const counts = new Map<string, number>();
    for (const entry of rawItems) {
      counts.set(entry.item.groupId, (counts.get(entry.item.groupId) ?? 0) + 1);
    }
    return [
      { id: '__all__', name: 'All', count: rawItems.length },
      { id: '__fav__', name: 'Favourites', count: rawItems.filter((e) => favSet.has(e.item.id)).length },
      { id: '__continue__', name: 'Continue watching', count: rawItems.filter((e) => progressIds.has(e.item.id)).length },
      ...relevant.map((g) => ({ id: g.id, name: g.name, count: counts.get(g.id) ?? 0 })),
    ];
  }, [favSet, groups, mode, progressIds, rawItems]);

  const filteredItems = useMemo(() => {
    if (selectedGroupId === '__all__') return rawItems;
    if (selectedGroupId === '__fav__') return rawItems.filter((e) => favSet.has(e.item.id));
    if (selectedGroupId === '__continue__') return rawItems.filter((e) => progressIds.has(e.item.id));
    return rawItems.filter((e) => e.item.groupId === selectedGroupId);
  }, [favSet, progressIds, rawItems, selectedGroupId]);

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

  // Focus transition between Groups panel and Poster grid (just like TvVodBrowse.kt).
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (entered) {
        if (!gridRef.current?.contains(document.activeElement)) {
          (firstPosterRef.current ?? groupsPillRef.current)?.focus();
        }
      } else {
        const grp = groupRefs.current.get(selectedGroupId);
        grp?.focus();
      }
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
          <div
            className="no-scrollbar"
            onKeyDown={(e) => {
              if (e.keyCode === 40 || e.keyCode === 38) {
                e.preventDefault();
                e.stopPropagation();
                moveFocusInList(e.currentTarget, e.keyCode === 40 ? 'DOWN' : 'UP');
              }
            }}
            style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3, padding: 2 }}
          >
            {categoryRows.map((g) => {
              const inUse = g.id === selectedGroupId;
              return (
                <button
                  key={g.id}
                  ref={(el) => {
                    if (el) groupRefs.current.set(g.id, el);
                    else groupRefs.current.delete(g.id);
                  }}
                  type="button"
                  onFocus={() => {
                    if (groupTimerRef.current !== null) window.clearTimeout(groupTimerRef.current);
                    groupTimerRef.current = window.setTimeout(() => {
                      if (g.id !== selectedGroupId) setSelectedGroupId(g.id);
                    }, 150);
                  }}
                  onClick={() => {
                    if (groupTimerRef.current !== null) window.clearTimeout(groupTimerRef.current);
                    setSelectedGroupId(g.id);
                    setEntered(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.keyCode === 39) {
                      e.preventDefault();
                      e.stopPropagation();
                      setSelectedGroupId(g.id);
                      setEntered(true);
                    } else if (e.keyCode === 37) {
                      e.preventDefault();
                      e.stopPropagation();
                      onReturnToRail();
                    }
                  }}
                  className="tv-focusable tv-row-focus"
                  style={{
                    width: '100%',
                    height: 36,
                    padding: '0 12px',
                    borderRadius: 8,
                    border: 'none',
                    background: inUse ? 'var(--selected-bg)' : 'transparent',
                    color: inUse ? 'var(--accent-text)' : 'var(--text2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    fontSize: 14,
                    fontWeight: inUse ? 600 : 500,
                    textAlign: 'left',
                    flexShrink: 0,
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
                  <span className="tv-row-dim" style={{ fontSize: 11, color: 'var(--text3)' }}>{g.count}</span>
                </button>
              );
            })}
          </div>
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
        <div style={{ position: 'relative', height: '36%', minHeight: 200, width: '100%', overflow: 'hidden' }}>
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
                {shownItems.map((entry, idx) => {
                  const id = entry.item.id;
                  const title = entry.item.name;
                  const image = entry.kind === 'movie' ? entry.item.poster : entry.item.cover;
                  const rating = entry.item.rating;
                  const fav = favSet.has(id);
                  const held = heldOkHandlers(
                    heldOkRef.current,
                    () => {
                      pointerDownInGridRef.current = false;
                      if (!entered) setEntered(true);
                      if (entry.kind === 'movie') onOpenMovie(entry.item);
                      else onOpenSeries(entry.item);
                    },
                    () => setMenuEntry(entry),
                    (e) => {
                      // The Menu key opens the poster's options, like a held OK.
                      if (mapRemoteKey(e.nativeEvent) === 'MENU') {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenuEntry(entry);
                      }
                    },
                  );

                  return (
                    <button
                      key={id}
                      ref={idx === 0 ? firstPosterRef : undefined}
                      type="button"
                      onPointerDown={() => {
                        pointerDownInGridRef.current = true;
                        window.setTimeout(() => {
                          pointerDownInGridRef.current = false;
                        }, 300);
                      }}
                      onFocus={() => {
                        setFocusedIndex(idx);
                        setFocusedItem(entry);
                        if (!entered && !pointerDownInGridRef.current) setEntered(true);
                        if (idx >= shownItems.length - 14 && visibleCount < filteredItems.length) {
                          setVisibleCount((v) => Math.min(filteredItems.length, v + PAGE_STEP));
                        }
                      }}
                      {...held}
                      className="tv-focusable tv-poster-focus"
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
                        <Artwork url={image} title={title} />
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
                        {fav && (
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
                        active={focusedIndex === idx && focusedItem?.item.id === id && gridHasFocus}
                        style={{ fontSize: 12, fontWeight: 500, color: 'var(--text)', padding: '0 2px' }}
                      />
                    </button>
                  );
                })}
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

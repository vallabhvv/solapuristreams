import { useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Play } from 'lucide-react';
import { createHeldOkState } from '../services/heldOk';
import { TitleIndex } from '../services/search';
import { isImeCancelKey, isImeDoneKey } from '../services/tizen';
import type { Channel, Movie, Series } from '../types';
import { ChannelTile, PosterTile } from './MediaTiles';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

type MenuTarget =
  | { kind: 'channel'; item: Channel }
  | { kind: 'movie'; item: Movie }
  | { kind: 'series'; item: Series };

const HISTORY_KEY = 'solapuri_tv_search_history';

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveSearchHistory(list: string[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

/** The titles of a list in memory, ready a moment after Search opens. */
function useTitles(list: Array<{ name: string }>): TitleIndex | null {
  const [made, setMade] = useState<{ list: unknown; index: TitleIndex } | null>(null);
  useEffect(() => {
    let open = true;
    void TitleIndex.build(list).then((index) => open && setMade({ list, index }));
    return () => {
      open = false;
    };
  }, [list]);
  return made?.list === list ? made.index : null;
}

/** With fewer titles than this that contain the text, the closest ones are shown as well. */
const FEW = 6;
const MAX_POSTERS = 28;
const MAX_CHANNELS = 36;

interface Props {
  query: string;
  channels: Channel[];
  movies: Movie[];
  series: Series[];
  favourites: string[];
  showHistory: boolean;
  favoritesFirst: boolean;
  onQueryChange: (q: string) => void;
  onPlayChannel: (ch: Channel) => void;
  onOpenMovie: (mv: Movie) => void;
  onOpenSeries: (sr: Series) => void;
  onToggleFavourite: (itemId: string) => void;
}

/**
 * Exact Android TV Search screen (TvSearchAndSettings.kt):
 * 60%-wide search input at top, recent search history grid when <2 chars,
 * and horizontal result rows (Movies -> Shows -> Channels) cleanly ordered.
 */
export function TvSearchScreen({
  query,
  channels,
  movies,
  series,
  favourites,
  showHistory,
  favoritesFirst,
  onQueryChange,
  onPlayChannel,
  onOpenMovie,
  onOpenSeries,
  onToggleFavourite,
}: Props) {
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const firstResultRef = useRef<HTMLButtonElement | null>(null);
  const heldRef = useRef(createHeldOkState());
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const favSet = useMemo(() => new Set(favourites), [favourites]);

  const openMenu = (target: MenuTarget) => {
    lastFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMenu(target);
  };

  const menuItems = (target: MenuTarget): TvMenuItem[] => {
    const fav = favSet.has(target.item.id);
    return [
      target.kind === 'channel'
        ? { id: 'watch', label: 'Watch', icon: Play, onClick: () => onPlayChannel(target.item) }
        : {
            id: 'open',
            label: 'Open details',
            icon: Play,
            onClick: () => (target.kind === 'movie' ? onOpenMovie(target.item) : onOpenSeries(target.item)),
          },
      {
        id: 'fav',
        label:
          target.kind === 'channel'
            ? fav
              ? 'Remove from My list'
              : 'Add to My list'
            : fav
              ? 'Remove from favourites'
              : 'Add to favourites',
        icon: Heart,
        onClick: () => onToggleFavourite(target.item.id),
      },
    ];
  };

  useEffect(() => {
    const t = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 140);
    return () => window.clearTimeout(t);
  }, []);

  const recordSearch = (term = query) => {
    const clean = term.trim();
    if (!showHistory || clean.length < 2) return;
    setHistory((prev) => {
      const next = [clean, ...prev.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 12);
      saveSearchHistory(next);
      return next;
    });
  };

  const trimmed = query.trim();
  const q = trimmed.length >= 2 ? trimmed.toLowerCase() : '';

  const movieTitles = useTitles(movies);
  const seriesTitles = useTitles(series);
  const channelTitles = useTitles(channels);
  const ready = movieTitles !== null && seriesTitles !== null && channelTitles !== null;

  const exact = useMemo(() => {
    if (!q || !movieTitles || !seriesTitles || !channelTitles) return { movies: [], series: [], channels: [] };
    const chs = channelTitles.containing(q, favoritesFirst ? 1000 : MAX_CHANNELS);
    // A number finds the channel with that number first.
    const byNumber = /^\d+$/.test(q) ? channels.findIndex((c) => c.number === Number(q)) : -1;
    if (byNumber >= 0) chs.unshift(byNumber);
    if (favoritesFirst) chs.sort((a, b) => Number(favSet.has(channels[b].id)) - Number(favSet.has(channels[a].id)));
    return { movies: movieTitles.containing(q, MAX_POSTERS), series: seriesTitles.containing(q, MAX_POSTERS), channels: [...new Set(chs)].slice(0, MAX_CHANNELS) };
  }, [channelTitles, channels, favSet, favoritesFirst, movieTitles, q, seriesTitles]);

  // Misspelt titles: looked for once the typing rests, and only for lists with few exact ones.
  const [near, setNear] = useState<{ q: string; movies: number[]; series: number[]; channels: number[] } | null>(null);
  useEffect(() => {
    if (q.length < 3 || !movieTitles || !seriesTitles || !channelTitles) return;
    const t = window.setTimeout(() => {
      const more = (index: TitleIndex, found: number[]) => (found.length < FEW ? index.close(q, 20) : []);
      setNear({ q, movies: more(movieTitles, exact.movies), series: more(seriesTitles, exact.series), channels: more(channelTitles, exact.channels) });
    }, 150);
    return () => window.clearTimeout(t);
  }, [channelTitles, exact, movieTitles, q, seriesTitles]);

  const pick = <T,>(list: T[], found: number[], close?: number[]) => [...new Set([...found, ...(close ?? [])])].map((i) => list[i]).filter(Boolean);
  const nearNow = near?.q === q ? near : null;
  const matchedMovies = pick(movies, exact.movies, nearNow?.movies);
  const matchedSeries = pick(series, exact.series, nearNow?.series);
  const matchedChannels = pick(channels, exact.channels, nearNow?.channels);

  const totalMatches = matchedMovies.length + matchedSeries.length + matchedChannels.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%', padding: '22px 28px 28px' }}>
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || isImeDoneKey(e)) {
            e.preventDefault();
            recordSearch();
            inputRef.current?.blur();
            window.setTimeout(() => firstResultRef.current?.focus(), 40);
          } else if (isImeCancelKey(e)) {
            e.preventDefault();
            inputRef.current?.blur();
          }
        }}
        placeholder="Search movies, shows and channels"
        className="tv-focusable"
        style={{
          width: '60%',
          maxWidth: 640,
          minWidth: 300,
          background: 'var(--surface)',
          border: '1px solid var(--divider)',
          borderRadius: 10,
          padding: '12px 16px',
          fontSize: 16,
          color: 'var(--text)',
        }}
      />

      <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: 3 }}>
        {trimmed.length < 2 ? (
          history.length === 0 || !showHistory ? (
            <div style={{ paddingTop: 18 }}>
              <div style={{ fontSize: 17, fontWeight: 600 }}>Search your playlist</div>
              <div style={{ fontSize: 14, color: 'var(--text2)', marginTop: 4 }}>
                Select the box above and type at least 2 letters.
              </div>
            </div>
          ) : (
            <div style={{ width: '60%', maxWidth: 640, minWidth: 300 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)' }}>Search history</span>
                <button
                  type="button"
                  onClick={() => {
                    setHistory([]);
                    saveSearchHistory([]);
                  }}
                  className="tv-focusable tv-pill-focus"
                  style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--divider)',
                    borderRadius: 999,
                    padding: '4px 14px',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                >
                  Clear
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
                {history.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      onQueryChange(term);
                      window.setTimeout(() => firstResultRef.current?.focus(), 60);
                    }}
                    className="tv-focusable tv-row-focus"
                    style={{
                      padding: '8px 12px',
                      borderRadius: 10,
                      border: 'none',
                      background: 'var(--surface)',
                      fontSize: 14,
                      textAlign: 'left',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {term}
                  </button>
                ))}
              </div>
            </div>
          )
        ) : totalMatches === 0 ? (
          <div style={{ paddingTop: 18, fontSize: 16, color: 'var(--text2)' }}>
            {ready && (nearNow || q.length < 3) ? <>Nothing found for &ldquo;{trimmed}&rdquo;</> : 'Searching…'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {matchedMovies.length > 0 && (
              <section>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>
                  Movies ({matchedMovies.length})
                </div>
                <div className="no-scrollbar" style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '6px 4px' }}>
                  {matchedMovies.map((mv, idx) => (
                    <PosterTile
                      key={mv.id}
                      ref={idx === 0 ? firstResultRef : undefined}
                      title={mv.name}
                      image={mv.poster}
                      rating={mv.rating}
                      heldState={heldRef.current}
                      onOpen={() => {
                        recordSearch();
                        onOpenMovie(mv);
                      }}
                      onOptions={() => openMenu({ kind: 'movie', item: mv })}
                    />
                  ))}
                </div>
              </section>
            )}

            {matchedSeries.length > 0 && (
              <section>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>
                  Shows ({matchedSeries.length})
                </div>
                <div className="no-scrollbar" style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '6px 4px' }}>
                  {matchedSeries.map((sr, idx) => (
                    <PosterTile
                      key={sr.id}
                      ref={matchedMovies.length === 0 && idx === 0 ? firstResultRef : undefined}
                      title={sr.name}
                      image={sr.cover}
                      rating={sr.rating}
                      heldState={heldRef.current}
                      onOpen={() => {
                        recordSearch();
                        onOpenSeries(sr);
                      }}
                      onOptions={() => openMenu({ kind: 'series', item: sr })}
                    />
                  ))}
                </div>
              </section>
            )}

            {matchedChannels.length > 0 && (
              <section>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>
                  Channels ({matchedChannels.length})
                </div>
                <div className="no-scrollbar" style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '6px 4px' }}>
                  {matchedChannels.map((ch, idx) => (
                    <ChannelTile
                      key={ch.id}
                      ref={matchedMovies.length === 0 && matchedSeries.length === 0 && idx === 0 ? firstResultRef : undefined}
                      title={ch.name}
                      logo={ch.logo}
                      heldState={heldRef.current}
                      onOpen={() => {
                        recordSearch();
                        onPlayChannel(ch);
                      }}
                      onOptions={() => openMenu({ kind: 'channel', item: ch })}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {menu && (
        <TvOptionsMenu
          title={menu.item.name}
          subtitle={menu.kind === 'channel' ? `Ch ${menu.item.number}` : menu.kind === 'movie' ? 'Movie' : 'Show'}
          items={menuItems(menu)}
          onDismiss={() => {
            setMenu(null);
            window.setTimeout(() => {
              const back = lastFocusRef.current;
              if (back && back.isConnected) back.focus();
            }, 60);
          }}
        />
      )}
    </div>
  );
}

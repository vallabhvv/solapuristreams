import { useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Play } from 'lucide-react';
import { FEW, findTitles } from '../../titleSearch';
import { createHeldOkState } from '../services/heldOk';
import type { Channel, Movie, NowNextEpg, Series } from '../types';
import { ChannelTile, PosterTile } from './MediaTiles';
import { channelExtras, vodExtras } from './TvExtras';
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
  epgMap: Map<string, NowNextEpg>;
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
  epgMap,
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
      ...(target.kind === 'channel' ? channelExtras(target.item, target.item.epgId ? epgMap.get(target.item.epgId) : undefined) : vodExtras(target.kind, target.item)),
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
  const q = trimmed.toLowerCase();
  // The closest titles need longer: they follow when the typing rests.
  const [close, setClose] = useState(false);
  useEffect(() => {
    setClose(false);
    const t = window.setTimeout(() => setClose(true), 220);
    return () => window.clearTimeout(t);
  }, [q]);

  const { matchedMovies, matchedSeries, matchedChannels } = useMemo(() => {
    if (q.length < 2) return { matchedMovies: [], matchedSeries: [], matchedChannels: [] };
    const all = (near: boolean) => ({ matchedMovies: findTitles(movies, q, 28, near), matchedSeries: findTitles(series, q, 28, near), matchedChannels: findTitles(channels, q, 36, near) });
    const exact = all(false);
    const out = close && exact.matchedMovies.length + exact.matchedSeries.length + exact.matchedChannels.length < FEW ? all(true) : exact;
    const numbered = /^\d+$/.test(q) ? channels.find((c) => String(c.number) === q) : undefined;
    if (numbered && !out.matchedChannels.includes(numbered)) out.matchedChannels.unshift(numbered);
    if (favoritesFirst) out.matchedChannels.sort((a, b) => Number(favSet.has(b.id)) - Number(favSet.has(a.id)));
    return out;
  }, [channels, close, favSet, favoritesFirst, movies, q, series]);

  const totalMatches = matchedMovies.length + matchedSeries.length + matchedChannels.length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%', padding: '22px 28px 28px' }}>
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            recordSearch();
            inputRef.current?.blur();
            window.setTimeout(() => firstResultRef.current?.focus(), 40);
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
          <div style={{ paddingTop: 18, fontSize: 16, color: 'var(--text2)', visibility: close ? 'visible' : 'hidden' }}>
            No results for &ldquo;{trimmed}&rdquo;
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

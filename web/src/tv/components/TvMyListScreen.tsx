import { useEffect, useRef, useState } from 'react';
import { Heart, Play } from 'lucide-react';
import { createHeldOkState } from '../services/heldOk';
import type { Channel, Movie, NowNextEpg, Series } from '../types';
import { ChannelTile, PosterTile } from './MediaTiles';
import { channelExtras, vodExtras } from './TvExtras';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

interface Props {
  channels: Channel[];
  movies: Movie[];
  series: Series[];
  onPlayChannel: (ch: Channel) => void;
  onOpenMovie: (mv: Movie) => void;
  onOpenSeries: (sr: Series) => void;
  onToggleFavourite: (itemId: string) => void;
  epgMap: Map<string, NowNextEpg>;
}

type MenuTarget =
  | { kind: 'channel'; item: Channel }
  | { kind: 'movie'; item: Movie }
  | { kind: 'series'; item: Series };

/**
 * Exact Android TV My list screen (TvMyListScreen.kt):
 * "My list" heading followed by separate horizontal rows for Channels, Movies, and Shows.
 * Held OK (or Menu) on an item opens its options.
 */
export function TvMyListScreen({
  channels,
  movies,
  series,
  onPlayChannel,
  onOpenMovie,
  onOpenSeries,
  onToggleFavourite,
  epgMap,
}: Props) {
  const firstRef = useRef<HTMLButtonElement | null>(null);
  const heldRef = useRef(createHeldOkState());
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const hasAny = channels.length > 0 || movies.length > 0 || series.length > 0;

  useEffect(() => {
    if (!hasAny) return;
    const t = window.setTimeout(() => {
      firstRef.current?.focus();
    }, 120);
    return () => window.clearTimeout(t);
  }, [hasAny]);

  const openMenu = (target: MenuTarget) => {
    lastFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMenu(target);
  };

  const menuItems = (target: MenuTarget): TvMenuItem[] => [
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
      label: target.kind === 'channel' ? 'Remove from My list' : 'Remove from favourites',
      icon: Heart,
      onClick: () => onToggleFavourite(target.item.id),
    },
    ...(target.kind === 'channel' ? channelExtras(target.item, target.item.epgId ? epgMap.get(target.item.epgId) : undefined) : vodExtras(target.kind, target.item)),
  ];

  return (
    <div className="no-scrollbar" style={{ height: '100%', overflowY: 'auto', padding: '22px 28px 32px' }}>
      <h1 style={{ fontSize: 28, fontWeight: 800, marginBottom: 14 }}>My list</h1>

      {!hasAny ? (
        <div
          style={{
            marginTop: 28,
            padding: '28px 24px',
            borderRadius: 14,
            background: 'var(--surface)',
            border: '1px solid var(--divider)',
            maxWidth: 520,
          }}
        >
          <div style={{ fontSize: 17, fontWeight: 600 }}>Your list is empty</div>
          <div style={{ fontSize: 14, color: 'var(--text2)', marginTop: 6 }}>
            Add favourites on any channel, movie, or show and they will appear here.
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {channels.length > 0 && (
            <section>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>Channels</div>
              <div className="no-scrollbar" style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '6px 4px' }}>
                {channels.map((ch, idx) => (
                  <ChannelTile
                    key={ch.id}
                    ref={idx === 0 ? firstRef : undefined}
                    title={ch.name}
                    logo={ch.logo}
                    heldState={heldRef.current}
                    onOpen={() => onPlayChannel(ch)}
                    onOptions={() => openMenu({ kind: 'channel', item: ch })}
                  />
                ))}
              </div>
            </section>
          )}

          {movies.length > 0 && (
            <section>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>Movies</div>
              <div className="no-scrollbar" style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '6px 4px' }}>
                {movies.map((mv, idx) => (
                  <PosterTile
                    key={mv.id}
                    ref={channels.length === 0 && idx === 0 ? firstRef : undefined}
                    title={mv.name}
                    image={mv.poster}
                    rating={mv.rating}
                    heldState={heldRef.current}
                    onOpen={() => onOpenMovie(mv)}
                    onOptions={() => openMenu({ kind: 'movie', item: mv })}
                  />
                ))}
              </div>
            </section>
          )}

          {series.length > 0 && (
            <section>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)', marginBottom: 8 }}>Shows</div>
              <div className="no-scrollbar" style={{ display: 'flex', gap: 12, overflowX: 'auto', padding: '6px 4px' }}>
                {series.map((sr, idx) => (
                  <PosterTile
                    key={sr.id}
                    ref={channels.length === 0 && movies.length === 0 && idx === 0 ? firstRef : undefined}
                    title={sr.name}
                    image={sr.cover}
                    rating={sr.rating}
                    heldState={heldRef.current}
                    onOpen={() => onOpenSeries(sr)}
                    onOptions={() => openMenu({ kind: 'series', item: sr })}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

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
              else firstRef.current?.focus();
            }, 60);
          }}
        />
      )}
    </div>
  );
}

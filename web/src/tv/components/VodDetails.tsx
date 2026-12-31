import { tv } from './TvExtras';
import { canSave, download } from '../../downloads';
import { Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchMovieDetails, fetchSeriesDetails } from '../services/clients';
import type {
  Episode,
  Movie,
  MovieDetails,
  Playlist,
  Series,
  SeriesDetails,
  VodPlaybackRequest,
  WatchProgress,
} from '../types';
import { saveable } from '../services/streamAddress';
import { Artwork } from './Artwork';

function formatDuration(secs?: number): string | null {
  if (!secs || secs <= 0) return null;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** The full name: long names use a smaller size and up to four lines instead of being cut (Android TV). */
function detailTitleStyle(title: string, size: number): React.CSSProperties {
  const long = title.length > 28;
  return {
    fontSize: long ? Math.round(size * 0.78) : size,
    fontWeight: 800,
    lineHeight: 1.12,
    display: '-webkit-box',
    WebkitLineClamp: long ? 4 : 3,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
    overflowWrap: 'anywhere',
  };
}

export function formatTimeMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

interface MovieDetailsProps {
  playlist: Playlist;
  movie: Movie;
  favourite: boolean;
  progress?: WatchProgress;
  onToggleFavourite: () => void;
  onPlay: (req: VodPlaybackRequest) => void;
}

export function MovieDetailsScreen({
  playlist,
  movie,
  favourite,
  progress,
  onToggleFavourite,
  onPlay,
}: MovieDetailsProps) {
  const [details, setDetails] = useState<MovieDetails>({ movie });
  const [loading, setLoading] = useState(true);
  const playBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setDetails({ movie });
    fetchMovieDetails(playlist, movie)
      .then((res) => {
        if (active) setDetails(res);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    setTimeout(() => playBtnRef.current?.focus(), 60);
    return () => {
      active = false;
    };
  }, [movie, playlist]);

  const canResume =
    progress && progress.positionMs > 10_000 && (!progress.durationMs || progress.positionMs < progress.durationMs * 0.92);

  const metaChips = [
    details.releaseDate?.slice(0, 4),
    formatDuration(details.durationSecs),
    details.movie.rating ? `★ ${details.movie.rating}` : null,
  ].filter(Boolean) as string[];

  return (
    <div style={{ position: 'relative', height: '100%', borderRadius: 16, overflow: 'hidden', background: 'var(--bg)' }}>
      {/* Backdrop */}
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.42 }}>
        <Artwork url={details.backdrop ?? details.movie.poster} title={movie.name} backdrop />
        <div
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
            background:
              'linear-gradient(90deg, var(--bg) 0%, rgba(18,17,21,0.90) 42%, rgba(18,17,21,0.52) 100%)',
          }}
        />
      </div>

      <div style={{ position: 'relative', zIndex: 2, padding: '26px 34px', maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'flex', gap: 20, alignItems: 'flex-end' }}>
          <div style={{ width: 132, height: 198, borderRadius: 8, overflow: 'hidden', flexShrink: 0, border: '1px solid rgba(255,255,255,0.16)' }}>
            <Artwork url={details.movie.poster} title={movie.name} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
            <h1 style={detailTitleStyle(movie.name, 32)}>{movie.name}</h1>
            {metaChips.length > 0 && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {metaChips.map((chip) => (
                  <span
                    key={chip}
                    style={{
                      background: 'var(--raised)',
                      border: '1px solid var(--divider)',
                      borderRadius: 7,
                      padding: '4px 10px',
                      fontSize: 13,
                      color: 'var(--text2)',
                    }}
                  >
                    {chip}
                  </span>
                ))}
              </div>
            )}
            {details.genre && <div style={{ fontSize: 14, color: 'var(--accent-text)' }}>{details.genre}</div>}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button
            ref={playBtnRef}
            type="button"
            onClick={() =>
              onPlay({
                kind: 'movie',
                id: movie.id,
                playlistId: playlist.id,
                title: movie.name,
                subtitle: details.genre,
                streamUrl: movie.streamUrl,
                headers: movie.headers,
                manifest: movie.manifest,
                drm: movie.drm,
                startPositionMs: canResume ? progress.positionMs : 0,
              })
            }
            className="tv-focusable tv-pill-focus"
            style={{
              background: 'var(--primary)',
              color: 'var(--on-primary)',
              border: 'none',
              borderRadius: 999,
              padding: '12px 28px',
              fontSize: 16,
              fontWeight: 700,
            }}
          >
            {canResume ? `▶  Resume ${formatTimeMs(progress.positionMs)}` : '▶  Play'}
          </button>

          <button
            type="button"
            onClick={onToggleFavourite}
            className="tv-focusable tv-pill-focus"
            style={{
              background: 'var(--raised)',
              border: '1px solid var(--divider)',
              borderRadius: 999,
              padding: '12px 22px',
              fontSize: 15,
              fontWeight: 600,
            }}
          >
            {favourite ? '♥  Favourite' : '♡  Add to favourites'}
          </button>
          {canSave() && saveable(movie) && (
            <button
              type="button"
              onClick={() => tv.tell(download(movie.streamUrl, movie.name))}
              className="tv-focusable tv-pill-focus"
              style={{ background: 'var(--raised)', border: '1px solid var(--divider)', borderRadius: 999, padding: '12px 22px', fontSize: 15, fontWeight: 600 }}
            >
              <Download size={17} style={{ verticalAlign: -3, marginRight: 8 }} />Download
            </button>
          )}
        </div>

        {loading && !details.plot && <div style={{ fontSize: 14, color: 'var(--text3)' }}>Loading movie details…</div>}
        {details.plot && <p style={{ fontSize: 15, color: 'var(--text2)', lineHeight: 1.5 }}>{details.plot}</p>}
        {details.director && <div style={{ fontSize: 13, color: 'var(--text3)' }}>Director: {details.director}</div>}
        {details.cast && <div style={{ fontSize: 13, color: 'var(--text3)' }}>Cast: {details.cast}</div>}
      </div>
    </div>
  );
}

interface SeriesDetailsProps {
  playlist: Playlist;
  series: Series;
  favourite: boolean;
  progressMap: Map<string, WatchProgress>;
  onToggleFavourite: () => void;
  onPlayEpisode: (ep: Episode, allEpisodes: Episode[], startPositionMs: number) => void;
}

export function SeriesDetailsScreen({
  playlist,
  series,
  favourite,
  progressMap,
  onToggleFavourite,
  onPlayEpisode,
}: SeriesDetailsProps) {
  const [details, setDetails] = useState<SeriesDetails>({
    series,
    plot: series.plot,
    genre: series.genre,
    backdrop: series.cover,
    seasons: [],
    episodes: [],
  });
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const playBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchSeriesDetails(playlist, series)
      .then((res) => {
        if (!active) return;
        setDetails(res);
        if (res.seasons.length > 0) setSelectedSeason(res.seasons[0]);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [playlist, series]);
  // Play can only take the highlight once the episodes are there.
  useEffect(() => {
    const t = window.setTimeout(() => (document.activeElement === document.body || !document.activeElement || loading) && playBtnRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [loading]);

  const episodesInSeason = useMemo(
    () => details.episodes.filter((e) => e.season === selectedSeason),
    [details.episodes, selectedSeason],
  );

  // Pick Next Up episode: most recently watched unfinished episode, else S1E1.
  const nextUp = useMemo(() => {
    let latest: WatchProgress | null = null;
    for (const ep of details.episodes) {
      const wp = progressMap.get(ep.id);
      if (wp && (!latest || wp.updatedAt > latest.updatedAt)) latest = wp;
    }
    if (latest) {
      const ep = details.episodes.find((e) => e.id === latest.id);
      if (ep) {
        const finished = latest.durationMs > 0 && latest.positionMs >= latest.durationMs * 0.92;
        if (!finished) return ep;
        const nextIdx = details.episodes.findIndex((e) => e.id === ep.id) + 1;
        if (nextIdx > 0 && nextIdx < details.episodes.length) return details.episodes[nextIdx];
      }
    }
    return details.episodes[0] ?? null;
  }, [details.episodes, progressMap]);

  const episodeFallback = details.series.cover ?? details.backdrop;

  return (
    <div style={{ position: 'relative', height: '100%', borderRadius: 16, overflow: 'hidden', background: 'var(--bg)' }}>
      {/* Backdrop */}
      <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.42 }}>
        <Artwork url={details.backdrop ?? details.series.cover} title={series.name} backdrop />
        <div
          style={{
            position: 'absolute',
            top: 0, right: 0, bottom: 0, left: 0,
            background:
              'linear-gradient(90deg, var(--bg) 0%, rgba(18,17,21,0.92) 45%, rgba(18,17,21,0.68) 100%)',
          }}
        />
      </div>

      <div
        style={{
          position: 'relative',
          zIndex: 2,
          height: '100%',
          padding: '24px 30px',
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 0.95fr) minmax(0, 1.05fr)',
          gap: 26,
          minHeight: 0,
        }}
      >
        {/* Left: Series Info */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'flex-end' }}>
            <div style={{ width: 120, height: 180, borderRadius: 8, overflow: 'hidden', flexShrink: 0, border: '1px solid rgba(255,255,255,0.16)' }}>
              <Artwork url={details.series.cover} title={series.name} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <h1 style={detailTitleStyle(series.name, 28)}>{series.name}</h1>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {details.series.releaseDate && (
                  <span style={{ background: 'var(--raised)', borderRadius: 6, padding: '3px 9px', fontSize: 12, color: 'var(--text2)' }}>
                    {details.series.releaseDate.slice(0, 4)}
                  </span>
                )}
                {details.series.rating && (
                  <span style={{ background: 'var(--raised)', borderRadius: 6, padding: '3px 9px', fontSize: 12, color: 'var(--text2)' }}>
                    ★ {details.series.rating}
                  </span>
                )}
                {details.seasons.length > 0 && (
                  <span style={{ background: 'var(--raised)', borderRadius: 6, padding: '3px 9px', fontSize: 12, color: 'var(--text2)' }}>
                    {details.seasons.length} {details.seasons.length === 1 ? 'season' : 'seasons'}
                  </span>
                )}
              </div>
              {details.genre && <div style={{ fontSize: 13, color: 'var(--accent-text)' }}>{details.genre}</div>}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {/* There from the start: the page has a highlight while the episodes load. */}
            {!nextUp && loading && <button ref={playBtnRef} type="button" className="tv-focusable tv-pill-focus" style={{ background: 'var(--raised)', color: 'var(--text2)', border: 'none', borderRadius: 999, padding: '11px 22px', fontSize: 15, fontWeight: 700 }}>▶ Play</button>}
            {nextUp && (
              <button
                ref={playBtnRef}
                type="button"
                onClick={() => {
                  const wp = progressMap.get(nextUp.id);
                  const resumeMs =
                    wp && wp.positionMs > 10_000 && (!wp.durationMs || wp.positionMs < wp.durationMs * 0.92)
                      ? wp.positionMs
                      : 0;
                  onPlayEpisode(nextUp, details.episodes, resumeMs);
                }}
                className="tv-focusable tv-pill-focus"
                style={{
                  background: 'var(--primary)',
                  color: 'var(--on-primary)',
                  border: 'none',
                  borderRadius: 999,
                  padding: '11px 22px',
                  fontSize: 15,
                  fontWeight: 700,
                }}
              >
                ▶ Play S{nextUp.season} E{nextUp.number}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleFavourite}
              className="tv-focusable tv-pill-focus"
              style={{
                background: 'var(--raised)',
                border: '1px solid var(--divider)',
                borderRadius: 999,
                padding: '11px 18px',
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              {favourite ? '♥  Favourite' : '♡  Add to favourites'}
            </button>
          </div>

          {details.plot && (
            <p style={{ fontSize: 14, color: 'var(--text2)', lineHeight: 1.5, overflow: 'hidden' }}>
              {details.plot}
            </p>
          )}
          {loading && <div style={{ fontSize: 13, color: 'var(--text3)' }}>Loading episodes…</div>}
        </div>

        {/* Right: Seasons + Episode Rows */}
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, gap: 10 }}>
          {details.seasons.length > 1 && (
            <div className="no-scrollbar" style={{ display: 'flex', gap: 8, overflowX: 'auto', padding: 4 }}>
              {details.seasons.map((season) => {
                const selected = season === selectedSeason;
                return (
                  <button
                    key={season}
                    type="button"
                    onClick={() => setSelectedSeason(season)}
                    className="tv-focusable tv-pill-focus"
                    style={{
                      background: selected ? 'var(--selected-bg)' : 'var(--raised)',
                      border: selected ? '1.5px solid var(--primary)' : '1px solid var(--divider)',
                      color: selected ? 'var(--accent-text)' : 'var(--text2)',
                      borderRadius: 999,
                      padding: '8px 16px',
                      fontSize: 14,
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    Season {season}
                  </button>
                );
              })}
            </div>
          )}

          <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: 4 }}>
            {episodesInSeason.map((ep) => {
              const wp = progressMap.get(ep.id);
              const isNext = ep.id === nextUp?.id;
              const frac = wp && wp.durationMs > 0 ? Math.min(1, wp.positionMs / wp.durationMs) : 0;

              return (
                <div key={ep.id} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => {
                    const resumeMs = wp && wp.positionMs > 10_000 && frac < 0.92 ? wp.positionMs : 0;
                    onPlayEpisode(ep, details.episodes, resumeMs);
                  }}
                  className="tv-focusable"
                  style={{
                    background: isNext ? 'var(--selected-bg)' : 'rgba(26, 25, 30, 0.84)',
                    border: isNext ? '1px solid var(--primary)' : '1px solid var(--divider)',
                    borderRadius: 12,
                    padding: 10,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 14,
                    textAlign: 'left',
                    flex: 1,
                    minWidth: 0,
                  }}
                >
                  <div style={{ position: 'relative', width: 126, height: 71, borderRadius: 8, overflow: 'hidden', flexShrink: 0 }}>
                    <Artwork url={ep.image} fallbackUrl={episodeFallback} title={ep.title} />
                    {frac > 0 && (
                      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, background: 'rgba(0,0,0,0.6)' }}>
                        <div style={{ width: `${Math.round(frac * 100)}%`, height: '100%', background: 'var(--primary)' }} />
                      </div>
                    )}
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: isNext ? 'var(--accent-text)' : 'var(--text3)' }}>
                      EPISODE {ep.number}
                      {isNext ? ' · UP NEXT' : ''}
                    </div>
                    <div
                      style={{
                        fontSize: 15,
                        fontWeight: 600,
                        marginTop: 2,
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {ep.title}
                    </div>
                    {formatDuration(ep.durationSecs) && (
                      <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>
                        {formatDuration(ep.durationSecs)}
                      </div>
                    )}
                  </div>
                </button>
                {canSave() && saveable(ep) && (
                  <button
                    type="button"
                    aria-label={`Download episode ${ep.number}`}
                    className="tv-focusable tv-pill-focus"
                    onClick={() => tv.tell(download(ep.streamUrl, `${series.name} S${ep.season} E${ep.number}`, 'episode'))}
                    style={{ width: 42, height: 42, borderRadius: 999, flexShrink: 0, background: 'var(--raised)', border: '1px solid var(--divider)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Download size={18} />
                  </button>
                )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

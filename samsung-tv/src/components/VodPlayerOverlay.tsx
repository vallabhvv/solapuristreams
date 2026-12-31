import { useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Gauge,
  Heart,
  Moon,
  MoreVertical,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
} from 'lucide-react';
import { isBackKey } from '../services/tizen';
import { useVodClock, type VodClock } from '../services/vodClock';
import type { DisplayMode, VodPlaybackRequest } from '../types';
import { formatTimeMs } from './VodDetails';
import type { PlayerTrackState } from './LiveVideoPlayer';
import type { PlayerChoiceSheet } from './PlayerChoiceCard';
import { PlayerChoiceHost, PlayerOptionsRow } from './PlayerOptionsRow';
import type { PlayerOverlayMode } from './PlayerOverlay';

interface Props {
  vod: VodPlaybackRequest;
  mode: PlayerOverlayMode;
  /** Where the video is; only this overlay redraws with it. */
  clock: VodClock;
  skipSecs: number;
  paused: boolean;
  speed: number;
  displayMode: DisplayMode;
  avPlay?: boolean;
  audioDelayMs: number;
  sleepMinutes: number;
  /** Null: nothing that can be a favourite (a single stream). */
  favourite: boolean | null;
  menuHidden?: string[];
  infoShowClock: boolean;
  infoMedia: boolean;
  resolution: string | null;
  tracks: PlayerTrackState;
  activeChoice: PlayerChoiceSheet | null;
  nextEpisodeLabel: string | null;
  nextBubbleVisible: boolean;
  onModeChange: (next: PlayerOverlayMode) => void;
  onActiveChoiceChange: (next: PlayerChoiceSheet | null) => void;
  onBack: () => void;
  onTogglePause: () => void;
  onSeekBy: (deltaMs: number) => void;
  onSelectVideoLevel: (idx: number) => void;
  onSelectAudioTrack: (idx: number) => void;
  onSelectSubtitleTrack: (idx: number) => void;
  onChangeAudioDelay: (nextMs: number) => void;
  onSelectSpeed: (speed: number) => void;
  onSelectDisplayMode: (mode: DisplayMode) => void;
  onApplyDisplayModeToAll: (mode: DisplayMode) => void;
  onSelectSleepMinutes: (minutes: number) => void;
  onLockControls: () => void;
  onToggleFavourite: () => void;
  onReload: () => void;
  onOpenSettings: () => void;
  onPlayNextEpisode: () => void;
  onDismissNextBubble: () => void;
  onInteraction: () => void;
}

/**
 * Exact Android TV VOD Player UI (PlayerUi.kt VodControls + OptionsBar):
 *  - Center: Rewind skipSecs / Play-Pause (60px circle) / Forward skipSecs
 *  - Bottom: Next episode chip, SeekBar (3px), exact Android TV chips (Speed, Sleep timer, Favourite)
 *  - Options (Hold OK / Down / More): PlayerOptionsRow + PlayerChoiceCard
 */
export function VodPlayerOverlay({
  vod,
  mode,
  clock,
  skipSecs,
  paused,
  speed,
  displayMode,
  avPlay,
  audioDelayMs,
  sleepMinutes,
  favourite,
  menuHidden = [],
  infoShowClock,
  infoMedia,
  resolution,
  tracks,
  activeChoice,
  nextEpisodeLabel,
  nextBubbleVisible,
  onModeChange,
  onActiveChoiceChange,
  onBack,
  onTogglePause,
  onSeekBy,
  onSelectVideoLevel,
  onSelectAudioTrack,
  onSelectSubtitleTrack,
  onChangeAudioDelay,
  onSelectSpeed,
  onSelectDisplayMode,
  onApplyDisplayModeToAll,
  onSelectSleepMinutes,
  onLockControls,
  onToggleFavourite,
  onReload,
  onOpenSettings,
  onPlayNextEpisode,
  onDismissNextBubble,
  onInteraction,
}: Props) {
  const { positionMs, durationMs } = useVodClock(clock);
  const playPauseRef = useRef<HTMLButtonElement | null>(null);
  const nextBubbleRef = useRef<HTMLButtonElement | null>(null);

  const chipRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (mode === 'info' && !activeChoice) {
      const t = window.setTimeout(() => {
        (chipRef.current?.isConnected ? chipRef.current : playPauseRef.current)?.focus();
        chipRef.current = null;
      }, 50);
      return () => window.clearTimeout(t);
    }
  }, [mode, activeChoice]);

  useEffect(() => {
    if (mode === 'none' && nextBubbleVisible) {
      const t = window.setTimeout(() => nextBubbleRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
  }, [mode, nextBubbleVisible]);

  const nowStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const remainingMs = durationMs > 0 ? Math.max(0, durationMs - positionMs) : 0;
  const fraction = durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;
  const nextProgress =
    durationMs > 0 && remainingMs <= 10_000 ? Math.min(1, Math.max(0, (10_000 - remainingMs) / 10_000)) : 0;

  // Bottom-right Next Episode 10s bubble when overlay is hidden
  if (mode === 'none') {
    if (!nextBubbleVisible || !nextEpisodeLabel) return null;
    return (
      <div
        style={{
          position: 'fixed',
          right: 40,
          bottom: 36,
          zIndex: 45,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <button
          ref={nextBubbleRef}
          type="button"
          onClick={onPlayNextEpisode}
          onKeyDown={(e) => {
            if (isBackKey(e)) {
              e.preventDefault();
              e.stopPropagation();
              onDismissNextBubble();
            }
          }}
          className="tv-focusable"
          style={{
            position: 'relative',
            overflow: 'hidden',
            borderRadius: 999,
            border: '2px solid var(--focus)',
            background: 'rgba(26, 25, 30, 0.95)',
            padding: '12px 20px',
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            color: 'var(--text)',
            fontSize: 14,
            fontWeight: 600,
          }}
        >
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              bottom: 0,
              width: `${Math.round(nextProgress * 100)}%`,
              background: 'var(--primary)',
              opacity: 0.35,
              transition: 'width 260ms linear',
              pointerEvents: 'none',
            }}
          />
          <SkipForward size={18} style={{ position: 'relative', zIndex: 2 }} />
          <span style={{ position: 'relative', zIndex: 2 }}>{nextEpisodeLabel}</span>
        </button>
      </div>
    );
  }

  if (mode === 'options') {
    return (
      <div
        style={{
          position: 'fixed',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          zIndex: 40,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          pointerEvents: 'none',
        }}
      >
        <PlayerOptionsRow
          isLive={false}
          tracks={tracks}
          displayMode={displayMode}
          avPlay={avPlay}
          audioDelayMs={audioDelayMs}
          speed={speed}
          sleepMinutes={sleepMinutes}
          paused={paused}
          favourite={favourite}
          menuHidden={menuHidden}
          activeChoice={activeChoice}
          onActiveChoiceChange={onActiveChoiceChange}
          onSelectVideoLevel={onSelectVideoLevel}
          onSelectAudioTrack={onSelectAudioTrack}
          onSelectSubtitleTrack={onSelectSubtitleTrack}
          onChangeAudioDelay={onChangeAudioDelay}
          onSelectDisplayMode={onSelectDisplayMode}
          onApplyDisplayModeToAll={onApplyDisplayModeToAll}
          onSelectSpeed={onSelectSpeed}
          onSelectSleepMinutes={onSelectSleepMinutes}
          onTogglePause={onTogglePause}
          onLockControls={onLockControls}
          onToggleFavourite={onToggleFavourite}
          onReload={onReload}
          onOpenSettings={onOpenSettings}
          onUpToInfo={() => onModeChange('info')}
          onInteraction={onInteraction}
        />
      </div>
    );
  }

  const hiddenSet = new Set(menuHidden);
  const vodChips = [
    !hiddenSet.has('speed')
      ? {
          id: 'speed',
          icon: Gauge,
          label: 'Speed',
          value: speed === 1 ? 'Normal' : `${speed}×`,
          onClick: () => onActiveChoiceChange('speed'),
        }
      : null,
    !hiddenSet.has('sleep')
      ? {
          id: 'sleep',
          icon: Moon,
          label: 'Sleep timer',
          value: sleepMinutes > 0 ? `${sleepMinutes} min` : 'Off',
          onClick: () => onActiveChoiceChange('sleep'),
        }
      : null,
    !hiddenSet.has('favourite') && favourite !== null
      ? {
          id: 'favourite',
          icon: Heart,
          label: favourite ? 'Favourited' : 'Favourite',
          value: undefined,
          onClick: onToggleFavourite,
        }
      : null,
  ].filter(Boolean) as Array<{ id: string; icon: typeof Gauge; label: string; value?: string; onClick: () => void }>;

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 40,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: 'rgba(12, 11, 16, 0.36)',
      }}
    >
      {/* Top Bar */}
      <div
        style={{
          padding: '22px 40px 32px',
          background: 'linear-gradient(180deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.55) 50%, transparent 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
          <button
            type="button"
            onClick={onBack}
            aria-label="Close player"
            className="tv-focusable tv-pill-focus"
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: 'transparent',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ArrowLeft size={22} />
          </button>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 18, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {vod.title}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, color: 'var(--text2)', marginTop: 1 }}>
              {vod.subtitle && <span>{vod.subtitle}</span>}
              {infoMedia && resolution && (
                <span style={{ border: '1px solid rgba(255,255,255,0.4)', borderRadius: 5, padding: '1px 5px', fontSize: 11 }}>
                  {resolution}
                </span>
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {infoShowClock && <span style={{ fontSize: 17, fontWeight: 500 }}>{nowStr}</span>}
          <button
            type="button"
            onClick={() => onModeChange('options')}
            className="tv-focusable tv-pill-focus"
            aria-label="Player options"
            title="Player options"
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: 'transparent',
              border: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <MoreVertical size={22} />
          </button>
        </div>
      </div>

      {/* Center Transport Buttons (PlayerUi.kt VodControls lines 1099-1115) */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 44 }}>
        <button
          type="button"
          onClick={() => onSeekBy(-skipSecs * 1000)}
          aria-label={`Back ${skipSecs} seconds`}
          className="tv-focusable tv-pill-focus"
          style={{
            position: 'relative',
            width: 50,
            height: 50,
            borderRadius: '50%',
            background: 'transparent',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <RotateCcw size={28} />
          <span style={{ position: 'absolute', fontSize: 8, fontWeight: 700, paddingTop: 3 }}>{skipSecs}</span>
        </button>

        <button
          ref={playPauseRef}
          type="button"
          onClick={onTogglePause}
          aria-label={paused ? 'Play' : 'Pause'}
          className="tv-focusable tv-pill-focus"
          style={{
            width: 60,
            height: 60,
            borderRadius: '50%',
            background: 'rgba(0,0,0,0.45)',
            color: 'var(--text)',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {paused ? <Play size={28} /> : <Pause size={28} />}
        </button>

        <button
          type="button"
          onClick={() => onSeekBy(skipSecs * 1000)}
          aria-label={`Forward ${skipSecs} seconds`}
          className="tv-focusable tv-pill-focus"
          style={{
            position: 'relative',
            width: 50,
            height: 50,
            borderRadius: '50%',
            background: 'transparent',
            border: 'none',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <RotateCw size={28} />
          <span style={{ position: 'absolute', fontSize: 8, fontWeight: 700, paddingTop: 3 }}>{skipSecs}</span>
        </button>
      </div>

      {/* Bottom SeekBar & Exact Android TV Quick Chips */}
      <div
        style={{
          padding: '32px 40px 18px',
          background: 'linear-gradient(0deg, rgba(0,0,0,0.90) 0%, rgba(0,0,0,0.60) 58%, transparent 100%)',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
        }}
      >
        {nextEpisodeLabel && (
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={onPlayNextEpisode}
              className="tv-focusable tv-pill-focus"
              style={{
                background: 'rgba(0,0,0,0.5)',
                border: 'none',
                borderRadius: 999,
                padding: '9px 16px',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 14,
                fontWeight: 500,
              }}
            >
              <SkipForward size={18} />
              <span>{nextEpisodeLabel}</span>
            </button>
          </div>
        )}

        {/* Seek Bar (a live stream has none) */}
        {vod.single && durationMs === 0 ? (
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text2)' }}>● Live</div>
        ) : (
        <div
          onKeyDown={(e) => {
            if (vodChips.length === 0 && e.keyCode === 40) {
              e.preventDefault();
              e.stopPropagation();
              onModeChange('options');
            }
          }}
          style={{ display: 'flex', alignItems: 'center', gap: 12 }}
        >
          <span style={{ fontSize: 13, fontWeight: 500, minWidth: 50 }}>{formatTimeMs(positionMs)}</span>
          <button
            type="button"
            aria-label="Seek timeline"
            onKeyDown={(e) => {
              if (e.keyCode === 37) {
                e.preventDefault();
                e.stopPropagation();
                onSeekBy(-skipSecs * 1000);
              } else if (e.keyCode === 39) {
                e.preventDefault();
                e.stopPropagation();
                onSeekBy(skipSecs * 1000);
              }
            }}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
              if (durationMs > 0) onSeekBy(ratio * durationMs - positionMs);
            }}
            className="tv-focusable"
            style={{
              flex: 1,
              height: 18,
              background: 'transparent',
              border: 'none',
              borderRadius: 999,
              display: 'flex',
              alignItems: 'center',
              padding: '0 4px',
            }}
          >
            <div style={{ position: 'relative', width: '100%', height: 3, borderRadius: 999, background: 'rgba(255,255,255,0.22)' }}>
              <div style={{ width: `${Math.round(fraction * 100)}%`, height: '100%', borderRadius: 999, background: 'var(--primary)' }} />
              <div
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: `${Math.round(fraction * 100)}%`,
                  transform: 'translate(-50%, -50%)',
                  width: 10,
                  height: 10,
                  borderRadius: '50%',
                  background: 'var(--accent-text)',
                }}
              />
            </div>
          </button>
          <span style={{ fontSize: 13, fontWeight: 500, minWidth: 56, textAlign: 'right' }}>
            {durationMs > 0 ? `−${formatTimeMs(remainingMs)}` : '--:--'}
          </span>
        </div>
        )}

        {/* Exact Android TV VOD Quick Chips (Speed, Sleep timer, Favourite) */}
        {vodChips.length > 0 && (
          <div
            onKeyDown={(e) => {
              if (e.keyCode === 40) {
                e.preventDefault();
                e.stopPropagation();
                onModeChange('options');
              }
            }}
            data-player-buttons
            style={{ display: 'flex', gap: 8 }}
          >
            {vodChips.map((chip) => {
              const Icon = chip.icon;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={(e) => {
                    chipRef.current = e.currentTarget;
                    chip.onClick();
                  }}
                  className="tv-focusable tv-pill-focus"
                  style={{
                    height: 36,
                    background: 'rgba(0,0,0,0.5)',
                    border: 'none',
                    borderRadius: 999,
                    padding: '0 13px',
                    fontSize: 13,
                    fontWeight: 500,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 7,
                  }}
                >
                  <Icon size={16} />
                  <span>{chip.label}</span>
                  {chip.value && (
                    <span className="tv-row-dim" style={{ color: 'var(--text2)' }}>
                      {chip.value}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <PlayerChoiceHost
        activeChoice={activeChoice}
        isLive={false}
        tracks={tracks}
        displayMode={displayMode}
        avPlay={avPlay}
        audioDelayMs={audioDelayMs}
        speed={speed}
        sleepMinutes={sleepMinutes}
        paused={paused}
        onSelectVideoLevel={onSelectVideoLevel}
        onSelectAudioTrack={onSelectAudioTrack}
        onSelectSubtitleTrack={onSelectSubtitleTrack}
        onChangeAudioDelay={onChangeAudioDelay}
        onSelectDisplayMode={onSelectDisplayMode}
        onApplyDisplayModeToAll={onApplyDisplayModeToAll}
        onSelectSpeed={onSelectSpeed}
        onSelectSleepMinutes={onSelectSleepMinutes}
        onTogglePause={onTogglePause}
        onReload={onReload}
        onClose={() => onActiveChoiceChange(null)}
        onInteraction={onInteraction}
      />
    </div>
  );
}

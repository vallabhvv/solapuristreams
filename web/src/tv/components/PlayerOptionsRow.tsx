import { useEffect, useRef } from 'react';
import {
  Captions,
  Film,
  Gauge,
  Heart,
  Lock,
  Maximize2,
  Moon,
  Settings,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import { canSave } from '../../downloads';
import type { DisplayMode } from '../types';
import type { PlayerTrackState } from './LiveVideoPlayer';
import { PlayerChoiceCard, type PlayerChoiceOption, type PlayerChoiceSheet } from './PlayerChoiceCard';

export const PLAYER_MENU_BUTTONS: Array<{ id: string; label: string }> = [
  { id: 'guide', label: 'TV guide' },
  { id: 'recent', label: 'Recently watched' },
  { id: 'multiview', label: 'Multiview' },
  ...(canSave() ? [{ id: 'record', label: 'Record' }, { id: 'download', label: 'Download' }] : []),
  { id: 'lock', label: 'Lock' },
  { id: 'video', label: 'Video tracks' },
  { id: 'audio', label: 'Audio tracks' },
  { id: 'subtitles', label: 'Subtitles' },
  { id: 'picture', label: 'Display mode' },
  { id: 'speed', label: 'Speed' },
  { id: 'sleep', label: 'Sleep timer' },
  { id: 'favourite', label: 'Change favourite status' },
  { id: 'options', label: 'Channel options' },
];

export const ANDROID_TV_DISPLAY_MODES: Array<{ value: DisplayMode; label: string; detail: string }> = [
  { value: 'normal', label: 'Normal', detail: 'Whole picture, original shape' },
  { value: 'full', label: 'Full', detail: 'Fills the screen, picture stretched' },
  { value: 'zoom', label: 'Zoom', detail: 'Fills the screen, edges cut off' },
  { value: 'zoom235', label: 'Zoom - 2.35:1', detail: 'Removes the black bars of wide films' },
  { value: 'reduced', label: 'Reduced', detail: 'Slightly smaller, for TVs that cut the edges' },
  { value: 'r43', label: '4:3', detail: 'Picture shown in a 4:3 frame' },
  { value: 'r169', label: '16:9', detail: 'Picture shown in a 16:9 frame' },
  { value: 'r235', label: '2.35:1', detail: 'Picture shown in a 2.35:1 frame' },
];

export function formatDisplayModeLabel(mode: DisplayMode): string {
  return ANDROID_TV_DISPLAY_MODES.find((m) => m.value === mode)?.label ?? 'Normal';
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SLEEP_OPTIONS = [0, 15, 30, 45, 60, 90, 120];

export interface PlayerOptionsProps {
  isLive: boolean;
  tracks: PlayerTrackState;
  displayMode: DisplayMode;
  audioDelayMs: number;
  speed?: number;
  sleepMinutes: number;
  paused: boolean;
  favourite: boolean;
  menuHidden?: string[];
  activeChoice: PlayerChoiceSheet | null;
  onActiveChoiceChange: (next: PlayerChoiceSheet | null) => void;
  onSelectVideoLevel: (idx: number) => void;
  onSelectAudioTrack: (idx: number) => void;
  onSelectSubtitleTrack: (idx: number) => void;
  onChangeAudioDelay: (nextMs: number) => void;
  onSelectDisplayMode: (mode: DisplayMode) => void;
  onApplyDisplayModeToAll: (mode: DisplayMode) => void;
  onSelectSpeed?: (speed: number) => void;
  onSelectSleepMinutes: (minutes: number) => void;
  onTogglePause: () => void;
  onLockControls: () => void;
  onToggleFavourite: () => void;
  onReload: () => void;
  onOpenSettings: () => void;
  onUpToInfo: () => void;
  onInteraction: () => void;
  /** Multiview, Record, Download: before the other buttons. */
  extra?: PlayerExtraButton[];
  recordOptions?: PlayerChoiceOption[];
}
export interface PlayerExtraButton {
  id: string;
  icon: typeof Film;
  label: string;
  active?: boolean;
  onClick: () => void;
}

export function buildPlayerChoiceConfig(params: {
  activeChoice: PlayerChoiceSheet | null;
  isLive: boolean;
  tracks: PlayerTrackState;
  displayMode: DisplayMode;
  audioDelayMs: number;
  speed?: number;
  sleepMinutes: number;
  paused: boolean;
  onSelectVideoLevel: (idx: number) => void;
  onSelectAudioTrack: (idx: number) => void;
  onSelectSubtitleTrack: (idx: number) => void;
  onSelectDisplayMode: (mode: DisplayMode) => void;
  onApplyDisplayModeToAll: (mode: DisplayMode) => void;
  onSelectSpeed?: (speed: number) => void;
  onSelectSleepMinutes: (minutes: number) => void;
  onTogglePause: () => void;
  onReload: () => void;
  recordOptions?: PlayerChoiceOption[];
}): { title: string; options: PlayerChoiceOption[]; empty: string } | null {
  const {
    activeChoice,
    isLive,
    tracks,
    displayMode,
    speed = 1,
    sleepMinutes,
    paused,
    onSelectVideoLevel,
    onSelectAudioTrack,
    onSelectSubtitleTrack,
    onSelectDisplayMode,
    onApplyDisplayModeToAll,
    onSelectSpeed,
    onSelectSleepMinutes,
    onTogglePause,
    onReload,
  } = params;
  switch (activeChoice) {
    case 'record':
      return { title: 'Record', options: (params.recordOptions ?? []).map((o) => ({ ...o, action: true })), empty: '' };
    case 'video':
      return {
        title: 'Video quality',
        options: tracks.videoLevels.map((v) => ({
          value: String(v.index),
          label: v.label,
          detail: v.detail,
          selected: v.active,
          onPick: tracks.videoLevels.length > 1 ? () => onSelectVideoLevel(v.index) : undefined,
        })),
        empty: 'Single source quality for this stream',
      };
    case 'audio':
      return {
        title: 'Audio track',
        options: [
          ...tracks.audioTracks.map((a) => ({ value: String(a.index), label: a.label, detail: a.detail, selected: a.active, onPick: () => onSelectAudioTrack(a.index) })),
          ...(tracks.audioNote && tracks.audioTracks.length > 0 ? [{ value: 'note', label: tracks.audioNote, selected: false }] : []),
        ],
        empty: tracks.audioNote ?? 'This stream has one audio track',
      };
    case 'audiodelay':
      return {
        title: 'Audio delay',
        options: [],
        empty: '',
      };
    case 'subtitles':
      return {
        title: 'Subtitles',
        options: tracks.subtitleTracks.map((s) => ({
          value: String(s.index),
          label: s.label,
          detail: s.detail,
          selected: s.active,
          onPick: () => onSelectSubtitleTrack(s.index),
        })),
        empty: 'No subtitles available in this stream',
      };
    case 'aspect':
      return {
        title: 'Display mode',
        options: [
          ...ANDROID_TV_DISPLAY_MODES.map((m) => ({
            value: m.value,
            label: m.label,
            detail: m.detail,
            radio: true,
            selected: displayMode === m.value,
            onPick: () => onSelectDisplayMode(m.value),
          })),
          {
            value: '__apply_all__',
            label: isLive ? 'Apply to all channels' : 'Apply to all movies and episodes',
            detail: `Use ${formatDisplayModeLabel(displayMode)} by default`,
            selected: false,
            action: true,
            dividerBefore: true,
            onPick: () => onApplyDisplayModeToAll(displayMode),
          },
        ],
        empty: '',
      };
    case 'speed':
      return {
        title: 'Playback speed',
        options: SPEEDS.map((s) => ({
          value: String(s),
          label: s === 1 ? 'Normal' : `${s}×`,
          selected: speed === s,
          onPick: () => onSelectSpeed?.(s),
        })),
        empty: '',
      };
    case 'sleep':
      return {
        title: 'Sleep timer',
        options: SLEEP_OPTIONS.map((m) => ({
          value: String(m),
          label: m === 0 ? 'Off' : `${m} minutes`,
          selected: sleepMinutes === m,
          onPick: () => onSelectSleepMinutes(m),
        })),
        empty: '',
      };
    case 'stream_options': {
      const opts: PlayerChoiceOption[] = [
        {
          value: 'pause',
          label: paused ? 'Resume playback' : 'Pause playback',
          detail: paused ? 'Stream is paused' : 'Pause the video picture',
          selected: false,
          action: true,
          onPick: onTogglePause,
        },
        {
          value: 'reload',
          label: 'Reload stream',
          detail: 'Reconnect to the provider',
          selected: false,
          action: true,
          onPick: onReload,
        },
      ];
      if (tracks.bufferAheadSec !== undefined) {
        opts.push({
          value: 'buffer',
          label: 'Buffer',
          detail: `${tracks.bufferAheadSec.toFixed(1)} s ahead`,
          selected: false,
        });
      }
      if (tracks.videoDetail) {
        opts.push({
          value: 'video_info',
          label: 'Video',
          detail: tracks.videoDetail,
          selected: false,
        });
      }
      if (tracks.audioDetail) {
        opts.push({
          value: 'audio_info',
          label: 'Audio',
          detail: tracks.audioDetail,
          selected: false,
        });
      }
      return {
        title: isLive ? 'Channel options' : 'Stream options',
        options: opts,
        empty: '',
      };
    }
    default:
      return null;
  }
}

export function PlayerChoiceHost(props: {
  activeChoice: PlayerChoiceSheet | null;
  isLive: boolean;
  tracks: PlayerTrackState;
  displayMode: DisplayMode;
  audioDelayMs: number;
  speed?: number;
  sleepMinutes: number;
  paused: boolean;
  onSelectVideoLevel: (idx: number) => void;
  onSelectAudioTrack: (idx: number) => void;
  onSelectSubtitleTrack: (idx: number) => void;
  onChangeAudioDelay: (nextMs: number) => void;
  onSelectDisplayMode: (mode: DisplayMode) => void;
  onApplyDisplayModeToAll: (mode: DisplayMode) => void;
  onSelectSpeed?: (speed: number) => void;
  onSelectSleepMinutes: (minutes: number) => void;
  onTogglePause: () => void;
  onReload: () => void;
  recordOptions?: PlayerChoiceOption[];
  onClose: () => void;
  onInteraction: () => void;
}) {
  const choiceConfig = buildPlayerChoiceConfig(props);
  if (!choiceConfig) return null;
  return (
    <PlayerChoiceCard
      title={choiceConfig.title}
      options={choiceConfig.options}
      emptyMessage={choiceConfig.empty}
      audioDelay={
        props.activeChoice === 'audiodelay'
          ? { delayMs: props.audioDelayMs, onChange: props.onChangeAudioDelay }
          : undefined
      }
      onClose={props.onClose}
      onInteraction={props.onInteraction}
    />
  );
}

/**
 * Exact Android TV OptionsBar + bottom-right ChoiceCard (PlayerUi.kt optionActions lines 1398-1441):
 * Round 42px icon buttons where ONLY the focused or active button widens to show its label.
 * Order: Lock -> Video -> Audio -> Audio delay -> Subtitles -> Display mode -> (Speed) -> Sleep timer -> Favourite -> Channel/Stream options -> Settings.
 */
export function PlayerOptionsRow({
  isLive,
  tracks,
  displayMode,
  audioDelayMs,
  speed = 1,
  sleepMinutes,
  paused,
  favourite,
  menuHidden = [],
  activeChoice,
  onActiveChoiceChange,
  onSelectVideoLevel,
  onSelectAudioTrack,
  onSelectSubtitleTrack,
  onChangeAudioDelay,
  onSelectDisplayMode,
  onApplyDisplayModeToAll,
  onSelectSpeed,
  onSelectSleepMinutes,
  onTogglePause,
  onLockControls,
  onToggleFavourite,
  onReload,
  onOpenSettings,
  onUpToInfo,
  onInteraction,
  extra = [],
  recordOptions,
}: PlayerOptionsProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const lastFocusIdxRef = useRef(0);

  // Restore focus to first option on mount, or back to the triggering button when ChoiceCard closes.
  useEffect(() => {
    if (activeChoice) return;
    const t = window.setTimeout(() => {
      const target = btnRefs.current[lastFocusIdxRef.current] ?? btnRefs.current[0];
      target?.focus();
      target?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
    }, 45);
    return () => window.clearTimeout(t);
  }, [activeChoice]);

  const hidden = new Set(menuHidden);
  const allItems: Array<{ id: string; icon: typeof Film; label: string; active?: boolean; onClick: () => void }> = [
    ...extra,
    {
      id: 'lock',
      icon: Lock,
      label: 'Lock',
      onClick: onLockControls,
    },
    {
      id: 'video',
      icon: Film,
      label: 'Video',
      active: activeChoice === 'video',
      onClick: () => onActiveChoiceChange('video'),
    },
    {
      id: 'audio',
      icon: Volume2,
      label: 'Audio',
      active: activeChoice === 'audio',
      onClick: () => onActiveChoiceChange('audio'),
    },
    // No "Audio delay" on LG: the TV's web player cannot shift the sound against the picture.
    {
      id: 'subtitles',
      icon: Captions,
      label: 'Subtitles',
      active: activeChoice === 'subtitles',
      onClick: () => onActiveChoiceChange('subtitles'),
    },
    {
      id: 'picture',
      icon: Maximize2,
      label: 'Display mode',
      active: activeChoice === 'aspect',
      onClick: () => onActiveChoiceChange('aspect'),
    },
    ...(!isLive && onSelectSpeed
      ? [
          {
            id: 'speed',
            icon: Gauge,
            label: 'Speed',
            active: activeChoice === 'speed',
            onClick: () => onActiveChoiceChange('speed'),
          },
        ]
      : []),
    {
      id: 'sleep',
      icon: Moon,
      label: 'Sleep timer',
      active: activeChoice === 'sleep',
      onClick: () => onActiveChoiceChange('sleep'),
    },
    {
      id: 'favourite',
      icon: Heart,
      label: favourite ? 'Favourited' : 'Favourite',
      onClick: onToggleFavourite,
    },
    {
      id: 'options',
      icon: SlidersHorizontal,
      label: isLive ? 'Channel options' : 'Stream options',
      active: activeChoice === 'stream_options',
      onClick: () => onActiveChoiceChange('stream_options'),
    },
    {
      id: 'settings',
      icon: Settings,
      label: 'Settings',
      onClick: onOpenSettings,
    },
  ];

  const items = allItems.filter((item) => item.id === 'settings' || !hidden.has(item.id));

  return (
    <>
      <div
        ref={rowRef}
        data-overlay-scope="options"
        onKeyDown={(e) => {
          onInteraction();
          if (activeChoice) return;
          if (e.keyCode === 38) {
            e.preventDefault();
            e.stopPropagation();
            onUpToInfo();
            return;
          }
          if (e.keyCode === 37 || e.keyCode === 39) {
            e.preventDefault();
            e.stopPropagation();
            const cur = document.activeElement as HTMLButtonElement | null;
            const curIdx = cur ? btnRefs.current.indexOf(cur) : -1;
            const delta = e.keyCode === 39 ? 1 : -1;
            const nextIdx =
              curIdx < 0 ? 0 : Math.max(0, Math.min(items.length - 1, curIdx + delta));
            const nextBtn = btnRefs.current[nextIdx];
            nextBtn?.focus();
            nextBtn?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
          }
        }}
        className="no-scrollbar"
        style={{
          pointerEvents: 'auto',
          width: '100%',
          overflowX: 'auto',
          padding: '64px 48px 24px',
          background: 'linear-gradient(0deg, rgba(18,17,21,0.92) 0%, rgba(18,17,21,0.6) 60%, transparent 100%)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {items.map((opt, idx) => {
          const Icon = opt.icon;
          return (
            <button
              key={opt.id}
              ref={(el) => {
                btnRefs.current[idx] = el;
              }}
              type="button"
              aria-label={opt.label}
              title={opt.label}
              data-active={opt.active ? 'true' : undefined}
              onFocus={() => {
                lastFocusIdxRef.current = idx;
              }}
              onClick={() => {
                lastFocusIdxRef.current = idx;
                onInteraction();
                opt.onClick();
              }}
              className="tv-focusable tv-action-btn"
            >
              <Icon size={19} style={{ flexShrink: 0 }} />
              <span className="tv-action-label">{opt.label}</span>
            </button>
          );
        })}
      </div>

      <PlayerChoiceHost
        activeChoice={activeChoice}
        isLive={isLive}
        tracks={tracks}
        displayMode={displayMode}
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
        recordOptions={recordOptions}
        onClose={() => onActiveChoiceChange(null)}
        onInteraction={onInteraction}
      />
    </>
  );
}

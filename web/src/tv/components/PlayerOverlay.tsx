import { recordOptions } from './TvExtras';
import { canSave } from '../../downloads';
import { canRecord } from '../../shared';
import { useEffect, useRef } from 'react';
import { Captions,
  Clock,
  Film,
  History,
  ListVideo,
  Lock,
  Maximize2,
  Moon,
  Settings,
  Volume2, Circle, CircleStop, LayoutGrid } from 'lucide-react';
import type { Channel, DisplayMode, NowNextEpg, Programme, ScreenTab } from '../types';
import { ChannelLogo } from './ChannelLogo';
import { ChannelsSheet } from './ChannelsSheet';
import type { PlayerTrackState } from './LiveVideoPlayer';
import type { PlayerChoiceSheet } from './PlayerChoiceCard';
import { PlayerChoiceHost, PlayerOptionsRow, type PlayerExtraButton } from './PlayerOptionsRow';
import type { GuideGroupItem } from './TvGuideScreen';

export type PlayerOverlayMode = 'none' | 'info' | 'options' | 'channels';

interface Props {
  mode: PlayerOverlayMode;
  channel: Channel;
  channels: Channel[];
  groups: GuideGroupItem[];
  selectedGroupId: string;
  programmes: Programme[];
  epgMap: Map<string, NowNextEpg>;
  playlistName: string;
  groupName: string;
  epg?: NowNextEpg;
  resolution: string | null;
  tracks: PlayerTrackState;
  activeChoice: PlayerChoiceSheet | null;
  displayMode: DisplayMode;
  audioDelayMs: number;
  sleepMinutes: number;
  favourite: boolean;
  paused: boolean;
  menuHidden?: string[];
  infoCard: boolean;
  infoGroup: boolean;
  infoShowClock: boolean;
  infoProgramText: boolean;
  infoShowNext: boolean;
  infoMedia: boolean;
  listShowPrograms: boolean;
  listAutoplay: boolean;
  listStay: boolean;
  onModeChange: (next: PlayerOverlayMode) => void;
  onActiveChoiceChange: (next: PlayerChoiceSheet | null) => void;
  onSelectGroup: (groupId: string) => void;
  onSelectChannel: (ch: Channel) => void;
  onSelectSection: (section: ScreenTab) => void;
  onSelectVideoLevel: (idx: number) => void;
  onSelectAudioTrack: (idx: number) => void;
  onSelectSubtitleTrack: (idx: number) => void;
  onChangeAudioDelay: (nextMs: number) => void;
  onSelectDisplayMode: (mode: DisplayMode) => void;
  onApplyDisplayModeToAll: (mode: DisplayMode) => void;
  onSelectSleepMinutes: (minutes: number) => void;
  onToggleFavourite: () => void;
  onTogglePause: () => void;
  onLockControls: () => void;
  onReloadStream: () => void;
  onOpenGuide: () => void;
  onOpenCatchup: () => void;
  onPlayCatchup: (ch: Channel, p: Programme) => void;
  onOpenSettings: () => void;
  onInteraction: () => void;
}

/**
 * Exact Android TV Live PlayerOverlay (PlayerUi.kt TopBar + LiveBottom + ChannelStrip + TvPlayerActionRail + OptionsBar):
 *  - INFO mode: TopBar (Live chip + Clock) + LiveBottom (Logo, metadata, current/next programme, ChannelCards, circular TvPlayerActionRail)
 *  - OPTIONS mode (Hold OK / Down / Menu): PlayerOptionsRow (optionActions)
 *  - CHANNELS mode (Left / Recent): ChannelsSheet
 */
export function PlayerOverlay({
  mode,
  channel,
  channels,
  groups,
  selectedGroupId,
  programmes,
  epgMap,
  playlistName,
  groupName,
  epg,
  resolution,
  tracks,
  activeChoice,
  displayMode,
  audioDelayMs,
  sleepMinutes,
  favourite,
  paused,
  menuHidden = [],
  infoCard,
  infoGroup,
  infoShowClock,
  infoProgramText,
  infoShowNext,
  infoMedia,
  listShowPrograms,
  listAutoplay,
  listStay,
  onModeChange,
  onActiveChoiceChange,
  onSelectGroup,
  onSelectChannel,
  onSelectSection,
  onSelectVideoLevel,
  onSelectAudioTrack,
  onSelectSubtitleTrack,
  onChangeAudioDelay,
  onSelectDisplayMode,
  onApplyDisplayModeToAll,
  onSelectSleepMinutes,
  onToggleFavourite,
  onTogglePause,
  onLockControls,
  onReloadStream,
  onOpenGuide,
  onOpenCatchup,
  onPlayCatchup,
  onOpenSettings,
  onInteraction,
}: Props) {
  const activeChannelBtnRef = useRef<HTMLButtonElement | null>(null);
  const railBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const railFocusIdxRef = useRef<number>(-1); // -1 = channel strip, >=0 = action rail button
  const prevChoiceRef = useRef<PlayerChoiceSheet | null>(null);

  useEffect(() => {
    if (mode === 'info' && !activeChoice) {
      const t = window.setTimeout(() => {
        if (prevChoiceRef.current && railFocusIdxRef.current >= 0) {
          const btn = railBtnRefs.current[railFocusIdxRef.current];
          btn?.focus();
          btn?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
        } else {
          activeChannelBtnRef.current?.focus();
          activeChannelBtnRef.current?.scrollIntoView({ inline: 'center', block: 'nearest' });
        }
        prevChoiceRef.current = null;
      }, 45);
      return () => window.clearTimeout(t);
    }
    prevChoiceRef.current = activeChoice;
  }, [mode, channel.id, activeChoice]);

  if (mode === 'none') return null;

  if (mode === 'channels') {
    return (
      <ChannelsSheet
        playingChannel={channel}
        channels={channels}
        groups={groups}
        selectedGroupId={selectedGroupId}
        programmes={programmes}
        epgMap={epgMap}
        showPrograms={listShowPrograms}
        listAutoplay={listAutoplay}
        listStay={listStay}
        onSelectGroup={onSelectGroup}
        onSelectChannel={onSelectChannel}
        onSelectSection={onSelectSection}
        onPlayCatchup={onPlayCatchup}
        onClose={() => onModeChange('none')}
        onInteraction={onInteraction}
      />
    );
  }

  const records = canSave() && canRecord(channel) ? recordOptions(channel, epg) : [];
  const recording = records[0]?.selected;
  const extra: PlayerExtraButton[] = [
    { id: 'multiview', icon: LayoutGrid, label: 'Multiview', onClick: () => onSelectSection('multi') },
    ...(channel.catchupDays ? [{ id: 'catchup', icon: History, label: 'Catch-up', onClick: onOpenCatchup }] : []),
    ...(records.length ? [{ id: 'record', icon: recording ? CircleStop : Circle, label: recording ? 'Recording' : 'Record', active: recording || activeChoice === 'record', onClick: () => onActiveChoiceChange('record') }] : []),
  ];
  const idx = channels.findIndex((c) => c.id === channel.id);
  const stripStart = Math.max(0, idx - 6);
  const stripChannels = channels.slice(stripStart, stripStart + 18);

  const nowStr = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const nowMs = Date.now();
  const nowProg = epg?.now;
  const nowFrac =
    nowProg && nowProg.stopMs > nowProg.startMs
      ? Math.max(0, Math.min(1, (nowMs - nowProg.startMs) / (nowProg.stopMs - nowProg.startMs)))
      : 0;

  // Exact Android TV TvPlayerActionRail (PlayerUi.kt lines 881-900)
  const hiddenSet = new Set(menuHidden);
  const quickActions = [
    { id: 'guide', icon: ListVideo, label: 'Guide', onClick: onOpenGuide },
    {
      id: 'recent',
      icon: Clock,
      label: 'Recent',
      onClick: () => {
        onSelectGroup('__recent__');
        onModeChange('channels');
      },
    },
    ...extra,
    { id: 'video', icon: Film, label: 'Video', active: activeChoice === 'video', onClick: () => onActiveChoiceChange('video') },
    { id: 'audio', icon: Volume2, label: 'Audio', active: activeChoice === 'audio', onClick: () => onActiveChoiceChange('audio') },
    { id: 'subtitles', icon: Captions, label: 'Subtitles', active: activeChoice === 'subtitles', onClick: () => onActiveChoiceChange('subtitles') },
    { id: 'picture', icon: Maximize2, label: 'Display mode', active: activeChoice === 'aspect', onClick: () => onActiveChoiceChange('aspect') },
    { id: 'sleep', icon: Moon, label: 'Sleep', active: activeChoice === 'sleep', onClick: () => onActiveChoiceChange('sleep') },
    { id: 'lock', icon: Lock, label: 'Lock', onClick: onLockControls },
    { id: 'settings', icon: Settings, label: 'Settings', onClick: onOpenSettings },
  ].filter((a) => a.id === 'settings' || !hiddenSet.has(a.id));

  const groupMeta = [
    channel.number ? String(channel.number) : null,
    infoGroup ? [playlistName, groupName].filter(Boolean).join('  ·  ') : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: 40,
        pointerEvents: 'none',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
      }}
    >
      {/* TopBar in INFO mode */}
      <div
        style={{
          padding: '22px 40px 32px',
          background:
            mode === 'info'
              ? 'linear-gradient(180deg, rgba(0,0,0,0.85) 0%, rgba(0,0,0,0.55) 50%, transparent 100%)'
              : 'transparent',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 16,
          opacity: mode === 'info' ? 1 : 0,
          transition: 'opacity 180ms ease',
        }}
      >
        <div
          style={{
            height: 26,
            background: 'var(--live)',
            color: '#fff',
            borderRadius: 7,
            padding: '0 10px',
            fontSize: 13,
            fontWeight: 600,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
          }}
        >
          <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#fff' }} />
          Live
        </div>
        {infoShowClock && <span style={{ fontSize: 17, fontWeight: 500, color: 'var(--text)' }}>{nowStr}</span>}
      </div>

      {/* Bottom panel */}
      {mode === 'info' ? (
        <>
          <div
            style={{
              pointerEvents: 'auto',
              ...(infoCard
                ? {
                    margin: '0 28px 18px',
                    borderRadius: 16,
                    background: 'rgba(26, 25, 30, 0.95)',
                    padding: '18px 22px 14px',
                  }
                : {
                    padding: '40px 40px 18px',
                    background:
                      'linear-gradient(0deg, rgba(0,0,0,0.90) 0%, rgba(0,0,0,0.60) 58%, transparent 100%)',
                  }),
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            {/* Channel logo, number/group, channel name, programme + progress, next programme */}
            <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, minWidth: 0, flex: 1 }}>
                <ChannelLogo name={channel.name} logo={channel.logo} size={48} radius={10} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text2)' }}>
                    {groupMeta && (
                      <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {groupMeta}
                      </span>
                    )}
                    {infoMedia && resolution && (
                      <span
                        style={{
                          border: '1px solid rgba(255,255,255,0.4)',
                          borderRadius: 5,
                          padding: '1px 5px',
                          fontSize: 11,
                          fontWeight: 500,
                          color: 'var(--text2)',
                        }}
                      >
                        {resolution}
                      </span>
                    )}
                  </div>
                  <div
                    style={{
                      fontSize: 22,
                      fontWeight: 600,
                      lineHeight: '28px',
                      color: 'var(--text)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {channel.name}
                  </div>
                  {nowProg && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 2 }}>
                      <span
                        style={{
                          fontSize: 14,
                          fontWeight: 500,
                          color: 'var(--text)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          minWidth: 120,
                        }}
                      >
                        {nowProg.title}
                      </span>
                      <span style={{ whiteSpace: 'nowrap', fontSize: 13, color: 'var(--text2)' }}>
                        {new Date(nowProg.startMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} –{' '}
                        {new Date(nowProg.stopMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                      </span>
                      <div style={{ width: 120, height: 3, borderRadius: 99, background: 'rgba(255,255,255,0.25)', flexShrink: 0, overflow: 'hidden' }}>
                        <div style={{ width: `${Math.round(nowFrac * 100)}%`, height: '100%', background: 'var(--primary)' }} />
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {infoShowNext && epg?.next && (
                <div style={{ textAlign: 'right', maxWidth: 300, flexShrink: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--text2)' }}>Next</div>
                  <div style={{ fontSize: 14, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {epg.next.title},{' '}
                    {new Date(epg.next.startMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </div>
                </div>
              )}
            </div>

            {infoProgramText && nowProg?.description && (
              <div
                style={{
                  paddingLeft: 62,
                  fontSize: 13,
                  color: 'var(--text2)',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {nowProg.description}
              </div>
            )}

            {/* Horizontal nearby ChannelCards (matching ChannelStrip lines 1005-1047) */}
            <div
              className="no-scrollbar"
              onKeyDown={(e) => {
                // Down goes to the first button, not to the one that happens to be below.
                if (e.keyCode !== 40) return;
                e.preventDefault();
                e.stopPropagation();
                onInteraction();
                railBtnRefs.current[0]?.focus();
              }}
              style={{
                display: 'flex',
                gap: 10,
                overflowX: 'auto',
                padding: '2px',
              }}
            >
              {stripChannels.map((ch) => {
                const playing = ch.id === channel.id;
                const nowTitle = ch.epgId ? epgMap.get(ch.epgId)?.now?.title : undefined;
                return (
                  <button
                    key={ch.id}
                    ref={playing ? activeChannelBtnRef : undefined}
                    type="button"
                    onFocus={() => {
                      railFocusIdxRef.current = -1;
                    }}
                    onClick={() => {
                      onInteraction();
                      onSelectChannel(ch);
                    }}
                    className="tv-focusable tv-pill-focus"
                    style={{
                      width: 158,
                      minWidth: 158,
                      height: 46,
                      borderRadius: 10,
                      padding: '0 10px',
                      background: playing ? 'rgba(164, 143, 216, 0.18)' : 'rgba(0,0,0,0.5)',
                      border: playing ? '1.5px solid rgba(195, 180, 234, 0.75)' : '1px solid transparent',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      textAlign: 'left',
                      flexShrink: 0,
                    }}
                  >
                    <ChannelLogo name={ch.name} logo={ch.logo} size={28} radius={6} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 13,
                          fontWeight: 500,
                          lineHeight: '16px',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {ch.name}
                      </div>
                      <div
                        className="tv-row-dim"
                        style={{
                          fontSize: 11,
                          color: nowTitle ? 'var(--text2)' : 'var(--text3)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {nowTitle || 'No information'}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* TvPlayerActionRail: circular icon buttons where ONLY focused/active widens to show label */}
            <div
              onKeyDown={(e) => {
                onInteraction();
                if (e.keyCode === 40) {
                  e.preventDefault();
                  e.stopPropagation();
                  onModeChange('options');
                  return;
                }
                if (e.keyCode === 37 || e.keyCode === 39) {
                  e.preventDefault();
                  e.stopPropagation();
                  const cur = document.activeElement as HTMLButtonElement | null;
                  const curIdx = cur ? railBtnRefs.current.indexOf(cur) : -1;
                  const delta = e.keyCode === 39 ? 1 : -1;
                  const nextIdx = curIdx < 0 ? 0 : Math.max(0, Math.min(quickActions.length - 1, curIdx + delta));
                  const nextBtn = railBtnRefs.current[nextIdx];
                  nextBtn?.focus();
                  nextBtn?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
                }
              }}
              className="no-scrollbar tv-action-rail"
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px', overflowX: 'auto' }}
            >
              {quickActions.map((opt, idx) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.id}
                    ref={(el) => {
                      railBtnRefs.current[idx] = el;
                    }}
                    type="button"
                    aria-label={opt.label}
                    title={opt.label}
                    data-active={opt.active ? 'true' : undefined}
                    onFocus={() => {
                      railFocusIdxRef.current = idx;
                    }}
                    onClick={() => {
                      railFocusIdxRef.current = idx;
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
          </div>

          <PlayerChoiceHost
            activeChoice={activeChoice}
            isLive
            tracks={tracks}
            displayMode={displayMode}
            audioDelayMs={audioDelayMs}
            sleepMinutes={sleepMinutes}
            paused={paused}
            onSelectVideoLevel={onSelectVideoLevel}
            onSelectAudioTrack={onSelectAudioTrack}
            onSelectSubtitleTrack={onSelectSubtitleTrack}
            onChangeAudioDelay={onChangeAudioDelay}
            onSelectDisplayMode={onSelectDisplayMode}
            onApplyDisplayModeToAll={onApplyDisplayModeToAll}
            onSelectSleepMinutes={onSelectSleepMinutes}
            onTogglePause={onTogglePause}
            onReload={onReloadStream}
            recordOptions={records}
            onClose={() => onActiveChoiceChange(null)}
            onInteraction={onInteraction}
          />
        </>
      ) : (
        /* Full Android TV OptionsBar (Hold OK / Menu / Down) */
        <PlayerOptionsRow
          isLive
          tracks={tracks}
          displayMode={displayMode}
          audioDelayMs={audioDelayMs}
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
          onSelectSleepMinutes={onSelectSleepMinutes}
          onTogglePause={onTogglePause}
          onLockControls={onLockControls}
          onToggleFavourite={onToggleFavourite}
          onReload={onReloadStream}
          extra={extra}
          recordOptions={records}
          onOpenSettings={onOpenSettings}
          onUpToInfo={() => onModeChange('info')}
          onInteraction={onInteraction}
        />
      )}
    </div>
  );
}

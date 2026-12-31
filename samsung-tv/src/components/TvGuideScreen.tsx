import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Edit2, Heart, History, Play } from 'lucide-react';
import { guideKey, type GuideIndex, type NowNextLookup } from '../services/guide';
import { createHeldKey, heldStep, isKeyRepeat } from '../services/heldKeys';
import { createHeldOkState, heldOkHandlers, isOkKey } from '../services/heldOk';
import { isBackKey, mapRemoteKey } from '../services/tizen';
import type { Channel, Playlist, Programme, ScreenTab } from '../types';
import { ChannelLogo } from './ChannelLogo';
import { DrawnList, GroupList } from './DrawnList';
import { MarqueeText } from './MarqueeText';
import { PlaylistCard } from './PlaylistCard';
import { SettingsTextDialog } from './SettingsRows';
import { TV_RAIL_EXPANDED, TvRail } from './TvRail';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

export interface GuideGroupItem {
  id: string;
  name: string;
  count: number;
}

interface GuideCell {
  startMs: number;
  stopMs: number;
  title: string;
  programme?: Programme;
}

export interface GuidePrefs {
  showPreview: boolean;
  namesEditor: boolean;
  showNumbers: boolean;
  showNames: boolean;
  twoLineNames: boolean;
  highlightChannel: boolean;
  twoLineTitles: boolean;
  highlightNow: boolean;
  progressOnly: boolean;
  dimPast: boolean;
  showNowLine: boolean;
}

interface Props {
  active: boolean;
  /** Samsung AVPlay draws the video on a layer under the page: the preview box must stay see-through. */
  avPlayActive?: boolean;
  playlist: Playlist | null;
  groups: GuideGroupItem[];
  selectedGroupId: string;
  channels: Channel[];
  guide: GuideIndex;
  epgMap: NowNextLookup;
  favourites: string[];
  playingChannel: Channel | null;
  menuLevel: 0 | 1 | 2;
  resolution: string | null;
  prefs: GuidePrefs;
  previewSlotRef: React.Ref<HTMLDivElement>;
  onMenuLevelChange: (next: 0 | 1 | 2) => void;
  onSelectGroup: (groupId: string) => void;
  onSelectSection: (tab: ScreenTab) => void;
  onPreviewChannel: (ch: Channel) => void;
  onOpenFullscreen: (ch: Channel) => void;
  onToggleFavourite?: (channelId: string) => void;
  onRenameChannel?: (ch: Channel, newName: string) => void;
  onOpenCatchup: (ch: Channel) => void;
  /** A programme that is over, on a channel with an archive. */
  onPlayPast: (ch: Channel, programme: Programme) => void;
  onBackAtMenu: () => void;
  onOpenAddPlaylist: () => void;
}

const GROUPS_WIDTH = 224;
/** Channel column (number, logo and name): wide enough for most names in full (Android TV 250 dp). */
const CHANNEL_COL = 270;
const ROW_HEIGHT = 42;
const HALF_HOUR_MS = 30 * 60_000;
const SLOT_COUNT = 5; // 2.5h timeline window fits crisply on 720p & 1080p

function alignHalfHour(ms: number): number {
  return Math.floor(ms / HALF_HOUR_MS) * HALF_HOUR_MS;
}

function formatSlotTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function buildRowCells(
  progs: Programme[] | undefined,
  winStart: number,
  winEnd: number,
): GuideCell[] {
  const cells: GuideCell[] = [];
  if (!progs || progs.length === 0) {
    for (let t = winStart; t < winEnd; t += HALF_HOUR_MS) {
      cells.push({ startMs: t, stopMs: Math.min(winEnd, t + HALF_HOUR_MS), title: 'No information' });
    }
    return cells;
  }

  let cursor = winStart;
  for (const p of progs) {
    if (p.stopMs <= winStart || p.startMs >= winEnd) continue;
    const s = Math.max(winStart, p.startMs);
    const e = Math.min(winEnd, p.stopMs);
    if (s > cursor + 60_000) {
      cells.push({ startMs: cursor, stopMs: s, title: 'No information' });
    }
    cells.push({ startMs: s, stopMs: e, title: p.title, programme: p });
    cursor = Math.max(cursor, e);
  }
  if (cursor < winEnd - 60_000) {
    cells.push({ startMs: cursor, stopMs: winEnd, title: 'No information' });
  }
  if (cells.length === 0) {
    for (let t = winStart; t < winEnd; t += HALF_HOUR_MS) {
      cells.push({ startMs: t, stopMs: Math.min(winEnd, t + HALF_HOUR_MS), title: 'No information' });
    }
  }
  return cells;
}

interface RowProps {
  index: number;
  channel: Channel;
  programmes: Programme[] | undefined;
  windowStart: number;
  nowMs: number;
  prefs: GuidePrefs;
  playing: boolean;
  /** The highlight is on this row; `cell` is the programme in it (-1 on other rows). */
  highlighted: boolean;
  cell: number;
  onPick: (index: number) => void;
}

/** One channel of the guide. Moving the highlight redraws two of these, not the page. */
const GuideRow = memo(function GuideRow({ index, channel: ch, programmes, windowStart, nowMs, prefs, playing, highlighted, cell: shownCell, onPick }: RowProps) {
  const winTotal = SLOT_COUNT * HALF_HOUR_MS;
  const cells = useMemo(() => buildRowCells(programmes, windowStart, windowStart + winTotal), [programmes, windowStart, winTotal]);
  return (
    <div
      role="option"
      aria-selected={playing}
      data-row
      data-hl={highlighted}
      onClick={() => onPick(index)}
      style={{ height: ROW_HEIGHT - 2, marginBottom: 2, display: 'flex', alignItems: 'center', cursor: 'pointer' }}
    >
      {/* Left Pinned Channel Column */}
      <div
        style={{
          width: CHANNEL_COL,
          minWidth: CHANNEL_COL,
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 10px 0 8px',
          borderRadius: 6,
          background: playing ? 'rgba(164, 143, 216, 0.14)' : 'transparent',
        }}
      >
        {prefs.showNumbers && (
          <span style={{ width: 34, fontSize: 12, color: 'var(--text3)', textAlign: 'left', flexShrink: 0 }}>
            {ch.number}
          </span>
        )}
        <ChannelLogo name={ch.name} logo={ch.logo} size={24} radius={5} />
        {prefs.showNames &&
          (highlighted || !prefs.twoLineNames ? (
            // The highlighted channel shows its full name: it scrolls when it does not fit.
            <MarqueeText
              text={ch.name}
              active={highlighted}
              style={{
                flex: 1,
                fontSize: 13,
                fontWeight: playing ? 700 : 500,
                color: playing ? 'var(--accent-text)' : 'var(--text)',
                lineHeight: 1.2,
                textAlign: 'left',
              }}
            />
          ) : (
            <span
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 13,
                fontWeight: playing ? 700 : 500,
                color: playing ? 'var(--accent-text)' : 'var(--text)',
                lineHeight: 1.2,
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
                textAlign: 'left',
              }}
            >
              {ch.name}
            </span>
          ))}
        {ch.catchupDays && <History size={12} aria-label="Catch-up" style={{ color: 'var(--text3)', flexShrink: 0 }} />}
        {playing && (
          <span style={{ fontSize: 10, color: 'var(--accent-text)', flexShrink: 0 }}>▶</span>
        )}
      </div>
      {/* Right Programme Strip */}
      <div style={{ flex: 1, minWidth: 0, height: '100%', display: 'flex', gap: 2, padding: '2px 0' }}>
        {cells.map((cell, cIdx) => {
          const widthPct = ((cell.stopMs - cell.startMs) / winTotal) * 100;
          const activeCell = highlighted && cIdx === shownCell;
          const onAir = cell.startMs <= nowMs && cell.stopMs > nowMs;
          const past = cell.stopMs <= nowMs;
          const bg = activeCell
            ? 'var(--primary)'
            : playing && prefs.highlightChannel
              ? 'rgba(255, 255, 255, 0.13)'
              : onAir && prefs.highlightNow && !prefs.progressOnly
                ? 'rgba(255, 255, 255, 0.08)'
                : past && prefs.dimPast
                  ? 'rgba(255, 255, 255, 0.025)'
                  : cell.programme
                    ? 'rgba(255, 255, 255, 0.045)'
                    : 'rgba(26, 25, 30, 0.65)';
          const progFrac =
            onAir && prefs.highlightNow && prefs.progressOnly && !activeCell
              ? Math.max(0, Math.min(1, (nowMs - cell.startMs) / Math.max(1, cell.stopMs - cell.startMs)))
              : 0;
          return (
            <div
              key={`${cell.startMs}-${cIdx}`}
              style={{
                position: 'relative',
                overflow: 'hidden',
                width: `${widthPct}%`,
                height: '100%',
                borderRadius: 4,
                padding: '0 10px',
                display: 'flex',
                alignItems: 'center',
                background: bg,
                color: activeCell
                  ? 'var(--on-primary)'
                  : !cell.programme
                    ? 'var(--text3)'
                    : past && prefs.dimPast
                      ? 'rgba(255,255,255,0.42)'
                      : 'rgba(255,255,255,0.92)',
                fontSize: 12,
                fontWeight: activeCell ? 700 : 500,
                lineHeight: 1.2,
                border: activeCell ? '1.5px solid var(--focus)' : '1px solid rgba(255,255,255,0.04)',
              }}
            >
              {progFrac > 0 && (
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: `${Math.round(progFrac * 100)}%`,
                    background: 'rgba(255, 255, 255, 0.08)',
                    pointerEvents: 'none',
                  }}
                />
              )}
              <span
                style={{
                  position: 'relative',
                  zIndex: 1,
                  display: '-webkit-box',
                  WebkitLineClamp: prefs.twoLineTitles ? 2 : 1,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {cell.title}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});

/**
 * Matches Android TV TvGuideScreen:
 * - Top 36%: 16:9 Live Preview slot on the left + focused channel/programme details on the right.
 * - Bottom 64%: Pinned channel column + 30-min EPG timeline grid with live now marker.
 * - 3-step drawer: 0 = Guide fullscreen, 1 = Groups slide in, 2 = Menu rail + Groups slide in.
 */
export function TvGuideScreen({
  active,
  avPlayActive = false,
  playlist,
  groups,
  selectedGroupId,
  channels,
  guide,
  epgMap,
  favourites,
  playingChannel,
  menuLevel,
  resolution,
  prefs,
  previewSlotRef,
  onMenuLevelChange,
  onSelectGroup,
  onSelectSection,
  onPreviewChannel,
  onOpenFullscreen,
  onToggleFavourite,
  onRenameChannel,
  onOpenCatchup,
  onPlayPast,
  onBackAtMenu,
  onOpenAddPlaylist,
}: Props) {
  const playlistName = playlist?.name ?? '';
  const [focusedRowIndex, setFocusedRowIndex] = useState(() => {
    if (!playingChannel || channels.length === 0) return 0;
    const idx = channels.findIndex((c) => c.id === playingChannel.id);
    return idx >= 0 ? idx : 0;
  });
  const [selectedCellIndex, setSelectedCellIndex] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [windowStart, setWindowStart] = useState(() => alignHalfHour(Date.now() - HALF_HOUR_MS));
  const [menuChannel, setMenuChannel] = useState<Channel | null>(null);
  const [renameTarget, setRenameTarget] = useState<Channel | null>(null);

  const railRef = useRef<HTMLElement | null>(null);
  const emptyRef = useRef<HTMLButtonElement | null>(null);
  const groupsRef = useRef<HTMLDivElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const focusedRowIndexRef = useRef(focusedRowIndex);
  focusedRowIndexRef.current = focusedRowIndex;
  const heldOkRef = useRef(createHeldOkState());
  const heldLeft = useRef(createHeldKey()).current;
  const favSet = useMemo(() => new Set(favourites), [favourites]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const windowEnd = windowStart + SLOT_COUNT * HALF_HOUR_MS;
  // Where the timeline starts by default (half an hour before now); Left goes back to it before opening groups.
  const homeWindowStart = alignHalfHour(nowMs - HALF_HOUR_MS);

  // Keep focusedRowIndex valid when group changes, highlighting currently playing channel if present.
  useEffect(() => {
    if (channels.length === 0) {
      focusedRowIndexRef.current = 0;
      setFocusedRowIndex(0);
      return;
    }
    const playIdx = playingChannel ? channels.findIndex((c) => c.id === playingChannel.id) : -1;
    const nextIdx = playIdx >= 0 ? playIdx : 0;
    focusedRowIndexRef.current = nextIdx;
    setFocusedRowIndex(nextIdx);
    setSelectedCellIndex(null);
  }, [selectedGroupId, channels.length, playingChannel?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus restoration between menuLevel 0 (guide row), 1 (groups), and 2 (main rail).
  useEffect(() => {
    if (!active) return;
    const t = window.setTimeout(() => {
      if (menuLevel === 2) {
        const tvBtn = railRef.current?.querySelector<HTMLElement>('[data-nav-id="live"]');
        tvBtn?.focus();
      } else if (menuLevel === 1) {
        groupsRef.current?.focus();
      } else {
        // An empty group has its button instead of the list.
        (rowsRef.current ?? emptyRef.current)?.focus({ preventScroll: true });
      }
    }, 65);
    return () => window.clearTimeout(t);
  }, [active, menuLevel, selectedGroupId, channels.length === 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusedChannel = channels[focusedRowIndex] ?? playingChannel ?? channels[0] ?? null;
  const focusedCells = useMemo(
    () => buildRowCells(focusedChannel ? guide.get(guideKey(focusedChannel)) : undefined, windowStart, windowEnd),
    [focusedChannel, guide, windowEnd, windowStart],
  );
  const defaultNowIdx = useMemo(() => {
    const idx = focusedCells.findIndex((c) => c.startMs <= nowMs && c.stopMs > nowMs);
    if (idx >= 0) return idx;
    const progIdx = focusedCells.findIndex((c) => Boolean(c.programme));
    return progIdx >= 0 ? progIdx : 0;
  }, [focusedCells, nowMs]);
  const clampedCellIdx = Math.min(Math.max(0, selectedCellIndex ?? defaultNowIdx), Math.max(0, focusedCells.length - 1));
  const focusedCell = focusedCells[clampedCellIdx] ?? null;
  const focusedProgramme =
    focusedCell?.programme ?? (focusedChannel ? epgMap.get(guideKey(focusedChannel))?.now : undefined);

  const shiftOffset =
    menuLevel === 2 ? TV_RAIL_EXPANDED + GROUPS_WIDTH : menuLevel === 1 ? GROUPS_WIDTH : 0;

  const nowFraction = Math.min(1, Math.max(0, (nowMs - windowStart) / (windowEnd - windowStart)));
  const activeGroupName = groups.find((g) => g.id === selectedGroupId)?.name ?? 'All Channels';
  const dateHeader = `${new Date(nowMs).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, ${formatSlotTime(nowMs)}`;

  const handleRowOk = (ch: Channel, programme?: Programme) => {
    if (programme && programme.stopMs <= nowMs && ch.catchupDays && nowMs - programme.startMs < ch.catchupDays * 86_400_000) {
      onPlayPast(ch, programme);
    } else if (playingChannel?.id === ch.id) {
      onOpenFullscreen(ch);
    } else {
      onPreviewChannel(ch);
    }
  };

  const focusRows = () => window.setTimeout(() => rowsRef.current?.focus({ preventScroll: true }), 40);
  // The Magic Remote's click: the row it points at.
  const pickRef = useRef<(i: number) => void>(() => {});
  pickRef.current = (i) => {
    if (menuLevel > 0) {
      onMenuLevelChange(0);
      return;
    }
    setFocusedRowIndex(i);
    setSelectedCellIndex(null);
    if (channels[i]) handleRowOk(channels[i]);
  };
  const pickRow = useCallback((i: number) => pickRef.current(i), []);

  const held = heldOkHandlers(
    heldOkRef.current,
    () => {
      if (menuLevel > 0) onMenuLevelChange(0);
      else if (focusedChannel) handleRowOk(focusedChannel, selectedCellIndex === null ? undefined : focusedCell?.programme);
    },
    () => {
      if (menuLevel === 0 && !menuChannel && !renameTarget) setMenuChannel(focusedChannel);
    },
  );

  const onRowsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (menuLevel !== 0 || menuChannel || renameTarget) return;
    if (isOkKey(e)) {
      held.onKeyDown(e);
      return;
    }
    // Menu / Info / Play-pause open the highlighted channel's options, like a held OK.
    const action = mapRemoteKey(e.nativeEvent);
    if (action === 'MENU' || action === 'INFO' || action === 'PLAY_PAUSE') {
      e.preventDefault();
      e.stopPropagation();
      setMenuChannel(focusedChannel);
      return;
    }
    if (e.keyCode === 40) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedCellIndex(null);
      const step = heldStep(channels.length);
      setFocusedRowIndex((i) => Math.min(channels.length - 1, i + step));
    } else if (e.keyCode === 38) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedCellIndex(null);
      const step = heldStep(channels.length);
      setFocusedRowIndex((i) => Math.max(0, i - step));
    } else if (e.keyCode === 39) {
      e.preventDefault();
      e.stopPropagation();
      if (clampedCellIdx < focusedCells.length - 1) {
        setSelectedCellIndex(clampedCellIdx + 1);
      } else {
        // Later in time: the last block stays highlighted.
        setWindowStart((w) => w + HALF_HOUR_MS);
        setSelectedCellIndex(Number.MAX_SAFE_INTEGER);
      }
    } else if (e.keyCode === 37) {
      e.preventDefault();
      e.stopPropagation();
      if (heldLeft.done()) return;
      const atNow = windowStart <= homeWindowStart;
      const toFirst = () => {
        setSelectedCellIndex(null);
        setFocusedRowIndex(0);
      };
      if (atNow && isKeyRepeat()) {
        heldLeft.press(toFirst);
      } else if (clampedCellIdx > 0) {
        setSelectedCellIndex(clampedCellIdx - 1);
        if (atNow) heldLeft.press(toFirst);
      } else if (!atNow) {
        // Back in time towards now, then Left opens the groups.
        setWindowStart((w) => Math.max(homeWindowStart, w - HALF_HOUR_MS));
        setSelectedCellIndex(0);
      } else {
        // Held: the first channel. Short: the groups (on release, so a held key does not open them).
        heldLeft.press(toFirst, () => onMenuLevelChange(1));
      }
    } else if (isBackKey(e)) {
      // Samsung: Back opens the groups, then the menu, then asks to leave.
      e.preventDefault();
      e.stopPropagation();
      onMenuLevelChange(1);
    }
  };

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: avPlayActive ? 'transparent' : 'var(--bg)' }}>
      {/* Slide-in Menu Rail (Level 2) + Groups Panel (Level 1 & 2) */}
      {menuLevel >= 1 && (
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            bottom: 0,
            zIndex: 25,
            display: 'flex',
            background: 'var(--surface)',
            borderRight: '1px solid var(--divider)',
          }}
        >
          {menuLevel === 2 && (
            <TvRail
              selected="live"
              expandedAlways
              railRef={railRef}
              onSelect={onSelectSection}
              onRight={() => onMenuLevelChange(1)}
            />
          )}

          {/* Groups List */}
          <div
            style={{
              width: GROUPS_WIDTH,
              height: '100%',
              background: 'var(--bg)',
              borderRight: '1px solid var(--divider)',
              display: 'flex',
              flexDirection: 'column',
              padding: '16px 8px 16px 16px',
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 700, padding: '0 10px 10px', color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {playlistName || 'Channels'}
            </div>
            <GroupList
              groups={groups}
              selectedId={selectedGroupId}
              listRef={groupsRef}
              onSettle={onSelectGroup}
              onEnter={(id) => {
                onSelectGroup(id);
                onMenuLevelChange(0);
              }}
              onLeft={() => onMenuLevelChange(2)}
              // Samsung: Back goes on to the menu, and there asks to leave.
              onBack={() => (menuLevel === 1 ? onMenuLevelChange(2) : onBackAtMenu())}
            />
          </div>
        </div>
      )}

      {/* Main Guide Surface (shifts smoothly right when Groups / Menu open) */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          transform: `translateX(${shiftOffset}px)`,
          transition: 'transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
      >
        {/* Top 36%: 16:9 Live Preview Slot + Focused Programme Details */}
        <div
          style={{
            height: '36%',
            minHeight: 190,
            padding: '14px 24px 10px 20px',
            display: 'flex',
            gap: 20,
            alignItems: 'stretch',
          }}
        >
          {/* Measured slot where single LiveVideoPlayer sits during Guide */}
          {prefs.showPreview && (
            <div
              ref={previewSlotRef}
              onClick={() => playingChannel && onOpenFullscreen(playingChannel)}
              style={{
                height: '100%',
                // 16:9 of the row's height (36 % of a 16:9 screen less its padding); 2022 TVs do not know aspect-ratio.
                width: 'calc(36% - 27px)',
                borderRadius: 10,
                overflow: 'hidden',
                background: avPlayActive ? 'transparent' : '#000',
                border: '1px solid var(--divider)',
                flexShrink: 0,
                cursor: playingChannel ? 'pointer' : 'default',
              }}
            >
              {!playingChannel && playlist && <PlaylistCard playlist={playlist} />}
            </div>
          )}

          {/* Right: Programme & Channel Details */}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '2px 0' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 16 }}>
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 600,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {focusedProgramme?.title ?? 'No information'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text3)', whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {playlistName ? `${playlistName} · ` : ''}
                  {activeGroupName}
                </div>
              </div>

              {focusedProgramme && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 13, color: 'var(--text2)' }}>
                  <span>
                    {formatSlotTime(focusedProgramme.startMs)} – {formatSlotTime(focusedProgramme.stopMs)}
                  </span>
                  {focusedProgramme.startMs <= nowMs && focusedProgramme.stopMs > nowMs && (
                    <div style={{ width: 120, height: 3, borderRadius: 99, background: 'rgba(255,255,255,0.16)', overflow: 'hidden' }}>
                      <div
                        style={{
                          width: `${Math.round(((nowMs - focusedProgramme.startMs) / Math.max(1, focusedProgramme.stopMs - focusedProgramme.startMs)) * 100)}%`,
                          height: '100%',
                          background: 'var(--primary)',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {focusedProgramme?.description && (
                <div
                  style={{
                    fontSize: 13,
                    color: 'var(--text2)',
                    lineHeight: 1.4,
                    display: '-webkit-box',
                    WebkitLineClamp: 2,
                    WebkitBoxOrient: 'vertical',
                    overflow: 'hidden',
                  }}
                >
                  {focusedProgramme.description}
                </div>
              )}
            </div>

            {focusedChannel && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text2)' }}>
                <span style={{ color: 'var(--text3)', fontWeight: 600 }}>{focusedChannel.number}</span>
                <ChannelLogo name={focusedChannel.name} logo={focusedChannel.logo} size={24} radius={6} />
                <span style={{ fontWeight: 600, color: 'var(--text)' }}>{focusedChannel.name}</span>
                {playingChannel?.id === focusedChannel.id && resolution && (
                  <span style={{ border: '1px solid var(--divider)', borderRadius: 4, padding: '1px 6px', fontSize: 11 }}>
                    {resolution}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bottom 64%: EPG Time-Slot Grid */}
        {channels.length === 0 ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, background: avPlayActive ? 'var(--bg)' : undefined }}>
            <div style={{ fontSize: 18, fontWeight: 600 }}>No channels in this group</div>
            <button
              ref={emptyRef}
              type="button"
              onKeyDown={(e) => {
                // Left opens the groups, as on a channel: an empty group is no dead end.
                if (menuLevel !== 0 || e.keyCode !== 37) return;
                e.preventDefault();
                e.stopPropagation();
                onMenuLevelChange(1);
              }}
              onClick={onOpenAddPlaylist}
              className="tv-focusable tv-pill-focus"
              style={{
                background: 'var(--primary)',
                color: 'var(--on-primary)',
                border: 'none',
                borderRadius: 999,
                padding: '10px 22px',
                fontSize: 15,
                fontWeight: 700,
              }}
            >
              + Add Playlist
            </button>
          </div>
        ) : (
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', paddingLeft: 12, paddingRight: 16, background: avPlayActive ? 'var(--bg)' : undefined }}>
            {/* Timeline Header */}
            <div style={{ height: 32, display: 'flex', alignItems: 'center', borderBottom: '1px solid var(--divider)', flexShrink: 0 }}>
              <div style={{ width: CHANNEL_COL, minWidth: CHANNEL_COL, paddingLeft: 8, fontSize: 12, fontWeight: 600, color: 'var(--accent-text)' }}>
                {dateHeader}
              </div>
              <div style={{ flex: 1, position: 'relative', height: '100%', display: 'flex' }}>
                {Array.from({ length: SLOT_COUNT }).map((_, i) => (
                  <div
                    key={i}
                    style={{
                      flex: 1,
                      fontSize: 12,
                      color: 'var(--text3)',
                      display: 'flex',
                      alignItems: 'center',
                      paddingLeft: 8,
                      borderLeft: '1px solid rgba(255,255,255,0.06)',
                    }}
                  >
                    {formatSlotTime(windowStart + i * HALF_HOUR_MS)}
                  </div>
                ))}
                {/* Now indicator dot in header */}
                <div
                  style={{
                    position: 'absolute',
                    left: `${nowFraction * 100}%`,
                    top: 4,
                    bottom: 0,
                    width: 2,
                    background: 'var(--accent-text)',
                  }}
                />
              </div>
            </div>

            {/* Channel & Programme Rows */}
            <DrawnList
              label="TV guide"
              count={channels.length}
              rowHeight={ROW_HEIGHT}
              index={focusedRowIndex}
              listRef={rowsRef}
              wheel={active}
              onWheelStep={(d) => {
                if (menuLevel !== 0 || menuChannel || renameTarget) return;
                setSelectedCellIndex(null);
                setFocusedRowIndex((i) => Math.max(0, Math.min(channels.length - 1, i + d)));
              }}
              onKeyDown={onRowsKeyDown}
              onKeyUp={(e) => {
                if (e.keyCode === 37) heldLeft.release();
                held.onKeyUp(e);
              }}
              onBlur={(e) => {
                heldLeft.cancel();
                held.onBlur(e);
              }}
              style={{ paddingTop: 4, opacity: menuLevel >= 2 ? 0.45 : menuLevel === 1 ? 0.62 : 1, transition: 'opacity 180ms ease' }}
              row={(i) => {
                const ch = channels[i];
                const highlighted = menuLevel === 0 && i === focusedRowIndex;
                return (
                  <GuideRow
                    key={ch.id}
                    index={i}
                    channel={ch}
                    programmes={guide.get(guideKey(ch))}
                    windowStart={windowStart}
                    nowMs={nowMs}
                    prefs={prefs}
                    playing={playingChannel?.id === ch.id}
                    highlighted={highlighted}
                    cell={highlighted ? clampedCellIdx : -1}
                    onPick={pickRow}
                  />
                );
              }}
            >
              {/* Live vertical timeline marker */}
              {prefs.showNowLine && (
                <div
                  style={{
                    position: 'absolute',
                    left: `calc(${CHANNEL_COL}px + (100% - ${CHANNEL_COL}px) * ${nowFraction})`,
                    top: 0,
                    bottom: 0,
                    width: 1.5,
                    background: 'rgba(195, 180, 234, 0.55)',
                    pointerEvents: 'none',
                    zIndex: 4,
                  }}
                />
              )}
            </DrawnList>
          </div>
        )}
      </div>

      {menuChannel && (
        <TvOptionsMenu
          title={menuChannel.name}
          subtitle={`Ch ${menuChannel.number}`}
          items={[
            {
              id: 'watch',
              label: 'Watch',
              icon: Play,
              onClick: () => onOpenFullscreen(menuChannel),
            },
            ...(menuChannel.catchupDays
              ? [{ id: 'catchup', label: 'Catch-up', icon: History, onClick: () => onOpenCatchup(menuChannel) } satisfies TvMenuItem]
              : []),
            ...(onToggleFavourite
              ? [
                  {
                    id: 'fav',
                    label: favSet.has(menuChannel.id) ? 'Remove from My list' : 'Add to My list',
                    icon: Heart,
                    onClick: () => onToggleFavourite(menuChannel.id),
                  } satisfies TvMenuItem,
                ]
              : []),
            ...(prefs.namesEditor && onRenameChannel
              ? [
                  {
                    id: 'rename',
                    label: 'Rename channel',
                    icon: Edit2,
                    onClick: () => setRenameTarget(menuChannel),
                  } satisfies TvMenuItem,
                ]
              : []),
          ]}
          onDismiss={() => {
            setMenuChannel(null);
            focusRows();
          }}
        />
      )}

      {renameTarget && (
        <SettingsTextDialog
          title="Rename channel"
          initialValue={renameTarget.name}
          hint="Leave empty for the original name"
          onCancel={() => {
            setRenameTarget(null);
            focusRows();
          }}
          onSave={(val) => {
            onRenameChannel?.(renameTarget, val);
            setRenameTarget(null);
            focusRows();
          }}
        />
      )}
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { guideKey, type GuideIndex, type NowNextLookup } from '../services/guide';
import { heldStep } from '../services/heldKeys';
import { isOkKey } from '../services/heldOk';
import { isBackKey } from '../services/tizen';
import type { Channel, Programme, ScreenTab } from '../types';
import { ChannelLogo } from './ChannelLogo';
import { DrawnList, GroupList } from './DrawnList';
import type { GuideGroupItem } from './TvGuideScreen';
import { TvRail } from './TvRail';

interface Props {
  playingChannel: Channel;
  channels: Channel[];
  groups: GuideGroupItem[];
  selectedGroupId: string;
  guide: GuideIndex;
  epgMap: NowNextLookup;
  showPrograms?: boolean;
  listAutoplay?: boolean;
  listStay?: boolean;
  onSelectGroup: (groupId: string) => void;
  onSelectChannel: (ch: Channel) => void;
  /** A programme that is over, on a channel with an archive. */
  onPlayPast: (ch: Channel, programme: Programme) => void;
  onSelectSection: (section: ScreenTab) => void;
  onClose: () => void;
  onInteraction: () => void;
}

const ROW_HEIGHT = 55;
const HOUR = 3_600_000;

function formatProgTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatDayHeading(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

/**
 * Fullscreen Left-key Channels + Programmes overlay copying Android TV's ChannelSheet (PlayerUi.kt):
 *  - listLevel 0: Channels list (left) + highlighted channel's Programmes schedule (right)
 *  - listLevel 1: Groups list + Channels list
 *  - listLevel 2: Expanded Menu Rail + Groups list
 */
export function ChannelsSheet({
  playingChannel,
  channels,
  groups,
  selectedGroupId,
  guide,
  epgMap,
  showPrograms = true,
  listAutoplay = false,
  listStay = false,
  onSelectGroup,
  onSelectChannel,
  onPlayPast,
  onSelectSection,
  onClose,
  onInteraction,
}: Props) {
  const initialIdx = Math.max(
    0,
    channels.findIndex((c) => c.id === playingChannel.id),
  );
  const [listLevel, setListLevel] = useState<0 | 1 | 2>(0);
  const [focusedChIdx, setFocusedChIdx] = useState(initialIdx);
  const highlightedChannel = channels[focusedChIdx] ?? playingChannel;
  // The programmes on the right follow once the highlight rests.
  const [shownChannel, setShownChannel] = useState<Channel>(highlightedChannel);
  useEffect(() => {
    const t = window.setTimeout(() => setShownChannel(highlightedChannel), 160);
    return () => window.clearTimeout(t);
  }, [highlightedChannel]);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const menuRailRef = useRef<HTMLElement | null>(null);
  const groupsRef = useRef<HTMLDivElement | null>(null);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  const firstProgRef = useRef<HTMLButtonElement | null>(null);
  const airProgRef = useRef<HTMLButtonElement | null>(null);

  // Sync highlighted channel when active group or playing channel changes.
  useEffect(() => {
    const idx = channels.findIndex((c) => c.id === playingChannel.id);
    setFocusedChIdx(idx >= 0 ? idx : 0);
  }, [selectedGroupId, channels, playingChannel]);

  // Settings > Appearance > Player > Channels list > Autoplay channels (700ms settle).
  useEffect(() => {
    if (!listAutoplay || highlightedChannel.id === playingChannel.id) return;
    const t = window.setTimeout(() => {
      onSelectChannel(highlightedChannel);
    }, 700);
    return () => window.clearTimeout(t);
  }, [highlightedChannel, listAutoplay, onSelectChannel, playingChannel.id]);

  // Restore focus cleanly across listLevel transitions (0 = channels, 1 = groups, 2 = menu).
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (listLevel === 2) {
        menuRailRef.current?.querySelector<HTMLElement>('[data-nav-id="live"]')?.focus();
      } else if (listLevel === 1) {
        groupsRef.current?.focus();
      } else {
        rowsRef.current?.focus({ preventScroll: true });
      }
    }, 65);
    return () => window.clearTimeout(t);
  }, [listLevel, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeGroupName = groups.find((g) => g.id === selectedGroupId)?.name ?? 'Channels';
  // The channel's programmes with day headings (a day back, or as far as its archive goes; a day and a half ahead).
  const nowMs = Math.floor(Date.now() / 60_000) * 60_000;
  const channelProgrammes = useMemo(() => {
    const back = shownChannel.catchup && shownChannel.catchupDays ? shownChannel.catchupDays * 24 : 24;
    const matched = (guide.get(guideKey(shownChannel)) ?? []).filter((p) => p.stopMs >= nowMs - back * HOUR && p.startMs <= nowMs + 36 * HOUR);

    const rows: Array<{ type: 'day'; label: string } | { type: 'prog'; prog: Programme }> = [];
    let lastDay = '';
    for (const p of matched) {
      const dayLabel = formatDayHeading(p.startMs);
      if (dayLabel !== lastDay) {
        rows.push({ type: 'day', label: dayLabel });
        lastDay = dayLabel;
      }
      rows.push({ type: 'prog', prog: p });
    }
    return rows;
  }, [guide, nowMs, shownChannel]);

  useEffect(() => {
    setStatusNote(null);
    const t = window.setTimeout(() => {
      airProgRef.current?.scrollIntoView({ block: 'center' });
    }, 40);
    return () => window.clearTimeout(t);
  }, [shownChannel.id]);

  const pick = (ch: Channel) => {
    onSelectChannel(ch);
    if (!listStay) onClose();
  };

  const handleBackKey = () => {
    onInteraction();
    if (listLevel > 0) {
      setListLevel((l) => (l === 2 ? 1 : 0));
    } else {
      onClose();
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 42,
        display: 'flex',
        pointerEvents: 'auto',
      }}
    >
      {/* Horizontal dark gradient scrim (live TV remains visible on the right) */}
      <div
        onClick={onClose}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          background:
            'linear-gradient(90deg, rgba(12,11,15,0.95) 0%, rgba(12,11,15,0.84) 46%, rgba(12,11,15,0.42) 78%, rgba(12,11,15,0.18) 100%)',
        }}
      />

      {/* Side Panels Stack */}
      <div
        onKeyDown={(e) => {
          onInteraction();
          if (isBackKey(e)) {
            e.preventDefault();
            e.stopPropagation();
            handleBackKey();
          }
        }}
        style={{
          position: 'relative',
          zIndex: 1,
          height: '100%',
          display: 'flex',
        }}
      >
        {/* Menu Rail (listLevel === 2) */}
        {listLevel === 2 && (
          <div style={{ height: '100%', borderRight: '1px solid var(--divider)', background: 'rgba(22, 20, 26, 0.96)' }}>
            <TvRail
              selected="live"
              expandedAlways
              railRef={menuRailRef}
              onSelect={onSelectSection}
              onRight={() => setListLevel(1)}
            />
          </div>
        )}

        {/* Groups Column (listLevel >= 1) */}
        {listLevel >= 1 && (
          <div
            style={{
              width: 240,
              height: '100%',
              background: 'rgba(18, 17, 21, 0.92)',
              borderRight: '1px solid var(--divider)',
              display: 'flex',
              flexDirection: 'column',
              padding: '26px 10px 18px',
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text2)', padding: '0 12px 12px' }}>Groups</div>
            <GroupList
              groups={groups}
              selectedId={selectedGroupId}
              listRef={groupsRef}
              onInteraction={onInteraction}
              onSettle={onSelectGroup}
              onEnter={(id) => {
                onSelectGroup(id);
                setListLevel(0);
              }}
              onLeft={() => setListLevel(2)}
            />
          </div>
        )}

        {/* Channels Column (listLevel < 2) */}
        {listLevel < 2 && (
          <div
            style={{
              width: 330,
              height: '100%',
              background: 'rgba(18, 17, 21, 0.88)',
              borderRight: '1px solid rgba(255,255,255,0.08)',
              display: 'flex',
              flexDirection: 'column',
              padding: '26px 10px 18px',
            }}
          >
            <div
              style={{
                fontSize: 16,
                fontWeight: 600,
                color: 'var(--text2)',
                padding: '0 14px 12px',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {activeGroupName}
            </div>

            {channels.length === 0 ? (
              <div style={{ fontSize: 14, color: 'var(--text3)', padding: '8px 14px' }}>No channels in this group.</div>
            ) : (
              <DrawnList
                label="Channels"
                count={channels.length}
                rowHeight={ROW_HEIGHT}
                index={focusedChIdx}
                listRef={rowsRef}
                onFocus={onInteraction}
                // Magic Remote wheel: one channel per notch.
                onWheelStep={(d) => {
                  onInteraction();
                  setFocusedChIdx((i) => Math.max(0, Math.min(channels.length - 1, i + d)));
                }}
                onKeyDown={(e) => {
                  const step = heldStep(channels.length);
                  if (e.keyCode === 40) setFocusedChIdx((i) => Math.min(channels.length - 1, i + step));
                  else if (e.keyCode === 38) setFocusedChIdx((i) => Math.max(0, i - step));
                  else if (e.keyCode === 39) (airProgRef.current ?? firstProgRef.current)?.focus();
                  else if (e.keyCode === 37) setListLevel(1);
                  else if (isOkKey(e)) {
                    if (!e.repeat) pick(highlightedChannel);
                  } else return;
                  onInteraction();
                  e.preventDefault();
                  e.stopPropagation();
                }}
                row={(i) => {
                  const ch = channels[i];
                  const isPlaying = ch.id === playingChannel.id;
                  const nowTitle = epgMap.get(guideKey(ch))?.now?.title;
                  return (
                    <div
                      key={ch.id}
                      role="option"
                      aria-selected={isPlaying}
                      data-row
                      data-hl={i === focusedChIdx}
                      onClick={() => {
                        setFocusedChIdx(i);
                        pick(ch);
                      }}
                      className="tv-list-row"
                      style={{
                        height: ROW_HEIGHT - 3,
                        marginBottom: 3,
                        padding: '6px 12px',
                        borderRadius: 12,
                        background: isPlaying ? 'rgba(164, 143, 216, 0.14)' : 'transparent',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                      }}
                    >
                      <span className="tv-row-dim" style={{ width: 38, fontSize: 13, color: 'var(--text3)', flexShrink: 0 }}>
                        {ch.number}
                      </span>
                      <ChannelLogo name={ch.name} logo={ch.logo} size={32} radius={7} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: 15,
                            fontWeight: isPlaying ? 600 : 500,
                            color: isPlaying ? 'var(--accent-text)' : 'var(--text)',
                            whiteSpace: 'nowrap',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                          }}
                        >
                          {ch.name}
                        </div>
                        {showPrograms && nowTitle && (
                          <div
                            className="tv-row-dim"
                            style={{
                              fontSize: 12,
                              color: 'var(--text2)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              marginTop: 1,
                            }}
                          >
                            {nowTitle}
                          </div>
                        )}
                      </div>
                      {isPlaying && <Volume2 size={17} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />}
                    </div>
                  );
                }}
                style={{ padding: 2 }}
              />
            )}
          </div>
        )}

        {/* Programmes Schedule Column (beside Channels when listLevel === 0) */}
        {listLevel === 0 && (
          <div
            style={{
              width: 340,
              height: '100%',
              background: 'rgba(18, 17, 21, 0.72)',
              borderRight: '1px solid rgba(255,255,255,0.06)',
              display: 'flex',
              flexDirection: 'column',
              padding: '26px 12px 18px',
            }}
          >
            <div style={{ padding: '0 12px' }}>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 600,
                  color: 'var(--text)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {shownChannel.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                Channel {shownChannel.number} · Programmes
              </div>
            </div>

            {statusNote && (
              <div style={{ margin: '10px 12px 0', fontSize: 12, color: 'var(--accent-text)' }}>
                {statusNote}
              </div>
            )}

            <div className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', marginTop: 12, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {channelProgrammes.length === 0 ? (
                <div style={{ fontSize: 14, color: 'var(--text3)', padding: '6px 12px' }}>
                  No guide information for this channel.
                </div>
              ) : (
                channelProgrammes.map((row, i) => {
                  if (row.type === 'day') {
                    return (
                      <div
                        key={`day-${i}`}
                        style={{
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--accent-text)',
                          padding: '10px 12px 4px',
                        }}
                      >
                        {row.label}
                      </div>
                    );
                  }
                  const p = row.prog;
                  const onAir = p.startMs <= nowMs && p.stopMs > nowMs;
                  const past = p.stopMs <= nowMs;
                  const isFirstProg = i === channelProgrammes.findIndex((r) => r.type === 'prog');

                  return (
                    <button
                      key={`prog-${p.startMs}-${i}`}
                      ref={(el) => {
                        if (onAir) airProgRef.current = el;
                        if (isFirstProg) firstProgRef.current = el;
                      }}
                      type="button"
                      onFocus={onInteraction}
                      onClick={() => {
                        if (onAir) {
                          onSelectChannel(shownChannel);
                          onClose();
                        } else if (past && shownChannel.catchupDays) {
                          onPlayPast(shownChannel, p);
                        } else if (past) {
                          setStatusNote('Programme already ended');
                        } else {
                          setStatusNote(`Starts at ${formatProgTime(p.startMs)}`);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.keyCode === 37) {
                          e.preventDefault();
                          e.stopPropagation();
                          rowsRef.current?.focus({ preventScroll: true });
                        }
                      }}
                      className="tv-focusable tv-row-focus"
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: 12,
                        border: 'none',
                        background: onAir ? 'rgba(255,255,255,0.08)' : 'transparent',
                        opacity: past ? 0.58 : 1,
                        textAlign: 'left',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        flexShrink: 0,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text2)' }}>
                          {formatProgTime(p.startMs)} – {formatProgTime(p.stopMs)}
                        </span>
                        {onAir && (
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              color: 'var(--on-primary)',
                              background: 'var(--primary)',
                              borderRadius: 4,
                              padding: '1px 5px',
                            }}
                          >
                            LIVE
                          </span>
                        )}
                      </div>
                      <div
                        style={{
                          fontSize: 14,
                          fontWeight: onAir ? 600 : 500,
                          color: 'var(--text)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {p.title}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

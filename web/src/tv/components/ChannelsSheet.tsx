import { useEffect, useMemo, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { heldStep } from '../services/heldKeys';
import { byPointer, usePointer } from '../services/pointer';
import { useRows } from '../services/rows';
import { moveFocusInList } from '../services/spatialNav';
import type { Channel, NowNextEpg, Programme, ScreenTab } from '../types';
import { ChannelLogo } from './ChannelLogo';
import type { GuideGroupItem } from './TvGuideScreen';
import { TvRail } from './TvRail';

interface Props {
  playingChannel: Channel;
  channels: Channel[];
  groups: GuideGroupItem[];
  selectedGroupId: string;
  programmes: Programme[];
  epgMap: Map<string, NowNextEpg>;
  showPrograms?: boolean;
  listAutoplay?: boolean;
  listStay?: boolean;
  onSelectGroup: (groupId: string) => void;
  onSelectChannel: (ch: Channel) => void;
  onSelectSection: (section: ScreenTab) => void;
  /** Past programmes play from the archive; without it they only say when they were. */
  onPlayCatchup?: (ch: Channel, p: Programme) => void;
  onClose: () => void;
  onInteraction: () => void;
}

const ROW = 55;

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
  programmes,
  epgMap,
  showPrograms = true,
  listAutoplay = false,
  listStay = false,
  onSelectGroup,
  onSelectChannel,
  onSelectSection,
  onPlayCatchup,
  onClose,
  onInteraction,
}: Props) {
  const initialIdx = Math.max(
    0,
    channels.findIndex((c) => c.id === playingChannel.id),
  );
  const [listLevel, setListLevel] = useState<0 | 1 | 2>(0);
  const [focusedChIdx, setFocusedChIdx] = useState(initialIdx);
  const focusedNow = useRef(focusedChIdx);
  focusedNow.current = focusedChIdx;
  const [highlightedChannel, setHighlightedChannel] = useState<Channel>(
    () => channels[initialIdx] ?? playingChannel,
  );
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const pointer = usePointer();
  const rows = useRows(channels.length, ROW);

  const menuRailRef = useRef<HTMLElement | null>(null);
  const groupRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const channelRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const firstProgRef = useRef<HTMLButtonElement | null>(null);
  const airProgRef = useRef<HTMLButtonElement | null>(null);
  const groupFocusTimerRef = useRef<number | null>(null);

  // Sync highlighted channel when active group or playing channel changes.
  useEffect(() => {
    const idx = channels.findIndex((c) => c.id === playingChannel.id);
    const nextIdx = idx >= 0 ? idx : 0;
    setFocusedChIdx(nextIdx);
    setHighlightedChannel(channels[nextIdx] ?? playingChannel);
    if (!byPointer() || idx < 0) rows.show(nextIdx);
  }, [selectedGroupId, channels, playingChannel]); // eslint-disable-line react-hooks/exhaustive-deps

  // Settings > Appearance > Player > Channels list > Autoplay channels (700ms settle).
  useEffect(() => {
    if (!listAutoplay || !highlightedChannel || highlightedChannel.id === playingChannel.id) return;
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
        groupRefs.current.get(selectedGroupId)?.focus();
      } else {
        rows.show(focusedNow.current, { center: true });
        channelRefs.current.get(focusedNow.current)?.focus({ preventScroll: true });
      }
    }, 65);
    return () => window.clearTimeout(t);
  }, [listLevel, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The row the keys stepped to is drawn now.
  useEffect(() => {
    if (listLevel !== 0) return;
    const btn = channelRefs.current.get(focusedChIdx);
    if (btn && document.activeElement !== btn) {
      btn.focus({ preventScroll: true });
    }
    // Not for listLevel: with another group the row of the old number would take the highlight.
  }, [focusedChIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeGroupName = groups.find((g) => g.id === selectedGroupId)?.name ?? 'Channels';
  const step = (d: 1 | -1) => {
    const next = Math.max(0, Math.min(channels.length - 1, focusedChIdx + d * heldStep(channels.length)));
    setFocusedChIdx(next);
    rows.show(next);
  };
  // The highlighted row stays drawn when the list was scrolled away from it: it holds the focus.
  const drawn = Array.from({ length: Math.max(0, rows.to - rows.from) }, (_, i) => rows.from + i);
  if (focusedChIdx < channels.length && (focusedChIdx < rows.from || focusedChIdx >= rows.to)) drawn.push(focusedChIdx);

  // Build sorted programmes + day headers for highlighted channel (last 24h .. next 24h).
  const nowMs = Date.now();
  const channelProgrammes = useMemo(() => {
    const key = highlightedChannel?.epgId;
    if (!key) return [] as Array<{ type: 'day'; label: string } | { type: 'prog'; prog: Programme }>;
    const minStart = nowMs - 24 * 3600_000;
    const maxStart = nowMs + 36 * 3600_000;
    const matched = programmes
      .filter((p) => p.channelEpgId === key && p.stopMs >= minStart && p.startMs <= maxStart)
      .sort((a, b) => a.startMs - b.startMs);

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
  }, [highlightedChannel?.epgId, nowMs, programmes]);

  useEffect(() => {
    setStatusNote(null);
    const t = window.setTimeout(() => {
      airProgRef.current?.scrollIntoView({ block: 'center' });
    }, 40);
    return () => window.clearTimeout(t);
  }, [highlightedChannel?.id]);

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
        top: 0, right: 0, bottom: 0, left: 0,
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
          top: 0, right: 0, bottom: 0, left: 0,
          background:
            'linear-gradient(90deg, rgba(12,11,15,0.95) 0%, rgba(12,11,15,0.84) 46%, rgba(12,11,15,0.42) 78%, rgba(12,11,15,0.18) 100%)',
        }}
      />

      {/* Side Panels Stack */}
      <div
        onKeyDown={(e) => {
          onInteraction();
          if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8 || e.key === 'Escape') {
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
              padding: '26px 10px 18px 18px',
            }}
          >
            <div style={{ fontSize: 15, fontWeight: 600, color: 'var(--text2)', padding: '0 12px 12px' }}>Groups</div>
            <div
              className="no-scrollbar"
              onKeyDown={(e) => {
                if (e.keyCode === 40 || e.keyCode === 38) {
                  e.preventDefault();
                  e.stopPropagation();
                  moveFocusInList(e.currentTarget, e.keyCode === 40 ? 'DOWN' : 'UP');
                }
              }}
              style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 3 }}
            >
              {groups.map((g) => {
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
                      onInteraction();
                      if (byPointer()) return;
                      if (groupFocusTimerRef.current !== null) window.clearTimeout(groupFocusTimerRef.current);
                      groupFocusTimerRef.current = window.setTimeout(() => {
                        if (g.id !== selectedGroupId) onSelectGroup(g.id);
                      }, 320);
                    }}
                    onClick={() => {
                      if (groupFocusTimerRef.current !== null) window.clearTimeout(groupFocusTimerRef.current);
                      onSelectGroup(g.id);
                      setListLevel(0);
                    }}
                    onKeyDown={(e) => {
                      if (e.keyCode === 39) {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectGroup(g.id);
                        setListLevel(0);
                      } else if (e.keyCode === 37) {
                        e.preventDefault();
                        e.stopPropagation();
                        setListLevel(2);
                      }
                    }}
                    className="tv-focusable tv-row-focus"
                    style={{
                      width: '100%',
                      height: 38,
                      padding: '0 12px',
                      borderRadius: 10,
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
              padding: '26px 10px 18px 18px',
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
              {pointer && listLevel === 0 ? (
                <button type="button" className="tv-focusable tv-row-focus tv-line" aria-label="Groups" onClick={() => setListLevel(1)} style={{ maxWidth: '100%', height: 34, margin: '-7px 0 -7px -10px', padding: '0 12px', border: 'none', borderRadius: 999, background: 'rgba(255,255,255,0.08)', fontSize: 15, fontWeight: 600, color: 'var(--text)' }}>☰ {activeGroupName}</button>
              ) : activeGroupName}
            </div>

            {channels.length === 0 ? (
              <div style={{ fontSize: 14, color: 'var(--text3)', padding: '8px 14px' }}>No channels in this group.</div>
            ) : (
              <div ref={rows.list} className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', position: 'relative' }}>
                <div style={{ height: channels.length * ROW }} />
                {drawn.map((realIdx) => {
                  const ch = channels[realIdx];
                  const isPlaying = ch.id === playingChannel.id;
                  const nowTitle = ch.epgId ? epgMap.get(ch.epgId)?.now?.title : undefined;

                  return (
                    <button
                      key={ch.id}
                      ref={(el) => {
                        if (el) channelRefs.current.set(realIdx, el);
                        else channelRefs.current.delete(realIdx);
                      }}
                      type="button"
                      onFocus={() => {
                        onInteraction();
                        setFocusedChIdx(realIdx);
                        setHighlightedChannel(ch);
                      }}
                      onClick={() => {
                        onSelectChannel(ch);
                        if (!listStay) onClose();
                      }}
                      onKeyDown={(e) => {
                        if (e.keyCode === 40) {
                          e.preventDefault();
                          e.stopPropagation();
                          step(1);
                        } else if (e.keyCode === 38) {
                          e.preventDefault();
                          e.stopPropagation();
                          step(-1);
                        } else if (e.keyCode === 39) {
                          e.preventDefault();
                          e.stopPropagation();
                          (airProgRef.current ?? firstProgRef.current)?.focus();
                        } else if (e.keyCode === 37) {
                          e.preventDefault();
                          e.stopPropagation();
                          setListLevel(1);
                        }
                      }}
                      className="tv-focusable tv-row-focus"
                      style={{
                        position: 'absolute',
                        top: realIdx * ROW,
                        left: 0,
                        width: '100%',
                        height: ROW - 3,
                        padding: '6px 12px',
                        borderRadius: 12,
                        border: 'none',
                        background: isPlaying ? 'rgba(164, 143, 216, 0.14)' : 'transparent',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 12,
                        textAlign: 'left',
                      }}
                    >
                      <span className="tv-row-dim" style={{ width: 38, fontSize: 13, color: 'var(--text3)', flexShrink: 0 }}>
                        {ch.number}
                      </span>
                      <ChannelLogo name={ch.name} logo={ch.logo} size={32} radius={7} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div
                          className="tv-row-strong"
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
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Programmes Schedule Column (beside Channels when listLevel === 0) */}
        {listLevel === 0 && highlightedChannel && (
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
                {highlightedChannel.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 2 }}>
                Channel {highlightedChannel.number} · Programmes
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
                          onSelectChannel(highlightedChannel);
                          onClose();
                        } else if (past) {
                          const days = highlightedChannel.catchupDays;
                          if (!onPlayCatchup) setStatusNote('Programme already ended');
                          else if (!days) setStatusNote('Catch-up is not available on this channel');
                          else if (p.startMs < nowMs - days * 24 * 3600_000) setStatusNote("Older than this channel's catch-up");
                          else onPlayCatchup(highlightedChannel, p);
                        } else {
                          setStatusNote(`Starts at ${formatProgTime(p.startMs)}`);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.keyCode === 37) {
                          e.preventDefault();
                          e.stopPropagation();
                          channelRefs.current.get(focusedChIdx)?.focus();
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
                        className="tv-row-strong"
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

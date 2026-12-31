import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchCatchup } from '../services/clients';
import type { GuideIndex } from '../services/guide';
import { moveFocusInList } from '../services/spatialNav';
import { isBackKey } from '../services/tizen';
import type { Channel, Playlist, Programme } from '../types';
import { ChannelLogo } from './ChannelLogo';

interface Props {
  playlist: Playlist;
  channel: Channel;
  guide: GuideIndex;
  /** While a recording plays the list stays loaded behind it, so Back returns to the same row. */
  hidden: boolean;
  onPlay: (programme: Programme) => void;
  onClose: () => void;
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function dayName(ms: number): string {
  const day = new Date(ms).toDateString();
  if (day === new Date().toDateString()) return 'Today';
  if (day === new Date(Date.now() - 86_400_000).toDateString()) return 'Yesterday';
  return new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

/** Past programmes of one channel: days on the left, the chosen day's programmes on the right, newest first. */
export function CatchupPanel({ playlist, channel, guide, hidden, onPlay, onClose }: Props) {
  const [programmes, setProgrammes] = useState<Programme[] | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const daysRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const lastPlayedRef = useRef<string | null>(null);

  useEffect(() => {
    let open = true;
    void fetchCatchup(playlist, channel, guide).then((list) => {
      if (open) setProgrammes([...list].reverse());
    });
    return () => {
      open = false;
    };
    // The list is read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel.id]);

  const days = useMemo(() => {
    const map = new Map<string, Programme[]>();
    for (const p of programmes ?? []) {
      const key = new Date(p.startMs).toDateString();
      const list = map.get(key);
      if (list) list.push(p);
      else map.set(key, [p]);
    }
    return map;
  }, [programmes]);
  const shownDay = day && days.has(day) ? day : (days.keys().next().value ?? null);
  const shown = (shownDay && days.get(shownDay)) || [];

  // The options menu gives the highlight back to the guide row shortly after it closes: take it after that.
  useEffect(() => {
    if (hidden) return;
    const t = window.setTimeout(() => {
      const last = lastPlayedRef.current;
      const row =
        (last ? listRef.current?.querySelector<HTMLElement>(`[data-start="${last}"]`) : null) ??
        listRef.current?.querySelector<HTMLElement>('.tv-focusable') ??
        rootRef.current;
      row?.focus();
      row?.scrollIntoView({ block: 'nearest' });
    }, 90);
    return () => window.clearTimeout(t);
  }, [hidden, programmes]);

  const focusFirst = (list: HTMLElement | null, selector = '.tv-focusable') => {
    list?.querySelector<HTMLElement>(selector)?.focus();
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-modal-scope="catch-up"
      aria-label="Catch-up"
      onKeyDown={(e) => {
        const inDays = daysRef.current?.contains(document.activeElement) ?? false;
        if (isBackKey(e)) onClose();
        else if (e.keyCode === 38 || e.keyCode === 40) {
          moveFocusInList(inDays ? daysRef.current : listRef.current, e.keyCode === 40 ? 'DOWN' : 'UP');
        } else if (e.keyCode === 37) {
          if (!inDays) focusFirst(daysRef.current, '[aria-current="true"]');
        } else if (e.keyCode === 39) {
          if (inDays) focusFirst(listRef.current);
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 28,
        display: hidden ? 'none' : 'flex',
        flexDirection: 'column',
        gap: 18,
        padding: '26px 40px 20px',
        background: 'var(--bg)',
        outline: 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <ChannelLogo name={channel.name} logo={channel.logo} size={40} radius={8} />
        <div style={{ minWidth: 0 }}>
          <h2 style={{ fontSize: 24, fontWeight: 700 }}>Catch-up</h2>
          <div style={{ fontSize: 14, color: 'var(--text2)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {channel.name}
          </div>
        </div>
      </div>

      {programmes === null ? (
        <div style={{ fontSize: 15, color: 'var(--text2)', padding: 8 }}>Loading past programmes…</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 20 }}>
          <div
            ref={daysRef}
            className="no-scrollbar"
            style={{ width: 190, flexShrink: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, padding: 4 }}
          >
            {[...days].map(([key, list]) => (
              <button
                key={key}
                type="button"
                aria-current={key === shownDay}
                onFocus={() => setDay(key)}
                onClick={(e) => {
                  setDay(key);
                  // OK on a day goes to its programmes; the pointer only chooses the day.
                  if (e.detail === 0) window.setTimeout(() => focusFirst(listRef.current), 30);
                }}
                className="tv-focusable tv-row-focus"
                style={{
                  minHeight: 42,
                  padding: '0 14px',
                  borderRadius: 10,
                  border: 'none',
                  background: key === shownDay ? 'var(--raised)' : 'transparent',
                  color: key === shownDay ? 'var(--accent-text)' : 'var(--text)',
                  fontSize: 15,
                  fontWeight: 600,
                  textAlign: 'left',
                  flexShrink: 0,
                }}
              >
                {dayName(list[0].startMs)}
              </button>
            ))}
          </div>
          <div
            key={shownDay}
            ref={listRef}
            className="no-scrollbar"
            style={{ flex: 1, minWidth: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 10px' }}
          >
            {shown.map((p) => (
              <button
                key={p.startMs}
                type="button"
                data-start={p.startMs}
                onClick={() => {
                  lastPlayedRef.current = String(p.startMs);
                  onPlay(p);
                }}
                className="tv-focusable tv-row-focus"
                style={{
                  minHeight: 50,
                  padding: '6px 14px',
                  borderRadius: 10,
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 18,
                  textAlign: 'left',
                  flexShrink: 0,
                }}
              >
                <span className="tv-row-dim" style={{ width: 150, flexShrink: 0, fontSize: 14, color: 'var(--text2)' }}>
                  {time(p.startMs)} – {time(p.stopMs)}
                </span>
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {p.title}
                  </span>
                  {p.description && (
                    <span
                      className="tv-row-dim"
                      style={{ display: 'block', fontSize: 12, color: 'var(--text3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                    >
                      {p.description}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// The groups of the guide, Movies and Shows (TvPlaylistGroups.kt): each playlist by name, the open one with its groups. One element
// takes the focus and draws the highlight itself, and only the rows in view exist: running through 500 groups stays smooth.
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createHeldKey, heldStep, isKeyRepeat } from '../services/heldKeys';
import { isOkKey } from '../services/heldOk';
import { byPointer } from '../services/pointer';
import { useRows } from '../services/rows';
import type { Playlist } from '../types';

export const GROUPS_WIDTH = 224;
/** A group loads once the highlight rests on it this long: not every group that is passed on the way. */
const SETTLE_MS = 320;
const ROW = 38;

export interface TvGroupsHandle {
  /** Puts the highlight on the group in use. */
  focus: () => void;
  has: (el: Element | null) => boolean;
}

interface Props {
  playlists: Playlist[];
  playlist: Playlist | null;
  groups: Array<{ id: string; name: string }>;
  selected: string;
  /** The highlight rests on a group: its content shows beside it. */
  onSettle: (id: string) => void;
  onOpen: (id: string) => void;
  onUsePlaylist: (id: string) => void;
  onLeft: () => void;
  onFocus?: () => void;
}
type Row = { playlist: Playlist; open: boolean } | { group: { id: string; name: string } };

export const TvGroups = forwardRef<TvGroupsHandle, Props>(function TvGroups({ playlists, playlist, groups, selected, onSettle, onOpen, onUsePlaylist, onLeft, onFocus }, ref) {
  const [closed, setClosed] = useState(false);
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const left = useRef(createHeldKey()).current;
  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const pl of playlists.length ? playlists : playlist ? [playlist] : []) {
      const open = pl.id === playlist?.id && !closed;
      out.push({ playlist: pl, open });
      if (open) for (const group of groups) out.push({ group });
    }
    return out;
  }, [playlists, playlist, groups, closed]);
  const inUse = Math.max(0, rows.findIndex((r) => 'group' in r && r.group.id === selected));
  const [mark, setMark] = useState(inUse);
  const { list, show, from, to } = useRows(rows.length, ROW);

  const settle = (index: number) => {
    window.clearTimeout(timer.current);
    const row = rows[index];
    // The pointer crosses groups on its way: there a group opens with a click.
    if (row && 'group' in row && row.group.id !== selected && !byPointer()) timer.current = window.setTimeout(() => onSettle(row.group.id), SETTLE_MS);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const go = (index: number) => {
    const next = Math.min(rows.length - 1, Math.max(0, index));
    setMark(next);
    show(next);
    settle(next);
  };
  const choose = (index: number) => {
    window.clearTimeout(timer.current);
    const row = rows[index];
    if (!row) return;
    if ('group' in row) onOpen(row.group.id);
    else if (row.playlist.id === playlist?.id) setClosed((v) => !v);
    else {
      setClosed(false);
      onUsePlaylist(row.playlist.id);
    }
  };
  const toInUse = () => {
    setMark(inUse);
    show(inUse, { center: true });
  };
  // Another playlist was opened: the list goes to its groups.
  useEffect(toInUse, [playlist?.id, groups.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useImperativeHandle(ref, () => ({
    focus: () => {
      toInUse();
      box.current?.focus({ preventScroll: true });
    },
    has: (el) => Boolean(el && box.current?.contains(el)),
  }));
  const rowAt = (target: EventTarget): number => Number((target as Element).closest?.<HTMLElement>('[data-at]')?.dataset.at ?? -1);

  return (
    <div
      ref={box}
      tabIndex={0}
      role="listbox"
      aria-label="Groups"
      aria-activedescendant={`tv-group-${mark}`}
      className="tv-focusable tv-grid"
      onFocus={() => (setFocused(true), onFocus?.())}
      onBlur={() => (setFocused(false), left.cancel())}
      onMouseMove={(e) => {
        const at = rowAt(e.target);
        if (at >= 0 && at !== mark && byPointer()) setMark(at);
      }}
      onClick={(e) => {
        const at = rowAt(e.target);
        if (at < 0) return;
        setMark(at);
        choose(at);
      }}
      onKeyDown={(e) => {
        const row = rows[mark];
        if (e.keyCode === 40 || e.keyCode === 38) go(mark + heldStep(rows.length) * (e.keyCode === 40 ? 1 : -1));
        // Held Left: the first group.
        else if (e.keyCode === 37) left.press(() => go(Math.max(0, rows.findIndex((r) => 'group' in r))), onLeft);
        else if (e.keyCode === 39) row && 'group' in row && !isKeyRepeat() && choose(mark);
        // Not the OK that stands for a held pointer: its click follows.
        else if (isOkKey(e) && e.nativeEvent.isTrusted) !e.repeat && choose(mark);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onKeyUp={(e) => e.keyCode === 37 && left.release()}
      style={{ width: GROUPS_WIDTH, minWidth: GROUPS_WIDTH, height: '100%', padding: '12px 8px 0', background: 'inherit', outline: 'none' }}
    >
      <div ref={list} className="no-scrollbar" style={{ height: '100%', overflowY: 'auto', position: 'relative' }}>
        <div style={{ position: 'relative', height: rows.length * ROW + 18 }}>
          {rows.slice(from, to).map((r, i) => {
            const at = from + i;
            const marked = focused && at === mark;
            const group = 'group' in r ? r.group : null;
            const used = group?.id === selected;
            const own = 'playlist' in r && r.playlist.id === playlist?.id;
            return (
              <div
                key={group ? group.id : (r as { playlist: Playlist }).playlist.id}
                id={`tv-group-${at}`}
                role="option"
                aria-selected={used}
                data-at={at}
                data-group={group?.id}
                className={`tv-group${marked ? ' is-marked' : ''}`}
                style={{
                  position: 'absolute', top: at * ROW, left: 0, right: 0, padding: group ? '0 10px 0 20px' : '0 10px 0 12px', cursor: 'pointer',
                  background: used ? 'var(--selected-bg)' : 'transparent', color: used ? 'var(--accent-text)' : group ? 'var(--text2)' : own ? 'var(--text)' : 'var(--text3)', fontWeight: used || !group ? 600 : 400,
                }}
              >
                {group ? group.name : <>{(r as { open: boolean }).open ? '▾' : '▸'}&nbsp;&nbsp;{(r as { playlist: Playlist }).playlist.name}</>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});

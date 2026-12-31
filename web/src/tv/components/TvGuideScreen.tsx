// The TV guide, after TvGuideScreen.kt of the Android TV app 0.2.0: live preview and the highlighted programme on top, the guide
// below. One highlight, on a channel's name or on one of its programmes. Sizes are Android's dp (see DESIGN_WIDTH in App.tsx).
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Edit2, Expand, Heart, History, List, Menu, Play, Star } from 'lucide-react';
import { createHeldKey, heldStep, isKeyRepeat } from '../services/heldKeys';
import { createHeldOkState, heldOkHandlers, isOkKey } from '../services/heldOk';
import { byPointer, canFillScreen, fillScreen, fillsScreen, pageRect, usePointer } from '../services/pointer';
import { useRows } from '../services/rows';
import { mapRemoteKey } from '../services/webos';
import type { Channel, NowNextEpg, Playlist, Programme, ScreenTab } from '../types';
import { ChannelLogo } from './ChannelLogo';
import { MarqueeText } from './MarqueeText';
import { TvPlaylistCard } from './PlaylistCard';
import { SettingsTextDialog } from './SettingsRows';
import { GROUPS_WIDTH, TvGroups, type TvGroupsHandle } from './TvGroups';
import { TV_RAIL_COLLAPSED, TvRail } from './TvRail';
import { channelExtras } from './TvExtras';
import { TvOptionsMenu, type TvMenuItem } from './TvOptionsMenu';

export interface GuideGroupItem {
  id: string;
  name: string;
  count: number;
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
  playlists: Playlist[];
  playlist: Playlist | null;
  groups: GuideGroupItem[];
  selectedGroupId: string;
  channels: Channel[];
  programmes: Programme[];
  epgMap: Map<string, NowNextEpg>;
  favourites: string[];
  playingChannel: Channel | null;
  menuLevel: 0 | 1 | 2;
  prefs: GuidePrefs;
  previewSlotRef: React.Ref<HTMLDivElement>;
  /** Set to what Back does here; the app calls it when nothing in the guide has the highlight. */
  backRef: React.MutableRefObject<(() => void) | null>;
  onMenuLevelChange: (next: 0 | 1 | 2) => void;
  onSelectGroup: (groupId: string) => void;
  onUsePlaylist: (id: string) => void;
  onSelectSection: (tab: ScreenTab) => void;
  onPreviewChannel: (ch: Channel) => void;
  onOpenFullscreen: (ch: Channel) => void;
  onPlayCatchup: (ch: Channel, p: Programme) => void;
  onToggleFavourite: (channelId: string) => void;
  onRenameChannel: (ch: Channel, newName: string) => void;
  onReorder: (ids: string[]) => void;
  onOpenCatchup: (ch: Channel) => void;
  onBackAtMenu: () => void;
  onOpenAddPlaylist: () => void;
  onTell: (text: string) => void;
}

const CHANNEL_COL = 250;
const ROW = 32;
const PX_PER_MIN = 2.8;
const HOUR = 3600_000;
const HALF_HOUR = HOUR / 2;
const WINDOW = 12 * HOUR;
const LEFT = 10;
const SLIDE = '200ms cubic-bezier(0.2, 0.8, 0.2, 1)';
/** A held key moves faster than text can be laid out: the details wait until it stops. */
const DETAILS_SETTLE_MS = 150;
const HINT_TIMES = 4;
const HINT_MS = 7000;

interface Cell {
  start: number;
  end: number;
  programme?: Programme;
}
/** The highlight: a channel, and the block it is on (its times), or the channel's name. */
interface Highlight {
  id: string;
  start: number;
  end: number;
  onName: boolean;
}

/** Half an hour before now, rounded down to the half hour. */
const homeWindow = (now = Date.now()): number => Math.floor(now / HALF_HOUR) * HALF_HOUR - HALF_HOUR;
const xOf = (t: number, windowStart: number): number => (Math.min(Math.max(0, t - windowStart), WINDOW) / 60_000) * PX_PER_MIN;
/** Around now, the half hour of now is at the left edge; earlier or later windows are shown from their start. */
const homeScroll = (windowStart: number, now: number): number => {
  const since = (now - windowStart) / 60_000;
  return since >= 0 && since < 90 ? Math.floor(since / 30) * 30 * PX_PER_MIN : 0;
};
// Made once: toLocaleTimeString makes a new one for every time, which counts with a screen full of programmes.
const clock = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
const time = (ms: number): string => clock.format(ms);

/** A channel's programmes as blocks without gaps; time without information is cut at whole hours. */
export function guideCells(programmes: Programme[] | undefined, windowStart: number): Cell[] {
  const windowEnd = windowStart + WINDOW;
  const cells: Cell[] = [];
  const gap = (from: number, to: number) => {
    for (let s = from; s < to; ) {
      const e = Math.min(windowStart + (Math.floor((s - windowStart) / HOUR) + 1) * HOUR, to);
      cells.push({ start: s, end: e });
      s = e;
    }
  };
  let at = windowStart;
  for (const p of programmes ?? []) {
    const start = Math.max(p.startMs, at);
    const end = Math.min(p.stopMs, windowEnd);
    if (end <= start) continue;
    if (start > at) gap(at, start);
    cells.push({ start, end, programme: p });
    at = end;
  }
  gap(at, windowEnd);
  return cells;
}

const hintsShown = (place: string): number => Number(localStorage.getItem(`solapuri.hint.${place}`)) || 0;

export function TvGuideScreen({
  active, playlists, playlist, groups, selectedGroupId, channels: given, programmes, epgMap, favourites, playingChannel, menuLevel, prefs, previewSlotRef, backRef,
  onMenuLevelChange, onSelectGroup, onUsePlaylist, onSelectSection, onPreviewChannel, onOpenFullscreen, onPlayCatchup, onToggleFavourite, onRenameChannel, onReorder,
  onOpenCatchup, onBackAtMenu, onOpenAddPlaylist, onTell,
}: Props) {
  const pointer = usePointer();
  const [now, setNow] = useState(() => Date.now());
  const [windowStart, setWindowStart] = useState(() => homeWindow());
  const [scrollX, setScrollX] = useState(() => homeScroll(homeWindow(), Date.now()));
  const [mark, setMark] = useState<Highlight | null>(null);
  const [details, setDetails] = useState<{ channel: Channel; programme?: Programme } | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const [menu, setMenu] = useState<{ channel: Channel; programme?: Programme; at?: ReturnType<typeof pageRect> } | null>(null);
  const [rename, setRename] = useState<Channel | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  // Manage favourites: a star beside every channel, OK adds or removes it, Back finishes.
  const [favMode, setFavMode] = useState(false);
  // Reorder channels: the picked channel moves with Up/Down (hold Left / Right: to the top / bottom), OK or Back drops it.
  const [order, setOrder] = useState<Channel[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [size, setSize] = useState({ width: 960, height: 540 });

  const channels = order ?? given;
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement | null>(null);
  const groupsRef = useRef<TvGroupsHandle>(null);
  const detailsTimer = useRef(0);
  const lastMark = useRef(0);
  const lastStep = useRef(0);
  /** The time that Up and Down keep: -1 is now. */
  const anchor = useRef(-1);
  const sidePressed = useRef(false);
  const heldOk = useRef(createHeldOkState());
  const heldSide = useRef(createHeldKey()).current;
  const { list, show, from, to } = useRows(channels.length, ROW);

  const favs = useMemo(() => new Set(favourites), [favourites]);
  /** Place of a channel. Mostly near the last one, so that 100,000 channels need no list of places. */
  const near = useRef(0);
  const placeOf = (id: string | undefined): number => {
    if (!id) return -1;
    for (let i = Math.max(0, near.current - 12); i < near.current + 12; i++) if (channels[i]?.id === id) return (near.current = i);
    const i = channels.findIndex((c) => c.id === id);
    if (i >= 0) near.current = i;
    return i;
  };
  const byEpg = useMemo(() => {
    const map = new Map<string, Programme[]>();
    for (const p of programmes) {
      const l = map.get(p.channelEpgId);
      if (l) l.push(p);
      else map.set(p.channelEpgId, [p]);
    }
    for (const l of map.values()) l.sort((a, b) => a.startMs - b.startMs);
    return map;
  }, [programmes]);
  // The blocks of the rows that were drawn, until the guide or the hours change.
  const cellCache = useMemo(() => new Map<string, Cell[]>(), [byEpg, windowStart]); // eslint-disable-line react-hooks/exhaustive-deps
  const cellsOf = useCallback((c: Channel, start = windowStart): Cell[] => {
    if (start !== windowStart) return guideCells(c.epgId ? byEpg.get(c.epgId) : undefined, start);
    const key = c.epgId ?? '';
    let cells = cellCache.get(key);
    if (!cells) cellCache.set(key, (cells = guideCells(key ? byEpg.get(key) : undefined, windowStart)));
    return cells;
  }, [byEpg, cellCache, windowStart]);

  const stripWidth = Math.max(100, size.width - LEFT - CHANNEL_COL);
  const at = placeOf(mark?.id);
  const row = channels[at] as Channel | undefined;

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    const el = root.current;
    if (!el) return undefined;
    const measure = () => el.clientWidth && setSize((s) => (s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    measure();
    window.addEventListener('resize', measure);
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => (ro?.disconnect(), window.removeEventListener('resize', measure));
  }, []);

  // ---- The highlight ----

  const scrollTo = (x: number) => setScrollX(Math.min(Math.max(0, x), Math.max(0, (WINDOW / 60_000) * PX_PER_MIN - stripWidth)));
  /** Highlights a block of a channel, or its name. The timeline moves just enough to show the block (not under the pointer). */
  const select = (c: Channel, cell: Cell, onName: boolean, { start = windowStart, x = scrollX, still = false } = {}) => {
    setMark({ id: c.id, start: cell.start, end: cell.end, onName });
    const info = { channel: c, programme: cell.programme };
    const t = performance.now();
    window.clearTimeout(detailsTimer.current);
    if (t - lastMark.current < DETAILS_SETTLE_MS) detailsTimer.current = window.setTimeout(() => setDetails(info), DETAILS_SETTLE_MS);
    else setDetails(info);
    lastMark.current = t;
    if (still) return;
    const l = xOf(cell.start, start);
    const r = xOf(cell.end, start);
    if (l < x) scrollTo(l);
    else if (r > x + stripWidth) scrollTo(Math.min(l, r - stripWidth));
    else if (x !== scrollX) scrollTo(x);
  };
  /** Highlights a row at the time position. */
  const highlight = (index: number, onName: boolean, more: { start?: number; x?: number; still?: boolean } = {}) => {
    const c = channels[index];
    if (!c) return;
    const t = anchor.current < 0 ? Date.now() : anchor.current;
    const cells = cellsOf(c, more.start);
    const cell = cells.find((e) => t >= e.start && t < e.end) ?? (t < cells[0].start ? cells[0] : cells[cells.length - 1]);
    // A name shows the hours around now: what is on may have begun long before them.
    select(c, cell, onName, onName ? { ...more, still: true } : more);
  };
  const goTo = (index: number) => {
    highlight(index, mark?.onName !== false);
    show(index);
  };
  const step = (by: number) => {
    const next = Math.min(channels.length - 1, Math.max(0, at + by));
    if (next === at) return;
    highlight(next, mark?.onName !== false);
    show(next, { glide: !isKeyRepeat() });
  };
  /** From the programmes back to the channel's name, and to now. */
  const toName = (index = at) => {
    anchor.current = -1;
    const start = homeWindow();
    setWindowStart(start);
    setScrollX(homeScroll(start, Date.now()));
    highlight(index, true, { start });
  };
  /** Two hours earlier or later: back over the archive (7 days at least), forward up to 7 days. */
  const shift = (hours: number) => {
    const t = Date.now();
    if (!row) return;
    if (hours < 0 && windowStart <= t - Math.max(7, row.catchupDays ?? 0) * 24 * HOUR) return;
    if (hours > 0 && windowStart + WINDOW >= t + 7 * 24 * HOUR) return;
    const start = windowStart + hours * HOUR;
    anchor.current = hours < 0 ? windowStart - HALF_HOUR : windowStart + WINDOW + HALF_HOUR;
    setWindowStart(start);
    highlight(at, false, { start, x: scrollX - hours * 60 * PX_PER_MIN });
  };
  /** Along a row; over the ends of the timeline two hours earlier or later. */
  const along = (by: 1 | -1) => {
    if (!row) return;
    const t = Date.now();
    if (isKeyRepeat() && t - lastStep.current < 90) return;
    lastStep.current = t;
    const cells = cellsOf(row);
    const next = cells[cells.findIndex((c) => c.start === mark?.start) + by];
    if (!next) return shift(2 * by);
    anchor.current = next.start <= t && next.end > t ? -1 : next.start;
    select(row, next, false);
  };
  /** The pointer's arrows beside the hours. */
  const turn = (by: 1 | -1) => {
    const most = (WINDOW / 60_000) * PX_PER_MIN - stripWidth;
    if ((by < 0 && scrollX > 0) || (by > 0 && scrollX < most - 1)) scrollTo(scrollX + by * 120 * PX_PER_MIN);
    else {
      const t = Date.now();
      const start = windowStart + by * 4 * HOUR;
      if (start < t - 7 * 24 * HOUR || start + WINDOW > t + 7 * 24 * HOUR) return;
      setWindowStart(start);
      scrollTo(scrollX - by * 4 * 60 * PX_PER_MIN + by * 120 * PX_PER_MIN);
    }
  };

  // Another group is entered at its first channel; the channel that plays is found again after full screen.
  const entered = useRef<string | null>(null);
  useEffect(() => {
    if (given.length === 0) return;
    const place = `${playlist?.id}/${selectedGroupId}`;
    if (entered.current === place && placeOf(mark?.id) >= 0) return;
    const playing = entered.current === null || menuLevel === 0 ? given.findIndex((c) => c.id === playingChannel?.id) : -1;
    entered.current = place;
    setOrder(null);
    setMoving(null);
    const index = Math.max(0, playing);
    const start = homeWindow();
    anchor.current = -1;
    setWindowStart(start);
    setScrollX(homeScroll(start, Date.now()));
    const c = given[index];
    const cells = cellsOf(c, start);
    const t = Date.now();
    const cell = cells.find((e) => t >= e.start && t < e.end) ?? cells[0];
    setMark({ id: c.id, start: cell.start, end: cell.end, onName: true });
    setDetails({ channel: c, programme: cell.programme });
    show(Math.max(0, index - 2));
    show(index);
  }, [given, playlist?.id, selectedGroupId]); // eslint-disable-line react-hooks/exhaustive-deps
  // A channel switched by its number or by the channel keys takes the highlight.
  useEffect(() => {
    const index = placeOf(playingChannel?.id);
    if (index < 0 || index === at || byPointer()) return;
    anchor.current = -1;
    highlight(index, true);
    show(index);
  }, [playingChannel?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // The guide arrived, or the programme on air ended: the highlight and the details follow.
  useEffect(() => {
    if (!row || !mark) return;
    if (mark.onName) highlight(at, true, { still: true });
    else {
      const cell = cellsOf(row).find((c) => mark.start >= c.start && mark.start < c.end);
      if (cell) select(row, cell, false, { still: true });
    }
  }, [byEpg, now]); // eslint-disable-line react-hooks/exhaustive-deps
  // The saved order arrived.
  useEffect(() => {
    if (!moving) setOrder(null);
  }, [given]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Focus: guide, groups or menu ----

  useEffect(() => {
    if (!active) return undefined;
    const t = window.setTimeout(() => {
      const now_ = document.activeElement;
      if (menuLevel === 0) grid.current?.focus({ preventScroll: true });
      // The pointer already chose something in the panel.
      else if (byPointer() && now_ && (rail.current?.contains(now_) || groupsRef.current?.has(now_))) return;
      else if (menuLevel === 2) rail.current?.querySelector<HTMLElement>('[data-nav-id="live"]')?.focus();
      else groupsRef.current?.focus();
    }, 80);
    return () => window.clearTimeout(t);
  }, [active, menuLevel, playlist?.id, given.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const drop = () => {
    if (order) onReorder(order.map((c) => c.id));
    setMoving(null);
  };
  /** Android's steps: programmes, name, groups, menu, leave. */
  const back = () => {
    if (moving) drop();
    else if (favMode) setFavMode(false);
    else if (menuLevel === 0 && mark?.onName === false) toName();
    else if (menuLevel < 2) onMenuLevelChange((menuLevel + 1) as 1 | 2);
    else onBackAtMenu();
  };
  backRef.current = back;
  useEffect(() => () => void (backRef.current = null), [backRef]);
  const onBackKey = (e: React.KeyboardEvent) => {
    if (mapRemoteKey(e.nativeEvent) !== 'BACK') return false;
    e.preventDefault();
    e.stopPropagation();
    back();
    return true;
  };

  // The long presses, shown the first few times each part of the guide is used.
  const place = !active || !mark || menuLevel === 2 ? null : menuLevel === 1 ? (pointer ? null : 'groups') : pointer ? 'pointer' : mark.onName ? 'channels' : 'programmes';
  useEffect(() => {
    setHint(null);
    if (!place || hintsShown(place) >= HINT_TIMES) return undefined;
    let t = window.setTimeout(() => {
      setHint({
        groups: 'Hold ◀ first group',
        programmes: '◀ ▶ earlier and later programmes  ·  Back to the channel name',
        channels: '▶ programmes  ·  Hold ◀ first channel  ·  Hold OK options',
        pointer: 'OK: watch  ·  OK again: full screen  ·  Hold OK or ⋮: options  ·  Menu: top right',
      }[place]!);
      localStorage.setItem(`solapuri.hint.${place}`, String(hintsShown(place) + 1));
      t = window.setTimeout(() => setHint(null), HINT_MS);
    }, 600);
    return () => window.clearTimeout(t);
  }, [place]);

  // ---- OK and options ----

  /** OK on a live programme: first the preview, again: full screen. A past one plays from the archive, or it says why not. */
  const play = (c: Channel, p?: Programme) => {
    const t = Date.now();
    if (p && p.stopMs <= t) {
      if (!c.catchupDays) onTell(`Catch-up is not available on ${c.name}`);
      else if (p.startMs < t - c.catchupDays * 24 * HOUR) onTell(`This programme is older than the channel's catch-up (${c.catchupDays} days)`);
      else onPlayCatchup(c, p);
    } else if (playingChannel?.id === c.id || !prefs.showPreview) onOpenFullscreen(c);
    else onPreviewChannel(c);
  };
  /** What OK plays on a block: the programme, or for time without information that time from the archive. */
  const playable = (c: Channel, cell?: Cell): Programme | undefined =>
    cell?.programme ?? (cell && cell.end <= Date.now() && c.catchupDays ? { id: `${c.id}-${cell.start}`, playlistId: c.playlistId, channelEpgId: c.epgId ?? c.id, startMs: cell.start, stopMs: cell.end, title: c.name } : undefined);
  const cellNow = row && mark ? cellsOf(row).find((c) => c.start === mark.start) : undefined;
  const ok = () => {
    if (!row) return;
    if (moving) drop();
    else if (favMode) onToggleFavourite(row.id);
    else play(row, mark?.onName === false ? playable(row, cellNow) : undefined);
  };
  const options = () => {
    if (!row || moving || favMode || menuLevel > 0) return;
    const el = grid.current?.querySelector(mark?.onName === false ? '[data-marked-cell]' : '[data-marked-name]');
    setMenu({ channel: row, programme: playable(row, cellNow), at: el ? pageRect(el) : undefined });
  };
  const held = heldOkHandlers(heldOk.current, ok, options);
  const backToGrid = () => window.setTimeout(() => grid.current?.focus({ preventScroll: true }), 40);

  const move = (by: number) => {
    const index = channels.findIndex((c) => c.id === moving);
    const next = Math.min(channels.length - 1, Math.max(0, index + by));
    if (index < 0 || next === index) return;
    const l = [...channels];
    l.splice(next, 0, ...l.splice(index, 1));
    setOrder(l);
    show(next);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (menu || rename || onBackKey(e)) return;
    if (menuLevel > 0) return;
    if (isOkKey(e)) return held.onKeyDown(e as React.KeyboardEvent<HTMLElement>);
    const action = mapRemoteKey(e.nativeEvent);
    if (!['UP', 'DOWN', 'LEFT', 'RIGHT', 'MENU', 'INFO'].includes(action)) return;
    e.preventDefault();
    e.stopPropagation();
    if (action === 'MENU' || action === 'INFO') return options();
    if (action === 'UP' || action === 'DOWN') {
      const by = heldStep(channels.length) * (action === 'UP' ? -1 : 1);
      return moving ? move(by) : step(by);
    }
    const right = action === 'RIGHT';
    if (!isKeyRepeat()) sidePressed.current = true;
    // The rest of a press that began in the groups or a menu.
    if (!sidePressed.current || heldSide.done()) return;
    if (moving) heldSide.press(() => move(right ? channels.length : -channels.length));
    else if (mark?.onName === false) along(right ? 1 : -1);
    else if (right) highlight(at, false);
    else heldSide.press(() => goTo(0), () => onMenuLevelChange(1));
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.keyCode === 37 || e.keyCode === 39) {
      heldSide.release();
      sidePressed.current = false;
    }
    if (menuLevel === 0) held.onKeyUp(e as React.KeyboardEvent<HTMLElement>);
  };

  // ---- Pointer ----

  /** The highlight goes to the name or block under the pointer. */
  const point = (target: EventTarget): boolean => {
    if (!(target instanceof Element) || moving) return false;
    const line = target.closest<HTMLElement>('[data-row]');
    const c = line && channels[Number(line.dataset.row)];
    if (!c) return false;
    const start = Number(target.closest<HTMLElement>('[data-start]')?.dataset.start);
    const onName = !start;
    if (mark?.id === c.id && mark.onName === onName && (onName || mark.start === start)) return true;
    const cells = cellsOf(c);
    const t = Date.now();
    const cell = cells.find((e) => (onName ? t >= e.start && t < e.end : e.start === start)) ?? cells[0];
    anchor.current = onName || (cell.start <= t && cell.end > t) ? -1 : cell.start;
    select(c, cell, onName, { still: true });
    return true;
  };

  const topHeight = size.height * 0.36;
  const groupName = groups.find((g) => g.id === selectedGroupId)?.name ?? 'All channels';
  const shiftBy = menuLevel === 2 ? 212 + GROUPS_WIDTH : menuLevel === 1 ? TV_RAIL_COLLAPSED + GROUPS_WIDTH : 0;
  const dimStrips = menuLevel >= 2 ? 0.45 : menuLevel === 1 ? 0.55 : 1;
  const nowX = xOf(now, windowStart) - scrollX;
  const nowInView = now >= windowStart && nowX >= 0 && nowX < stripWidth;
  const shownInfo = details ?? (playingChannel ? { channel: playingChannel, programme: playingChannel.epgId ? epgMap.get(playingChannel.epgId)?.now : undefined } : null);
  const p = shownInfo?.programme;
  const onAir = p && p.startMs <= now && p.stopMs > now;
  const bigHint = moving
    ? pointer ? 'Reorder channels:  the arrows move it  ·  OK to drop it' : 'Reorder channels:  ▲ ▼ move  ·  Hold ◀ to the top  ·  Hold ▶ to the bottom  ·  OK to drop it'
    : favMode ? 'Manage favourites:  OK adds or removes a channel  ·  Back to finish' : hint;

  const menuItems = (): TvMenuItem[] => {
    const { channel: c, programme } = menu!;
    const t = Date.now();
    const ended = programme && programme.stopMs <= t;
    const later = programme && programme.startMs > t;
    const next = later ? programme : (c.epgId ? byEpg.get(c.epgId) : undefined)?.find((e) => e.startMs > t);
    return [
      ended
        ? { id: 'catchup', label: 'Watch catch-up', icon: History, onClick: () => play(c, programme) }
        : { id: 'watch', label: later ? 'Watch channel' : 'Watch', icon: Play, onClick: () => play(c) },
      ...channelExtras(c, { now: ended || later ? undefined : programme, next }, Boolean(ended || later)),
      ...(c.catchupDays ? [{ id: 'archive', label: 'Catch-up', icon: History, onClick: () => onOpenCatchup(c) }] : []),
      { id: 'fav', label: favs.has(c.id) ? 'Remove from My list' : 'Add to My list', icon: Heart, onClick: () => onToggleFavourite(c.id) },
      { id: 'favs', label: 'Manage favourites', icon: Star, onClick: () => (setFavMode(true), toName()) },
      { id: 'order', label: 'Reorder channels', icon: List, onClick: () => (setMoving(c.id), setOrder([...channels]), toName()) },
      ...(prefs.namesEditor ? [{ id: 'rename', label: 'Rename channel', icon: Edit2, onClick: () => setRename(c) }] : []),
    ];
  };

  const chip: React.CSSProperties = { height: 28, borderRadius: 999, border: '1px solid var(--divider)', background: 'var(--raised)', color: 'var(--text)', padding: '0 12px', display: 'flex', alignItems: 'center', fontSize: 13, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 };
  const hours: number[] = [];
  for (let t = windowStart; t < windowStart + WINDOW; t += HALF_HOUR) hours.push(t);

  return (
    <div ref={root} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: 'var(--bg)' }}>
      {/* Menu and groups, over the guide */}
      {menuLevel >= 1 && (
        <div onKeyDown={onBackKey} style={{ position: 'absolute', top: 0, left: 0, bottom: 0, zIndex: 25, display: 'flex', background: 'var(--surface)' }}>
          <TvRail selected="live" railRef={rail} onSelect={(s) => (onMenuLevelChange(0), onSelectSection(s))} onRight={() => onMenuLevelChange(1)} onHasFocus={(f) => f && menuLevel !== 2 && onMenuLevelChange(2)} />
          <TvGroups
            ref={groupsRef}
            playlists={playlists}
            playlist={playlist}
            groups={groups}
            selected={selectedGroupId}
            onSettle={onSelectGroup}
            onOpen={(id) => (onSelectGroup(id), onMenuLevelChange(0))}
            onUsePlaylist={onUsePlaylist}
            onLeft={() => onMenuLevelChange(2)}
            onFocus={() => menuLevel !== 1 && onMenuLevelChange(1)}
          />
        </div>
      )}

      {/* The guide; it moves aside for the menu */}
      <div onClickCapture={(e) => menuLevel > 0 && (e.preventDefault(), e.stopPropagation(), onMenuLevelChange(0))} style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', transform: `translateX(${shiftBy}px)`, transition: `transform ${SLIDE}` }}>
        <div style={{ height: topHeight, flexShrink: 0, padding: '14px 24px 10px 20px', display: 'flex' }}>
          {prefs.showPreview && (
            <div
              ref={previewSlotRef}
              className="tv-preview"
              title="Full screen"
              onClick={() => playingChannel && onOpenFullscreen(playingChannel)}
              style={{ height: topHeight - 24, width: Math.round(((topHeight - 24) * 16) / 9), marginRight: 20, borderRadius: 6, overflow: 'hidden', background: '#000', flexShrink: 0, cursor: 'pointer' }}
            >
              {!playingChannel && <TvPlaylistCard playlist={playlist} />}
            </div>
          )}
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start' }}>
              <div className="tv-lines-2" style={{ flex: 1, minWidth: 0, fontSize: 20, lineHeight: '26px', fontWeight: 600 }}>{p?.title ?? (shownInfo ? 'No information' : '')}</div>
              {pointer ? (
                <div style={{ display: 'flex', marginLeft: 12 }}>
                  <button type="button" className="tv-focusable tv-pill-focus" onClick={() => onMenuLevelChange(1)} style={chip}><Menu size={15} style={{ marginRight: 7 }} />{groupName}</button>
                  {canFillScreen() && !fillsScreen() && <button type="button" className="tv-focusable tv-pill-focus" aria-label="Full screen" onClick={() => fillScreen(true)} style={{ ...chip, marginLeft: 8 }}><Expand size={15} /></button>}
                </div>
              ) : (
                <div style={{ width: 240, marginLeft: 12, paddingTop: 4, fontSize: 13, color: 'var(--text3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[playlist?.name, groupName].filter(Boolean).join('  ·  ')}</div>
              )}
            </div>
            {p && (
              <div style={{ display: 'flex', alignItems: 'center', marginTop: 6, fontSize: 13, lineHeight: '18px', fontWeight: 500, color: 'var(--text2)' }}>
                {time(p.startMs)} – {time(p.stopMs)}
                {onAir && (
                  <>
                    <span style={{ width: 48, height: 2, margin: '0 10px', background: 'rgba(255,255,255,0.18)' }}><i style={{ display: 'block', height: 2, width: `${((now - p.startMs) / Math.max(1, p.stopMs - p.startMs)) * 100}%`, background: '#fff' }} /></span>
                    {Math.max(0, Math.floor((p.stopMs - now) / 60_000))} min
                  </>
                )}
              </div>
            )}
            {p?.description && <div className="tv-lines-3" style={{ marginTop: 8, fontSize: 13, lineHeight: '18px', color: 'var(--text2)' }}>{p.description}</div>}
            {shownInfo && <div style={{ marginTop: 'auto', fontSize: 13, lineHeight: '18px', fontWeight: 500, color: 'var(--text3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{shownInfo.channel.number}&nbsp;&nbsp;{shownInfo.channel.name}</div>}
          </div>
        </div>

        {given.length === 0 ? (
          // Takes the keys too: from an empty group there is a way to the other groups.
          <div
            ref={grid}
            tabIndex={0}
            role="group"
            aria-label="No channels"
            className="tv-focusable tv-grid"
            onKeyDown={(e) => {
              if (menuLevel > 0 || onBackKey(e) || mapRemoteKey(e.nativeEvent) !== 'LEFT') return;
              e.preventDefault();
              e.stopPropagation();
              onMenuLevelChange(1);
            }}
            style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}
          >
            <div style={{ fontSize: 18, fontWeight: 600, marginBottom: 8 }}>{selectedGroupId === '__fav__' ? 'No favourites yet' : 'No channels in this group'}</div>
            {selectedGroupId === '__fav__'
              ? <div style={{ fontSize: 15, color: 'var(--text2)' }}>Hold OK on a channel and choose Add to My list.</div>
              : playlists.length === 0 && <button type="button" onClick={onOpenAddPlaylist} className="tv-focusable tv-pill-focus" style={{ ...chip, height: 40, fontSize: 15 }}>Add playlist</button>}
          </div>
        ) : (
          <div
            ref={grid}
            tabIndex={0}
            role="grid"
            aria-label="TV guide"
            className="tv-focusable tv-grid"
            onFocus={() => setGridFocused(true)}
            onBlur={(e) => {
              setGridFocused(false);
              heldSide.cancel();
              held.onBlur(e as React.FocusEvent<HTMLElement>);
            }}
            onKeyDown={onKeyDown}
            onKeyUp={onKeyUp}
            onMouseMove={(e) => byPointer() && menuLevel === 0 && !menu && point(e.target)}
            onClick={(e) => {
              const el = e.target as Element;
              if (e.detail === 0 || el.closest('button')) return;
              if (moving) drop();
              else if (point(el)) ok();
            }}
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', paddingLeft: LEFT }}
          >
            <div style={{ height: 32, display: 'flex', flexShrink: 0, alignItems: 'center', fontSize: 13, fontWeight: 500 }}>
              <div style={{ width: CHANNEL_COL, paddingLeft: 8, color: 'var(--accent-text)', flexShrink: 0 }}>{new Date(now).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}, {time(now)}</div>
              <div style={{ position: 'relative', flex: 1, height: '100%', overflow: 'hidden', opacity: dimStrips }}>
                <div style={{ position: 'absolute', top: 0, left: 0, height: '100%', transform: `translateX(${-scrollX}px)`, transition: `transform ${SLIDE}` }}>
                  {hours.map((t) => <span key={t} style={{ position: 'absolute', left: xOf(t, windowStart), lineHeight: '32px', color: 'var(--text3)', whiteSpace: 'nowrap' }}>{time(t)}</span>)}
                </div>
                {pointer && menuLevel === 0 && (
                  <div style={{ position: 'absolute', right: 0, top: 0, bottom: 0, display: 'flex', alignItems: 'center', padding: '0 6px 0 34px', background: 'linear-gradient(90deg, rgba(18,17,21,0), var(--bg) 30px)' }}>
                    {!nowInView && <button type="button" className="tv-focusable tv-pill-focus" onClick={() => toName()} style={chip}>Now</button>}
                    <button type="button" className="tv-focusable tv-pill-focus" aria-label="Earlier" onClick={() => turn(-1)} style={{ ...chip, marginLeft: 6 }}><ChevronLeft size={18} /></button>
                    <button type="button" className="tv-focusable tv-pill-focus" aria-label="Later" onClick={() => turn(1)} style={{ ...chip, marginLeft: 6 }}><ChevronRight size={18} /></button>
                  </div>
                )}
              </div>
            </div>

            <div ref={list} className="no-scrollbar" style={{ position: 'relative', flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden' }}>
              <div style={{ position: 'relative', height: channels.length * ROW + 24 }}>
                {prefs.showNowLine && nowInView && <div style={{ position: 'absolute', zIndex: 4, top: 0, bottom: 0, left: CHANNEL_COL + nowX, width: 2, background: 'var(--accent-text)', opacity: dimStrips, pointerEvents: 'none' }} />}
                {channels.slice(from, to).map((c, i) => {
                  const index = from + i;
                  const marked = gridFocused && menuLevel === 0 && mark?.id === c.id ? mark : null;
                  return (
                    <GuideRow
                      key={c.id}
                      channel={c}
                      index={index}
                      cells={cellsOf(c)}
                      windowStart={windowStart}
                      scrollX={scrollX}
                      width={stripWidth}
                      now={now}
                      prefs={prefs}
                      playing={playingChannel?.id === c.id}
                      nameMarked={Boolean(marked?.onName)}
                      cellMarked={marked && !marked.onName ? marked.start : 0}
                      moving={moving === c.id}
                      star={favMode ? favs.has(c.id) : null}
                      dim={dimStrips}
                      onOptions={pointer && !moving && !favMode && marked ? options : undefined}
                    />
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {moving && pointer && (
          <div style={{ position: 'absolute', left: 280, bottom: 60, display: 'flex' }}>
            {([['To the top', -channels.length], ['▲', -1], ['▼', 1], ['To the bottom', channels.length]] as const).map(([label, by]) => <button key={label} type="button" className="tv-focusable tv-pill-focus" onClick={() => move(by)} style={{ ...chip, height: 36, marginRight: 8 }}>{label}</button>)}
          </div>
        )}
      </div>

      {bigHint && <div role="status" style={{ position: 'absolute', right: 20, bottom: pointer ? 42 : 18, zIndex: 26, maxWidth: '80%', borderRadius: 999, background: 'rgba(0,0,0,0.8)', color: '#fff', padding: '8px 18px', fontSize: 15, lineHeight: '20px', fontWeight: 600, pointerEvents: 'none', whiteSpace: 'pre-wrap' }}>{bigHint}</div>}

      {menu && (
        <TvOptionsMenu
          title={menu.programme?.title ?? menu.channel.name}
          subtitle={menu.channel.name + (menu.programme ? ` · ${time(menu.programme.startMs)}–${time(menu.programme.stopMs)}` : '')}
          anchor={menu.at}
          items={menuItems()}
          onDismiss={() => (setMenu(null), backToGrid())}
        />
      )}
      {rename && (
        <SettingsTextDialog
          title="Rename channel"
          initialValue={rename.name}
          hint="Leave empty for the original name"
          onCancel={() => (setRename(null), backToGrid())}
          onSave={(name) => (onRenameChannel(rename, name), setRename(null), backToGrid())}
        />
      )}
    </div>
  );
}

interface RowProps {
  channel: Channel;
  index: number;
  cells: Cell[];
  windowStart: number;
  scrollX: number;
  width: number;
  now: number;
  prefs: GuidePrefs;
  playing: boolean;
  nameMarked: boolean;
  /** The start of the highlighted block; 0: none. */
  cellMarked: number;
  moving: boolean;
  star: boolean | null;
  dim: number;
  onOptions?: () => void;
}

/** Drawn again only when something in it changed: a step of the highlight touches two rows. */
const GuideRow = memo(function GuideRow({ channel: c, index, cells, windowStart, scrollX, width, now, prefs, playing, nameMarked, cellMarked, moving, star, dim, onOptions }: RowProps) {
  const onFill = nameMarked && !moving;
  const accent = playing && prefs.highlightChannel && !onFill;
  const muted = onFill ? 'var(--on-primary)' : 'var(--text3)';
  const marked = nameMarked || cellMarked > 0;
  return (
    <div data-row={index} role="row" style={{ position: 'absolute', top: index * ROW, left: 0, right: 0, height: ROW, display: 'flex' }}>
      <div
        data-marked-name={nameMarked || undefined}
        className="tv-guide-name"
        style={{ width: CHANNEL_COL, height: ROW - 2, marginTop: 1, paddingRight: 8, borderRadius: 4, display: 'flex', alignItems: 'center', flexShrink: 0, overflow: 'hidden', background: moving ? 'var(--moving, rgba(164, 143, 216, 0.35))' : nameMarked ? 'var(--primary)' : 'transparent', color: onFill ? 'var(--on-primary)' : '#fff' }}
      >
        {star !== null && <span style={{ width: 20, textAlign: 'center', fontSize: 16, color: star && !onFill ? 'var(--accent-text)' : muted }}>{star ? '★' : '☆'}</span>}
        {moving && <span style={{ width: 20, textAlign: 'center', fontSize: 16 }}>⇅</span>}
        {prefs.showNumbers ? <span style={{ width: 48, paddingLeft: 4, fontSize: c.number > 99_999 ? 10 : 13, fontWeight: 500, color: accent ? 'var(--accent-text)' : muted, flexShrink: 0 }}>{c.number}</span> : <span style={{ width: 6, flexShrink: 0 }} />}
        <ChannelLogo name={c.name} logo={c.logo} size={24} radius={5} />
        <span style={{ width: 8, flexShrink: 0 }} />
        {prefs.showNames ? (
          prefs.twoLineNames && !marked
            ? <span className="tv-lines-2" style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: '14px', color: accent ? 'var(--accent-text)' : undefined }}>{c.name}</span>
            : <MarqueeText text={c.name} active={marked} style={{ flex: 1, fontSize: 15, lineHeight: '20px', fontWeight: playing ? 600 : 400, color: accent ? 'var(--accent-text)' : undefined }} />
        ) : <span style={{ flex: 1 }} />}
        {Boolean(c.catchupDays) && <History size={12} aria-label="Catch-up" style={{ color: muted, margin: '0 4px', flexShrink: 0 }} />}
        {playing && <span style={{ fontSize: 10, color: accent ? 'var(--accent-text)' : undefined, flexShrink: 0 }}>▶</span>}
        {onOptions && <button type="button" tabIndex={-1} aria-label="Options" onClick={onOptions} className="tv-dots" style={{ background: nameMarked ? 'rgba(0,0,0,0.18)' : 'var(--raised2)', color: 'inherit' }}>⋮</button>}
      </div>
      <div style={{ position: 'relative', flex: 1, height: ROW, overflow: 'hidden', opacity: dim }}>
        <div style={{ position: 'absolute', top: 0, left: 0, height: ROW, transform: `translateX(${-scrollX}px)`, transition: `transform ${SLIDE}` }}>
          {cells.map((cell) => {
            const l = xOf(cell.start, windowStart);
            const r = xOf(cell.end, windowStart);
            if (r <= scrollX - 340 || l >= scrollX + width + 340) return null;
            const isMarked = cell.start === cellMarked;
            const air = cell.start <= now && cell.end > now;
            const past = cell.end <= now;
            const fill = isMarked ? 'var(--primary)'
              : playing && prefs.highlightChannel ? 'rgba(255,255,255,0.13)'
                : air && prefs.highlightNow && !prefs.progressOnly ? 'rgba(255,255,255,0.08)'
                  : past && prefs.dimPast ? 'rgba(255,255,255,0.025)' : 'rgba(255,255,255,0.045)';
            const done = air && prefs.highlightNow && prefs.progressOnly && !isMarked ? (now - cell.start) / Math.max(1, cell.end - cell.start) : 0;
            // The name of a programme that began before the hours in view stays readable.
            const hidden = Math.max(0, Math.min(scrollX - l, r - l - 70));
            return (
              <div
                key={cell.start}
                data-start={cell.start}
                data-marked-cell={isMarked || undefined}
                style={{ position: 'absolute', top: 1.5, left: l + 1, width: Math.max(1, r - l - 2), height: ROW - 3, borderRadius: 3, padding: `0 8px 0 ${8 + hidden}px`, display: 'flex', alignItems: 'center', overflow: 'hidden', background: fill, fontSize: prefs.twoLineTitles ? 12 : 13, fontWeight: 500, lineHeight: prefs.twoLineTitles ? '14px' : '18px', color: isMarked ? 'var(--on-primary)' : !cell.programme ? 'var(--text3)' : past ? `rgba(255,255,255,${prefs.dimPast ? 0.4 : 0.6})` : 'rgba(255,255,255,0.92)' }}
              >
                {done > 0 && <span style={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: `${done * 100}%`, background: 'rgba(255,255,255,0.08)' }} />}
                <span className={prefs.twoLineTitles ? 'tv-lines-2' : 'tv-line'} style={{ position: 'relative' }}>{cell.programme?.title ?? 'No information'}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});

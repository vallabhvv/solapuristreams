// Shared parts of the phone layout (Android Components.kt): bars, rows, sheets, posters, and Back / long-press handling.
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, Heart, House, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { leaveApp } from '../backButton';
import { Artwork } from '../tv/components/Artwork';

// ---- Back ------------------------------------------------------------------------------------------------------------

const backStack: Array<() => void> = [];

/** The Back button (or gesture) runs the newest handler that is on. */
export function useBack(on: boolean, run: () => void): void {
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    if (!on) return;
    const handler = () => latest.current();
    backStack.push(handler);
    return () => void backStack.splice(backStack.lastIndexOf(handler), 1);
  }, [on]);
}

export function goBack(): void {
  const run = backStack.at(-1);
  if (run) run();
  else leaveApp();
}

/** Opens a screen from outside the screens (the player); App.tsx sets it. */
export const navigate: { to: (screen: string) => void } = { to: () => {} };

// ---- Touch -----------------------------------------------------------------------------------------------------------

const HOLD_MS = 450;

// One finger at a time, for every row: a row that is drawn again while it is held must not forget the finger.
const finger = { timer: 0, held: false, downAt: 0, x: 0, y: 0 };
const letGo = () => {
  window.clearTimeout(finger.timer);
  finger.timer = 0;
};

/** Handlers for a tap and a long press (also a right click). */
export function press(onTap: () => void, onHold?: () => void) {
  const hold = () => {
    finger.held = true;
    finger.timer = 0;
    navigator.vibrate?.(15);
    onHold?.();
  };
  return {
    onPointerDown: (e: React.PointerEvent) => {
      letGo();
      Object.assign(finger, { held: false, downAt: e.timeStamp, x: e.clientX, y: e.clientY });
      if (onHold && e.button === 0) finger.timer = window.setTimeout(hold, HOLD_MS);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.abs(e.clientX - finger.x) + Math.abs(e.clientY - finger.y) > 12) letGo();
    },
    onPointerUp: (e: React.PointerEvent) => {
      // On a busy phone the timer can come later than the finger leaves: the time it was really down decides.
      const late = finger.timer !== 0 && e.timeStamp - finger.downAt >= HOLD_MS;
      letGo();
      if (late) hold();
    },
    onPointerCancel: letGo,
    onPointerLeave: letGo,
    onContextMenu: (e: React.MouseEvent) => {
      if (!onHold) return;
      e.preventDefault();
      letGo();
      if (!finger.held) hold();
    },
    onClick: (e: React.MouseEvent) => {
      // detail 0: a keyboard or a screen reader, no finger.
      if (e.detail === 0 || !finger.held) onTap();
    },
  };
}

// ---- Screen size -----------------------------------------------------------------------------------------------------

/** Tablets and phones held sideways get the wide screens (side bar, guide grid). */
export function useWide(): boolean {
  const query = '(min-width: 600px), (orientation: landscape) and (min-width: 480px)';
  const [wide, setWide] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const update = () => setWide(m.matches);
    m.addEventListener('change', update);
    return () => m.removeEventListener('change', update);
  }, []);
  return wide;
}

// ---- Parts -----------------------------------------------------------------------------------------------------------

export function IconButton({ icon: Icon, label, onClick, active }: { icon: LucideIcon; label: string; onClick: () => void; active?: boolean }) {
  return (
    <button type="button" className={`m-icon-btn${active ? ' is-on' : ''}`} aria-label={label} title={label} onClick={onClick}>
      <Icon size={22} fill={active ? 'currentColor' : 'none'} />
    </button>
  );
}

/** A button of the player, with its name under the icon. `onClick` gets where it is: its menu grows out of it. */
export function CaptionButton({ icon: Icon, label, caption = label, onClick, active }: { icon: LucideIcon; label: string; caption?: string; onClick: (at: DOMRect) => void; active?: boolean }) {
  return (
    <button type="button" className={`m-cap${active ? ' is-on' : ''}`} aria-label={label} onClick={(e) => onClick(e.currentTarget.getBoundingClientRect())}>
      <span><Icon size={19} /></span>
      <small>{caption}</small>
    </button>
  );
}

/**
 * A menu of the player (Android AnchoredCard): above the button that was pressed, or below it at the top of the screen, at most
 * 60 % of the height. A choice is marked at once, and the mark glides to it; the card stays until a tap beside it or Back.
 */
export function Card({ title, note, items, anchor, onClose }: { title: string; note?: string; items: SheetItem[]; anchor: DOMRect | null; onClose: () => void }) {
  useBack(true, onClose);
  const card = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const inUse = items.findIndex((i) => i.active);
  useEffect(() => setPicked(null), [inUse]);
  const marked = picked ?? inUse;
  // Opens on the choice in use.
  useEffect(() => {
    const list = card.current?.querySelector('.m-card__list');
    if (list && inUse > 2) list.scrollTop = (inUse - 1) * 44;
    card.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const width = 248;
  const below = anchor !== null && anchor.top + anchor.height / 2 < window.innerHeight / 2;
  const middle = anchor ? anchor.left + anchor.width / 2 : window.innerWidth;
  const left = Math.max(12, Math.min(middle - width / 2, window.innerWidth - width - 12));
  const room = !anchor ? window.innerHeight : below ? window.innerHeight - anchor.bottom - 20 : anchor.top - 20;
  const place: React.CSSProperties = {
    width, left, maxHeight: Math.min(room, window.innerHeight * 0.6), transformOrigin: `${middle - left}px ${below ? 0 : 100}%`,
    ...(anchor && below ? { top: anchor.bottom + 8 } : { bottom: anchor ? window.innerHeight - anchor.top + 8 : 84 }),
  };
  return (
    <div className="m-card-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="m-card" role="dialog" aria-label={title} tabIndex={-1} ref={card} style={place} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onClose())}>
        <h2>{title}</h2>
        {note && <p>{note}</p>}
        <div className="m-card__list">
          {marked >= 0 && <i className="m-card__mark" style={{ transform: `translateY(${marked * 44}px)` }} />}
          {items.map(({ label, icon: Icon, detail, active, onClick }, i) => (
            <button
              key={i}
              type="button"
              className={i === marked ? 'is-on' : ''}
              aria-pressed={active === undefined ? undefined : i === marked}
              onClick={() => {
                onClick();
                // A choice stays open, an action is done.
                if (active === undefined) onClose();
                else setPicked(i);
              }}
            >
              {Icon && <Icon size={18} />}
              <span>{label}</span>
              {detail && <small>{detail}</small>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TopBar({ title, subtitle, onBack, home, children }: { title: string; subtitle?: string; onBack: () => void; home?: boolean; children?: ReactNode }) {
  return (
    <header className="m-topbar">
      <IconButton icon={home ? House : ArrowLeft} label={home ? 'Home' : 'Back'} onClick={onBack} />
      <div className="m-topbar__text">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children}
    </header>
  );
}

export function Empty({ title, body, children }: { title: string; body?: string; children?: ReactNode }) {
  return (
    <div className="m-empty">
      <h2>{title}</h2>
      {body && <p>{body}</p>}
      {children}
    </div>
  );
}

export interface SheetItem {
  label: string;
  icon?: LucideIcon;
  detail?: string;
  active?: boolean;
  keepOpen?: boolean;
  onClick: () => void;
}

/** `tall`: a list of its own that scrolls inside. */
export function Sheet({ title, subtitle, items, children, onClose, tall }: { title: string; subtitle?: string; items?: SheetItem[]; children?: ReactNode; onClose: () => void; tall?: boolean }) {
  useBack(true, onClose);
  const ref = useRef<HTMLDivElement>(null);
  // Lifting the finger of the long press that opened the sheet must not close it or choose something in it: only a new tap does.
  const tapStarted = useRef(false);
  const touched = useRef(false);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div
      className="m-sheet-back"
      onPointerDownCapture={() => void (touched.current = true)}
      onClickCapture={(e) => e.detail > 0 && !touched.current && (e.stopPropagation(), e.preventDefault())}
      onPointerDown={(e) => void (tapStarted.current = e.target === e.currentTarget)}
      onClick={(e) => tapStarted.current && e.target === e.currentTarget && onClose()}
    >
      <div className={`m-sheet${tall ? ' m-sheet--tall' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="m-sheet__grab" />
        <h2>{title}</h2>
        {subtitle && <p className="m-dim">{subtitle}</p>}
        <div className="m-sheet__list">
          {items?.map(({ label, icon: Icon, detail, active, keepOpen, onClick }, i) => (
            <button
              key={i}
              type="button"
              className={`m-sheet__item${active ? ' is-on' : ''}`}
              onClick={() => {
                if (!keepOpen) onClose();
                onClick();
              }}
            >
              {Icon && <Icon size={20} />}
              <span>{label}</span>
              {detail && <small>{detail}</small>}
            </button>
          ))}
          {children}
        </div>
      </div>
    </div>
  );
}

/** Long lists draw only the rows on the screen. */
export function RowList<T>({ items, rowHeight, keyOf, render, scrollToKey, className }: {
  items: T[];
  rowHeight: number;
  keyOf: (item: T) => string;
  render: (item: T, index: number) => ReactNode;
  scrollToKey?: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const rows = useVirtualizer({ count: items.length, getScrollElement: () => ref.current, estimateSize: () => rowHeight, overscan: 8 });
  const first = useRef(scrollToKey);
  useEffect(() => {
    const at = first.current ? items.findIndex((i) => keyOf(i) === first.current) : -1;
    if (at > 3) rows.scrollToIndex(at, { align: 'center' });
    // Only when the list opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`m-scroll ${className ?? ''}`} ref={ref}>
      <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
        {rows.getVirtualItems().map((row) => (
          <div key={keyOf(items[row.index])} style={{ position: 'absolute', top: 0, left: 0, right: 0, height: row.size, transform: `translateY(${row.start}px)` }}>
            {render(items[row.index], row.index)}
          </div>
        ))}
      </div>
    </div>
  );
}

export interface PosterItem {
  id: string;
  name: string;
  image?: string;
  badge?: string;
  meta?: string;
  /** 0..1 of a movie already started. */
  watched?: number;
}

export function Poster({ item, favourite, onTap, onHold }: { item: PosterItem; favourite?: boolean; onTap: () => void; onHold?: () => void }) {
  return (
    <button type="button" className="m-poster" {...press(onTap, onHold)}>
      <span className="m-poster__box">
        <Artwork url={item.image} title={item.name} />
        {item.badge && <span className="m-poster__badge">★ {item.badge}</span>}
        {favourite && (
          <span className="m-poster__fav">
            <Heart size={12} fill="currentColor" aria-label="In My list" />
          </span>
        )}
        {item.watched !== undefined && <span className="m-progress"><i style={{ width: `${item.watched * 100}%` }} /></span>}
      </span>
      <span className="m-poster__name">{item.name}</span>
      {item.meta && <span className="m-poster__meta">{item.meta}</span>}
    </button>
  );
}

export function PosterGrid<T>({ items, toPoster, favourites, onTap, onHold, header }: {
  items: T[];
  toPoster: (item: T) => PosterItem;
  favourites: Set<string>;
  onTap: (item: T) => void;
  onHold: (item: T) => void;
  header?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const gap = 10;
  const inner = Math.max(0, width - 24);
  const columns = Math.max(3, Math.floor((inner + gap) / ((width >= 600 ? 124 : 104) + gap)));
  const posterHeight = ((inner - gap * (columns - 1)) / columns) * 1.5;
  const rows = useVirtualizer({ count: width ? Math.ceil(items.length / columns) : 0, getScrollElement: () => ref.current, estimateSize: () => posterHeight + 60, overscan: 3 });
  useEffect(() => rows.measure(), [rows, posterHeight]);
  return (
    <div className="m-scroll" ref={ref}>
      {header}
      <div style={{ height: rows.getTotalSize(), position: 'relative' }}>
        {rows.getVirtualItems().map((row) => (
          <div key={row.key} className="m-grid-row" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, transform: `translateY(${row.start}px)` }}>
            {items.slice(row.index * columns, (row.index + 1) * columns).map((item) => {
              const p = toPoster(item);
              return <Poster key={p.id} item={p} favourite={favourites.has(p.id)} onTap={() => onTap(item)} onHold={() => onHold(item)} />;
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export const clock = (ms: number): string => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

export const plural = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { isOkHeld, isOkKey } from '../services/heldOk';
import { pageRect } from '../services/pointer';
import { moveFocusInList } from '../services/spatialNav';

export interface TvMenuItem {
  id: string;
  label: string;
  icon?: LucideIcon;
  danger?: boolean;
  /** Opens these instead of closing the menu. */
  items?: TvMenuItem[];
  onClick: () => void;
}

interface Props {
  title: string;
  subtitle?: string;
  items: TvMenuItem[];
  /** The item it belongs to (pageRect): the menu opens beside it. Without one: the element that has the highlight. */
  anchor?: ReturnType<typeof pageRect>;
  onDismiss: () => void;
}

/**
 * Exact Android TV long-press context popup menu (TvOptionsMenu.kt):
 * 264px compact card with title, subtitle, hairline divider, and 40px focusable rows.
 */
export function TvOptionsMenu({ title, subtitle, items: first, anchor, onDismiss }: Props) {
  const [items, setItems] = useState(first);
  useEffect(() => {
    if (items !== first) cardRef.current?.querySelector<HTMLElement>('.tv-focusable')?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items]);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [opener] = useState(() => {
    const el = document.activeElement;
    return anchor ?? (el && el !== document.body && el.getBoundingClientRect().height < window.innerHeight / 2 ? pageRect(el) : null);
  });
  // Below the item (above it near the bottom), a little to the right; always whole on the screen.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const screen = card?.parentElement && pageRect(card.parentElement);
    if (!card || !screen || !opener) return;
    const [w, h, edge] = [card.offsetWidth, card.offsetHeight, 16];
    const below = opener.bottom + 4;
    const y = below + h > screen.bottom - edge ? opener.top - h - 4 : below;
    card.style.position = 'absolute';
    card.style.left = `${Math.max(edge, Math.min(opener.left + 10, screen.right - w - edge))}px`;
    card.style.top = `${Math.max(edge, Math.min(y, screen.bottom - h - edge))}px`;
  }, [items, opener]);
  // Opened by a held OK: that OK (and its repeats) never chooses a row; the next press does.
  const blockOkRef = useRef(isOkHeld());

  useEffect(() => {
    const t = window.setTimeout(() => {
      const first = cardRef.current?.querySelector<HTMLElement>('.tv-focusable');
      first?.focus();
    }, 35);
    const onKeyUp = (e: KeyboardEvent) => {
      if (isOkKey(e)) blockOkRef.current = false;
    };
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: 65,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        aria-label={title}
        onKeyDown={(e) => {
          if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8 || e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onDismiss();
            return;
          }
          if (e.keyCode === 40 || e.keyCode === 38) {
            e.preventDefault();
            e.stopPropagation();
            moveFocusInList(cardRef.current, e.keyCode === 40 ? 'DOWN' : 'UP');
            return;
          }
          if (e.keyCode === 37 || e.keyCode === 39) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (isOkKey(e) && (blockOkRef.current || e.repeat)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        style={{
          width: 264,
          maxHeight: '78%',
          borderRadius: 10,
          background: 'var(--surface)',
          border: '1px solid var(--divider)',
          boxShadow: '0 16px 40px rgba(0,0,0,0.6)',
          padding: '6px 0 3px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: '4px 14px 2px', fontSize: 15, fontWeight: 600, color: 'var(--text)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {title}
        </div>
        {subtitle && (
          <div style={{ padding: '0 14px', fontSize: 12, color: 'var(--text3)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {subtitle}
          </div>
        )}
        <div style={{ margin: '6px 0 4px', height: 1, background: 'rgba(255,255,255,0.08)' }} />
        <div className="no-scrollbar" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', padding: '3px 6px' }}>
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.items) return setItems(item.items);
                  onDismiss();
                  item.onClick();
                }}
                className="tv-focusable tv-row-focus"
                style={{
                  width: '100%',
                  height: 40,
                  padding: '0 10px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'transparent',
                  color: item.danger ? 'var(--live)' : 'var(--text)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: 15,
                  fontWeight: 400,
                  textAlign: 'left',
                  flexShrink: 0,
                }}
              >
                {Icon && <Icon size={16} style={{ flexShrink: 0 }} />}
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

import { useState } from 'react';
import { Download, Film, Heart, LayoutGrid, Library, Link, Search, Settings, Tv } from 'lucide-react';
import { canSave } from '../../downloads';
import { byPointer } from '../services/pointer';
import { moveFocusInList } from '../services/spatialNav';
import type { ScreenTab } from '../types';

export const TV_RAIL_COLLAPSED = 72;
export const TV_RAIL_EXPANDED = 212;

export const NAV_ITEMS: Array<{ id: ScreenTab; label: string; icon: typeof Tv }> = [
  { id: 'search', label: 'Search', icon: Search },
  { id: 'live', label: 'TV', icon: Tv },
  { id: 'movies', label: 'Movies', icon: Film },
  { id: 'shows', label: 'Shows', icon: Library },
  ...(canSave() ? [{ id: 'downloads' as const, label: 'Recordings', icon: Download }] : []),
  { id: 'mylist', label: 'My list', icon: Heart },
  { id: 'single', label: 'Single stream', icon: Link },
  { id: 'multi', label: 'Multiview', icon: LayoutGrid },
];

interface Props {
  selected: ScreenTab;
  expandedAlways?: boolean;
  syncing?: boolean;
  railRef?: React.Ref<HTMLElement>;
  onSelect: (tab: ScreenTab) => void;
  onHasFocus?: (focused: boolean) => void;
  onRight?: () => void;
}

/**
 * Matches Android TV TvRail: collapsed 72px icon-only bar outside the guide,
 * smoothly expanding to 212px with labels whenever focused (or when expandedAlways is true).
 */
export function TvRail({
  selected,
  expandedAlways = false,
  syncing = false,
  railRef,
  onSelect,
  onHasFocus,
  onRight,
}: Props) {
  const [hasFocus, setHasFocus] = useState(false);
  // Chosen with the pointer: closed until the pointer has left it, or it would cover the page it opened.
  const [chosen, setChosen] = useState(false);
  const expanded = expandedAlways || (hasFocus && !chosen);
  const choose = (tab: ScreenTab) => {
    if (byPointer()) setChosen(true);
    onSelect(tab);
  };

  const setFocusState = (next: boolean) => {
    setHasFocus(next);
    onHasFocus?.(next);
  };

  return (
    // Takes the width of the closed menu; the open one lies over what is beside it, and that moves aside (index.css), as on Android.
    <div className={expandedAlways ? undefined : 'tv-rail'} style={{ position: 'relative', zIndex: 2, width: expandedAlways ? TV_RAIL_EXPANDED : TV_RAIL_COLLAPSED, height: '100%', flexShrink: 0 }}>
    <nav
      ref={railRef}
      aria-label="Main navigation"
      onMouseLeave={() => setChosen(false)}
      onFocusCapture={() => setFocusState(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocusState(false);
        }
      }}
      onKeyDown={(e) => {
        setChosen(false);
        if (e.keyCode === 40 || e.keyCode === 38) {
          e.preventDefault();
          e.stopPropagation();
          moveFocusInList(e.currentTarget, e.keyCode === 40 ? 'DOWN' : 'UP', 'button[data-nav-id]');
          return;
        }
        if (e.keyCode === 37) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (onRight && e.keyCode === 39) {
          e.preventDefault();
          e.stopPropagation();
          onRight();
        }
      }}
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: expanded ? TV_RAIL_EXPANDED : TV_RAIL_COLLAPSED,
        height: '100%',
        background: 'var(--surface)',
        borderRight: '1px solid var(--divider)',
        padding: '20px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        transition: 'width 200ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {/* Brand header */}
      <div style={{ height: 44, paddingLeft: 4, display: 'flex', alignItems: 'center', gap: 10 }}>
        <img
          src="./brand_logo.png"
          alt="Solapuri Streams"
          style={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'contain', flexShrink: 0 }}
        />
        {expanded && (
          <span
            style={{
              fontSize: 15,
              fontWeight: 600,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'clip',
            }}
          >
            Solapuri Streams
          </span>
        )}
      </div>

      <div style={{ height: 12 }} />

      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = selected === item.id;
        return (
          <button
            key={item.id}
            data-nav-id={item.id}
            type="button"
            aria-label={item.label}
            title={item.label}
            onClick={() => choose(item.id)}
            className="tv-focusable tv-row-focus"
            style={{
              width: '100%',
              height: 44,
              padding: '0 13px',
              borderRadius: 10,
              border: 'none',
              background: active ? 'var(--selected-bg)' : 'transparent',
              color: active ? 'var(--accent-text)' : 'var(--text2)',
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              fontSize: 15,
              fontWeight: active ? 600 : 500,
              textAlign: 'left',
              flexShrink: 0,
            }}
          >
            <Icon size={22} style={{ flexShrink: 0 }} />
            {expanded && <span style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}>{item.label}</span>}
          </button>
        );
      })}

      <div style={{ flex: 1 }} />

      {expanded && syncing && (
        <div style={{ fontSize: 11, color: 'var(--text3)', paddingLeft: 6, marginBottom: 4 }}>
          Updating guide…
        </div>
      )}

      <button
        data-nav-id="settings"
        type="button"
        aria-label="Settings"
        title="Settings"
        onClick={() => choose('settings')}
        className="tv-focusable tv-row-focus"
        style={{
          width: '100%',
          height: 44,
          padding: '0 13px',
          borderRadius: 10,
          border: 'none',
          background: selected === 'settings' ? 'var(--selected-bg)' : 'transparent',
          color: selected === 'settings' ? 'var(--accent-text)' : 'var(--text2)',
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          fontSize: 15,
          fontWeight: selected === 'settings' ? 600 : 500,
          textAlign: 'left',
          flexShrink: 0,
        }}
      >
        <Settings size={22} style={{ flexShrink: 0 }} />
        {expanded && <span style={{ whiteSpace: 'nowrap', overflow: 'hidden' }}>Settings</span>}
      </button>
    </nav>
    </div>
  );
}

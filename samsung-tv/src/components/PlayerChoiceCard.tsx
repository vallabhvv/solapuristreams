import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { isBackKey } from '../services/tizen';
import { moveFocusInList } from '../services/spatialNav';
import { RadioDot } from './SettingsRows';

export type PlayerChoiceSheet =
  | 'video'
  | 'audio'
  | 'audiodelay'
  | 'subtitles'
  | 'aspect'
  | 'speed'
  | 'sleep'
  | 'stream_options';

export interface PlayerChoiceOption {
  value: string;
  label: string;
  detail?: string;
  /** What the TV does differently: always shown. */
  note?: string;
  selected: boolean;
  radio?: boolean;
  dividerBefore?: boolean;
  /** An action, not a choice: the card closes after it. */
  closes?: boolean;
  onPick?: () => void;
}

interface AudioDelayProps {
  delayMs: number;
  onChange: (nextMs: number) => void;
}

interface Props {
  title: string;
  options: PlayerChoiceOption[];
  emptyMessage: string;
  audioDelay?: AudioDelayProps;
  onClose: () => void;
  onInteraction: () => void;
}

const EDGE_PX = 40;
const GAP_PX = 8;
const CARD_WIDTH = 300;

interface Place {
  left?: number;
  right?: number;
  top?: number;
  bottom: number | undefined;
  maxHeight: number;
  origin: string;
}

/**
 * The choices of one player button (Android AnchoredCard): the card grows out of the button that was pressed, above it
 * or below it, at most 60 % of the height. It stays open after a choice, which is marked at once; Back closes it.
 */
export function PlayerChoiceCard({ title, options, emptyMessage, audioDelay, onClose, onInteraction }: Props) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const minusRef = useRef<HTMLButtonElement | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const markRef = useRef<HTMLDivElement | null>(null);
  // The pressed button still has the focus when the card opens.
  const [button] = useState(() => (document.activeElement instanceof HTMLButtonElement && document.activeElement.closest('[data-player-buttons]') ? document.activeElement : null));
  const [place, setPlace] = useState<Place | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState(false);
  const checkMore = () => {
    const el = scrollRef.current;
    setMore(Boolean(el) && el!.scrollHeight - el!.scrollTop - el!.clientHeight > 6);
  };

  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const w = layer.offsetWidth;
    const h = layer.offsetHeight;
    const most = h * 0.6;
    if (!button?.isConnected) {
      setPlace({ right: 48, bottom: 100, maxHeight: Math.min(most, h - 100 - EDGE_PX), origin: '100% 100%' });
      return;
    }
    // The page is zoomed: newer TVs measure in screen pixels, older ones in the page's own.
    const k = layer.getBoundingClientRect().width / w || 1;
    const r = button.getBoundingClientRect();
    const center = (r.left + r.width / 2) / k;
    const left = Math.max(EDGE_PX, Math.min(center - CARD_WIDTH / 2, w - EDGE_PX - CARD_WIDTH));
    const originX = `${Math.round(center - left)}px`;
    if (r.top / k > h / 2) {
      const bottom = h - r.top / k + GAP_PX;
      setPlace({ left, bottom, maxHeight: Math.min(most, h - bottom - EDGE_PX), origin: `${originX} 100%` });
    } else {
      const top = r.bottom / k + GAP_PX;
      setPlace({ left, top, bottom: undefined, maxHeight: Math.min(most, h - top - EDGE_PX), origin: `${originX} 0` });
    }
  }, [button]);

  // The mark goes to what is chosen now.
  const chosen = options.findIndex((o) => o.selected);
  useLayoutEffect(() => {
    checkMore();
    const row = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    const mark = markRef.current;
    if (!mark) return;
    mark.style.opacity = row ? '1' : '0';
    if (!row) return;
    mark.style.height = `${row.offsetHeight}px`;
    mark.style.transform = `translateY(${row.offsetTop}px)`;
  }, [chosen, options.length, place]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!place) return;
      if (audioDelay && minusRef.current) {
        minusRef.current.focus();
        return;
      }
      const selectedBtn = cardRef.current?.querySelector<HTMLElement>('[data-selected="true"]:not([disabled])');
      const firstBtn = selectedBtn ?? cardRef.current?.querySelector<HTMLElement>('.tv-focusable:not([disabled])');
      if (firstBtn) {
        firstBtn.focus({ preventScroll: true });
        firstBtn.scrollIntoView({ block: 'center' });
      }
      else cardRef.current?.focus();
    }, 45);
    return () => window.clearTimeout(t);
    // Only when the card opens: a choice does not move the highlight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, place === null]);

  return (
    <div
      ref={layerRef}
      style={{
        position: 'fixed',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 48,
        pointerEvents: 'auto',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={cardRef}
        tabIndex={-1}
        className="tv-choice-card"
        aria-label={title}
        onKeyDown={(e) => {
          onInteraction();
          if (isBackKey(e)) {
            e.preventDefault();
            e.stopPropagation();
            onClose();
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
            if (audioDelay) {
              moveFocusInList(cardRef.current, e.keyCode === 39 ? 'DOWN' : 'UP');
            }
          }
        }}
        style={{
          position: 'fixed',
          visibility: place ? 'visible' : 'hidden',
          left: place?.left,
          right: place?.right,
          top: place?.top,
          bottom: place?.bottom,
          width: CARD_WIDTH,
          maxHeight: place?.maxHeight,
          transformOrigin: place?.origin,
          borderRadius: 18,
          background: 'rgba(26, 25, 30, 0.96)',
          border: '1px solid var(--divider)',
          boxShadow: '0 16px 40px rgba(0,0,0,0.55)',
          paddingTop: 16,
          paddingBottom: 10,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 600, color: 'var(--text)', padding: '0 20px 8px' }}>{title}</div>

        {audioDelay ? (
          <div style={{ padding: '0 22px 12px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <div style={{ fontSize: 12, color: 'var(--text2)', width: '100%' }}>
              Use when the sound is ahead of or behind the picture.
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 22, gap: 8 }}>
              <button
                ref={minusRef}
                type="button"
                onClick={() => audioDelay.onChange(Math.max(-2000, audioDelay.delayMs - 50))}
                className="tv-focusable tv-pill-focus"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  background: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  fontSize: 20,
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                −
              </button>
              <div style={{ width: 130, textAlign: 'center', fontSize: 20, fontWeight: 600 }}>
                {audioDelay.delayMs > 0 ? `+${audioDelay.delayMs}` : audioDelay.delayMs} ms
              </div>
              <button
                type="button"
                onClick={() => audioDelay.onChange(Math.min(2000, audioDelay.delayMs + 50))}
                className="tv-focusable tv-pill-focus"
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  background: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  fontSize: 20,
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                +
              </button>
            </div>
            <div style={{ fontSize: 11, color: 'var(--text3)', marginTop: 10 }}>
              + delays the sound, − brings it forward
            </div>
            {audioDelay.delayMs !== 0 && (
              <button
                type="button"
                onClick={() => audioDelay.onChange(0)}
                className="tv-focusable tv-pill-focus"
                style={{
                  marginTop: 16,
                  padding: '8px 18px',
                  borderRadius: 999,
                  background: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                Reset
              </button>
            )}
          </div>
        ) : (
          <div ref={scrollRef} onScroll={checkMore} className="no-scrollbar" style={{ overflowY: 'auto', padding: '2px 8px 4px' }}>
            <div ref={listRef} style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div ref={markRef} className="tv-choice-mark" style={{ opacity: 0 }} />
            {options.length === 0 ? (
              <div style={{ padding: '12px 14px', fontSize: 13, color: 'var(--text2)' }}>{emptyMessage}</div>
            ) : (
              options.map((opt) => (
                <div key={opt.value} style={{ display: 'contents' }}>
                  {opt.dividerBefore && (
                    <div role="separator" style={{ margin: '6px 8px', height: 1, background: 'var(--divider)' }} />
                  )}
                  <button
                    type="button"
                    data-selected={opt.selected ? 'true' : undefined}
                    disabled={!opt.onPick}
                    onClick={() => {
                      onInteraction();
                      opt.onPick?.();
                      if (opt.closes) onClose();
                    }}
                    className="tv-focusable tv-row-focus"
                    style={{
                      width: '100%',
                      position: 'relative',
                      minHeight: 44,
                      padding: '8px 12px',
                      borderRadius: 12,
                      border: 'none',
                      background: 'transparent',
                      opacity: opt.onPick ? 1 : 0.72,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      textAlign: 'left',
                      flexShrink: 0,
                      cursor: opt.onPick ? 'pointer' : 'default',
                    }}
                  >
                    {opt.radio && <RadioDot selected={opt.selected} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          fontSize: 16,
                          fontWeight: opt.selected ? 600 : 400,
                          color: opt.selected ? 'var(--accent-text)' : opt.onPick ? 'var(--text)' : 'var(--text2)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {opt.label}
                      </div>
                      {(opt.note || (!opt.radio && opt.detail)) && (
                        <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text3)', marginTop: 1 }}>
                          {opt.note ?? opt.detail}
                        </div>
                      )}
                    </div>
                    {opt.selected && <Check size={18} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />}
                  </button>
                </div>
              ))
            )}
            </div>
          </div>
        )}
        {more && <div className="tv-choice-more" />}
      </div>
    </div>
  );
}

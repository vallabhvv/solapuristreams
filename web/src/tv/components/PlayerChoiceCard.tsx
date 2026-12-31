import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { pageRect } from '../services/pointer';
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
  | 'stream_options'
  | 'record';

export interface PlayerChoiceOption {
  value: string;
  label: string;
  detail?: string;
  selected: boolean;
  radio?: boolean;
  dividerBefore?: boolean;
  /** Something is done, nothing is chosen: the card closes. After a choice it stays, with the new one marked. */
  action?: boolean;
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

/**
 * Android TV's AnchoredCard: grows out of the button that was pressed, above it or below it, at most 60 % of the height (without a
 * button on the screen: bottom right). The mark glides to what is chosen:
 * displays Video quality, Audio track, Audio delay stepper, Subtitles, Display mode,
 * Speed, Sleep timer, or Channel/Stream options with D-pad focus trapped cleanly inside.
 */
export function PlayerChoiceCard({ title, options, emptyMessage, audioDelay, onClose, onInteraction }: Props) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const minusRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const markRef = useRef<HTMLElement | null>(null);
  const [opener] = useState(() => {
    const el = document.activeElement;
    return el?.closest('.tv-action-btn, .tv-pill-focus') ? pageRect(el) : null;
  });
  const inUse = options.find((o) => o.selected)?.value;
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => setPicked(null), [inUse]);
  const isMarked = (o: PlayerChoiceOption) => (picked === null || o.action ? o.selected : o.value === picked);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const screen = card?.parentElement && pageRect(card.parentElement);
    if (!card || !screen) return;
    const height = screen.bottom - screen.top;
    const below = opener !== null && (opener.top + opener.bottom) / 2 < height / 2;
    const room = !opener ? height - 130 : below ? height - opener.bottom - 28 : opener.top - 28;
    card.style.maxHeight = `${Math.min(room, height * 0.6)}px`;
    if (!opener) return;
    const middle = (opener.left + opener.right) / 2;
    const left = Math.max(40, Math.min(middle - card.offsetWidth / 2, screen.right - card.offsetWidth - 40));
    card.style.left = `${left}px`;
    card.style.right = 'auto';
    card.style.bottom = 'auto';
    card.style.top = `${below ? opener.bottom + 8 : opener.top - 8 - card.offsetHeight}px`;
    card.style.transformOrigin = `${middle - left}px ${below ? 0 : 100}%`;
  }, [opener, options.length, title]);
  // The mark behind the row in use.
  useLayoutEffect(() => {
    const mark = markRef.current;
    const row = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    if (!mark) return;
    mark.style.opacity = row ? '1' : '0';
    if (row) {
      mark.style.height = `${row.offsetHeight}px`;
      mark.style.transform = `translateY(${row.offsetTop}px)`;
    }
  });

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (audioDelay && minusRef.current) {
        minusRef.current.focus();
        return;
      }
      const selectedBtn = cardRef.current?.querySelector<HTMLElement>('[data-selected="true"]:not([disabled])');
      const firstBtn = selectedBtn ?? cardRef.current?.querySelector<HTMLElement>('.tv-focusable:not([disabled])');
      if (firstBtn) firstBtn.focus();
      else cardRef.current?.focus();
    }, 45);
    return () => window.clearTimeout(t);
  }, [title, audioDelay]);

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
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
        aria-label={title}
        onKeyDown={(e) => {
          onInteraction();
          if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8 || e.key === 'Escape') {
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
          right: 48,
          bottom: 100,
          width: 300,
          animation: 'tv-grow 220ms cubic-bezier(0.2, 0.9, 0.3, 1.1)',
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
          <div ref={listRef} className="no-scrollbar" style={{ position: 'relative', overflowY: 'auto', display: 'flex', flexDirection: 'column', padding: '0 8px 4px' }}>
            <i ref={markRef} style={{ position: 'absolute', top: 0, left: 8, right: 8, borderRadius: 12, background: 'var(--selected-bg)', opacity: 0, transition: 'transform 260ms cubic-bezier(0.3, 0.9, 0.3, 1.1), height 160ms', pointerEvents: 'none' }} />
            {options.length === 0 ? (
              <div style={{ padding: '12px 14px', fontSize: 13, color: 'var(--text2)' }}>{emptyMessage}</div>
            ) : (
              options.map((opt) => (
                <div key={opt.value}>
                  {opt.dividerBefore && (
                    <div role="separator" style={{ margin: '6px 8px', height: 1, background: 'var(--divider)' }} />
                  )}
                  <button
                    type="button"
                    data-selected={isMarked(opt) ? 'true' : undefined}
                    aria-pressed={opt.action ? undefined : isMarked(opt)}
                    disabled={!opt.onPick}
                    onClick={() => {
                      onInteraction();
                      opt.onPick?.();
                      if (opt.action) onClose();
                      else setPicked(opt.value);
                    }}
                    className="tv-focusable tv-row-focus"
                    style={{
                      position: 'relative',
                      width: '100%',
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
                    {opt.radio && <RadioDot selected={isMarked(opt)} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        className="tv-row-strong"
                        style={{
                          fontSize: 16,
                          fontWeight: isMarked(opt) ? 600 : 400,
                          color: isMarked(opt) ? 'var(--accent-text)' : opt.onPick ? 'var(--text)' : 'var(--text2)',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {opt.label}
                      </div>
                      {!opt.radio && opt.detail && (
                        <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text3)', marginTop: 1 }}>
                          {opt.detail}
                        </div>
                      )}
                    </div>
                    {isMarked(opt) && <Check size={18} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />}
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

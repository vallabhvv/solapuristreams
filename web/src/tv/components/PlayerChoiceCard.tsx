import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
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
 * Exact Android TV bottom-right ChoiceCard (PlayerUi.kt lines 1468-1584):
 * displays Video quality, Audio track, Audio delay stepper, Subtitles, Display mode,
 * Speed, Sleep timer, or Channel/Stream options with D-pad focus trapped cleanly inside.
 */
export function PlayerChoiceCard({ title, options, emptyMessage, audioDelay, onClose, onInteraction }: Props) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const minusRef = useRef<HTMLButtonElement | null>(null);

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
          maxHeight: '64vh',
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
          <div className="no-scrollbar" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2, padding: '0 8px 4px' }}>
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
                    data-selected={opt.selected ? 'true' : undefined}
                    disabled={!opt.onPick}
                    onClick={() => {
                      onInteraction();
                      opt.onPick?.();
                      onClose();
                    }}
                    className="tv-focusable tv-row-focus"
                    style={{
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
                    {opt.radio && <RadioDot selected={opt.selected} />}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div
                        className="tv-row-strong"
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
                      {!opt.radio && opt.detail && (
                        <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text3)', marginTop: 1 }}>
                          {opt.detail}
                        </div>
                      )}
                    </div>
                    {opt.selected && <Check size={18} style={{ color: 'var(--accent-text)', flexShrink: 0 }} />}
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

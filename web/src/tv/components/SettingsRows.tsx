import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { createHeldKey, heldStep } from '../services/heldKeys';
import { moveSpatialFocus } from '../services/spatialNav';

export function SettingHeader({ text }: { text: string }) {
  return (
    <div
      style={{
        fontSize: 12,
        fontWeight: 600,
        color: 'var(--accent-text)',
        padding: '14px 14px 4px',
        letterSpacing: '0.02em',
      }}
    >
      {text}
    </div>
  );
}

export function SettingLinkRow({
  title,
  subtitle,
  linkPage,
  disabled,
  onClick,
}: {
  title: string;
  subtitle?: string;
  linkPage: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-link-page={linkPage}
      disabled={disabled}
      onClick={onClick}
      className="tv-focusable tv-row-focus"
      style={{
        width: '100%',
        minHeight: 46,
        padding: '9px 14px',
        borderRadius: 12,
        border: 'none',
        background: 'transparent',
        opacity: disabled ? 0.45 : 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        textAlign: 'left',
        flexShrink: 0,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 500 }}>{title}</div>
        {subtitle && (
          <div
            className="tv-row-dim"
            style={{
              fontSize: 12,
              color: 'var(--text2)',
              marginTop: 2,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
      <ChevronRight size={17} style={{ flexShrink: 0, opacity: 0.75 }} />
    </button>
  );
}

export function SettingToggleRow({
  title,
  subtitle,
  checked,
  disabled,
  onToggle,
}: {
  title: string;
  subtitle?: string;
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      className="tv-focusable tv-row-focus"
      style={{
        width: '100%',
        minHeight: 46,
        padding: '9px 14px',
        borderRadius: 12,
        border: 'none',
        background: 'transparent',
        opacity: disabled ? 0.45 : 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        textAlign: 'left',
        flexShrink: 0,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 500 }}>{title}</div>
        {subtitle && (
          <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>
            {subtitle}
          </div>
        )}
      </div>
      <div
        style={{
          width: 40,
          height: 22,
          borderRadius: 999,
          padding: 2,
          background: checked ? 'var(--primary)' : 'rgba(255,255,255,0.2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: checked ? 'flex-end' : 'flex-start',
          flexShrink: 0,
        }}
      >
        <div style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff' }} />
      </div>
    </button>
  );
}

export function SettingActionRow({
  title,
  subtitle,
  danger,
  accent,
  disabled,
  onClick,
}: {
  title: string;
  subtitle?: string;
  danger?: boolean;
  accent?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="tv-focusable tv-row-focus"
      style={{
        width: '100%',
        minHeight: 44,
        padding: '9px 14px',
        borderRadius: 12,
        border: 'none',
        background: accent ? 'rgba(164, 143, 216, 0.16)' : 'transparent',
        color: danger ? '#ff8b91' : accent ? 'var(--accent-text)' : 'var(--text)',
        opacity: disabled ? 0.45 : 1,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        textAlign: 'left',
        flexShrink: 0,
      }}
    >
      <div style={{ fontSize: 15, fontWeight: accent ? 600 : 500 }}>{title}</div>
      {subtitle && (
        <div className="tv-row-dim" style={{ fontSize: 12, color: danger ? '#ffb4b8' : 'var(--text2)', marginTop: 2 }}>
          {subtitle}
        </div>
      )}
    </button>
  );
}

export function SettingInfoRow({ title, value }: { title: string; value: string }) {
  return (
    <div
      style={{
        width: '100%',
        minHeight: 42,
        padding: '8px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)' }}>{title}</div>
      <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>{value}</div>
    </div>
  );
}

/**
 * A paragraph of a text page (Terms of use, Privacy policy). Each paragraph takes the highlight, so Up/Down on the
 * remote reads through the page; the Magic Remote wheel scrolls it.
 */
export function SettingTextBlock({ heading, text }: { heading?: string; text: string }) {
  return (
    <div
      tabIndex={0}
      className="tv-focusable"
      style={{
        width: '100%',
        padding: '8px 14px',
        borderRadius: 10,
        flexShrink: 0,
        cursor: 'default',
      }}
    >
      {heading && <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)', marginBottom: 3 }}>{heading}</div>}
      <div style={{ fontSize: 13, color: 'var(--text2)', lineHeight: 1.45 }}>{text}</div>
    </div>
  );
}

export function RadioDot({ selected }: { selected: boolean }) {
  return (
    <div
      style={{
        width: 20,
        height: 20,
        borderRadius: '50%',
        border: `2px solid ${selected ? 'var(--primary)' : 'rgba(255,255,255,0.5)'}`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {selected && <div style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--primary)' }} />}
    </div>
  );
}

export function SettingMoveRow({
  moveId,
  title,
  active,
  onTogglePick,
  listSize,
  onMove,
}: {
  listSize: number;
  moveId?: string;
  title: string;
  active: boolean;
  onTogglePick: () => void;
  /** Rows to move by; -Infinity / Infinity: to the top / bottom. */
  onMove: (delta: number) => void;
}) {
  const heldSide = useRef(createHeldKey()).current;
  return (
    <button
      type="button"
      data-move-id={moveId}
      onClick={onTogglePick}
      onKeyDown={(e) => {
        if (!active) return;
        if (e.keyCode === 38) {
          e.preventDefault();
          e.stopPropagation();
          onMove(-heldStep(listSize));
        } else if (e.keyCode === 40) {
          e.preventDefault();
          e.stopPropagation();
          onMove(heldStep(listSize));
        } else if (e.keyCode === 37 || e.keyCode === 39) {
          e.preventDefault();
          e.stopPropagation();
          const toEnd = e.keyCode === 37 ? -Infinity : Infinity;
          if (!heldSide.done()) heldSide.press(() => onMove(toEnd));
        } else if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8) {
          e.preventDefault();
          e.stopPropagation();
          onTogglePick();
        }
      }}
      onKeyUp={() => heldSide.release()}
      className="tv-focusable tv-row-focus"
      style={{
        width: '100%',
        minHeight: 44,
        padding: '8px 14px',
        borderRadius: 12,
        border: active ? '1.5px solid var(--primary)' : 'none',
        background: active ? 'var(--selected-bg)' : 'transparent',
        color: active ? 'var(--accent-text)' : 'var(--text)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        textAlign: 'left',
        flexShrink: 0,
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: active ? 600 : 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {title}
        </div>
        {active && (
          <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text2)' }}>
            ▲ ▼ to move · hold ◀ for the top, ▶ for the bottom · OK to drop
          </div>
        )}
      </div>
      <span style={{ fontSize: 15, opacity: 0.75 }}>⇅</span>
    </button>
  );
}

export function SettingsTextDialog({
  title,
  initialValue,
  hint,
  secret,
  onSave,
  onCancel,
}: {
  title: string;
  initialValue: string;
  hint?: string;
  secret?: boolean;
  onSave: (val: string) => void;
  onCancel: () => void;
}) {
  const [val, setVal] = useState(secret ? '' : initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: 75,
        background: 'rgba(0,0,0,0.68)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <div
        ref={modalRef}
        onKeyDown={(e) => {
          if (e.keyCode === 461 || e.keyCode === 27) {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.keyCode === 40 || e.keyCode === 38 || e.keyCode === 37 || e.keyCode === 39) {
            e.preventDefault();
            e.stopPropagation();
            const dir = e.keyCode === 40 ? 'DOWN' : e.keyCode === 38 ? 'UP' : e.keyCode === 39 ? 'RIGHT' : 'LEFT';
            moveSpatialFocus(dir, modalRef.current);
          }
        }}
        style={{
          width: 440,
          maxWidth: '92vw',
          background: 'var(--surface)',
          border: '1px solid var(--divider)',
          borderRadius: 16,
          padding: 22,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 600 }}>{title}</div>
        <input
          ref={inputRef}
          type={secret ? 'password' : 'text'}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          placeholder={hint}
          className="tv-focusable"
          style={{
            background: 'var(--raised)',
            border: '1px solid var(--divider)',
            borderRadius: 10,
            padding: '11px 14px',
            fontSize: 15,
            color: 'var(--text)',
          }}
        />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            type="button"
            onClick={onCancel}
            className="tv-focusable tv-pill-focus"
            style={{ background: 'var(--raised)', border: '1px solid var(--divider)', borderRadius: 999, padding: '8px 18px', fontSize: 14, fontWeight: 600 }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(val.trim())}
            className="tv-focusable tv-pill-focus"
            style={{ background: 'var(--primary)', color: 'var(--on-primary)', border: 'none', borderRadius: 999, padding: '8px 20px', fontSize: 14, fontWeight: 700 }}
          >
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

export function SettingsConfirmDialog({
  title,
  message,
  confirmLabel,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => cancelRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: 75,
        background: 'rgba(0,0,0,0.68)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
      }}
    >
      <div
        ref={modalRef}
        onKeyDown={(e) => {
          if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8) {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          } else if (e.keyCode === 37 || e.keyCode === 39 || e.keyCode === 38 || e.keyCode === 40) {
            e.preventDefault();
            e.stopPropagation();
            const dir = e.keyCode === 40 ? 'DOWN' : e.keyCode === 38 ? 'UP' : e.keyCode === 39 ? 'RIGHT' : 'LEFT';
            moveSpatialFocus(dir, modalRef.current);
          }
        }}
        style={{
          width: 440,
          maxWidth: '92vw',
          background: 'var(--surface)',
          border: '1px solid var(--divider)',
          borderRadius: 16,
          padding: 22,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ fontSize: 18, fontWeight: 600 }}>{title}</div>
        <div style={{ fontSize: 14, color: 'var(--text2)', lineHeight: 1.45 }}>{message}</div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="tv-focusable tv-pill-focus"
            style={{ background: 'var(--raised)', border: '1px solid var(--divider)', borderRadius: 999, padding: '8px 18px', fontSize: 14, fontWeight: 600 }}
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="tv-focusable tv-pill-focus"
            style={{
              background: danger ? '#e5484d' : 'var(--primary)',
              color: danger ? '#fff' : 'var(--on-primary)',
              border: 'none',
              borderRadius: 999,
              padding: '8px 20px',
              fontSize: 14,
              fontWeight: 700,
            }}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

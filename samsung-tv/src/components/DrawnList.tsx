import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { heldStep } from '../services/heldKeys';
import { isOkKey } from '../services/heldOk';
import { isBackKey } from '../services/tizen';
import { useWheelSteps } from '../services/wheel';
import type { GuideGroupItem } from './TvGuideScreen';

interface Props {
  label: string;
  count: number;
  rowHeight: number;
  /** The highlighted row. */
  index: number;
  /** One row; give it a key and `data-hl={i === index}`. */
  row: (i: number) => React.ReactNode;
  /** Magic Remote wheel: one row per notch. */
  onWheelStep: (delta: 1 | -1) => void;
  wheel?: boolean;
  listRef?: React.RefObject<HTMLDivElement | null>;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onKeyUp?: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onFocus?: () => void;
  onBlur?: (e: React.FocusEvent<HTMLDivElement>) => void;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

/**
 * A list that is run through quickly: one focusable element whose highlight is drawn, and only the rows on screen are
 * built. One step changes two rows, however long the list is.
 */
export function DrawnList({ label, count, rowHeight, index, row, onWheelStep, wheel = true, listRef, onKeyDown, onKeyUp, onFocus, onBlur, style, children }: Props) {
  const own = useRef<HTMLDivElement | null>(null);
  const [height, setHeight] = useState(0);
  const topRef = useRef(-1);
  const wheelRef = useWheelSteps(onWheelStep, wheel);

  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      own.current = el;
      if (listRef) listRef.current = el;
      wheelRef(el);
    },
    [listRef, wheelRef],
  );

  useLayoutEffect(() => {
    const el = own.current;
    if (!el) return;
    const measure = () => setHeight(el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The highlight keeps one row of view above and below it; a far jump puts it in the middle.
  const rows = Math.max(1, Math.floor(height / rowHeight));
  const spare = rows > 2 ? 1 : 0;
  let top = topRef.current;
  if (top < 0 || index < top - rows || index >= top + rows * 2) top = index - (rows >> 1);
  else if (index < top + spare) top = index - spare;
  else if (index > top + rows - 1 - spare) top = index - rows + 1 + spare;
  top = Math.max(0, Math.min(top, count - rows));
  useEffect(() => {
    if (height > 0) topRef.current = top;
  });

  const shown: React.ReactNode[] = [];
  if (height > 0) for (let i = top; i < Math.min(count, top + rows + 1); i++) shown.push(row(i));

  return (
    <div
      ref={attach}
      role="listbox"
      aria-label={label}
      tabIndex={0}
      className="tv-focusable tv-list"
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onFocus={onFocus}
      onBlur={onBlur}
      style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', cursor: 'default', ...style }}
    >
      {children}
      {shown}
    </div>
  );
}

const GROUP_ROW = 39;
/** A group loads once the highlight rests on it, not on every group passed on the way. */
const SETTLE_MS = 320;

interface GroupListProps {
  groups: GuideGroupItem[];
  selectedId: string;
  listRef?: React.RefObject<HTMLDivElement | null>;
  /** The highlight rests on a group. */
  onSettle: (id: string) => void;
  /** OK, Right or a click. */
  onEnter: (id: string) => void;
  onLeft: () => void;
  /** Without it Back is left to the page. */
  onBack?: () => void;
  onInteraction?: () => void;
}

/** The groups of the guide, the player's channel list, Movies and Shows. */
export function GroupList({ groups, selectedId, listRef, onSettle, onEnter, onLeft, onBack, onInteraction }: GroupListProps) {
  const [index, setIndex] = useState(() => Math.max(0, groups.findIndex((g) => g.id === selectedId)));
  const timer = useRef<number | null>(null);
  const stop = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => stop, []);

  // Another group was chosen elsewhere (or the list changed): the highlight goes to it.
  useEffect(() => {
    if (timer.current !== null) return;
    const at = groups.findIndex((g) => g.id === selectedId);
    setIndex((i) => (at >= 0 ? at : Math.min(i, Math.max(0, groups.length - 1))));
  }, [groups, selectedId]);

  const go = (to: number) => {
    const next = Math.max(0, Math.min(groups.length - 1, to));
    onInteraction?.();
    setIndex(next);
    stop();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      if (groups[next] && groups[next].id !== selectedId) onSettle(groups[next].id);
    }, SETTLE_MS);
  };
  const enter = (i: number) => {
    stop();
    setIndex(i);
    if (groups[i]) onEnter(groups[i].id);
  };

  return (
    <DrawnList
      label="Groups"
      count={groups.length}
      rowHeight={GROUP_ROW}
      index={index}
      listRef={listRef}
      onWheelStep={(d) => go(index + d)}
      onKeyDown={(e) => {
        const code = e.keyCode;
        if (code === 40) go(index + heldStep(groups.length));
        else if (code === 38) go(index - heldStep(groups.length));
        else if (code === 39 || isOkKey(e)) {
          if (!e.repeat) enter(index);
        } else if (code === 37) {
          stop();
          onLeft();
        } else if (onBack && isBackKey(e)) {
          stop();
          onBack();
        } else return;
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ padding: 2 }}
      row={(i) => {
        const g = groups[i];
        const inUse = g.id === selectedId;
        return (
          <div
            key={g.id}
            role="option"
            aria-selected={inUse}
            data-row
            data-hl={i === index}
            onClick={() => enter(i)}
            className="tv-list-row"
            style={{
              height: GROUP_ROW - 3,
              marginBottom: 3,
              padding: '0 12px',
              borderRadius: 8,
              background: inUse ? 'var(--selected-bg)' : 'transparent',
              color: inUse ? 'var(--accent-text)' : 'var(--text2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 14,
              fontWeight: inUse ? 600 : 500,
            }}
          >
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{g.name}</span>
            <span className="tv-row-dim" style={{ fontSize: 11, color: 'var(--text3)' }}>
              {g.count}
            </span>
          </div>
        );
      }}
    />
  );
}

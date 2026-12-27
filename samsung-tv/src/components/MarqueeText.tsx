import { useLayoutEffect, useRef } from 'react';

interface Props {
  text: string;
  /** The item is highlighted: its full name scrolls when it does not fit. */
  active: boolean;
  style?: React.CSSProperties;
  className?: string;
}

const GAP_PX = 36;
const VELOCITY_PX_S = 56;
const PAUSE_MS = 900;

/**
 * One-line name (Android TV `tvTitleMarquee`): inactive names end with "…"; the highlighted name, when it does not
 * fit, scrolls smoothly after a short pause, twice, then stops at its start.
 */
export function MarqueeText({ text, active, style, className }: Props) {
  const outerRef = useRef<HTMLSpanElement | null>(null);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const copyRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const wrap = wrapRef.current;
    const inner = textRef.current;
    const copy = copyRef.current;
    if (!active || !outer || !wrap || !inner || !copy || typeof wrap.animate !== 'function') return;
    const textWidth = inner.offsetWidth;
    if (textWidth <= outer.clientWidth + 1) return;
    copy.style.display = 'inline';
    const dist = textWidth + GAP_PX;
    const total = (dist / VELOCITY_PX_S) * 1000 + PAUSE_MS;
    const anim = wrap.animate(
      [
        { transform: 'translateX(0px)', offset: 0 },
        { transform: 'translateX(0px)', offset: PAUSE_MS / total },
        { transform: `translateX(${-dist}px)`, offset: 1 },
      ],
      { duration: total, iterations: 2, easing: 'linear' },
    );
    anim.onfinish = () => {
      copy.style.display = 'none';
    };
    return () => {
      anim.cancel();
      copy.style.display = 'none';
    };
  }, [active, text]);

  return (
    <span
      ref={outerRef}
      className={className}
      style={{
        display: 'block',
        minWidth: 0,
        overflow: 'hidden',
        whiteSpace: 'nowrap',
        textOverflow: active ? 'clip' : 'ellipsis',
        ...style,
      }}
    >
      {active ? (
        <span ref={wrapRef} style={{ display: 'inline-block', whiteSpace: 'nowrap' }}>
          <span ref={textRef}>{text}</span>
          <span ref={copyRef} aria-hidden style={{ display: 'none', paddingLeft: GAP_PX }}>
            {text}
          </span>
        </span>
      ) : (
        text
      )}
    </span>
  );
}

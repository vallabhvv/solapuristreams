import { useEffect, useRef, useState } from 'react';

/** The whole animation, appearance to exit (Android TV BrandIntro). */
export const INTRO_DURATION_MS = 5_000;
const EXIT_MS = 700;
const BACKDROP_OUT_MS = 380;

export const BRAND_NAME = 'Solapuri Streams';
export const BRAND_TAGLINE = 'Your World of Entertainment, One App.';

interface Props {
  /** The logo and texts have left: returns how long the background stays (for the player to cover it). */
  onContentGone: () => number;
  /** The background is gone. */
  onFinished: () => void;
}

/**
 * Start animation on each opening of the app: the logo grows in, the name and the tagline rise into place, a thin
 * accent line fills, then everything leaves smoothly. Remote keys do not reach the screen underneath; any key ends
 * it sooner. The last channel opens behind it, so it is already playing when the animation ends.
 */
export function BrandIntro({ onContentGone, onFinished }: Props) {
  const [phase, setPhase] = useState<'show' | 'exit' | 'backdrop'>('show');
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const goneRef = useRef(onContentGone);
  goneRef.current = onContentGone;
  const finishedRef = useRef(onFinished);
  finishedRef.current = onFinished;

  useEffect(() => {
    const timers: number[] = [];
    let exited = false;
    const exit = () => {
      if (exited) return;
      exited = true;
      setPhase('exit');
      timers.push(
        window.setTimeout(() => {
          const keep = Math.max(0, goneRef.current());
          timers.push(
            window.setTimeout(() => {
              setPhase('backdrop');
              timers.push(window.setTimeout(() => finishedRef.current(), BACKDROP_OUT_MS));
            }, keep),
          );
        }, EXIT_MS),
      );
    };
    timers.push(window.setTimeout(exit, INTRO_DURATION_MS - EXIT_MS));

    // Keys stay with the animation; releasing any key ends it sooner.
    const swallow = (e: KeyboardEvent) => {
      // Samsung Exit (10182) must close the app at once, even during the animation: let it through.
      if (e.keyCode === 10182) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type === 'keyup') exit();
    };
    window.addEventListener('keydown', swallow, true);
    window.addEventListener('keyup', swallow, true);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('keydown', swallow, true);
      window.removeEventListener('keyup', swallow, true);
    };
  }, []);

  return (
    <div
      className={`brand-intro brand-intro--${phase}`}
      onClick={(e) => e.stopPropagation()}
      style={{ ['--intro-fill-ms' as string]: `${INTRO_DURATION_MS - EXIT_MS - 900}ms` }}
    >
      <div className="brand-intro__content">
        <img className="brand-intro__logo" src="./brand_logo.png" alt="" />
        <div className="brand-intro__name">{BRAND_NAME}</div>
        <div className="brand-intro__tagline">{BRAND_TAGLINE}</div>
        <div className="brand-intro__track">
          <div className="brand-intro__fill" />
        </div>
      </div>
    </div>
  );
}

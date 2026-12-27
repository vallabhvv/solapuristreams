import { useCallback } from 'react';
import { togglePictureInPicture } from '../../bridge/player';
import type { AspectRatioMode } from '../services/tauri-bridge';

/** The browser shows its own small window; the page itself stays as it is. */
export function usePipMode(_aspectMode: AspectRatioMode) {
  const togglePip = useCallback(() => togglePictureInPicture().catch((e: unknown) => console.warn('[PiP]', e)), []);
  const nothing = useCallback(() => {}, []);
  return { pipMode: false, pipControlsVisible: false, togglePip, exitPip: togglePip, showPipControls: nothing };
}

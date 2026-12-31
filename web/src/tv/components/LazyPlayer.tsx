// The players for all kinds of streams are more than 1 MB: they come after the first screen.
import { lazy } from 'react';

export const LiveVideoPlayer = lazy(() => import('./LiveVideoPlayer').then((m) => ({ default: m.LiveVideoPlayer })));

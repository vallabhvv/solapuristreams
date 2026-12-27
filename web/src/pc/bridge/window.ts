// The browser tab in the role of the app window.
type Unlisten = () => void;

const on = (target: EventTarget, type: string, run: (e: Event) => void): Unlisten => {
  target.addEventListener(type, run);
  return () => target.removeEventListener(type, run);
};

const size = () => ({ width: window.innerWidth * devicePixelRatio, height: window.innerHeight * devicePixelRatio });

const tab = {
  label: 'main',
  isFullscreen: async () => Boolean(document.fullscreenElement),
  setFullscreen: async (full: boolean) => {
    if (full && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    else if (!full && document.fullscreenElement) await document.exitFullscreen();
  },
  isMaximized: async () => false,
  isMinimized: async () => false,
  isVisible: async () => !document.hidden,
  isFocused: async () => document.hasFocus(),
  isAlwaysOnTop: async () => false,
  scaleFactor: async () => devicePixelRatio,
  innerSize: async () => size(),
  outerSize: async () => size(),
  outerPosition: async () => ({ x: 0, y: 0 }),
  innerPosition: async () => ({ x: 0, y: 0 }),
  maximize: async () => {},
  unmaximize: async () => {},
  minimize: async () => {},
  show: async () => {},
  setFocus: async () => {},
  close: async () => window.close(),
  startDragging: async () => {},
  setMinSize: async (_s: unknown) => {},
  setSize: async (_s: unknown) => {},
  setPosition: async (_p: unknown) => {},
  setAlwaysOnTop: async (_on: boolean) => {},
  setTitle: async (title: string) => void (document.title = title),
  onResized: async (run: (e: any) => void) => on(window, 'resize', () => run({ payload: size() })),
  onMoved: async (_run: (e: any) => void) => () => {},
  onFocusChanged: async (run: (e: { payload: boolean }) => void) => {
    const off = [on(window, 'focus', () => run({ payload: true })), on(window, 'blur', () => run({ payload: false }))];
    return () => off.forEach((f) => f());
  },
  onCloseRequested: async (run: (e: { preventDefault: () => void }) => void) => on(window, 'pagehide', () => void run({ preventDefault: () => {} })),
};

export const getCurrentWindow = () => tab;
export const currentMonitor = async () => ({
  name: 'browser', position: { x: 0, y: 0 }, scaleFactor: devicePixelRatio,
  size: { width: screen.width * devicePixelRatio, height: screen.height * devicePixelRatio },
});

export class LogicalSize {
  constructor(readonly width: number, readonly height: number) {}
}
export class LogicalPosition {
  constructor(readonly x: number, readonly y: number) {}
}

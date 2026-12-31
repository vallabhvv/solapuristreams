// Commands of the Windows app's Rust side, answered in the browser.
import { calendarCommands } from './calendar';
import { emit } from './event';
import { playerCommands } from './player';

const worker = new Worker(new URL('./db.worker.ts', import.meta.url), { type: 'module' });
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
let nextId = 0;

worker.onmessage = ({ data }) => {
  if (data.event) return emit(data.event, data.payload);
  const call = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error === 'DATABASE_IN_USE') window.dispatchEvent(new Event('solapuri:in-use'));
  if (data.error) call?.reject(new Error(data.error));
  else call?.resolve(data.result);
};

// The database is let go when the page closes, so the next page (a reload, another tab) can open it at once.
window.addEventListener('pagehide', () => setTimeout(() => worker.terminate(), 0));
// "Use it here" in another tab: this one lets go.
new BroadcastChannel('solapuri-database').onmessage = () => {
  worker.terminate();
  window.dispatchEvent(new Event('solapuri:in-use'));
};
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});

export function dbCall<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, cmd, args });
  });
}

const DATABASE = /^(bulk_|update_source_meta$|stream_parse_epg|cache_entire_epg_db$|title_search)/;
const nothing = () => null;

const others: Record<string, (a: any) => unknown> = {
  init_database: nothing,
  health_check: () => 'ok',
  epg_bulk_load_start: nothing,
  epg_bulk_load_finish: nothing,
  epg_timing_run_end: nothing,
  open_external_url: ({ url }) => void window.open(url, '_blank', 'noopener'),
  get_opensubtitles_credentials: nothing,
  // Asked at every start of the Windows app; there is nothing to do for them here.
  cast_start_discovery: nothing,
  cast_stop_discovery: nothing,
  set_app_icon: nothing,
  set_minimize_to_tray: nothing,
  set_launch_at_startup: nothing,
  set_audio_visualizer_active: nothing,
  // Streams of the Windows app's own player in more windows; here every window is a part of the page.
  multiview_canvas_stop: nothing,
  multiview_canvas_stop_all: nothing,
  multiview_canvas_set_property: nothing,
  mpv_set_verbose_logging: nothing,
};

export async function invoke<T = any>(cmd: string, args: Record<string, any> = {}): Promise<T> {
  if (DATABASE.test(cmd)) {
    return dbCall<T>(cmd, args);
  }
  const run = playerCommands[cmd] ?? calendarCommands[cmd] ?? others[cmd];
  if (!run) throw new Error(`Not available in the browser: ${cmd}`);
  return (await run(args)) as T;
}

export const convertFileSrc = (path: string): string => path;

export class Channel<T = unknown> {
  onmessage: (message: T) => void = () => {};
}

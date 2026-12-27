// Web version: the downloads page of the Windows app shows the list that every layout shares (src/downloads.ts).
// The browser writes the files into its own download folder, so there is no path, no pause and no playing from here.
import { create } from 'zustand';
import { download, getDownloads, onDownloads, removeSaved, stopSaving, type Saved } from '../../../downloads';
import { useToastStore } from './toastStore';

export interface DownloadItem {
  id: string;
  title: string;
  url: string;
  savePath: string;
  status: 'downloading' | 'queued' | 'completed' | 'failed' | 'canceled' | 'paused';
  progress: number;
  bytesWritten: number;
  totalBytes: number | null;
  speedBytes: number;
  error?: string;
  statusText?: string;
  addedAt: number;
  durationSecs?: number;
  poster?: string;
  watchProgressSeconds?: number;
}

export interface PendingStalkerDownload {
  title: string;
  url: string;
}

interface DownloadState {
  downloads: DownloadItem[];
  /** Stalker portals do not work in a browser. */
  pendingStalkerDownload: PendingStalkerDownload | null;
  startDownload: (title: string, url: string, userAgent?: string, durationSecs?: number, preResolvedSavePath?: string, poster?: string, sourceId?: string, directUrl?: string, extractSubtitles?: boolean, category?: 'Movies' | 'Series') => Promise<void>;
  confirmStalkerDownload: (extractSubtitles: boolean) => Promise<void>;
  cancelStalkerDownload: () => void;
  cancelDownload: (id: string) => Promise<void>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  removeDownload: (id: string) => void;
  clearCompleted: () => void;
  saveDownloadProgress: (savePath: string, progressSeconds: number, durationSecs?: number) => void;
}

const STATUS = { waiting: 'queued', saving: 'downloading', saved: 'completed', stopped: 'canceled', failed: 'failed' } as const;
/** For the speed: what each one had a moment ago. */
const before = new Map<string, { at: number; done: number; speed: number }>();

function toItem(s: Saved): DownloadItem {
  const now = Date.now();
  let last = before.get(s.id);
  if (s.state !== 'saving') before.delete(s.id);
  else if (!last || now - last.at > 900) {
    last = { at: now, done: s.done, speed: last ? ((s.done - last.done) * 1000) / (now - last.at) : 0 };
    before.set(s.id, last);
  }
  return {
    id: s.id,
    title: s.title,
    url: s.url ?? '',
    savePath: s.file,
    status: STATUS[s.state],
    progress: s.state === 'saved' ? 100 : s.size ? (s.done / s.size) * 100 : 0,
    bytesWritten: s.done,
    totalBytes: s.size || null,
    speedBytes: s.state === 'saving' ? (last?.speed ?? 0) : 0,
    error: s.note,
    addedAt: s.at,
    poster: s.poster,
  };
}

export const useDownloadStore = create<DownloadState>()(() => ({
  downloads: getDownloads().map(toItem),
  pendingStalkerDownload: null,
  startDownload: async (title, url, _userAgent, _durationSecs, _path, poster, _sourceId, _directUrl, _subtitles, category) => {
    useToastStore.getState().addToast(download(url, title, category === 'Series' ? 'episode' : 'movie', poster), 'success');
  },
  confirmStalkerDownload: async () => {},
  cancelStalkerDownload: () => {},
  cancelDownload: async (id) => stopSaving(id),
  pauseDownload: async () => {},
  resumeDownload: async () => {},
  removeDownload: removeSaved,
  clearCompleted: () => getDownloads().filter((s) => s.state !== 'saving' && s.state !== 'waiting').forEach((s) => removeSaved(s.id)),
  saveDownloadProgress: () => {},
}));

onDownloads(() => useDownloadStore.setState({ downloads: getDownloads().map(toItem) }));

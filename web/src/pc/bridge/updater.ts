// The page is always the newest version.
export type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' };
export interface Update {
  version: string;
  currentVersion: string;
  body?: string;
  date?: string;
  downloadAndInstall: (onEvent?: (e: DownloadEvent) => void) => Promise<void>;
  download: (onEvent?: (e: DownloadEvent) => void) => Promise<void>;
  install: () => Promise<void>;
}
export const check = async (_options?: unknown): Promise<Update | null> => null;

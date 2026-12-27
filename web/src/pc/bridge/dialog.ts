import { pickFile } from './files';

interface Options {
  filters?: Array<{ name: string; extensions: string[] }>;
  defaultPath?: string;
  multiple?: boolean;
  directory?: boolean;
  recursive?: boolean;
  title?: string;
}

export async function open(options: Options = {}): Promise<any> {
  if (options.directory) throw new Error('Folders cannot be chosen in the browser.');
  const path = await pickFile(options.filters?.flatMap((f) => f.extensions) ?? []);
  return path && options.multiple ? [path] : path;
}

/** The browser asks where to save (or uses its download folder) when the file is written. */
export const save = async (options: Options = {}): Promise<string | null> => options.defaultPath ?? 'solapuri-streams.txt';

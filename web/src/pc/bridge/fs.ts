import { INSIDE, keepFile, pickedBytes, pickedText, saveFile } from './files';

export const BaseDirectory = { AppLocalData: 0, AppData: 1 } as const;

export const readFile = async (path: string): Promise<Uint8Array<ArrayBuffer>> => pickedBytes(path);
export async function readTextFile(path: string, _options?: unknown): Promise<string> {
  const text = pickedText(path);
  if (text === null) throw new Error('The browser can only read this file again after you choose it again.');
  return text;
}
export const writeTextFile = async (path: string, content: string, _options?: unknown): Promise<void> =>
  path.startsWith(INSIDE) ? keepFile(path, new TextEncoder().encode(content)) : saveFile(path.split(/[\\/]/).pop()!, content);
export const writeFile = async (path: string, content: Uint8Array<ArrayBuffer>, _options?: unknown): Promise<void> =>
  saveFile(path.split(/[\\/]/).pop()!, content);
export const mkdir = async (_path: string, _options?: unknown): Promise<void> => {};
export const readDir = async (_path: string): Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>> => [];
export const remove = async (_path: string): Promise<void> => {};
export const exists = async (_path: string): Promise<boolean> => false;

// Files the user picked in this visit. The page never sees real paths, so the file's name stands in for one.
/** Where files live that only the page itself needs (picked playlists, downloaded subtitles). */
export const INSIDE = '/browser/';

const picked = new Map<string, { bytes: Uint8Array<ArrayBuffer> }>();

export function pickedText(path: string): string | null {
  const file = picked.get(path);
  return file ? new TextDecoder().decode(file.bytes) : null;
}

export function pickedBytes(path: string): Uint8Array<ArrayBuffer> {
  const file = picked.get(path);
  if (!file) throw new Error('The browser can only read this file again after you choose it again.');
  return file.bytes;
}

export function pickFile(extensions: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = extensions.map((e) => `.${e}`).join(',');
    input.oncancel = () => resolve(null);
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const path = `${INSIDE}${file.name}`;
      picked.set(path, { bytes: new Uint8Array(await file.arrayBuffer()) });
      resolve(path);
    };
    input.click();
  });
}

export function keepFile(path: string, bytes: Uint8Array<ArrayBuffer>): void {
  picked.set(path, { bytes });
}

export function saveFile(name: string, content: BlobPart): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

// The last picture stays on the screen while the next channel, another language or another minute of a recording opens: no black
// in between. On TVs that show videos past the page it stays black, as before.

/** Draws what the video shows now. The canvas lies over the video and has its shape. */
export function keepPicture(video: HTMLVideoElement, canvas: HTMLCanvasElement | null): void {
  if (!canvas || !video.videoWidth || video.readyState < 2) return;
  const scale = Math.min(1, 1280 / video.videoWidth);
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  try {
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.style.visibility = 'visible';
  } catch {
    dropPicture(canvas);
  }
}

export function dropPicture(canvas: HTMLCanvasElement | null): void {
  if (!canvas || canvas.style.visibility === 'hidden') return;
  canvas.style.visibility = 'hidden';
  // Gives its memory back.
  canvas.width = canvas.height = 0;
}

let last = 0;
/** Before a channel is opened: at once for one press, a little later while more presses follow, so that only the last one is asked for. */
export function settleMs(first: number): number {
  const now = Date.now();
  const quick = now - last < 900;
  last = now;
  return quick ? 450 : first;
}

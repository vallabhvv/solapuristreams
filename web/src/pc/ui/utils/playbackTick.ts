/**
 * The player reports its clock 4 times a second and every change redraws the whole app.
 * Keeps the old value until the second changes; 0 (no stream, or a new one) always counts as a change.
 */
export function tickSeconds(prev: number, next: number): number {
  return prev && next && Math.floor(prev) === Math.floor(next) ? prev : next;
}

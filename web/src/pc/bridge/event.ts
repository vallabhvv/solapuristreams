// Events between the "app" side (player, database) and the screens.
export type UnlistenFn = () => void;
export interface Event<T> {
  event: string;
  id: number;
  payload: T;
}

const listeners = new Map<string, Set<(e: Event<any>) => void>>();
let count = 0;

export async function listen<T>(event: string, handler: (e: Event<T>) => void): Promise<UnlistenFn> {
  const set = listeners.get(event) ?? new Set();
  listeners.set(event, set);
  set.add(handler);
  return () => set.delete(handler);
}

export function emit(event: string, payload?: unknown): void {
  listeners.get(event)?.forEach((handler) => handler({ event, id: ++count, payload }));
}

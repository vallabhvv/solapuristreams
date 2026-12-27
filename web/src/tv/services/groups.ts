// Order and visibility of groups (Settings > Playlists > Manage groups), for the TV and phone layouts.
import type { GroupSortMode } from '../types';

export function applyGroupCustomization<T extends { id: string; name: string; order: number }>(
  list: T[],
  hiddenIds: string[],
  sortMode: GroupSortMode,
  defaultSort: 'playlist' | 'name',
  manualOrder: string[],
): T[] {
  const hidden = new Set(hiddenIds);
  const visible = list.filter((g) => !hidden.has(g.id));
  const resolved = sortMode === 'default' ? defaultSort : sortMode;
  if (resolved === 'name') {
    return [...visible].sort((a, b) => a.name.localeCompare(b.name));
  }
  if (resolved === 'manual') {
    return [...visible].sort((a, b) => {
      const ia = manualOrder.indexOf(a.id);
      const ib = manualOrder.indexOf(b.id);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return a.order - b.order;
    });
  }
  return [...visible].sort((a, b) => a.order - b.order);
}

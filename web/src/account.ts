// What the card of a playlist tells (Android PlaylistInfoCard): when it ends, connections, channels, last update.
import { useEffect, useState } from 'react';
import { fetchAccount, type Account } from './tv/services/clients';
import type { Playlist } from './tv/types';

export interface AccountTile {
  label: string;
  value: string;
  note?: string;
}
export interface AccountInfo {
  type: string;
  status?: string;
  tiles: AccountTile[];
}

const DAY = 86_400_000;
export function daysLeft(endsMs: number, now = Date.now()): string {
  const days = Math.ceil((endsMs - now) / DAY);
  return days < 0 ? 'ended' : days === 0 ? 'ends today' : `${days} day${days === 1 ? '' : 's'} left`;
}

export function accountInfo(p: Playlist, a: Account | null): AccountInfo {
  const tiles: AccountTile[] = [];
  const ends = a?.expires ?? p.expiresAt;
  if (ends) tiles.push({ label: 'Valid until', value: ends, note: a?.expiresMs ? daysLeft(a.expiresMs) : undefined });
  else if (a && p.kind === 'xtream') tiles.push({ label: 'Valid until', value: 'No end date' });
  const [active, max] = [a?.active, a?.max ?? p.maxConnections];
  if (active !== undefined && max) tiles.push({ label: 'Connections', value: `${active} of ${max}`, note: Number(active) >= Number(max) ? 'all in use' : 'in use' });
  else if (max) tiles.push({ label: 'Connections', value: `${max} at most` });
  tiles.push({ label: 'Channels', value: p.channelCount.toLocaleString() });
  if (p.updatedAt) tiles.push({ label: 'Updated', value: new Date(p.updatedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) });
  return { type: p.kind === 'xtream' ? 'Xtream Codes' : 'M3U playlist', status: a?.status, tiles };
}

/** Asked once for a playlist and kept a minute: the card comes and goes. */
const asked = new Map<string, { at: number; answer: Promise<Account | null> }>();
export function useAccount(p: Playlist | null): AccountInfo | null {
  const [account, setAccount] = useState<{ id: string; a: Account | null } | null>(null);
  useEffect(() => {
    if (!p || p.kind !== 'xtream') return;
    let on = true;
    let known = asked.get(p.id);
    if (!known || Date.now() - known.at > 60_000) asked.set(p.id, (known = { at: Date.now(), answer: fetchAccount(p).catch(() => null) }));
    void known.answer.then((a) => on && setAccount({ id: p.id, a }));
    return () => void (on = false);
  }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return p && accountInfo(p, account?.id === p.id ? account.a : null);
}

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StalkerClient, XtreamClient } from '@solapuri/local-adapter';
import { db, type SourceMeta } from '../db';
import { useEnabledSources } from '../hooks/useChannels';
import { useLiveQuery } from '../hooks/useSqliteLiveQuery';
import { userAgentFor } from '../services/user-agent';
import { activeLocale, formatDate, formatTime } from '../utils/dateTime';
import { accountFacts, type AccountAnswer } from '../utils/accountFacts';
import './PlaylistCard.css';

interface PlaylistSource {
  id: string;
  name: string;
  type: string;
  url: string;
  username?: string;
  password?: string;
  mac?: string;
  user_agent?: string;
  enabled?: boolean;
}

const TYPE_NAMES: Record<string, string> = { xtream: 'Xtream Codes', stalker: 'Stalker', m3u: 'M3U' };

/** What the provider says about the account; null when it says nothing (M3U) or does not answer. */
async function askProvider(source: PlaylistSource): Promise<AccountAnswer | null> {
  if (source.type === 'xtream' && source.username && source.password) {
    const client = new XtreamClient({ baseUrl: source.url, username: source.username, password: source.password, userAgent: userAgentFor(source) }, source.id);
    return (await client.authenticate())?.user_info ?? null;
  }
  if (source.type === 'stalker' && source.mac) {
    const account = await new StalkerClient({ baseUrl: source.url, mac: source.mac, userAgent: source.user_agent }, source.id).getAccountInfo();
    return { exp_date: account.expiry };
  }
  return null;
}

/**
 * Live TV before a channel is chosen: the playlist in use, until when it is valid, how many connections are taken and
 * how many channels it has. What is known from the last update shows at once; the provider is asked for the rest.
 */
export function PlaylistCard({ sourceId }: { sourceId: string | null }) {
  const { t } = useTranslation('playlistCard');
  const [source, setSource] = useState<PlaylistSource | null>(null);
  // The page is there before the first playlist is: it looks again when one is added, changed or updated.
  const enabled = useEnabledSources();
  const metas = useLiveQuery(() => db.sourcesMeta.toArray(), [], undefined, 0, 'sourcesMeta');
  // Only a playlist that has channels: one that never loaded is not asked again and again.
  const loaded = metas?.filter((m) => m.channel_count).map((m) => m.source_id).join();
  const [answer, setAnswer] = useState<AccountAnswer | null>(null);

  useEffect(() => {
    let gone = false;
    setAnswer(null);
    void (async () => {
      const all: PlaylistSource[] = (await window.storage?.getSources())?.data ?? [];
      const playlists = all.filter((s) => s.type in TYPE_NAMES && s.enabled !== false);
      const found = playlists.find((s) => s.id === sourceId) ?? playlists.find((s) => loaded?.split(',').includes(s.id)) ?? playlists[0] ?? null;
      if (gone) return;
      setSource(found);
      const fresh = found && loaded?.split(',').includes(found.id) && (await askProvider(found).catch(() => null));
      if (!gone && fresh) setAnswer(fresh);
    })().catch((err) => console.error('[PlaylistCard]', err));
    return () => { gone = true; };
  }, [sourceId, loaded, enabled && [...enabled].join()]);

  if (!source) return null;
  const meta: SourceMeta | null = metas?.find((m) => m.source_id === source.id) ?? null;
  const facts = accountFacts(answer, meta, Date.now());
  const updated = meta?.last_synced ? new Date(meta.last_synced) : null;
  const tile = (label: string, value: string, note?: string) => (
    <div className="plc-tile">
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note && <span>{note}</span>}
    </div>
  );

  return (
    <div className="plc" role="status">
      <div className="plc-name" title={source.name}>{source.name}</div>
      <div className="plc-type">{TYPE_NAMES[source.type]}</div>
      <dl className="plc-tiles">
        {facts.never && tile(t('validUntil'), t('never'))}
        {facts.expires !== null &&
          tile(
            t('validUntil'),
            formatDate(new Date(facts.expires), { day: 'numeric', month: 'short', year: 'numeric' }),
            facts.daysLeft! < 0 ? t('expired') : t('daysLeft', { count: facts.daysLeft! })
          )}
        {facts.max !== null &&
          tile(t('connections'), facts.active !== null ? t('activeOfMax', { active: facts.active, max: facts.max }) : t('atMost', { max: facts.max }), facts.active !== null && facts.active >= facts.max ? t('allInUse') : undefined)}
        {!!meta?.channel_count && tile(t('channels'), meta.channel_count.toLocaleString(activeLocale()))}
        {updated && tile(t('updated'), formatDate(updated, { day: 'numeric', month: 'short' }), formatTime(updated, { hour: '2-digit', minute: '2-digit' }))}
      </dl>
      <div className="plc-hint">{t('choose')}</div>
    </div>
  );
}

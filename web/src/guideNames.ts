// Which channels of a playlist a channel of the TV guide belongs to (Android GuideMatcher): by the id, else by the name. Many
// playlists number their channels their own way ("173" where the guide says "jtv173"), or give no id at all.
import type { Channel } from './tv/types';

/** The name without quality marks, spaces and signs. "Canal+" stays different from "Canal". */
export const normalName = (name: string): string =>
  // Most names have only plain letters: those need a fraction of the time, which counts with 100,000 channels.
  /^[ -~]*$/.test(name) ? plainName(name) : name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]+/g, '').replace(/\+/g, 'plus').replace(/&/g, 'and')
    .replace(/\b(hd|fhd|uhd|sd|4k|hevc|h265|1080p|720p)\b/g, ' ').replace(/[^\p{L}\p{M}\p{N}]/gu, '');

const plainName = (name: string): string => {
  let n = name.toLowerCase();
  if (n.includes('+')) n = n.replace(/\+/g, 'plus');
  if (n.includes('&')) n = n.replace(/&/g, 'and');
  return n.replace(/\b(hd|fhd|uhd|sd|4k|hevc|h265|1080p|720p)\b/g, ' ').replace(/[^a-z0-9]+/g, '');
};

const normalId = (id: string): string => id.trim().toLowerCase();

/** Programmes are kept under this key: the playlist's own guide id, or the channel's name when there is none. */
export const guideKey = (epgId: string | undefined, name: string): string | undefined => {
  if (epgId?.trim()) return epgId.trim();
  const own = normalName(name);
  return own ? `name:${own}` : undefined;
};

const add = (map: Map<string, Set<string>>, at: string, key: string): void => {
  const has = map.get(at);
  if (has) has.add(key);
  else if (at) map.set(at, new Set([key]));
};

/** Told of each channel of the guide, then asked which keys of the playlist its programmes belong to. */
export class GuideMatcher {
  private readonly byId = new Map<string, Set<string>>();
  /** Made when the first programme asks: only for channels whose id the guide does not know. */
  private byName: Map<string, Set<string>> | null = null;
  private readonly guideIds = new Set<string>();
  /** The first channel of the guide with a name gets it. */
  private readonly nameOf = new Map<string, string>();
  private readonly namesOf = new Map<string, string[]>();

  private readonly channels: Array<Pick<Channel, 'name' | 'epgId'>>;

  constructor(channels: Array<Pick<Channel, 'name' | 'epgId'>>) {
    this.channels = channels;
    for (const { epgId } of channels) if (epgId && !epgId.startsWith('name:')) add(this.byId, normalId(epgId), epgId);
  }

  private names(): Map<string, Set<string>> {
    if (this.byName) return this.byName;
    this.byName = new Map();
    for (const { epgId, name } of this.channels) {
      if (!epgId) continue;
      if (epgId.startsWith('name:')) add(this.byName, epgId.slice(5), epgId);
      else if (!this.guideIds.has(normalId(epgId))) add(this.byName, normalName(name), epgId);
    }
    return this.byName;
  }

  channel(id: string, names: string[]): void {
    const own = normalId(id);
    this.guideIds.add(own);
    const known = names.map(normalName).filter(Boolean);
    this.namesOf.set(own, known);
    for (const n of known) if (!this.nameOf.has(n)) this.nameOf.set(n, own);
  }

  keysFor(id: string): string[] {
    const own = normalId(id);
    const keys = new Set(this.byId.get(own));
    // By name only where the guide does not know the channel's own id.
    for (const n of this.namesOf.get(own) ?? []) if (this.nameOf.get(n) === own) for (const key of this.names().get(n) ?? []) if (!this.guideIds.has(normalId(key))) keys.add(key);
    return [...keys];
  }
}
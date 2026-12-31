import { useEffect, useRef, useState } from 'react';
import { chooseLayout, currentLayout } from '../../device';
import { APP_VERSION, PRIVACY_POLICY, SUPPORT_EMAIL, TERMS_OF_USE } from '../legal';
import { SOURCE_CODE, openFile } from '../../net';
import { canSave } from '../../downloads';
import { canOpenOutside } from '../../externalPlayer';
import { useParental } from '../../parental';
import { moveFocusInList } from '../services/spatialNav';
import {
  clearAllWatchProgress,
  DEFAULT_SETTINGS,
  getPlaylistContent,
  loadPlaylistGroupCustom,
  savePlaylistGroupCustom,
} from '../services/storage';
import type {
  AppSettings,
  BufferSizeOption,
  CornerClockPos,
  DisplayMode,
  FontSizeOption,
  GroupSortMode,
  GuideSortMode,
  Playlist,
  PlaylistGroupCustomization,
} from '../types';
import {
  ANDROID_TV_DISPLAY_MODES,
  formatDisplayModeLabel,
  PLAYER_MENU_BUTTONS,
} from './PlayerOptionsRow';
import { AccountPage, askUnlock, BackupRows, CatchupSettings, MORE_TITLES, morePage, type MoreContext } from './MoreSettings';
import {
  RadioDot,
  SettingActionRow,
  SettingHeader,
  SettingInfoRow,
  SettingTextBlock,
  SettingLinkRow,
  SettingMoveRow,
  SettingsConfirmDialog,
  SettingsTextDialog,
  SettingToggleRow,
} from './SettingsRows';

interface ChoiceOption {
  value: string;
  label: string;
  desc?: string;
}

interface ActiveChoice {
  title: string;
  note?: string;
  selected: string;
  options: ChoiceOption[];
  onPick: (value: string) => void;
}

interface TextEditReq {
  title: string;
  initialValue: string;
  hint?: string;
  secret?: boolean;
  onSave: (val: string) => void;
}

interface ConfirmReq {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
}

interface Props {
  open: boolean;
  playlists: Playlist[];
  activePlaylist: Playlist | null;
  settings: AppSettings;
  programmeCount: number;
  syncingId: string | null;
  epgSyncing: boolean;
  onClose: () => void;
  onAddPlaylist: () => void;
  onUsePlaylist: (id: string) => void;
  onRenamePlaylist: (id: string, name: string) => Promise<void>;
  onUpdatePlaylistOptions: (pl: Playlist, patch: Partial<Playlist>, resync?: boolean) => Promise<void>;
  onRefreshPlaylist: (pl: Playlist) => Promise<void>;
  onRefreshAllPlaylists: () => Promise<void>;
  onDeletePlaylist: (id: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onGroupCustomChanged: () => void;
  onRefreshEpg: () => void;
  onClearEpg: () => void;
  onNotify: (msg: string) => void;
  /** Playlists, favourites and more came from a backup. */
  onRestored: () => void;
  /** The phone layout: a full-width page without the options that only the TV screens have. */
  phone?: boolean;
  /** The buttons of its player. */
  phoneMenu?: Array<{ id: string; label: string }>;
}

function formatGroupSortLabel(sort: GroupSortMode, defaultMode: 'playlist' | 'name'): string {
  switch (sort) {
    case 'default':
      return `Default (${defaultMode === 'name' ? 'Alphabetical' : 'Playlist order'})`;
    case 'playlist':
      return 'By playlist';
    case 'name':
      return 'By name';
    case 'manual':
      return 'Manual';
  }
}

function pageTitle(id: string, playlists: Playlist[]): string {
  if (id === 'root') return 'Settings';
  if (id === 'general') return 'General';
  if (id === 'playlists') return 'Playlists';
  if (id === 'epg') return 'EPG';
  if (id === 'appearance') return 'Appearance';
  if (id === 'appearance/guide') return 'TV guide';
  if (id === 'appearance/player') return 'Player';
  if (id === 'appearance/player/list') return 'Channels list';
  if (id === 'appearance/player/info') return 'Info panel';
  if (id === 'appearance/player/history') return 'History / Recent channels';
  if (id === 'appearance/player/menu') return 'Menu';
  if (id === 'appearance/groups') return 'Groups';
  if (id === 'appearance/colors') return 'Color theme';
  if (id === 'playback') return 'Playback';
  if (id === 'other') return 'Other';
  if (id === 'other/search') return 'Search';
  if (id === 'other/vod') return 'VOD';
  if (id === 'about') return 'About';
  if (MORE_TITLES[id]) return MORE_TITLES[id];
  if (id === 'about/licences') return 'Open-source licences';
  if (id === 'about/terms') return 'Terms of use';
  if (id === 'about/privacy') return 'Privacy policy';
  if (id.startsWith('playlist/')) {
    const [, pid, sub, kind, order] = id.split('/');
    const pl = playlists.find((p) => p.id === pid);
    if (!sub) return pl?.name ?? 'Playlist';
    if (sub === 'xtream') return 'Xtream Codes parameters';
    if (sub === 'm3u') return 'M3U parameters';
    if (sub === 'account') return 'Account information';
    if (sub === 'catchup') return 'Catch-up';
    if (sub === 'groups') {
      const kLabel = kind === 'live' ? 'TV' : kind === 'movie' ? 'Movies' : kind === 'series' ? 'Shows' : '';
      if (!kind) return 'Manage groups';
      return order === 'order' ? `Reorder groups · ${kLabel}` : `Manage groups · ${kLabel}`;
    }
  }
  return 'Settings';
}

/**
 * Full Android TV nested Settings panel (porting SettingsTree.kt & TvSettingsPanel.kt):
 * General, Playlists (enable/use/rename/Xtream/M3U/Manage groups show/hide/sort/reorder/account/updates),
 * EPG, Appearance (TV guide, Player, Groups, Transparency), Playback, Other, About.
 */
export function TvSettingsPanel({
  open,
  playlists,
  activePlaylist,
  settings,
  programmeCount,
  syncingId,
  epgSyncing,
  onClose,
  onAddPlaylist,
  onUsePlaylist,
  onRenamePlaylist,
  onUpdatePlaylistOptions,
  onRefreshPlaylist,
  onRefreshAllPlaylists,
  onDeletePlaylist,
  onUpdateSettings,
  onGroupCustomChanged,
  onRefreshEpg,
  onClearEpg,
  onNotify,
  onRestored,
  phone = false,
  phoneMenu,
}: Props) {
  const [stack, setStack] = useState<string[]>(['root']);
  const [choice, setChoice] = useState<ActiveChoice | null>(null);
  const [textModal, setTextModal] = useState<TextEditReq | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmReq | null>(null);
  const [movingGroupId, setMovingGroupId] = useState<string | null>(null);
  const parental = useParental();

  // Per-playlist Xtream/M3U edit drafts ("Apply changes").
  const [drafts, setDrafts] = useState<Record<string, { server: string; user: string; pass: string }>>({});
  // Cached playlist groups for Manage Groups on any playlist.
  const [loadedGroups, setLoadedGroups] = useState<{
    pid: string;
    live: Array<{ id: string; name: string }>;
    movie: Array<{ id: string; name: string }>;
    series: Array<{ id: string; name: string }>;
  } | null>(null);
  const [groupCustom, setGroupCustom] = useState<PlaylistGroupCustomization | null>(null);

  const panelRef = useRef<HTMLElement | null>(null);
  const lastFocusIdxRef = useRef<Record<string, number>>({});
  const shownFocusKeyRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const currentPage = stack[stack.length - 1] ?? 'root';
  const focusKey = choice ? `${currentPage}::choice::${choice.title}` : currentPage;

  useEffect(() => {
    if (!open) {
      setStack(['root']);
      setChoice(null);
      setTextModal(null);
      setConfirmModal(null);
      setMovingGroupId(null);
      lastFocusIdxRef.current = {};
      shownFocusKeyRef.current = null;
      return;
    }
    if (textModal || confirmModal) return;

    // A new page (or choice list) opens at its top with its first usable row highlighted (rows that are off limits,
    // like "Use this playlist" for the playlist in use, are skipped); closing a dialog returns to the row it came from.
    const newPage = shownFocusKeyRef.current !== focusKey;
    shownFocusKeyRef.current = focusKey;
    if (newPage && listRef.current) listRef.current.scrollTop = 0;
    const timer = window.setTimeout(() => {
      const aside = panelRef.current;
      if (!aside) return;
      const focusables = Array.from(aside.querySelectorAll<HTMLElement>('.tv-focusable:not([disabled])'));
      const savedIdx = newPage ? 0 : (lastFocusIdxRef.current[focusKey] ?? 0);
      const target = focusables[Math.min(savedIdx, Math.max(0, focusables.length - 1))] ?? focusables[0];
      if (target) {
        target.focus();
        target.scrollIntoView({ block: 'nearest' });
      } else {
        aside.focus();
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [open, focusKey, textModal, confirmModal]);

  // Recover focus immediately if a currently focused row turns disabled (e.g. clicking "Use this playlist").
  useEffect(() => {
    if (!open || textModal || confirmModal) return;
    const aside = panelRef.current;
    if (!aside) return;
    const active = document.activeElement;
    if (!active || active === document.body || !aside.contains(active) || (active as HTMLButtonElement).disabled) {
      const firstEnabled = aside.querySelector<HTMLElement>('.tv-focusable:not([disabled])');
      if (firstEnabled) firstEnabled.focus();
      else aside.focus();
    }
  }, [open, playlists, activePlaylist?.id, settings, textModal, confirmModal]);

  // Load groups cleanly whenever browsing a playlist's Manage Groups pages.
  useEffect(() => {
    const pid = currentPage === 'parental/groups' ? activePlaylist?.id : currentPage.startsWith('playlist/') ? currentPage.split('/')[1] : undefined;
    if (!open) return;
    if (!pid) return;
    setGroupCustom(loadPlaylistGroupCustom(pid));
    if (loadedGroups?.pid === pid) return;
    void getPlaylistContent(pid).then((c) => {
      setLoadedGroups({
        pid,
        live: c.groups.map((g) => ({ id: g.id, name: g.name })),
        movie: c.vodGroups.filter((v) => v.kind === 'movie').map((v) => ({ id: v.id, name: v.name })),
        series: c.vodGroups.filter((v) => v.kind === 'series').map((v) => ({ id: v.id, name: v.name })),
      });
    });
  }, [open, currentPage, loadedGroups?.pid]);

  if (!open) return null;

  // Reorder groups: where each row is before a move, so the other rows can slide aside after it.
  const moveRowTops = (): Map<string, number> => {
    const tops = new Map<string, number>();
    listRef.current?.querySelectorAll<HTMLElement>('[data-move-id]').forEach((el) => {
      tops.set(el.dataset.moveId ?? '', el.offsetTop);
    });
    return tops;
  };

  // The rows slide to their new places, and the list follows the moving group (two rows kept above and below it).
  const slideMovedRows = (before: Map<string, number>, movingId: string) => {
    const list = listRef.current;
    if (!list) return;
    let moving: HTMLElement | null = null;
    list.querySelectorAll<HTMLElement>('[data-move-id]').forEach((el) => {
      const id = el.dataset.moveId ?? '';
      if (id === movingId) moving = el;
      const prev = before.get(id);
      const dy = prev === undefined ? 0 : prev - el.offsetTop;
      if (dy !== 0 && typeof el.animate === 'function') {
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0px)' }], {
          duration: 160,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        });
      }
    });
    const row = moving as HTMLElement | null;
    if (!row) return;
    const rowH = row.offsetHeight + 2;
    const top = row.offsetTop - list.offsetTop;
    const upper = list.scrollTop + rowH * 2;
    const lower = list.scrollTop + list.clientHeight - rowH * 3;
    if (top < upper) list.scrollTo({ top: Math.max(0, top - rowH * 2), behavior: 'smooth' });
    else if (top > lower) list.scrollTo({ top: top - list.clientHeight + rowH * 3, behavior: 'smooth' });
    if (document.activeElement !== row) row.focus({ preventScroll: true });
  };

  const pushPage = (target: string) => {
    setMovingGroupId(null);
    setStack((s) => [...s, target]);
  };

  const popOrClose = () => {
    if (movingGroupId) {
      setMovingGroupId(null);
      return;
    }
    if (choice) {
      setChoice(null);
      return;
    }
    if (stack.length > 1) {
      setStack((s) => s.slice(0, -1));
    } else {
      onClose();
    }
  };

  const patchGroupCustom = (pid: string, patch: Partial<PlaylistGroupCustomization>) => {
    const cur = groupCustom ?? loadPlaylistGroupCustom(pid);
    const next = { ...cur, ...patch };
    savePlaylistGroupCustom(pid, next);
    setGroupCustom(next);
    onGroupCustomChanged();
  };

  const more: MoreContext = {
    settings, playlists, groups: loadedGroups, update: onUpdateSettings, push: pushPage, choose: setChoice, ask: setTextModal, tell: onNotify, restored: onRestored,
    updatePlaylist: (pl, patch) => void onUpdatePlaylistOptions(pl, patch),
  };
  const lockedPart = parental.pinSet && !parental.unlocked && (settings.pinFor.includes('settings') ? currentPage !== 'about' && !currentPage.startsWith('about/')
    : (settings.pinFor.includes('playlists') && currentPage.startsWith('playlist')) || (settings.pinFor.includes('epg') && currentPage === 'epg'));

  const renderRoot = () => (
    <>
      <SettingLinkRow title="General" linkPage="general" onClick={() => pushPage('general')} />
      <SettingLinkRow
        title="Playlists"
        subtitle={`${playlists.length} playlist${playlists.length === 1 ? '' : 's'}`}
        linkPage="playlists"
        onClick={() => pushPage('playlists')}
      />
      <SettingLinkRow title="EPG" subtitle="TV guide" linkPage="epg" onClick={() => pushPage('epg')} />
      <SettingLinkRow title="Appearance" linkPage="appearance" onClick={() => pushPage('appearance')} />
      <SettingLinkRow title="Playback" linkPage="playback" onClick={() => pushPage('playback')} />
      <SettingLinkRow title="Parental controls" subtitle={parental.pinSet ? 'On' : 'Off'} linkPage="parental" onClick={() => pushPage('parental')} />
      <SettingLinkRow title="Other" subtitle={phone || canSave() ? 'Search, reminders, recording, VOD' : 'Search, reminders, VOD'} linkPage="other" onClick={() => pushPage('other')} />
      <SettingLinkRow title="About" subtitle={APP_VERSION} linkPage="about" onClick={() => pushPage('about')} />
    </>
  );

  const renderGeneral = () => (
    <>
      {!phone && (
        <SettingToggleRow
          title="Turn on last channel on app start"
          checked={settings.autoPlayLastChannel}
          onToggle={() => onUpdateSettings({ autoPlayLastChannel: !settings.autoPlayLastChannel })}
        />
      )}
      <SettingHeader text="Screen layout" />
      {([['tv', 'TV'], ['pc', 'Computer'], ['mobile', 'Phone and tablet']] as const).map(([id, name]) => (
        <SettingActionRow key={id} title={name} accent={currentLayout() === id} subtitle={currentLayout() === id ? 'In use' : undefined} onClick={() => chooseLayout(id)} />
      ))}
      <SettingActionRow title="Choose automatically" onClick={() => chooseLayout('auto')} />
      <SettingHeader text="Data & storage" />
      <BackupRows ctx={more} />
      <SettingActionRow
        title="Clear search history"
        onClick={() => {
          localStorage.removeItem('solapuri_tv_search_history');
          onNotify('Search history cleared');
        }}
      />
      <SettingActionRow
        title="Clear VOD watch progress"
        onClick={() =>
          setConfirmModal({
            title: 'Clear watch progress',
            message: 'Remove all saved resume positions for movies and episodes?',
            confirmLabel: 'Clear',
            danger: true,
            onConfirm: () => {
              void clearAllWatchProgress().then(() => onNotify('Watch progress cleared'));
            },
          })
        }
      />
      <SettingActionRow
        title="Reset settings to defaults"
        danger
        onClick={() =>
          setConfirmModal({
            title: 'Reset settings',
            message: 'Restore all Settings preferences to defaults? Playlists and favourites are kept.',
            confirmLabel: 'Reset',
            danger: true,
            onConfirm: () => {
              onUpdateSettings({ ...DEFAULT_SETTINGS, activePlaylistId: settings.activePlaylistId, lastChannelId: settings.lastChannelId });
              onNotify('Settings restored to defaults');
            },
          })
        }
      />
    </>
  );

  const renderPlaylists = () => (
    <>
      {playlists.map((pl) => {
        const isActive = activePlaylist?.id === pl.id;
        const badge = pl.disabled ? ' · disabled' : isActive ? ' · in use' : '';
        return (
          <SettingLinkRow
            key={pl.id}
            title={`${pl.name}${badge}`}
            subtitle={`${pl.kind.toUpperCase()} · ${pl.channelCount} ch · ${pl.movieCount ?? 0} mov · ${pl.seriesCount ?? 0} tv`}
            linkPage={`playlist/${pl.id}`}
            onClick={() => pushPage(`playlist/${pl.id}`)}
          />
        );
      })}
      <SettingHeader text="Actions" />
      <SettingActionRow title="Add playlist" accent onClick={onAddPlaylist} />
      {playlists.length > 0 && (
        <SettingActionRow
          title="Update all playlists"
          subtitle={syncingId ? 'Updating playlists…' : undefined}
          onClick={() => void onRefreshAllPlaylists()}
        />
      )}
    </>
  );

  const renderPlaylistDetail = (pid: string) => {
    const pl = playlists.find((p) => p.id === pid);
    if (!pl) return <SettingInfoRow title="Playlist removed" value="" />;
    const isActive = activePlaylist?.id === pl.id;
    const isEnabled = !pl.disabled;

    return (
      <>
        <SettingToggleRow
          title="Enable playlist"
          subtitle={isActive ? 'In use (switch to another playlist to disable it)' : 'Disabled playlists are skipped on updates'}
          checked={isEnabled}
          disabled={isActive && isEnabled}
          onToggle={() => void onUpdatePlaylistOptions(pl, { disabled: isEnabled })}
        />
        <SettingToggleRow
          title="Use this playlist"
          subtitle={isActive ? 'In use' : 'Switch app content to this playlist'}
          checked={isActive}
          disabled={isActive || !isEnabled}
          onToggle={() => onUsePlaylist(pl.id)}
        />
        <SettingActionRow
          title="Playlist name"
          subtitle={pl.name}
          onClick={() =>
            setTextModal({
              title: 'Playlist name',
              initialValue: pl.name,
              onSave: (val) => {
                if (val) void onRenamePlaylist(pl.id, val);
              },
            })
          }
        />
        <SettingLinkRow
          title="EPG sources"
          subtitle={isActive ? (pl.customEpgUrl ? `Custom · ${pl.customEpgUrl}` : pl.kind === 'xtream' ? 'Provider XMLTV' : pl.guideUrls?.length ? `From the playlist · ${pl.guideUrls.length} link${pl.guideUrls.length === 1 ? '' : 's'}` : 'This playlist has no TV guide') : 'Switch to this playlist to edit EPG'}
          linkPage="epg"
          disabled={!isActive}
          onClick={() => pushPage('epg')}
        />
        {pl.kind === 'xtream' ? (
          <SettingLinkRow title="Xtream Codes parameters" subtitle={pl.serverUrl} linkPage={`playlist/${pid}/xtream`} onClick={() => pushPage(`playlist/${pid}/xtream`)} />
        ) : (
          <SettingLinkRow title="M3U parameters" subtitle={pl.serverUrl} linkPage={`playlist/${pid}/m3u`} onClick={() => pushPage(`playlist/${pid}/m3u`)} />
        )}
        <SettingLinkRow title="Catch-up" subtitle={pl.kind === 'xtream' ? 'Xtream Codes' : 'From the playlist'} linkPage={`playlist/${pid}/catchup`} onClick={() => pushPage(`playlist/${pid}/catchup`)} />
        <SettingLinkRow
          title="Manage groups"
          subtitle="Show, hide and order groups"
          linkPage={`playlist/${pid}/groups`}
          onClick={() => pushPage(`playlist/${pid}/groups`)}
        />
        <SettingLinkRow
          title="Account information"
          subtitle="Connections, expiry, status"
          linkPage={`playlist/${pid}/account`}
          onClick={() => pushPage(`playlist/${pid}/account`)}
        />
        <SettingHeader text="Update options" />
        <SettingActionRow
          title="Update interval, hours"
          subtitle={`${pl.updateIntervalHours ?? 24} hours`}
          onClick={() =>
            setChoice({
              title: 'Update interval, hours',
              selected: String(pl.updateIntervalHours ?? 24),
              options: [6, 12, 24, 48, 72, 168].map((h) => ({ value: String(h), label: `${h} hours` })),
              onPick: (v) => void onUpdatePlaylistOptions(pl, { updateIntervalHours: Number(v) }),
            })
          }
        />
        <SettingToggleRow
          title="Update on app start"
          checked={Boolean(pl.updateOnStart)}
          onToggle={() => void onUpdatePlaylistOptions(pl, { updateOnStart: !pl.updateOnStart })}
        />
        <SettingActionRow
          title={syncingId === pl.id ? 'Updating playlist…' : 'Update playlist'}
          subtitle={`Last updated: ${new Date(pl.updatedAt).toLocaleString()}`}
          onClick={() => void onRefreshPlaylist(pl)}
        />
        <SettingActionRow
          title="Delete playlist"
          danger
          onClick={() =>
            setConfirmModal({
              title: 'Delete playlist',
              message: `Delete "${pl.name}"? Its channels, movies, shows and history are removed from this device.`,
              confirmLabel: 'Delete',
              danger: true,
              onConfirm: () => {
                void onDeletePlaylist(pl.id).then(() => setStack(['root', 'playlists']));
              },
            })
          }
        />
      </>
    );
  };

  const renderXtreamParams = (pid: string) => {
    const pl = playlists.find((p) => p.id === pid);
    if (!pl) return null;
    const saved = { server: pl.serverUrl, user: pl.username ?? '', pass: '' };
    const d = drafts[pid] ?? saved;
    const changed = d.server !== saved.server || d.user !== saved.user || d.pass !== '';

    return (
      <>
        <SettingActionRow
          title="Server address"
          subtitle={d.server || 'Not set'}
          onClick={() =>
            setTextModal({
              title: 'Server address',
              initialValue: d.server,
              hint: 'http://host:port',
              onSave: (val) => setDrafts((prev) => ({ ...prev, [pid]: { ...d, server: val } })),
            })
          }
        />
        <SettingActionRow
          title="Username"
          subtitle={d.user || 'Not set'}
          onClick={() =>
            setTextModal({
              title: 'Username',
              initialValue: d.user,
              onSave: (val) => setDrafts((prev) => ({ ...prev, [pid]: { ...d, user: val } })),
            })
          }
        />
        <SettingActionRow
          title="Password"
          subtitle={d.pass ? '••••••' : 'Unchanged'}
          onClick={() =>
            setTextModal({
              title: 'Password',
              initialValue: '',
              hint: 'Enter a new password',
              secret: true,
              onSave: (val) => setDrafts((prev) => ({ ...prev, [pid]: { ...d, pass: val } })),
            })
          }
        />
        {changed && (
          <>
            <SettingActionRow
              title="Apply changes"
              subtitle="Checks login, then updates channels and groups"
              accent
              onClick={() => {
                void onUpdatePlaylistOptions(
                  pl,
                  { serverUrl: d.server, username: d.user, password: d.pass || pl.password },
                  true,
                ).then(() => {
                  setDrafts((prev) => {
                    const copy = { ...prev };
                    delete copy[pid];
                    return copy;
                  });
                });
              }}
            />
            <SettingActionRow
              title="Discard changes"
              onClick={() =>
                setDrafts((prev) => {
                  const copy = { ...prev };
                  delete copy[pid];
                  return copy;
                })
              }
            />
          </>
        )}
        <SettingActionRow
          title="Output format"
          subtitle={(pl.preferredFormat ?? 'ts') === 'ts' ? 'MPEG-TS (.ts)' : 'HLS (.m3u8)'}
          onClick={() =>
            setChoice({
              title: 'Output format',
              note: 'MPEG-TS opens live channels fastest on most providers.',
              selected: pl.preferredFormat ?? 'ts',
              options: [
                { value: 'ts', label: 'MPEG-TS (.ts)' },
                { value: 'm3u8', label: 'HLS (.m3u8)' },
              ],
              onPick: (v) => void onUpdatePlaylistOptions(pl, { preferredFormat: v as 'ts' | 'm3u8' }, true),
            })
          }
        />
        <SettingToggleRow
          title="Include TV channels"
          subtitle="Applied on the next playlist update"
          checked={pl.includeLive !== false}
          onToggle={() => void onUpdatePlaylistOptions(pl, { includeLive: pl.includeLive === false })}
        />
        <SettingToggleRow
          title="Include VOD"
          subtitle="Movies and shows; applied on the next playlist update"
          checked={pl.includeVod !== false}
          onToggle={() => void onUpdatePlaylistOptions(pl, { includeVod: pl.includeVod === false })}
        />
        <SettingInfoRow title="Expiration date" value={pl.expiresAt ?? '–'} />
        <SettingInfoRow title="Connections allowed" value={pl.maxConnections ?? '–'} />
      </>
    );
  };

  const renderM3uParams = (pid: string) => {
    const pl = playlists.find((p) => p.id === pid);
    if (!pl) return null;
    return (
      <>
        <SettingActionRow
          title="Playlist URL"
          subtitle={pl.serverUrl}
          onClick={() =>
            setTextModal({
              title: 'M3U Playlist URL',
              initialValue: pl.serverUrl,
              hint: 'https://…/playlist.m3u',
              onSave: (val) => {
                if (val) void onUpdatePlaylistOptions(pl, { serverUrl: val }, true);
              },
            })
          }
        />
        <SettingToggleRow
          title="Include TV channels"
          subtitle="Applied on the next playlist update"
          checked={pl.includeLive !== false}
          onToggle={() => void onUpdatePlaylistOptions(pl, { includeLive: pl.includeLive === false })}
        />
        <SettingToggleRow
          title="Include VOD"
          subtitle="Movies and shows; applied on the next playlist update"
          checked={pl.includeVod !== false}
          onToggle={() => void onUpdatePlaylistOptions(pl, { includeVod: pl.includeVod === false })}
        />
      </>
    );
  };

  const renderGroupsRoot = (pid: string) => (
    <>
      <SettingLinkRow title="TV" linkPage={`playlist/${pid}/groups/live`} onClick={() => pushPage(`playlist/${pid}/groups/live`)} />
      <SettingLinkRow title="Movies" linkPage={`playlist/${pid}/groups/movie`} onClick={() => pushPage(`playlist/${pid}/groups/movie`)} />
      <SettingLinkRow title="Shows" linkPage={`playlist/${pid}/groups/series`} onClick={() => pushPage(`playlist/${pid}/groups/series`)} />
    </>
  );

  const renderGroupsKind = (pid: string, kind: 'live' | 'movie' | 'series', isReorder: boolean) => {
    const rawList = loadedGroups?.pid === pid ? loadedGroups[kind] : null;
    const custom = groupCustom ?? loadPlaylistGroupCustom(pid);
    const sortKey = kind === 'live' ? 'liveSort' : kind === 'movie' ? 'movieSort' : 'seriesSort';
    const hiddenKey = kind === 'live' ? 'hiddenLiveIds' : kind === 'movie' ? 'hiddenMovieIds' : 'hiddenSeriesIds';
    const orderKey = kind === 'live' ? 'liveOrder' : kind === 'movie' ? 'movieOrder' : 'seriesOrder';
    const currentSort = custom[sortKey];
    const hiddenSet = new Set(custom[hiddenKey]);

    // Apply custom manual ordering when displaying reorder list.
    const orderIds = custom[orderKey];
    const orderedList = rawList
      ? [...rawList].sort((a, b) => {
          const ia = orderIds.indexOf(a.id);
          const ib = orderIds.indexOf(b.id);
          if (ia >= 0 && ib >= 0) return ia - ib;
          if (ia >= 0) return -1;
          if (ib >= 0) return 1;
          return 0;
        })
      : [];

    if (isReorder) {
      if (rawList === null) return <SettingInfoRow title="Loading…" value="" />;
      if (orderedList.length === 0) return <SettingInfoRow title="No groups" value="Update the playlist first" />;
      return (
        <>
          {orderedList.map((g, idx) => (
            <SettingMoveRow
              key={g.id}
              moveId={g.id}
              title={hiddenSet.has(g.id) ? `${g.name} (hidden)` : g.name}
              active={movingGroupId === g.id}
              listSize={orderedList.length}
              onTogglePick={() => setMovingGroupId((m) => (m === g.id ? null : g.id))}
              onMove={(delta) => {
                const targetIdx = Math.max(0, Math.min(orderedList.length - 1, idx + delta));
                if (targetIdx === idx) return;
                const nextIds = orderedList.map((x) => x.id);
                const [moved] = nextIds.splice(idx, 1);
                nextIds.splice(targetIdx, 0, moved);
                const before = moveRowTops();
                patchGroupCustom(pid, { [sortKey]: 'manual', [orderKey]: nextIds });
                window.requestAnimationFrame(() => slideMovedRows(before, g.id));
              }}
            />
          ))}
        </>
      );
    }

    return (
      <>
        <SettingActionRow
          title="Groups sorting"
          subtitle={formatGroupSortLabel(currentSort, settings.groupSortDefault)}
          onClick={() =>
            setChoice({
              title: 'Groups sorting',
              selected: currentSort,
              options: (['default', 'playlist', 'name', 'manual'] as GroupSortMode[]).map((s) => ({
                value: s,
                label: formatGroupSortLabel(s, settings.groupSortDefault),
              })),
              onPick: (v) => patchGroupCustom(pid, { [sortKey]: v as GroupSortMode }),
            })
          }
        />
        <SettingLinkRow
          title="Reorder groups"
          subtitle={currentSort === 'manual' ? undefined : 'Switches sorting to Manual'}
          linkPage={`playlist/${pid}/groups/${kind}/order`}
          onClick={() => {
            if (currentSort !== 'manual') patchGroupCustom(pid, { [sortKey]: 'manual' });
            pushPage(`playlist/${pid}/groups/${kind}/order`);
          }}
        />
        <SettingActionRow title="Show all groups" onClick={() => patchGroupCustom(pid, { [hiddenKey]: [] })} />
        <SettingActionRow
          title="Hide all groups"
          onClick={() => {
            if (rawList) patchGroupCustom(pid, { [hiddenKey]: rawList.map((g) => g.id) });
          }}
        />
        <SettingHeader text="Groups" />
        {rawList === null ? (
          <SettingInfoRow title="Loading…" value="" />
        ) : rawList.length === 0 ? (
          <SettingInfoRow title="No groups" value="Update the playlist first" />
        ) : (
          rawList.map((g) => {
            const visible = !hiddenSet.has(g.id);
            return (
              <SettingToggleRow
                key={g.id}
                title={g.name}
                checked={visible}
                onToggle={() => {
                  const next = new Set(custom[hiddenKey]);
                  if (visible) next.add(g.id);
                  else next.delete(g.id);
                  patchGroupCustom(pid, { [hiddenKey]: Array.from(next) });
                }}
              />
            );
          })
        )}
      </>
    );
  };

  const renderEpg = () => (
    <>
      <SettingHeader text="Guide sources (playlist in use)" />
      <SettingInfoRow
        title={activePlaylist ? `Provider · ${activePlaylist.name}` : 'No playlist active'}
        value={
          programmeCount > 0
            ? `${programmeCount} programmes${activePlaylist?.epgUpdatedAt ? ` · ${new Date(activePlaylist.epgUpdatedAt).toLocaleString()}` : ''}`
            : 'Not imported yet'
        }
      />
      <SettingActionRow
        title="Custom XMLTV link"
        subtitle={activePlaylist?.customEpgUrl || (activePlaylist?.kind === 'm3u' && !activePlaylist.guideUrls?.length ? 'Not set' : 'Not set (uses the guide of the playlist)')}
        disabled={!activePlaylist}
        onClick={() => {
          if (!activePlaylist) return;
          setTextModal({
            title: 'Custom XMLTV link',
            initialValue: activePlaylist.customEpgUrl ?? '',
            hint: 'https://…/epg.xml (leave blank for provider)',
            onSave: (val) => void onUpdatePlaylistOptions(activePlaylist, { customEpgUrl: val || undefined }),
          });
        }}
      />
      <SettingHeader text="Update options" />
      <SettingActionRow
        title="Update interval, hours"
        subtitle={`${settings.epgUpdateHours} hours`}
        onClick={() =>
          setChoice({
            title: 'Update interval, hours',
            selected: String(settings.epgUpdateHours),
            options: [6, 12, 24, 48, 72].map((h) => ({ value: String(h), label: `${h} hours` })),
            onPick: (v) => onUpdateSettings({ epgUpdateHours: Number(v) }),
          })
        }
      />
      <SettingToggleRow
        title="Update on app start"
        checked={settings.epgUpdateOnStart}
        onToggle={() => onUpdateSettings({ epgUpdateOnStart: !settings.epgUpdateOnStart })}
      />
      <SettingActionRow
        title={epgSyncing ? 'Updating EPG…' : 'Update EPG'}
        disabled={!activePlaylist}
        onClick={onRefreshEpg}
      />
      <SettingActionRow
        title="Clear EPG"
        subtitle="Deletes downloaded TV guide programmes"
        disabled={!activePlaylist}
        danger
        onClick={() =>
          setConfirmModal({
            title: 'Clear TV guide',
            message: 'Clear downloaded TV guide data? Next EPG sync will download it again.',
            confirmLabel: 'Clear',
            danger: true,
            onConfirm: onClearEpg,
          })
        }
      />
    </>
  );

  const FONT_LABELS: Record<FontSizeOption, string> = {
    small: 'Small',
    normal: 'Normal',
    medium: 'Medium',
    large: 'Large',
    xlarge: 'Very large',
  };

  const BG_LABELS: Record<string, string> = {
    brand: 'Dusty Amethyst',
    slate: 'Dark Slate',
    midnight: 'Midnight',
    black: 'OLED Black',
    charcoal: 'Warm Charcoal',
  };

  const ACCENT_LABELS: Record<string, string> = {
    brand: 'Dusty Amethyst',
    blue: 'Blue',
    indigo: 'Indigo',
    teal: 'Teal',
    green: 'Green',
    amber: 'Amber',
    rose: 'Rose',
  };

  const BUFFER_LABELS: Record<BufferSizeOption, string> = {
    none: 'None',
    small: 'Small',
    normal: 'Normal',
    large: 'Large',
    very_large: 'Very large',
  };

  const renderAppearance = () => (
    <>
      <SettingLinkRow title="TV guide" linkPage="appearance/guide" onClick={() => pushPage('appearance/guide')} />
      <SettingLinkRow title="Player" linkPage="appearance/player" onClick={() => pushPage('appearance/player')} />
      <SettingLinkRow title="Groups" linkPage="appearance/groups" onClick={() => pushPage('appearance/groups')} />
      <SettingActionRow
        title="Font size"
        subtitle={FONT_LABELS[settings.fontSize] ?? 'Normal'}
        onClick={() =>
          setChoice({
            title: 'Font size',
            selected: settings.fontSize,
            options: (Object.keys(FONT_LABELS) as FontSizeOption[]).map((k) => ({
              value: k,
              label: FONT_LABELS[k],
            })),
            onPick: (v) => onUpdateSettings({ fontSize: v as FontSizeOption }),
          })
        }
      />
      <SettingLinkRow
        title="Color theme"
        subtitle={`${BG_LABELS[settings.themeBackground] ?? 'Dusty Amethyst'} background · ${ACCENT_LABELS[settings.themeAccent] ?? 'Dusty Amethyst'} accent`}
        linkPage="appearance/colors"
        onClick={() => pushPage('appearance/colors')}
      />
      {!phone && (
        <SettingActionRow
        title="User interface transparency, %"
        subtitle={`${settings.uiOpacity}%`}
        onClick={() =>
          setChoice({
            title: 'User interface transparency, %',
            note: '100 = solid panels; lower values let more of the picture show through Settings.',
            selected: String(settings.uiOpacity),
            options: [10, 20, 30, 40, 50, 60, 70, 80, 90, 100].map((p) => ({ value: String(p), label: String(p) })),
            onPick: (v) => onUpdateSettings({ uiOpacity: Number(v) }),
          })
        }
      />
        )}
    </>
  );

  const renderAppearanceColors = () => (
    <>
      <SettingActionRow
        title="Background color"
        subtitle={BG_LABELS[settings.themeBackground] ?? 'Dusty Amethyst'}
        onClick={() =>
          setChoice({
            title: 'Background color',
            selected: settings.themeBackground,
            options: Object.entries(BG_LABELS).map(([value, label]) => ({ value, label })),
            onPick: (v) => onUpdateSettings({ themeBackground: v }),
          })
        }
      />
      <SettingActionRow
        title="Accent color"
        subtitle={ACCENT_LABELS[settings.themeAccent] ?? 'Dusty Amethyst'}
        onClick={() =>
          setChoice({
            title: 'Accent color',
            selected: settings.themeAccent,
            options: Object.entries(ACCENT_LABELS).map(([value, label]) => ({ value, label })),
            onPick: (v) => onUpdateSettings({ themeAccent: v }),
          })
        }
      />
      <SettingActionRow
        title="Selection color"
        subtitle={settings.selectionWhite ? 'White' : 'Accent color'}
        onClick={() =>
          setChoice({
            title: 'Selection color',
            selected: settings.selectionWhite ? 'true' : 'false',
            options: [
              { value: 'false', label: 'Accent color' },
              { value: 'true', label: 'White' },
            ],
            onPick: (v) => onUpdateSettings({ selectionWhite: v === 'true' }),
          })
        }
      />
    </>
  );

  const renderAppearanceGuide = () => (
    <>
      <SettingActionRow
        title="Channels sorting"
        subtitle={settings.guideSort === 'playlist' ? 'By playlist' : settings.guideSort === 'name' ? 'By name' : 'By channel number'}
        onClick={() =>
          setChoice({
            title: 'Channels sorting',
            selected: settings.guideSort,
            options: [
              { value: 'playlist', label: 'By playlist' },
              { value: 'name', label: 'By name' },
              { value: 'number', label: 'By channel number' },
            ],
            onPick: (v) => onUpdateSettings({ guideSort: v as GuideSortMode }),
          })
        }
      />
      <SettingToggleRow
        title="Preview"
        subtitle="The small picture at the top of the guide"
        checked={settings.guideShowPreview}
        onToggle={() => onUpdateSettings({ guideShowPreview: !settings.guideShowPreview })}
      />
      <SettingToggleRow
        title="Channel names editor"
        subtitle="Adds Rename channel to the long-press menu in the guide"
        checked={settings.guideNamesEditor}
        onToggle={() => onUpdateSettings({ guideNamesEditor: !settings.guideNamesEditor })}
      />
      <SettingToggleRow
        title="Show channel numbers"
        checked={settings.guideShowNumbers}
        onToggle={() => onUpdateSettings({ guideShowNumbers: !settings.guideShowNumbers })}
      />
      <SettingToggleRow
        title="Show channel names"
        checked={settings.guideShowNames}
        onToggle={() => onUpdateSettings({ guideShowNames: !settings.guideShowNames })}
      />
      <SettingToggleRow
        title="Two-line channel names"
        checked={settings.guideTwoLineNames}
        onToggle={() => onUpdateSettings({ guideTwoLineNames: !settings.guideTwoLineNames })}
      />
      <SettingToggleRow
        title="Highlight current channel in color"
        checked={settings.guideHighlightChannel}
        onToggle={() => onUpdateSettings({ guideHighlightChannel: !settings.guideHighlightChannel })}
      />
      <SettingToggleRow
        title="Two-line program titles"
        checked={settings.guideTwoLineTitles}
        onToggle={() => onUpdateSettings({ guideTwoLineTitles: !settings.guideTwoLineTitles })}
      />
      <SettingToggleRow
        title="Highlight current programs"
        checked={settings.guideHighlightNow}
        onToggle={() => onUpdateSettings({ guideHighlightNow: !settings.guideHighlightNow })}
      />
      <SettingToggleRow
        title="Highlight progress only"
        checked={settings.guideProgressOnly}
        disabled={!settings.guideHighlightNow}
        onToggle={() => onUpdateSettings({ guideProgressOnly: !settings.guideProgressOnly })}
      />
      <SettingToggleRow
        title="Dim past programs"
        checked={settings.guideDimPast}
        onToggle={() => onUpdateSettings({ guideDimPast: !settings.guideDimPast })}
      />
      <SettingToggleRow
        title="Show current time indicator at full height"
        checked={settings.guideShowNowLine}
        onToggle={() => onUpdateSettings({ guideShowNowLine: !settings.guideShowNowLine })}
      />
    </>
  );

  const renderAppearancePlayer = () => (
    <>
      <SettingLinkRow title="Channels list" linkPage="appearance/player/list" onClick={() => pushPage('appearance/player/list')} />
      <SettingLinkRow title="Info panel" linkPage="appearance/player/info" onClick={() => pushPage('appearance/player/info')} />
      <SettingLinkRow title="History / Recent channels" linkPage="appearance/player/history" onClick={() => pushPage('appearance/player/history')} />
      <SettingLinkRow title="Menu" subtitle="Buttons shown in the player menu" linkPage="appearance/player/menu" onClick={() => pushPage('appearance/player/menu')} />
      <SettingActionRow
        title="Clock"
        subtitle={settings.cornerClock ? settings.cornerClock.replace('_', ' ').toUpperCase() : 'Off'}
        onClick={() =>
          setChoice({
            title: 'Clock',
            selected: settings.cornerClock,
            options: [
              { value: '', label: 'Off' },
              { value: 'top_right', label: 'Top right' },
              { value: 'top_left', label: 'Top left' },
              { value: 'bottom_right', label: 'Bottom right' },
              { value: 'bottom_left', label: 'Bottom left' },
            ],
            onPick: (v) => onUpdateSettings({ cornerClock: v as CornerClockPos }),
          })
        }
      />
      <SettingActionRow
        title="Panels timeout, sec"
        subtitle={String(settings.panelsTimeoutSec)}
        onClick={() =>
          setChoice({
            title: 'Panels timeout, sec',
            selected: String(settings.panelsTimeoutSec),
            options: [3, 5, 7, 10, 15, 20, 30].map((s) => ({ value: String(s), label: String(s) })),
            onPick: (v) => onUpdateSettings({ panelsTimeoutSec: Number(v) }),
          })
        }
      />
    </>
  );

  const renderAppearanceGroups = () => (
    <>
      <SettingActionRow
        title="Groups sorting"
        subtitle={settings.groupSortDefault === 'name' ? 'By name' : 'By playlist'}
        onClick={() =>
          setChoice({
            title: 'Groups sorting',
            note: 'Default for every playlist; each playlist can choose its own in Manage groups.',
            selected: settings.groupSortDefault,
            options: [
              { value: 'playlist', label: 'By playlist' },
              { value: 'name', label: 'By name' },
            ],
            onPick: (v) => onUpdateSettings({ groupSortDefault: v as 'playlist' | 'name' }),
          })
        }
      />
      <SettingToggleRow
        title='Show "Favourites" category'
        checked={settings.showFavoritesGroup}
        onToggle={() => onUpdateSettings({ showFavoritesGroup: !settings.showFavoritesGroup })}
      />
      <SettingToggleRow
        title='Show "All channels" category'
        checked={settings.showAllGroup}
        onToggle={() => onUpdateSettings({ showAllGroup: !settings.showAllGroup })}
      />
      <SettingToggleRow
        title='Show "Recent" category'
        checked={settings.showRecentGroup}
        onToggle={() => onUpdateSettings({ showRecentGroup: !settings.showRecentGroup })}
      />
    </>
  );

  const renderPlayback = () => (
    <>
      <SettingActionRow
        title="Buffer size"
        subtitle={BUFFER_LABELS[settings.bufferSize] ?? 'Normal'}
        onClick={() =>
          setChoice({
            title: 'Buffer size',
            note: 'How much video is downloaded before playback starts. Larger helps if a channel often buffers, but channels take longer to start.',
            selected: settings.bufferSize,
            options: (Object.keys(BUFFER_LABELS) as BufferSizeOption[]).map((k) => ({
              value: k,
              label: BUFFER_LABELS[k],
            })),
            onPick: (v) => onUpdateSettings({ bufferSize: v as BufferSizeOption }),
          })
        }
      />
      <SettingActionRow
        title="Display mode"
        subtitle={formatDisplayModeLabel(settings.displayMode)}
        onClick={() =>
          setChoice({
            title: 'Display mode',
            selected: settings.displayMode,
            options: ANDROID_TV_DISPLAY_MODES.map((m) => ({
              value: m.value,
              label: m.label,
              desc: m.detail,
            })),
            onPick: (v) => onUpdateSettings({ displayMode: v as DisplayMode }),
          })
        }
      />
      <SettingActionRow
        title="Skip steps"
        subtitle={`${settings.vodSkipSecs} seconds`}
        onClick={() =>
          setChoice({
            title: 'Skip steps',
            selected: String(settings.vodSkipSecs),
            options: [5, 10, 15, 30, 60].map((s) => ({ value: String(s), label: `${s} seconds` })),
            onPick: (v) => onUpdateSettings({ vodSkipSecs: Number(v) }),
          })
        }
      />
      {phone && canOpenOutside() && (
        <SettingToggleRow
          title="Use external player"
          subtitle="Films and full-screen channels open in another app, such as VLC. It receives the stream link, which includes your playlist login."
          checked={settings.externalPlayer}
          onToggle={() => onUpdateSettings({ externalPlayer: !settings.externalPlayer })}
        />
      )}
    </>
  );

  const renderPageBody = () => {
    if (choice) {
      return (
        <>
          {choice.options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => {
                choice.onPick(opt.value);
                setChoice(null);
              }}
              className="tv-focusable tv-row-focus"
              style={{
                width: '100%',
                minHeight: 44,
                padding: '9px 14px',
                borderRadius: 12,
                border: 'none',
                background: 'transparent',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                textAlign: 'left',
                flexShrink: 0,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 15, fontWeight: 500 }}>{opt.label}</div>
                {opt.desc && <div className="tv-row-dim" style={{ fontSize: 12, color: 'var(--text2)', marginTop: 2 }}>{opt.desc}</div>}
              </div>
              <RadioDot selected={opt.value === choice.selected} />
            </button>
          ))}
          {choice.note && (
            <div style={{ padding: '10px 14px', fontSize: 12, color: 'var(--text3)', lineHeight: 1.45 }}>
              {choice.note}
            </div>
          )}
        </>
      );
    }

    if (lockedPart) return <SettingActionRow title="Locked by parental controls" subtitle="Enter the PIN" onClick={() => askUnlock(more)} />;
    const own = morePage(currentPage, more);
    if (own) return own;
    if (currentPage === 'root') return renderRoot();
    if (currentPage === 'general') return renderGeneral();
    if (currentPage === 'playlists') return renderPlaylists();
    if (currentPage === 'epg') return renderEpg();
    if (currentPage === 'appearance') return renderAppearance();
    if (currentPage === 'appearance/guide') return renderAppearanceGuide();
    if (currentPage === 'appearance/player') return renderAppearancePlayer();
    if (currentPage === 'appearance/colors') return renderAppearanceColors();
    if (currentPage === 'appearance/player/list') {
      return (
        <>
          <SettingToggleRow
            title="Show programs"
            checked={settings.listShowPrograms}
            onToggle={() => onUpdateSettings({ listShowPrograms: !settings.listShowPrograms })}
          />
          {!phone && <SettingToggleRow
            title="Autoplay channels"
            subtitle="Moving through the list switches the channel"
            checked={settings.listAutoplay}
            onToggle={() => onUpdateSettings({ listAutoplay: !settings.listAutoplay })}
          />}
          <SettingToggleRow
            title="Stay on list when switching channels"
            checked={settings.listStay}
            onToggle={() => onUpdateSettings({ listStay: !settings.listStay })}
          />
        </>
      );
    }
    if (currentPage === 'appearance/player/info') {
      return (
        <>
          {!phone && (
            <>
              <SettingToggleRow
                title="Card style"
                subtitle="The info panel as a card above the picture"
                checked={settings.infoCard}
                onToggle={() => onUpdateSettings({ infoCard: !settings.infoCard })}
              />
              <SettingToggleRow
                title="Show info panel when switching channels"
                checked={settings.infoOnSwitch}
                onToggle={() => onUpdateSettings({ infoOnSwitch: !settings.infoOnSwitch })}
              />
            </>
          )}
          <SettingToggleRow
            title="Show playlist and group name"
            checked={settings.infoGroup}
            onToggle={() => onUpdateSettings({ infoGroup: !settings.infoGroup })}
          />
          <SettingToggleRow
            title="Show clock"
            checked={settings.infoShowClock}
            onToggle={() => onUpdateSettings({ infoShowClock: !settings.infoShowClock })}
          />
          <SettingToggleRow
            title="Show program description"
            checked={settings.infoProgramText}
            onToggle={() => onUpdateSettings({ infoProgramText: !settings.infoProgramText })}
          />
          {!phone && (
            <SettingToggleRow
              title="Show description when switching channels only"
              checked={settings.infoTextOnSwitchOnly}
              disabled={!settings.infoProgramText}
              onToggle={() => onUpdateSettings({ infoTextOnSwitchOnly: !settings.infoTextOnSwitchOnly })}
            />
          )}
          <SettingToggleRow
            title="Show next program"
            checked={settings.infoShowNext}
            onToggle={() => onUpdateSettings({ infoShowNext: !settings.infoShowNext })}
          />
          <SettingToggleRow
            title="Show media properties"
            subtitle="Resolution, frame rate, audio"
            checked={settings.infoMedia}
            onToggle={() => onUpdateSettings({ infoMedia: !settings.infoMedia })}
          />
        </>
      );
    }
    if (currentPage === 'appearance/player/history') {
      return (
        <>
          <SettingHeader text="Recent channels" />
          <SettingActionRow
            title="Recent channel count"
            subtitle={String(settings.recentCount)}
            onClick={() =>
              setChoice({
                title: 'Recent channel count',
                selected: String(settings.recentCount),
                options: [5, 10, 15, 20, 30, 50].map((c) => ({ value: String(c), label: String(c) })),
                onPick: (v) => onUpdateSettings({ recentCount: Number(v) }),
              })
            }
          />
        </>
      );
    }
    if (currentPage === 'appearance/player/menu') {
      const hidden = new Set(settings.menuHidden);
      return (
        <>
          <SettingHeader text="Visible buttons" />
          {(phoneMenu ?? PLAYER_MENU_BUTTONS).map((btn) => {
            const visible = !hidden.has(btn.id);
            return (
              <SettingToggleRow
                key={btn.id}
                title={btn.label}
                checked={visible}
                onToggle={() => {
                  const next = visible
                    ? [...settings.menuHidden, btn.id]
                    : settings.menuHidden.filter((x) => x !== btn.id);
                  onUpdateSettings({ menuHidden: next });
                }}
              />
            );
          })}
          <SettingInfoRow title="Settings" value="Always shown" />
        </>
      );
    }
    if (currentPage === 'appearance/groups') return renderAppearanceGroups();
    if (currentPage === 'playback') return renderPlayback();
    if (currentPage === 'other') {
      return (
        <>
          <SettingLinkRow title="Search" linkPage="other/search" onClick={() => pushPage('other/search')} />
          <SettingLinkRow title="Reminders" linkPage="other/reminders" onClick={() => pushPage('other/reminders')} />
          {(phone || canSave()) && <SettingLinkRow title="Recording" linkPage="other/recording" onClick={() => pushPage('other/recording')} />}
          <SettingLinkRow title="Single stream" linkPage="other/single" onClick={() => pushPage('other/single')} />
          <SettingLinkRow title="VOD" linkPage="other/vod" onClick={() => pushPage('other/vod')} />
        </>
      );
    }
    if (currentPage === 'other/search') {
      return (
        <>
          <SettingToggleRow
            title="Show search history"
            checked={settings.searchShowHistory}
            onToggle={() => onUpdateSettings({ searchShowHistory: !settings.searchShowHistory })}
          />
          {!phone && (
            <SettingToggleRow
            title="Show favorite channels first"
            checked={settings.searchFavoritesFirst}
            onToggle={() => onUpdateSettings({ searchFavoritesFirst: !settings.searchFavoritesFirst })}
          />
            )}
          {!phone && (
            <SettingToggleRow
            title="Stay on search screen when switching channels"
            subtitle="Back from a channel opened in Search returns to Search"
            checked={settings.searchStay}
            onToggle={() => onUpdateSettings({ searchStay: !settings.searchStay })}
          />
            )}
        </>
      );
    }
    if (currentPage === 'other/vod') {
      return (
        <SettingToggleRow
          title="Autoplay next episode"
          checked={settings.showNextEpisodePrompt}
          onToggle={() => onUpdateSettings({ showNextEpisodePrompt: !settings.showNextEpisodePrompt })}
        />
      );
    }
    if (currentPage === 'about') {
      return (
        <>
          <SettingInfoRow title="Version" value={`${APP_VERSION} (web)`} />
          <SettingInfoRow title="Support" value={SUPPORT_EMAIL} />
          <SettingLinkRow title="Terms of use" linkPage="about/terms" onClick={() => pushPage('about/terms')} />
          <SettingLinkRow title="Privacy policy" subtitle="What this website does with information" linkPage="about/privacy" onClick={() => pushPage('about/privacy')} />
          <SettingLinkRow title="Open-source licences" linkPage="about/licences" onClick={() => pushPage('about/licences')} />
          {phone ? (
            <SettingLinkRow title="Source code" subtitle="Free software, AGPL-3.0" linkPage="about/source" onClick={() => openFile(SOURCE_CODE)} />
          ) : (
            <SettingInfoRow title="Source code (AGPL-3.0)" value={location.host + SOURCE_CODE} />
          )}
        </>
      );
    }
    if (currentPage === 'about/terms' || currentPage === 'about/privacy') {
      const sections = currentPage === 'about/terms' ? TERMS_OF_USE : PRIVACY_POLICY;
      return (
        <>
          {sections.map((s, i) => (
            <SettingTextBlock key={i} heading={s.heading} text={s.text} />
          ))}
        </>
      );
    }
    if (currentPage === 'about/licences') {
      return (
        <>
          <SettingInfoRow title="Solapuri Streams for web" value="AGPL-3.0 Licence" />
          <SettingInfoRow title="React" value="MIT Licence" />
          <SettingInfoRow title="hls.js" value="Apache 2.0 Licence" />
          <SettingInfoRow title="mpegts.js" value="Apache 2.0 Licence" />
          <SettingInfoRow title="mediabunny" value="MPL 2.0 Licence" />
          <SettingInfoRow title="Shaka Player" value="Apache 2.0 Licence" />
          <SettingInfoRow title="mpg123-decoder" value="MIT Licence" />
          <SettingInfoRow title="lamejs" value="LGPL 3.0 Licence" />
          <SettingInfoRow title="AC3 decoder (FFmpeg)" value="MPL 2.0 and LGPL 2.1" />
          <SettingInfoRow title="Lucide Icons" value="ISC Licence" />
          <SettingInfoRow title="Onest Font" value="SIL Open Font Licence 1.1" />
        </>
      );
    }

    if (currentPage.startsWith('playlist/')) {
      const [, pid, sub, kind, order] = currentPage.split('/');
      if (!sub) return renderPlaylistDetail(pid);
      if (sub === 'xtream') return renderXtreamParams(pid);
      if (sub === 'm3u') return renderM3uParams(pid);
      const pl = playlists.find((p) => p.id === pid);
      if (sub === 'account') return pl ? <AccountPage pl={pl} /> : null;
      if (sub === 'catchup') return pl ? <CatchupSettings ctx={more} pl={pl} /> : null;
      if (sub === 'groups') {
        if (!kind) return renderGroupsRoot(pid);
        if (kind === 'live' || kind === 'movie' || kind === 'series') {
          return renderGroupsKind(pid, kind, order === 'order');
        }
      }
    }

    return renderRoot();
  };

  const alpha = Math.max(0.6, Math.min(1, settings.uiOpacity / 100));

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        top: 0, right: 0, bottom: 0, left: 0,
        zIndex: 55,
        display: 'flex',
        justifyContent: 'flex-end',
        background: 'rgba(10, 9, 13, 0.28)',
      }}
    >
      <aside
        ref={panelRef}
        tabIndex={-1}
        aria-label="Settings panel"
        onFocusCapture={(e) => {
          const aside = panelRef.current;
          if (!aside || !(e.target instanceof HTMLElement)) return;
          const focusables = Array.from(aside.querySelectorAll<HTMLElement>('.tv-focusable:not([disabled])'));
          const idx = focusables.indexOf(e.target);
          if (idx >= 0) {
            lastFocusIdxRef.current[focusKey] = idx;
          }
        }}
        onKeyDown={(e) => {
          if (textModal || confirmModal) return;
          if (e.keyCode === 461 || e.keyCode === 27 || e.keyCode === 8 || e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            popOrClose();
            return;
          }
          if (e.keyCode === 40 || e.keyCode === 38) {
            if (movingGroupId) return;
            e.preventDefault();
            e.stopPropagation();
            moveFocusInList(panelRef.current, e.keyCode === 40 ? 'DOWN' : 'UP');
            return;
          }
          if (e.keyCode === 39) {
            e.preventDefault();
            e.stopPropagation();
            const active = document.activeElement;
            if (active instanceof HTMLButtonElement && active.dataset.linkPage) {
              pushPage(active.dataset.linkPage);
            }
          } else if (e.keyCode === 37) {
            e.preventDefault();
            e.stopPropagation();
            if (stack.length > 1 || choice) popOrClose();
          }
        }}
        style={{
          width: phone ? '100%' : 450,
          maxWidth: phone ? 640 : '88%',
          height: '100%',
          background: `rgba(26, 25, 30, ${alpha})`,
          borderLeft: '1px solid var(--divider)',
          padding: '24px 14px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: '0 14px 4px' }}>
          <h2 style={{ fontSize: 21, fontWeight: 600, color: 'var(--text)' }}>
            {choice ? choice.title : pageTitle(currentPage, playlists)}
          </h2>
        </div>

        <div ref={listRef} className="no-scrollbar" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 2, padding: 2 }}>
          {renderPageBody()}
        </div>
      </aside>

      {textModal && (
        <SettingsTextDialog
          key={textModal.title}
          title={textModal.title}
          initialValue={textModal.initialValue}
          hint={textModal.hint}
          secret={textModal.secret}
          onCancel={() => setTextModal(null)}
          onSave={(val) => {
            const fn = textModal.onSave;
            setTextModal(null);
            fn(val);
          }}
        />
      )}

      {confirmModal && (
        <SettingsConfirmDialog
          title={confirmModal.title}
          message={confirmModal.message}
          confirmLabel={confirmModal.confirmLabel}
          danger={confirmModal.danger}
          onCancel={() => setConfirmModal(null)}
          onConfirm={() => {
            const fn = confirmModal.onConfirm;
            setConfirmModal(null);
            fn();
          }}
        />
      )}
    </div>
  );
}

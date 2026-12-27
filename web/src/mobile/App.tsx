// The phone layout: Home, the five tabs and the screens above them (Android MobileRoot, HomeScreen, TabsScreen).
import { CalendarDays, Check, ChevronDown, ChevronRight, Download, Film, Heart, History, LayoutGrid, Library as LibraryIcon, ListVideo, Play, Plus, Search, Settings, Tv, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { BrandIntro } from '../tv/components/BrandIntro';
import { TvSettingsPanel } from '../tv/components/TvSettingsPanel';
import { useDownloads } from '../downloads';
import { loadingLine, percent, useGuideLoading, useLoading } from '../loading';
import { LoadingCard } from '../LoadingCard';
import type { Reminder } from '../reminders';
import type { Channel } from '../tv/types';
import { AddPlaylistScreen } from './AddPlaylist';
import { CatchupScreen } from './Catchup';
import { LibraryProvider, useLibrary } from './library';
import { GuideScreen, LiveScreen } from './Live';
import { DownloadsScreen } from './Downloads';
import { MultiScreen } from './Multi';
import { LayerActive, PHONE_MENU, PlayerProvider, usePlayer } from './Player';
import { ReminderHost } from './Popups';
import { IconButton, navigate, plural, Poster, Sheet, useBack, useWide } from './ui';
import { MovieScreen, MyListScreen, SearchScreen, SeriesScreen, TitleSheet, useContinue, VodScreen, type Title } from './Vod';

type Tab = 'live' | 'movies' | 'series' | 'search' | 'settings';
type Screen = { name: 'home' } | { name: Tab } | { name: 'guide' | 'mylist' | 'add' | 'multi' | 'downloads' } | { name: 'catchup'; channel?: Channel } | { name: 'title'; title: Title };

const TABS: Array<{ id: Tab; label: string; icon: LucideIcon }> = [
  { id: 'live', label: 'Live TV', icon: Tv },
  { id: 'movies', label: 'Movies', icon: Film },
  { id: 'series', label: 'Series', icon: LibraryIcon },
  { id: 'search', label: 'Search', icon: Search },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function App() {
  const [intro, setIntro] = useState(true);
  return (
    <LibraryProvider>
      <PlayerProvider>
        <Screens />
      </PlayerProvider>
      <Toast />
      {intro && (
        // A tap skips the start animation; it listens for keys, like on TV.
        <div onPointerDown={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))}>
          <BrandIntro onContentGone={() => 0} onFinished={() => setIntro(false)} />
        </div>
      )}
    </LibraryProvider>
  );
}

function Toast() {
  const { toast } = useLibrary();
  return <div className="m-toast-place" role="status">{toast && <span className="m-toast">{toast}</span>}</div>;
}

function Screens() {
  const lib = useLibrary();
  const wide = useWide();
  const [stack, setStack] = useState<Screen[]>([{ name: 'home' }]);
  const top = stack[stack.length - 1];
  const back = useCallback(() => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)), []);
  const open = useCallback((screen: Screen) => setStack((s) => [...s, screen]), []);
  const home = useCallback(() => setStack([{ name: 'home' }]), []);
  const openTab = (id: Tab) => setStack([{ name: 'home' }, { name: id }]);
  const openTitle = useCallback((title: Title) => open({ name: 'title', title }), [open]);
  const { watch } = usePlayer();
  // What the player's own buttons open.
  navigate.to = (screen) => (TABS.some((t) => t.id === screen) ? openTab(screen as Tab) : setStack((s) => (s[s.length - 1].name === screen ? s : [...s, { name: screen } as Screen])));
  // Forward: the new screen comes in from the side. Back: the one below comes up again.
  const depth = useRef(stack.length);
  const direction = stack.length < depth.current ? 'back' : 'forward';
  useEffect(() => void (depth.current = stack.length), [stack.length]);

  const onReminder = async (r: Reminder) => {
    if (r.playlistId !== lib.playlist?.id && !(await lib.open(r.playlistId))) return;
    const id = r.itemId.replace(/^(MOVIE|SERIES):/, '');
    const movie = r.itemId.startsWith('MOVIE:') && lib.movies.find((m) => m.id === id);
    const series = r.itemId.startsWith('SERIES:') && lib.series.find((m) => m.id === id);
    const channel = lib.channels.find((c) => c.id === id);
    if (movie) openTitle({ kind: 'movie', item: movie });
    else if (series) openTitle({ kind: 'series', item: series });
    else if (channel) watch(channel, lib.channels, true);
    else lib.notify('It is not in this playlist any more');
  };

  if (!lib.ready) return <div className="m-page m-loading"><div className="spinner" /></div>;
  if (lib.playlists.length === 0) return <AddPlaylistScreen first onDone={home} />;

  const show = (s: Screen) => {
    const catchup = (channel: Channel) => open({ name: 'catchup', channel });
    switch (s.name) {
      case 'home': return <HomeScreen wide={wide} onOpen={open} onTab={openTab} onTitle={openTitle} />;
      case 'live': return wide ? <GuideScreen wide onBack={home} onCatchup={catchup} /> : <LiveScreen onHome={home} onGuide={() => open({ name: 'guide' })} onCatchup={catchup} />;
      case 'guide': return <GuideScreen wide={wide} onBack={back} onCatchup={catchup} />;
      case 'movies': return <VodScreen kind="movie" onHome={home} onOpen={openTitle} />;
      case 'series': return <VodScreen kind="series" onHome={home} onOpen={openTitle} />;
      case 'search': return <SearchScreen onHome={home} onOpen={openTitle} />;
      case 'settings': return <SettingsScreen onClose={home} onAdd={() => open({ name: 'add' })} />;
      case 'multi': return <MultiScreen onBack={back} />;
      case 'downloads': return <DownloadsScreen onBack={back} />;
      case 'mylist': return <MyListScreen onBack={back} onOpen={openTitle} />;
      case 'catchup': return <CatchupScreen first={s.channel} onBack={back} />;
      case 'add': return <AddPlaylistScreen onDone={home} onCancel={back} />;
      case 'title': return s.title.kind === 'movie' ? <MovieScreen movie={s.title.item} onBack={back} /> : <SeriesScreen series={s.title.item} onBack={back} />;
    }
  };

  const tab = TABS.find((t) => t.id === top.name)?.id;
  const showBar = wide ? Boolean(tab) || top.name === 'guide' : Boolean(tab) || top.name === 'home';
  return (
    <div className={`m-app${wide ? ' is-wide' : ''}`}>
      {showBar && (
        <nav className="m-nav" aria-label="Main">
          {wide && (
            <button type="button" className="m-nav__logo" aria-label="Home" onClick={home}>
              <img src="./brand_logo.png" alt="" />
            </button>
          )}
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className={tab === id ? 'is-on' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => openTab(id)}>
              <span><Icon size={22} /></span>
              {label}
            </button>
          ))}
        </nav>
      )}
      <main className="m-main" data-go={direction}>
        {/* Screens below the open one stay as they are, so Back returns to the same place in a list. */}
        {stack.map((s, i) => (
          <Layer key={`${i}-${s.name}`} active={s === top} onBack={i > 0 ? back : undefined}>
            {show(s)}
          </Layer>
        ))}
        <SyncLine />
        <ReminderHost onWatch={(r) => void onReminder(r)} />
      </main>
    </div>
  );
}

function BackHandler({ run }: { run: () => void }) {
  useBack(true, run);
  return null;
}

function Layer({ active, onBack, children }: { active: boolean; onBack?: () => void; children: ReactNode }) {
  return (
    <div className="m-layer" inert={!active}>
      {/* First, so that Back asks what is open inside the screen before it leaves the screen. */}
      {onBack && <BackHandler run={onBack} />}
      <LayerActive.Provider value={active}>{children}</LayerActive.Provider>
    </div>
  );
}

/** An update that runs: one line with how far it is; a tap opens all of it. The page of a new playlist shows that itself. */
function SyncLine() {
  const loading = useLoading();
  const guide = useGuideLoading();
  const [all, setAll] = useState(false);
  if (loading?.update) {
    const done = percent(loading);
    return (
      <>
        <button type="button" className="m-sync" onClick={() => setAll(true)}>
          <b>Updating {loading.name} · {done}%</b> <small>{loadingLine(loading)}</small>
          <span className="m-sync__line" style={{ width: `${done}%` }} />
        </button>
        {all && <Sheet title="Playlist" onClose={() => setAll(false)}><div className="m-sheet__loading"><LoadingCard /></div></Sheet>}
      </>
    );
  }
  if (guide === null) return null;
  return (
    <div className="m-sync" role="status">
      Updating the TV guide… {guide}
      <span className="m-sync__line is-open" />
    </div>
  );
}

function greeting(now: number): string {
  const h = new Date(now).getHours();
  return h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
}

function HomeScreen({ wide, onOpen, onTab, onTitle }: { wide: boolean; onOpen: (s: Screen) => void; onTab: (t: Tab) => void; onTitle: (t: Title) => void }) {
  const lib = useLibrary();
  const continued = useContinue();
  const [sheet, setSheet] = useState(false);
  const [menu, setMenu] = useState<Title | null>(null);
  const { playlist, now } = lib;
  const running = useDownloads().filter((s) => s.state === 'saving').length;
  const tile = (id: Tab, title: string, count: string, Icon: LucideIcon, big = false) => (
    <button type="button" className={`m-tile${big ? ' m-tile--big' : ''}`} onClick={() => onTab(id)}>
      <Icon className="m-tile__art" size={big ? 96 : 64} strokeWidth={1.4} />
      {big && <span className="m-live">Live</span>}
      <span className="m-tile__text"><b>{title}</b><small>{count}</small></span>
      {big && <span className="m-tile__go"><ChevronRight size={20} /></span>}
    </button>
  );
  const quick: Array<[string, LucideIcon, () => void, number?]> = [
    ['TV Guide', CalendarDays, () => onOpen({ name: 'guide' })],
    ['Catch-up', History, () => onOpen({ name: 'catchup' })],
    ['Multi-screen', LayoutGrid, () => onOpen({ name: 'multi' })],
    ['Downloads', Download, () => onOpen({ name: 'downloads' }), running],
    ['My list', Heart, () => onOpen({ name: 'mylist' })],
    ['Playlists', ListVideo, () => setSheet(true)],
    ['Search', Search, () => onTab('search')],
    ['Settings', Settings, () => onTab('settings')],
  ];
  return (
    <div className="m-page m-home">
      <div className="m-scroll">
        <header className="m-home__head">
          <img src="./brand_logo.png" alt="" />
          <div>
            <h2>Solapuri Streams</h2>
            <button type="button" onClick={() => setSheet(true)}>{playlist?.name ?? 'Playlists'} <ChevronDown size={16} /></button>
          </div>
          <IconButton icon={Search} label="Search" onClick={() => onTab('search')} />
          <IconButton icon={Settings} label="Settings" onClick={() => onTab('settings')} />
        </header>
        <h1>{greeting(now)}</h1>
        <p className="m-home__time">
          {new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} · {new Date(now).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
          {playlist?.expiresAt && <span className="m-meta">Active until {playlist.expiresAt}</span>}
        </p>
        <div className="m-tiles">
          {tile('live', 'Live TV', plural(lib.channels.length, 'channel'), Tv, true)}
          {tile('movies', 'Movies', plural(lib.movies.length, 'movie'), Film)}
          {tile('series', 'Series', `${lib.series.length.toLocaleString()} series`, LibraryIcon)}
        </div>
        {!wide && <h2 className="m-section">Quick access</h2>}
        <div className="m-quick">
          {quick.map(([label, Icon, run, count]) => (
            <button key={label} type="button" onClick={run}><span><Icon size={22} />{count ? <em>{count}</em> : null}</span>{label}</button>
          ))}
        </div>
        {continued.length > 0 && (
          <>
            <h2 className="m-section">Continue watching</h2>
            <div className="m-posters">
              {continued.map((t) => (
                <Poster
                  key={t.item.id}
                  item={{ id: t.item.id, name: t.item.name, image: t.kind === 'movie' ? t.item.poster : t.item.cover, watched: t.progress.positionMs / t.progress.durationMs }}
                  onTap={() => onTitle(t)}
                  onHold={() => setMenu(t)}
                />
              ))}
            </div>
          </>
        )}
      </div>
      {menu && <TitleSheet title={menu} onOpen={onTitle} onClose={() => setMenu(null)} />}
      {sheet && (
        <Sheet
          title="Playlists"
          items={[
            ...lib.playlists.filter((p) => !p.disabled).map((p) => ({ label: p.name, icon: p.id === playlist?.id ? Check : Play, active: p.id === playlist?.id, onClick: () => void lib.open(p.id) })),
            { label: 'Add playlist', icon: Plus, onClick: () => onOpen({ name: 'add' }) },
          ]}
          onClose={() => setSheet(false)}
        />
      )}
    </div>
  );
}

function SettingsScreen({ onClose, onAdd }: { onClose: () => void; onAdd: () => void }) {
  const lib = useLibrary();
  // The panel handles its own Back key, page by page; the phone's Back button is passed on to it.
  useBack(true, () => {
    const panel = document.querySelector('[aria-label="Settings panel"]');
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    if (panel) panel.dispatchEvent(e);
    else onClose();
  });
  useEffect(() => void document.querySelector<HTMLElement>('[aria-label="Settings panel"]')?.focus(), []);
  return (
    <div className="m-page m-settings">
      <TvSettingsPanel
        open
        phone
        playlists={lib.playlists}
        activePlaylist={lib.playlist}
        settings={lib.settings}
        programmeCount={lib.programmes.length}
        syncingId={lib.syncingId}
        epgSyncing={lib.epgSyncing}
        onClose={onClose}
        onAddPlaylist={onAdd}
        onUsePlaylist={(id) => void lib.open(id)}
        onRenamePlaylist={lib.renamePlaylist}
        onUpdatePlaylistOptions={lib.changePlaylist}
        onRefreshPlaylist={(p) => lib.refreshPlaylist(p)}
        onRefreshAllPlaylists={lib.refreshAll}
        onDeletePlaylist={lib.removePlaylist}
        onUpdateSettings={lib.updateSettings}
        onGroupCustomChanged={lib.groupsChanged}
        onRefreshEpg={() => void lib.refreshGuide()}
        onClearEpg={() => void lib.clearGuide()}
        onNotify={lib.notify}
        onRestored={() => void lib.restored()}
        phoneMenu={PHONE_MENU}
      />
    </div>
  );
}

# Solapuri Streams for Windows

Desktop IPTV player for Windows built on [Tauri v2](https://tauri.app) and [mpv](https://mpv.io).

## Features

- **M3U, Xtream Codes & Stalker portals** — multiple sources and EPG sources
- **Grid-style EPG** with an integrated preview window, 3-column view and transparent overlay guide
- **Catch-up & time-shift** on supported channels
- **Automatic stream fallback** and failover groups (auto-cluster duplicate channels)
- **Playlist editor** — build custom playlists from your sources
- **Channel stream probe / IPTV checker** — health checks with resolution, FPS and bitrate badges
- **Movies & Series** with TMDB metadata, watch progress, favorites and playlists
- **Local library** — add local movie/series folders matched with TMDB metadata
- **Downloads** — download movies and episodes for offline playback
- **TV Calendar** — track shows and upcoming episodes
- **Multiview & picture-in-picture**
- **Cast to TV** on supported devices on your local network
- **Subtitles** — search inside the player with your own SubSource key. OpenSubtitles search only works in a build made with `VITE_OPENSUBTITLES_API_KEY`
- **24 UI languages**, themes and fully customizable keyboard shortcuts
- **In-app updates**

## Building from Source

### Prerequisites

- Node.js 20+ and pnpm 9 (the project pins `9.1.0` via `packageManager`)
- Rust (latest stable) via [rustup](https://rustup.rs/)
- Visual Studio 2022 C++ build tools and the Windows 10/11 SDK
- [Microsoft Edge WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)

### Steps

```powershell
pnpm install
pnpm setup:libmpv        # places libmpv-2.dll in packages/app/src-tauri/libmpv
pnpm dev                 # development build with hot reload
pnpm tauri build --bundles nsis   # release installer
```

In-app updates need an installer signed with the updater key and `windows-update.json` (`scripts/make-windows-update-manifest.ps1`).

## Data & File Locations

| What | Location |
| --- | --- |
| Settings | `%APPDATA%\app.solapuristreams.player\` |
| Database (SQLite) | `%APPDATA%\app.solapuristreams.player\solapuristreams.db` |
| Logs | `%LOCALAPPDATA%\app.solapuristreams.player\logs\` |

## Disclaimer

Solapuri Streams is a media player only. It does not provide, host or distribute any channels, playlists or subscriptions. All content and sources are configured by the user, who is responsible for complying with the laws that apply to them.

Metadata is provided by third-party services (TMDB, TVMaze). Solapuri Streams does not claim ownership of this metadata.

## Third-party components

- [Tauri](https://tauri.app) — desktop application framework
- [mpv](https://mpv.io) — video playback engine
- [FFmpeg](https://ffmpeg.org) — stream probing and downloads
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) — trailer playback
- [TMDB](https://www.themoviedb.org) and [TVMaze](https://www.tvmaze.com) — metadata
- [OpenSubtitles](https://www.opensubtitles.com) and [SubSource](https://www.subsource.net) — subtitles
- [RatingPosterDB](https://ratingposterdb.com) — rating badges on posters

## License

[GNU Affero General Public License v3.0](./LICENSE)

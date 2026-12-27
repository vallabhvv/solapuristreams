# Solapuri Streams

A free, open-source IPTV player for phones, TVs, computers and web browsers.

Solapuri Streams is a **media player only**. It contains no channels, playlists or subscriptions. You add your own
playlist (M3U, Xtream Codes or Stalker portal, depending on the app), and you are responsible for having the right to
watch what is in it.

## Download

Get the latest files from the [Releases page](https://github.com/vallabhvv/solapuristreams/releases/latest).

| Device | Folder | Built with |
| --- | --- | --- |
| Android phone and tablet, Android TV | [`android`](android) | Kotlin, Jetpack Compose, Media3 |
| iPhone and iPad | [`ios`](ios) | Kotlin Multiplatform, Compose, MobileVLCKit |
| Windows | [`windows`](windows) | Tauri, Rust, React, mpv |
| Mac (Apple silicon) | [`macos`](macos) | Tauri, Rust, React, mpv |
| LG webOS TV | [`lg-tv`](lg-tv) | React, hls.js, mpegts.js |
| Samsung Tizen TV | [`samsung-tv`](samsung-tv) | React, hls.js, mpegts.js |
| Web browser | [`web`](web) | React, hls.js, mpegts.js |

- **iPhone and iPad:** the `.ipa` is unsigned. Install it with a sideloading tool such as Sideloadly or AltStore, which
  signs it with your own Apple ID.
- **Samsung TV:** the `.wgt` is unsigned. Sign it with your own Samsung certificate in Tizen Studio, then install it on a
  TV in Developer Mode.
- **LG TV:** install the `.ipk` with the webOS CLI (`ares-install`) on a TV in Developer Mode.
- **Windows and Mac:** the apps have no paid certificate, so the system warns you when you open them for the first time.

## Build it yourself

| App | Needs | Commands, in the app's folder |
| --- | --- | --- |
| Android | JDK 21, Android SDK | `./gradlew :app-mobile:assembleSolapuristreamsDirectDebug :app-tv:assembleSolapuristreamsDirectDebug` |
| iOS | A Mac with Xcode, JDK 21 | See the steps in [`.github/workflows/ios.yml`](.github/workflows/ios.yml) |
| Windows | See [`windows/README.md`](windows/README.md) | `pnpm install`, `pnpm setup:libmpv`, `pnpm tauri build --bundles nsis` |
| Mac | See [`macos/README.md`](macos/README.md) | See the steps in [`.github/workflows/macos.yml`](.github/workflows/macos.yml) |
| LG TV | Node.js 22, webOS CLI | `npm ci`, `npm run package:webos` |
| Samsung TV | Node.js 22, Tizen Studio | `npm ci`, `npm run package:tizen` (with your own Tizen certificate) |
| Web | Node.js 22 | `npm ci`, `npm run build` |

The Android app also builds without the FFmpeg audio decoders (AC3, DTS, TrueHD). To include them, build FFmpeg 6.0.1
with `android/third_party/scripts/build-ffmpeg-android.sh` and pass its folder as `-Pstreams.ffmpegDir=...`.

## Problems and ideas

Open an [issue](https://github.com/vallabhvv/solapuristreams/issues). Please leave out playlist addresses, user names
and passwords.

## Licence

[GNU Affero General Public License v3.0](LICENSE). The Windows, Mac and web apps contain modified code from
[ynoTV](https://github.com/tbeezy/ynotv). See [NOTICE.md](NOTICE.md) for this and other third-party parts.

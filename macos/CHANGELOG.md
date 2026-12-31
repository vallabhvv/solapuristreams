# Changelog

## v1.0.4

### Added
- Catch-up has its own page next to Downloads. Pick a channel and a day, and watch shows from up to the past 7 days. It also works for M3U playlists that offer it.
- The search at the top finds everything: live channels, movies, series, TV guide, past shows and downloads. It shows results while you type and accepts small typing mistakes.
- Multiview shows up to 9 channels at once, as many as your Mac can handle. Click an empty window to choose a channel from any playlist. Sound comes from one window at a time.
- Single stream: a new page that plays one stream address without adding a playlist. Its history is encrypted, and you can turn it off.
- Live TV shows your playlist's details before you choose a channel: valid until, connections, channels and last update.
- More streams play: DASH, streams without a file ending, and streams that need special headers, cookies or published ClearKey keys.

### Changed
- The app is smoother, and search answers at once.
- The buttons under the video have names, and each menu opens at its own button. The sound and subtitle menus stay open while you choose.
- Changing channel keeps the last picture until the next one is ready. Pressing quickly opens only the channel you stop at.
- Settings open beside the video while you watch.
- Esc closes only what is on top and brings you back to where you came from, also to your search results.
- "Continue watching" shows only what you started and did not finish.
- Errors are explained in plain words, and playback starts again by itself when the internet is back.

### Fixed
- Lines in moving pictures on interlaced channels (1080i) are gone.
- A channel that cannot be opened now says why instead of staying black.
- The Live TV preview picture sits exactly in its box on macOS 15.
- The Up and Down keys change the channel right after the app reopens your last one.
- macOS no longer changes the words you type in the search or a user name.
- A playlist that comes back empty or broken no longer deletes your channels.
- Downloads continue after a lost connection. An empty file or a web page is no longer saved as a video.
- The chosen picture format is no longer lost when you return from the guide.
- The guide also finds channels by name when the playlist and the guide use different IDs.

### Good to know
- Refresh your playlists once after updating, so Catch-up shows the right number of days for each channel.

## v1.0.3

### Changed
- The app now tells your provider what it is: "Mac | your playlist's name | SolapuriStreams" and the version, instead of VLC. The name goes only to that playlist's own server. A User-Agent you set yourself still wins, and VLC is one click away in Settings > Sources.

### Fixed
- The seek bar no longer jumps back to the start and forth while a movie or episode plays.
- The app starts its video engine once instead of twice.

## v1.0.2

### Changed
- The app is more compact on MacBook screens, like the Windows version: smaller text and buttons, and more channels, movies and guide on one screen.
- Prefer it bigger? Settings > UI > Application UI Scale still works.

### Fixed
- Keyboard shortcuts work right after opening the app and after leaving full screen, without clicking first.

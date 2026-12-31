# Changelog

## v1.0.3

### Added
- Multiview shows up to 9 channels at once, as many as your PC can handle. Click an empty window to choose a channel from any playlist. Sound comes from one window at a time.
- Single stream: a new page that plays one stream address without adding a playlist. Its history is encrypted, and you can turn it off.
- Live TV shows your playlist's details before you choose a channel: valid until, connections, channels and last update.
- Catch-up also works for M3U playlists that offer it.
- Search shows results while you type and accepts small typing mistakes.
- More streams play: DASH, streams without a file ending, and streams that need special headers, cookies or published ClearKey keys.

### Changed
- The app starts faster, and search answers at once.
- The buttons under the video have names, and each menu opens at its own button. The sound and subtitle menus stay open while you choose.
- Changing channel keeps the last picture until the next one is ready. Pressing quickly opens only the channel you stop at.
- Settings open beside the video while you watch.
- Esc closes only what is on top and brings you back to where you came from, also to your search results.
- "Continue watching" shows only what you started and did not finish.
- Errors are explained in plain words, and playback starts again by itself when the internet is back.

### Fixed
- Lines in moving pictures on interlaced channels (1080i) are gone.
- Playlists load the first time the app starts.
- A playlist that comes back empty or broken no longer deletes your channels.
- Downloads continue after a lost connection. An empty file or a web page is no longer saved as a video.
- A channel that cannot be opened now says why instead of staying black. Multiview windows no longer stay black with some providers.
- The chosen picture format is no longer lost when you return from the guide.
- The guide also finds channels by name when the playlist and the guide use different IDs.
- On slow PCs the player gets the time it needs to start.

# Solapuri Streams for web browsers

An IPTV player as a website, with a TV, a computer and a phone layout. A media player only: it contains no channels, playlists or
other content. The viewer's browser connects straight to the viewer's own provider; the website only sends its own files.

Free software under the GNU Affero General Public License, version 3 (`LICENSE`), without any warranty. The computer layout
(`src/pc/ui`, `src/pc/local-adapter`, `src/pc/core`) is the code of the Solapuri Streams app for Windows. The AC3 decoder in
`src/vendor` has its own licence beside it.

With Node.js 22 or newer:

```
npm ci
npm run build     # makes dist/, which any web server can hand out
npm start         # http://localhost:8080
npm test
```

`node test/layouts.mjs` uses every layout in a real browser. It needs ffmpeg once, to make its test clips.

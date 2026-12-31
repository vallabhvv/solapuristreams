#!/bin/bash
# Starts the app once for every kind of stream and reads from its log what the player made of it, then opens the
# main pages with a pretend provider and takes screenshots.
# CI only: it replaces /Applications/Solapuri Streams.app and the app's saved data.
#
# Usage: macos-stream-test.sh <new.dmg> <evidence-dir>
set -uo pipefail

DMG="${1:?dmg}"
OUT="${2:?evidence dir}"

[ -n "${CI:-}" ] || { echo "Refusing to run outside CI: it wipes the app's data." >&2; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
APP="/Applications/Solapuri Streams.app"
ID="app.solapuristreams.player"
DATA="$HOME/Library/Application Support/$ID"
LOGS="$HOME/Library/Logs/$ID"
PORT=8097
BASE="http://127.0.0.1:$PORT"
KID=00112233445566778899aabbccddeeff
KEY=ffeeddccbbaa99887766554433221100
FAILED=0
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
WORK="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null' EXIT

pass() { echo "PASS  $1" | tee -a "$OUT/result.txt"; }
fail() { echo "FAIL  $1" | tee -a "$OUT/result.txt"; FAILED=1; }
note() { echo "note  $1" | tee -a "$OUT/result.txt"; }
shot() { screencapture -x "$OUT/$1.png"; }
app_pid() { pgrep -f "$APP/Contents/MacOS/solapuristreams" | head -1; }
ui() { osascript -e "tell application \"System Events\" to tell (first process whose unix id is $(app_pid)) to $1" 2>&1; }
log_text() { cat "$LOGS/solapuristreams.log" 2>/dev/null; }

quit_app() {
  osascript -e "tell application id \"$ID\" to quit" >/dev/null 2>&1
  for _ in $(seq 1 12); do [ -z "$(app_pid)" ] && return; sleep 0.5; done
  pkill -9 -f "$APP/Contents/MacOS/"
  sleep 1
}

# Presses what carries this name on the page (a button, link or field).
press() {
  osascript -l JavaScript - "$(app_pid)" "$1" 2>&1 <<'JS'
function run([pid, name]) {
  const app = Application('System Events').processes.whose({ unixId: Number(pid) })[0];
  const read = (e, what) => { try { return String(e[what]() ?? ''); } catch (_) { return ''; } };
  const wanted = ['AXButton', 'AXLink', 'AXTextField', 'AXPopUpButton', 'AXMenuItem', 'AXRadioButton'];
  for (let round = 0; round < 3; round++) {
    for (const e of app.windows[0].entireContents()) {
      if (!wanted.includes(read(e, 'role'))) continue;
      const names = [read(e, 'title'), read(e, 'description'), read(e, 'name'), read(e, 'help')];
      if (!names.some((n) => n === name || n.startsWith(name + ':'))) continue;
      if (read(e, 'role') === 'AXTextField') { e.focused = true; return 'focused'; }
      try { e.actions.byName('AXPress').perform(); return 'pressed'; } catch (err) { return String(err); }
    }
    delay(1);
  }
  return 'not found';
}
JS
}
page() { note "open $1: $(press "$1")"; sleep 3; shot "$2"; }

fresh_data() {
  rm -rf "$DATA" "$LOGS" "$HOME/Library/WebKit/$ID" "$HOME/Library/WebKit/solapuristreams"
  mkdir -p "$DATA"
}

MNT="$WORK/mnt"; mkdir -p "$MNT"
hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MNT" >/dev/null || { fail "open the DMG"; exit 1; }
rm -rf "$APP"; cp -R "$MNT/Solapuri Streams.app" /Applications/; hdiutil detach "$MNT" >/dev/null

# --- the media: 1 picture a second, because these Macs draw without a graphics chip -------------
M="$WORK/media"; mkdir -p "$M/hls" "$M/dash"
ff() { "$APP/Contents/MacOS/ffmpeg" -v error -y "$@" || fail "ffmpeg makes the media (${*: -1})"; }
IN=(-f lavfi -i testsrc2=size=640x360:rate=1 -f lavfi -i sine=frequency=440 -t 120)
X264=(-c:v libx264 -preset ultrafast -pix_fmt yuv420p -g 2)
ff "${IN[@]}" "${X264[@]}" -c:a aac -f mpegts "$M/plain.ts"
ff -i "$M/plain.ts" -c copy -bsf:a aac_adtstoasc -movflags +faststart "$M/movie.mp4"
ff -i "$M/plain.ts" -c copy -f hls -hls_time 6 -hls_list_size 0 "$M/hls/index.m3u8"
ff -i "$M/movie.mp4" -c copy -f dash -seg_duration 6 "$M/dash/index.mpd"
ff -i "$M/movie.mp4" -map 0:v -c copy -encryption_scheme cenc-aes-ctr -encryption_key "$KEY" -encryption_kid "$KID" -movflags +faststart "$M/encrypted.mp4"
ff -f lavfi -i testsrc2=size=720x576:rate=2 -f lavfi -i sine=frequency=440 -t 120 -vf tinterlace=interleave_top,setfield=tff \
  "${X264[@]}" -flags +ildct+ilme -x264-params tff=1 -c:a aac -f mpegts "$M/interlaced.ts"
node "$HERE/test-provider.mjs" "$M" "$PORT" > "$OUT/provider.log" 2>&1 &
sleep 2

# --- one start for each kind of stream ----------------------------------------------------------
# name | address | what the log must say
stream() {
  local name="$1" address="$2" want="$3" line=""
  fresh_data
  python3 - "$DATA/.settings.dat" "$address" "$BASE" <<'PY'
import json, sys
json.dump({
    "sources": [{"id": "ci", "name": "CI playlist", "type": "m3u", "url": sys.argv[3] + "/none.m3u", "enabled": True}],
    "settings": {"rememberLastChannels": True, "reopenLastOnStartup": True, "savedLayoutState": {
        "layout": "main", "slots": [], "mainChannel": {"channelName": "Test Channel", "channelUrl": sys.argv[2], "sourceName": "ci"}}},
}, open(sys.argv[1], "w"))
PY
  open "$APP"
  for _ in $(seq 1 50); do
    line="$(log_text | grep -E "$want" | tail -1)"
    [ -n "$line" ] && break
    sleep 0.5
  done
  ui 'key code 53' >/dev/null   # What's New
  sleep 6
  shot "stream-$name"
  if [ -n "$line" ]; then pass "$name: ${line##*\]}"; else fail "$name: $(log_text | grep -E 'mpv_core\]|HTTP error' | tail -2 | tr '\n' ' ')"; fi
  quit_app
}

PLAYS='playing: .* [0-9]+x[0-9]+'
ERROR='file ended with an error|HTTP error report'
stream ts "$BASE/plain.ts" "$PLAYS"
stream interlaced "$BASE/interlaced.ts" 'playing: .*deinterlacing=yes'
stream progressive "$BASE/movie.mp4" 'playing: .*deinterlacing=no'
stream hls-no-ending "$BASE/noext/hls" "$PLAYS"
stream dash-no-ending "$BASE/noext/dash" "$PLAYS"
stream headers "$BASE/headers.ts|User-Agent=Box%2F1&Referer=http%3A%2F%2Fsite.example%2F&Origin=http%3A%2F%2Fsite.example" "$PLAYS"
stream cookie "$BASE/cookie/index.m3u8" "$PLAYS"
stream clearkey "$BASE/clearkey.mpd|license_type=clearkey&license_key=$KID%3A$KEY" "$PLAYS"
stream error-404 "$BASE/gone.ts" "$ERROR"
stream error-403 "$BASE/refused.ts" "$ERROR"
stream error-page "$BASE/page.ts" "$ERROR"
stream error-empty "$BASE/empty.ts" "$ERROR"

# --- the pages, with a playlist that has an account ---------------------------------------------
fresh_data
cat > "$DATA/.settings.dat" <<JSON
{"sources": [{"id": "ci", "name": "Demo provider", "type": "xtream", "url": "$BASE", "username": "demo", "password": "demo", "enabled": true}], "settings": {}}
JSON
open "$APP"
for _ in $(seq 1 60); do
  [ "$(sqlite3 -readonly "$DATA/solapuristreams.db" 'select count(*) from channels' 2>/dev/null)" = "30" ] && break
  sleep 0.5
done
if [ "$(sqlite3 -readonly "$DATA/solapuristreams.db" 'select count(*) from channels')" = "30" ]; then pass "playlist with an account loads"; else fail "playlist with an account loads"; fi
sleep 3
ui 'key code 53' >/dev/null
page "Live TV" page-live-tv
page "Catch-up" page-catch-up
page "Movies" page-movies
page "Single stream" page-single-stream
note "address field: $(press "Stream address")"
ui "keystroke \"$BASE/plain.ts\"" >/dev/null
ui 'key code 36' >/dev/null
sleep 8
shot page-single-stream-plays
if log_text | grep -qE "$PLAYS"; then pass "single stream plays"; else fail "single stream plays"; fi
HISTORY="$DATA/stream_history.bin"
if [ -s "$HISTORY" ] && ! grep -aq "127.0.0.1" "$HISTORY"; then pass "single stream history is stored encrypted"; else fail "single stream history is stored encrypted"; fi
ui 'keystroke "f"' >/dev/null; sleep 5
shot page-player-full-screen
ui 'keystroke "f"' >/dev/null; sleep 5
quit_app
cp -R "$LOGS" "$OUT/logs-pages" 2>/dev/null

# The history comes back after a new start, and the search finds a channel in spite of a typing mistake.
open "$APP"
sleep 12
page "Single stream" page-single-stream-history
page "Live TV" page-live-tv-again
ui 'keystroke "s"' >/dev/null
sleep 2
ui 'keystroke "crickt"' >/dev/null
sleep 3
shot page-search-typing-mistake
ui 'key code 53' >/dev/null
sleep 1
ui 'key code 53' >/dev/null
sleep 1
note "layout menu: $(press "Layout")"
sleep 2
shot page-layout-menu
quit_app

# With a channel playing: Down goes to the next channel. The memory must not keep growing.
python3 - "$DATA" <<'PY'
import json, sqlite3, sys
url = sqlite3.connect(sys.argv[1] + "/solapuristreams.db").execute("select direct_url from channels where name = 'Maharashtra News'").fetchone()[0]
path = sys.argv[1] + "/.settings.dat"
data = json.load(open(path))
data["settings"].update({"rememberLastChannels": True, "reopenLastOnStartup": True, "savedLayoutState": {
    "layout": "main", "slots": [], "mainChannel": {"channelName": "Maharashtra News", "channelUrl": url, "sourceName": "ci"}}})
json.dump(data, open(path, "w"))
PY
rm -rf "$HOME/Library/WebKit/$ID" "$HOME/Library/WebKit/solapuristreams"
memory() { ps -axo rss=,command= | awk '/Solapuri Streams.app|WebKit.WebContent/ && !/awk/ {s += $1} END {print int(s / 1024)}'; }
opened() { grep -c 'GET /live/' "$OUT/provider.log"; }
open "$APP"
sleep 12
ui 'key code 53' >/dev/null
sleep 2
BEFORE=$(opened)
steps() { for _ in $(seq 1 "$1"); do ui 'key code 125' >/dev/null; sleep 1.5; done; }
steps 15; FIRST=$(memory)
steps 15; note "memory after 15 channel changes: $FIRST MB, after 30: $(memory) MB"
steps 15; LAST=$(memory)
CHANGES=$(($(opened) - BEFORE))
if [ "$CHANGES" -ge 40 ]; then pass "Down changes the channel ($CHANGES streams opened)"; else fail "Down changes the channel ($CHANGES streams opened)"; fi
if [ "$LAST" -lt $((FIRST + 150)) ]; then pass "memory does not keep growing: $LAST MB after 45 channel changes"; else fail "memory grew from $FIRST to $LAST MB in 30 channel changes"; fi
shot page-player-after-changes
ui 'keystroke "4"' >/dev/null
sleep 5
shot page-multiview
quit_app
if ls "$HOME/Library/Logs/DiagnosticReports" 2>/dev/null | grep -qi solapuri; then
  cp "$HOME/Library/Logs/DiagnosticReports"/*olapuri* "$OUT/"
  fail "no crash reports"
else
  pass "no crash reports"
fi
exit "$FAILED"

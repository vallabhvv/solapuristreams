#!/bin/bash
# Measures how fast the app starts and answers with a playlist of 100,000 channels.
# CI only: it replaces /Applications/Solapuri Streams.app and the app's saved data.
# GitHub's Macs have no graphics chip and get slower and faster by themselves: compare the numbers of one run with each
# other only. The two versions start in turns for the same reason.
#
# Usage: macos-speed-test.sh <evidence-dir> <old.dmg> <new.dmg> [channels]
set -uo pipefail

OUT="${1:?evidence dir}"
OLD_DMG="${2:?old dmg}"
NEW_DMG="${3:?new dmg}"
CHANNELS="${4:-100000}"

[ -n "${CI:-}" ] || { echo "Refusing to run outside CI: it wipes the app's data." >&2; exit 1; }

APP="/Applications/Solapuri Streams.app"
ID="app.solapuristreams.player"
DATA="$HOME/Library/Application Support/$ID"
LOGS="$HOME/Library/Logs/$ID"
PORT=8098
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
WORK="$(mktemp -d)"
trap 'kill $(jobs -p) 2>/dev/null' EXIT

app_pid() { pgrep -f "$APP/Contents/MacOS/solapuristreams" | head -1; }
now() { python3 -c 'import time; print(int(time.time() * 1000))'; }
say() { echo "$1" | tee -a "$OUT/speed.txt"; }
ui() { osascript -e "tell application \"System Events\" to tell (first process whose unix id is $(app_pid)) to $1" 2>&1; }

quit_app() {
  osascript -e "tell application id \"$ID\" to quit" >/dev/null 2>&1
  for _ in $(seq 1 15); do [ -z "$(app_pid)" ] && return; sleep 1; done
  pkill -9 -f "$APP/Contents/MacOS/"
  sleep 1
}

install_dmg() {
  local mnt="$WORK/mnt"
  mkdir -p "$mnt"
  hdiutil attach "$1" -nobrowse -readonly -mountpoint "$mnt" >/dev/null || return 1
  rm -rf "$APP"
  cp -R "$mnt/Solapuri Streams.app" /Applications/
  hdiutil detach "$mnt" >/dev/null
}

# Milliseconds until the top bar is drawn: the strip of the screen under the menu bar stops being one flat colour.
until_drawn() {
  local start="$1"
  for _ in $(seq 1 200); do
    screencapture -x -R 0,30,900,60 -t bmp "$WORK/bar.bmp" 2>/dev/null
    if python3 - "$WORK/bar.bmp" <<'PY'
import collections, struct, sys
data = open(sys.argv[1], "rb").read()
pixels = data[struct.unpack_from("<I", data, 10)[0]:]
step = struct.unpack_from("<H", data, 28)[0] // 8
colours = collections.Counter(pixels[i:i + 3] for i in range(0, len(pixels) - 3, step))
total = sum(colours.values())
# Text and icons: many colours, and the app's near-black background is the most common one.
common = colours.most_common(1)[0][0]
sys.exit(0 if len(colours) > 60 and max(common) < 70 and colours.most_common(1)[0][1] < total * 0.985 else 1)
PY
    then echo $(($(now) - start)); return; fi
  done
  echo "never"
}

# Asks the page for a value over and over: the page can only answer while it is not busy.
# Prints: answers, middle answer time, longest answer time (ms).
answers() {
  osascript -l JavaScript - "$(app_pid)" "$1" 2>&1 <<'JS'
function run([pid, seconds]) {
  const app = Application('System Events').processes.whose({ unixId: Number(pid) })[0];
  const find = (e, depth) => {
    let kids = [];
    try { if (e.role() === 'AXWebArea') return e; kids = e.uiElements(); } catch (_) {}
    if (depth) for (const kid of kids) { const hit = find(kid, depth - 1); if (hit) return hit; }
    return null;
  };
  const page = find(app.windows[0], 8);
  if (!page) return 'no page found';
  const times = [];
  const end = Date.now() + Number(seconds) * 1000;
  while (Date.now() < end) {
    const t = Date.now();
    try { page.uiElements.length; } catch (_) {}
    times.push(Date.now() - t);
    delay(0.02);
  }
  times.sort((a, b) => a - b);
  return `${times.length} ${times[Math.floor(times.length / 2)]} ${times[times.length - 1]}`;
}
JS
}

channels_stored() { sqlite3 -readonly "$DATA/solapuristreams.db" 'select count(*) from channels' 2>/dev/null || echo 0; }
memory() { ps -axo rss=,command= | awk '/Solapuri Streams.app|WebKit.WebContent/ && !/awk/ {s += $1} END {print int(s / 1024)}'; }

echo "Making a playlist of $CHANNELS channels"
mkdir -p "$WORK/www"
python3 - "$WORK/www/list.m3u" "$CHANNELS" "$PORT" <<'PY'
import sys
path, count, port = sys.argv[1], int(sys.argv[2]), sys.argv[3]
kinds = ["News", "Movies", "Sports", "Music", "Kids"]
with open(path, "w") as f:
    f.write("#EXTM3U\n")
    for i in range(count):
        # One group holds a third of all channels, the rest is spread over 400.
        group = 1 if i < count // 3 else i % 400 + 1
        f.write(f'#EXTINF:-1 tvg-id="ch{i}" group-title="Group {group}",CH {i + 1:06d} {kinds[i % 5]} HD\nhttp://127.0.0.1:{port}/test.ts?i={i}\n')
PY
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$WORK/www" >/dev/null 2>&1 &
sleep 1

measure() {
  local name="$1" dmg="$2" t0 stored seen
  install_dmg "$dmg" || { say "$name: could not be installed"; return; }
  [ -f "$WORK/www/test.ts" ] || "$APP/Contents/MacOS/ffmpeg" -v error -f lavfi -i testsrc2=size=640x360:rate=1 \
    -f lavfi -i sine=frequency=440 -t 600 -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -f mpegts "$WORK/www/test.ts"
  rm -rf "$DATA" "$LOGS"
  mkdir -p "$DATA"
  echo "{\"sources\": [{\"id\": \"ci\", \"name\": \"CI playlist\", \"type\": \"m3u\", \"url\": \"http://127.0.0.1:$PORT/list.m3u\", \"enabled\": true}], \"settings\": {}}" > "$DATA/.settings.dat"

  say "== $name"
  say "size of the program: $(du -sm "$APP" | cut -f1) MB"
  t0=$(now)
  open "$APP"
  sleep 2
  answers 25 > "$WORK/answers.txt" &
  local reader=$!
  stored=""
  for _ in $(seq 1 120); do
    seen=$(channels_stored)
    [ "$seen" = "$CHANNELS" ] && { stored=$(($(now) - t0)); break; }
    sleep 0.5
  done
  wait "$reader"
  say "first start, all $CHANNELS channels saved after: ${stored:-never} ms"
  say "page answers while they load, 25 s (count, middle, longest ms): $(cat "$WORK/answers.txt")"
  screencapture -x "$OUT/$name-loaded.png"
  quit_app
  sleep 2
  open "$APP"
  sleep 10

  ui 'keystroke "l"' >/dev/null
  say "opening Live TV (count, middle, longest ms): $(answers 6)"
  screencapture -x "$OUT/$name-live-tv.png"
  ui 'keystroke "s"' >/dev/null
  sleep 1
  answers 8 > "$WORK/answers.txt" &
  reader=$!
  sleep 1
  for letter in c h space 0 5 0; do
    [ "$letter" = space ] && letter=" "
    ui "keystroke \"$letter\"" >/dev/null
  done
  wait "$reader"
  say "typing a search (count, middle, longest ms): $(cat "$WORK/answers.txt")"
  screencapture -x "$OUT/$name-search.png"
  ui 'key code 53' >/dev/null; ui 'key code 53' >/dev/null

  say "memory after all this: $(memory) MB"
  screencapture -x "$OUT/$name-end.png"
  quit_app
  cp -R "$LOGS" "$OUT/$name-logs" 2>/dev/null || true
}

measure old "$OLD_DMG"
measure new "$NEW_DMG"

# The data of the new version stays: both start with the same 100,000 channels.
mkdir -p "$WORK/old" "$WORK/new"
for v in old new; do
  dmg="$OLD_DMG"; [ "$v" = new ] && dmg="$NEW_DMG"
  install_dmg "$dmg" && cp -R "$APP" "$WORK/$v/"
done
say "== starts in turns"
for run in 1 2 3 4 5; do
  for v in old new; do
    rm -rf "$APP"; cp -R "$WORK/$v/Solapuri Streams.app" /Applications/
    open "$APP"; sleep 6; quit_app; sleep 1   # the first start of a fresh copy is checked by macOS and says nothing
    rm -rf "$LOGS"
    t0=$(now)
    open "$APP"
    drawn="$(until_drawn "$t0")"
    # The log is made when the app's own code begins: before that, macOS is loading and checking the program.
    own="$(python3 -c 'import os, sys; print(int(os.stat(sys.argv[1]).st_birthtime * 1000) - int(sys.argv[2]))' "$LOGS/solapuristreams.log" "$t0" 2>/dev/null)"
    say "$v $run: own code begins after ${own:-?} ms, top bar drawn after $drawn ms, page answers in the next 6 s (count, middle, longest ms): $(answers 6)"
    quit_app
  done
done

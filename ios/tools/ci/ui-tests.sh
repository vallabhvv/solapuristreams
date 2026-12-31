#!/bin/bash
# Installs the app in a simulator and runs tap-through tests against tools/mock-xtream/stream_lab.py.
#   ui-tests.sh <iPhone|iPad> <output folder> <steps...>
# A step is an app to install (*.zip with SolapuriStreams.app), "wipe" (remove the app and its data) or a test
# ("AppTests" or "AppTests/test01_firstStart").
# Leaves pictures, the app's log, crash reports, the memory used (memory.txt, MB every 5 s) and SPEED lines.
set -uo pipefail
KIND="$1"; OUT="$2"; shift 2
mkdir -p "$OUT"
# The smallest iPhone there is shows cut-off texts best; the iPad is the ordinary one.
UDID=$(xcrun simctl list devices available -j | jq -r --arg k "$KIND" '[.devices[][] | select(.name|startswith($k))] | sort_by(if (.name|test("SE|mini|16e|17e")) then 0 else 1 end) | .[0].udid')
xcrun simctl boot "$UDID" && xcrun simctl bootstatus "$UDID" -b >/dev/null
xcrun simctl list devices | grep "$UDID"
bash tools/mock-xtream/make_streams.sh /tmp/lab > "$OUT/streams.txt" 2>&1 || { cat "$OUT/streams.txt"; exit 1; }
python3 -I tools/mock-xtream/stream_lab.py /tmp/lab 8090 > "$OUT/server.log" 2>&1 &
SERVER=$!
( while true; do ps -axo rss=,comm= | awk '/SolapuriStreams.app\/SolapuriStreams/ {printf "%d\n", $1/1024}'; sleep 5; done > "$OUT/memory.txt" ) &
MEMORY=$!
RUN=$(ls ui-tests/*.xctestrun | head -1)
FAILED=0; N=0
for step in "$@"; do
  echo "== $step" | tee -a "$OUT/results.txt"
  [ "$step" = wipe ] && { xcrun simctl uninstall "$UDID" app.solapuristreams.player; continue; }
  if [[ "$step" == *.zip ]]; then
    rm -rf /tmp/app && mkdir -p /tmp/app && ditto -x -k "$step" /tmp/app
    xcrun simctl install "$UDID" "$(find /tmp/app -maxdepth 2 -name 'SolapuriStreams.app' | head -1)" || FAILED=1
    continue
  fi
  N=$((N + 1))
  xcodebuild test-without-building -xctestrun "$RUN" -destination "id=$UDID" -only-testing "iosAppUITests/$step" -resultBundlePath "/tmp/result-$N.xcresult" > "$OUT/test-$N.log" 2>&1 || FAILED=1
  grep -E "Test Case .*(passed|failed)|error:|SPEED|measured \[" "$OUT/test-$N.log" | sed 's/^.*SPEED/SPEED/' | tee -a "$OUT/results.txt"
  xcrun xcresulttool export attachments --path "/tmp/result-$N.xcresult" --output-path "/tmp/pictures-$N" >/dev/null 2>&1
  python3 -I - "/tmp/pictures-$N" "$OUT" <<'PY'
import json, os, shutil, sys
source, target = sys.argv[1:]
try:
    tests = json.load(open(os.path.join(source, "manifest.json")))
except OSError:
    tests = []
for test in tests:
    for a in test.get("attachments", []):
        if a.get("suggestedHumanReadableName", "").startswith(("Screen Recording", "UI Snapshot", "Synthesized", "Debug desc")):
            continue
        name = a.get("suggestedHumanReadableName", a["exportedFileName"]).rsplit("_", 2)[0]
        shutil.copy(os.path.join(source, a["exportedFileName"]), os.path.join(target, name + os.path.splitext(a["exportedFileName"])[1]))
PY
done
kill $SERVER $MEMORY 2>/dev/null
xcrun simctl spawn "$UDID" log show --last 25m --style compact --predicate 'process == "SolapuriStreams"' 2>/dev/null | grep -v "com.apple.dt.xctest\|com.apple.Accessibility" | tail -4000 > "$OUT/app.log"
cp ~/Library/Logs/DiagnosticReports/SolapuriStreams* "$OUT/" 2>/dev/null && { echo "THE APP CRASHED"; FAILED=1; }
# The middle of each tenth of the run: does it keep growing?
awk '{ m[NR] = $1 } END { printf "MEMORY OVER TIME MB:"; for (i = 0; i < 10; i++) printf " %d", m[int((i + 0.5) * NR / 10) + 1]; print "" }' "$OUT/memory.txt" | tee -a "$OUT/results.txt"
awk '{ if (!min || $1 < min) min = $1; if ($1 > max) max = $1; last = $1 } END { print "MEMORY MB: least " min ", most " max ", at the end " last }' "$OUT/memory.txt" | tee -a "$OUT/results.txt"
exit $FAILED

#!/bin/bash
# Makes the test streams for stream_lab.py with ffmpeg (moving test pictures and tones, no real content). Usage: make_streams.sh DIR
set -euo pipefail
D="$1"; mkdir -p "$D/hls" "$D/dash" "$D/pictures"
FF="ffmpeg -hide_banner -loglevel error -y"
X="-c:v libx264 -preset ultrafast -pix_fmt yuv420p"
# 30 seconds each: stream_lab.py sends them at the speed they play.
$FF -f lavfi -i testsrc2=s=1280x720:r=25 -f lavfi -i sine=440 -t 30 $X -g 50 -c:a aac -f mpegts "$D/clean.ts" &
# Real interlaced 1080i, as Indian channels send it: 50 half pictures a second woven into 25 frames, a bar that moves fast.
$FF -f lavfi -i "testsrc2=s=1920x1080:r=50,drawbox=x='mod(t*900,1800)':y=200:w=120:h=700:color=white:t=fill" -f lavfi -i sine=440 -t 30 \
  -vf "tinterlace=interleave_top,fieldorder=tff" -r 25 $X -flags +ildct+ilme -x264-params tff=1:keyint=50 -c:a mp2 -f mpegts "$D/interlaced.ts" &
$FF -f lavfi -i testsrc2=s=1280x720:r=25 -f lavfi -i sine=440 -f lavfi -i sine=880 -t 30 -map 0 -map 1 -map 2 $X -g 50 -c:a aac \
  -metadata:s:a:0 language=hin -metadata:s:a:1 language=mar -f mpegts "$D/languages.ts" &
$FF -f lavfi -i testsrc2=s=1280x720:r=25 -f lavfi -i sine=440 -t 60 $X -g 50 -c:a aac -movflags +faststart "$D/film.mp4" &
for i in 1 2 3 4 5; do $FF -f lavfi -i "testsrc2=s=400x600:r=1" -vf "hue=h=$((i * 60))" -frames:v 1 "$D/pictures/$i.png" & done
wait
$FF -i "$D/clean.ts" -c copy -f hls -hls_time 4 -hls_list_size 0 "$D/hls/index.m3u8" &
$FF -i "$D/film.mp4" -c copy -f dash -seg_duration 4 "$D/dash/manifest.mpd" &
wait
ls -l "$D"

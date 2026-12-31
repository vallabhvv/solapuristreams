#!/bin/bash
# Homebrew's ffmpeg cannot read DASH: it is built without libxml2, which macOS itself has. This builds the same
# libavformat again, with the same source and options plus libxml2, and puts it in place of Homebrew's.
# Usage: build-libavformat-dash.sh <cache-dir>   (CI only: it changes the installed ffmpeg)
set -euo pipefail

CACHE="${1:?cache dir}"
[ -n "${CI:-}" ] || { echo "Refusing to run outside CI: it changes the installed ffmpeg." >&2; exit 1; }

FFMPEG="$(brew --prefix ffmpeg)"
LIB="$(basename "$(otool -D "$FFMPEG/lib/libavformat.dylib" | tail -1)")"
mkdir -p "$CACHE"

if [ ! -f "$CACHE/$LIB" ]; then
  WORK="$(mktemp -d)"
  export HOMEBREW_NO_AUTO_UPDATE=1
  brew unpack ffmpeg --patch --destdir "$WORK"
  cd "$WORK"/ffmpeg-*
  OPTIONS=()
  while IFS= read -r option; do OPTIONS+=("$option"); done \
    < <("$FFMPEG/bin/ffmpeg" -hide_banner -buildconf | sed -n "s/^ *\(--.*\)$/\1/p" | tr -d "'")
  # Homebrew sets these itself when it builds; here they lead to its headers and libraries.
  export CPATH="$(brew --prefix)/include" LIBRARY_PATH="$(brew --prefix)/lib"
  for keg in $(brew deps --installed --for-each ffmpeg | cut -d: -f2); do
    dir="$(brew --prefix "$keg")/lib/pkgconfig"
    [ -d "$dir" ] && export PKG_CONFIG_PATH="$dir:${PKG_CONFIG_PATH:-}"
  done
  ./configure "${OPTIONS[@]}" --enable-libxml2 --disable-programs --disable-doc || { tail -30 ffbuild/config.log; exit 1; }
  make -j"$(sysctl -n hw.ncpu)" "libavformat/$LIB"
  cp -L "libavformat/$LIB" "$CACHE/$LIB"
fi

TARGET="$(python3 -c 'import os, sys; print(os.path.realpath(sys.argv[1]))' "$FFMPEG/lib/$LIB")"
chmod u+w "$TARGET"
cp "$CACHE/$LIB" "$TARGET"
"$FFMPEG/bin/ffmpeg" -hide_banner -demuxers 2>/dev/null | grep -w dash

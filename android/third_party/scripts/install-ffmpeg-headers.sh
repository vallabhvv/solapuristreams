#!/usr/bin/env bash
# Installs FFmpeg's public headers into <ffmpeg>/android-include for the Media3 FFmpeg JNI build.
#
# Why: the JNI build must not use the FFmpeg source root as an include folder on Windows, because the root's
# "VERSION" file then hides the C++ standard header <version> (the file system ignores case).
# Run after build-ffmpeg-android.sh (it calls this at the end); needs a configured FFmpeg tree.
# One shared folder serves all ABIs: the only generated public header, libavutil/avconfig.h, holds
# AV_HAVE_BIGENDIAN (0 on every Android ABI) and AV_HAVE_FAST_UNALIGNED (only used by FFmpeg's unaligned-read
# macros, which the JNI code does not use). The static libraries themselves are built per ABI.
set -eu

FFMPEG_DIR="$1"   # e.g. /path/to/ffmpeg-6.0.1
cd "${FFMPEG_DIR}"
rm -rf android-include
make install-headers INCDIR="${FFMPEG_DIR}/android-include" > /dev/null
grep -E 'AV_HAVE_(BIGENDIAN|FAST_UNALIGNED)' android-include/libavutil/avconfig.h
echo "Headers: ${FFMPEG_DIR}/android-include ($(find android-include -name '*.h' | wc -l) files)"

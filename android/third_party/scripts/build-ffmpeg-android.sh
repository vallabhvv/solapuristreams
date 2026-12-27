#!/bin/bash
#
# Builds FFmpeg's audio decoders as static libraries for Android, for the Media3 FFmpeg audio extension.
#
# Adapted from androidx/media 1.11.1, libraries/decoder_ffmpeg/src/main/jni/build_ffmpeg.sh
# Copyright (C) 2019 The Android Open Source Project, licensed under the Apache License, Version 2.0
# (http://www.apache.org/licenses/LICENSE-2.0).
#
# Changes from the original (2026-11-26, for Solapuri Streams):
#  - Runs on Windows inside the portable MSYS2 (NDK host platform windows-x86_64; the NDK's
#    extension-less compiler wrappers are bash scripts that call clang.exe, so they run unchanged under MSYS2).
#  - Builds directly in the FFmpeg source folder given as argument 1 instead of <module>/jni/ffmpeg.
#  - Fixed decoder list and API level (see below); output to android-libs/<ABI> as before.
#  - 2026-12-02: added mp1/mp2 (MPEG-1 audio layer I/II, used by many DVB/IPTV channels; platform decoders often lack it).
#  - Licence guard: FFmpeg is configured without --enable-gpl and --enable-version3, so the result stays
#    LGPL-2.1-or-later; the script stops if configure reports any other licence.
#
set -eu

FFMPEG_DIR="$1"                              # e.g. /path/to/ffmpeg-6.0.1
NDK_PATH="$2"                                # e.g. /path/to/android-sdk/ndk/26.1.10909125
HOST_PLATFORM="windows-x86_64"
ANDROID_API=24                               # the app's minSdk
ENABLED_DECODERS=(ac3 eac3 dca truehd mlp mp1 mp2 mp3)   # Dolby Digital, Dolby Digital Plus, DTS, Dolby TrueHD (+ MLP), MPEG audio (Media3 decodes layers I/II/III with "mp3")
JOBS="$(nproc 2> /dev/null || echo 4)"

echo "FFmpeg source:  ${FFMPEG_DIR}"
echo "NDK:            ${NDK_PATH}"
echo "API level:      ${ANDROID_API}"
echo "Decoders:       ${ENABLED_DECODERS[*]}"
echo "Jobs:           ${JOBS}"

COMMON_OPTIONS="
    --target-os=android
    --enable-static
    --disable-shared
    --disable-doc
    --disable-programs
    --disable-everything
    --disable-avdevice
    --disable-avformat
    --disable-swscale
    --disable-postproc
    --disable-avfilter
    --disable-symver
    --enable-swresample
    --extra-ldexeflags=-pie
    --disable-v4l2-m2m
    --disable-vulkan
    "
for decoder in "${ENABLED_DECODERS[@]}"; do
    COMMON_OPTIONS="${COMMON_OPTIONS} --enable-decoder=${decoder}"
done

TOOLCHAIN="${NDK_PATH}/toolchains/llvm/prebuilt/${HOST_PLATFORM}/bin"
[[ -d "${TOOLCHAIN}" ]] || { echo "NDK toolchain not found: ${TOOLCHAIN}"; exit 1; }
[[ -e "${TOOLCHAIN}/armv7a-linux-androideabi${ANDROID_API}-clang" ]] || { echo "No compiler for API ${ANDROID_API}"; exit 1; }

TOOLS="--nm=${TOOLCHAIN}/llvm-nm --ar=${TOOLCHAIN}/llvm-ar --ranlib=${TOOLCHAIN}/llvm-ranlib --strip=${TOOLCHAIN}/llvm-strip"

cd "${FFMPEG_DIR}"

build_abi() {
    local abi="$1"; shift
    echo
    echo "=================== ${abi} ==================="
    ./configure --libdir="android-libs/${abi}" ${TOOLS} "$@" ${COMMON_OPTIONS} > "configure-${abi}.log"
    # Licence guard: must be LGPL.
    local licence
    licence="$(grep -E '^License:' "configure-${abi}.log" || true)"
    echo "${licence}"
    if [[ "${licence}" != *"LGPL version 2.1 or later"* ]]; then
        echo "Unexpected licence for ${abi}: '${licence}'. Stopping."
        exit 2
    fi
    make -j"${JOBS}" > "make-${abi}.log" 2>&1 || { tail -n 30 "make-${abi}.log"; exit 3; }
    make install-libs > /dev/null
    make clean > /dev/null
    ls -l "android-libs/${abi}"
}

build_abi armeabi-v7a --arch=arm --cpu=armv7-a \
    --cross-prefix="${TOOLCHAIN}/armv7a-linux-androideabi${ANDROID_API}-" \
    --extra-cflags="-march=armv7-a -mfloat-abi=softfp" --extra-ldflags="-Wl,--fix-cortex-a8"
build_abi arm64-v8a --arch=aarch64 --cpu=armv8-a \
    --cross-prefix="${TOOLCHAIN}/aarch64-linux-android${ANDROID_API}-"
build_abi x86 --arch=x86 --cpu=i686 --disable-asm \
    --cross-prefix="${TOOLCHAIN}/i686-linux-android${ANDROID_API}-"
build_abi x86_64 --arch=x86_64 --cpu=x86-64 --disable-asm \
    --cross-prefix="${TOOLCHAIN}/x86_64-linux-android${ANDROID_API}-"

echo
bash "$(dirname "$0")/install-ffmpeg-headers.sh" "${FFMPEG_DIR}"
echo "Done: ${FFMPEG_DIR}/android-libs"

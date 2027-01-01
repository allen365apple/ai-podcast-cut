#!/bin/bash
# 最後更新：2027-01-02 05:34（台北時間）
# 誰幫忙的：Claude Code（Claude Opus 5.6）
# 修改摘要：在 Intel 機器上也編得出 Apple 晶片版
#
# 用法：scripts/build-ffmpeg-mac.sh <arm64|x86_64> <輸出資料夾> [工作資料夾]
# 輸出資料夾會多出 ffmpeg、ffprobe 與 NOTICE.txt。
#
# 為什麼自己編：Mac 上沒有可信的 LGPL 現成版（常見的下載點都是 GPL 版），
# 而夥伴的電腦不一定有 Homebrew。這裡只開剪輯台用得到的外部編碼器：
# mp3（libmp3lame）、opus（libopus）、ogg（libvorbis）。沒有 --enable-gpl，也沒有 --enable-nonfree。
# 每一包原始碼都釘住版本與 sha256，對不上就停。
set -euo pipefail

ARCH="${1:?要寫 arm64 或 x86_64}"
OUT="${2:?要寫輸出資料夾}"
WORK="${3:-$(mktemp -d)}"
case "$ARCH" in arm64) MIN=11.0 ;; x86_64) MIN=10.15 ;; *) echo "不認得的架構：$ARCH" >&2; exit 2 ;; esac

# 名稱｜版本｜網址｜sha256
SOURCES='
pkgconf|3.0.11|https://distfiles.ariadne.space/pkgconf/pkgconf-3.0.11.tar.xz|d0cd841bc8e55b9da888106c00dc256d05b7d1d8e5a46f4be4eb4c5125bd2dc4
lame|4.1|https://downloads.sourceforge.net/project/lame/lame/4.1/lame-4.1.tar.gz|9e429838b6f7d222c1c8b13aba22adf51a3dbb5e85ef835a1a9dc3d17967bb11
opus|1.6.1|https://ftp.osuosl.org/pub/xiph/releases/opus/opus-1.6.1.tar.gz|6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1
libogg|1.3.6|https://ftp.osuosl.org/pub/xiph/releases/ogg/libogg-1.3.6.tar.gz|83e6704730683d004d20e21b8f7f55dcb3383cdf84c0daedf30bde175f774638
libvorbis|1.3.7|https://ftp.osuosl.org/pub/xiph/releases/vorbis/libvorbis-1.3.7.tar.xz|b33cc4934322bcbf6efcbacf49e3ca01aadbea4114ec9589d1b1e9d20f72954b
ffmpeg|9.1|https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz|1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433
'

mkdir -p "$WORK/src" "$WORK/dl" "$OUT"
WORK="$(cd "$WORK" && pwd)"
OUT="$(cd "$OUT" && pwd)"
P="$WORK/prefix-$ARCH"
TOOLS="$WORK/tools"
JOBS="$(sysctl -n hw.ncpu)"
export MACOSX_DEPLOYMENT_TARGET="$MIN"
CC="clang -arch $ARCH"
CFLAGS="-O2 -mmacosx-version-min=$MIN"
# 在 Apple 晶片上編 Intel 版、在 Intel 上編 Apple 晶片版：要告訴 configure 這是交叉編譯。
# （macOS 內建的 bash 3.2 在 set -u 底下不能直接展開空陣列，所以用到的地方寫成 ${HOST[@]+...}）
HOST=()
# 有幾包的 configure 不認得 arm64 這個寫法，要寫 aarch64。
if [ "$ARCH" != "$(uname -m)" ]; then HOST=(--host="${ARCH/#arm64/aarch64}-apple-darwin"); fi

field() { echo "$SOURCES" | awk -F'|' -v n="$1" -v i="$2" '$1==n{print $i}'; }

# 下載、驗 sha256、解開；印出解開後的資料夾
unpack() {
  local name="$1" url sha file dir
  url="$(field "$name" 3)"; sha="$(field "$name" 4)"; file="$WORK/dl/${url##*/}"
  if [ ! -f "$file" ]; then curl -fL --retry 3 -sS -o "$file.part" "$url" && mv "$file.part" "$file"; fi
  echo "$sha  $file" | shasum -a 256 -c - >/dev/null || { echo "$name 的 sha256 對不上" >&2; exit 1; }
  dir="$WORK/src/$name-$ARCH"
  if [ ! -d "$dir" ]; then mkdir -p "$dir" && tar -xf "$file" -C "$dir" --strip-components 1; fi
  echo "$dir"
}

# 一般的 ./configure 函式庫：只要靜態的
lib() {
  local name="$1"; shift
  [ -f "$P/.done-$name" ] && return 0
  local dir; dir="$(unpack "$name")"
  # libvorbis 1.3.7 的 configure 會加一個新版 Xcode 的連結器已經不認得的參數（Homebrew 也是把它拿掉）
  if [ "$name" = libvorbis ]; then sed -i '' 's/ -force_cpusubtype_ALL//g' "$dir/configure"; fi
  ( cd "$dir" && ./configure --prefix="$P" --disable-shared --enable-static ${HOST[@]+"${HOST[@]}"} CC="$CC" CFLAGS="$CFLAGS" "$@" >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null )
  touch "$P/.done-$name"
  echo "好了：$name $(field "$name" 2)"
}

# pkg-config：ffmpeg 靠它找 opus 與 vorbis。編給這台機器自己用，不分架構。
if [ ! -x "$TOOLS/bin/pkg-config" ]; then
  dir="$(unpack pkgconf)"
  ( cd "$dir" && ./configure --prefix="$TOOLS" --disable-shared >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null )
  ln -sf pkgconf "$TOOLS/bin/pkg-config"
  echo "好了：pkgconf"
fi
export PKG_CONFIG="$TOOLS/bin/pkg-config" PKG_CONFIG_LIBDIR="$P/lib/pkgconfig"
mkdir -p "$P"

lib lame --disable-frontend --disable-decoder
lib opus --disable-doc --disable-extra-programs
lib libogg
lib libvorbis --with-ogg="$P"

CONFIGURE=(
  --prefix="$P" --arch="$ARCH" --target-os=darwin --cc="$CC"
  --pkg-config="$PKG_CONFIG" --pkg-config-flags=--static
  --extra-cflags="-I$P/include -mmacosx-version-min=$MIN" --extra-ldflags="-L$P/lib -mmacosx-version-min=$MIN"
  --disable-autodetect --enable-zlib
  --disable-shared --enable-static --disable-debug --disable-doc --disable-ffplay
  --enable-libmp3lame --enable-libopus --enable-libvorbis
)
if [ "$ARCH" != "$(uname -m)" ]; then CONFIGURE+=(--enable-cross-compile); fi
# Intel 的組合語言要 nasm；沒有就用 C 的版本（慢一點，結果一樣）
if [ "$ARCH" = x86_64 ] && ! command -v nasm >/dev/null; then CONFIGURE+=(--disable-x86asm); fi

if [ ! -f "$P/.done-ffmpeg" ]; then
  dir="$(unpack ffmpeg)"
  ( cd "$dir" && ./configure "${CONFIGURE[@]}" >/dev/null && make -j"$JOBS" >/dev/null && make install >/dev/null )
  touch "$P/.done-ffmpeg"
  echo "好了：ffmpeg $(field ffmpeg 2)"
fi

cp "$P/bin/ffmpeg" "$P/bin/ffprobe" "$OUT/"
for b in ffmpeg ffprobe; do
  lipo -archs "$OUT/$b" | grep -qx "$ARCH" || { echo "$b 的架構不對" >&2; exit 1; }
  # 只能依賴系統本來就有的東西
  if otool -L "$OUT/$b" | tail -n +2 | awk '{print $1}' | grep -v -e '^/usr/lib/' -e '^/System/Library/' | grep -q .; then
    echo "$b 連到了系統以外的函式庫：" >&2; otool -L "$OUT/$b" >&2; exit 1
  fi
done

{
  echo "FFmpeg $(field ffmpeg 2) for macOS ($ARCH), built from source by scripts/build-ffmpeg-mac.sh."
  echo
  echo "License: LGPL-2.1-or-later (no --enable-gpl, no --enable-nonfree)."
  echo "You may replace ffmpeg and ffprobe in this folder with your own build;"
  echo "keep the two in the same folder. An ffmpeg on your PATH is used first."
  echo
  echo "Sources (version, URL, sha256):"
  echo "$SOURCES" | awk -F'|' 'NF==4 && $1!="pkgconf"{printf "  %s %s\n    %s\n    %s\n", $1, $2, $3, $4}'
  echo
  echo "Linked libraries: libmp3lame (LGPL), libopus (BSD), libogg and libvorbis (BSD)."
  echo
  echo "configure:"
  printf '  %s\n' "${CONFIGURE[@]}" | sed -e "s|$P|PREFIX|g" -e "s|$TOOLS|TOOLS|g"
} > "$OUT/NOTICE.txt"
echo "輸出：$OUT"

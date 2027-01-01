#!/bin/bash
# 最後更新：2027-01-02 05:38（台北時間）
# 誰幫忙的：Claude Code（Claude Opus 5.6）
# 修改摘要：新增：把核對過的上架工作台放進草稿 Release，sha256 對不上就停
#
# 用法：scripts/add-studio.sh <標籤> <studio.tar.gz>
# 只動還沒發布的草稿。工作台的程式在另一個私人專案，所以不在 GitHub 上打包，由人核對過再放進來。
set -euo pipefail
TAG="${1:?要寫標籤，例：cut-1}"
FILE="${2:?要寫 studio.tar.gz 的位置}"
REPO="${AICUT_REPO:-allen365apple/new-era-boysss-cut}"
cd "$(dirname "$0")/.."

[ "$(gh release view "$TAG" -R "$REPO" --json isDraft -q .isDraft)" = true ] || { echo "$TAG 不是草稿，不動它" >&2; exit 1; }
W="$(mktemp -d)"
# 要跟草稿裡那一支安裝程式寫的一樣，不是只跟手上這一份比
gh release download "$TAG" -R "$REPO" -p install.sh -p SHA256SUMS -D "$W"
WANT="$(sed -n 's/^STUDIO_SHA256=//p' "$W/install.sh")"
GOT="$(shasum -a 256 "$FILE" | awk '{print $1}')"
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || { echo "sha256 對不上，不放進去：安裝程式寫 ${WANT:-（沒有）}，這一包是 $GOT" >&2; exit 1; }
cp "$FILE" "$W/studio.tar.gz"
awk '$2!="studio.tar.gz"' "$W/SHA256SUMS" > "$W/sums"
echo "$GOT  studio.tar.gz" >> "$W/sums"
mv "$W/sums" "$W/SHA256SUMS"
gh release upload "$TAG" -R "$REPO" "$W/studio.tar.gz" "$W/SHA256SUMS" --clobber
cat "$W/SHA256SUMS"

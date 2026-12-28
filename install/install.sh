#!/bin/bash
# 最後更新：2026-12-29 05:27（台北時間）
# 誰幫忙的：Claude Code（Claude Fable 5.2）
# 修改摘要：新增：Mac 的安裝程式，第一次安裝和之後更新都是同一支
#
# 用法（貼進「終端機」按 Enter）：
#   curl -fsSL https://github.com/allen365apple/ai-podcast-cut/releases/latest/download/install.sh | bash
#
# 它做的事：下載最新一版 → 核對檔案完整 → 放進「應用程式」→ 打開。
# 舊的那一份會先搬到暫存資料夾（系統會自己清掉），換到一半失敗會搬回來。
# 不需要管理員密碼，也不會動到其他程式。
#
# 從剪輯台裡按「更新」時，它會用 AICUT_APP_PATH 告訴這裡「正在跑的那一份在哪」，換的就是那一份。
# 測試用的變數：AICUT_BASE（下載來源）、AICUT_INSTALL_DIR（裝到哪）、AICUT_NO_OPEN（裝完不打開）。
set -euo pipefail

main() {
  local repo="${AICUT_REPO:-allen365apple/ai-podcast-cut}"
  local base="${AICUT_BASE:-https://github.com/$repo/releases/latest/download}"
  local name="${AICUT_APP_NAME:-直男戰士剪輯台}"
  local asset tmp want got dir app pid

  say() { printf '%s\n' "$*"; }
  fail() { printf '安裝沒有完成：%s\n' "$*" >&2; exit 1; }

  [ "$(uname -s)" = Darwin ] || fail "這支安裝程式只給 Mac 用"
  # 在 Rosetta 底下的終端機 uname 會說自己是 Intel，所以直接問晶片
  if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = 1 ]; then asset="cut-macos-arm64.tar.gz"; else asset="cut-macos-x86_64.tar.gz"; fi

  tmp="$(mktemp -d)"
  say "下載中（幾十 MB）…"
  curl -fL --retry 3 -sS -o "$tmp/$asset" "$base/$asset" || fail "下載失敗，請檢查網路後再試一次"
  curl -fL --retry 3 -sS -o "$tmp/SHA256SUMS" "$base/SHA256SUMS" || fail "下載失敗，請檢查網路後再試一次"
  want="$(awk -v f="$asset" '$2==f{print $1}' "$tmp/SHA256SUMS")"
  got="$(shasum -a 256 "$tmp/$asset" | awk '{print $1}')"
  [ -n "$want" ] && [ "$want" = "$got" ] || fail "下載的檔案不完整，請再試一次"

  mkdir "$tmp/new"
  tar -xzf "$tmp/$asset" -C "$tmp/new" || fail "解不開下載的檔案"
  [ -x "$tmp/new/Cut.app/Contents/MacOS/ai-podcast-cut" ] || fail "下載的檔案內容不對"
  # 用 curl 抓的本來就不會被標成「從網路下載」；保險再清一次，免得被系統擋下來
  xattr -dr com.apple.quarantine "$tmp/new/Cut.app" 2>/dev/null || true

  if [ -n "${AICUT_APP_PATH:-}" ]; then
    case "$AICUT_APP_PATH" in /*.app) ;; *) fail "不認得要更新的位置" ;; esac
    app="$AICUT_APP_PATH"
    dir="$(dirname "$app")"
  else
    dir="${AICUT_INSTALL_DIR:-}"
    if [ -z "$dir" ]; then
      # 不是管理員的帳號寫不進 /Applications，改放自己的「應用程式」
      if [ -w /Applications ]; then dir="/Applications"; else dir="$HOME/Applications"; fi
    fi
    app="$dir/$name.app"
  fi
  mkdir -p "$dir"

  if [ -d "$app" ]; then
    # 只關這一份自己的主程式，不碰別的
    ps -axo pid=,comm= | while read -r pid comm; do
      if [ "$comm" = "$app/Contents/MacOS/ai-podcast-cut" ]; then kill "$pid" 2>/dev/null || true; fi
    done
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      ps -axo comm= | grep -qxF "$app/Contents/MacOS/ai-podcast-cut" || break
      sleep 0.5
    done
    mv "$app" "$tmp/old.app" || fail "搬不動原本那一份，請先把它關掉再試一次"
  fi
  if ! mv "$tmp/new/Cut.app" "$app"; then
    [ ! -d "$tmp/old.app" ] || mv "$tmp/old.app" "$app"
    fail "放不進 $dir"
  fi

  if [ -n "${AICUT_NO_OPEN:-}" ]; then
    say "裝好了：${app}"
  elif [ -n "${AICUT_UPDATE:-}" ]; then
    # 從程式裡按的更新：原本那一頁會自己接回來，不用再開一個分頁
    open --env AICUT_UPDATE=1 "$app"
  else
    open "$app"
    say "裝好了，瀏覽器會自己打開剪輯台。"
    # 變數後面緊接中文時要加大括號：macOS 內建的 bash 3.2 會把中文字當成變數名的一部分
    say "之後要用：到「應用程式」點「${name}」。"
  fi
}

main "$@"

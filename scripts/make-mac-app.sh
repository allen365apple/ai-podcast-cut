#!/bin/bash
# 最後更新：2026-12-29 05:27（台北時間）
# 誰幫忙的：Claude Code（Claude Fable 5.2）
# 修改摘要：新增：把編好的主程式包成發給夥伴的 Mac 版（.app 加壓縮檔）
#
# 用法：scripts/make-mac-app.sh <主程式> <ffmpeg 資料夾> <輸出資料夾> <arm64|x86_64>
# 輸出：<輸出資料夾>/Cut.app 與 cut-macos-<架構>.tar.gz
#
# 這個 .app 不是 tauri 的打包工具做的：那一種的名字和識別碼會跟原版的桌面程式撞在一起。
# 主程式要用 AICUT_WEB_DEFAULT=1 編（打開就是瀏覽器版），這裡不靠 Info.plist 的環境變數。
# 壓縮檔裡的資料夾用英文名：從程式裡跑安裝時沒有語系設定，tar 解不開中文路徑。
# 安裝程式（install/install.sh）放進「應用程式」時才換成中文名。
set -euo pipefail

BIN="${1:?要寫主程式的路徑}"
FFMPEG="${2:?要寫 ffmpeg 資料夾}"
OUT="${3:?要寫輸出資料夾}"
ARCH="${4:?要寫 arm64 或 x86_64}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BUNDLE_ID="local.ai-podcast-cut.studio"
case "$ARCH" in arm64) MIN=11.0 ;; x86_64) MIN=10.15 ;; *) echo "不認得的架構：$ARCH" >&2; exit 2 ;; esac

# 顯示的名字跟介面左上角同一個來源
NAME="$(sed -n 's/^export const STUDIO_NAME = "\(.*\)";$/\1/p' "$ROOT/src/brand.ts")"
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' "$ROOT/package.json" | head -1)"
[ -n "$NAME" ] && [ -n "$VERSION" ] || { echo "讀不到名字或版本" >&2; exit 1; }
lipo -archs "$BIN" | grep -qx "$ARCH" || { echo "主程式的架構不是 $ARCH" >&2; exit 1; }
for f in ffmpeg ffprobe; do [ -x "$FFMPEG/$f" ] || { echo "少了 $FFMPEG/$f" >&2; exit 1; }; done

mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
APP="$OUT/Cut.app"
[ ! -e "$APP" ] || { echo "$APP 已經在了，請換一個空的輸出資料夾" >&2; exit 1; }
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/resources/ffmpeg"
cp "$BIN" "$APP/Contents/MacOS/ai-podcast-cut"
cp "$ROOT/src-tauri/icons/icon.icns" "$APP/Contents/Resources/icon.icns"
cp "$ROOT/THIRD-PARTY-NOTICES.txt" "$APP/Contents/Resources/"
cp "$FFMPEG/ffmpeg" "$FFMPEG/ffprobe" "$APP/Contents/Resources/resources/ffmpeg/"
[ ! -f "$FFMPEG/NOTICE.txt" ] || cp "$FFMPEG/NOTICE.txt" "$APP/Contents/Resources/resources/ffmpeg/"

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDevelopmentRegion</key>
	<string>zh_TW</string>
	<key>CFBundleDisplayName</key>
	<string>$NAME</string>
	<key>CFBundleExecutable</key>
	<string>ai-podcast-cut</string>
	<key>CFBundleIconFile</key>
	<string>icon.icns</string>
	<key>CFBundleIdentifier</key>
	<string>$BUNDLE_ID</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleName</key>
	<string>$NAME</string>
	<key>CFBundlePackageType</key>
	<string>APPL</string>
	<key>CFBundleShortVersionString</key>
	<string>$VERSION</string>
	<key>CFBundleVersion</key>
	<string>${AICUT_BUILD:-$VERSION}</string>
	<key>LSMinimumSystemVersion</key>
	<string>$MIN</string>
	<key>NSHighResolutionCapable</key>
	<true/>
</dict>
</plist>
PLIST
plutil -lint "$APP/Contents/Info.plist" >/dev/null

# 沒有 Apple 的開發者憑證，用本機簽章：Apple 晶片上沒簽的程式不能跑。
# ffmpeg 要先各自簽，再簽整包。
codesign --force -s - "$APP/Contents/Resources/resources/ffmpeg/ffmpeg" "$APP/Contents/Resources/resources/ffmpeg/ffprobe"
codesign --force -s - -i "$BUNDLE_ID" "$APP"
codesign --verify --deep --strict "$APP"

tar -czf "$OUT/cut-macos-$ARCH.tar.gz" -C "$OUT" Cut.app
# 變數後面緊接中文時要加大括號：macOS 內建的 bash 3.2 會把中文字當成變數名的一部分
echo "好了：${OUT}/cut-macos-${ARCH}.tar.gz（${NAME} ${VERSION}）"

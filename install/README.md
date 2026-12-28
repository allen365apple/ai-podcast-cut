<!--
最後更新：2026-12-29 06:48（台北時間）
誰幫忙的：Claude Code（Claude Fable 5.2）
修改摘要：補上不能放註解的檔案的修改紀錄（Windows 內建的 ffmpeg 換成還下載得到的版本）
-->

# 安裝程式

發給夥伴的版本不用安裝檔，貼一行指令就裝好；之後要更新，剪輯台打開時會自己提醒，按一下就換上（背後跑的是同一支安裝程式）。

## Mac

打開「終端機」，貼上這一行，按 Enter：

```
curl -fsSL https://github.com/allen365apple/ai-podcast-cut/releases/latest/download/install.sh | bash
```

## Windows

打開「PowerShell」，貼上這一行，按 Enter：

```
irm https://github.com/allen365apple/ai-podcast-cut/releases/latest/download/install.ps1 | iex
```

## 它做了什麼

1. 從這個專案的 GitHub Releases 下載最新一版（Mac 分 Apple 晶片和 Intel，Windows 是 64 位元）。
2. 用 `SHA256SUMS` 核對下載的檔案完整。
3. Mac 放進「應用程式」（不是管理員的帳號放在自己的「應用程式」）；Windows 放進 `%LOCALAPPDATA%\Programs\AIPodcastCut`，並在桌面和開始功能表各放一個捷徑。
4. 打開剪輯台。

不需要管理員密碼。設定、草稿、下載過的語音模型都放在別的資料夾，更新不會動到。

為什麼用指令而不是安裝檔：沒有付費的 Apple／Microsoft 簽章時，從瀏覽器下載的程式會被系統擋下來；用指令下載的不會。

## 發新版

打一個 `cut-數字` 的標籤（例如 `cut-3`）推上 GitHub，`.github/workflows/partner-release.yml` 會編出三個平台的檔案、放進一則「草稿」Release。確認沒問題後把草稿發布出去，夥伴才會收到更新。號碼要比上一版大。

## 修改紀錄：install.ps1

`install.ps1` 整個檔只能有英數字（原因寫在檔頭），所以它的修改紀錄記在這裡。

- 最後更新：2026-12-29 06:48（台北時間）
- 誰幫忙的：Claude Code（Claude Fable 5.2）
- 修改摘要：新增：Windows 的安裝程式，第一次安裝和之後更新都是同一支

## 修改紀錄：scripts/ffmpeg-manifest.json、THIRD-PARTY-NOTICES.txt

這兩個檔不能放中文註解，修改紀錄記在這裡。

- 最後更新：2026-12-29 06:48（台北時間）
- 誰幫忙的：Claude Code（Claude Fable 5.2）
- 修改摘要：Windows 內建的 ffmpeg 從 n8.1.2（下載連結已失效）換成 n8.1.3，來源改用 BtbN 會長期保留的月底版本；授權寫成它實際的 LGPL v3，說明檔附上 LGPL v3 與 GPL v3 全文（取自 gnu.org），執行檔旁邊也放一份

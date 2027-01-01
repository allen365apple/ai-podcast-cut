<!--
最後更新：2026-12-29 17:04（台北時間）
誰幫忙的：Claude Code（Claude Fable 5.2）
修改摘要：repo 改名成 new-era-boysss-cut，下載網址跟著換
-->

# 安裝程式

發給夥伴的版本不用安裝檔，貼一行指令就裝好；之後要更新，剪輯台打開時會自己提醒，按一下就換上（背後跑的是同一支安裝程式）。

## Mac

打開「終端機」，貼上這一行，按 Enter：

```
curl -fsSL https://github.com/allen365apple/new-era-boysss-cut/releases/latest/download/install.sh | bash
```

## Windows

打開「PowerShell」，貼上這一行，按 Enter：

```
irm https://github.com/allen365apple/new-era-boysss-cut/releases/latest/download/install.ps1 | iex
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

- 最後更新：2027-01-02 04:55（台北時間）
- 誰幫忙的：Claude Code（Claude Opus 5.6）
- 修改摘要：每一步說在做什麼；失敗說原因和怎麼辦；裝好後說接下來做什麼

## 修改紀錄：scripts/ffmpeg-manifest.json、THIRD-PARTY-NOTICES.txt

這兩個檔不能放中文註解，修改紀錄記在這裡。

- 最後更新：2027-01-02 05:08（台北時間）
- 誰幫忙的：Claude Code（Claude Opus 5.6）
- 修改摘要：說明檔加上練習錄音用的語音模型，和節目配樂不在 MIT 授權裡

<!--
最後更新：2027-01-02 04:57（台北時間）
誰幫忙的：Claude Code（Claude Opus 5.6）
修改摘要：新檔：內建的兩段配樂（opening.mp3、break.mp3）說明
-->

# 內建配樂

- `opening.mp3`：開頭配樂，15.5 秒。
- `break.mp3`：中場配樂，13.9 秒。

兩段都是節目自己的音樂，同意公開。檔案裡的標籤已經清掉，音質沒有重壓。
編譯時直接包進主程式（`src-tauri/src/commands/mod.rs` 的 `show_music`），第一次用到才寫到設定資料夾的 `show-music/`。

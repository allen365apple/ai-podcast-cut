<!--
最後更新：2026-12-29 17:04（台北時間）
誰幫忙的：Claude Code（Claude Fable 5.2）
修改摘要：改寫成直男戰士剪輯台的說明；原作者的說明移到 README.upstream.md
-->

# 直男戰士剪輯台

《新世紀直男戰士》團隊自己用的 Podcast 剪輯工具。

在自己的電腦上跑，畫面用瀏覽器開，音檔不會上傳。

## 做得到的事

- **剪字就是剪聲音**：在逐字稿上選一段按 Delete，聲音就剪掉，隨時可以放回來。
- **時間軸**：多軌、切刀、拉邊、淡入淡出、交叉淡化，按法接近 DaVinci Resolve。
- **聲音**：降噪、壓縮器、EQ、響度，一邊播一邊調。「自動調整」會先聽一遍再給設定。
- **AI**：分析章節、把接點接順，也能直接叫它動手剪。用自己的 Claude、ChatGPT 或 Gemini。
- **逐字稿**：匯入現成的 SRT，或在自己的電腦上辨識。
- **上架台**：剪完接著寫標題、簡介、章節時間軸和貼文。

## 程式在哪裡

開發中的版本在 [`web-ui`](../../tree/web-ui) 分支，更細的功能說明也在那裡的 README。

給夥伴的一行指令安裝還在準備，Mac 和 Windows 都會有。

## 改自哪裡

這是 [markku636/ai-music-cut](https://github.com/markku636/ai-music-cut)（AI Podcast Cut）的 fork，謝謝原作者。原版的說明在 [README.upstream.md](README.upstream.md)，裡面有些功能這個版本已經拿掉。

授權跟原版一樣是 [MIT](LICENSE)。

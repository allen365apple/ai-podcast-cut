// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：選取的可以是片段，也可以是一段範圍
/**
 * 精簡版不放進介面的指令。
 *
 * 只是不登記：選單、工具列、命令面板與快捷鍵都從註冊表長出來，沒登記就完全不存在。
 * 定義與程式碼留著，要放回來時把那一行拿掉就好。
 */
export const HIDDEN_COMMANDS: ReadonlySet<string> = new Set([
  // 贅字、候選、AI 判讀與自動剪
  "ai.judge", "ai.autoCut", "ai.assistant", "ai.style", "tool.fillers", "tool.takes", "tool.prompts",
  "edit.accept", "edit.reject", "edit.previewCandidate", "edit.prevCandidate", "edit.nextCandidate",
  // 播放一律是剪完的樣子
  "playback.skip", "playback.loop",
  // 右側只剩章節一個分頁，也只剩一種介面
  "view.rail.decisions", "view.rail.index", "view.rail.history", "view.rail.assistant", "view.rail.verify", "view.mode.toggle", "view.beats", "view.spectrogram",
  // 章節改由 AI 分好，剪輯只留「剪掉」與「放回來」
  "edit.chapter", "edit.todo", "edit.cutClipboard", "edit.copy", "edit.paste", "edit.move",
  // 跟剪這一集無關
  "file.bundle", "file.verify", "file.splitExport", "record.new", "record.retake",
  "tool.speakers", "tool.sync", "tool.align", "tool.batch", "tool.templates",
  "select.highlight", "select.prevSpeaker", "select.nextSpeaker",
  "ai.localAsrSetup", "ai.separate", "ai.highlight", "ai.highlights", "ai.showNotes",
]);

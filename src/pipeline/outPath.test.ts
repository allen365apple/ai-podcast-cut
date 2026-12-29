// 最後更新：2026-12-29 16:05（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：補專案名稱當輸出檔名的測試
import { describe, expect, it } from "vitest";
import type { MediaItem } from "../store/project";
import { defaultOutPath, withSuffix } from "./render";

const m = (path: string): MediaItem => ({ id: path, name: path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1), path }) as MediaItem;

describe("defaultOutPath", () => {
  it("來源旁邊、加 _cut", () => {
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", null)).toBe("/pod/ep01/recording_cut.mp3");
  });
  it("指定輸出資料夾", () => {
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", "/out")).toBe("/out/recording_cut.mp3");
  });
  it("有取專案名稱：檔名就是那個名字，不加 _cut", () => {
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", null, "第 12 集 訪談")).toBe("/pod/ep01/第 12 集 訪談.mp3");
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", "/out", "a/b: c?")).toBe("/out/a b c.mp3");
  });
  it("專案名稱是空的：跟沒取一樣", () => {
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", null, "  ")).toBe("/pod/ep01/recording_cut.mp3");
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", null, null)).toBe("/pod/ep01/recording_cut.mp3");
  });
  it("取的名字跟原始音檔同名同格式：加 _cut，不蓋掉原始檔", () => {
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "wav", null, "Recording")).toBe("/pod/ep01/Recording_cut.wav");
    expect(defaultOutPath(m("/pod/ep01/recording.wav"), "mp3", null, "recording")).toBe("/pod/ep01/recording.mp3");
  });
  it("Windows 的反斜線", () => {
    expect(defaultOutPath(m("D:\\pod\\rec.wav"), "wav", "D:\\out")).toBe("D:\\out\\rec_cut.wav");
  });
});

it("withSuffix：加在副檔名前面", () => {
  expect(withSuffix("/out/a.mp3", "_clip")).toBe("/out/a_clip.mp3");
  expect(withSuffix("/out/a", "_clip")).toBe("/out/a_clip");
});

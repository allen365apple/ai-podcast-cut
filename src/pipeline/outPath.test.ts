// 最後更新：2026-12-26 05:45（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：測試改用多軌時間軸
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
  it("Windows 的反斜線", () => {
    expect(defaultOutPath(m("D:\\pod\\rec.wav"), "wav", "D:\\out")).toBe("D:\\out\\rec_cut.wav");
  });
});

it("withSuffix：加在副檔名前面", () => {
  expect(withSuffix("/out/a.mp3", "_clip")).toBe("/out/a_clip.mp3");
  expect(withSuffix("/out/a", "_clip")).toBe("/out/a_clip");
});

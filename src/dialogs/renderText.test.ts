// 最後更新：2026-12-30 13:58（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新檔：測輸出視窗的小計算
import { describe, expect, it } from "vitest";
import { estimateBytes, failHelp, QUALITIES, sizeText, splitPath } from "./renderText";

const MIN = 60_000;

describe("音質選單", () => {
  it("第一個（預設）是 MP3，每個格式只出現一次", () => {
    expect(QUALITIES[0].format).toBe("mp3");
    expect(new Set(QUALITIES.map((q) => q.id)).size).toBe(QUALITIES.length);
  });
  it("大約多大：82 分鐘的 mp3 約 118 MB，wav 是它的八倍", () => {
    expect(sizeText(estimateBytes("mp3", 82 * MIN, 2))).toBe("118 MB");
    expect(sizeText(estimateBytes("wav", 82 * MIN, 2))).toBe("945 MB");
    expect(sizeText(estimateBytes("wav", 82 * MIN, 2, 24))).toBe("1.4 GB");
    expect(sizeText(2_340_000)).toBe("2.3 MB");
  });
});

describe("splitPath", () => {
  it("Mac、Windows 的路徑", () => {
    expect(splitPath("/a/b/節目.mp3")).toEqual({ dir: "/a/b", sep: "/", stem: "節目" });
    expect(splitPath("C:\\a\\節目.WAV")).toEqual({ dir: "C:\\a", sep: "\\", stem: "節目" });
  });
  it("檔名裡的點不是副檔名", () => {
    expect(splitPath("/a/第 3.5 集").stem).toBe("第 3.5 集");
    expect(splitPath("/a/第 3.5 集.mp3").stem).toBe("第 3.5 集");
  });
});

it("沒有成功：說得出下一步", () => {
  expect(failHelp("No space left on device (os error 28)")).toContain("硬碟滿了");
  expect(failHelp("Permission denied (os error 13)")).toContain("換一個位置");
  expect(failHelp("找不到檔案：/x.wav")).toContain("不在原來的地方");
  expect(failHelp("No such file or directory (os error 2)")).toContain("不在原來的地方");
  expect(failHelp("編碼失敗：weird")).toContain("回報 Bug");
});

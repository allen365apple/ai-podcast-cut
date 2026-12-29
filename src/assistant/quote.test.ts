// 最後更新：2026-12-29 18:13（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：引用逐字稿給 AI
import { describe, expect, it } from "vitest";
import type { Transcript } from "../analysis/types";
import { derive } from "../tracks/derive";
import { newTimeline } from "../tracks/model";
import { quoteOf, splitQuotes, withQuotes, type Quote } from "./quote";

const M = "m1";
const tr = (text: (i: number) => string, n = 10): Transcript => {
  const words = Array.from({ length: n }, (_, i) => ({ id: i, segId: 0, startMs: i * 1000, endMs: i * 1000 + 800, text: text(i), norm: "", prob: 1 }));
  return { words, segments: [], vad: [], language: "zh", model: "", sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs, endsWithQuestion: false })), durationMs: n * 1000 };
};
const d = (t: Transcript) => derive(newTimeline(M, t.durationMs), M, t.durationMs, t.words);

describe("引用逐字稿給 AI", () => {
  it("位置、第幾句、文字都有", () => {
    const t = tr((i) => `字${i}`);
    expect(quoteOf(t, d(t), { startMs: 3000, endMs: 5800 })).toEqual({ at: "0:03–0:05", from: 3, to: 5, text: "字3 字4 字5" });
    expect(quoteOf(t, d(t), { startMs: 3850, endMs: 3900 })).toBeNull();
  });
  it("很長的只帶頭尾", () => {
    const t = tr(() => "字".repeat(300));
    const q = quoteOf(t, d(t), { startMs: 0, endMs: 10_000 })!;
    expect(q.text.length).toBeLessThan(720);
    expect(q.text).toContain("中間省略");
    expect([q.from, q.to]).toEqual([0, 9]);
  });
  it("寫進訊息再拆回來一樣；好幾段、好幾行都可以", () => {
    const a: Quote = { at: "0:03–0:05", from: 3, to: 5, text: "第一行\n第二行" };
    const b: Quote = { at: "已剪掉", from: 8, to: 8, text: "一句" };
    const m = withQuotes([a, b], "這段要留嗎？\n\n> 我自己打的");
    expect(splitQuotes(m)).toEqual({ quotes: [a, b], ask: "這段要留嗎？\n\n> 我自己打的" });
    expect(splitQuotes("> 不是引用的格式\n\n嗨")).toEqual({ quotes: [], ask: "> 不是引用的格式\n\n嗨" });
    expect(withQuotes([], "嗨")).toBe("嗨");
  });
});

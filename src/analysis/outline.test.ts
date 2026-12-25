// 最後更新：2026-12-26 00:49（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：章節大綱的測試
import { describe, expect, it } from "vitest";
import { cutRangeOf, normalizeOutline, numberedLines, outlinePrompt, restoreRangeOf, sentenceText, transcriptKey } from "./outline";
import type { Transcript } from "./types";

/** 第 i 句：i×10 秒開始、講 8 秒（中間停 2 秒），兩個字。 */
const tr = (n: number, gap = 2000): Transcript => {
  const len = 10_000 - gap;
  const words = Array.from({ length: n * 2 }, (_, i) => ({ id: i, startMs: Math.floor(i / 2) * 10_000 + (i % 2) * (len / 2), endMs: Math.floor(i / 2) * 10_000 + (i % 2) * (len / 2) + len / 2, text: i % 2 ? "乙" : "甲", prob: 1 }));
  const sentences = Array.from({ length: n }, (_, i) => ({ id: i, wordIds: [i * 2, i * 2 + 1], startMs: i * 10_000, endMs: i * 10_000 + len, endsWithQuestion: false }));
  return { words, sentences, vad: [], durationMs: n * 10_000 + 5000, language: "zh", model: "" } as unknown as Transcript;
};
const T = tr(20);
const part = (from: unknown, points: unknown[] = [], title = `段${String(from)}`) => ({ title, summary: "", from, points });
const point = (from: unknown, chat = false, title = `點${String(from)}`) => ({ title, chat, from });
/** 每一塊的 [from, to]。 */
const shape = (raw: unknown) => normalizeOutline(raw, T)?.parts.map((p) => [p.from, p.to, p.points.map((x) => [x.from, x.to])]);

describe("normalizeOutline", () => {
  it("每一塊的結尾由下一塊的開頭推出來，整集蓋滿", () => {
    expect(shape({ parts: [part(0, [point(0), point(4)]), part(10, [point(10), point(15)])] })).toEqual([
      [0, 9, [[0, 3], [4, 9]]],
      [10, 19, [[10, 14], [15, 19]]],
    ]);
  });

  it("順序亂的排好、超出範圍與重複的丟掉、第一段補到開頭", () => {
    expect(shape({ parts: [part(12, [point(12)]), part(3, [point(3), point(3), point(99), point(-1), point("7")]), part(12), part(20)] })).toEqual([
      [0, 11, [[0, 11]]],
      [12, 19, [[12, 19]]],
    ]);
  });

  it("小重點掛錯段：歸給實際包含它的那一段", () => {
    expect(shape({ parts: [part(0, [point(0), point(12)]), part(10, [point(10)])] })).toEqual([
      [0, 9, [[0, 9]]],
      [10, 19, [[10, 11], [12, 19]]],
    ]);
  });

  it("沒有小重點就用整段當一個", () => {
    const o = normalizeOutline({ parts: [part(0, [], "試音")] }, T);
    expect(o?.parts[0].points).toEqual([{ id: "s0", title: "試音", chat: false, from: 0, to: 19 }]);
  });

  it("沒有可用的內容 → null", () => {
    for (const raw of [null, {}, { parts: [] }, { parts: "x" }, { parts: [part("a"), null, 3, part(1, [], " ")] }]) expect(normalizeOutline(raw, T)).toBeNull();
  });
});

describe("要剪的範圍", () => {
  it("中間一塊：前後兩句各留 0.25 秒，那一塊兩邊的停頓一起剪", () => {
    // 第 2 句 28 秒講完，第 6 句 60 秒開始
    expect(cutRangeOf(T, 3, 5)).toEqual({ startMs: 28_250, endMs: 59_750 });
  });

  it("停頓很短時各留一半，不會吃到隔壁的字", () => {
    const t = tr(20, 200);
    expect(cutRangeOf(t, 3, 5)).toEqual({ startMs: 29_900, endMs: 59_900 });
  });

  it("第一塊從檔案開頭剪、最後一塊剪到檔案結尾", () => {
    expect(cutRangeOf(T, 0, 1)).toEqual({ startMs: 0, endMs: 19_750 });
    expect(cutRangeOf(T, 18, 19)).toEqual({ startMs: 178_250, endMs: 205_000 });
  });

  it("相鄰兩塊都剪掉再放回一塊：只還自己，隔壁那塊照樣剪著", () => {
    const back = restoreRangeOf(T, 3, 5);
    expect(back).toEqual({ startMs: 29_750, endMs: 58_250 });
    expect(back.startMs).toBeGreaterThanOrEqual(cutRangeOf(T, 3, 5).startMs);
    expect(back.endMs).toBeLessThanOrEqual(cutRangeOf(T, 3, 5).endMs);
  });
});

describe("給 AI 的逐字稿", () => {
  it("一行一句、行首是編號，每半分鐘標一次時間", () => {
    expect(numberedLines(T, 0, 3)).toBe("[0:00]\n0 甲乙\n1 甲乙\n2 甲乙\n[0:30]\n3 甲乙");
    expect(sentenceText(T, 99)).toBe("");
  });

  it("提示詞帶編號範圍與語言", () => {
    const p = outlinePrompt(T, "用繁體中文書寫。");
    expect(p).toContain("0 到 19");
    expect(p).toContain("用繁體中文書寫。");
  });

  it("改錯字不影響、換一份逐字稿會變", () => {
    expect(transcriptKey({ ...T, words: T.words.map((w) => ({ ...w, text: "丙" })) })).toBe(transcriptKey(T));
    expect(transcriptKey(tr(19))).not.toBe(transcriptKey(T));
  });
});

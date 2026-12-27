// 最後更新：2026-12-28 04:14（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：段落、剪掉的記號、反白規則的測試
import { describe, expect, it } from "vitest";
import type { Sentence, Word } from "../analysis/types";
import { cutWordIds } from "../analysis/cuts";
import { cutRuns, paragraphs, picked, spaced } from "./paragraphs";

/** 每句 n 個字、每字 100 ms，後面停 gap 毫秒。 */
function make(list: [n: number, gap: number][]): Sentence[] {
  let id = 0;
  let at = 0;
  return list.map(([n, gap], i) => {
    const wordIds = Array.from({ length: n }, () => id++);
    const s = { id: i, wordIds, startMs: at, endMs: at + n * 100, endsWithQuestion: false };
    at = s.endMs + gap;
    return s;
  });
}
const sizes = (list: [number, number][]) => paragraphs(make(list)).map((p) => p.sentences.length);
const word = (id: number, startMs: number, endMs: number): Word => ({ id, segId: 0, text: "字", norm: "字", startMs, endMs, prob: 1 });

describe("併成段落", () => {
  it("每一句都在、順序不變，一段不超過上限", () => {
    const s = make(Array.from({ length: 200 }, (_, i) => [(i % 14) + 3, (i * 37) % 90]));
    const p = paragraphs(s);
    expect(p.flatMap((x) => x.sentences)).toEqual(s);
    for (const x of p) expect(x.sentences.reduce((n, y) => n + y.wordIds.length, 0)).toBeLessThanOrEqual(95);
  });
  it("在停頓最長的地方換段", () => expect(sizes([[20, 0], [20, 0], [10, 300], [20, 50], [20, 0], [20, 0]])[0]).toBe(3));
  it("停很久就換段，但只講了幾個字的不自成一段", () => {
    expect(sizes([[30, 900], [30, 0]])).toEqual([1, 1]);
    expect(sizes([[5, 900], [30, 0]])).toEqual([2]);
  });
  it("一句就超過上限也放得下；空的句子跳過", () => {
    expect(sizes([[150, 0], [10, 0]])).toEqual([1, 1]);
    expect(paragraphs([{ id: 0, wordIds: [], startMs: 0, endMs: 0, endsWithQuestion: false }])).toEqual([]);
  });
});

describe("剪掉的字", () => {
  const words = Array.from({ length: 10 }, (_, i) => word(i, i * 100, i * 100 + 100));
  it("連著的收成一串", () => {
    expect(cutRuns(words, new Set([5, 2, 3, 9]))).toEqual([
      { from: 2, to: 3, startMs: 200, endMs: 400 },
      { from: 5, to: 5, startMs: 500, endMs: 600 },
      { from: 9, to: 9, startMs: 900, endMs: 1000 },
    ]);
  });
  it("反白的就是會剪掉的：前後的字時間疊在一起也不多選", () => {
    const w = [word(0, 0, 220), word(1, 200, 400), word(2, 390, 600)];
    const sel = { startMs: 200, endMs: 400 };
    expect(w.filter((x) => picked(x, sel)).map((x) => x.id)).toEqual([1]);
    expect(cutWordIds(w, sel)).toEqual([1]);
    expect(picked(w[1], null)).toBe(false);
  });
});

it("英文字之間空一格，中文連著排", () => {
  expect(spaced("我", "們")).toBe("我");
  expect(spaced(" You", "Tube")).toBe("You ");
  expect(spaced("AI", "工具")).toBe("AI");
  expect(spaced("AI", undefined)).toBe("AI");
});

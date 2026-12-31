// 最後更新：2026-12-31 03:16（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：剪掉整集最前面、最後面的字：外側不留碎片
import { describe, expect, it } from "vitest";
import { baseOf, coverage, cutWordIds, wordCut, wordRestore, type Cut } from "./cuts";
import type { Transcript, Word } from "./types";

/** 每個字 200 ms、中間空 100 ms：0–200、300–500、600–800… */
const tr = (n: number, at: (i: number) => [number, number] = (i) => [i * 300, i * 300 + 200]) =>
  ({ words: Array.from({ length: n }, (_, i) => ({ id: i, startMs: at(i)[0], endMs: at(i)[1], text: "字", prob: 1 }) as unknown as Word), sentences: [] }) as unknown as Transcript;
const cut = (startMs: number, endMs: number, t?: Transcript, join?: Cut["join"]): Cut => ({ id: `cut:${startMs}`, startMs, endMs, wordIds: t ? cutWordIds(t.words, { startMs, endMs }) : [], ...(join ? { join } : {}) });

describe("coverage", () => {
  it("剪掉的比例", () => {
    expect(coverage([cut(0, 300), cut(500, 800)], { startMs: 0, endMs: 1000 })).toBeCloseTo(0.6);
    expect(coverage([cut(0, 300)], { startMs: 300, endMs: 1000 })).toBe(0);
  });
  it("byBase 用接順前的範圍", () => {
    const c = cut(800, 2300, undefined, { base: { startMs: 1000, endMs: 2000 }, reason: "" });
    expect(baseOf(c)).toEqual({ startMs: 1000, endMs: 2000 });
    expect(coverage([c], { startMs: 2000, endMs: 2300 })).toBe(1);
    expect(coverage([c], { startMs: 2000, endMs: 2300 }, true)).toBe(0);
  });
});

it("cutWordIds：蓋到一半以上才算剪掉", () => {
  expect(cutWordIds(tr(4).words, { startMs: 390, endMs: 720 })).toEqual([1, 2]);
  expect(cutWordIds(tr(4).words, { startMs: 420, endMs: 690 })).toEqual([]);
});

describe("wordCut", () => {
  const t = tr(6);
  it("前後各多剪一點，但不碰到旁邊留著的字", () => {
    expect(wordCut(t, [], { startMs: 600, endMs: 800 })).toEqual({ startMs: 560, endMs: 860 });
    const tight = tr(3, (i) => [i * 230, i * 230 + 200]);
    expect(wordCut(tight, [], { startMs: 230, endMs: 430 })).toEqual({ startMs: 220, endMs: 440 });
  });
  it("旁邊的字已經剪掉：中間的停頓一起剪", () => {
    expect(wordCut(t, [cut(0, 200, t), cut(600, 800, t)], { startMs: 300, endMs: 500 })).toEqual({ startMs: 200, endMs: 600 });
  });
  it("空太久的不收，那可能是沒寫出來的笑聲", () => {
    const far = tr(2, (i) => [i * 5000, i * 5000 + 200]);
    expect(wordCut(far, [cut(0, 200, far)], { startMs: 5000, endMs: 5200 }).startMs).toBe(4960);
  });
  it("整集的第一個字、最後一個字：外側沒聲音的一起剪，不留碎片；太長的可能是片頭，留著", () => {
    const at = (first: number) => ({ ...tr(3, (i) => [first + i * 300, first + i * 300 + 200]), durationMs: first + 1500 });
    expect(wordCut(at(800), [], { startMs: 800, endMs: 1000 })).toEqual({ startMs: 0, endMs: 1060 });
    expect(wordCut(at(800), [], { startMs: 1400, endMs: 1600 })).toEqual({ startMs: 1360, endMs: 2300 });
    expect(wordCut(at(3000), [], { startMs: 3000, endMs: 3200 }).startMs).toBe(2960);
  });
  it("沒有逐字稿、或那裡沒有字：照給的範圍", () => {
    expect(wordCut(null, [], { startMs: 10, endMs: 20 })).toEqual({ startMs: 10, endMs: 20 });
    expect(wordCut(t, [], { startMs: 210, endMs: 290 })).toEqual({ startMs: 210, endMs: 290 });
  });
});

describe("wordRestore", () => {
  const t = tr(6);
  it("整段剪掉的都放回來：連前後多剪的也回來", () => {
    const r = wordCut(t, [], { startMs: 600, endMs: 800 });
    expect(wordRestore(t, [cut(r.startMs, r.endMs, t)], { startMs: 600, endMs: 800 })).toEqual(r);
  });
  it("只放回中間的字：旁邊還剪著的不會露出半個音", () => {
    const c = cut(260, 1460, t); // 第 1–4 個字
    const r = wordRestore(t, [c], { startMs: 600, endMs: 800 });
    expect(r).toEqual({ startMs: 560, endMs: 860 });
  });
});

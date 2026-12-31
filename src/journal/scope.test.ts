// 最後更新：2026-12-30 16:27（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增：只輸出入點到出點時，剪輯經驗只算那一段
import { describe, expect, it } from "vitest";
import type { Word } from "../analysis/types";
import { derive } from "../tracks/derive";
import type { Clip, Timeline } from "../tracks/model";
import { buildNotes } from "./report";
import { scopeOf } from "./scope";

// 自編的錄音：100 秒，每秒一個字（第 n 秒說「字n」，講 0.8 秒）
const SRC = 100_000;
const words: Word[] = Array.from({ length: 100 }, (_, id) => ({ id, segId: 0, text: `字${id}`, norm: `字${id}`, startMs: id * 1000 + 100, endMs: id * 1000 + 900, prob: 1 }));
const r = (a: number, b: number) => ({ startMs: a * 1000, endMs: b * 1000 });
/** 依序把來源的這幾段（秒）接在主軌上。 */
const line = (...parts: [number, number][]) => {
  let at = 0;
  const clips = parts.map(([a, b], i): Clip => {
    const c = { id: `c${i}`, mediaId: "m", inMs: a * 1000, outMs: b * 1000, startMs: at };
    at += c.outMs - c.inMs;
    return c;
  });
  const tl: Timeline = { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] };
  return derive(tl, "m", SRC, words);
};
const cutsOf = (...a: Parameters<typeof scopeOf>) => scopeOf(...a).cuts.map((c) => [c.startMs / 1000, c.endMs / 1000]);

describe("這一段剪掉的", () => {
  it("沒有範圍就是整集，跟原本一樣", () => {
    const d = line([0, 20], [25, 100]);
    expect(scopeOf(d, words)).toEqual({ cuts: d.cuts, outside: [], outMs: d.outMs });
  });
  it("後面暫放的片段：不算剪掉，也不算留下", () => {
    // 正片是 0–40、50–100；40–45 刪掉，45–50 搬到最後面暫放
    const d = line([0, 40], [50, 100], [45, 50]);
    const s = scopeOf(d, words, r(0, 90));
    expect(s.cuts.map((c) => [c.startMs, c.endMs])).toEqual([[40_000, 45_000]]);
    expect(s.outside).toEqual([r(45, 50)]);
    expect(s.outMs).toBe(90_000);
  });
  it("出點切在一段中間：後面那半不算剪掉；它後面的刀也不算這一集的", () => {
    const d = line([0, 20], [25, 60], [70, 100]);
    expect(cutsOf(d, words, r(0, 45))).toEqual([[20, 25]]);
    expect(scopeOf(d, words, r(0, 45)).outside).toEqual([r(50, 100)]);
  });
  it("入點前面的也一樣", () => {
    const d = line([0, 20], [25, 60], [70, 100]);
    expect(cutsOf(d, words, r(30, 85))).toEqual([[60, 70]]);
    expect(scopeOf(d, words, r(30, 85)).outside).toEqual([r(0, 35)]);
  });
  it("後面放的是正片的備份、精華：剪掉的照樣算剪掉", () => {
    expect(cutsOf(line([0, 40], [50, 100], [0, 100]), words, r(0, 90))).toEqual([[40, 50]]);
    expect(cutsOf(line([0, 40], [50, 100], [35, 55]), words, r(0, 90))).toEqual([[40, 50]]);
  });
});

it("整理出來的內容不提外面的片段", () => {
  const d = line([0, 40], [50, 80], [45, 50], [85, 100]);
  const at = { at: 1, restored: [] };
  const journal = {
    v: 1 as const,
    next: 9,
    events: [
      { ...at, n: 1, origin: "words" as const, removed: [r(40, 45)] },
      { ...at, n: 2, origin: "timeline" as const, removed: [r(90, 95)], undone: true as const },
    ],
    joins: [{ at: 1, cut: r(90, 91), proposed: r(90, 92), reason: "x" }],
    outlines: [{ at: 1, note: "", parts: [{ title: "正片", ...r(0, 80), points: [] }, { title: "備用", ...r(85, 100), points: [] }] }],
  };
  const sections = [{ id: "a", color: 0, title: "正片", ...r(0, 80) }, { id: "b", color: 1, title: "備用", ...r(86, 100) }];
  const n = buildNotes({ name: "第 1 集", mediaName: "a.wav", durationMs: SRC, words, sections, journal, app: "1", at: "2026-01-02T03:04:05.000Z", ...scopeOf(d, words, r(0, 70)) });
  expect(n.episode).toMatchObject({ outMs: 70_000, cutCount: 2, cutMs: 10_000 });
  expect(n.cuts[0]).toMatchObject({ startMs: 40_000, endMs: 45_000, how: ["words"] });
  // 接在後面的是 50 秒那個字，不是暫放的 45–50
  expect(n.cuts[0].after.startsWith("字50")).toBe(true);
  expect(n.cuts[0].pause).toBeUndefined();
  expect(n.chapters.map((c) => c.title)).toEqual(["正片"]);
  expect(n.ai.outline?.parts.map((p) => p.title)).toEqual(["正片"]);
  expect(n.ai.joins).toEqual([]);
  expect(n.habits.undone).toBe(0);
  expect(JSON.stringify(n)).not.toMatch(/字4[5-9]|字9\d/);
});

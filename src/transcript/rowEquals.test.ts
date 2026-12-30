// 最後更新：2026-12-31 04:23（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：效果記號也要比
import { describe, expect, it } from "vitest";
import { sameRow, type RowProps } from "./rowEquals";
import type { CutRun, Para } from "./paragraphs";
import type { Word } from "../analysis/types";

const word = (id: number): Word => ({ id, segId: 0, text: `w${id}`, norm: `w${id}`, startMs: id * 100, endMs: id * 100 + 100, prob: 1 });
const words = Array.from({ length: 30 }, (_, i) => word(i));
const para = (id: number, ids: number[]): Para => ({
  id,
  key: String(id),
  startMs: ids[0] * 100,
  endMs: ids[ids.length - 1] * 100 + 100,
  sentences: [{ id, wordIds: ids, startMs: ids[0] * 100, endMs: ids[ids.length - 1] * 100 + 100, endsWithQuestion: false }],
});
// 這一段是第 10–12 個字；20、21 是別段的，用來確認「別人的變動不會波及這一段」
const mine = para(7, [10, 11, 12]);
const run = (from: number, to: number): CutRun => ({ from, to, startMs: from * 100, endMs: to * 100 + 100 });
const bar = (from: number, to: number, before = "…前面") => ({ run: run(from, to), before, after: "後面…", nudge: true });

const noop = () => {};

function base(over: Partial<RowProps> = {}): RowProps {
  return {
    para: mine,
    size: 16,
    lineH: 32,
    dim: false,
    atMs: 1000,
    words,
    activeWordId: -1,
    caretWordId: -1,
    cutWordIds: new Set(),
    hidden: new Set(),
    marks: new Map(),
    bars: new Map(),
    hearingId: -1,
    selection: null,
    fx: new Map(),
    onParaClick: noop,
    onPlayAt: noop,
    onCutToggle: noop,
    onCutRestore: noop,
    onCutHear: noop,
    onCutNudge: noop,
    ...over,
  };
}

describe("sameRow", () => {
  it("這一段的字加了效果要重畫，別段的不用", () => {
    const a = base();
    expect(sameRow(a, { ...a, fx: new Map([[20, { name: "回音", head: true }]]) })).toBe(true);
    expect(sameRow(a, { ...a, fx: new Map([[11, { name: "回音", head: true }]]) })).toBe(false);
  });

  it("前面剪掉一段：時間往前移的那一段要重畫，不到一秒的不用", () => {
    const a = base();
    expect(sameRow(a, { ...a, atMs: 1400 })).toBe(true);
    expect(sameRow(a, { ...a, atMs: 400 })).toBe(false);
  });

  it("字級變了、淡下去或亮起來都要重畫", () => {
    const a = base();
    expect(sameRow(a, { ...a, size: 24 })).toBe(false);
    expect(sameRow(a, { ...a, lineH: 40 })).toBe(false);
    expect(sameRow(a, { ...a, dim: true })).toBe(false);
  });

  it("換了一份新的集合、但這一段的字沒變 → 不重繪", () => {
    const a = base({ cutWordIds: new Set([11]), marks: new Map([[11, run(11, 11)]]), bars: new Map([[11, bar(11, 11)]]) });
    expect(sameRow(a, { ...a, cutWordIds: new Set([11]), hidden: new Set(), marks: new Map([[11, run(11, 11)]]), bars: new Map([[11, bar(11, 11)]]) })).toBe(true);
  });

  it("別段的字剪掉了 → 這一段不重繪", () => {
    const a = base();
    expect(sameRow(a, { ...a, cutWordIds: new Set([20]), hidden: new Set([20]), marks: new Map([[20, run(20, 20)]]) })).toBe(true);
  });

  it("自己的字剪掉、放回來、收起、打開 → 要重繪", () => {
    const a = base();
    const b = { ...a, cutWordIds: new Set([11]) };
    expect(sameRow(a, b)).toBe(false);
    expect(sameRow(b, a)).toBe(false);
    expect(sameRow(b, { ...b, hidden: new Set([11]) })).toBe(false);
  });

  it("從這一段開始剪、剪到別段去：記號的內容變了要重繪", () => {
    const a = base({ marks: new Map([[12, run(12, 15)]]) });
    expect(sameRow(a, { ...a, marks: new Map([[12, run(12, 20)]]) })).toBe(false);
  });

  it("打開的小列：自己的出現、收起、前後文變了要重繪，別段的不用", () => {
    const a = base({ bars: new Map([[12, bar(12, 15)]]) });
    expect(sameRow(a, { ...a, bars: new Map() })).toBe(false);
    expect(sameRow(a, { ...a, bars: new Map([[12, bar(12, 15, "…別的")]]) })).toBe(false);
    expect(sameRow(a, { ...a, bars: new Map([[12, { ...bar(12, 15), nudge: false }]]) })).toBe(false);
    expect(sameRow(a, { ...a, bars: new Map([[12, bar(12, 15)], [20, bar(20, 21)]]) })).toBe(true);
  });

  it("搜尋命中：自己的變了要重繪，別人的不用", () => {
    const a = base({ hitWordIds: new Set([10]) });
    expect(sameRow(a, { ...a, hitWordIds: new Set([10]) })).toBe(true);
    expect(sameRow(a, { ...a, hitWordIds: new Set([21]) })).toBe(false);
    expect(sameRow(a, { ...a, hitWordIds: undefined })).toBe(false);
    const none = base();
    expect(sameRow(none, { ...none, hitWordIds: new Set([21]) })).toBe(true);
    expect(sameRow(none, { ...none, activeHitWordIds: new Set([12]) })).toBe(false);
  });

  it("選取範圍：反白的字變了才重繪", () => {
    const a = base();
    expect(sameRow(a, { ...a, selection: { startMs: 2000, endMs: 2100 } })).toBe(true);
    expect(sameRow(a, { ...a, selection: { startMs: 1100, endMs: 2100 } })).toBe(false);
    // 貼齊邊界不算選到
    expect(sameRow(a, { ...a, selection: { startMs: 1300, endMs: 2100 } })).toBe(true);
    // 另一頭在別段移動：這一段反白的字沒變
    const b = base({ selection: { startMs: 1100, endMs: 2100 } });
    expect(sameRow(b, { ...b, selection: { startMs: 1100, endMs: 2200 } })).toBe(true);
    expect(sameRow(b, { ...b, selection: { startMs: 1200, endMs: 2100 } })).toBe(false);
  });

  it("播放線、段落、字表、handler 換了都要重繪", () => {
    const a = base();
    expect(sameRow(a, { ...a, activeWordId: 11 })).toBe(false);
    expect(sameRow(a, { ...a, caretWordId: 11 })).toBe(false);
    expect(sameRow(a, { ...a, para: para(8, [20, 21]) })).toBe(false);
    expect(sameRow(a, { ...a, words: [] })).toBe(false);
    expect(sameRow(a, { ...a, onParaClick: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onCutToggle: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onCutRestore: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onCutHear: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onCutNudge: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, hearingId: 11 })).toBe(false);
    expect(sameRow(a, { ...a, hearingId: 20 })).toBe(true);
  });

  it("每一個會影響畫面的欄位都被比到（漏一個就是靜默的 UI bug）", () => {
    // 這個測試釘住「欄位清單」：新增 prop 卻忘了進比較器時，這裡會紅。
    const compared = new Set([
      "para", "size", "lineH", "dim", "onPlayAt", "atMs", "words", "activeWordId", "caretWordId", "cutWordIds", "hidden", "marks", "fx", "bars", "hearingId", "selection",
      "onParaClick", "onCutToggle", "onCutRestore", "onCutHear", "onCutNudge", "hitWordIds", "activeHitWordIds",
    ]);
    const actual = Object.keys(base({ hitWordIds: new Set(), activeHitWordIds: new Set() }));
    for (const k of actual) expect(compared.has(k), `${k} 沒有進 sameRow`).toBe(true);
    expect(actual.length).toBe(compared.size);
  });
});

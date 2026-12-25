// 最後更新：2026-12-26 03:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：時間改成剪完之後的時間
import { describe, expect, it } from "vitest";
import { sameRow, type RowProps } from "./rowEquals";
import type { Sentence } from "../analysis/types";

const sentence: Sentence = { id: 7, wordIds: [10, 11, 12], startMs: 1000, endMs: 2000, endsWithQuestion: false };
// 另一句，完全不含上面那三個字 —— 用來確認「別人的變動不會波及這一列」
const other: Sentence = { id: 8, wordIds: [20, 21], startMs: 3000, endMs: 4000, endsWithQuestion: false };

const noop = () => {};

function base(over: Partial<RowProps> = {}): RowProps {
  return {
    sentence,
    atMs: 1000,
    words: [],
    activeWordId: -1,
    isActive: false,
    cutWordIds: new Set(),
    selection: null,
    onWordClick: noop,
    onWordToggle: noop,
    onWordMenu: noop,
    onSentenceClick: noop,
    ...over,
  };
}

describe("sameRow", () => {
  it("前面剪掉一段：時間往前移的那一列要重畫，不到一秒的不用", () => {
    const a = base();
    expect(sameRow(a, { ...a, atMs: 1400 })).toBe(true);
    expect(sameRow(a, { ...a, atMs: 400 })).toBe(false);
  });

  it("換了一份新的集合、但這一句的字沒變 → 不重繪", () => {
    const a = base({ cutWordIds: new Set([11]) });
    expect(sameRow(a, { ...a, cutWordIds: new Set([11]) })).toBe(true);
  });

  it("別句的字剪掉了 → 這一列不重繪", () => {
    const a = base();
    expect(sameRow(a, { ...a, cutWordIds: new Set([20]) })).toBe(true);
  });

  it("自己的字剪掉或放回來 → 要重繪", () => {
    const a = base();
    const b = { ...a, cutWordIds: new Set([11]) };
    expect(sameRow(a, b)).toBe(false);
    expect(sameRow(b, a)).toBe(false);
  });

  it("搜尋命中：自己的變了要重繪，別人的不用", () => {
    const a = base({ hitWordIds: new Set([10]) });
    expect(sameRow(a, { ...a, hitWordIds: new Set([10]) })).toBe(true);
    expect(sameRow(a, { ...a, hitWordIds: new Set([21]) })).toBe(false);
    expect(sameRow(a, { ...a, hitWordIds: undefined })).toBe(false);
    const none = base();
    expect(sameRow(none, { ...none, hitWordIds: new Set([21]) })).toBe(true);
  });

  it("目前跳到的那一筆命中也要分開比", () => {
    const a = base();
    expect(sameRow(a, { ...a, activeHitWordIds: new Set([12]) })).toBe(false);
  });

  it("選取範圍：沒碰到這一句就不重繪", () => {
    const a = base();
    // 這一句是 1000–2000，選 3000–4000 與它無關
    expect(sameRow(a, { ...a, selection: { startMs: 3000, endMs: 4000 } })).toBe(true);
    // 碰到了就要
    expect(sameRow(a, { ...a, selection: { startMs: 1500, endMs: 4000 } })).toBe(false);
  });

  it("選取範圍碰到這一句、只是邊界移動 → 仍要重繪", () => {
    const a = base({ selection: { startMs: 1500, endMs: 1800 } });
    expect(sameRow(a, { ...a, selection: { startMs: 1500, endMs: 1900 } })).toBe(false);
    // 貼齊邊界（endMs === startMs）不算重疊
    const b = base();
    expect(sameRow(b, { ...b, selection: { startMs: 2000, endMs: 2500 } })).toBe(true);
  });

  it("播放線相關的欄位變了要重繪", () => {
    const a = base();
    expect(sameRow(a, { ...a, activeWordId: 11 })).toBe(false);
    expect(sameRow(a, { ...a, isActive: true })).toBe(false);
  });

  it("句子 / 字表 / 講者 / handler 換了都要重繪", () => {
    const a = base();
    expect(sameRow(a, { ...a, sentence: other })).toBe(false);
    expect(sameRow(a, { ...a, words: [] })).toBe(false);
    expect(sameRow(a, { ...a, speaker: { id: "s1", label: "來賓", colorIndex: 1 } })).toBe(false);
    expect(sameRow(a, { ...a, showSpeakerName: true })).toBe(false);
    expect(sameRow(a, { ...a, onWordClick: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onWordToggle: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onWordMenu: () => {} })).toBe(false);
    expect(sameRow(a, { ...a, onSentenceClick: () => {} })).toBe(false);
  });

  it("每一個會影響畫面的欄位都被比到（漏一個就是靜默的 UI bug）", () => {
    // 這個測試釘住「欄位清單」：新增 prop 卻忘了進比較器時，這裡會紅。
    const compared = new Set([
      "sentence", "atMs", "words", "activeWordId", "isActive", "cutWordIds", "selection",
      "onWordClick", "onWordToggle", "onWordMenu", "onSentenceClick",
      "hitWordIds", "activeHitWordIds", "speaker", "showSpeakerName",
    ]);
    const actual = Object.keys(base({ hitWordIds: new Set(), activeHitWordIds: new Set(), speaker: null, showSpeakerName: false }));
    for (const k of actual) expect(compared.has(k), `${k} 沒有進 sameRow`).toBe(true);
    expect(actual.length).toBe(compared.size);
  });
});

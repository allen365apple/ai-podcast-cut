// 最後更新：2026-12-29 16:48（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：剪輯紀錄純函式的測試（範圍相減、併筆、復原、讀壞掉的檔）
import { describe, expect, it } from "vitest";
import { diffHoles, emptyJournal, MAX_EVENTS, minus, sanitizeJournal, union, withEvent, withEventReplaced, withOutline, withUndone, MAX_OUTLINES } from "./model";

const r = (startMs: number, endMs: number) => ({ startMs, endMs });

describe("範圍", () => {
  it("併掉重疊與相連的，空的丟掉", () => {
    expect(union([r(5, 9), r(0, 3), r(3, 4), r(8, 12), r(20, 20)])).toEqual([r(0, 4), r(5, 12)]);
  });
  it("相減", () => {
    expect(minus([r(0, 10)], [r(2, 4), r(6, 7)])).toEqual([r(0, 2), r(4, 6), r(7, 10)]);
    expect(minus([r(0, 10), r(20, 30)], [r(5, 25)])).toEqual([r(0, 5), r(25, 30)]);
    expect(minus([r(0, 10)], [])).toEqual([r(0, 10)]);
    expect(minus([r(0, 10)], [r(0, 10)])).toEqual([]);
  });
  it("前後剪掉的範圍差在哪", () => {
    expect(diffHoles([], [r(100, 200)])).toEqual({ removed: [r(100, 200)], restored: [] });
    expect(diffHoles([r(100, 200)], [r(150, 260)])).toEqual({ removed: [r(200, 260)], restored: [r(100, 150)] });
    expect(diffHoles([r(100, 200)], [r(100, 200)])).toEqual({ removed: [], restored: [] });
  });
});

describe("記一筆", () => {
  it("編號只增不減；併筆換內容，變成沒差別就拿掉", () => {
    let j = emptyJournal();
    const a = withEvent(j, { at: 1, origin: "words", removed: [r(0, 10)], restored: [] });
    j = a.journal;
    const b = withEvent(j, { at: 2, origin: "nudge", removed: [r(10, 60)], restored: [] });
    j = b.journal;
    expect([a.n, b.n, j.next]).toEqual([1, 2, 3]);
    j = withEventReplaced(j, 2, { removed: [r(10, 110)], restored: [] });
    expect(j.events[1].removed).toEqual([r(10, 110)]);
    j = withEventReplaced(j, 2, { removed: [], restored: [] });
    expect(j.events.map((e) => e.n)).toEqual([1]);
    expect(withEvent(j, { at: 3, origin: "timeline", removed: [r(1, 2)], restored: [] }).n).toBe(3);
  });
  it("復原標起來，重做拿掉", () => {
    let j = withEvent(emptyJournal(), { at: 1, origin: "words", removed: [r(0, 10)], restored: [] }).journal;
    j = withUndone(j, [1], true);
    expect(j.events[0].undone).toBe(true);
    j = withUndone(j, [1], false);
    expect("undone" in j.events[0]).toBe(false);
  });
  it("超過上限先丟被復原的", () => {
    let j = emptyJournal();
    for (let i = 0; i < MAX_EVENTS; i++) j = withEvent(j, { at: i, origin: "words", removed: [r(i, i + 1)], restored: [] }).journal;
    j = withUndone(j, [5], true);
    j = withEvent(j, { at: 9, origin: "words", removed: [r(1, 2)], restored: [] }).journal;
    expect(j.events).toHaveLength(MAX_EVENTS);
    expect(j.events.some((e) => e.n === 5)).toBe(false);
    expect(j.events[0].n).toBe(1);
  });
  it("章節只留最近幾次", () => {
    let j = emptyJournal();
    for (let i = 0; i < MAX_OUTLINES + 2; i++) j = withOutline(j, { at: i, note: "", parts: [{ title: "a", startMs: 0, endMs: 1, points: [] }] });
    expect(j.outlines.map((o) => o.at)).toEqual([2, 3, 4, 5]);
  });
});

describe("讀檔", () => {
  it("好的原樣回來", () => {
    let j = withEvent(emptyJournal(), { at: 1, origin: "chapter", removed: [r(0, 10)], restored: [] }).journal;
    j = { ...j, joins: [{ at: 2, cut: r(0, 10), proposed: r(0, 14), reason: "接在句尾" }], outlines: [{ at: 3, note: "合併前兩段", parts: [{ title: "開場", startMs: 0, endMs: 9, points: [{ title: "試音", chat: true, startMs: 0, endMs: 4 }] }] }] };
    expect(sanitizeJournal(JSON.parse(JSON.stringify(j)))).toEqual(j);
  });
  it("壞掉的條目丟掉，整份不是紀錄就回 null", () => {
    expect(sanitizeJournal(null)).toBeNull();
    expect(sanitizeJournal({ v: 2, events: [] })).toBeNull();
    expect(sanitizeJournal({ v: 1, events: [] })).toBeNull();
    const j = sanitizeJournal({
      v: 1,
      next: 1,
      events: [
        { n: 7, at: 1, origin: "words", removed: [{ startMs: 0, endMs: 10 }, { startMs: 9, endMs: 3 }, "x"], restored: [] },
        { n: 8, at: 1, origin: "不認得", removed: [{ startMs: 0, endMs: 10 }], restored: [] },
        { n: 9, at: 1, origin: "words", removed: [], restored: [] },
        { n: "a", at: 1, origin: "words", removed: [{ startMs: 0, endMs: 10 }] },
      ],
      joins: [{ at: 1, cut: { startMs: 0, endMs: 1 } }],
      outlines: [{ at: 1, parts: [{ title: "a" }] }],
    });
    expect(j?.events).toEqual([{ n: 7, at: 1, origin: "words", removed: [r(0, 10)], restored: [] }]);
    expect(j?.next).toBe(8);
    expect(j?.joins).toEqual([]);
    expect(j?.outlines).toEqual([]);
  });
});

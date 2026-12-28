// 最後更新：2026-12-28 21:14（台北時間）
// 誰幫忙的：Claude Code（Claude Fable 5.2）
// 修改摘要：新增：照 AI 分的章節把主軌切開、每段上不同的顏色
import { describe, expect, it } from "vitest";
import { applySections, basisOf, normalizeOutline, sentenceBlocks } from "../analysis/outline";
import type { Transcript } from "../analysis/types";
import { seamOf } from "../engine/mix";
import { sectionsOfParts, splitMainAt } from "./chapterize";
import { endOf, newTimeline, type Timeline } from "./model";
import { cutSource } from "./ops";

const M = "m";
/** 每句 800ms、隔 200ms。 */
const tr = (n: number, overlap = false) => {
  const words = Array.from({ length: n }, (_, i) => ({ id: i, startMs: i * 1000, endMs: i * 1000 + (overlap ? 1300 : 800), text: "字", prob: 1 }));
  return { words, sentences: words.map((w) => ({ id: w.id, wordIds: [w.id], startMs: w.startMs, endMs: w.endMs })), durationMs: n * 1000 + 500 } as unknown as Transcript;
};
const raw = (froms: number[]) => ({ parts: froms.map((from, i) => ({ title: `第${i + 1}段`, summary: "", from, points: [{ title: `重點${i + 1}`, from }] })) });

describe("sectionsOfParts", () => {
  it("從頭蓋到尾、沒有縫，交界在兩句中間，每段顏色不同", () => {
    const t = tr(10);
    const o = normalizeOutline(raw([0, 3, 7]), t)!;
    const list = sectionsOfParts(o.parts, t, 10_500);
    expect(list.map((s) => [s.startMs, s.endMs])).toEqual([
      [0, 2900],
      [2900, 6900],
      [6900, 10_500],
    ]);
    expect(new Set(list.map((s) => s.color)).size).toBe(3);
    expect(list.every((s) => s.title === "")).toBe(true);
  });

  it("轉回去還是原本那幾段：句子範圍、名字、小重點都一樣", () => {
    const t = tr(12);
    const o = normalizeOutline(raw([0, 2, 5, 9]), t)!;
    const list = sectionsOfParts(o.parts, t, 12_500);
    expect(sentenceBlocks(list, t).map((b) => [b.from, b.to])).toEqual(o.parts.map((p) => [p.from, p.to]));
    expect(basisOf(list, t)).toBe("0-1,2-4,5-8,9-11");
    const shown = applySections(o, list, t);
    expect(shown.map((p) => [p.title, p.from, p.to, p.points.map((x) => x.title)])).toEqual(o.parts.map((p) => [p.title, p.from, p.to, p.points.map((x) => x.title)]));
    expect(shown.map((p) => p.section?.id)).toEqual(list.map((s) => s.id));
  });

  it("前後兩句的時間疊在一起，句子還是各歸各的", () => {
    const t = tr(8, true);
    const o = normalizeOutline(raw([0, 4]), t)!;
    const list = sectionsOfParts(o.parts, t, 9000);
    expect(sentenceBlocks(list, t).map((b) => [b.from, b.to])).toEqual([
      [0, 3],
      [4, 7],
    ]);
  });

  it("十六段以內每段顏色都不一樣，超過才重複用", () => {
    const t = tr(40);
    const o = normalizeOutline(raw(Array.from({ length: 18 }, (_, i) => i * 2)), t)!;
    const list = sectionsOfParts(o.parts, t, 40_500);
    expect(new Set(list.slice(0, 16).map((s) => s.color)).size).toBe(16);
    list.slice(1).forEach((s, i) => expect(s.color).not.toBe(list[i].color));
  });
});

describe("splitMainAt", () => {
  const clips = (tl: Timeline) => tl.tracks[0].clips.map((c) => [c.inMs, c.outMs, c.startMs]);

  it("在交界切開，總長不變，切口兩邊是連著的（聽起來一樣）", () => {
    const tl = newTimeline(M, 10_000);
    const next = splitMainAt(tl, M, [2900, 6900]);
    expect(clips(next)).toEqual([
      [0, 2900, 0],
      [2900, 6900, 2900],
      [6900, 10_000, 6900],
    ]);
    const [a, b, c] = next.tracks[0].clips;
    expect(endOf(c)).toBe(10_000);
    for (const [x, y] of [
      [a, b],
      [b, c],
    ])
      expect(seamOf(x, y, () => 10_000)).toEqual({ halfMs: 0, fadeMs: 0, linear: true });
    expect(new Set(next.tracks[0].clips.map((x) => x.id)).size).toBe(3);
  });

  it("剪掉的地方、已經是切口的地方不會多切；剪過的照來源時間找位置", () => {
    const cut = cutSource(newTimeline(M, 10_000), M, [{ startMs: 2000, endMs: 4000 }]);
    const next = splitMainAt(cut, M, [3000, 4000, 6900]);
    expect(clips(next)).toEqual([
      [0, 2000, 0],
      [4000, 6900, 2000],
      [6900, 10_000, 4900],
    ]);
  });

  it("主軌鎖著就不動", () => {
    const tl = newTimeline(M, 10_000);
    const locked = { ...tl, tracks: [{ ...tl.tracks[0], locked: true }] };
    expect(splitMainAt(locked, M, [5000])).toBe(locked);
  });

  it("沒有地方可以切就回原本那一份", () => {
    const tl = newTimeline(M, 10_000);
    expect(splitMainAt(tl, M, [0, 10_000, 20])).toBe(tl);
  });
});

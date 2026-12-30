// 最後更新：2026-12-30 04:20（台北時間）
// 誰幫忙的：Claude Code（Claude Opus 5.6）
// 修改摘要：新增測試：精華的顏色、是從哪一段複製來的
import { describe, expect, it } from "vitest";
import { ORDER } from "./sections";
import { derive } from "./derive";
import type { Clip, Timeline } from "./model";
import { setClip } from "./ops";
import { namedParts, originsOf, partColor } from "./parts";

const S = 1000;
const tl = (...list: [number, number, string?][]): Timeline => {
  let at = 0;
  const clips = list.map(([a, b, name], i): Clip => {
    const c = { id: `c${i}`, mediaId: "m", inMs: a * S, outMs: b * S, startMs: at, ...(name ? { name } : {}) };
    at += (b - a) * S;
    return c;
  });
  return { autoJoin: true, tracks: [{ id: "main", kind: "main", clips }] };
};
const CH = [
  { startMs: 0, endMs: 300 * S, title: "甲" },
  { startMs: 300 * S, endMs: 600 * S, title: "乙" },
];
const from = (t: Timeline, chapters = CH) => namedParts(t).map((p) => originsOf(derive(t, "m", 600 * S), p, chapters));

describe("精華是從哪一段複製來的", () => {
  it("原本在哪一章、現在在成品的哪裡（前面多了精華，往後推過）", () => {
    expect(from(tl([400, 410, "精華"], [0, 600]))).toEqual([[{ title: "乙", atMs: 410 * S }]]);
  });
  it("好幾段照精華裡的順序列；同一段中間剪掉一點的不拆開", () => {
    expect(from(tl([400, 405, "精華"], [406, 410, "精華"], [20, 30, "精華"], [0, 600]))).toEqual([
      [
        { title: "乙", atMs: 419 * S },
        { title: "甲", atMs: 39 * S },
      ],
    ]);
  });
  it("原本那一段在正片剪掉了；沒分章節", () => {
    expect(from(tl([400, 410, "精華"], [0, 390], [420, 600]))).toEqual([[{ title: "乙", atMs: null }]]);
    expect(from(tl([400, 410, "精華"], [0, 600]), [])).toEqual([[{ title: "", atMs: 410 * S }]]);
  });
  it("不是複製的沒有原本", () => expect(from(tl([0, 300, "開場"], [300, 600]))).toEqual([[]]));
});

describe("精華的顏色", () => {
  it("章節十段以內怎麼分都不會撞色；換一個時不會挑到同一個", () => {
    const c = partColor([]);
    for (let n = 1; n <= 10; n++) expect(ORDER.slice(0, n)).not.toContain(c);
    expect(partColor(ORDER.slice(0, 11).map((color) => ({ color })))).not.toBe(c);
    expect(partColor([], c)).not.toBe(c);
  });
  it("第一個顏色（編號 0）也留得住", () => {
    const t = setClip(tl([400, 410, "精華"], [0, 600]), ["c0"], { color: 0 });
    expect(namedParts(t)[0].color).toBe(0);
    expect("color" in setClip(t, ["c0"], { color: undefined }).tracks[0].clips[0]).toBe(false);
  });
});
